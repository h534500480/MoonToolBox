# 任务日志

## 2026-12-10｜提交并同步主分支

- 任务目标：整理并推送 `main` 工作区内已有的源码、脚本和文档变更。
- 修改文件：`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`、`README.md`，以及 `backend/`、`cpp/`、`frontend/src/`、`scripts/` 下的 PCD 发行、切片和导航相关文件。
- 主要变更：默认发行配置裁剪为两个 PCD 工具，切片保留点云强度，离线占据地图增加材质与阴影渲染。同步项目地图中的打包入口和渲染说明。
- 验证：Vite 构建通过。Windows MSVC 构建通过 `pcd_map_cli`、`pcd_tile_cli` 和 `moon_toolbox_launcher`。用 ASCII PCD 样例确认切片保留强度值。改动的 Python 和 PowerShell 文件通过语法检查。
- 风险、限制或尚未验证项：尚未验证完整安装包、Android 构建、真实地图或机器人联调。未接入的 `AppLauncher.vue`、未引用的 Android 构建资源和两份本地 ZIP 保留在工作区。

## 2026-09-20

- 任务目标：修复 PCD 切片时把输入点云强度固定写为零的问题。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/pcd_reader.hpp`
  - `cpp/src/mapping/pcd_reader.cpp`
  - `cpp/src/slicing/tile_splitter.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：新增 `PCDReader::for_each_xyzi()`，从 ASCII 或 binary PCD 读取 `intensity` 并传递给切片器；没有该字段时以 `0.0F` 兼容回退。`FIELDS` 的字段名统一转小写，因此可识别 CloudCompare 导出的 `Intensity`。切片器改为写入读取到的强度值。
- 风险、限制或尚未验证项：当前读取实现与既有 XYZ 读取器一致，假设 `x/y/z/intensity` 均为 4 字节浮点字段；尚未使用真实 Qidi PCD 执行端到端切片验证。

## 2026-08-21

- 任务目标：修复 `pcd_map` 导出的 PGM/YAML 语义，使其能输出未知区、可通行区和障碍区，并更接近 `nav2` 地图逻辑。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/types.hpp`
  - `cpp/src/mapping/exporters.cpp`
  - `src/ros_tool_suite/tools/pcd_slam_map_tool.py`
  - `backend/app/services/cpp_runner.py`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 为地图导出参数补充 `unknown_gray=205`，沿用 `free_gray=254`、`obstacle_gray=0` 的三态灰度方案。
  - 修复 C++ `write_pgm()`：原先把 `Unknown` 和 `Walkable` 一起写成 free；现在改为 `Obstacle -> 0`、`Walkable -> 254`、`Unknown -> 205`。
  - 修复旧 Python 兼容实现的 `write_pgm()`，保持与 C++ 主线一致。
  - 在导出的 YAML 中显式写入 `mode: trinary`，避免依赖加载侧默认行为。
  - 后端摘要和前端结果卡片增加“未知格”统计，便于直接判断地图是否保留 unknown。
- 已确认：
  - `cd frontend && npm run build` 构建通过。
  - `src/ros_tool_suite/tools/pcd_slam_map_tool.py` 已通过 `py_compile`。
- 风险、限制或尚未验证项：
  - 尚未使用真实 PCD 重新生成并在 `nav2 map_server` 中在线验证效果。
  - 在修复 C++ 环境前，本机重新编译 `pcd_map_cli` 曾失败，错误是 MSVC 无法找到标准头文件如 `<filesystem>`、`<functional>`、`<exception>`。

- 任务目标：修复仓库内 C++ CLI 的 PowerShell 编译环境，使普通终端中也能正确调用 MSVC 标准库与 Windows SDK。
- 修改文件：
  - `scripts/import_vsdev_env.ps1`
  - `scripts/install_local.ps1`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `scripts/import_vsdev_env.ps1`，通过 `vswhere + VsDevCmd.bat` 把 VS Build Tools 的 `INCLUDE`、`LIB`、`LIBPATH` 和相关 PATH 导入当前 PowerShell 会话。
  - `scripts/install_local.ps1` 在调用 `cmake` 编译 C++ CLI 前自动导入 VS C++ 编译环境，避免普通 PowerShell 中 `cl.exe` 缺失标准头路径。
- 已确认：
  - 当前机器已识别到 `C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools`。
  - 在导入环境后，`cmake --build cpp/build --target pcd_map_cli --config Release` 已编译通过。
- 风险、限制或尚未验证项：
  - 本次只实测了 `pcd_map_cli` 目标，尚未在同一会话里把其余 C++ CLI 全量重编一遍。

## 2026-08-12

- 任务目标：接入 SCAN-Planner 推荐测试话题到 `ros_nav_test`，让新的消息类型可以直接添加到三维主视图进行可视化调试。
- 修改文件：
  - `frontend/src/lib/ros/displayRegistry.ts`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 扩展主视图显示类型识别，新增 `visualization_msgs/msg/Marker`、`scan_planner_msgs/msg/Bspline`、`geometry_msgs/msg/Twist`；同时把 `nav_msgs/msg/Odometry` 归入现有位姿显示通道。
  - 在导航测试页默认可选话题清单中加入 SCAN-Planner 推荐的关键话题，包括 `/lio/cloud_local_base_exact`、`/grid_map/occupancy_inflate`、`/self_inflation`、`/planning/bspline`、`/initial_path`、`/cmd_vel_scanplanner_raw`、`/global_list`、`/a_star_list`、`/init_list`、`/optimal_list`、`/grid_map/sliding_map_bbox` 和 `/planning/data_display`。
  - 三维主视图新增 SCAN 相关渲染能力：
    - `Marker` 支持 `ARROW / SPHERE / CYLINDER / LINE_STRIP / LINE_LIST / SPHERE_LIST`
    - `Bspline` 按控制点、阶数和 knots 前端近似采样为折线
    - `Twist` 基于当前主位姿绘制速度箭头
  - 显示项配置面板同步支持为 `Marker / Bspline / Twist` 调整颜色，便于区分局部点云、膨胀占据图、机体包络和轨迹。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build` 并通过；构建仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - `scan_planner_msgs/msg/Bspline` 当前采用前端近似采样，仅用于调试轨迹形态；若后续需要和 SCAN 内部轨迹求值逐点严格一致，建议再补一个后端或桥接侧精确转换通道。
  - `planning/data_display` 已加入可选话题列表，但当前三维主视图未对 `scan_planner_msgs/msg/DataDisp` 做专门可视化，建议先作为小窗文本/原始消息观察。
  - 2026-08-12 继续修复 `/self_inflation`：确认该话题会在同一 topic 下连续发布多个 `visualization_msgs/msg/Marker`，依赖 `ns + id` 区分前后双圆柱；前端已改为按 `ns + id` 管理同 topic 的多个 Marker，避免第二个圆柱覆盖第一个，同时修正 `CYLINDER` 几何轴向与 ROS `z` 轴对齐。

## 2026-08-05

- 任务目标：排查当前电脑网络条件下 ROS 定位导航测试页是否能拿到 rosbridge 数据。
- 修改文件：
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 记录本次仅做网络与 rosbridge 协议连通性排查，未修改前后端业务代码。
  - 当前页面保存的 ROS 数据源为 `ws://10.10.15.40:9090`，本机可 ping 通 `10.10.15.40` 且 TCP 9090 端口可连接。
  - 本机无法 ping 通 `192.168.123.98`，且没有到 `192.168.123.0/24` 的直连路由；因此页面不能直接访问布在 `192.168.123.98` 的 bridge，除非 `10.10.15.40` 做端口转发或代理。
  - 对 `ws://10.10.15.40:9090` 进行 WebSocket 握手和 rosapi 调用测试，30 秒内未收到握手响应；当前入口不像健康可用的 rosbridge。
  - 用户补充确认：`10.10.15.40` 本机没有 rosbridge websocket，但 `10.10.15.40` 可以访问 `192.168.123.98` 上的 bridge；因此前端需要通过 SSH 隧道、端口转发或路由方式间接访问 `98:9090`。
  - 进一步确认测试需求包含 Android 端，临时 SSH 本地隧道不适合；更合适的是在 `10.10.15.40` 上用 TCP 代理或 DNAT+SNAT 长期暴露 `192.168.123.98:9090`。
- 风险、限制或尚未验证项：
  - 未登录 `10.10.15.40` 或 `192.168.123.98` 查看 rosbridge 进程、端口监听、转发规则和 ROS graph。
  - 尚未在浏览器页面内点击“检测数据源”做 UI 级复测；结论基于本机网络命令和 WebSocket 协议探测。

## 2026-07-21

- 任务目标：修复初始化定位 `/initialpose` 时发时不发的问题。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 导航控制下发改为复用 `ros_nav_test` 页面共享 rosbridge 连接，不再每次单独新建 WebSocket 后立即关闭。
  - 连接配置变化或组件卸载时释放导航控制共享连接，避免继续使用旧 rosbridge 地址。
  - `/initialpose` 消息补充 ROS2 `header.stamp.sec/nanosec`，让消息更接近 RViz 下发格式。
- 已确认：
  - `cd frontend && npm run build` 构建通过。
- 风险、限制或尚未验证项：
  - 尚未连接真实 rosbridge / Nav2 / AMCL 环境验证初始化定位接收成功率。
  - 若机器人端 `/initialpose` 订阅者自身未启动、QoS 不兼容或 rosbridge 网络严重阻塞，仍可能出现机器人端不处理的情况。

- 任务目标：修复 main 分支 ROS 导航测试页在弱网或 rosbridge 不可达时持续重连、可能拖垮机器人侧网络连接的问题。
- 修改文件：
  - `frontend/src/lib/ros/liveAdapter.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/NavTopicPanelList.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `RosbridgeLiveAdapter` 增加连接序号校验，忽略已关闭或被替换的旧 WebSocket 回调。
  - 连接超时和首次连接失败时立即关闭当前 socket，减少半关闭连接和重复重连对 rosbridge 的压力。
  - 增加 `reconnectMaxAttempts`，自动重连达到上限后暂停；用户手动重连会重置计数。
  - 为导航测试页的三维主视图、话题小窗和链路延迟窗口设置 3 秒起步、30 秒封顶、最多 4 次的共享连接重试策略。
  - rosapi 服务调用增加超时保护，避免服务无响应时 Promise 长时间悬挂。
- 已确认：
  - `cd frontend && npm run build` 构建通过。
- 风险、限制或尚未验证项：
  - 尚未在真实机器人弱网环境下验证 SSH 断连问题是否消失。
  - 当前仍保留用户手动重连能力；如果机器人端 rosbridge 本身不可用，页面会在有限重试后暂停而不是持续重试。

## 2026-07-20

- 任务目标：在 ROS 定位导航测试三维主视图右下角显示机器狗当前位置（`base_link` 的 `x/y/z/yaw`）。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 主视图新增“机器狗位置”HUD 卡片，默认显示在三维画布右下角，窄屏下自动改为画布下方整行显示。
  - 优先读取 `TF` 中 `base_link -> fixed_frame` 的变换结果，显示 `x/y/z/yaw(rad)`；若当前没有 `base_link` TF，则回退显示当前主位姿显示项的 pose 缓存，并标记来源为 `pose`。
  - 在 TF 更新、位姿更新、连接状态变化和清空场景时同步刷新 HUD 文案，避免断连后仍显示旧位置。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有既有的 Vite chunk 体积警告。
  - 本轮未连接真实 rosbridge/TF 流做在线验证；当前 `yaw` 按弧度显示。

- 任务目标：修复导航测试小窗在连接成功时重复注册订阅 handler 的问题。
- 修改文件：
  - `frontend/src/components/NavTopicPanelList.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `subscribeActivePanels()`，把小窗活动面板的订阅补齐逻辑收敛到单一入口。
  - `reconnect()` 中的 `onStatusChange(connected)` 回调和 `await adapter.connect()` 成功后的流程都改为复用同一订阅入口，并保留 `unsubscribeMap.has(panel.id)` 去重判断。
  - 修复后，同一轮连接里每个 panel 只会注册一份 handler，不再因为“连接成功回调订一次 + connect 成功后再订一次”导致前端重复消费同一条消息。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有既有的 Vite chunk 体积警告。
  - 本轮未连接真实 rosbridge 复测，只完成了静态修复和前端构建验证。

- 任务目标：排查 ROS 定位导航测试页在 rosbridge + 弱网场景下的订阅链路风险，分析是否存在导致数据延迟累积、机器狗端变卡和 SSH 断连的前端问题。
- 修改文件：
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 仅做代码阅读和风险定位，未改动前后端业务逻辑。
  - 确认主视图、侧边/完整小窗和链路延迟窗口都会通过共享 rosbridge 连接订阅 ROS 话题，但底层 `ROSLIB.Topic` 订阅统一使用 `throttle_rate: 0`、`queue_size: 1`，不会在传输层降低高频点云/位姿话题的进站速率。
  - 确认主视图默认会加载 `/debug/loaded_pointcloud_map`、`/points_aligned`、`/cloud_registered_bl` 三路 `PointCloud2`，链路延迟窗口默认还会额外订阅 `/cloud_registered_body`、`/cloud_registered_bl`、`/points_aligned` 等 7 个高频话题；页面级 Hz 限制只在浏览器收到消息后本地丢弃，不能减少 rosbridge、网络和机器人侧的实际发送压力。
  - 确认 `NavTopicPanelList.vue` 在连接成功回调和 `await connect()` 之后都会执行一轮 `subscribe`，同一 panel 会重复注册 handler；虽然共享连接会合并同 topic 的底层 rosbridge 订阅，但前端同页消息处理会重复执行，增加浏览器和页面状态更新负担。
- 风险、限制或尚未验证项：
  - 本轮未连接真实机器狗或 rosbridge，只基于源码静态分析；“弱网下 SSH 断开”与机器人端 CPU/带宽被 rosbridge 放大占满的关联属于高置信推断，尚未做在线抓包或 rosbridge 日志验证。
  - 尚未在真实环境统计 topic 带宽、消息频率和浏览器内存曲线；后续若要定责，建议补充 rosbridge 端带宽、机器人 CPU、WebSocket backlog 和前端 Performance 录制。

## 2026-07-17

- 任务目标：避免空 reviewed CSV 后手工加点时输出 `placeholder_zero_descriptors` 占位库。
- 修改文件：
  - `backend/app/services/global_relocalization.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `export_reviewed_database` 不再写 `metadata.yaml/candidates.npy/descriptors.npy/ring_keys.npy/sector_keys.npy/candidates.csv` 占位文件，只写给 C++ 消费的 `reviewed_candidates.csv`。
  - 真实 v2 离线库仍必须由 C++ `global_relocalization_cli` 基于 PCD 重新计算 descriptor/ring/sector key 后输出，避免 C++ 中断或未执行时留下全 0 descriptor 假库。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`。
  - 已用临时目录直接调用 `export_reviewed_database` 验证：现在只生成 `reviewed_candidates.csv`。
  - 已存在的 placeholder DB 不会自动修复，需要重新点击“确认候选点”触发 C++ 生成真实库。

## 2026-07-16

- 任务目标：修复全局重定位离线生成未按页面参数写入 descriptor/metadata 的问题。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 修复 C++ runtime YAML 简易解析器的 `trim()`，现在会同时去掉单引号和双引号。
  - 根因是前端参数经后端 PyYAML 写入 `_runtime_global_relocalization_config.yaml` 后，多数数值是 `'0.05'` 这种单引号字符串；旧解析器无法把它解析为数字，导致 `occupancy_resolution_m`、`occupancy_inflate_radius_m` 等标量参数回退 C++ 默认值。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`。
  - 已用 `global_relocalization_db_3/_runtime_global_relocalization_config.yaml` 复测：metadata 正确写出 `occupancy_resolution_m=0.05`、`occupancy_inflate_radius_m=0.05`、`min_range_m=0.2`、`ray_count=5580`。
  - 已有旧 DB 不会自动更新，需要重新确认候选点/重新生成 DB。

- 任务目标：修正手动数值初始化定位的 yaw 单位，使其与三维界面一致。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 手动初始化输入的 yaw 从角度解释改为弧度解释，和 `Nav3DViewer` 交互返回值、原 `/initialpose` 发布链路保持一致。
  - 输入占位文案从 `yaw°` 改为 `yaw(rad)`，状态反馈不再显示角度符号。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build`；未连接真实 ROS 环境实发验证。

- 任务目标：在 ROS 定位导航测试模块中增加手动数值初始化定位入口。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 在“定位与导航控制”卡片中新增 `x/y/z/yaw°` 输入和“确认初始化”按钮。
  - 手动确认后复用既有 `/initialpose` 发布链路，消息类型仍为 `geometry_msgs/msg/PoseWithCovarianceStamped`。
  - `publishInitialPose` 支持传入 z；三维主视图点击初始化仍默认使用 z=0。
  - yaw 输入按角度处理，发布前转换为弧度并生成四元数。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 和 `python -m compileall backend\app`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 未连接真实 rosbridge/ROS 环境实发 `/initialpose` 验证。

## 2026-07-15

- 任务目标：将当前项目离线默认参数改为匹配机器人日志中的在线 query 参数。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 当前项目离线默认 `virtual_lidar.min_range_m` 从 `0.60` 改为 `0.30`。
  - 当前项目离线默认 `virtual_lidar.occupancy_inflate_radius_m` 从 `0.40` 改为 `0.15`。
  - `virtual_lidar.lidar_to_base_rpy_deg` 默认保持 `[0,0,0]`，与日志中的在线 query 一致。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用默认参数小样本生成验证 metadata：`min_range_m=0.3`、`occupancy_inflate_radius_m=0.15`、`lidar_to_base_rpy_deg=[0,0,0]`、`ray_count=5580`。
  - 已有输出目录中的 `_runtime_global_relocalization_config.yaml` 或旧 DB metadata 不会自动更新，需要重新确认候选点/重新生成 DB。

- 任务目标：同步全局重定位离线 Scan Context 默认参数。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将 C++ 内置默认和前端页面默认的 `virtual_lidar.min_range_m` 从 `0.30` 改为 `0.60`。
  - 核对用户给出的其余默认参数：`occupancy_resolution_m=0.25`、FOV/step、LiDAR 外参、descriptor 维度/半径/高度裁剪当前已一致，无需改算法代码。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用无显式配置的小样本生成验证 metadata：`min_range_m=0.6`、`occupancy_resolution_m=0.25`、`horizontal_step_deg=2`、`vertical_step_deg=2`、`ray_count=5580`。
  - 已存在输出目录中的 `_runtime_global_relocalization_config.yaml` 若仍写着旧值，会覆盖 C++ 默认值；需要通过前端重新确认/生成或手动更新运行配置。

## 2026-07-14

- 任务目标：撤销基于异常候选点非零 cell 统计的 sector 级稀疏化，只保留每条射线 first-return 约束。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 删除 `nearest_first_return_per_sector` 逻辑，恢复为每条射线取第一个命中点后写入对应 `ring/sector`，同一 descriptor cell 内按高度最大值聚合。
  - 移除 metadata 中的 `descriptor_occlusion_policy: nearest_first_return_per_sector`，避免误导在线/离线一致性检查。
  - 保留 ray casting 本身的 first-return 行为：命中第一个占据体素后立即返回，不继续沿同一射线写入后方结构。
- 风险、限制或尚未验证项：
  - 已按用户说明不再参考此前候选 77 的 `query_nonzero_cells/database_nonzero_cells` 异常统计。
  - 后续仍需要重新编译并重新生成 DB 后，机器人端才能使用这版离线 descriptor。

- 任务目标：让离线 Scan Context descriptor 只保留 first-return，并降低离线库相对在线 query 的过稠密问题。（已被上一条撤销 sector 级稀疏化，仅保留每射线 first-return）
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 保持 ray casting 每条射线命中第一个占据体素后立即返回，不继续写入射线后方墙、柱子或边界。
  - descriptor 写入新增 sector 级遮挡压缩：每个 Scan Context sector 只保留最近的 first-return cell，避免同一方位内多条 2 度射线和多条垂直射线把后方结构一起填进离线 descriptor。
  - metadata 的 `scan_context` 新增 `descriptor_occlusion_policy: nearest_first_return_per_sector`，用于标记离线 descriptor 的稀疏化策略。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`。
  - 已用当前 `global_relocalization_db_3/reviewed_candidates.csv` 临时生成验证：`ray_count=5580`，`ring_keys.npy == descriptors.max(axis=2)`，`sector_keys.npy == descriptors.max(axis=1)`。
  - 正确候选 `manual_77/original_candidate_id=77` 的离线非零 cell 为 `11`，已接近用户日志中的在线 `query_nonzero_cells=12`；当前 reviewed 文件共有 79 行，其中 64 个 `manual_added`、15 个 `auto`。

- 任务目标：按在线调试要求调整全局重定位离线 Scan Context 采样密度和 key 聚合方式。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 前端默认配置和 C++ 内置默认值均将 `virtual_lidar.horizontal_step_deg`、`virtual_lidar.vertical_step_deg` 从 `8.0` 改为 `2.0`。
  - 离线 `ring_keys.npy` 改为每个 ring 对所有 sector 取最大值，`sector_keys.npy` 改为每个 sector 对所有 ring 取最大值。
  - `metadata.yaml` 的 `scan_context` 字段同步改为 `ring_key: ring_max`、`sector_key: sector_max`。
  - 保持人工点 z 语义：前端新打点导出 `z_frame=ground` 与地面 z，C++ 生成库时按 `base_link_height_offset_m` 转换为 base_link z。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `qidi_f15/map.pcd` 小规模生成验证：metadata 中 `horizontal_step_deg=2`、`vertical_step_deg=2`、`ray_count=5580`、`ring_key=ring_max`、`sector_key=sector_max`；`ring_keys.npy == descriptors.max(axis=2)` 且 `sector_keys.npy == descriptors.max(axis=1)`。
  - 已存在输出目录中的 `_runtime_global_relocalization_config.yaml` 若仍写着 8 度，会覆盖 C++ 默认值；需要通过前端重新确认/生成或手动改运行配置后再生成。

- 任务目标：让人工打点的 ground z 按机器人 base_link 高度转换后再生成全局重定位 v2 npy。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `backend/app/services/global_relocalization.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 前端候选点新增 `z_frame` 语义，新打的人工点导出为 `ground`，从已有候选库加载的点默认视为 `base_link`。
  - `reviewed_candidates.csv` 导出新增 `z_frame` 列，C++ 读取到 `z_frame=ground` 时使用 `candidate_sampling.base_link_height_offset_m` 将地面 z 转换到 map 下 base_link z。
  - 兼容旧 reviewed CSV：没有 `z_frame` 且 `source=manual_added`、质量指标仍为 0 的旧人工点，会按 ground z 处理。
  - 直接使用 `manual_candidates.yaml` 时，显式 z 也按地面 z 加 `base_link_height_offset_m`；`z:null` 仍先估计 ground z 再加偏移。
  - 前端参数说明和手动 z 输入占位文案改为强调 `base_link_height_offset_m` 是机器人 base_link 离地高度，手动输入 z 为 ground z。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`，并通过 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `global_relocalization_db_3/reviewed_candidates.csv` 生成到临时目录 `output_db3_ground_z_offset_check` 验证：304 个候选全部保留，manual 点 z 统一转换为 `0.35`，`ring_keys/sector_keys` 与 descriptor 均值一致。
  - 转换后这批 manual 点仍有 210 个 `descriptor_nonzero_ratio < 0.03`，说明低分还与点周围可观测结构或 ray casting 参数有关，不只是 z 语义问题。

- 任务目标：修复人工添加并锁定的全局重定位候选点未完整写入 v2 npy 的问题。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 排查 `global_relocalization_db_3`，确认 `reviewed_candidates.csv` 有 304 行，其中 290 行为 `manual_added`，但旧输出 `candidates.npy/candidates.csv` 只有 99 行。
  - 根因是写 npy 前仍按 `observability.min_*` 阈值过滤低观测质量点，且当前配置 `manual_edit.allow_force_add_low_observability=false`，导致 205 个人工点被拒绝。
  - 调整 C++ 过滤逻辑：`locked=true` 的候选点代表人工审核强制保留，即使观测质量低也进入最终 `candidates.npy/descriptors.npy/ring_keys.npy/sector_keys.npy`；质量指标仍按实际 descriptor 写入。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已用 `global_relocalization_db_3/reviewed_candidates.csv` 生成到临时目录 `output_db3_locked_keep_check` 验证：最终 `candidates.npy=(304,16)`、`descriptors.npy=(304,20,60)`、`ring_keys.npy=(304,20)`、`sector_keys.npy=(304,60)`，`rejected_candidates=0`，ring/sector key 均与 descriptor 均值一致。
  - 未直接覆盖用户的 `global_relocalization_db_3`，需要重新点击确认候选点或重新运行 C++ 生成来刷新该目录。

- 任务目标：根据新版 `GlobalRelocalization_ScanContext_Offline_Update.md` 补齐离线 Scan Context v2 数据库合约。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增并解析 `virtual_lidar.occupancy_inflate_radius_m`，默认值为 `0.40`，前端参数草案同步暴露该项。
  - synthetic LiDAR first-return ray casting 按占据体素膨胀半径做命中判断，用于贴近在线 query 的占据膨胀语义。
  - `metadata.yaml` 按新版文档补齐 `format: v2_scan_context_places`、`num_places`、`candidate_pose_frame`、`synthetic_lidar`、`scan_context` 等合约字段，并保留兼容用的 `virtual_lidar` 字段。
  - 确认候选点和自动生成路径都保持输出 `candidates.npy/descriptors.npy/ring_keys.npy/sector_keys.npy`，其中 `sector_keys.npy` 作为在线检索必需文件记录到项目地图。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `qidi_f15/map.pcd` 小规模生成验证：`candidates.npy=(2,16)`、`descriptors.npy=(2,20,60)`、`ring_keys.npy=(2,20)`、`sector_keys.npy=(2,60)`；`ring_keys/sector_keys` 均与 descriptor 均值一致，metadata 包含 `synthetic_lidar.occupancy_inflate_radius_m=0.4`。

- 任务目标：根据更新后的 `GlobalRelocalization_ScanContext_Offline_Update.md` 再次对齐离线 Scan Context 输出语义。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 保持离线 virtual LiDAR 外参为 `[0,0,0]`，与在线 `/fallback_global_cloud_bl_exact` 的 base_link 语义一致。
  - 将 `base_link_height_offset_m` 默认值改为 `0.35`，自动候选的 `candidates.npy` z 列不再默认等于地面点高度，而是 `ground_z + offset`。
  - clearance 检查改为使用 `base_link z - offset` 作为地面附近检查高度，避免候选 z 抬到 base_link 后漏检低处障碍。
  - 前端参数草案同步更新 `base_link_height_offset_m=0.35` 并明确该参数不是 LiDAR 外参。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `qidi_f15/map.pcd` 小规模生成验证：`candidates.npy=(3,16)`、`descriptors.npy=(3,20,60)`、`ring_keys.npy=(3,20)`、`sector_keys.npy=(3,60)`；`ring_keys/sector_keys` 均与 descriptor 均值一致，metadata 显示 `lidar_to_base_translation_xyz=[0,0,0]` 与 `base_link_height_offset_m=0.35`。

## 2026-07-10

- 任务目标：按 `GlobalRelocalization_ScanContext_Offline_Update.md` 对齐离线 Scan Context 数据库生成逻辑。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `cpp/src/global_relocalization_cli/main.cpp`
  - `backend/app/services/cpp_runner.py`
  - `backend/app/services/global_relocalization.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 离线 virtual LiDAR 默认参数改为与当前在线 `fallback_global_localizer.yaml` query 一致：`min_range_m=0.30`、`vertical_fov_deg=59.0`、`lidar_to_base_translation_xyz=[0,0,0]`、`lidar_to_base_rpy_deg=[0,0,0]`。
  - 新增 `candidate_sampling.base_link_height_offset_m`，自动候选和 `z:null` 人工候选会输出 `ground_z + offset` 作为候选 `base_link` z，避免把地面高度和 base/radar 中心高度混用。
  - C++ 额外导出 `sector_keys.npy [P,num_sectors]`，生成方式为 `mean(descriptor[all_rings, sector])`；CLI、后端返回和 Python 兜底导出同步新增该路径。
  - `metadata.yaml` 继续记录 virtual LiDAR 参数，并新增 `sector_key_shape` 与 `base_link_height_offset_m`，便于检查离线库与在线查询配置是否一致。
  - 前端离线参数草案同步改为在线默认值，`lidar_to_base_translation_xyz` 从 `0,0,0.35` 改为 `0,0,0`。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `qidi_f15/map.pcd` 小规模生成验证：`candidates.npy=(3,16)`、`descriptors.npy=(3,20,60)`、`ring_keys.npy=(3,20)`、`sector_keys.npy=(3,60)`；`ring_keys == descriptors.mean(axis=2)`，`sector_keys == descriptors.mean(axis=1)`。

- 任务目标：统一全局重定位离线 virtual LiDAR 默认参数与在线 query 配置。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - C++ 默认离线 virtual LiDAR 参数改为 `min_range_m=0.50`、`vertical_fov_deg=60.0`、`lidar_to_base_translation_xyz=[0.0,0.0,0.35]`、`lidar_to_base_rpy_deg=[0.0,0.0,0.0]`，与当前建议的在线 query 参数一致。
  - `metadata.yaml` 新增 `virtual_lidar` 参数块，方便后续检查离线库与在线查询配置是否一致。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已小规模运行默认配置生成，metadata 显示 `min_range_m: 0.5`、`vertical_fov_deg: 60`、`lidar_to_base_translation_xyz: [0, 0, 0.35]`。

- 任务目标：修复全局重定位“创建候选点”误用空 reviewed CSV 导致 npy 只有空 shape 的问题。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `backend/app/services/cpp_runner.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 前端在当前界面没有已加载候选点时，不再导出空 `reviewed_candidates.csv`，也不再把候选文件路径传给自动生成流程。
  - 后端收到 `reviewed_candidates.csv` 时会先检查候选数量；若文件为空，则忽略该文件并回落到从 PCD 自动采样，避免生成空 `candidates.npy/descriptors.npy/ring_keys.npy`。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已模拟空 `reviewed_candidates.csv` 调用后端入口，命令未再携带 `--candidates`，输出 `accepted_places=3`，三份 npy 分别为 `(3,16)`、`(3,20,60)`、`(3,20)` 且非零。

- 任务目标：修复全局重定位 manual additions 的 `z:null`、姿态字段解析和 ground z 估计问题。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - manual additions 中 `z: null` 不再保留默认 0，而是按人工点 XY 查邻近 ground cell 并估计 ground z。
  - manual YAML 解析补充 `roll_deg/pitch_deg/yaw_deg/yaw_expand_deg` 字段；v2 输出仍会把 yaw 统一 canonical 到 0。
  - 修复 `yaw_expand_deg` 多行列表项被误识别为新增 addition 的问题。
  - 自动候选和邻域 ground 支撑判断的 ground z 从 `sum_z/count` 改为 15% z 分位，降低墙点或高点抬高 base 的风险。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `z: null` 的 manual YAML 验证：`manual_additions=1`，输出 z 为 `-0.802625` 而不是 0，`candidates.npy` 第 6 列仍为 0，descriptor/ring key 非零。
  - 已用 `qidi_f15/map.pcd` 小规模自动采样验证：`accepted_places=3`，v2 输出未按 yaw 展开。

- 任务目标：将全局重定位离线数据库输出改为 v2 place-level 格式，不再按 yaw 展开候选行。
- 修改文件：
  - `cpp/src/mapping/global_relocalization.cpp`
  - `cpp/src/global_relocalization_cli/main.cpp`
  - `backend/app/services/global_relocalization.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - C++ 自动采样和 reviewed CSV 输入统一按 xyz 归并为 place，每个可站立位置只生成一条记录。
  - `candidates.npy` 改为 v2 列定义：第 0 列 `place_id`，第 6 列 `canonical_yaw_deg`，当前固定为 `0.0`；descriptor/ring key 均在 canonical yaw=0 下计算。
  - C++ 输出 `metadata.yaml` 标记 `format_version: 2`、`candidate_row_model: place_canonical_yaw`，并额外打印 `accepted_places`。
  - 后端 CSV/npy 读取导出兼容 `place_id/canonical_yaw_deg` 与旧 `candidate_id/yaw_deg` 字段；前端候选点审核页可加载 v2 文件并显示 v2 CSV 预览。
- 风险、限制或尚未验证项：
  - 已重新编译 `global_relocalization_cli.exe`。
  - 已运行 `python -m compileall backend\app`、`npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 已用 `qidi_f15/map.pcd` 小规模生成验证：`candidates.npy` 为 `(3,16)`，第 6 列全为 `0.0`；`descriptors.npy` 为 `(3,20,60)` 且非零数 215，`ring_keys.npy` 为 `(3,20)` 且非零数 23。
  - 已用现有 `reviewed_candidates.csv` 验证 `--candidates` 模式：旧多 yaw 审核行被压成 `(78,16)` place-level 输出，第 6 列唯一值为 `0.0`，descriptor/ring key 均非零。

- 任务目标：在导航测试主视图中支持 `geometry_msgs/msg/PoseArray` 话题可视化。
- 修改文件：
  - `frontend/src/lib/ros/displayRegistry.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - ROS 显示注册表新增 `pose_array` 类型识别，兼容 `geometry_msgs/msg/PoseArray` 与 `geometry_msgs/PoseArray`。
  - 主 3D 视图新增 PoseArray 渲染逻辑，将 `message.poses` 批量显示为小型位姿箭头，并复用现有 TF/frame transform 管线。
  - 默认话题列表新增 `/initialpose_candidates` 示例 PoseArray 话题，方便直接添加到主视图观察重定位候选姿态。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 未连接真实 rosbridge/PoseArray 话题做端到端显示验证。

- 任务目标：在 ROS 定位导航测试模块的“定位与导航控制”中接入自动定位按钮。
- 修改文件：
  - `frontend/src/lib/ros/liveAdapter.ts`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 为前端 ROS live adapter 增加 `callService` 能力，rosbridge provider 通过 `ROSLIB.Service.callService` 调用服务。
  - 在定位与导航控制按钮组新增“自动定位”按钮。
  - 按钮点击后调用 `/fallback_global_localization_trigger`，服务类型为 `std_srvs/srv/Trigger`，请求体为 `{}`，并把返回的 `success/message` 显示到控制反馈区。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 未连接真实 rosbridge/ROS2 环境做端到端服务调用验证。

## 2026-07-09

- 任务目标：补齐全局重定位离线库的 virtual LiDAR ray casting、Scan Context descriptor 和 ring key 生成。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `cpp/src/global_relocalization_cli/main.cpp`
  - `backend/app/services/cpp_runner.py`
  - `backend/app/api/routes.py`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - C++ 配置补齐 MD 中的 `virtual_lidar`、`observability` 和 `descriptor` 参数。
  - C++ 自动 PCD 生成路径新增 virtual LiDAR ray casting、单通道高度版 Scan Context descriptor、ring key 和观测质量指标计算，不再写空 shape 占位。
  - C++ CLI 新增 `--candidates/--reviewed-candidates`，可直接使用 reviewed/current 候选点列表，基于输入 PCD 重新计算 `candidates.npy/descriptors.npy/ring_keys.npy`。
  - 后端“确认候选点”在当前界面有候选点时，会写临时 reviewed CSV 并调用 C++ `--candidates` 模式，而不是 Python 写零 descriptor。
  - 停用旧 `/final-export` Python 占位接口，避免误生成全 0 `descriptors.npy/ring_keys.npy`。
- 风险、限制或尚未验证项：
  - 已使用 VS Build Tools 重新编译 `cpp/build/global_relocalization_cli.exe`。
  - 已用真实 `qidi_f15/map.pcd` + 当前 `reviewed_candidates.csv` 在临时目录验证：`descriptors.npy` shape 为 `(761, 20, 60)` 且非零数 59450，`ring_keys.npy` 非零数 5981。
  - 已用真实 PCD 小规模自动采样验证：`candidates.npy/descriptors.npy/ring_keys.npy` 均更新且非零。
  - 已运行 `python -m compileall backend\app` 和 `npm run build`；Vite 仍有 Three/OrbitControls chunk 体积警告。
  - 当前 C++ descriptor 计算是单线程基础版，后续大规模精细库需要继续做并行优化；observability 过滤会丢弃低质量候选，数量可能少于 reviewed CSV 行数。

- 任务目标：收敛“确认候选点”执行入口，避免最终候选库先保存后又被 C++ 自动生成覆盖。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `backend/app/services/cpp_runner.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 前端点击“确认候选点”时，如果界面已有候选点，会通过统一 `/run` 入口提交 `final_candidates_json`，不再单独调用 `/final-export` 后静默返回。
  - 后端 `/run` 优先识别 `final_candidates_json`，直接按当前界面候选点写出最终候选库，并返回执行日志 `mode=current_view_final_export`。
  - 只有没有当前候选点列表、也没有 reviewed CSV 兜底时，才继续调用 C++ CLI 从 PCD 自动采样。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`、`npm run build`。
  - 已用当前 reviewed CSV 模拟 `/run` 验证，输出日志为 `mode=current_view_final_export`，生成的 `candidates.npy` 与传入候选数量一致。
  - 需要重启后端并刷新前端页面后生效。

- 任务目标：修复使用 `reviewed_candidates.csv` 点击确认候选点时仍走 C++ 自动采样、导致 `candidates.npy` 不变化的问题。
- 修改文件：
  - `backend/app/services/cpp_runner.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 在旧的 `/tools/global_relocalization_candidates/run` 路径增加兜底判断：当 `candidate_file` 指向 `reviewed_candidates.csv` 时，直接按该 CSV 写出最终候选库，不再调用 C++ 自动采样。
  - 该兜底会输出 `candidates.csv`、`reviewed_candidates.csv`、`candidates.npy`、`descriptors.npy`、`ring_keys.npy` 和 `metadata.yaml`，用于兼容未刷新到最新前端逻辑的运行路径。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`。
  - 已用当前 `output_global_relocalization/reviewed_candidates.csv` 在临时目录验证，导出的 `candidates.npy` 为 `(643, 16)`，`descriptors.npy` 为 `(643, 20, 60)`。
  - 需要重启正在运行的后端进程后才会生效。

- 任务目标：将“确认候选点”改为按当前审核后的候选列表直接写出最终候选库。
- 修改文件：
  - `backend/app/services/global_relocalization.py`
  - `backend/app/api/routes.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `/api/tools/global_relocalization_candidates/final-export`，按前端当前候选点列表写出 `candidates.csv`、`reviewed_candidates.csv`、`candidates.npy`、`descriptors.npy`、`ring_keys.npy` 和 `metadata.yaml`。
  - `candidates.npy` 按最终审核列表重排为连续 `candidate_id`，保持 `[N,16]` 格式。
  - `descriptors.npy/ring_keys.npy` 暂按最终候选点数量生成匹配 shape 的零占位数组，避免数量与候选点不一致。
  - 前端“确认候选点”在已有候选点时直接调用最终导出接口；只有没有加载候选点时才回退到 C++ 从 PCD 自动生成。
  - 修复 CSV 加载时丢失 `source/label/locked/original_candidate_id` 的问题，支持重新加载 `reviewed_candidates.csv` 后继续保存最终库。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`、`npm run build`，并用临时目录验证 `.npy` 输出 shape。
  - `descriptors.npy/ring_keys.npy` 仍是零占位，不是真实 Scan Context 描述子。
  - 未启动浏览器做完整交互复测。

- 任务目标：修复全局重定位候选点运行时 `--manual` 已传入但人工编辑计数仍为 0 的问题。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - “确认候选点”运行前自动导出当前人工编辑文件，并回填 `manual_file`，避免使用旧的空 `manual_candidates.yaml`。
  - 前端人工加点导出按同一 xyz 分组合并，避免同一位置多个 yaw 被导出成重复 base 点。
  - C++ 手工 YAML 解析支持 PyYAML 输出的多行 `candidate_ids`、人工 addition 条目和删除区域 `regions`。
  - C++ 候选生成时应用删除区域过滤，并将删除 id 与删除区域一起计入 `manual_deletions`。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 已使用 VS Build Tools 重新编译 `cpp/build/global_relocalization_cli.exe`。
  - 未用真实浏览器完成端到端点击删除/加点复测；当前发现的旧 `manual_candidates.yaml` 内容为空，需重新在界面编辑后再运行。

- 任务目标：补全全局重定位候选点页面的人工编辑文件输入，避免 C++ 离线生成漏带 `--manual`。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 在路径区新增“人工编辑文件”输入框，可手动选择 `manual_candidates.yaml`。
  - “导出人工编辑文件”成功后自动把返回的 `manual_path` 写入 `formValues.manual_file`，后续点击“确认候选点”会把该路径传给 C++ runner。
  - 路径区网格改为自适应列宽，四个路径输入在不同窗口宽度下更稳定。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 未启动浏览器做交互截图验证。

- 任务目标：修复同位置多方向候选点箭头/中心球拾取错位和前后遮挡导致无法点击的问题。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 候选点选择从 Three.js 物体 raycaster 命中改为屏幕空间命中测试。
  - 箭头按鼠标到方向线段/箭头端点的像素距离命中，中心球按鼠标到投影中心的像素距离命中。
  - 箭头命中优先于中心球，避免相邻候选组或前景中心球抢占点击。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build`；未做真实浏览器手动点击回归。
  - 当前命中阈值为箭头 14px、中心球 22px；后续可按实际屏幕缩放继续微调。

- 任务目标：解决同一 xyz 多 yaw 候选在三维中互相遮挡、无法选择指定方向的问题。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增候选点位置分组结构，按毫米级 xyz 将多个 yaw 候选合并为一个中心球和多个方向箭头。
  - 点击中心球选择同一位置的全部方向候选；点击箭头只选择该 yaw 对应的单个候选。
  - 手动加点默认生成 8 个 yaw 方向候选，而不是单个方向。
  - 支持拖动中心球，按当前相机视角平面移动整组同位置候选点。
  - 鼠标离开画布时会结束框选/拖动，避免相机控制被锁住。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build`；未做真实浏览器截图验证。
  - 当前 xyz 分组使用 0.001m 量化容差；如果数据噪声更大，后续可做成可配置容差。

- 任务目标：调整全局重定位候选点编辑按钮布局和参数说明。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将选择、框选、手动加点、删除选中点、锁定保留、设为禁用区域移到三维视图左侧竖状按钮栏，并通过悬浮 title 显示说明。
  - 将容易混淆的按钮文案语义改为“删除选中点 / 锁定保留 / 设为禁用区域”。
  - 为所有离线参数名增加圆圈感叹号帮助图标，悬浮显示中文注释。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build`；未做截图级浏览器验证。

- 任务目标：补全候选点人工编辑的撤销/重做、最终排序重编号，以及三维视图右上角轴向视图控件。
- 修改文件：
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增编辑快照历史栈，支持 Ctrl+Z / Ctrl+Y 和右上角小按钮撤销重做。
  - 增删、恢复、清空回收站、锁定/解锁、人工加点、删除区域和候选字段编辑均纳入历史记录。
  - 导出和 CSV 预览前统一按 `x/y/z/roll/pitch/yaw/original_candidate_id` 排序，并重新编号 `candidate_id`，让同一 xyz 不同 yaw 尽量连续展示。
  - 在三维画布右上角新增类 Blender Navigation Gizmo 的 X/Y/Z/Home 视图按钮。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 和后端 compileall；未做真实浏览器截图验证。
  - 当前排序用 0.001m 坐标量化归组；如果后续需要更严格的“同一点”判定，可以把容差做成界面参数。

- 任务目标：将全局重定位候选点生成下沉到 C++，避免继续依赖慢速 Python 生成候选点。
- 修改文件：
  - `cpp/include/ros_tool_suite/mapping/global_relocalization.hpp`
  - `cpp/src/mapping/global_relocalization.cpp`
  - `cpp/src/global_relocalization_cli/main.cpp`
  - `cpp/CMakeLists.txt`
  - `backend/app/services/cpp_runner.py`
  - `backend/app/api/routes.py`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `scripts/install_local.ps1`
  - `scripts/build_dist.ps1`
  - `README.md`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `global_relocalization_cli` C++ 目标，复用现有 PCDReader 读取 ASCII/binary PCD。
  - C++ 生成器实现体素降采样、3D occupancy、ground 支撑检查、clearance 检查、候选 base 采样、manual additions/deletions、候选姿态展开和输出。
  - 输出 `candidates.csv`、`candidates.npy [N,16]`、`metadata.yaml`、`debug/preview_candidates.pcd`，并生成空 shape 的 `descriptors.npy/ring_keys.npy` 占位文件。
  - 后端工具执行改为调用 `cpp/build/global_relocalization_cli.exe`，安装/发行脚本将该 exe 纳入必需产物。
- 风险、限制或尚未验证项：
  - 已用 VS Build Tools 环境编译 `global_relocalization_cli.exe`，并用临时 PCD/YAML 跑通候选输出。
  - 当前还没有实现 virtual LiDAR ray casting 和 Scan Context descriptor，因此生成结果不能直接作为在线 fallback_global_localizer 的最终数据库使用。
  - 普通 PowerShell 直接跑 `cmake --build` 可能缺 MSVC 标准库 include，需要先进入 VS Developer shell 或执行 `VsDevCmd.bat`。

- 任务目标：修复后端启动时报 `ModuleNotFoundError: No module named 'numpy'`。
- 修改文件：
  - `backend/app/services/global_relocalization.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 在项目 `.venv` 中安装 `numpy 2.5.1`。
  - 将 `global_relocalization.py` 的 numpy 改为延迟导入，缺依赖时只影响全局重定位候选点相关接口，不阻断 FastAPI 主应用导入。
- 风险、限制或尚未验证项：
  - 已用 `.venv\Scripts\python.exe -c "import app.main"` 验证后端应用可导入。
  - 8000 端口已有进程监听，未强行停止旧进程；未在本轮完整重启用户正在占用的后端服务。

- 任务目标：按 `GlobalRelocalization_OfflineDB_Design_and_CPP_Prompt.md` 补全全局重定位候选点审核页的数据流、参数草案和人工编辑文件导出。
- 修改文件：
  - `backend/app/services/global_relocalization.py`
  - `backend/app/api/routes.py`
  - `backend/app/catalog.py`
  - `backend/requirements.txt`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `frontend/src/styles.css`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 日期：2026-08-07
- 任务目标：分析定位导航测试模块通过 rosbridge websocket 订阅点云时的积压原因，并把点云限频前移到 rosbridge 订阅层，降低主机端 rosbridge 负载与旧帧堆积。
- 修改文件：
  - `frontend/src/lib/ros/liveAdapter.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/NavTopicPanelList.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 确认共享订阅层当前仅做“同 topic 复用连接”，不会自动把页面中的 `hzLimit` 传给 rosbridge；原实现仍会按话题原始频率持续收包，再由页面侧二次丢帧。
  - 为实时订阅抽象新增 `RosSubscriptionOptions`，支持把点云显示项/点云卡片的 `hzLimit` 转成 rosbridge `throttle_rate`，并为点云订阅增加 `queue_length=1`，尽量只保留最新帧。
  - 共享连接层新增订阅参数合并逻辑；当多个页面模块复用同一 topic 时，只有在所有订阅方都声明了限流参数的情况下，才把限流参数安全地下推到共享 rosbridge 订阅，避免静默改变其他未声明订阅方的语义。
  - 保留页面内现有 `hzLimit` 二次过滤逻辑，避免单次重建点云或 UI 渲染过重时重新放大浏览器侧压力。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；构建仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - `queue_length=1` 与 `throttle_rate` 能显著减少桥接层和浏览器积压，但如果上游 ROS 节点本身发布频率极高、单帧点云极大，rosbridge 主机端仍可能需要继续做上游限频、压缩或独立转发。
  - 当前仅对导航测试页中的点云主视图和点云卡片下推限流参数；延迟诊断订阅与非点云话题保持原语义未变。

- 主要变更：
  - 新增后端 PCD 预览接口，支持读取 ASCII/binary PCD 的 `x/y/z` 采样点。
  - 新增候选点读取接口，支持 `candidates.csv` 与 `candidates.npy [N,16]`。
  - 新增人工编辑导出接口，按 MD 推荐输出 `manual_candidates.yaml` 与 `reviewed_candidates.csv`。
  - 前端补齐 MD 中的离线参数草案、人工新增点、删除规则、锁定点、质量指标显示、删除区域和 YAML 预览。
  - `backend/requirements.txt` 增加 `numpy`，用于读取 `.npy` 和 binary PCD。
- 风险、限制或尚未验证项：
  - 已运行 `python -m compileall backend\app`、`npm run build` 和临时文件服务回路测试；构建仍有 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 当前仍未实现真实 Scan Context / ray casting / descriptors.npy / ring_keys.npy 生成，前端导出的人工编辑文件需要后续 C++ 离线工具消费。
  - `manual_candidates.yaml` 中的 `z: null` 只表达“由 3D ground index 自动估计”，实际估计逻辑尚未接入当前工具箱。

- 任务目标：新增“全局重定位候选点”地图处理工具页框架，用于后续基于 arXiv.2605.07741 的离线候选点生成与人工审核。
- 修改文件：
  - `backend/app/catalog.py`
  - `backend/app/api/routes.py`
  - `backend/data/tool_modules.json`（本地运行配置，未纳入版本控制）
  - `data/tool_modules.json`
  - `frontend/src/App.vue`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/components/GlobalRelocalizationCandidateTool.vue`
  - `frontend/src/styles.css`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增工具 key `global_relocalization_candidates`，默认启用并归入地图处理分区；同步更新本地运行配置以便当前开发服务立即显示。
  - 新增三维候选点审核组件，支持 ASCII PCD 预览、CSV 候选点加载、点击选择、框选、删除到回收站、恢复、人工加点和 CSV 导出预览。
  - 后端 `/tools/global_relocalization_candidates/run` 返回框架态摘要和日志，真实候选点生成与写回逻辑暂未接入。
  - 新建项目地图，记录当前仓库主线结构和工具接入方式。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；存在 Vite 对 Three/OrbitControls chunk 体积的常规警告。
  - 当前点云预览只在浏览器端解析 ASCII PCD；binary PCD 和 `.npy` 写回需后续接入后端采样/转换接口。
  - 当前人工补点导出为 `candidates_reviewed.csv`，尚未实现写回 `candidates.npy/descriptors.npy/ring_keys.npy` 的兼容流程。
- 日期：2026-07-28
- 任务目标：分析两次手动初始定位日志，判断一次成功、一次角度略偏后失败的逻辑归因。
- 修改文件：
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 记录本次仅基于用户提供日志和仓库中运行时参数展示代码进行分析，未修改定位节点源码。
- 风险、限制或尚未验证项：
  - 仓库中未发现 `initialpose_bridge`、`lio_delta_pose_bridge`、`ndt_health_monitor` 等 ROS 节点源码；结论为基于日志时序的推断，尚未通过机器人现场话题和运行时参数复核。

- 日期：2026-08-14
- 任务目标：修复 ROS 定位导航模块三维视图里点云按 z 分层增强时的颜色方向，使高处点云显示更深，便于分辨障碍物。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 首次尝试通过亮度压深高点，但在红色系点云上会把主色观感破坏得过重。
  - 根据实际界面反馈，改为以色相偏移和饱和度增强为主做 z 分层，亮度只保留很小的稳定扰动，尽量保住原始主色同时增强高处障碍物辨识度。
  - 进一步将高度参考从全局 z 范围改为点云自身的中位高度面，并按“高于中位面”的相对高度重点增强颜色，降低整片地面一起变色导致的障碍物不明显问题。
  - 为避免每帧全量排序带来的额外开销，改为只用固定上限采样点估计中位高度。
  - 根据进一步反馈，撤掉局部 `x/y/z -> RGB` 混色，改为仅在当前选中主色与其补色之间做高度驱动的受控过渡，让地面保持主色、障碍物再向补色偏移。
  - 更新函数注释，明确当前策略优先保证颜色体系稳定和可辨识度。
- 风险、限制或尚未验证项：
  - 本次未运行前端页面进行视觉复核；当前结论基于已确认代码逻辑，属于“已修改、尚未实际界面验证”。

- 日期：2026-08-14
- 任务目标：清理 ROS 导航测试页中话题选择小窗与链路延迟窗口的默认话题，并把配置保存时机收敛为页面刷新后自动保存一次默认态、退出模块时再保存一次当前态。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 清空侧边小窗、完整小窗和链路延迟窗口的默认预置话题，避免页面进入后自动带出一批诊断话题。
  - 将链路延迟窗口的话题文本纳入 `nav_layout_json` 一并保存和恢复，不再只保存主视图与小窗布局。
  - 新增导航模块会话级自动保存控制：进入 `ros_nav_test` 后在配置加载完成时自动保存一次当前默认态，离开该模块或组件卸载时再自动保存一次当前配置。
- 风险、限制或尚未验证项：
  - 本次未实际切换模块并抓取后端保存文件验证保存时机，只基于前端代码路径完成修改，属于“已修改、尚未交互验证”。

- 日期：2026-08-17
- 任务目标：修复 ROS 导航测试页“刷新话题”时漏掉 `/fallback_global_*` 一类实际存在 topic 的问题。
- 修改文件：
  - `backend/app/services/ros_data_source.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 调整 rosbridge 话题查询逻辑，不再只依赖 `/rosapi/topics_and_raw_types` 单次返回结果。
  - 新增 `/rosapi/topics` 名单补齐和 `/rosapi/topic_type` 单 topic 类型补查，避免 rosapi 批量接口遗漏部分新话题或漏掉消息类型时，前端话题选择窗直接看不到这些 topic。
- 风险、限制或尚未验证项：
  - 已通过 `python -m compileall backend\\app\\services\\ros_data_source.py` 做语法校验。
  - 尚未连接现场 rosbridge 实际验证 `/fallback_global_candidate_poses`、`/fallback_global_pose` 等话题是否已在前端刷新列表中出现；若 rosapi 本身也拿不到这些 topic，则仍需继续排查机器人侧 rosbridge/rosapi 配置。

- 日期：2026-08-18
- 任务目标：修复 TFMessage 类型显示项对非 `/tf` 话题不通用，以及 `/tf` 节点筛选/显示不完整的问题。
- 修改文件：
  - `frontend/src/lib/ros/displayRegistry.ts`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 补齐 `tf2_msgs/msg/TFMessage` 的统一识别逻辑，让 `/display/tf` 一类非标准命名 TF 话题也会被识别成 TF 显示项。
  - 将 TF 历史缓存从全局 child frame 共享改为按 topic 维护，并在 TF 渲染时按当前显示项的话题范围解析节点列表和坐标链路，避免不同 TF 话题之间互相串节点筛选结果。
  - 保留 `/tf_static` 作为 TF 解析的静态补充源，同时去掉前端对 TF 节点渲染数量的固定截断，优先保证调试时看到完整节点集合。
- 风险、限制或尚未验证项：
  - 本次未实际连接页面验证 `/display/tf` 与 `/tf` 的节点筛选行为，只完成了代码级修正，属于“已修改、尚未交互验证”。

- 日期：2026-08-25
- 任务目标：将 ROS 定位测试页的初始化定位从平面拖拽即发布改为 3D 候选预览、点云对齐比对、确认后发布流程。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `Nav3DViewer.vue` 新增初始化候选位姿 group，拖拽初始化时只保留箭头并挂载 Three.js `TransformControls`，不再由主视图触发立即发布。
  - 新增单帧点云绑定接口，外层页面抓到点云后绑定到候选位姿；TF 齐全时会把点云转为 `base_link` 局部快照，TF 缺失时退回原始局部坐标并提示。
  - `ToolForm.vue` 新增初始化点云 topic 输入、刷新点云帧、平移/旋转模式、确定初始化位姿和取消预览控制；确认后发布包含 `x/y/z/roll/pitch/yaw` 的 `/initialpose`，随后清理箭头、控件和点云。
  - 发布 quaternion 从 yaw-only 改为 roll/pitch/yaw，并给 z/roll/pitch 协方差设置非零值，以匹配 3D 初始化语义。
  - 更新样式和项目地图，记录 ROS 导航测试页新的初始化定位主流程。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；存在 Vite 对大 chunk 的常规警告。
  - 尚未连接真实 rosbridge/机器人现场验证点云 topic 抓帧、TF 转换和下游定位节点是否完整消费 z/roll/pitch。
  - rosbridge 前端订阅无法保证读取历史缓存帧，本次“刷新点云帧”的实际语义是订阅后等待下一帧。

- 日期：2026-08-25
- 任务目标：修复 3D 初始化定位预览中的点云抓帧超时体验、三维控件不可见和初始化无法取消问题。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 按当前 Three.js `TransformControls` API 改为将 `getHelper()` 加入场景，确保平移/旋转三维控件可见可交互。
  - 新增主视图点云缓存帧兜底：刷新初始化点云时优先绑定主视图已收到的最近一帧；没有缓存时再等待下一帧，超时时间从 6 秒调整到 15 秒。
  - 新增初始化候选状态，初始化按钮在等待拖拽或已有候选位姿时变为“取消初始化定位”，并允许点云抓取等待期间通过取消预览清理候选对象。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；存在 Vite 对大 chunk 的常规警告。
  - 尚未连接真实 rosbridge 验证 `/points_aligned` 在无新帧发布时是否能从主视图缓存满足预览；若主视图也从未收到该 topic，则仍需机器人侧持续发布或改选实时点云 topic。

- 日期：2026-08-25
- 任务目标：修复初始化点云 Topic 原生下拉框在鼠标移入列表时自动消失的问题。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将初始化点云 Topic 的原生 `datalist` 替换为受控自定义 combobox，支持输入过滤和点击选择。
  - 新增外部点击关闭、Esc 关闭和菜单内 `mousedown.prevent` 选择逻辑，避免输入框失焦导致菜单提前消失。
  - 补充下拉菜单、滚动列表、选项 hover/focus 和右侧展开按钮样式。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；存在 Vite 对大 chunk 的常规警告。
  - 尚未在真实页面中手动验证鼠标悬停、滚动、选择和点外关闭行为。

- 日期：2026-08-25
- 任务目标：为 3D 初始化定位的一帧点云预览增加点大小调整能力。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 主视图新增 `updateInitialPosePointCloudSize` 暴露接口，可直接调整当前初始化预览点云的 `PointsMaterial.size`。
  - 定位控制区新增“点大小”输入，范围 `0.005 ~ 0.8`，刷新点云帧时使用当前值。
  - 已绑定点云后修改点大小会立即生效，无需重新抓取点云。
- 风险、限制或尚未验证项：
  - 已运行 `npm run build` 并通过；存在 Vite 对大 chunk 的常规警告。
  - 尚未在真实页面中手动验证不同点大小下的视觉效果和可读性。

- 日期：2026-08-25
- 任务目标：优化 IP 扫描模块速度，并提升主机名/MAC 补全能力。
- 修改文件：
  - `backend/app/services/network_scan.py`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将扫描拆成“连通性扫描”和“在线设备详情补全”两阶段，日志中分别输出耗时。
  - ARP 查询从每台在线设备单独执行 `arp -a ip` 改为整轮扫描后一次性读取 ARP 表，减少大量系统命令调用。
  - ping 未通但 ARP 表存在记录的 IP 会作为在线候选继续补全，并在备注中标记“ARP表发现，可能禁用 ICMP ping”。
  - 主机名解析保留反向 DNS，并在 Windows 下增加 `nbtstat -A` NetBIOS 名称兜底；SSH 探测超时从 0.25s 收敛到 0.18s。
  - 增加 IP 排序容错，避免异常 IP 字符串影响结果排序。
- 风险、限制或尚未验证项：
  - 已通过 `python -m compileall backend\\app\\services\\network_scan.py`。
  - 已用本机 IP 做单地址最小实测，返回结构正常。
  - 尚未在完整局域网大范围扫描中对比优化前后耗时；主机名仍受 DNS/PTR、NetBIOS、设备策略和网络防火墙影响，不保证全部可见。

- 日期：2026-08-25
- 任务目标：为 IP 扫描模块增加 mDNS/Avahi 主机名发现，以补全 Ubuntu 等 `.local` 设备名称。
- 修改文件：
  - `backend/app/services/network_scan.py`
  - `backend/requirements.txt`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 后端依赖新增 `zeroconf`，并已安装到当前 `.venv`。
  - 在线设备详情补全阶段新增一次性 mDNS 服务浏览，覆盖 `_workstation._tcp.local.`、`_ssh._tcp.local.`、`_sftp-ssh._tcp.local.`、`_http._tcp.local.`、`_device-info._tcp.local.`。
  - 主机名补全顺序调整为 `反向 DNS -> mDNS -> NetBIOS`，命中 mDNS 时备注会显示 `主机名=xxx(mdns)`。
  - 扫描日志新增 `mDNS匹配 N 台`，用于判断 Avahi/Bonjour 发现是否生效。
- 风险、限制或尚未验证项：
  - 已通过 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\network_scan.py`。
  - 已用本机 IP 做单地址最小实测，返回结构正常；本机未匹配 mDNS。
  - mDNS 发现依赖 Ubuntu 设备启用 Avahi/Bonjour，并且 Windows 防火墙/网络策略允许 UDP 5353 多播；扫描详情补全会增加一个短固定发现窗口。

- 日期：2026-08-26
- 任务目标：评估 ROS 定位导航测试模块加入离线 PCD 点云加载、下采样预览和初始化点地面法线吸附方案。
- 修改文件：
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 本轮仅做方案确认和源码路径核对，未修改业务代码。
  - 确认全局重定位候选点工具已有 Python PCD 预览接口，C++ 全局重定位生成器已有可复用的 `PCDReader`、体素降采样、ground cell 和 base_link 高度估计逻辑。
  - 确认导航测试页当前初始化拖拽仍基于固定交互平面取点，候选位姿生成后才绑定实时点云帧。
- 风险、限制或尚未验证项：
  - 尚未实现新的 C++ PCD 预览/地面查询接口。
  - 尚未用真实大地图验证下采样速度、地面法线稳定性和初始化姿态是否被下游定位节点完整消费。

- 日期：2026-08-26
- 任务目标：为 ROS 定位导航测试模块接入离线 PCD 地图加载、可调下采样和三维视图六面裁剪。
- 修改文件：
  - `backend/app/catalog.py`
  - `backend/app/api/routes.py`
  - `backend/app/services/nav_offline_map.py`
  - `cpp/CMakeLists.txt`
  - `cpp/src/nav_pcd_preview_cli/main.cpp`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `scripts/install_local.ps1`
  - `scripts/build_dist.ps1`
  - `README.md`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `nav_pcd_preview_cli.exe`，复用 C++ `PCDReader` 流式读取 ASCII/binary PCD，按 `offline_map_voxel_leaf_m` 做体素下采样，并用 `offline_map_max_points` 控制前端预览点数上限。
  - 新增 `/api/tools/ros_nav_test/offline-map-preview`，返回下采样点云、PCD bounds，并解析 `map.yaml` 的 `image/resolution/origin` 与 PGM 宽高，供三维视图按 map 坐标显示参考范围。
  - 新增 `/api/files/pgm-image`，将 PGM 地图转换为 PNG，三维视图会把它按 `map.yaml` 坐标贴到 z=0 附近作为定位地图参考底图。
  - 导航测试页新增离线地图点云加载/清除入口，并在三维视图左上角增加六面裁剪按钮，可分别移动 z 上/下边界、x 左/右边界、y 前/后边界以隐藏局部点云。
  - 本地安装和发行脚本的 C++ 必需产物清单加入 `nav_pcd_preview_cli.exe`。
- 风险、限制或尚未验证项：
  - 已运行 `cmake --build cpp\\build --target nav_pcd_preview_cli --config Release`。
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用临时小 PCD + map.yaml/PGM 跑通后端 service 回路。
  - 已用临时 PGM 直接验证 `/api/files/pgm-image` 底层转换函数可输出 PNG 字节。
  - 尚未用真实大 PCD 和真实导航 map.yaml/PGM 做浏览器视觉对齐验证。
  - 本轮尚未实现初始化点依据地面法线自动调整 roll/pitch。

- 日期：2026-08-26
- 任务目标：修复 ROS 定位导航测试页离线地图点云卡片缺少 PCD/PGM/YAML 选择入口的问题。
- 修改文件：
  - `backend/app/catalog.py`
  - `backend/app/api/routes.py`
  - `backend/app/services/nav_offline_map.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 离线地图点云卡片内直接展示 `离线地图 PCD`、`map.yaml`、`map.pgm` 三个路径输入与选择按钮。
  - 增加 `map.pgm` 手动覆盖参数；不填写时继续使用 `map.yaml` 的 `image` 字段自动解析。
  - 将离线点云下采样体素和最大点数参数移动到同一卡片内，避免用户需要回到顶部通用参数区查找。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在浏览器中手动点击文件选择按钮验证弹窗路径回填。

- 日期：2026-08-26
- 任务目标：修复离线地图点云卡片中 map.pgm 选择无响应、参数输入溢出和清除按钮文字挤压问题。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `getBrowseMode()` 增加 `pgm` 文件字段识别，确保 `offline_map_pgm` 的选择按钮能打开文件选择。
  - 离线地图路径和过滤参数改为自适应网格，数字参数字段限制宽度并在窄屏下恢复整行，避免输入框超出卡片边界。
  - 离线点云加载/清除操作改用独立 action 行，按钮使用 flex 居中和稳定高度，避免“清除离线点云”文字与按钮尺寸不匹配。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中手动点击 map.pgm 选择按钮验证系统弹窗。

- 日期：2026-08-26
- 任务目标：将离线地图点云裁剪控件从文字按钮改为盒子/箭头式交互，并排查裁剪不可点击体验。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 左上角裁剪控件改为 SVG 盒子和红色方向箭头，替代原文字按钮网格。
  - 中心盒子支持拖动旋转，箭头视觉随盒子旋转；水平箭头根据当前盒子朝向映射到 X/Y 裁剪面，上下箭头对应 z 裁剪面。
  - 裁剪控件显式设置 `pointer-events: auto`，加载离线点云后按钮解除禁用；未加载点云时保持半透明禁用并提示先加载点云。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中手动验证拖动旋转、箭头点击和点云裁剪方向是否完全符合现场直觉。

- 日期：2026-08-26
- 任务目标：修复离线点云裁剪控件加载后仍禁用，并缩小控件、移除背景遮挡。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将裁剪启用状态从普通变量派生改为 Vue `ref`，加载离线点云成功后立即解除 disabled，清除点云时再禁用。
  - 缩小左上角裁剪控件尺寸，移除卡片背景、边框、模糊和阴影，只保留透明叠加的盒子、箭头与轻量重置按钮。
  - 同步调整移动端尺寸，避免窄屏下控件重新变大。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中手动确认加载后按钮状态立即变化。

- 日期：2026-08-26
- 任务目标：将离线点云裁剪控件改为真实 3D 立方体语义，并支持按住箭头拖动裁剪面。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 移除原二维 SVG 盒子示意，改为 CSS 3D 立方体，六个面分别绑定 `xmin/xmax/ymin/ymax/zmin/zmax` 六个点云包围盒裁剪面，并用不同颜色区分。
  - 立方体本体拖动只旋转裁剪控件，方便把目标箭头转到容易操作的位置；旋转不改变点云包围盒坐标系和裁剪面绑定关系。
  - 六个三维箭头固定跟随立方体对应面，按住箭头拖动时根据该面法线在屏幕上的投影和鼠标拖动距离连续移动对应裁剪边界。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中手动验证各方向箭头拖动手感和现场直觉是否一致。

- 日期：2026-08-26
- 任务目标：按用户反馈将离线点云裁剪控件从 3D 立方体改为六向坐标轴式控件。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/styles.css`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 移除 3D cube DOM/CSS 和盒子旋转交互，改为透明背景的六向红色轴箭头控件。
  - 六根箭头分别固定对应 `xmin/xmax/ymin/ymax/zmin/zmax` 六个点云包围盒裁剪面。
  - 按住任意轴拖动时高亮当前轴，并按鼠标拖动距离移动对应裁剪边界；水平轴使用水平拖动量，上下轴使用垂直拖动量。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已确认源码中无旧 `clip-cube`/`offlineClipRotate` 残留引用。
  - 尚未在真实浏览器中手动验证六向轴拖动手感。

- 日期：2026-08-26
- 任务目标：修正离线点云六向裁剪控件中左、前、下三个箭头拖动方向相反的问题。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 为 `xmin/ymax/zmin` 三个裁剪面增加拖动方向符号修正，使左、前、下箭头的鼠标拖动方向与包围盒面移动方向一致。
  - 保持 `xmax/ymin/zmax` 三个已确认正确的方向不变。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中再次手动复核六根箭头方向。

- 日期：2026-08-26
- 任务目标：修正离线点云裁剪控件前后箭头拖动方向相反的问题。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将 Y 轴裁剪方向修正从 `ymax` 调整为 `ymin`，使前后箭头相对上一版整体反向。
  - 保持左右和上下裁剪方向不变。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在真实浏览器中再次手动复核前后箭头方向。

- 日期：2026-08-26
- 任务目标：排查离线地图点云加载返回 `Not Found` 的原因，并优化前端错误提示。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 确认本机 `http://127.0.0.1:8000/api/tools/ros_nav_test/offline-map-preview` 当前返回 404，说明运行中的后端进程尚未加载新增接口。
  - 前端离线点云加载捕获 `Not Found/404` 时改为提示需要重启 backend，而不是显示裸错误。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未重启用户当前占用的 8000 后端进程，避免擅自中断正在运行的服务。

- 日期：2026-08-27
- 任务目标：接续实现初始化拖拽“先定方向，再通过离线 PCD 三维占据射线吸附地面”。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `backend/app/api/routes.py`
  - `backend/app/catalog.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 后端基于离线 PCD 预览的下采样点云构建稀疏三维占据缓存，新增 raycast 查询可靠地面命中点、局部法线、邻域数量和置信度。
  - 初始化拖拽 pointerdown 时前端向后端发送相机射线；命中可靠地面后使用 `ground_z + initial_pose_base_height_offset_m` 作为候选 z，roll/pitch 由地面法线决定，yaw 仍由拖拽方向决定。
  - 导航页暴露 base 高度偏移、法线估计半径和最大坡度参数，并传入 `Nav3DViewer`；未加载离线点云或射线失败时保留旧平面回退逻辑。
  - 修正高楼层初始化拖拽预览仍画在 z=0 附近的问题，并将初始化模式状态文案改为“松开后生成候选位姿”。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未用真实多楼层 PCD 在浏览器中手动验证射线命中层、坡面法线姿态和回退提示效果。

- 日期：2026-08-27
- 任务目标：让离线 PCD 生成的三维占据 voxel 在前端可见，并支持与下采样点云切换显示。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/styles.css`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `offline-map-preview` 返回 `occupancy.voxel_m`、`occupancy.occupied_count` 和占据 voxel 中心点，前端加载一次即可拿到可视化数据。
  - `Nav3DViewer.vue` 新增占据网格 `InstancedMesh`，默认加载后显示 voxel box，不再默认显示点云；三维画布左上角和离线地图卡片操作区都提供“占据网格 / 点云”切换按钮。
  - 六向裁剪同时作用于 voxel 和点云两种显示模式，切换显示时不需要重新加载 PCD。
  - 导航页离线地图统计增加占据 voxel 数量，并显示实际占据体素尺寸。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行后端合成缓存检查，确认 occupancy payload 可返回 voxel 尺寸、数量和中心点。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未用真实大 PCD 在浏览器/手机中验证大量 voxel box 的帧率；如数量过大，建议先调低 `离线点云最大点数` 或增大 `下采样 m`。

- 日期：2026-08-27
- 任务目标：修复启用占据网格可视化后离线地图加载失败且错误提示过于笼统的问题。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `backend/app/api/routes.py`
  - `backend/app/catalog.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `offline_map_max_voxels` 参数，默认最多返回 60000 个可视化 voxel，后端按步长抽样显示数据但保留总占据数，避免真实大图一次返回过大 JSON。
  - 后端 `offline-map-preview` 和 `offline-map-raycast` 捕获非 `RuntimeError` 异常并返回 JSON detail，前端失败时显示 HTTP 状态和响应文本。
  - 体素 key 计算增加极小 epsilon，降低浮点边界值落入相邻格导致的显示/统计抖动。
  - 导航页离线地图卡片增加“最大 voxel”输入，统计显示“当前显示 / 总占据数”。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用合成点云验证总占据数 7200 时按 `max_voxels=1000` 抽样返回 900 个显示 voxel。
  - 尚未拿用户真实 PCD 复现原始失败；若仍失败，前端现在应显示更具体的后端 detail。

- 日期：2026-08-27
- 任务目标：修复后端未返回 occupancy 数据时占据网格显示为 0 的兼容问题。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `Nav3DViewer.vue` 在后端响应缺少 `occupancy.voxels` 时，会用当前已加载的下采样点云按体素尺寸在前端本地合并生成 voxel center，保证“占据网格”模式仍能显示 box。
  - 离线地图卡片的占据 voxel 统计增加同样兜底，避免后端旧接口返回时继续显示 `0 / 0`。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 本地兜底 voxel 基于前端下采样点云生成，只用于可视化；后端 raycast 仍建议重启 backend 后使用完整的后端占据缓存。

- 日期：2026-08-27
- 任务目标：让初始化定位 raycast 遵守离线地图六向裁剪范围，避免命中已隐藏的楼顶/上层点云。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `backend/app/api/routes.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 前端初始化拖拽发起 `offline-map-raycast` 时携带当前 `offlineMapClipBounds`。
  - 后端 raycast 在命中占据 voxel 和估计法线邻域时都过滤裁剪范围外的点，裁掉上层后射线会继续向后查找下层可靠地面。
  - 后端新增裁剪范围解析与合法性校验，非法裁剪值会回退为无裁剪，避免接口异常。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用两层合成点云验证：不裁剪时射线命中上层 `z=2.0`，设置 `zmax=1.0` 裁掉上层后命中下层 `z=0.0`。
  - 尚未用真实多楼层 PCD 手动验证裁剪后的点击命中手感。

- 日期：2026-08-27
- 任务目标：修正可视占据网格与初始化 raycast 命中结果不一致的问题。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `backend/app/api/routes.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 后端记录 `offline-map-preview` 实际返回给前端显示的可视 voxel 集合，初始化 raycast 默认只命中该集合。
  - raycast 命中判断从邻近 `3x3x3` voxel 放宽命中改为射线所在 voxel 精确命中，避免对着视觉空洞点击时被附近占据格吸附。
  - 前端 raycast 请求显式传入 `use_visible_voxels=true`，保持用户看到的占据网格与初始化命中语义一致。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用合成点云验证：射线穿过空格但旁边存在 voxel 时不再误命中；两层点云裁掉上层后仍能命中下层。
  - 尚未在真实地图上验证精确命中后是否需要额外加一个可调“点击容差”。

- 日期：2026-08-27
- 任务目标：按用户要求恢复初始化 raycast 的 `3x3x3` 邻近 voxel 命中容差，提高地面命中率。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 后端命中判断从单 voxel 精确命中恢复为当前射线 voxel 周围 `3x3x3` 邻域命中。
  - 保留当前裁剪范围过滤和可视 voxel 集合过滤，避免被裁掉的楼层重新参与命中。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用合成地面 patch 验证邻近 voxel 容差可提高命中率；已用两层合成点云验证裁剪上层后仍命中下层。
  - `3x3x3` 容差可能让视觉空洞附近也被吸附，后续可按需要改成可调点击容差参数。

- 日期：2026-08-27
- 任务目标：修复粗下采样 voxel 被点中但因可靠地面判断失败而回退到平面初始化的问题。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 法线估计实际半径改为不小于 `2.2 * occupancy_voxel_m`，避免 `offline_map_voxel_leaf_m=0.8` 这类粗下采样下邻域点过少。
  - raycast 记录首个“占据命中但法线不可靠”的候选；若后续找不到可靠法线，则返回该候选并只吸附 z，normal 回退为 `[0,0,1]`，roll/pitch 等效回退为 0。
  - 保留最大坡度过滤的优先级：可靠法线命中仍优先返回，z-only 仅作为避免错误回退到平面初始化的兜底。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用粗 voxel 稀疏地面合成数据验证命中后不再回退平面，返回 z 与地面高度一致。
  - 尚未用用户真实 PCD 复测 0.8 下采样下的现场命中率。

- 日期：2026-08-27
- 任务目标：将离线点云下采样参数与占据 voxel 尺寸解耦。
- 修改文件：
  - `backend/app/services/nav_offline_map.py`
  - `backend/app/api/routes.py`
  - `backend/app/catalog.py`
  - `frontend/src/api/client.ts`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `offline_map_occupancy_voxel_m` 参数，默认 `0.30m`，专门控制占据网格显示尺寸和后端 raycast 占据结构分辨率。
  - `offline_map_voxel_leaf_m` 只继续用于 PCD 读取/预览下采样，不再隐式决定占据 voxel 尺寸。
  - 离线地图卡片新增“占据 voxel m”输入，加载点云时一并传给后端。
- 风险、限制或尚未验证项：
  - 已运行 `.venv\\Scripts\\python.exe -m compileall backend\\app\\services\\nav_offline_map.py backend\\app\\api\\routes.py`。
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 已用后端合成数据验证：下采样 `0.01` 时，占据 voxel 仍可按 `0.30m` 生成。
  - 尚未用真实 PCD 验证不同 `下采样 m / 占据 voxel m` 组合下的显示和初始化命中效果。

- 日期：2026-08-27
- 任务目标：排查 `/grid_map/occupancy_inflate` 有 ROS 输出但前端 PointCloud 显示不出来的问题。
- 修改文件：
  - `frontend/src/lib/ros/displayRegistry.ts`
  - `frontend/src/components/ToolForm.vue`
  - `frontend/src/components/NavTopicPanelList.vue`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 统一 ROS topic 消息类型识别，`PointCloud2 / LaserScan / Marker / Path / TF / Pose` 等同时兼容 ROS1 `pkg/Type` 和 ROS2 `pkg/msg/Type` 写法。
  - 诊断小窗和主视图共用 `isPointCloudMessageType` 判断，避免 rosapi 返回 `sensor_msgs/PointCloud2` 时点云显示项或点云限流配置失效。
  - PointCloud2 字段名匹配改为大小写不敏感，并按 `is_bigendian` 读取 xyz 浮点值。
  - 主视图点云解析失败时不再静默吞掉，会在状态和 ROS 日志中提示收到消息但缺少可渲染 xyz，并输出 fields、point_step、width、height、data 字节数。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未连接用户现场 rosbridge 验证 `/grid_map/occupancy_inflate` 的实际字段内容；若仍不显示，前端现在会给出具体解析失败信息。

- 日期：2026-08-28
- 任务目标：修复 `/ndt_pose` 明明包含 z 和非平面 quaternion，但前端显示成平面箭头的问题。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 单个 Pose 渲染改为用消息 `position.x/y/z` 和完整 `orientation` quaternion 作为 Three.js 对象局部变换。
  - PoseArray 渲染同步改为每个 marker 使用完整三维位置和四元数，避免仍按 2D yaw 压平。
  - `createPoseMarker` 改为局部坐标箭头，箭头自身朝向 +X，外层对象负责承载真实 pose 变换。
  - 保留 `poseAnchorByTopic` 的 x/y/z/yaw 摘要，供镜头聚焦、HUD 和障碍区锚点继续使用。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未连接用户现场 rosbridge 目视验证 `/ndt_pose` 的 roll/pitch/z 显示效果。

- 日期：2026-08-28
- 任务目标：将三维主视图右下角“机器狗位置”默认改为从 `/display/tf` 获取。
- 修改文件：
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 新增 `robotPoseTfTopic = "/display/tf"`，并把机器狗位置 HUD 的 `base_link` 解析改为使用该 TF topic。
  - 支持 TF 自动订阅列表增加 `/display/tf`，保留 `/tf_static` 和 `/tf` 供其他显示项与兼容路径继续使用。
  - HUD 文案增加 `topic: /display/tf`，当该 topic 中无法解析 `base_link` 时明确提示 `/display/tf` 中位姿暂不可用。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未连接用户现场 rosbridge 验证 `/display/tf` 是否包含完整 `base_link -> fixed frame` 链路。

- 日期：2026-09-09
- 任务目标：恢复离线地图裁剪页丢失的非透明渲染模式，并为迁移到 ros_platform 做源项目修复。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `frontend/src/components/ToolForm.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将未接入的暮光光照/阴影 voxel 渲染工具重新挂到离线地图显示链路。
  - 离线地图显示模式从 `占据网格 / 点云` 扩展为 `占据网格 / 点云 / 渲染`。
  - 加载离线地图后默认进入 `渲染` 模式，并在切换回其他模式或清空地图时释放材质与光照状态。
  - 为渲染模式补回按 voxel 世界坐标稳定生成的实例色，避免整片单色或透明体素效果。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未用真实离线 PCD 在浏览器中目视核对与截图中材质的一致性。

- 日期：2026-09-09
- 任务目标：修正离线地图渲染模式过暗、材质效果不接近参考图的问题。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 提高 voxel 实例色的明度和饱和度，使渲染模式呈现偏米黄/灰绿的实体材质。
  - 调整标准材质为更粗糙的非金属表面，避免黑褐色高对比块面。
  - 增加暖色环境光和冷色补光，提高暗面可读性。
  - 关闭 voxel 自接收阴影，保留投影能力，减少密集体素之间被压黑的问题。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未用真实离线 PCD 在浏览器中目视核对最终光照观感。

- 日期：2026-09-09
- 任务目标：继续修正离线地图渲染模式整体发黑的问题。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 将 voxel 实例色进一步提高到亮米黄区间，避免材质底色被深色背景和标准光照压暗。
  - 为标准材质增加暖色 emissive 基底，让体素本体在低角度或背光视角仍可读。
  - 提高 tone mapping 曝光、环境光、半球光、主光和补光强度。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未通过浏览器截图进行最终观感验收。

- 日期：2026-09-09
- 任务目标：撤销离线地图渲染模式自发光，并排查过暗是否来自后处理或光照链路。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 搜索确认前端未使用 `EffectComposer`、Bloom、ShaderPass 等后处理链路。
  - 去掉 `emissive` 和 `emissiveIntensity`，避免材质出现发光塑料感。
  - 将渲染模式材质从 `MeshStandardMaterial` 改为更直接的 `MeshLambertMaterial`，保留受光方向但减少 PBR/tone mapping 压暗。
  - 将 `ACESFilmicToneMapping` 改为 `LinearToneMapping`，降低电影调色对中间调的压暗影响。
  - 阴影类型改为 `PCFSoftShadowMap` 且保持 `autoUpdate`，避免静态阴影贴图状态干扰调试。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未通过浏览器截图进行最终光照验收。

- 日期：2026-09-09
- 任务目标：修复撤销自发光后离线地图渲染模式变成纯黑的问题。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 渲染模式材质不再启用 `vertexColors`，避免实例色属性异常时将 voxel 颜色乘成黑色。
  - 停止在离线 voxel 更新流程中写入 `instanceColor`，让 `InstancedMesh` 只负责几何位置。
  - 使用固定米黄色 `MeshLambertMaterial` 加真实灯光，保留受光实体效果并排除实例色链路干扰。
  - 适度提高线性曝光、环境光、半球光、主光和补光强度。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未通过浏览器截图确认最终观感。

- 日期：2026-09-09
- 任务目标：按用户要求回退后续光照/材质实验，恢复到“main 分支和当前分支光照模式不太对”之前的渲染状态。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `frontend/src/components/Nav3DViewer.vue`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 恢复 `MeshStandardMaterial + vertexColors + voxelSurfaceColor + ACESFilmicToneMapping` 渲染链路。
  - 恢复原始三灯布光、PCF 阴影和静态阴影贴图策略。
  - 重新接回 voxel 实例色写入，撤销固定色 Lambert、自发光和线性 tone mapping 相关实验。
  - 保留已恢复的“渲染”显示模式入口、默认加载渲染和模式切换能力。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未继续调整光照问题，当前仅回退到用户指定的修改前状态。

- 日期：2026-09-09
- 任务目标：将 ros_platform 中已修好的离线地图渲染模式同步回 ros_tool main。
- 修改文件：
  - `frontend/src/lib/ros/offlineVoxelRender.ts`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 隐藏旧场景灯光时改为遍历整棵 Three.js 场景树，兼容灯光被放在 Group 内的页面结构。
  - `MeshStandardMaterial.vertexColors` 改为按几何体是否存在 `color` 属性启用，避免 BoxGeometry 没有顶点颜色时底色被乘黑。
  - 保留原渲染模式的标准材质、ACES tone mapping、原三灯布光和阴影策略。
- 风险、限制或尚未验证项：
  - 已运行 `cd frontend && npm run build`，构建通过；仍有 Three/OrbitControls 大 chunk 常规警告。
  - 尚未在 ros_tool 页面加载真实离线 PCD 目视确认。

- 日期：2026-09-09
- 任务目标：核查仅启用 PCD 切片、PCD 转 PGM 的发行配置，以及源码随包交付的原因。
- 修改文件：`.agents/TASK_LOG.md`（仅追加本次核查记录）。
- 主要结论：`backend/data/tool_modules.json` 必须显式关闭其余五个工具，遗漏项默认启用；现有 `build_dist.ps1` 复制整个 backend 和六个 CLI，模块开关不做物理裁剪；`build_installer.ps1` 复用该目录；`build_onefile.ps1` 打包的是旧桌面 GUI。当前两个 PCD 核心已通过 C++ CLI 执行，Python 服务与托盘启动器仍以源码交付。
- 建议方向：增加独立 PCD 发行配置、裁剪导入与前端构建、使用 Nuitka 编译后端及启动器，再通过 Inno Setup 制作安装包；编译版需适配资源路径和动态导入。
- 风险、限制或尚未验证项：本次仅静态核查与方案说明，未修改功能开关、打包脚本或业务代码；未运行打包，编译发行方案尚未验证。项目整体结构未改变，无需更新项目地图。

## 2026-09-09 临时 PCD 发行包配置

- 日期：2026-09-09
- 任务目标：新增一套不影响本机完整工具箱的临时 PCD 发行包，只暴露 PCD 转 PGM 和 PCD 切片，并在打包前编译对应 C++ CLI。
- 修改文件：`scripts/build_dist.ps1`、`scripts/build_installer.ps1`、`scripts/installer.iss`、`scripts/build_dist.cmd`、`scripts/build_installer.cmd`、`scripts/build_dist_pcd.cmd`、`scripts/build_installer_pcd.cmd`、`frontend/src/App.vue`、`frontend/src/components/Sidebar.vue`、`frontend/src/env.d.ts`、`README.md`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：`build_dist.ps1` 增加 `-Profile full|pcd`，默认完整包行为不变；`pcd` profile 输出 `MoonToolBox-PCD`，只编译并收录 `pcd_map_cli.exe` 和 `pcd_tile_cli.exe`，并在发行包内写入只启用这两个模块的 `data/tool_modules.json`。安装包脚本同步支持 profile，PCD 安装包使用独立应用名、输出文件名和 AppId。前端在 `VITE_ROS_TOOL_RELEASE_PROFILE=pcd` 下默认进入 `PCD 转 PGM`，隐藏首页总览，左侧只保留 `全部工具` 分区。
- 风险、限制或尚未验证项：已运行 PowerShell 语法检查、PCD/普通前端构建、`build_dist.ps1 -Profile pcd` 实际打包和发行包后端 `/api/health`、`/api/tools` 验证；PCD 包内后端只返回 `pcd_map`、`pcd_tile`，`cpp/build` 只包含两个 C++ exe。安装包脚本未实际运行，因为需要 Inno Setup；Python 和前端源码仍按用户要求保留源码交付，C++ 以编译后的 exe 进入包。

## 2026-09-09 PCD 发行包根目录启动器

- 日期：2026-09-09
- 任务目标：解释并补齐 PCD 便携包根目录缺少启动 exe 的问题，让临时发行目录可直接双击启动。
- 修改文件：`cpp/CMakeLists.txt`、`cpp/src/launcher/main.cpp`、`scripts/build_dist.ps1`、`scripts/build_installer.ps1`、`scripts/installer.iss`、`README.md`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：新增 Windows C++ 启动器 `moon_toolbox_launcher`，运行时定位同目录下的 `scripts/start_local.vbs` 并通过 `ShellExecuteW` 打开；PCD profile 打包时编译该目标并复制为发行根目录 `MoonToolBox-PCD.exe`，PCD 安装包快捷方式也改为指向该 exe。
- 风险、限制或尚未验证项：已重新运行 `build_dist.ps1 -Profile pcd`，`moon_toolbox_launcher.exe` 编译通过并复制为 `release/MoonToolBox-PCD/MoonToolBox-PCD.exe`；发行目录根目录文件清单、`cpp/build` 文件清单和包内后端工具清单已验证。旧 `release/MoonToolBox-PCD.zip` 仍被其他进程占用，本次脚本按新逻辑输出了带时间戳的 `release/MoonToolBox-PCD-20260909-154432.zip`；本机普通前端构建已恢复为完整模式。

## 2026-09-09 PCD 包端口隔离修复

- 日期：2026-09-09
- 任务目标：修复 PCD 便携包打开后仍显示原首页、工具列表为空或看不到两个 PCD 模块的问题。
- 修改文件：`backend/run.py`、`scripts/start_local.ps1`、`scripts/tray_launcher.py`、`scripts/build_dist.ps1`、`README.md`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：后端启动入口支持 `ROS_TOOL_PORT`；启动脚本会加载包内 `scripts/release_profile.ps1`；托盘启动器使用环境变量生成后端 URL 和单实例端口；PCD profile 打包时写入 `ROS_TOOL_PORT=8010`、`ROS_TOOL_GUARD_PORT=38548`，避免与普通工具箱默认 8000 端口串包。打包脚本在旧 zip 或发行目录被进程锁定时，会改为输出带时间戳的新 zip 或新目录，避免用户误用旧产物。
- 风险、限制或尚未验证项：已运行 PowerShell 语法检查、Python 语法检查、PCD 打包；已启动最新时间戳目录的后端并验证 `http://127.0.0.1:8010/api/health` 和 `/api/tools`，浏览器验证页面直接进入 `PCD 转 PGM` 且左侧只有两个 PCD 工具。旧 `release/MoonToolBox-PCD.zip` 和旧正式目录仍可能被托盘或系统进程占用，用户应使用最新时间戳产物。

## 2026-09-09 PCD 启动器命名与图标

- 日期：2026-09-09
- 任务目标：将 PCD 发行包根目录启动器改名为 `rostoolbox.exe`，主界面左上角显示 `rostoolbox`，并修复启动器 exe 未嵌入 ico 的问题。
- 修改文件：`cpp/CMakeLists.txt`、`cpp/src/launcher/launcher.rc.in`、`frontend/src/components/Sidebar.vue`、`scripts/build_dist.ps1`、`scripts/build_installer.ps1`、`README.md`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：CMake 为 `moon_toolbox_launcher` 配置 Windows `.rc` 图标资源，优先使用 `assets/icons/runtime/setup.ico`，缺失时回退 `moontoolbox.ico`；PCD 打包时将启动器复制为 `rostoolbox.exe`；PCD 安装包快捷方式入口同步改为 `rostoolbox.exe`；前端 PCD profile 左上角品牌名改为 `rostoolbox`。
- 风险、限制或尚未验证项：已重新运行 PCD 打包；根目录文件清单确认包含 `rostoolbox.exe`；`ExtractIconEx` 返回 1，确认 exe 内有图标资源；包内后端工具清单仍为 `pcd_map,pcd_tile`；临时端口浏览器验证确认页面标题和左上角品牌均为 `rostoolbox`，且默认进入 `PCD 转 PGM`。旧 `release/MoonToolBox-PCD.zip` 仍被进程占用，本次输出 `release/MoonToolBox-PCD-20260909-163335.zip`；普通前端产物已恢复为完整模式。

## 2026-09-09 PCD 便携运行环境加固

- 日期：2026-09-09
- 任务目标：确认新电脑运行 PCD 包所需环境，并加固包内运行时，避免无 Python 或无 VC 运行库电脑无法启动。
- 修改文件：`cpp/CMakeLists.txt`、`scripts/start_local.ps1`、`README.md`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：CMake 启用 MSVC 静态运行库，PCD CLI 和 `rostoolbox.exe` 不再依赖目标机安装 Visual C++ Redistributable；发行包启动脚本在检测到 `runtime/` 目录时只使用随包 `runtime/python/python.exe`，若随包 Python 不完整则明确报“发行包不完整”，避免误走系统 Python 和联网安装依赖。
- 风险、限制或尚未验证项：已重新编译 `pcd_map_cli`、`pcd_tile_cli`、`moon_toolbox_launcher`；`dumpbin /DEPENDENTS` 验证三个 C++ exe 只依赖 Windows 系统 DLL；发行包内嵌 Python 已验证可导入 `fastapi/uvicorn/yaml/PIL/websockets/pystray/numpy/zeroconf`；发行包后端临时端口 `/api/health` 和 `/api/tools` 验证通过；已重新生成 `release/MoonToolBox-PCD.zip`，普通前端产物已恢复为完整模式。尚未在一台全新 Windows 机器上实机验证。

## 2026-09-09

- 任务目标：修复 PCD 临时发行包在微信目录等带空格路径下启动失败的问题。
- 修改文件：`scripts/start_local.ps1`、`scripts/start_local.cmd`、`.agents/TASK_LOG.md`。
- 主要变更：`start_local.ps1` 启动托盘时将 `tray_launcher.py` 作为带引号的完整参数传给内置 Python，避免路径被拆成 `E:\22\WeChat` 这类半截参数；同时改用 `python.exe` 配合隐藏窗口和日志重定向，保留可排障日志。`start_local.cmd` 为启动目录和 PowerShell 脚本路径补充引号，作为备用入口时同样支持带空格路径。
- 验证结果：重新生成 `release/MoonToolBox-PCD.zip`，复制到 `C:\Users\Admin\AppData\Local\Temp\ros toolbox WeChat Files ...\MoonToolBox-PCD` 这类带空格路径后可启动；`/api/health` 返回 `ok`；`/api/tools` 仅返回 `PCD 转 PGM` 和 `PCD 切片`。随后运行普通 `frontend` 构建，恢复开发目录的完整模式前端产物。
- 风险、限制或尚未验证项：未在对方真实电脑上远程实测；若对方只复制 exe 而没有完整 `runtime/python` 目录，仍会因包不完整启动失败。

## 2026-09-09

- 任务目标：降低 PCD 临时发行包后端日志误判，避免旧启动记录叠加成疑似重复报错。
- 修改文件：`scripts/start_local.ps1`、`scripts/tray_launcher.py`、`.agents/TASK_LOG.md`。
- 主要变更：`start_local.ps1` 每次启动前清空本次运行相关日志文件；`tray_launcher.py` 启动后端时用覆盖模式写入 `backend.out.log` 和 `backend.err.log`，避免多次启动记录追加在一起。这样用户打开日志时只看到当前运行的一组 Uvicorn 启动信息。
- 验证结果：重新生成 `release/MoonToolBox-PCD.zip`，从发行目录临时使用 `18115` 端口启动，`/api/health` 返回 `ok`；`backend.err.log` 中 `Started server process` 计数为 1。随后运行普通 `frontend` 构建，恢复开发目录完整模式前端产物。
- 风险、限制或尚未验证项：未在对方真实电脑上远程实测；若对方保留旧解压目录并继续运行旧脚本，仍可能看到追加的旧日志。

## 2026-09-09

- 任务目标：修复 PCD 临时发行包在后端已经启动时仍可能提示“后端启动超时”的问题。
- 修改文件：`scripts/tray_launcher.py`、`scripts/start_local.ps1`、`.agents/TASK_LOG.md`。
- 主要变更：`tray_launcher.py` 的健康检查改为使用 `ProxyHandler({})` 强制直连 `127.0.0.1`，避免系统代理干扰本机 `/api/health` 请求；健康检查超时时间从 1 秒放宽到 2 秒，启动等待次数从 60 次提升到 180 次；健康接口短暂不可达时补充检查本机端口连通性，减少 Uvicorn 已经运行但托盘误报超时。`start_local.ps1` 设置 `NO_PROXY/no_proxy=127.0.0.1,localhost`，让子进程也默认绕过本机代理。
- 验证结果：重新生成 `release/MoonToolBox-PCD.zip`，从发行目录临时使用 `18116` 端口启动，`/api/health` 返回 `ok`，`tray_state.json` 写入托盘和后端 PID，`backend.err.log` 中 `Started server process` 计数为 1 且没有 timeout 文本。随后运行普通 `frontend` 构建，恢复开发目录完整模式前端产物。
- 风险、限制或尚未验证项：未在对方真实电脑上远程实测；如果对方机器 8010 端口被其他程序占用，仍可能需要更换发行端口或退出占用程序。

## 2026-09-09

- 任务目标：修复 PCD 临时发行包在 Edge 中打开后黑屏的问题。
- 修改文件：`backend/app/main.py`、`frontend/src/App.vue`、`scripts/tray_launcher.py`、`.agents/TASK_LOG.md`。
- 主要变更：`tray_launcher.py` 打开浏览器时为首页追加 `_rt` 时间戳，避免 Edge 继续复用旧 `index.html` 进而引用历史 `bundle.js`；`backend/app/main.py` 为 HTML 入口设置 `no-store/no-cache`，新增 `/favicon.ico` 路由避免缺失图标产生 500；`frontend/src/App.vue` 对后端工具字段做字符串兜底，避免空值字段导致前端运行时崩溃。
- 验证结果：发行包从临时端口启动后，`/?_rt=verify` 返回 200，响应头包含 no-cache，HTML 不引用 `bundle.js`，`/favicon.ico` 返回 200，`/api/tools` 仅返回 `pcd_map,pcd_tile`；使用 Codex 内置浏览器打开页面，页面标题为 `rostoolbox`，默认显示 `PCD 转 PGM`，左侧仅两个 PCD 工具，无黑屏。随后运行普通 `frontend` 构建，恢复开发目录完整模式前端产物。
- 风险、限制或尚未验证项：未在对方真实电脑上远程实测；若对方继续使用旧解压目录或旧浏览器标签页，仍可能看到旧 `bundle.js`，需要删除旧目录并重新解压最新 zip 后从新地址打开。

## 2026-09-09

- 任务目标：彻底规避 PCD 临时发行包在外部机器上前端黑屏的问题。
- 修改文件：`frontend/src/main.ts`、`frontend/src/PcdReleaseApp.vue`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：新增 PCD 发行包轻量前端 `PcdReleaseApp.vue`，只加载 `fetchSystemInfo/fetchTools/runTool` 和两个 PCD 工具表单；`main.ts` 根据 `VITE_ROS_TOOL_RELEASE_PROFILE=pcd` 动态加载轻量入口，避免 PCD 包执行完整工具箱的 `App.vue`、`ToolForm.vue`、ROS、Three、3D 查看器等依赖。这样外部机器即使完整工具箱某些依赖在浏览器里触发空值错误，也不会影响 PCD 临时包。
- 验证结果：重新生成 `release/MoonToolBox-PCD.zip`，PCD 构建只转换 13 个前端模块，发行包 `frontend/dist` 仅包含 `index-DK9fqqXD.js`、`PcdReleaseApp-uZo0avMB.js` 和 CSS；zip 内无 `bundle.js`、无完整工具箱 `App-*`、无 `OrbitControls/Nav3DViewer/GlobalRelocalization` 资源。发行目录临时端口启动后 `/api/tools` 返回 `pcd_map,pcd_tile`，使用浏览器打开页面可正常渲染 `rostoolbox`、`PCD 转 PGM` 和 `PCD 切片`，无黑屏。
- 风险、限制或尚未验证项：未在用户朋友的真实电脑上远程实测；如果对方仍看到 `bundle.js`，可判定没有运行本次 18:40 之后生成的 zip，或浏览器访问的是旧 8010 服务。

## 2026-09-09｜撤销轻量 PCD 前端并改走 IExpress 安装包

- 任务目标：用户反馈上一轮临时前端入口导致基础功能异常，要求丢掉该改动，并评估改走 exe 安装包。
- 修改文件：
  - `frontend/src/main.ts`
  - `frontend/src/PcdReleaseApp.vue`
  - `scripts/install_pcd_payload.ps1`
  - `scripts/build_iexpress_installer.ps1`
  - `scripts/build_installer_pcd_iexpress.cmd`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - 已恢复前端主入口为原始 `App.vue`，删除临时 `PcdReleaseApp.vue`，避免影响原本完整工具箱界面。
  - 新增 Windows IExpress 自解压安装包流程，生成 `release/rostoolbox-pcd-setup.exe`。
  - 安装 payload 默认安装到 `%LOCALAPPDATA%/MoonToolBox PCD`，创建桌面与开始菜单 `rostoolbox` 快捷方式并启动 `rostoolbox.exe`。
  - 修复 payload 脚本目录解析，使用 `$PSScriptRoot` 定位随安装器解压出的 `MoonToolBox-PCD.zip`。
  - 为 payload 增加测试参数 `-InstallDir`、`-SkipShortcuts`、`-SkipLaunch`，便于验证安装复制流程且不影响正式安装默认行为。
- 验证：
  - 已重新生成 `release/rostoolbox-pcd-setup.exe`。
  - 已用带空格的临时路径验证 payload 能解压并复制 `rostoolbox.exe`、`runtime/python/python.exe`、后端、前端 dist 与模块配置。
  - 已重新执行普通前端 `npm run build`，恢复本机完整前端 dist。
- 风险与限制：
  - 本机工具层直接执行最终安装 exe 曾被系统策略拒绝创建进程，因此未在当前会话中完整点击运行安装器；已验证安装器内使用的 payload 安装逻辑。
  - IExpress 安装包未签名，其他电脑首次运行可能出现 Windows SmartScreen 提示。

## 2026-09-09｜默认打包改为 PCD-only 并裁剪非 PCD 代码

- 任务目标：用户放弃安装包路线，要求沿原有打包方式默认只打包 PCD 转 PGM 和 PCD 切片，其他模块不显示，能不打包的代码也不进入发行包。
- 修改文件：
  - `scripts/build_dist.ps1`
  - `scripts/build_installer.ps1`
  - `backend/app/api/routes.py`
  - `backend/app/services/cpp_runner.py`
  - `frontend/src/App.vue`
  - `frontend/src/components/Sidebar.vue`
  - `frontend/src/env.d.ts`
  - `README.md`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要变更：
  - `build_dist.ps1` 和 `build_installer.ps1` 默认 profile 改为 `pcd`；需要完整包时显式传 `-Profile full`。
  - PCD 默认发行包继续写入独立 `data/tool_modules.json`，只启用 `pcd_map` 和 `pcd_tile`。
  - PCD 包只收录 `pcd_map_cli.exe` 和 `pcd_tile_cli.exe`，并保留根目录 `rostoolbox.exe` 启动器。
  - PCD 包复制后删除非 PCD 后端 service：浏览器桥接、costmap、全局重定位、MTSlash、导航离线地图、导航录制、网络扫描、ROS 数据源和运行参数服务。
  - PCD 包删除非 PCD 前端异步 chunk：全局重定位、导航 3D、ROS websocket/OrbitControls 等独立构建产物。
  - 后端路由和 `cpp_runner.py` 改为懒加载非 PCD 服务，保证 PCD 包删除这些文件后仍可启动。
  - 撤销前端 PCD 特殊 UI 逻辑，普通首页、左侧导航和品牌行为不再因打包 profile 被强制改写。
- 验证：
  - `backend/app/api/routes.py` 与 `backend/app/services/cpp_runner.py` 已通过 `py_compile`。
  - `frontend` 已通过 `npm run build`。
  - 已执行默认 `scripts/build_dist.cmd`，输出 `release/MoonToolBox-PCD` 与 `release/MoonToolBox-PCD.zip`。
  - 验包确认 C++ exe 仅有 `pcd_map_cli.exe`、`pcd_tile_cli.exe`；后端 service 仅保留 PCD 必需文件；前端 assets 仅保留主入口 JS/CSS；包内后端导入返回工具列表 `['pcd_map', 'pcd_tile']`。
- 风险与限制：
  - 前端主入口 bundle 仍包含通用框架和部分表单逻辑；要做到完全按工具源码级拆包，需要进一步把 `ToolForm.vue` 拆成按工具动态加载的页面模块。
  - 当前验证未启动完整托盘流程，只验证了构建、包内容和后端导入工具清单。

## 2026-09-09｜排查 PCD 包外部电脑黑屏 indexOf(null)

- 任务目标：用户反馈本机不报错、其他电脑打开 PCD 包黑屏，要求先查清原因，不继续打包。
- 修改文件：
  - `frontend/src/components/ToolForm.vue`
  - `scripts/build_dist.ps1`
  - `.agents/PROJECT_OVERVIEW.md`
  - `.agents/TASK_LOG.md`
- 主要结论：
  - 当前本机 8010 进程来自 `%LOCALAPPDATA%/MoonToolBox PCD` 旧安装目录，不是最新 `release/MoonToolBox-PCD`；该旧目录仍返回旧 HTML 和旧 `index-BtUkf8Vx.js`。
  - `null.indexOf` 的压缩代码位置对应 `roslib` 依赖带入的 `@xmldom/xmldom` XML 解析器，表现为有代码把 `null` 当 XML 字符串解析。
  - 根因是 `ToolForm.vue` 顶部静态导入 `liveAdapter.ts`，使 PCD 首屏即加载 `roslib/@xmldom`，即使 PCD 包未启用 ROS 导航工具。
- 主要变更：
  - 将 `ToolForm.vue` 对 `createRosLiveAdapter/createSharedRosLiveAdapter/getSharedRosSessionStats` 的静态运行时导入改为动态导入，仅在 ROS 导航相关功能实际连接时加载。
  - PCD 打包清理规则新增删除 `liveAdapter-*.js`，避免禁用 ROS 功能的 PCD 包携带该异步 chunk。
- 验证：
  - 已运行 `backend/app/api/routes.py` 与 `backend/app/services/cpp_runner.py` 的 `py_compile`。
  - 已运行 `frontend npm run build`，构建通过。
  - 构建后主入口 `index-BF56sdFm.js` 从约 460KB 降到约 207KB，`liveAdapter-_z-UpUPI.js` 成为独立异步 chunk。
  - 主入口 bundle 中已确认不包含 `DOMParser/fromExtendedJSON/BSON Regex/xmldom/parseFromString`；这些代码只存在于 `liveAdapter` 异步 chunk。
- 风险与限制：
  - 本次按用户要求未重新执行发行打包。
  - 未在外部干净电脑实机验证；需要用下一次新包确认黑屏是否消失。
