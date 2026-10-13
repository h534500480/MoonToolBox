// 功能说明：对完整 PCD 构建空间索引，执行精确的 SOR 与半径离群点过滤。
#pragma once

#include <cstddef>
#include <functional>
#include <string>

namespace ros_tool_suite::mapping { class PCDReader; }

namespace mapping_edit {
using PointWriter = std::function<void(float, float, float)>;

// 读取所有有效 XYZ；回调只接收保留点，输出文件由调用方负责。
void filter_neighbors(const ros_tool_suite::mapping::PCDReader& reader,
                      const std::string& kind, std::size_t neighbors,
                      double radius, double sigma, const PointWriter& write);
}
