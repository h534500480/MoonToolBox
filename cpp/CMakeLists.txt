cmake_minimum_required(VERSION 3.16)
if(POLICY CMP0091)
    cmake_policy(SET CMP0091 NEW)
endif()
project(ros_tool_suite_cpp LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(MSVC)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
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

add_executable(network_scan_cli
    src/network_cli/main.cpp
    src/network/scanner.cpp
)
target_include_directories(network_scan_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(costmap_cli
    src/costmap_cli/main.cpp
    src/perception/costmap_player.cpp
)
target_include_directories(costmap_cli PRIVATE ${COMMON_INCLUDE_DIR})

add_executable(ros_tool_suite_gui WIN32
    src/gui/main.cpp
)
target_include_directories(ros_tool_suite_gui PRIVATE ${COMMON_INCLUDE_DIR})

set(LAUNCHER_RESOURCE_FILES)
set(LAUNCHER_ICON_FILE "${CMAKE_CURRENT_SOURCE_DIR}/../assets/icons/runtime/setup.ico")
if(NOT EXISTS "${LAUNCHER_ICON_FILE}")
    set(LAUNCHER_ICON_FILE "${CMAKE_CURRENT_SOURCE_DIR}/../assets/icons/runtime/moontoolbox.ico")
endif()
if(EXISTS "${LAUNCHER_ICON_FILE}")
    configure_file(
        src/launcher/launcher.rc.in
        ${CMAKE_CURRENT_BINARY_DIR}/launcher.rc
        @ONLY
    )
    list(APPEND LAUNCHER_RESOURCE_FILES ${CMAKE_CURRENT_BINARY_DIR}/launcher.rc)
endif()

add_executable(moon_toolbox_launcher WIN32
    src/launcher/main.cpp
    ${LAUNCHER_RESOURCE_FILES}
)
target_link_libraries(moon_toolbox_launcher PRIVATE shell32)
