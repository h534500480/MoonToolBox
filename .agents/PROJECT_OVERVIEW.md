# 项目地图：ROS_PLATFROM

仅包含 PCD 转 PGM、PCD 切片、全局重定位候选点、ROS 定位导航测试、IMU 标定。默认首页是 platform 风格三维工作台。

## 优先入口

- frontend/src/App.vue：工具定义、异步页面、分模块任务结果；main.ts：路由。
- frontend/src/pages：页面组件覆盖五个模块，`ImuCalibrationPage.vue` 负责 rosbag2 db3 IMU Allan 标定。
- composables/useNavigationController.ts：原导航控制、初始位姿、目标下发、诊断、录制；connectionEnabled 控制显式接入。
- ROS 接入意图：`lib/ros/connectionIntent.ts` 用 sessionStorage 保存当前标签页的主动连接/断开选择；刷新/模块返回在配置就绪后自动重新接入，不恢复任务执行。模块退出同步缓存最新显示话题；`lib/ros/liveAdapter.ts` 在 pagehide 尽力取消订阅/关闭 socket，BFCache 恢复重新接入；只有适配器负责重订阅。真实连接采用持续退避重试，手动断开/卸载停止重试，卸载后的异步回调不再创建连接。回归 `tests/ros-lifecycle.test.mjs`。
- composables/useRelocalizationController.ts：候选点编辑、拖动、历史、参数及真实导出。
- components/Nav3DViewer.vue：ROS 显示对象、TF、体素、初始位姿和演示/真实接管；机器狗姿态帧由 ROS 接入设置的 `robot_tf_frame` 控制，默认 `body`；离线地图可在加载区选择占据网格、点云或渲染，并即时设置点云大小、点云颜色和占据网格颜色；lib/scene/platformArena.ts 负责默认场地与机器狗锚点；lib/ros/voxelGrowth.ts 负责离线 voxel GPU 生长动画。
- components/NavTopicPanelList.vue：真实话题生命周期、暂停/详情/排序/录制。
- 定位右侧自定义指令：`components/CustomCommandPanel.vue` 管理搜索、拖拽排序、逐项远程输出和中断；`composables/useCustomCommands.ts` 维护独立命令 WebSocket、页面心跳和仅内存中的 SSH 密码/局域网令牌；`lib/customCommands.ts` 校验整段命令并迁移旧话题/服务按钮。本地存储键仍为 `ros-platform.custom-commands.v1`，普通浏览器配置不跨设备同步。平台设置共用设备主机，`lib/ros/endpointSettings.ts` 兼容原 ROS 完整 URL，ROS 与 SSH 分别配置端口；SSH 支持多行初始化。后端 `api/remote_commands.py` 经 AsyncSSH 创建每命令独立 PTY，本机来源直连，局域网要求同源 HTTPS/WSS 与服务端令牌，断链中断前台命令；Vite `/api` 开启 WS 代理。详见 `docs/NAVIGATION_TASKS.md`。
- lib/scene：参考 platform 的模型、动作、场地和候选演示；platform：演示与视觉状态。
- backend/app/catalog.py：五模块 allowlist；api/routes.py：API；services/cpp_runner.py：真实 C++ 调用；services/imu_calibration.py：Windows 本地读取 rosbag2 SQLite3 并计算 Allan 统计。
- cpp/CMakeLists.txt：四 CLI；tests/test_platform.py：独立 HTTP/C++ 回归。

## 运行与约定

开发前端 5180，后端/生产静态页面 8100。Python 用工作区 .venv，CLI 位于 cpp/build。配置、录制、测试输出受 ignore 管理。

本分支 worktree 与原工作区分离，原项目未跟踪文件未覆盖。旧首页、收藏、Python GUI、网络扫描、回放及其他导出已移除。当前保留 frontend/android 原生工程和本地文件/点云预览能力；网页构建资源须经 Capacitor sync 更新，Android 交互适配进度见 docs/ANDROID_ADAPTATION_PLAN.md。首轮容器/触屏能力分流、悬浮输入与导航文件/手势已接入，真机验收尚未完成。

IMU 标定工具 key 为 `imu_calibration`，路由 `/tools/imu-calibration`，左上角标题按钮可切换进入。当前支持 `sensor_msgs/msg/Imu` 或 `sensor_msgs/Imu` 且 `serialization_format=cdr` 的 rosbag2 SQLite3 `.db3`，不依赖 Windows 本机 ROS2；输出 gyro/accel 三轴 Allan deviation、noise density、random walk、bias instability 和 YAML 预览。部分驱动可能把 `linear_acceleration` 按 g 发布，页面当前按消息原单位展示。

演示点禁止导出；真实加载清除演示历史；断线不得静默恢复演示。狗 Y-up 模型转换为 ROS Z-up，真实姿态保留完整四元数。候选点拖动保持高度。

真实硬件、服务版本、长时录制和超大地图性能尚未验证。详细边界见 docs/WEB_ARCHITECTURE.md。

## 导航任务侧栏（2026-09-18）

- `pages/NavigationWorkspace.vue` 顶部定位/导航/建图共用 Viewer；建图显示独立图层并隐藏原导航位姿和地图，避免 world/map 混用。`components/MappingWorkspace.vue` 按接入、图层、点云处理、导航地图、栅格编辑五类折叠与内部滚动；`RasterMapEditor.vue` 只管理离线 PGM/YAML 文件及画笔/历史，`lib/mapping/rasterMap.ts` 负责格式与三态阈值，`lib/scene/rasterLayer.ts` 将栅格以 512 格纹理块投到三维主视图并拾取格坐标，纯 UI 状态不重绘；切换分类/收起不丢当前副本。`PlatformSelect.vue` 是平台风格下拉；点云裁剪直接在 `Nav3DViewer.vue` 主视图逐点做屏幕投影多边形圈选，`ViewAxis.vue` 点击/拖动调整视角。`composables/useToolbarPlacement.ts` 监听面板真实边界，`lib/toolbarPlacement.ts` 计算视角工具栏避让位置，不依赖视口断点。重置视角按机器人 TF、离线地图、配置地图话题、原点顺序取焦点。`composables/useMapping.ts` 显式订阅可配置的 PointCloud2/Path/Odometry，默认独立建图 Super-LIO 的 `/superlio/mapping/cloud_world`、`/superlio/mapping/path`、`/superlio/mapping/odom`，固定 world；`messages.ts` 只依赖消息外层坐标系，Path 整条替换，Odometry 显示 IMU 位姿轴，不依赖 child_frame_id 或导航 TF。`lib/mapping` Worker 累计、同步射线三态栅格、可撤销 XYZ 滤波；`lib/scene/mappingLayer.ts` 管理渲染。支持 PCD 导入/清除/导出、PGM/YAML、轨迹 CSV 与任务 JSON；不启停 ROS 节点、不解析或录制 rosbag、不自动部署地图。使用/安全边界见 `docs/MAPPING_WORKSPACE.md`；回归 `node tests/mapping.test.mjs`、`node tests/raster-map.test.mjs`、`node tests/raster-layer.test.mjs`。
- 大点云路径：`backend/app/services/mapping_offline.py` 用独立 rosbridge 订阅顺序归档 PointCloud2 XYZ，或流式接收离线 PCD，管理临时编辑会话；`cpp/src/mapping_edit_cli` 复用 PCDReader 执行全量体素/空间裁剪、KD 树 SOR/半径离群点及相机邻域采样。邻域滤波需在内存中加载完整 XYZ 和索引，内存不足须先裁剪/体素处理。`frontend/src/lib/mapping/offlineClient.ts` 只接收有限二进制样本，`sample.ts` 给实时 Worker 做同样的显示预算抽样。会话 PCD 导出仍为完整阶段文件，PGM 射线栅格仍由浏览器 Worker 独立生成；非 rosbag、断连或上游丢帧不保证无损。临时目录默认 `mapping_sessions/`，可用 `ROS_PLATFORM_MAPPING_TEMP_DIR` 调整；C++ CLI 必须随 `build_dist.ps1` 和 `install_local.ps1` 构建/分发。详细限制见 `docs/MAPPING_WORKSPACE.md`。
- `components/NavigationTasks.vue` 管理任务、点位草稿、JSON 导入导出；本地存储键 `ros-platform.navigation-tasks.v1`。任务记录坐标系，不匹配当前场景时禁止编辑并隐藏连线。
- `lib/navigationTasks.ts` 定义 version 1 文件、TaskScene、路线循环参数和兼容局域网 HTTP 的编号生成；`lib/navigationRunner.ts` 管理执行快照、循环等待、单点下发、运行中已有点位更新及反馈/暂停/继续/取消。修改当前目标须等同编号取消确认后重新下发；修改后续点只更新快照。`NavigationTasks.vue` 的临时单点目标与已保存任务互斥。NavigationTransport 提供 sendGoal/control/subscribe；`lib/rosNavigationTransport.ts` 已接默认 SCAN 的 /nav2_goal_request、/nav2_goal_context、/nav2_goal_control 和 /nav_ndt_status；useTaskNavigation 共享连接，navigationOwnership 提供同来源浏览器控制租约。仅同编号 reached+request_completed 推进；规划失败但导航端仍持有同编号目标时保留任务控制，目标释放后才标记失败；页面丢失本地会话但看到带编号残留目标时可经确认接管暂停，不恢复任务队列。底部“取消任务”改为当前 ROS 连接的机器级无编号 cancel，连接可用即可确认发送，新的 canceled 回执才算成功，取消期间锁住本地队列；不受本地任务编号或浏览器控制租约限制。断流/定位失效停止队列推进并保留任务锁。无生产模拟模式。虚线仅表示点位顺序。
- 机器级取消收到当前连接的 `canceled` 终态后，传输层必须同步清除本地 `active` 目标锁；仅更新提示而不清锁会使新任务继续被 `ready` 拦截。
- Viewer 的 waypoint 模式复用初始化地面选点和变换控件，通过 taskPosePlaced 回调连续新增并自动保存，taskPoseChange 仅更新选中点；点击编号只切换控件目标。先选择取点方式，机器狗取点保留草稿确认；地图模式调整实时保存。机器狗当前位置要求真实连接及可解析位姿。
- `lib/scene/combinedPoseControls.ts` 统一平移与旋转指针仲裁：初始化与任务均同时显示平移和三轴旋转，拖动时锁定相机和阻尼。任务保存 XYZ 欧拉角 roll/pitch/yaw（rad），旧 version 1 文件缺失 roll/pitch 时补零。回归页面 `frontend/tests/combined-pose-controls.html`，浏览器脚本 `combined-pose-controls.test.cjs`。
- 回归：frontend 下运行 `node tests/navigation-tasks.test.mjs`、`node tests/navigation-runner.test.mjs`、`npm run typecheck`、`npm run build`。使用与接入约定见 `docs/NAVIGATION_TASKS.md`；刷新只恢复任务定义，不自动恢复执行。
- 任务点到点动作：`navigationTasks.ts` 的 TaskPoint 持久化完整命令及完成后等待秒数，兼容旧 version 1 文件；`NavigationTasks.vue` 点位编辑可套用已有自定义指令或直接输入。`navigationRunner.ts` 在同编号 reached 后先等 `useCustomCommands.ts` 独立 SSH 命令退出码 0，再等待点位时间并下发下一点；失败/断链不续发，取消会中断当前命令。该通道沿用平台设置的 SSH 连接及局域网 HTTPS/WSS 约束，不通过 ROS topic pub 解析命令。持续不退出的命令会阻止后续点位。

- 导航点位编辑：NavigationTasks 支持列表拖放重排；Nav3DViewer 以屏幕距离拾取顺序线段，通过 TaskRouteInsertion 相邻编号校验插入位置。插点立即持久化，视角拖动和坐标轴操作不插点，运行任务仍锁定。

- 2026-09-22 位姿编辑：poseVisualScale.ts 统一距离平方根缩放并封顶，编号拾取和显示优先于组合坐标轴；选点后仅列表内平滑居中。插点朝向取前后路径切线角平分线。模型/HUD/任务取狗位姿共用 resolveRobotTfPose：配置 body 无任何样本时允许 base_link 完整链降级并明确提示，自定义坐标系不降级。

- 平台交互：platform/interaction.ts 集中识别 Android 原生容器、主指针触摸能力与紧凑布局，main.ts 安装；MobileInputOverlay.vue 在根层管理独立草稿和确认提交。Android MainActivity 发送 ros-window-insets，RosFilePickerPlugin 新增 readTaskText/saveTaskText。NavigationTasks 复用数据校验，桌面 HTML 拖放、触屏编号 Pointer 手柄；Viewer 触屏只对单指轻点执行选点，拖动/双指保留相机。App 工具目录加载结束仍缺失工具时显示能力不足入口，不无限等待。
- 布局预设：平台设置提供自动、3200×1440 横屏、常规手机、桌面布局；interaction.ts 保存 ros-platform.layout-preset.v1，mobile.css 按实际 CSS 视口统一三个模式的面板安全区和滚动。预设不改变三维渲染或 ROS 会话；建图现为单个分类面板，低高度缩紧标题并保留内部滚动和独立底栏；窄屏话题抽屉打开时暂时隐藏监控面板以避免重叠。

## Windows 独立发行包

- `backend/desktop.py` 是 Nuitka standalone 编译入口，托盘与 Uvicorn 同进程。发行版仅监听 127.0.0.1，保留已绑定套接字并在首选端口占用时回退到系统端口；用户目录文件锁与随机实例标识避免误认其他服务。源码开发仍使用 backend/run.py。
- `backend/app/paths.py` 统一资源/用户数据路径；发行数据在 `%LOCALAPPDATA%/ROSPlatform/UserData`，静态资源与四个 CLI 在安装目录 runtime 下。`desktop_api.py` 仅发行版启用，持久化界面偏好和任务，排除控制租约；`frontend/src/main.ts` 先恢复偏好，再动态加载 bootstrap.ts 的 Vue 启动逻辑。
- `scripts/build_dist.ps1` 使用独立 Python 3.12 x64 构建环境、固定 requirements-package.txt、CMake Release 静态 MSVC、Nuitka（含 Tk/NumPy 依赖），按白名单汇集运行文件并审计源码与调试产物。`build_installer.ps1` / installer.iss 生成 ROSPlatformSetup.exe；便携 ZIP 同时保留。构建缓存与发行产物继续位于已忽略 build/、release/，不提交。
- 使用与验证见 docs/WINDOWS_DISTRIBUTION.md、tests/test_distribution.py、frontend/tests/desktop-distribution.test.cjs。C++/Python 编译不构成防逆向保证，浏览器端 JS 仍可访问。

## Jetson ROS 桥接入口

- `scripts/rosbridge-forward.service` 是 Jetson 的 systemd 部署配置：仅监听 `10.10.15.3:9090`，通过已有免密 SSH 转发到 Ubuntu `192.168.123.98:9090` 的 rosbridge。Jetson 本机 `rosbridge.service` 应保持停用，避免重启后端口冲突；现有 `geneox-superlio-tunnel.service` 的 `9020/9021` 转发不受影响。
