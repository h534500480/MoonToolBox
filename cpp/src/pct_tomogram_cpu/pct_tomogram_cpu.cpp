// 功能说明：可移植的 PCT CPU 层析核心；按批累计点云，输出与现有 CUDA 后端一致的五通道地图。
// C 接口供 Python ctypes 调用；所有异常在接口边界转换为错误信息，不依赖 ROS、CUDA 或特定 CPU 指令。
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <stdexcept>
#include <vector>

#if defined(_WIN32)
#define PCT_EXPORT __declspec(dllexport)
#else
#define PCT_EXPORT __attribute__((visibility("default")))
#endif

namespace {
// 参数顺序与 pct_cpu_backend.py 保持一致；所有通道按 [层,X,Y] 连续存储。
struct Tomogram {
  int nx, ny, ns, threads, half_kernel, half_inflation, standable;
  std::size_t plane, cells;
  double resolution, dh, h0, minimum, free_interval, step_sq, stand_sq, barrier;
  float cx, cy;
  bool finished{false};
  std::vector<float> ground, ceiling, output, weights;
  std::vector<int> layers;

  // 功能：一次分配地表和顶面；调用者已经检查格子数量和内存预算。
  Tomogram(int x, int y, int s, const double *p) : nx(x), ny(y), ns(s) {
    if (!p || nx < 1 || ny < 1 || ns < 3) throw std::invalid_argument("层析尺寸无效");
    for (int i = 0; i < 15; ++i)
      if (!std::isfinite(p[i])) throw std::invalid_argument("层析参数不是有限数");
    resolution = p[0]; dh = p[1]; h0 = p[2]; cx = float(p[3]); cy = float(p[4]);
    minimum = p[6]; free_interval = p[7]; step_sq = p[9] * p[9]; barrier = p[11];
    if (resolution <= 0 || dh <= 0 || !std::isfinite(cx) || !std::isfinite(cy) ||
        p[5] < 1 || p[5] > 2049 || p[5] != std::floor(p[5]) ||
        minimum < 0 || free_interval < minimum || p[8] <= 0 || p[8] >= 1.5707963267948966 ||
        p[9] <= 0 || p[10] < 0 || p[10] > 1 || barrier <= 0 || p[12] < 0 || p[13] < 0 ||
        p[14] < 1 || p[14] > 256 || p[14] != std::floor(p[14]))
      throw std::invalid_argument("层析参数范围无效");
    half_kernel = int(p[5] / 2);
    threads = int(p[14]);
    const double half_inflation_value = (p[12] + p[13]) / resolution;
    if (half_kernel > 1024 || half_inflation_value > 1024)
      throw std::invalid_argument("层析邻域过大");
    half_inflation = int(half_inflation_value);
    standable = int(p[10] * (2 * half_kernel + 1) * (2 * half_kernel + 1)) - 1;
    const double step_stand = 1.2 * resolution * std::tan(p[8]);
    stand_sq = step_stand * step_stand;
    if (!std::isfinite(stand_sq) || stand_sq <= 0 || !std::isfinite(step_sq) || step_sq <= 0)
      throw std::invalid_argument("层析坡度或台阶阈值超出计算范围");
    plane = std::size_t(nx) * std::size_t(ny);
    if (plane / std::size_t(nx) != std::size_t(ny) ||
        plane > std::numeric_limits<std::size_t>::max() / std::size_t(ns) / 40)
      throw std::overflow_error("层析尺寸溢出");
    cells = plane * std::size_t(ns);
    ground.assign(cells, -1e6f); ceiling.assign(cells, 1e6f);
    const int width = 2 * half_inflation + 1;
    weights.resize(std::size_t(width) * width);
    for (int dx = -half_inflation; dx <= half_inflation; ++dx)
      for (int dy = -half_inflation; dy <= half_inflation; ++dy) {
        const double distance = std::hypot(dx * resolution, dy * resolution);
        weights[std::size_t(dx + half_inflation) * width + dy + half_inflation] =
            float(std::max(0.0, std::min(1.0, 1 - (distance - p[13]) / (p[12] + resolution))));
      }
  }

  // 功能：追加当前批次；每层独立更新，多个批次不会清空先前地表或顶面。
  void add(const float *points, std::size_t count) {
    if (finished || (!points && count)) throw std::invalid_argument("不能追加当前点云批次");
    std::vector<std::size_t> indices(count, plane);
    for (std::size_t i = 0; i < count; ++i) {
      const float *p = points + 3 * i;
      if (!std::isfinite(p[0]) || !std::isfinite(p[1]) || !std::isfinite(p[2])) continue;
      // 与 CUDA 的 round 保持一致；先判断浮点索引范围，避免转整数溢出。
      const double x = std::round(double(p[0] - cx) / resolution) + nx / 2;
      const double y = std::round(double(p[1] - cy) / resolution) + ny / 2;
      if (x >= 0 && x < nx && y >= 0 && y < ny)
        indices[i] = std::size_t(x) * ny + std::size_t(y);
    }
#ifdef _OPENMP
#pragma omp parallel for num_threads(threads)
#endif
    for (int s = 0; s < ns; ++s) {
      const float height = float(h0 + s * dh);
      const std::size_t base = std::size_t(s) * plane;
      for (std::size_t i = 0; i < count; ++i) {
        if (indices[i] == plane) continue;
        const float z = points[3 * i + 2];
        const auto index = base + indices[i];
        if (z <= height) ground[index] = std::max(ground[index], z);
        else ceiling[index] = std::min(ceiling[index], z);
      }
    }
  }

  // 功能：计算代价、膨胀和全局选层；不在分片边界单独简化楼层。
  void finish() {
    if (finished) throw std::invalid_argument("层析结果已经生成");
    std::vector<float> inflated(cells, 0.0f);
    // 每层临时数组预先分配，避免 OpenMP 工作线程内发生未捕获的内存异常。
    const int workers = std::min(threads, ns);
    std::vector<std::vector<float>> work(workers, std::vector<float>(plane * 3, 0.0f));
#ifdef _OPENMP
#pragma omp parallel for num_threads(workers)
#endif
    for (int worker = 0; worker < workers; ++worker) {
      for (int s = worker; s < ns; s += workers) {
        auto &storage = work[worker];
        std::fill(storage.begin(), storage.end(), 0.0f);
        float *sq = storage.data(), *maximum = sq + plane, *cost = maximum + plane;
        const auto base = std::size_t(s) * plane;
        for (int x = 1; x + 1 < nx; ++x)
          for (int y = 1; y + 1 < ny; ++y) {
            const auto i = std::size_t(x) * ny + y;
            const float z = ground[base + i];
            const float ax = z - ground[base + i - ny], bx = z - ground[base + i + ny];
            const float ay = z - ground[base + i - 1], by = z - ground[base + i + 1];
            const float dx = std::max(ax * ax, bx * bx), dy = std::max(ay * ay, by * by);
            sq[i] = dx + dy; maximum[i] = std::max(dx, dy);
          }
        for (int x = 0; x < nx; ++x)
          for (int y = 0; y < ny; ++y) {
            const auto i = std::size_t(x) * ny + y;
            const float interval = ceiling[base + i] - ground[base + i];
            if (interval < minimum) { cost[i] = float(barrier); continue; }
            cost[i] = float(std::max(0.0, 20 * (free_interval - interval)));
            if (sq[i] <= stand_sq) { cost[i] += float(15 * sq[i] / stand_sq); continue; }
            if (maximum[i] > step_sq) { cost[i] = float(barrier); continue; }
            int support = 0;
            for (int dx = -half_kernel; dx <= half_kernel; ++dx)
              for (int dy = -half_kernel; dy <= half_kernel; ++dy) {
                const int xx = x + dx, yy = y + dy;
                if (xx >= 0 && xx < nx && yy >= 0 && yy < ny && sq[std::size_t(xx) * ny + yy] < stand_sq)
                  ++support;
              }
            cost[i] = support < standable ? float(barrier) : cost[i] + float(20 * maximum[i] / step_sq);
          }
        const int width = 2 * half_inflation + 1;
        for (int x = 0; x < nx; ++x)
          for (int y = 0; y < ny; ++y) {
            float value = 0;
            for (int dx = -half_inflation; dx <= half_inflation; ++dx)
              for (int dy = -half_inflation; dy <= half_inflation; ++dy) {
                const int xx = x + dx, yy = y + dy;
                if (xx < 0 || xx >= nx || yy < 0 || yy >= ny) continue;
                value = std::max(value, cost[std::size_t(xx) * ny + yy] *
                    weights[std::size_t(dx + half_inflation) * width + dy + half_inflation]);
              }
            inflated[base + std::size_t(x) * ny + y] = value;
          }
      }
    }
    layers.push_back(0);
    int previous = 0, current = 1;
    for (; current < ns - 2; ++current) {
      bool unique = false;
      for (std::size_t i = 0; i < plane && !unique; ++i) {
        const auto a = std::size_t(previous) * plane + i, b = std::size_t(current) * plane + i;
        unique = (ground[b] > ground[a] || inflated[a] > inflated[b]) &&
            ground[b + plane] > ground[b] && inflated[b] < barrier;
      }
      if (unique) { layers.push_back(current); previous = current; }
    }
    layers.push_back(current);
    const std::size_t retained = layers.size() * plane;
    output.assign(5 * retained, 0.0f);
    const float nan = std::numeric_limits<float>::quiet_NaN();
    for (std::size_t l = 0; l < layers.size(); ++l) {
      const auto source = std::size_t(layers[l]) * plane, target = l * plane;
      for (int x = 0; x < nx; ++x)
        for (int y = 0; y < ny; ++y) {
          const auto i = std::size_t(x) * ny + y, index = target + i;
          output[index] = inflated[source + i];
          if (x > 0 && x + 1 < nx) output[retained + index] = inflated[source + i + ny] - inflated[source + i - ny];
          if (y > 0 && y + 1 < ny) output[2 * retained + index] = inflated[source + i + 1] - inflated[source + i - 1];
          output[3 * retained + index] = ground[source + i] > -1e6f ? ground[source + i] : nan;
          output[4 * retained + index] = ceiling[source + i] < 1e6f ? ceiling[source + i] : nan;
        }
    }
    std::vector<float>().swap(ground); std::vector<float>().swap(ceiling);
    finished = true;
  }
};

// 功能：安全复制 C 接口错误；所有导出接口均禁止异常跨越 Python 调用边界。
void error_message(char *buffer, std::size_t length, const char *message) {
  if (buffer && length) { std::strncpy(buffer, message, length - 1); buffer[length - 1] = '\0'; }
}
}

extern "C" {
// 功能：返回固定接口版本，供调用端在分配内存前检查兼容性。
PCT_EXPORT int pct_cpu_version() { return 2; }
// 功能：创建累计对象；参数数组必须包含约定的十五项，失败返回空指针。
PCT_EXPORT void *pct_cpu_create(int nx, int ny, int ns, const double *params, char *error, std::size_t length) {
  try { return new Tomogram(nx, ny, ns, params); }
  catch (const std::exception &e) { error_message(error, length, e.what()); return nullptr; }
}
// 功能：同步消费一批连续 XYZ，返回后调用者可以释放输入点云。
PCT_EXPORT int pct_cpu_add(void *context, const float *points, std::size_t count, char *error, std::size_t length) {
  try {
    if (!context) throw std::invalid_argument("层析对象不存在");
    static_cast<Tomogram *>(context)->add(points, count); return 0;
  } catch (const std::exception &e) { error_message(error, length, e.what()); return -1; }
}
// 功能：结束累计并生成五通道地图；成功返回保留层数，失败返回负值。
PCT_EXPORT int pct_cpu_finish(void *context, char *error, std::size_t length) {
  try {
    if (!context) throw std::invalid_argument("层析对象不存在");
    auto *map = static_cast<Tomogram *>(context); map->finish(); return int(map->layers.size());
  } catch (const std::exception &e) { error_message(error, length, e.what()); return -1; }
}
// 功能：复制已生成结果；输出元素数必须严格匹配五通道尺寸。
PCT_EXPORT int pct_cpu_copy(void *context, float *output, std::size_t count, char *error, std::size_t length) {
  try {
    if (!context || !output) throw std::invalid_argument("层析输出不存在");
    const auto &map = *static_cast<Tomogram *>(context);
    if (!map.finished || count != map.output.size()) throw std::invalid_argument("层析输出尺寸不一致");
    std::memcpy(output, map.output.data(), count * sizeof(float)); return 0;
  } catch (const std::exception &e) { error_message(error, length, e.what()); return -1; }
}
// 功能：释放累计对象及其全部工作数组；允许传入空指针。
PCT_EXPORT void pct_cpu_destroy(void *context) { delete static_cast<Tomogram *>(context); }
}
