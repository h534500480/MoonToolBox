// 功能说明：流式处理离线 PCD 原始点，支持完整输出、旧版视锥查询和点云编辑。
#include "ros_tool_suite/mapping/pcd_reader.hpp"
#include "neighborhood.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iomanip>
#include <iostream>
#include <limits>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {
struct Point { float x, y, z; };
struct VoxelKey {
    std::int64_t x, y, z;
    bool operator==(const VoxelKey& other) const { return x == other.x && y == other.y && z == other.z; }
};
struct VoxelHash {
    std::size_t operator()(const VoxelKey& key) const {
        std::size_t hash = 1469598103934665603ULL;
        for (const auto value : {key.x, key.y, key.z}) {
            hash ^= std::hash<std::int64_t>{}(value);
            hash *= 1099511628211ULL;
        }
        return hash;
    }
};
struct Bounds {
    std::array<double, 3> min{INFINITY, INFINITY, INFINITY};
    std::array<double, 3> max{-INFINITY, -INFINITY, -INFINITY};
    void add(Point p) {
        const double values[] = {p.x, p.y, p.z};
        for (int i = 0; i < 3; ++i) { min[i] = std::min(min[i], values[i]); max[i] = std::max(max[i], values[i]); }
    }
};
struct Args {
    std::string mode, input, output, filter, repair_kind, repair_boundary, repair_corners, repair_exclusions, repair_samples;
    double repair_spacing = .03, repair_tolerance = .025, repair_radius = .3;
    std::array<double, 2> repair_z{-1, 1};
    std::size_t budget = 60000;
    std::size_t neighbors = 0;
    double radius = 0, near_share = 0.75, leaf = 0, sigma = 0;
    bool inside = true;
    bool voxel_original = false;
    std::array<double, 3> camera{0, 0, 0}, min{0, 0, 0}, max{0, 0, 0};
    std::array<double, 16> matrix{};
    std::vector<std::array<double, 2>> polygon;
};
std::vector<double> numbers(const std::string& input, char separator) {
    std::stringstream stream(input);
    std::string part;
    std::vector<double> values;
    while (std::getline(stream, part, separator)) {
        char* end = nullptr;
        const double value = std::strtod(part.c_str(), &end);
        if (end == part.c_str() || *end != '\0' || !std::isfinite(value)) throw std::runtime_error("invalid numeric argument");
        values.push_back(value);
    }
    return values;
}
template <std::size_t N> std::array<double, N> fixed(const std::string& input) {
    const auto values = numbers(input, ',');
    if (values.size() != N) throw std::runtime_error("invalid vector length");
    std::array<double, N> result{};
    std::copy(values.begin(), values.end(), result.begin());
    return result;
}
Args parse(int argc, char** argv) {
    Args args;
    for (int i = 1; i < argc; ++i) {
        const std::string flag = argv[i];
        if (i + 1 >= argc) throw std::runtime_error("missing value for " + flag);
        const std::string value = argv[++i];
        if (flag == "--mode") args.mode = value;
        else if (flag == "--input") args.input = value;
        else if (flag == "--output") args.output = value;
        else if (flag == "--budget") args.budget = static_cast<std::size_t>(std::stoull(value));
        else if (flag == "--camera") args.camera = fixed<3>(value);
        else if (flag == "--radius") args.radius = fixed<1>(value)[0];
        else if (flag == "--neighbors") args.neighbors = static_cast<std::size_t>(std::stoull(value));
        else if (flag == "--sigma") args.sigma = fixed<1>(value)[0];
        else if (flag == "--near-share") args.near_share = fixed<1>(value)[0];
        else if (flag == "--repair-kind") args.repair_kind = value;
        else if (flag == "--repair-boundary") args.repair_boundary = value;
        else if (flag == "--repair-corners") args.repair_corners = value;
        else if (flag == "--repair-exclusions") args.repair_exclusions = value;
        else if (flag == "--repair-samples") args.repair_samples = value;
        else if (flag == "--repair-radius") args.repair_radius = fixed<1>(value)[0];
        else if (flag == "--repair-spacing") args.repair_spacing = fixed<1>(value)[0];
        else if (flag == "--repair-tolerance") args.repair_tolerance = fixed<1>(value)[0];
        else if (flag == "--repair-z") args.repair_z = fixed<2>(value);
        else if (flag == "--filter") args.filter = value;
        else if (flag == "--min") args.min = fixed<3>(value);
        else if (flag == "--max") args.max = fixed<3>(value);
        else if (flag == "--inside") args.inside = value == "1";
        else if (flag == "--leaf") args.leaf = fixed<1>(value)[0];
        else if (flag == "--voxel-original") args.voxel_original = value == "1";
        else if (flag == "--matrix") args.matrix = fixed<16>(value);
        else if (flag == "--polygon") {
            std::stringstream stream(value); std::string vertex;
            while (std::getline(stream, vertex, ';')) args.polygon.push_back(fixed<2>(vertex));
        } else throw std::runtime_error("unknown argument: " + flag);
    }
    if (args.input.empty() || args.output.empty() || (args.mode != "sample" && args.mode != "view" && args.mode != "full" && args.mode != "display" && args.mode != "filter" && args.mode != "repair")) throw std::runtime_error("invalid mode or path");
    if ((args.mode == "sample" || args.mode == "view") && (args.budget < 1000 || args.budget > (args.mode == "view" ? 5000000U : 1000000U))) throw std::runtime_error("invalid display budget");
    if (args.mode == "sample" && (args.radius < 0 || args.near_share < 0 || args.near_share > 1)) throw std::runtime_error("invalid sample neighborhood");
    if (args.mode == "display" && (args.leaf < .001 || args.leaf > 100)) throw std::runtime_error("invalid display voxel leaf");
    if (args.mode == "filter" && args.filter != "box" && args.filter != "screenPolygon" && args.filter != "voxel" && args.filter != "sor" && args.filter != "radius") throw std::runtime_error("unsupported large-cloud filter");
    if (args.filter == "voxel" && (args.leaf < .001 || args.leaf > 100)) throw std::runtime_error("invalid voxel leaf");
    if ((args.filter == "sor" || args.filter == "radius") && (args.neighbors < 1 || args.neighbors > 100)) throw std::runtime_error("invalid neighbor count");
    if (args.filter == "sor" && (args.sigma < .01 || args.sigma > 10)) throw std::runtime_error("invalid SOR sigma");
    if (args.filter == "radius" && (args.radius < .001 || args.radius > 100)) throw std::runtime_error("invalid filter radius");
    if (args.filter == "box") for (int i = 0; i < 3; ++i) if (args.min[i] > args.max[i]) throw std::runtime_error("invalid box bounds");
    if (args.filter == "screenPolygon" && args.polygon.size() < 3) throw std::runtime_error("polygon needs three vertices");
    return args;
}
bool inside_polygon(double x, double y, const std::vector<std::array<double, 2>>& polygon) {
    bool result = false;
    for (std::size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const auto& a = polygon[i]; const auto& b = polygon[j];
        if ((a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) result = !result;
    }
    return result;
}
bool selected(Point p, const Args& args) {
    if (args.filter == "box") return p.x >= args.min[0] && p.x <= args.max[0] && p.y >= args.min[1] && p.y <= args.max[1] && p.z >= args.min[2] && p.z <= args.max[2];
    const auto& m = args.matrix;
    const double w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
    if (w <= 0) return false;
    const double x = (m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) / w;
    const double y = (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) / w;
    const double z = (m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]) / w;
    return z >= -1 && z <= 1 && inside_polygon(x, y, args.polygon);
}
void write_count(std::ostream& stream, std::size_t count) { stream << std::setw(20) << std::setfill('0') << count; }
void write_header(std::ofstream& output, std::size_t count) {
    output << "# .PCD v0.7\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH ";
    write_count(output, count);
    output << "\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS ";
    write_count(output, count);
    output << "\nDATA binary\n";
}
void report(std::size_t count, const Bounds& bounds, const std::string& extra = "") {
    std::cout << "{\"point_count\":" << count << ",\"bounds\":[";
    for (int i = 0; i < 3; ++i) {
        if (i) std::cout << ',';
        std::cout << (std::isfinite(bounds.min[i]) ? bounds.min[i] : 0.0);
    }
    for (int i = 0; i < 3; ++i) std::cout << ',' << (std::isfinite(bounds.max[i]) ? bounds.max[i] : 0.0);
    std::cout << "]" << extra << "}";
}
#include "surface_repair.hpp"

void filter(const Args& args, const ros_tool_suite::mapping::PCDReader& reader) {
    std::ofstream output(args.output, std::ios::binary);
    if (!output) throw std::runtime_error("failed to create output PCD");
    write_header(output, 0);
    std::size_t count = 0;
    Bounds bounds;
    if (args.filter == "sor" || args.filter == "radius") {
        mapping_edit::filter_neighbors(reader, args.filter, args.neighbors, args.radius, args.sigma,
            [&](float x, float y, float z) {
                const Point p{x, y, z};
                output.write(reinterpret_cast<const char*>(&p), sizeof(p)); bounds.add(p); ++count;
                if (!output) throw std::runtime_error("failed to write filtered PCD");
            });
    } else if (args.filter == "voxel") {
        struct Cell { double x = 0, y = 0, z = 0; std::size_t n = 0; Point original{}; };
        std::unordered_map<VoxelKey, Cell, VoxelHash> cells;
        reader.for_each_xyz([&](float x, float y, float z) {
            if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
            const VoxelKey key{static_cast<std::int64_t>(std::floor(x / args.leaf)), static_cast<std::int64_t>(std::floor(y / args.leaf)), static_cast<std::int64_t>(std::floor(z / args.leaf))};
            auto& cell = cells[key];
            if (cell.n == 0) cell.original = Point{x, y, z};
            cell.x += x; cell.y += y; cell.z += z; ++cell.n;
            if (cells.size() > 4000000) throw std::runtime_error("voxel cells exceed memory guard; increase leaf or crop first");
        });
        for (const auto& [key, cell] : cells) {
            // PCT 栅格分类不能使用体素质心落格；仅该模式保留源点坐标。
            const Point p = args.voxel_original ? cell.original : Point{static_cast<float>(cell.x / cell.n), static_cast<float>(cell.y / cell.n), static_cast<float>(cell.z / cell.n)};
            output.write(reinterpret_cast<const char*>(&p), sizeof(p)); bounds.add(p); ++count;
        }
    } else {
        reader.for_each_xyz([&](float x, float y, float z) {
            const Point p{x, y, z};
            if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z) || selected(p, args) != args.inside) return;
            output.write(reinterpret_cast<const char*>(&p), sizeof(p)); bounds.add(p); ++count;
        });
    }
    if (!output) throw std::runtime_error("failed to write output PCD");
    output.seekp(0); write_header(output, count); output.close();
    report(count, bounds);
}
void reservoir(std::vector<Point>& points, std::size_t capacity, std::uint64_t seen, Point point, std::mt19937_64& random) {
    if (capacity == 0) return;
    if (points.size() < capacity) points.push_back(point);
    else {
        std::uniform_int_distribution<std::uint64_t> pick(0, seen - 1);
        const auto index = pick(random);
        if (index < capacity) points[static_cast<std::size_t>(index)] = point;
    }
}
void sample(const Args& args, const ros_tool_suite::mapping::PCDReader& reader) {
    std::mt19937_64 random(0x5170ULL);
    const auto near_budget = static_cast<std::size_t>(std::round(args.budget * args.near_share));
    std::vector<Point> near, far;
    near.reserve(args.budget); far.reserve(args.budget);
    std::uint64_t near_seen = 0, far_seen = 0, count = 0;
    Bounds bounds;
    reader.for_each_xyz([&](float x, float y, float z) {
        const Point p{x, y, z};
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
        ++count; bounds.add(p);
        const double dx = x - args.camera[0], dy = y - args.camera[1], dz = z - args.camera[2];
        if (args.radius > 0 && dx * dx + dy * dy + dz * dz <= args.radius * args.radius) reservoir(near, args.budget, ++near_seen, p, random);
        else reservoir(far, args.budget, ++far_seen, p, random);
    });
    std::size_t near_count = std::min(near.size(), near_budget);
    const auto far_count = std::min(far.size(), args.budget - near_count);
    near_count = std::min(near.size(), args.budget - far_count);
    std::ofstream output(args.output, std::ios::binary);
    if (!output) throw std::runtime_error("failed to create sample");
    // 渐增显示按比例交织近区与远区，暂停在任意前缀时仍可看到全局轮廓。
    const auto total = near_count + far_count;
    std::size_t near_written = 0, far_written = 0;
    for (std::size_t i = 0; i < total; ++i) {
        const auto next_near = (i + 1) * near_count / total;
        const auto& point = next_near > near_written ? near[near_written++] : far[far_written++];
        output.write(reinterpret_cast<const char*>(&point), sizeof(Point));
    }
    if (!output) throw std::runtime_error("failed to write sample");
    report(static_cast<std::size_t>(count), bounds);
}
/** 按投影矩阵逐点筛选当前视锥；超过预算时不输出截断地图，避免误导人工编辑。 */
void view(const Args& args, const ros_tool_suite::mapping::PCDReader& reader) {
    std::vector<Point> visible;
    visible.reserve(args.budget);
    Bounds bounds;
    std::size_t total = 0, visible_count = 0;
    const auto& m = args.matrix;
    reader.for_each_xyz([&](float x, float y, float z) {
        const Point p{x, y, z};
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
        ++total;
        bounds.add(p);
        const double w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w <= 0) return;
        const double px = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
        const double py = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        const double pz = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
        if (px < -1 || px > 1 || py < -1 || py > 1 || pz < -1 || pz > 1) return;
        ++visible_count;
        if (visible_count <= args.budget) visible.push_back(p);
        else if (visible_count == args.budget + 1) std::vector<Point>().swap(visible);
    });
    std::ofstream output(args.output, std::ios::binary);
    if (!output) throw std::runtime_error("failed to create view output");
    if (visible_count <= args.budget) output.write(reinterpret_cast<const char*>(visible.data()), static_cast<std::streamsize>(visible.size() * sizeof(Point)));
    if (!output) throw std::runtime_error("failed to write view output");
    report(total, bounds, ",\"visible_count\":" + std::to_string(visible_count) + ",\"over_budget\":" + (visible_count > args.budget ? "true" : "false"));
}
/** 完整预览直接流式写盘，不按相机位置或点数上限截取原始点。 */
void full(const Args& args, const ros_tool_suite::mapping::PCDReader& reader) {
    std::ofstream output(args.output, std::ios::binary);
    if (!output) throw std::runtime_error("failed to create full point cloud output");
    Bounds bounds;
    std::size_t count = 0;
    reader.for_each_xyz([&](float x, float y, float z) {
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
        const Point point{x, y, z};
        output.write(reinterpret_cast<const char*>(&point), sizeof(point));
        if (!output) throw std::runtime_error("failed to write full point cloud output; check free disk space");
        bounds.add(point);
        ++count;
    });
    output.close();
    if (!output) throw std::runtime_error("failed to finish full point cloud output; check free disk space");
    report(count, bounds);
}
/** 每格保留第一个真实 XYZ 点；只减少显示传输，不改变原始 PCD 或编辑输入。 */
void display(const Args& args, const ros_tool_suite::mapping::PCDReader& reader) {
    std::ofstream output(args.output, std::ios::binary);
    if (!output) throw std::runtime_error("failed to create display point cloud output");
    std::unordered_set<VoxelKey, VoxelHash> seen;
    Bounds bounds;
    std::size_t count = 0, shown = 0;
    reader.for_each_xyz([&](float x, float y, float z) {
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
        const Point point{x, y, z};
        ++count;
        bounds.add(point);
        const VoxelKey key{static_cast<std::int64_t>(std::floor(x / args.leaf)),
                           static_cast<std::int64_t>(std::floor(y / args.leaf)),
                           static_cast<std::int64_t>(std::floor(z / args.leaf))};
        if (!seen.insert(key).second) return;
        output.write(reinterpret_cast<const char*>(&point), sizeof(point));
        if (!output) throw std::runtime_error("failed to write display point cloud output; check free disk space");
        ++shown;
    });
    output.close();
    if (!output) throw std::runtime_error("failed to finish display point cloud output; check free disk space");
    report(count, bounds, ",\"display_count\":" + std::to_string(shown));
}
}
int main(int argc, char** argv) {
    try {
        const auto args = parse(argc, argv);
        ros_tool_suite::mapping::PCDReader reader(args.input);
        reader.read_header();
        if (args.mode == "sample") sample(args, reader);
        else if (args.mode == "view") view(args, reader);
        else if (args.mode == "full") full(args, reader);
        else if (args.mode == "display") display(args, reader);
        else if (args.mode == "repair") repair_surface(args, reader);
        else filter(args, reader);
        return 0;
    } catch (const std::bad_alloc&) {
        std::cerr << "point cloud processing ran out of RAM; crop or voxel first\n";
        return 1;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
