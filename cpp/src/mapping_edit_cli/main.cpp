// 功能说明：流式处理离线 PCD 原始点，并按相机邻域输出有限预算的三维预览。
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
    std::string mode, input, output, filter;
    std::size_t budget = 60000;
    std::size_t neighbors = 0;
    double radius = 0, near_share = 0.75, leaf = 0, sigma = 0;
    bool inside = true;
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
        else if (flag == "--filter") args.filter = value;
        else if (flag == "--min") args.min = fixed<3>(value);
        else if (flag == "--max") args.max = fixed<3>(value);
        else if (flag == "--inside") args.inside = value == "1";
        else if (flag == "--leaf") args.leaf = fixed<1>(value)[0];
        else if (flag == "--matrix") args.matrix = fixed<16>(value);
        else if (flag == "--polygon") {
            std::stringstream stream(value); std::string vertex;
            while (std::getline(stream, vertex, ';')) args.polygon.push_back(fixed<2>(vertex));
        } else throw std::runtime_error("unknown argument: " + flag);
    }
    if (args.input.empty() || args.output.empty() || (args.mode != "sample" && args.mode != "filter")) throw std::runtime_error("invalid mode or path");
    if (args.mode == "sample" && (args.budget < 1000 || args.budget > 300000 || args.radius < 0 || args.near_share < 0 || args.near_share > 1)) throw std::runtime_error("invalid sample budget");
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
void report(std::size_t count, const Bounds& bounds) {
    std::cout << "{\"point_count\":" << count << ",\"bounds\":[";
    for (int i = 0; i < 3; ++i) {
        if (i) std::cout << ',';
        std::cout << (std::isfinite(bounds.min[i]) ? bounds.min[i] : 0.0);
    }
    for (int i = 0; i < 3; ++i) std::cout << ',' << (std::isfinite(bounds.max[i]) ? bounds.max[i] : 0.0);
    std::cout << "]}";
}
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
        struct Cell { double x = 0, y = 0, z = 0; std::size_t n = 0; };
        std::unordered_map<VoxelKey, Cell, VoxelHash> cells;
        reader.for_each_xyz([&](float x, float y, float z) {
            if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return;
            const VoxelKey key{static_cast<std::int64_t>(std::floor(x / args.leaf)), static_cast<std::int64_t>(std::floor(y / args.leaf)), static_cast<std::int64_t>(std::floor(z / args.leaf))};
            auto& cell = cells[key]; cell.x += x; cell.y += y; cell.z += z; ++cell.n;
            if (cells.size() > 4000000) throw std::runtime_error("voxel cells exceed memory guard; increase leaf or crop first");
        });
        for (const auto& [key, cell] : cells) {
            const Point p{static_cast<float>(cell.x / cell.n), static_cast<float>(cell.y / cell.n), static_cast<float>(cell.z / cell.n)};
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
    output.write(reinterpret_cast<const char*>(near.data()), static_cast<std::streamsize>(near_count * sizeof(Point)));
    output.write(reinterpret_cast<const char*>(far.data()), static_cast<std::streamsize>(far_count * sizeof(Point)));
    if (!output) throw std::runtime_error("failed to write sample");
    report(static_cast<std::size_t>(count), bounds);
}
}
int main(int argc, char** argv) {
    try {
        const auto args = parse(argc, argv);
        ros_tool_suite::mapping::PCDReader reader(args.input);
        reader.read_header();
        if (args.mode == "sample") sample(args, reader); else filter(args, reader);
        return 0;
    } catch (const std::bad_alloc&) {
        std::cerr << "point cloud processing ran out of RAM; crop or voxel first\n";
        return 1;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
