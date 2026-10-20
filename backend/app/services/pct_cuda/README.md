# 内置 PCT CUDA 核心

本目录的 `tomogram.py` 与 `kernels.py` 复制自 `PCT_planner/tomography/scripts/`，保留原算法；唯一的导入适配是将 `from kernels import *` 改为包内相对导入。原项目以 GNU GPL version 2 发布，许可全文见 `LICENSE`。这里不包含 `ros_loc_nav` 的运行时路径、脚本入口或资源文件。

`pct_tomogram_worker.py` 是当前平台自己的 PCD 读取、参数校验与 pickle 写入适配层。发布包含本目录代码的整体软件前，应单独核对许可义务；根目录 MIT 声明不能覆盖这里的上游许可。
