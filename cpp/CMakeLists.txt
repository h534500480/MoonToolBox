# 功能说明：只构建平台四模块依赖的计算程序。
cmake_minimum_required(VERSION 3.16)
project(ros_tool_suite_cpp LANGUAGES CXX)

# 发行版静态链接 MSVC 运行库，四个算法程序不依赖目标机安装开发工具。
option(ROS_PLATFORM_STATIC_RUNTIME "静态链接发行版 MSVC 运行库" OFF)
if(MSVC AND ROS_PLATFORM_STATIC_RUNTIME)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# 多配置生成器与后端约定同一可执行文件位置。
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE ${CMAKE_BINARY_DIR})
if(MSVC)
    add_compile_options(/utf-8)
endif()

set(COMMON_INCLUDE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/include)

add_executable(pcd_map_cli
    src/pcd_map_cli/main.cpp
    src/mapping/pcd_reader.cpp
    src/mapping/map_builder.cpp
    src/mapping/exporters.cpp
)

target_include_directories(pcd_map_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(pcd_tile_cli
    src/pcd_tile_cli/main.cpp
    src/slicing/tile_splitter.cpp
    src/mapping/pcd_reader.cpp
)
target_include_directories(pcd_tile_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(global_relocalization_cli
    src/global_relocalization_cli/main.cpp
    src/mapping/global_relocalization.cpp
    src/mapping/pcd_reader.cpp
)
target_include_directories(global_relocalization_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(nav_pcd_preview_cli
    src/nav_pcd_preview_cli/main.cpp
    src/mapping/pcd_reader.cpp
)
target_include_directories(nav_pcd_preview_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(mapping_edit_cli
    src/mapping_edit_cli/main.cpp
    src/mapping_edit_cli/neighborhood.cpp
    src/mapping/pcd_reader.cpp
)
target_include_directories(mapping_edit_cli PRIVATE ${COMMON_INCLUDE_DIR})

# PCT CPU 原生核心不依赖 ROS、PCL 或 CUDA；PCD 由 Python 工作进程逐片读取。
add_library(pct_tomogram_cpu SHARED src/pct_tomogram_cpu/pct_tomogram_cpu.cpp)
set_target_properties(pct_tomogram_cpu PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}
    LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR})
find_package(OpenMP QUIET)
if(OpenMP_CXX_FOUND)
    target_link_libraries(pct_tomogram_cpu PRIVATE OpenMP::OpenMP_CXX)
endif()
