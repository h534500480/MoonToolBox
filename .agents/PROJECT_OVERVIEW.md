# 项目地图：ROS_PLATFROM

仅包含 PCD 转 PGM、PCD 切片、全局重定位候选点、ROS 定位导航测试、IMU 标定。默认首页是 platform 风格三维工作台。

## 优先入口

- frontend/src/App.vue 管理工具目录、分模块任务结果与页面过渡。bootstrap.ts 注册五条工具路由，在切换前按需加载页面。
- 标题说明统一使用 components/HelpHint.vue，提示挂到 body，支持悬停、键盘聚焦与触屏。持续追加的文本使用 components/LogOutput.vue，以有界滚动区保留阅读位置。composables/useProgressLog.ts 将任务真实阶段按时间顺序转为最近 160 条消息；建图新任务重置该窗口，原始导出历史独立保存。面板动效与减少动画偏好见 styles.css，窄屏布局见 platform/mobile.css。
- frontend/src/pages：页面组件覆盖五个模块，`ImuCalibrationPage.vue` 负责 rosbag2 db3 IMU Allan 标定。
- composables/useNavigationController.ts：原导航控制、初始位姿、目标下发、诊断、录制；connectionEnabled 控制显式接入。
- ROS 接入意图：`lib/ros/connectionIntent.ts` 用 sessionStorage 保存当前标签页的主动连接/断开选择；刷新/模块返回在配置就绪后自动重新接入，不恢复任务执行。模块退出同步缓存最新显示话题；`lib/ros/liveAdapter.ts` 在 pagehide 尽力取消订阅/关闭 socket，BFCache 恢复重新接入；只有适配器负责重订阅。真实连接采用持续退避重试，手动断开/卸载停止重试，卸载后的异步回调不再创建连接。回归 `tests/ros-lifecycle.test.mjs`。
- 定位与导航可在平台设置选择 `gateway`。`endpointSettings.ts` 用共用设备地址及各自的端口和协议生成 rosbridge、Gateway 地址，`navigationSource.ts` 统一来源与共享键。`gatewayDiscovery.ts` 读 HTTP 能力、CDR 定义和话题，`gatewayLiveAdapter.ts` 用双 WebSocket 订阅、发布和调用登记服务。用户可选择按管理地址记住令牌，浏览器存储键独立于桌面版后端同步。建图继续使用 rosbridge，远程命令使用 SSH。见 `docs/NAVIGATION_TASKS.md` 与 `frontend/tests/ros-gateway.test.mjs`。
- composables/useRelocalizationController.ts：候选点编辑、拖动、历史、参数及真实导出。
- components/Nav3DViewer.vue：ROS 显示对象、TF、体素、初始位姿和演示/真实接管；机器狗姿态帧由 ROS 接入设置的 `robot_tf_frame` 控制，默认 `body`；离线地图可在加载区选择占据网格、点云或渲染，并即时设置点云大小、点云颜色、分层增强对比度和占据网格颜色；lib/scene/platformArena.ts 负责默认场地与机器狗锚点；lib/ros/voxelGrowth.ts 负责离线 voxel GPU 生长动画。
- components/NavTopicPanelList.vue：真实话题生命周期、暂停/详情/排序/录制。
- 定位右侧自定义指令：`components/CustomCommandPanel.vue` 管理搜索、拖拽排序、逐项远程输出和中断；`composables/useCustomCommands.ts` 维护独立命令 WebSocket、页面心跳和仅内存中的 SSH 密码/局域网令牌；`lib/customCommands.ts` 校验整段命令并迁移旧话题/服务按钮。本地存储键仍为 `ros-platform.custom-commands.v1`，普通浏览器配置不跨设备同步。平台设置共用设备主机，`lib/ros/endpointSettings.ts` 兼容原 ROS 完整 URL，ROS 与 SSH 分别配置端口；SSH 支持多行初始化。后端 `api/remote_commands.py` 经 AsyncSSH 创建每命令独立 PTY，本机来源直连，局域网要求同源 HTTPS/WSS 与服务端令牌，断链中断前台命令；Vite `/api` 开启 WS 代理。详见 `docs/NAVIGATION_TASKS.md`。
- lib/scene：参考 platform 的模型、动作、场地和候选演示；platform：演示与视觉状态。
- backend/app/catalog.py：五模块 allowlist；api/routes.py：API；services/cpp_runner.py：真实 C++ 调用；services/imu_calibration.py：Windows 本地读取 rosbag2 SQLite3 并计算 Allan 统计。
- PCD 切片页的独立 PCT 生成区：`pages/MappingPage.vue` 复用输入 PCD/输出目录并选择 CPU/CUDA；`services/pct_tomogram_jobs.py` 启动可取消的本项目工作进程，`pct_tomogram_worker.py` 以 `pct_cpu_backend.py` 调用 `cpp/src/pct_tomogram_cpu` 原生 CPU 核心，或调用内置 `services/pct_cuda` 原版 CUDA 核心，不运行时依赖外部导航工程。输出固定在切片输出目录的 `pct/tomogram.pickle`，不自动部署；本机或 HTTPS+令牌可用。CPU 核心由本项目 CMake 编译，Open3D 依赖见 `backend/requirements-pct-cpu.txt`，CUDA 13 依赖见 `backend/requirements-pct-cuda.txt`。独立发行包暂不支持 PCT 工作进程。CUDA 算法附带上游 GPLv2 许可，发布前须核对与根目录 MIT 的兼容性。详见 `docs/PCT_GENERATION.md`。
- cpp/CMakeLists.txt：四 CLI；tests/test_platform.py：独立 HTTP/C++ 回归。

## 运行与约定

开发前端 5180，后端/生产静态页面 8100。Python 用工作区 .venv，CLI 位于 cpp/build。配置、录制、测试输出受 ignore 管理。

本分支 worktree 与原工作区分离，原项目未跟踪文件未覆盖。旧首页、收藏、Python GUI、网络扫描、回放及其他导出已移除。当前保留 frontend/android 原生工程和本地文件/点云预览能力；网页构建资源须经 Capacitor sync 更新，Android 交互适配进度见 docs/ANDROID_ADAPTATION_PLAN.md。首轮容器/触屏能力分流、悬浮输入与导航文件/手势已接入，真机验收尚未完成。

IMU 标定工具 key 为 `imu_calibration`，路由 `/tools/imu-calibration`，左上角标题按钮可切换进入。当前支持 `sensor_msgs/msg/Imu` 或 `sensor_msgs/Imu` 且 `serialization_format=cdr` 的 rosbag2 SQLite3 `.db3`，不依赖 Windows 本机 ROS2；输出 gyro/accel 三轴 Allan deviation、noise density、random walk、bias instability 和 YAML 预览。部分驱动可能把 `linear_acceleration` 按 g 发布，页面当前按消息原单位展示。

演示点禁止导出；真实加载清除演示历史；断线不得静默恢复演示。狗 Y-up 模型转换为 ROS Z-up，真实姿态保留完整四元数。候选点拖动保持高度。

真实硬件、服务版本、长时录制和超大地图性能尚未验证。详细边界见 docs/WEB_ARCHITECTURE.md。

## 导航任务侧栏（2026-09-18）

- `pages/NavigationWorkspace.vue` 顶部定位/导航/建图共用 Viewer；建图显示独立图层并隐藏原导航位姿和地图，避免 world/map 混用。`components/MappingWorkspace.vue` 按接入、图层、点云处理、导航地图、栅格编辑五类折叠与内部滚动；`RasterMapEditor.vue` 只管理离线 PGM/YAML 文件及画笔/历史，`lib/mapping/rasterMap.ts` 负责格式与三态阈值，`lib/scene/rasterLayer.ts` 将栅格以 512 格纹理块投到三维主视图并拾取格坐标，纯 UI 状态不重绘；切换分类/收起不丢当前副本。`PlatformSelect.vue` 是平台风格下拉；点云裁剪直接在 `Nav3DViewer.vue` 主视图逐点做屏幕投影多边形圈选，`ViewAxis.vue` 点击/拖动调整视角。`composables/useToolbarPlacement.ts` 监听面板真实边界，`lib/toolbarPlacement.ts` 计算视角工具栏避让位置；`composables/useClipDockPlacement.ts` 按任务详情与左侧列表实测边界停靠导航坐标裁剪工具，空闲时贴右边，不依赖固定视口断点。重置视角按机器人 TF、离线地图、配置地图话题、原点顺序取焦点。`composables/useMapping.ts` 显式订阅可配置的 PointCloud2/Path/Odometry，默认独立建图 Super-LIO 的 `/superlio/mapping/cloud_world`、`/superlio/mapping/path`、`/superlio/mapping/odom`，固定 world；`messages.ts` 只依赖消息外层坐标系，Path 整条替换，Odometry 显示 IMU 位姿轴，不依赖 child_frame_id 或导航 TF。`lib/mapping` Worker 累计、同步射线三态栅格、可撤销 XYZ 滤波；`lib/scene/mappingLayer.ts` 管理渲染。支持 PCD 导入/清除/导出、PGM/YAML、轨迹 CSV 与任务 JSON；不启停 ROS 节点、不解析或录制 rosbag、不自动部署地图。使用/安全边界见 `docs/MAPPING_WORKSPACE.md`；回归 `node tests/mapping.test.mjs`、`node tests/raster-map.test.mjs`、`node tests/raster-layer.test.mjs`。
- 大点云路径：`backend/app/services/mapping_offline.py` 经独立 rosbridge 归档 PointCloud2 XYZ 或接收离线 PCD；`cpp/src/mapping_edit_cli` 负责全量体素、裁剪及 KD 树 SOR/半径滤波。离线显示可用 `--mode full` 一次输出完整有效 XYZ，或 `--mode display` 按自设体素仅输出真实原始点样本；不随视角重载、不设固定点数上限，后端编辑及导出始终读取完整 PCD。实时浏览器预览仍使用独立抽样预算。当前独立 Super-LIO 预设的二维地图改订阅建图端 `/superlio/mapping/occupancy_grid` 与 `/superlio/mapping/grid_status`；`occupancyPreview.worker.ts` 校验并按预算抽样显示，`mappingLayer.ts` 按快照动态宽高/原点绘制。其他算法仍可选浏览器 Worker 射线累计。两种模式的点云编辑不反写射线；建图端完整 PGM/YAML 不由浏览器抽样图导出。临时目录默认 `mapping_sessions/`，C++ CLI 须随发行包构建；详见 `docs/MAPPING_WORKSPACE.md`。
- 建图点云处理复用 Viewer 六向坐标裁剪，控制器维护原始／当前可见范围。隐藏点不参与滤波或修补，但应用后仍以原始 XYZ 合并保留；大点云在后端分阶段处理，浏览器小快照在 Worker 中分区。裁剪不修改权威 PGM 或射线栅格。
- `components/NavigationTasks.vue` 管理任务、点位草稿、JSON 导入导出；本地存储键 `ros-platform.navigation-tasks.v1`。任务记录坐标系，不匹配当前场景时禁止编辑并隐藏连线。
- `lib/navigationTasks.ts` 定义 version 1 文件、TaskScene、路线循环参数和兼容局域网 HTTP 的编号生成；`lib/navigationRunner.ts` 管理执行快照、循环等待、单点下发、运行中已有点位更新及反馈/暂停/继续/取消。修改当前目标须等同编号取消确认后重新下发；修改后续点只更新快照。`NavigationTasks.vue` 的临时单点目标与已保存任务互斥。NavigationTransport 提供 sendGoal/control/subscribe；`lib/rosNavigationTransport.ts` 已接默认 SCAN 的 /nav2_goal_request、/nav2_goal_context、/nav2_goal_control 和 /nav_ndt_status；useTaskNavigation 共享连接，navigationOwnership 提供同来源浏览器控制租约。仅同编号 reached+request_completed 推进；明确到点须解除执行器的临时 blocked/unknown 后处理到点动作与续发，人工暂停/取消意图仍保留；规划失败但导航端仍持有同编号目标时保留任务控制，目标释放后才标记失败；页面丢失本地会话但看到带编号残留目标时可经确认接管暂停，不恢复任务队列。底部“取消任务”改为当前 ROS 连接的机器级无编号 cancel，连接可用即可确认发送，新的 canceled 回执才算成功，取消期间锁住本地队列；不受本地任务编号或浏览器控制租约限制。断流/定位失效停止队列推进并保留任务锁。无生产模拟模式。虚线仅表示点位顺序。
- PCT 3D 在导航任务侧栏右侧独立可缩起浮窗切换，并在本机缓存模式；运行中锁定切换。新任务的 `planner` 字段标记创建模式，旧任务未标记。`pctNavigationStatus.ts` 解析 `/nav_status`，`rosNavigationTransport.ts` 选择 `/nav_goal_*` 或原 `/nav2_*`；`navigationRunner.ts` 对 PCT 点间就绪事件驱动等待。PCT 点位的 `heightReference` 明确区分 map 地面 Z (`ground`) 与 body 机体中心 Z (`body`)；新地图查格点保存地面 Z，真实 body 取点和旧无标记点保存机体 Z。下发时透传数值并带 `pose.height_reference`，前端不加机高；无 pickle 回退点及路线插值点须逐点核对高度后才能发送，Nav2 请求不带该字段。`useTaskNavigation.ts` 读取 PCT `body_height` 供预览，不作为启动门禁。`backend/app/services/pct_map_preview.py` 只读加载后端可信本机 pickle，按可配置的每类点数预算抽样三个二进制图层并保留全量栅格供精确查格；`lib/scene/pctPreviewLayer.ts` 将抽样图层构造成点云及独立预算的占据 voxel 与受光照渲染，预算在平台设置 → 离线地图配置并保存于当前浏览器。地表样本按代价阈值拆成普通／高代价两类，与可通行位置、顶面共四个多选显示开关，渲染和前端拾取共用可见类别。`Nav3DViewer.vue` 与离线 PCD 共用可选对象的坐标裁剪控件。裁剪不改后端地图；地图打点先拾取当前显示的未裁剪样本 XYZ，再沿 map −Z 查询完整 pickle 中同 XY 格不高于起点的最近地面，保存 ground；不从 Z=0 起算。未加载 pickle、未命中样本或下方无地面均不创建地图点。`/cell` 新增可选 z，旧 layer 查询保留，前后端须同步更新。手工改 Z 不自动查格，body 位姿取点仍不依赖 pickle。PCT 模式临时叠加 `/pct_path` 并隐藏 `/plan`。详见 `docs/NAVIGATION_TASKS.md`、`docs/PCT_MAP_PREVIEW.md`。
- 机器级取消收到当前连接的 `canceled` 终态后，传输层必须同步清除本地 `active` 目标锁；仅更新提示而不清锁会使新任务继续被 `ready` 拦截。
- 导航离线预览长任务：`services/nav_preview_jobs.py` 为 PCT pickle 与离线 PCD 提供单任务后台进度／取消；PCT 的分层抽样可检查取消，pickle 反序列化结束后才可中断，PCD 的 `nav_pcd_preview_cli --progress` 报已扫描点数并可由后端终止子进程。`NavigationWorkspace.vue` 的共用小悬浮窗展示两类加载状态，`lib/navPreviewLoader.ts` 轮询；完成传输后才激活 PCT 查格会话或离线 PCD 射线缓存，取消保留旧地图。PCT 每类预览上限 100 万点是浏览器保护而非全量栅格上限；Android 原生离线 PCD 不报告精确进度。
- Viewer 的 waypoint 模式复用初始化地面选点和变换控件，通过 taskPosePlaced 回调连续新增并自动保存，taskPoseChange 仅更新选中点；点击编号只切换控件目标，并将点位列表与详情面板分别滚动到选中行及编辑区。PCT 地图取点失败在主视图显示可关闭原因提示。先选择取点方式，机器狗取点保留草稿确认；地图模式调整实时保存。机器狗当前位置要求真实连接及可解析位姿。
- `lib/scene/combinedPoseControls.ts` 统一平移与旋转指针仲裁：初始化与任务均同时显示平移和三轴旋转，拖动时锁定相机和阻尼。任务保存 XYZ 欧拉角 roll/pitch/yaw（rad），旧 version 1 文件缺失 roll/pitch 时补零。回归页面 `frontend/tests/combined-pose-controls.html`，浏览器脚本 `combined-pose-controls.test.cjs`。
- 回归：frontend 下运行 `node tests/navigation-tasks.test.mjs`、`node tests/navigation-runner.test.mjs`、`npm run typecheck`、`npm run build`。使用与接入约定见 `docs/NAVIGATION_TASKS.md`；刷新只恢复任务定义，不自动恢复执行。
- 任务点到点动作：`navigationTasks.ts` 的 TaskPoint 持久化完整命令及完成后等待秒数，兼容旧 version 1 文件；`NavigationTasks.vue` 点位编辑可套用已有自定义指令或直接输入。`navigationRunner.ts` 在同编号 reached 后先等 `useCustomCommands.ts` 独立 SSH 命令退出码 0，再等待点位时间并下发下一点；失败/断链不续发，取消会中断当前命令。该通道沿用平台设置的 SSH 连接及局域网 HTTPS/WSS 约束，不通过 ROS topic pub 解析命令。持续不退出的命令会阻止后续点位。

- 导航点位编辑：NavigationTasks 支持列表拖放重排；进入点位编辑时仅滚动右侧详情面板到编辑区，窄视口优先露出保存按钮。`taskScenePoints` 将已有点的编辑草稿只投影到场景预览，编号/箭头/顺序线跟随坐标轴实时移动，普通模式保存后才持久化、取消恢复原点；Nav3DViewer 对同一组点位原地更新几何数据，避免拖动时重建全部编号纹理。Viewer 以屏幕距离拾取顺序线段，通过 TaskRouteInsertion 相邻编号校验插入位置。插点立即持久化，视角拖动和坐标轴操作不插点，运行任务仍锁定。

- 2026-09-22 位姿编辑：poseVisualScale.ts 统一距离平方根缩放并封顶，编号拾取和显示优先于组合坐标轴；选点后仅列表内平滑居中。插点朝向取前后路径切线角平分线。模型/HUD/任务取狗位姿共用 resolveRobotTfPose：配置 body 无任何样本时允许 base_link 完整链降级并明确提示，自定义坐标系不降级。

- 平台交互：platform/interaction.ts 集中识别 Android 原生容器、主指针触摸能力与紧凑布局，main.ts 安装；MobileInputOverlay.vue 在根层管理独立草稿和确认提交。Android MainActivity 发送 ros-window-insets，RosFilePickerPlugin 新增 readTaskText/saveTaskText。NavigationTasks 复用数据校验，桌面 HTML 拖放、触屏编号 Pointer 手柄；Viewer 触屏只对单指轻点执行选点，拖动/双指保留相机。App 工具目录加载结束仍缺失工具时显示能力不足入口，不无限等待。
- 布局预设：平台设置提供自动、3200×1440 横屏、常规手机、桌面布局；interaction.ts 保存 ros-platform.layout-preset.v1，styles.css 的 --workspace-edge、--workspace-panel-top 定义场景面板的外边距与顶边，mobile.css 按实际 CSS 视口调整安全区和滚动。导航全局规划以任务列表为锚点，useClipDockPlacement 按详情与裁剪工具占用宽度确定可并排空间。预设不改变三维渲染或 ROS 会话；建图现为单个分类面板，低高度缩紧标题并保留内部滚动和独立底栏；窄屏话题抽屉打开时暂时隐藏监控面板以避免重叠。

## Windows 独立发行包

- `backend/desktop.py` 是 Nuitka standalone 编译入口，托盘与 Uvicorn 同进程。发行版仅监听 127.0.0.1，保留已绑定套接字并在首选端口占用时回退到系统端口；用户目录文件锁与随机实例标识避免误认其他服务。源码开发仍使用 backend/run.py。
- `backend/app/paths.py` 统一资源/用户数据路径；发行数据在 `%LOCALAPPDATA%/ROSPlatform/UserData`，静态资源与四个 CLI 在安装目录 runtime 下。`desktop_api.py` 仅发行版启用，持久化界面偏好和任务，排除控制租约；`frontend/src/main.ts` 先恢复偏好，再动态加载 bootstrap.ts 的 Vue 启动逻辑。
- `scripts/build_dist.ps1` 使用独立 Python 3.12 x64 构建环境、固定 requirements-package.txt、CMake Release 静态 MSVC、Nuitka（含 Tk/NumPy 依赖），按白名单汇集运行文件并审计源码与调试产物。`build_installer.ps1` / installer.iss 生成 ROSPlatformSetup.exe；便携 ZIP 同时保留。构建缓存与发行产物继续位于已忽略 build/、release/，不提交。
- 使用与验证见 docs/WINDOWS_DISTRIBUTION.md、tests/test_distribution.py、frontend/tests/desktop-distribution.test.cjs。C++/Python 编译不构成防逆向保证，浏览器端 JS 仍可访问。

## Jetson ROS 桥接入口

- `scripts/rosbridge-forward.service` 是 Jetson 的 systemd 部署配置：仅监听 `10.10.15.3:9090`，通过已有免密 SSH 转发到 Ubuntu `192.168.123.98:9090` 的 rosbridge。Jetson 本机 `rosbridge.service` 应保持停用，避免重启后端口冲突；现有 `geneox-superlio-tunnel.service` 的 `9020/9021` 转发不受影响。


## 预览着色（2026-10-21）

- 建图 PCT 分类编辑：`services/mapping_pct.py` 受限加载完整五通道 pickle，以磁盘阶段提供分类处理、预览、撤销和完整 pickle 导出；`lib/mapping/pctClient.ts` 仅接收可选体素抽样的四类点，`useMapping.ts` 在已有工作台复用滤波与修补入口并只指定类别，后端按原层逐层处理、回写，`mappingLayer.ts` 独立着色。PCT 体素滤波由 C++ 返回真实源点以避免质心跨类别落格；补点冲突跳过并提示，全部冲突则拒绝预览。高代价补点保留高代价语义；可通行机体是推导类别，其删除转为不可通行。见 `docs/MAPPING_PCT_EDIT.md`。

- `pctPreviewLayer.ts` 按地表原始代价与阈值分组并在组内调节基色明度；`mappingLayer.ts` 对导入/归档的离线 PCD 以截尾平均高度和分位范围生成顶点渐变，实时扫描仍保持单色；导航离线 PCD 复用话题分层增强但用 95% 高度分位抗离群点，外观对比度由平台离线地图配置单独保存。三者都不改原始 XYZ、pickle 代价或导航判定。

## 可视化地表修补（2026-10-19）

- 建图“点云处理”的 `components/SurfaceRepairPanel.vue` 通过 `MappingWorkspace` 与 `Nav3DViewer.vue` 从当前实际显示的原 PCD 点直接拾取真实 XYZ：1～16 个参考点的三维邻域拟合地表，参考点模式不画屏幕多边形；边界取实测顶点 XY，四角可逐角微调 XYZ，排除区为世界 XY 凸多边形。`scene/mappingLayer.ts` 独立渲染可拾取的青色边界／红色排除区顶点；单击选中后复用 `combinedPoseControls.ts` 的世界坐标平移轴，拟合及排除区仅显示 X/Y，四角边界再显示 Z，草稿与表单同步而不重复上传整图点云。不手填投影 Z 或参考高度范围。离线显示可选体素首点样本，但修补邻域从后端完整 PCD 计算；实时浏览器预览仍单独抽样。`useMapping.repairDraft` 管理草稿及青色新增点样本。
- 完整点云修补复用 `/api/mapping/offline/{id}/preview` 的 `surfaceRepair` spec，`services/surface_repair.py` 校验，`mapping_edit_cli/surface_repair.hpp` 执行 CPU RANSAC＋最小二乘或四角双线性插值，流式保留原有效 XYZ 并追加补点。二进制预览末尾追加最多 1 万补点样本，元数据 `added_preview_count` 定界；原客户端需与服务同步更新。复用确认／撤销，不自动生成 tiles、PCT、PGM。
- 方案 JSON 只保存修补设置，不保存点云，重新加载需重选拟合参考点。需要重建 mapping_edit_cli、重启后端；文档 `docs/SURFACE_REPAIR.md`，回归 `tests/test_surface_repair.py` 和 `frontend/tests/surface-repair.test.cjs`，隔离页不接 ROS。
