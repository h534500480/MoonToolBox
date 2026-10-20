# PCD 切片板块：内置 PCT 层析生成

PCD 切片页提供独立的“PCT 层析 pickle”操作，复用输入 PCD 和输出目录。输入可为单个 `.pcd` 或目录顶层的多个 `.pcd`；输出固定为 `pct/tomogram.pickle`。默认拒绝覆盖，勾选后才可重新生成。不会修改机器人或在线地图。

页面可选 CPU（默认）或 CUDA GPU。两种模式沿用同一套地图参数、栅格几何、五通道 float32 pickle、`map` 坐标系、来源指纹和原子写入。后端 `app/services/pct_tomogram_jobs.py` 管理独立进程、日志和取消，`pct_tomogram_worker.py` 按模式分派。CPU 模式调用本项目 `cpp/src/pct_tomogram_cpu` 移植的 C++ 核心；CUDA 模式调用内置 `app/services/pct_cuda` 的原版 CuPy 算法。运行时均不访问 `ros_loc_nav`。

源码模式使用 CPU 前，先安装 `python -m pip install -r backend/requirements-pct-cpu.txt`，再在项目根目录执行 `cmake -S cpp -B cpp/build` 和 `cmake --build cpp/build --target pct_tomogram_cpu --config Release`。后端从当前项目的 `cpp/build` 加载动态库；不接受前端填写外部库路径。CPU 模式不需要 CuPy/CUDA，可调整线程数与栅格内存预算；CUDA 模式按显卡驱动安装适配的 CuPy，当前 CUDA 13 开发环境可使用 `python -m pip install -r backend/requirements-pct-cuda.txt`。不要同时安装多个 CuPy 变体。

CPU 模式逐个读取 PCD：第一遍统计边界，第二遍按 10 万点批次累计到 C++ 核心，不把整张地图同时拼进 Python；但 Open3D 读取时仍需单个 PCD 分片能够放入内存。CPU 栅格预算在创建原生对象前估算；CUDA 模式仍一次持有全部点云及 GPU 栅格。当前开发机已用小型 ASCII PCD 完成 CPU 生成及预览回归，真实多 GB 地图性能尚未验证。

当前独立 Windows 发行包尚未内置 PCT 工作进程，CPU/CUDA 生成接口都会明确拒绝；这不影响源码模式。局域网页面仍需 HTTPS 与服务端访问令牌。移植的 CPU 核心来源包标注 MIT；CUDA 原始算法保留 `pct_cuda/LICENSE` 中的 GPLv2 许可，整体发布前须核对分发义务。
