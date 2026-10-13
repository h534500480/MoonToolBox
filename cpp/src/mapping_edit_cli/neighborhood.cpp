// 功能说明：KD 树在完整点云上执行精确邻域查询；显示抽样不参与滤波。
#include "neighborhood.hpp"
#include "ros_tool_suite/mapping/pcd_reader.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <numeric>
#include <stdexcept>
#include <vector>

#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#endif

namespace mapping_edit {
namespace {
struct Point { float x, y, z; };

double coordinate(const Point& point, unsigned axis) {
    return axis == 0 ? point.x : axis == 1 ? point.y : point.z;
}

double distance_squared(const Point& left, const Point& right) {
    const double x = static_cast<double>(left.x) - right.x;
    const double y = static_cast<double>(left.y) - right.y;
    const double z = static_cast<double>(left.z) - right.z;
    return x * x + y * y + z * z;
}

// 点本体与索引均在内存；在分配索引前检查余量，避免大地图导致系统换页失控。
void check_input_budget(std::size_t count, bool sor) {
    if (count > std::numeric_limits<std::uint32_t>::max())
        throw std::runtime_error("neighbor filter exceeds 32-bit point index; crop or voxel first");
#ifdef _WIN32
    MEMORYSTATUSEX status{};
    status.dwLength = sizeof(status);
    if (GlobalMemoryStatusEx(&status)) {
        const std::uint64_t estimated = static_cast<std::uint64_t>(count) *
            (sizeof(Point) + sizeof(std::uint32_t) + (sor ? sizeof(float) : 0));
        if (estimated > status.ullAvailPhys * 7 / 10)
            throw std::runtime_error("neighbor filter needs more free RAM for full XYZ and spatial index; crop or voxel first");
    }
#else
    (void)sor;
#endif
}

void check_memory(std::size_t count, bool sor) {
    if (count > std::numeric_limits<std::uint32_t>::max())
        throw std::runtime_error("neighbor filter exceeds 32-bit point index; crop or voxel first");
#ifdef _WIN32
    MEMORYSTATUSEX status{};
    status.dwLength = sizeof(status);
    if (GlobalMemoryStatusEx(&status)) {
        const std::uint64_t extra = static_cast<std::uint64_t>(count) * (sizeof(std::uint32_t) + (sor ? sizeof(float) : 0));
        if (extra > status.ullAvailPhys * 7 / 10)
            throw std::runtime_error("neighbor filter needs more free RAM for exact spatial index; crop or voxel first");
    }
#else
    (void)sor;
#endif
}

class KdIndex {
public:
    explicit KdIndex(const std::vector<Point>& points) : points_(points), order_(points.size()) {
        std::iota(order_.begin(), order_.end(), 0);
        build(0, order_.size(), 0);
    }

    std::size_t radius_count(std::uint32_t id, double radius_squared, std::size_t needed) const {
        std::size_t count = 0;
        count_radius(0, order_.size(), 0, id, radius_squared, needed, count);
        return count;
    }

    double mean_nearest_distance(std::uint32_t id, std::size_t k) const {
        std::array<double, 100> best{};
        std::size_t size = 0;
        nearest(0, order_.size(), 0, id, k, best, size);
        double sum = 0;
        for (std::size_t i = 0; i < size; ++i) sum += std::sqrt(best[i]);
        return sum / size;
    }

private:
    const std::vector<Point>& points_;
    std::vector<std::uint32_t> order_;

    void build(std::size_t low, std::size_t high, unsigned depth) {
        if (low >= high) return;
        const auto middle = low + (high - low) / 2;
        const auto axis = depth % 3;
        std::nth_element(order_.begin() + low, order_.begin() + middle, order_.begin() + high,
            [&](std::uint32_t a, std::uint32_t b) {
                const auto left = coordinate(points_[a], axis), right = coordinate(points_[b], axis);
                return left == right ? a < b : left < right;
            });
        build(low, middle, depth + 1);
        build(middle + 1, high, depth + 1);
    }

    void count_radius(std::size_t low, std::size_t high, unsigned depth, std::uint32_t id,
                      double radius_squared, std::size_t needed, std::size_t& count) const {
        if (low >= high || count >= needed) return;
        const auto middle = low + (high - low) / 2;
        const auto candidate = order_[middle];
        const auto axis = depth % 3;
        const double delta = coordinate(points_[id], axis) - coordinate(points_[candidate], axis);
        if (candidate != id && distance_squared(points_[id], points_[candidate]) <= radius_squared) ++count;
        if (delta <= 0) {
            count_radius(low, middle, depth + 1, id, radius_squared, needed, count);
            if (delta * delta <= radius_squared) count_radius(middle + 1, high, depth + 1, id, radius_squared, needed, count);
        } else {
            count_radius(middle + 1, high, depth + 1, id, radius_squared, needed, count);
            if (delta * delta <= radius_squared) count_radius(low, middle, depth + 1, id, radius_squared, needed, count);
        }
    }

    void nearest(std::size_t low, std::size_t high, unsigned depth, std::uint32_t id,
                 std::size_t k, std::array<double, 100>& best, std::size_t& size) const {
        if (low >= high) return;
        const auto middle = low + (high - low) / 2;
        const auto candidate = order_[middle];
        const auto axis = depth % 3;
        const double delta = coordinate(points_[id], axis) - coordinate(points_[candidate], axis);
        if (candidate != id) {
            const double distance = distance_squared(points_[id], points_[candidate]);
            if (size < k) {
                best[size++] = distance;
                std::push_heap(best.begin(), best.begin() + size);
            } else if (distance < best.front()) {
                std::pop_heap(best.begin(), best.begin() + size);
                best[size - 1] = distance;
                std::push_heap(best.begin(), best.begin() + size);
            }
        }
        if (delta <= 0) {
            nearest(low, middle, depth + 1, id, k, best, size);
            if (size < k || delta * delta < best.front()) nearest(middle + 1, high, depth + 1, id, k, best, size);
        } else {
            nearest(middle + 1, high, depth + 1, id, k, best, size);
            if (size < k || delta * delta < best.front()) nearest(low, middle, depth + 1, id, k, best, size);
        }
    }
};
}

void filter_neighbors(const ros_tool_suite::mapping::PCDReader& reader,
                      const std::string& kind, std::size_t neighbors,
                      double radius, double sigma, const PointWriter& write) {
    const bool sor = kind == "sor";
    check_input_budget(reader.points(), sor);
    std::vector<Point> points;
    points.reserve(reader.points());
    reader.for_each_xyz([&](float x, float y, float z) {
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
        if (points.size() >= std::numeric_limits<std::uint32_t>::max())
            throw std::runtime_error("neighbor filter exceeds 32-bit point index; crop or voxel first");
#ifdef _WIN32
        if (points.size() % 1000000 == 0) {
            MEMORYSTATUSEX status{};
            status.dwLength = sizeof(status);
            if (GlobalMemoryStatusEx(&status) && status.ullAvailPhys < 512ULL * 1024 * 1024)
                throw std::runtime_error("neighbor filter needs at least 512 MB free RAM; crop or voxel first");
        }
#endif
        points.push_back({x, y, z});
    });
    if (points.size() <= neighbors) throw std::runtime_error("point count must exceed neighbor count");
    check_memory(points.size(), sor);
    const KdIndex index(points);
    if (!sor) {
        const double radius_squared = radius * radius;
        for (std::uint32_t id = 0; id < points.size(); ++id)
            if (index.radius_count(id, radius_squared, neighbors) >= neighbors)
                write(points[id].x, points[id].y, points[id].z);
        return;
    }
    std::vector<float> distances;
    distances.reserve(points.size());
    double mean = 0, sum_squares = 0;
    for (std::uint32_t id = 0; id < points.size(); ++id) {
        const double distance = index.mean_nearest_distance(id, neighbors);
        distances.push_back(static_cast<float>(distance));
        const double delta = distance - mean;
        mean += delta / (id + 1);
        sum_squares += delta * (distance - mean);
    }
    const double threshold = mean + sigma * std::sqrt(sum_squares / points.size());
    for (std::size_t id = 0; id < points.size(); ++id)
        if (distances[id] <= threshold) write(points[id].x, points[id].y, points[id].z);
}
}
