# PCT CPU 层析核心

`pct_tomogram_cpu.cpp` 移植自 `ros_func_nav2/src/pct_tomogram_cpu.cpp`，该 ROS 包的 `package.xml` 标注 MIT 许可。这里只迁入不依赖 ROS、PCL、CUDA 的五通道 CPU 核心和 C ABI。PCD 读取由当前项目后端使用 Open3D 逐片、分批完成，不调用外部导航工程，也不依赖目标机安装 ROS/PCL。
