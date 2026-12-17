# 任务日志

## 2026-10-14 移植 PCT CPU 层析生成模式

- 目标：将已实现的 C++ CPU 层析核心移入当前项目，在 PCD 切片板块提供 CPU/CUDA 模式切换，不运行时依赖 `ros_loc_nav`。
- 文件：`cpp/src/pct_tomogram_cpu/{pct_tomogram_cpu.cpp,README.md}`、`cpp/CMakeLists.txt`、`backend/app/services/pct_cpu_backend.py`、`backend/app/services/pct_tomogram_{worker,jobs}.py`、`backend/app/catalog.py`、`backend/requirements-pct-cpu.txt`、`backend/requirements-pct-cuda.txt`、`frontend/src/pages/MappingPage.vue`、`frontend/src/styles.css`、`tests/test_pct_cpu_generation.py`、`tests/test_pct_tomogram_jobs.py`、`docs/PCT_GENERATION.md`、`docs/WEB_ARCHITECTURE.md`、项目地图和本日志。
- 变更：移植原版 CPU 核心的 C ABI；当前项目用 Open3D 逐片两遍读取 PCD、分批累计，避免引入 ROS/PCL 构建依赖。CPU 为页面默认模式，额外可调线程和栅格预算；两种模式统一五通道 pickle 及覆盖/取消流程。
- 验证与限制：MSVC Release 原生库编译成功，小型 ASCII PCD 的真实 CPU 生成及预览通过，PCT 共 9 个测试、前端类型检查通过。多 GB 地图性能和真实导航加载尚未验证；单个 PCD 分片仍需放入内存。独立发行包未打包 PCT 工作进程，暂不支持 CPU/CUDA 生成。

## 2026-10-14 PCT CUDA 开发环境依赖

- 目标：把 Open3D/CuPy 依赖声明补入当前项目，并验证本机 GPU 可用。
- 文件：`backend/requirements-pct-cuda.txt`、`docs/PCT_GENERATION.md`、项目地图和本日志；依赖安装在已忽略的 `.venv`，不纳入版本控制。
- 变更：新增 CUDA 13 专用可选依赖清单，避免普通后端安装强制拉取 GPU 运行时。本机 Python 3.13 虚拟环境已装 Open3D 0.20.0、CuPy 14.2.0 和 CUDA 13 组件。
- 验证与限制：Open3D/CuPy 导入、1 个 GPU 设备识别及 1024 元素求和通过，PCT 相关 8 个测试通过；完整 PCD→pickle 尚未验证。独立发行包仍未集成 CUDA 工作进程。NVIDIA/CuPy/Open3D 主目录占用约 1.69 GiB；pip 缓存位于用户目录，不能把其既有内容全计为本次安装。

## 2026-10-14 PCD 切片接入原版 PCT CUDA 生成

此条记录描述首次外部路径方案；当日后续“PCT 生成器内置到当前后端”已取代该运行方式。

- 目标：在 PCD 切片板块提供独立的 pickle 生成操作，沿用当前平台后端的服务职责划分，不修改外部 ROS/PCT 工程。
- 修改文件：`backend/app/catalog.py`、`backend/app/api/routes.py`、新增 `backend/app/services/pct_tomogram_jobs.py`、`frontend/src/pages/MappingPage.vue`、`frontend/src/api/client.ts`、`frontend/src/styles.css`、`tests/test_pct_tomogram_jobs.py`、`docs/PCT_GENERATION.md`、`docs/WEB_ARCHITECTURE.md`、项目地图和本日志。
- 变更：独立任务使用导航工程现有 `prepare_pct_map.py --backend cuda` 调用原版 CuPy Tomogram/kernels；支持单 PCD 或切片目录、参数配置、日志/状态恢复、取消、默认不覆盖。生成目标为所选输出目录 `pct/tomogram.pickle`，临时配置在结束时清理。局域网生成沿用远程命令令牌及 HTTPS 限制。
- 兼容性与限制：不改现有 PCD 切片 CLI 和既有任务；原版源码及导航脚本为运行时只读依赖，执行机必须具备 CUDA Python、Open3D/CuPy 且能访问输入/输出路径；当前默认 Python 缺少 CuPy/Open3D，未运行真实 GPU 生成。单测、前端类型检查和构建通过；真实大图性能、Windows 发行版 CUDA 环境及导航端文件部署尚未验证。不提交、不推送。

## 2026-10-14 PCT pickle 生成能力只读核对

- 目标：确认外部 `PCT_planner` 的生成逻辑能否集成到当前平台，不改外部 ROS 工程。
- 修改文件：仅本任务日志；平台业务代码、外部工程和地图文件均未修改。
- 已确认：原 `tomography.py` 从 PCD 经 CuPy/CUDA 生成五通道 `[5,layer,nx,ny]`，序列化 `data/resolution/center/slice_h0/slice_dh`；当前导航项目另有 `prepare_pct_map.py`，默认以 PCL+C++ CPU 分片处理并附加 `frame_id/source_fingerprint`，带内存预算、缓存复用和原子写入。当前平台已具备 pickle 读取和 PCD 完整阶段文件，但没有层析生成器或其原生依赖。
- 结论与限制：可在平台后端集成，优先复用当前导航项目的 CPU 算法语义，并用平台现有 PCDReader 适配输入，避免浏览器计算或直接依赖外部工作区路径；需评估 GPLv2 复制许可、Windows 发行构建、全量点云与裁剪编辑副本选择。尚未实施、编译或验证生成结果与导航端逐值一致。

## 2026-10-14 实际 PCT pickle 地面保留核验

- 目标：按用户提供的原始 tiles、实际 `C:/Users/Admin/Downloads/tomogram.pickle` 和同高度叠加图，区分栅格合并、层简化和前端抽样的影响，并说明生成参数作用。
- 已确认：真实 CPU 缓存形状为 `[5,3,596,538]`，实际参数为当前 0.10m/0.5m 默认值；三层五通道与源 tiles 按当前 CPU 源码规则复算的结果逐值及 NaN 掩码完全一致。原始切片 `[0,13,16]` 被保留，承载真实低处地表的第7切片被剔除；第一层只有2个地表记录格。
- 同高度核对：在分析窗口 Z=-0.95..-0.50m，原 PCD 去重后有23358个0.10m格，适当地表切片在简化前有20849格，完整实际缓存只剩5217格；按当前默认“全部层、每图10万点”读取，预览只剩3412个不同XY格。该窗口不宣称等于截图精确裁剪值，但其他相邻高度窗口也显示生成阶段约77%原格没有对应高度的地表记录。
- 参数结论：原示例 ground_h 是场景手动配置，当前生成入口尚未暴露对应参数。resolution、slice_dh 直接改变几何；代价/膨胀参数通过层简化间接影响地表保留。前端地表不按代价删点，只着色并抽样；运行时 body_height/cost_threshold/layer_tolerance 不会补回缓存中已丢失的地表层。
- 修改文件：仅本日志；在外部分析目录新增实际缓存核验脚本、JSON和三阶段对照图。源 tiles、用户 pickle、平台及 ROS 业务源码、参数未改。
- 验证与限制：真实缓存只读核验和平台默认读取复现通过，缓存 SHA256 不变；原 CuPy/CUDA 对照和实机导航尚未验证。此次实际缓存结果补充并取代先前“未读取现场 pickle”的限制，不能继续只以原始点云稀疏解释红蓝差异。未提交、推送或下发导航命令。

## 2026-10-14 PCT 地面预览稀疏排查

- 目标：区分前端 tomogram 地表显示抽样与规划地图实际缺地面，判断是否影响 PCT 通行。
- 已确认：PCT 预览每图最多 100000 点，按缓存层分配；地表图保留有限地面，阻塞格只着色、不因代价被删除。占据网格和渲染模式另有总计 100000 个 voxel 的显示预算；精确查格与机器人规划使用全量缓存。
- 外部源码依据：当前 Super-LIO 建图配置开启地图过滤，最终 PCD 保存采用 0.25 m 体素；PCT 默认使用 0.10 m 栅格，生成器未实现地表补洞，在线搜索禁止缺地表格。若现场地图由该保存配置生成，分辨率与点云密度不匹配可能产生空格，但目前仅为推断。
- 修改文件：仅本任务日志；平台与 ROS 业务代码、参数和地图未改。
- 限制：尚未读取前端正在加载的现场 pickle，实际行走区域地表覆盖和路径连通性尚未验证；不能仅凭抽样图外观判定地图不满足要求。未提交、推送或发送机器人指令。

## 2026-10-14 导航端接收地面目标并适配机高

- 目标：普通地图目标只发地面 XYZ，用户无需在前端配置机器狗高度。
- 外部 ROS 变更：PCT 的 nav_ndt 公共入口默认 height_reference=ground，调度器首次解析加部署配置机高；显式 body 不加，暂停恢复和重规划复用机体缓存。起点仍由 body 里程计自动获取；反馈保留原始 z，新增 height_reference 和 body_z。
- 前端待实施：新地图点 heightReference=ground，停用导航取点的初始化高度偏移；狗当前 body 位姿为 body；旧 version 1 缺标记按 body 迁移，传输层显式发送 pose.height_reference。不能在前端再加机高。平台业务代码未改，导航接口和缓存加载文档已同步。
- 兼容：现有 RViz 机体 Z 入口在外部 ROS 工程增加 body 标记；旧客户端需补 body 标记或选择导航 launch 的 body 默认，不可把旧机体 Z 作为新地面默认请求。
- 验证：前端示例、JSON、launch 语法检查和 23 项 Python 回归通过；新的 C++ 高度适配用例与 Ubuntu 实机尚未验证。未提交、推送或发送机器人指令。

## 2026-10-14 PCT 缓存离线显示方法

- 目标：按用户选择直接导入 PCT 的 tomogram.pickle，由平台后端解析，前端显示地图；不增加 ROS 地图显示话题。
- 交付：外部 ROS 工程的 `PCT_TOMOGRAM_FRONTEND_LOADING.md`、`export_pct_map_preview.py`，并同步导航接口文档和 README；平台业务代码未修改，仅更新本日志。
- 方法：可信 pickle 经 NumPy 只读分块计算，导出地表、可通行机体中心及顶面三图，保留真实 XYZ、有效代价与缓存层索引；每图默认最多 100000 点，JSON 元数据加小端 float32 二进制。解析不需要 ROS、CUDA、Open3D 或 PCT 原生搜索库。
- 验证与限制：23 项离线回归、CLI 导出和浏览器二进制解析检查通过；qidi_f15 现场缓存、前端图层和 Ubuntu 诊断日志尚未验证。原有平台修改及执行行为保留；未提交、推送或下发导航命令。

## 2026-10-13 PCT 导航接入文档对齐

- 目标：按当前平台真实逐点执行、共享连接和选点流程，调整外部 ROS 项目的 PCT 接入文档。
- 修改文件：`G:/ros_proj/ros_loc_nav/src/ros_func/docs/PCT_NAV_FRONTEND_API.md`、外部 README 和本日志；平台业务代码、已有使用文档及项目地图未改。
- 已确认：传输层仍使用旧 `/nav2_*`；任务文件为 version 1 平铺点位，线上 point_index 从 1 开始；waypoint 复用初始化默认 0.35 m 偏移，狗当前位置保留真实高度；旧单目标入口遗漏 Z；监控卡片有旧字段；下一点没有导航就绪等待阶段。
- 文档变更：沿用 NavigationRunner、循环、SSH 到点命令、点位等待、机器级取消和连接归属；明确新状态、机体 Z、共享适配器调用、取消后清锁及等待就绪的实施位置，移除第二套通用队列示例。
- 验证与限制：文档 JSON、示例函数及任务文件格式做离线校验；前端 PCT 适配尚未实施，Ubuntu 实机联调尚未验证。没有发布目标、控制或远程命令，没有提交或推送。

## 2026-10-08 栅格编辑响应与文件区布局

- 目标：解决加载地图后侧栏操作延迟，并统一 PGM/YAML 导入区域布局。
- 文件：`frontend/src/components/RasterMapEditor.vue`、`pages/NavigationWorkspace.vue`、`lib/scene/rasterLayer.ts`、`lib/mapping/rasterMap.ts`、`tests/raster-layer.test.mjs`、建图说明、项目地图、本日志。
- 原因与变更：原实现每次发布状态都把整张栅格重分类并重新上传一张大型 GPU 纹理，切换绘制状态/结束笔画也如此；现分离像素版本与 UI 状态，使用 512×512 纹理块，单笔只刷新命中块，撤销重做才刷新内容。主工作台改用浅引用传递地图，避免深层代理开销。文件区改为 PGM/YAML 两行统一的“类型 + 文件名框 + 选择按钮”，不改配对导入逻辑。内存像素编辑、导出时编码文件的行为保持不变。
- 验证：栅格格式测试、分块重绘测试、类型检查、生产构建通过；实际目标机器的大地图交互耗时、浏览器视觉布局与 Nav2 地图加载尚未验证。未改外部 ROS 项目，未发布地图或导航命令。

## 2026-10-08 离线二维栅格地图人工编辑

- 目标：在建图工作台添加独立的 PGM/YAML 编辑分类，保持点云与在线导航地图不受影响。
- 文件：`frontend/src/lib/mapping/rasterMap.ts`、`components/RasterMapEditor.vue`、`components/MappingWorkspace.vue`、`tests/raster-map.test.mjs`、`docs/MAPPING_WORKSPACE.md`、项目地图与本日志。
- 变更：解析配对 P2/P5 灰度地图与 Nav2 trinary 元数据；本地画布标记空闲/障碍/未知，画笔半径、缩放、20 笔撤销重做、清除副本与成对导出。第五分类始终挂载，避免切分类或收起面板丢失编辑。只支持三态地图，拒绝 scale/raw；限制单边 8192、总 1600 万格。不修改原文件、不自动部署或发布 `/map`。
- 验证：栅格格式单测、前端类型检查和生产构建通过。目标浏览器实际文件选择、画布性能、大地图内存、Nav2 对导出文件加载和 Android 下载尚未验证。

## 2026-09-28 地图不显示与导航不移动诊断

- 目标：只读核对当前目标机地图接收、导航状态与目标协议，不修改业务实现或外部 ROS 项目。
- 已确认：目标机 rosbridge 可连接；普通订阅 `/map` 七秒无消息，但 `/map_server` 为 active，`/map_server/map` 服务返回 map 坐标系、954×697、0.05m 分辨率的完整栅格。保存布局中 `/map` 类型正确，透明度为 0.05。定位状态为 1，导航 context 持续收到，`/nav2_goal_request` 有 `/nav2_prerotate_gate` 订阅者；前端请求格式符合其源码解析规则。
- 推断：静态地图晚加入订阅无法回补，可能涉及 rosbridge 已有订阅的 durability/QoS；应支持 GetMap 只读快照回补，尚未实现或验证 QoS。
- 用户日志和只读源码确认：经典步态 API 请求返回 -1 后移动桥接会锁定移动直到人工重启，因此导航接受与底盘移动必须分别判断；未自动重启服务、发布导航或速度命令。
- 验证：ROS 导航协议和连接生命周期隔离测试通过。未复现用户浏览器点击下发，目标是否发送/接受尚未确认；共享连接晚加入缺少状态通知是静态检查发现的疑点，不能据此认定本次根因。仅更新本日志。

## 2026-09-28 独立 Super-LIO mapping 输出接入

- 目标：按用户当前源码输出说明改为 mapping 命名空间、world 单帧累计和独立 IMU 位姿。
- 文件：`frontend/src/lib/mapping/{model,messages}.ts`、`composables/useMapping.ts`、`lib/scene/mappingLayer.ts`、`components/{MappingWorkspace,Nav3DViewer}.vue`、`tests/{mapping-source.test.mjs,mapping-mock.cjs}`、`backend/app/services/mapping_offline.py`、`tests/test_mapping_offline.py`、建图文档、项目地图、本日志。
- 变更：默认/项目预设 `/superlio/mapping/{cloud_world,odom,path}`，完整旧预设自动迁移且保留自定义与处理参数。Path 外层 header 整条替换；odom 忽略 child_frame_id，直接绘制 world IMU 位姿并复用点云 GPU 缓冲；独立点云/里程计断流提示。建图视图隔离导航 TF/地图中心，相机按建图位姿/图中心/原点回退。后端归档时间倒退拒绝拼接新会话，界面提示无历史回补、不能误用 global_map/initialpose。
- 验证：输出契约/迁移/位姿图层 GPU 缓冲复用、原建图 Worker、后端时间倒退保护及 HTTP 回归、类型检查和生产构建通过。实际机器人话题/QoS、外参及保存行为尚未验证。没有修改外部 ROS 项目，也未启动节点或发布消息；未提交或推送，保留既有大分包警告。

## 2026-09-28 刷新与跨工具返回的 ROS 接入恢复

- 目标：检查连接/订阅退出行为，修复返回定位工作台停在演示预览和自动重连停止的问题。
- 文件：`frontend/src/lib/ros/{liveAdapter,connectionIntent}.ts`、`composables/{useNavigationController,usePlatformTelemetry}.ts`、`components/{Nav3DViewer,NavTopicPanelList}.vue`、`pages/NavigationWorkspace.vue`、`api/client.ts`、`tests/ros-lifecycle.test.mjs`；导航使用文档、项目地图、本日志。
- 已确认：App 跨工具会卸载页面，原连接意图每次初始化 false；原 pagehide 没有主动协议清理，连接策略有四次重试上限；握手中释放会遗留等待，配置加载完成后可能在已卸载页创建延迟连接。
- 变更：sessionStorage 记录当前标签页接入意图，加载配置后重新接入；离开同步缓存话题配置，返回一次性优先恢复；pagehide 取消订阅/关闭，BFCache 返回重连；适配器独占重订阅，关闭 Topic 自带重订阅；连续退避、握手取消、卸载/旧代次回调保护；延迟订阅握手前登记。没有恢复导航任务执行，没有连接真实机器狗。
- 验证：隔离连接生命周期（含连续六次失败后恢复）、ROS 导航协议、任务调度、类型检查、生产构建通过；遥测提前登记订阅，配置读取五秒超时后从本机回退。目标机 rosbridge 资源/网络及真实刷新切换尚未验证，不能断言所有现场失败只由前端造成。保留既有大分包提示，未提交或推送。

## 2026-09-24 完整点云 SOR 与半径离群点

- 目标：离线导入或实时归档封存后，对完整 XYZ 而非显示样本执行两种邻域滤波。
- 文件：`cpp/src/mapping_edit_cli/{main.cpp,neighborhood.hpp,neighborhood.cpp}`、`cpp/CMakeLists.txt`、`backend/app/services/mapping_offline.py`、`frontend/src/{composables/useMapping.ts,components/MappingWorkspace.vue}`、`tests/test_mapping_offline.py`、`docs/MAPPING_WORKSPACE.md`、项目地图及本日志。
- 行为：C++ 建精确 KD 树，排除点自身，SOR 用 k 近邻平均距离的全局均值/标准差阈值；半径滤波要求指定半径内至少 k 个邻点。后端仍按预览→应用/取消、撤销/重做操作完整阶段文件；前端解除置灰。内存不足明确报错，不降级为显示样本滤波。
- 验证：C++ Release、随机点云对照暴力邻域计算、小样本预览/应用/撤销、105 万点 SOR、HTTP 预览接口、前端类型检查与生产构建通过。大于 1 GB 的真实点云、设备内存压力和实际用户文件尚未验证；建图预览请求暂不能中途取消，处理上限为 15 分钟。未提交或推送。

## 2026-09-24 离线 PCD 导入响应式配置克隆修复

- 目标：修复后端导入成功后因 `structuredClone` 直接接收 Vue 代理而报错，以及错误落入浏览器回退分支的问题。
- 文件：`frontend/src/lib/mapping/model.ts`、`frontend/src/composables/useMapping.ts`、`frontend/tests/mapping.test.mjs`、本日志。
- 变更：统一生成纯数据配置快照，收窄后端导入失败的捕获范围；后续导入异常清理未完成的临时会话。实时开始、后端导入和浏览器导入共用快照方式。
- 验证：响应式代理克隆回归、建图单测、前端类型检查与生产构建通过。实际用户 PCD 文件及目标设备导入尚未验证；构建保留原有大分包提示。

## 2026-09-24 大点云编辑与实时归档分层

- 目标：突破浏览器离线导入 100 万点限制，并让实时建图的显示抽样不再充当完整可编辑数据。
- 文件：cpp/CMakeLists.txt、cpp/src/mapping_edit_cli/main.cpp、cpp/src/mapping/pcd_reader.cpp；backend/app/{api/routes.py,main.py,services/mapping_offline.py}；frontend/src/{components/{MappingWorkspace,Nav3DViewer,PlatformSelect}.vue,composables/useMapping.ts,lib/mapping/{offlineClient,sample,mapping.worker,model}.ts,lib/scene/mappingLayer.ts,pages/NavigationWorkspace.vue}；scripts/{build_dist,install_local}.ps1、.gitignore、.codexignore、docs/MAPPING_WORKSPACE.md、tests/{test_mapping_offline,test_platform}.py、frontend/tests/{mapping,mapping-sample}.test.mjs；项目地图和本日志。
- 行为：后端临时会话保留离线 PCD / 独立 ROS 点云归档；C++ 对完整 XYZ 执行体素、三维框、屏幕多边形过滤，并按相机邻域与点数预算输出有限预览。实时 Worker 仍生成射线栅格，渲染样本独立于其累计点；结束后编辑/PCD 导出使用归档完整阶段文件。显示预算 1,000～300,000 点，后端最多三步磁盘撤销；大文件 SOR/半径明确禁用。临时目录默认 `mapping_sessions/`（可由 `ROS_PLATFORM_MAPPING_TEMP_DIR` 配置），加入仓库扫描/版本忽略。
- 验证：C++ Release 构建、vue-tsc、Vite 构建、建图抽样/Worker、超过 100 万点服务测试、HTTP 编辑接口与合成 rosbridge 实时归档通过；新增完整地图话题异常帧不覆盖前一有效帧的回归。重置/卸载时使尚在建立中的归档会话失效并清理，避免迟到连接覆盖新任务。真实 1 GB 文件耗时、设备端 rosbridge 丢帧和 Android/发行包尚未验证。未提交或推送。

## 2026-09-24 主视图点云裁剪改为逐点圈选

- 目标：将拖动矩形裁剪改为点击顶点绘制当前视角的多边形区域。
- 文件：frontend/src/components/{Nav3DViewer,MappingWorkspace}.vue、pages/NavigationWorkspace.vue、composables/useNavigationController.ts、lib/mapping/{model,cloud}.ts、styles.css、tests/mapping.test.mjs；docs/MAPPING_WORKSPACE.md、项目地图及本日志。
- 行为：主视图单击添加顶点；至少三点后点击起点或底部“完成选区”，可撤销上一点或取消；Worker 按屏幕多边形内外裁剪，保留镜头后方排除规则和预览→确认流程。
- 验证：类型检查、生产构建、建图单测通过；尚未在真实 ROS 设备或 Android 安装包上验证交互。未提交或推送。

## 2026-09-24 视角控件改为实际面板避让

- 目标：纠正上轮仅按视口断点定位的不足，解决用户截图中监控面板仍遮挡三维坐标轴与重置视角。
- 文件：frontend/src/pages/NavigationWorkspace.vue、composables/useToolbarPlacement.ts、lib/toolbarPlacement.ts、platform/mobile.css、tests/toolbar-placement.test.mjs；项目地图和本日志。
- 行为：监听工作区与浮动面板实际尺寸/增减，按边界寻找行或列布局的无碰撞落点。无完整空位时只显示重置按钮；面板收起后坐标轴自动恢复。移除上一版固定 top/right/bottom 媒体查询和独立 fixed 坐标轴规则。
- 验证：474×759 浏览器视口实测左侧监控面板、右侧话题栏、右下位姿卡片的边界；关闭右栏后坐标轴自动出现且无交叠。纯布局回归覆盖截图中的 474×759 长面板，以及 560×1258 和双栏极窄情况。类型检查、生产构建通过。
- 限制：用户若运行既有安装包，需重新构建/安装以取得新前端资源；尚未在该安装包和 Android 实机上验证。未提交或推送。

## 2026-09-24 窄屏视角控件遮挡与旋转范围修正

- 目标：修复三维视角轴、重置视角在窄屏压住监控面板，以及视角拖动和轴向点击受角度限制的问题。
- 文件：frontend/src/components/{Nav3DViewer,ViewAxis}.vue、pages/NavigationWorkspace.vue、platform/mobile.css；本日志。
- 变更：700px 以下视角控件避开当前打开的左右面板和右下位姿卡片；350px 以下双侧面板同时展开时暂时隐藏坐标轴，关闭右栏后恢复。取消演示场景原有的窄俯仰限制，轴控件拖动改为同时旋转相机位置和上方向，允许越过极点；轴按钮拖动不误触点击对齐。
- 验证：560×1258 和 319×778 浏览器视口检查面板/控件边界，点击 Z 轴可到俯视角，拖动可越过原有俯仰范围；类型检查和生产构建通过。
- 限制：未在 Android 真机和 ROS 实机验证触控手势；极窄屏双侧面板同时打开时为保证内容可见，视角轴需收起右侧话题栏后使用。未提交或推送。

## 2026-09-24 建图交互与导航任务增强

- 目标：补齐离线地图清除、统一下拉样式、主视图点云裁剪和视角坐标轴；导航增加临时单点、循环任务及运行中点位修改。只改本仓库，未触碰外部 Super-LIO 项目。
- 文件：frontend/src/components/{MappingWorkspace,PlatformSelect,ViewAxis,Nav3DViewer,NavigationTasks}.vue、composables/{useMapping,useNavigationController}.ts、lib/mapping/{model,cloud}.ts、lib/{navigationTasks,navigationRunner}.ts、pages/NavigationWorkspace.vue、platform/mobile.css、styles.css；相关单测与 PCD 测试样本；docs/{MAPPING_WORKSPACE,NAVIGATION_TASKS}.md、项目地图和本日志。
- 行为：离线 PCD 读取可取消、已导入可清除；点云按当前镜头屏幕矩形投影预览并确认/取消；重置视角焦点按机器人 TF→离线图→配置话题地图→原点回退。单点目标不与选中任务共存；循环次数/间隔写入 version 1 任务，旧文件默认单次；运行中修改当前目标等取消确认后重发，后续点只更新快照。
- 验证：vue-tsc、Vite 生产构建、建图/任务格式/调度/ROS 适配单测通过。内嵌浏览器检查建图/导航布局、定制菜单、测试 PCD 导入与清除、主视图框选预览及取消、循环参数和单点互斥。构建仍有既有大分包警告。
- 限制：未连接真实机器人验证导航取消确认、TF 地图中心与 ROS 现场数据；Android 实机和长时点云性能尚未验证。未提交、推送或安装发行包。

## 2026-09-23 Super-LIO 实时建图、射线栅格与点云编辑

- 目标：只读分析 G:/ros_proj/ros_loc_nav 的 Super-LIO，在本项目实现通用可配置建图显示、点云处理与导航地图导出；未修改、编译或启动外部项目。
- 文件：frontend/src/components/{MappingWorkspace,MappingSelection,Nav3DViewer}.vue、pages/NavigationWorkspace.vue、composables/useMapping.ts、lib/mapping/{model,cloud,grid,export,mapping.worker}.ts、lib/scene/mappingLayer.ts、platform/mobile.css；frontend/tests/mapping{.test.mjs,-mock.cjs,-preview.html}；docs/MAPPING_WORKSPACE.md、项目地图与本日志。
- 实现：替换原演示流程为显式话题订阅；默认 raw_cloud_world 逐帧累计、raw_path、raw_odom 和 world。配置只保存在平台，不写回 ROS。同步位姿和 LiDAR 偏移驱动三态射线栅格；无同步不清空，完整地图替换不冒充逐帧观测。后台执行多算法滤波、三维范围与正交圈选，预览/应用/八步撤销。导出 XYZ PCD、PGM/YAML、路径 CSV 与元数据 JSON。四分类单面板、全图取景、收起、低高度滚动，保留定位导航已有结构。
- 已确认：源码 global_map 是重定位加载图发布入口；当前 save_map=false；本页面不启停 ROS、不录制/解析 rosbag、不自动部署地图。
- 验证：vue-tsc、生产构建、建图算法及编码回归、导航任务/执行协议回归通过。浏览器使用仅本机 9199 合成数据验证累积/轨迹、体素/SOR预览及撤销、射线三态统计；检查1152×666、390×844手机预设、800×360低高度及收起按钮，控制栏不重叠且正文可滚动。构建有既有大分包警告。
- 限制：真机 ROS、Nav2 加载、百万点/长时性能、Android文件保存尚未验证；内嵌浏览器下载完成事件未返回，编码有单测，下载落盘需目标浏览器验收。前端仅XYZ、限点/丢帧，不替代完整录包；滤波不改写射线证据，PGM不保证地形可通行。没有提交、推送或打包发行。

## 2026-09-21：取消初始化定位点云历史帧回退

- 目标：避免 ROS 节点停止发布后，初始化定位仍使用主视图最后收到的旧点云帧。
- 修改文件：`frontend/src/composables/useNavigationController.ts`、`frontend/src/components/Nav3DViewer.vue`、`.agents/TASK_LOG.md`。
- 主要变更：删除 `attachInitialPoseLatestPointCloud` 及其调用；点击“刷新点云帧”后仅订阅并接受操作开始后的下一帧。15 秒内未收到新帧会明确提示确认 ROS 节点仍在发布。
- 验证：`frontend` 下 `npm run typecheck`、`npm run build` 通过；构建保留既有大于 500 kB 的分包警告。

## 2026-09-21：离线地图点云显示外观配置

- 目标：让离线地图加载区可明确设置占据网格/点云显示方式，以及点云大小、点云颜色和占据网格颜色。
- 修改文件：`frontend/src/App.vue`、`backend/app/catalog.py`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/lib/ros/offlineVoxelRender.ts`、`frontend/src/styles.css`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：新增四个持久化 ROS 接入选项 `offline_map_display_mode`、`offline_map_point_size`、`offline_map_point_color`、`offline_map_voxel_color`；加载区增加“显示外观”配置组。已加载地图变更大小或颜色时直接更新 Three.js 几何/材质，无需重新读取 PCD；占据网格配色改为从用户所选主色生成稳定明暗变化。
- 验证：`frontend` 下 `npm run typecheck`、`npm run build` 通过；构建保留既有大于 500 kB 的分包警告。
- 限制：未使用现场 PCD 进行视觉验收；显示方式和外观设置随“保存配置”写入 ROS 数据源配置，离线 PCD 文件本身仍需用户手动加载。

## 2026-09-21：机器人 TF 坐标系改为 ROS 接入配置

- 目标：解决现场 `/display/tf` 发布 `base_link` 而前端固定查询 `body`，导致机器狗位姿不可用的问题。
- 修改文件：`frontend/src/App.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/components/Nav3DViewer.vue`、`backend/app/catalog.py`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：ROS 接入设置新增“机器人 TF 坐标系”，默认 `body`；配置会同时保存到本地缓存和后端 ROS 数据源配置。三维 HUD、场景机器狗和导航任务“机器狗取点”统一读取该字段；空值及旧配置均兼容回退到 `body`，并清除输入的前导 `/`。
- 补充：该输入框改为前端 ROS 接入面板固定渲染，不再依赖后端工具目录热重载；后端尚未重启时也会显示，重启后不会重复出现。
- 补充：`/display/tf` 的历史节点筛选不会再隐藏当前“机器人 TF 坐标系”；三维主视图始终渲染该选中帧。现场只读订阅已确认其中持续包含 `base_link`。
- 补充：已发现历史主视图布局可能完全没有 TF 显示项；加载与刷新话题时会自动补入 `/display/tf`，避免三维场景没有 TF 渲染入口。
- 根因修复：现场 `/display/tf` 的 ROS 时间与浏览器系统时间相差约 76 天，旧代码用两者比较并在 30 秒后删除刚收到的 TF。现在新增 `receivedAtMs`，缓存淘汰按浏览器实际接收时间计算；ROS 时间戳仍只用于同一 ROS 时间线内的变换匹配。
- 验证：`frontend` 下 `npm run typecheck` 与 `npm run build` 已通过；现场 rosbridge 已只读确认 `/display/tf` 包含 `base_link`。构建保留既有大包提示。

## 2026-09-09：ROS_PLATFROM 四模块重构

- 用户确认后创建 ROS_PLATFROM 分支及 G:/ros_proj/ros_platform 工作树，原工作区及未跟踪文件保持。
- 新增 frontend/src/pages、composables、lib/scene、platform，以 Vue/Three.js 移植参考页面、模型、动作和轨迹；新增玻璃抽屉、平台导航和监控交互。
- 对接原导航、候选点、地图和切片；补齐候选点拖动/多选/锁定/回收站/姿态编辑/历史及话题暂停/排序/详情/录制。
- 修改 catalog、routes、cpp_runner、main、CMake 和启动脚本：仅保留四模块，默认输出随工作区，独立使用 5180/8100，支持静态页面刷新。
- 移除旧首页/收藏配置、Python GUI、无关网络/回放/导出代码和 Android 产物；必要 ROS/文件服务与算法保留。旧历史可在原分支查阅。
- 更新 README、架构和项目地图；新增四项集成回归与本地 rosbridge 替身。
- 已验证：类型检查、生产构建、四 CLI 编译、HTTP/C++ 回归；浏览器页面对照、地图生成、候选点导入/拖动/撤销/锁定/导出和本地 ROS 接管。
- 限制：真实机器人、现场服务/网络、长时录制、超大地图和安装包发布尚未验证。未提交或推送。
- 收尾修正：真实轨迹使用固定容量 GPU 缓冲区；补齐状态栏真实遥测和消息超时状态；更新依赖补丁后 npm audit 为 0 项漏洞。
- 生产版 ROS 替身复测确认完整运动轨迹，浏览器无 error/warn；联调服务已停止，默认地址恢复为 ws://127.0.0.1:9090。

## 2026-09-09：ROS 测试页交互与样式修正

- 任务目标：修复 ROS 测试平台 HUD 溢出、列表滚动条样式、话题拖拽新增、主视图显示项样式和地图默认显示问题。
- 修改文件：frontend/src/pages/NavigationWorkspace.vue、frontend/src/components/NavTopicPanelList.vue、frontend/src/composables/useNavigationController.ts、frontend/src/components/Nav3DViewer.vue、frontend/src/styles.css、frontend/src/monitor.css。
- 主要变更：话题拖拽同时写入 text/ros-topic 与 text/plain，真实监控卡片 drop 优先识别外部话题新增，避免满列表时被卡片排序事件截断；HUD 改为内容自适应并限制长文本；全局滚动条隐藏箭头和轨道背景，仅保留滑块；真实监控卡、右侧话题卡和主视图显示项统一为 platform 玻璃卡片风格；默认主视图补入 /map 栅格地图，离线地图加载后强制同步体素渲染模式。
- 已验证：frontend 下 npm run build 通过；本机 127.0.0.1:5180 页面可打开，程序化检查 status-hud 无横向溢出，三维 canvas 为 1280x720 且非零尺寸。
- 限制：未连接真实 ROS 环境复测 /map OccupancyGrid 实时消息渲染，拖拽新增在真实连接后的完整鼠标路径仍需现场确认。

## 2026-09-09：离线点云渲染模式迁移

- 任务目标：把 ros_tool main 中残留但未接入的非透明 voxel 渲染模式恢复，并迁移到 ros_platform。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、frontend/src/composables/useNavigationController.ts、frontend/src/pages/NavigationWorkspace.vue、.agents/TASK_LOG.md。
- 主要变更：新增暮光光照/阴影渲染工具，离线地图显示模式扩展为“占据网格 / 点云 / 渲染”；加载离线地图后默认切到“渲染”；切换模式或清空地图时恢复原 Three.js 材质、背景、tone mapping 和阴影配置。
- 已验证：frontend 下 `npm run typecheck` 通过；`npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未用真实离线 PCD 与用户截图做现场目视对照。

## 2026-09-09：离线点云渲染光照校正

- 任务目标：修正 ros_tool main 与 ros_platform 当前分支中离线地图渲染模式过暗、材质不接近参考图的问题。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、.agents/TASK_LOG.md。
- 主要变更：提高 voxel 实例色明度/饱和度，改为偏米黄与灰绿的实体表面；增加暖色环境光和冷色补光；保留投影但关闭 voxel 自接收阴影，减少密集体素黑块。
- 已验证：ros_tool frontend `npm run build` 通过；ros_platform frontend `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未用真实离线 PCD 在浏览器中目视微调最终光照观感。

## 2026-09-09：离线点云渲染亮度二次校正

- 任务目标：继续修正离线地图渲染模式整体仍然发黑的问题。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、.agents/TASK_LOG.md。
- 主要变更：进一步抬高 voxel 实例色亮度；为标准材质加入暖色 emissive 基底；提高 tone mapping 曝光、环境光、半球光、主光和补光强度，使体素不再完全依赖场景光照才可读。
- 已验证：ros_tool frontend `npm run build` 通过；ros_platform frontend `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未通过浏览器截图进行最终观感验收。

## 2026-09-09：离线点云渲染自发光回退与光照排查

- 任务目标：去掉自发光方案，确认离线地图渲染过暗是否来自后处理、tone mapping 或光照链路。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、.agents/TASK_LOG.md。
- 主要变更：搜索确认前端未使用 EffectComposer、Bloom、ShaderPass 等后处理；撤销材质 emissive；将渲染模式从 MeshStandardMaterial 改为 MeshLambertMaterial；将 ACESFilmicToneMapping 改为 LinearToneMapping；阴影改为 PCFSoftShadowMap 且保持 autoUpdate。
- 已验证：ros_tool frontend `npm run build` 通过；ros_platform frontend `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未通过浏览器截图进行最终光照验收。

## 2026-09-09：离线点云渲染纯黑修复

- 任务目标：修复撤销自发光后离线地图渲染模式变成纯黑的问题。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：渲染模式材质不再启用 vertexColors；停止写入 instanceColor，让 InstancedMesh 只承载 voxel 位置；使用固定米黄色 MeshLambertMaterial 配合真实灯光，排除实例色属性异常导致颜色被乘黑的问题。
- 已验证：ros_tool frontend `npm run build` 通过；ros_platform frontend `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未通过浏览器截图确认最终观感。

## 2026-09-09：离线点云渲染实验回退

- 任务目标：按用户要求回退后续光照/材质实验，恢复到“main 分支和当前分支光照模式不太对”之前的渲染状态。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：恢复 MeshStandardMaterial、vertexColors、voxelSurfaceColor、ACESFilmicToneMapping、原始三灯布光、PCF 阴影和静态阴影贴图策略；重新接回 voxel 实例色写入；保留“渲染”显示模式入口、默认加载渲染和模式切换能力。
- 已验证：ros_tool frontend `npm run build` 通过；ros_platform frontend `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未继续调整光照问题，当前仅回退到用户指定的修改前状态。

## 2026-09-09：离线体素颜色通道与平台灯光组修复

- 任务目标：定位离线渲染体素近黑、与旧版暮光效果不一致的原因。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/tests/offline-voxel-render.html、.agents/TASK_LOG.md。
- 已确认根因：BoxGeometry 没有顶点 color 属性，却启用了 vertexColors；Three.js 将缺失的顶点色与已有 instanceColor 相乘，导致底色近黑。现在根据几何属性启用顶点色，保留 voxelSurfaceColor 实例配色、Standard 材质、ACES、原有曝光与三灯参数。
- 主要变更：递归记录并关闭场景内已有灯光，覆盖 platformArena 的嵌套灯光组；退出离线渲染时恢复原可见状态，避免两套照明叠加。
- 已验证：浏览器真实 WebGL 对照测试通过，相同照明下样本中心 RGB 从 [2,1,0] 恢复到 [151,134,94]；嵌套灯光隔离、原隐藏灯光状态、材质及渲染器状态恢复通过；npm run typecheck、npm run build 通过（仍有大 chunk 提示）。测试入口为 Vite 开发服务 /tests/offline-voxel-render.html，不进入生产入口。
- 限制：使用单体素回归样本验证根因，用户截图中的完整地图最终观感尚未验证；未更改后台功能，未启动或停止服务。

## 2026-09-09：主视图地图显示项自动补齐

- 任务目标：修复连接 rosbridge 后 `/map` 没有出现在主视图显示项、主界面看不到地图的问题。
- 修改文件：frontend/src/composables/useNavigationController.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：加载保存布局后不再完全信任旧 `nav_layout_json`，若主视图缺少 `map` 类型显示项，会自动补入 `/map`；刷新 ROS 话题成功或失败后也会执行同样补齐，避免历史保存布局导致地图长期缺失；OccupancyGrid 渲染支持普通数组和 TypedArray 数据。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：尚未连接现场 rosbridge 目视确认 `/map` 消息是否按预期渲染；若现场 `/map` 本身未发布或 frame 无法转换，仍需看三维主视图状态/日志。

## 2026-09-09：真实话题监控卡片样式对齐

- 任务目标：修复连接 ROS 前后的左侧话题监控标题和小卡片操作按钮样式不一致的问题。
- 修改文件：frontend/src/components/NavTopicPanelList.vue、frontend/src/monitor.css、.agents/TASK_LOG.md。
- 主要变更：确认连接前使用 DemoDock、连接后使用 NavTopicPanelList；为真实监控 compact 模式补齐“话题监控”标题栏和整体收起按钮；真实小卡片头部改为与演示卡一致的拖拽手柄、topic 标题、状态点、hover 图标按钮组；保留真实订阅、暂停、折叠、录制保存、删除和详情抽屉逻辑。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有大 chunk 常规警告。
- 限制：右侧 ROS 话题列表仍是 NavigationWorkspace 内的独立模板，仅保留连接后的多选、刷新、批量监控和批量 3D 交互，未在本次改成独立复用组件。

## 2026-09-09：离线 voxel 生长动画与地图淡入淡出

- 任务目标：复刻 G:\test\ros-test-platform 中 VoxelMap.tsx 的点云加载扩散生长效果，并接入 ros_platform 的离线点云加载、体素/渲染切换和 ROS map 替换。
- 修改文件：frontend/src/lib/ros/voxelGrowth.ts、frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/PROJECT_OVERVIEW.md、.agents/TASK_LOG.md。
- 主要变更：新增 GPU shader 生长材质，按水平距离、层号和随机扰动生成实例延迟，voxel 底面固定并沿 ROS Z-up 方向向上生长；离线占据网格和渲染模式共用该动画，切换模式时重新播放且不改 camera/controls；重复加载离线点云时旧地图 0.45s 淡出，新地图同步生长；ROS OccupancyGrid 更新时旧 map 淡出、新 map 淡入。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未连接真实 rosbridge 或加载现场 PCD 做浏览器目视验收；ROS `/map` 是 2D OccupancyGrid，没有离线 voxel 高度数据，本次只做新旧地图淡入淡出，不伪造三维生长体素。

## 2026-09-09：离线 voxel 过渡细节修正

- 任务目标：修正离线 voxel 生长过渡中背景/光照硬切、渲染终态材质变化、裁剪重复触发动画的问题。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：渲染模式进入时按生长进度渐变背景、曝光、平台灯光和暮光灯光；shader 只作为过渡材质，动画结束后切回上一版 MeshStandardMaterial 暮光渲染效果；恢复 voxel 实例缩放和实例色写入；裁剪只更新可见实例并直接进入完成态，不再重播生长动画，只有加载新离线点云和切换 voxel/render 模式会触发过渡。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未在浏览器中用用户现场 PCD 截图确认渐变观感是否完全贴近 G:\test\ros-test-platform 的 1-4 帧效果。

## 2026-09-09：离线 voxel 过渡锚点与正反渐变

- 任务目标：按用户反馈消除渲染模式终态材质闪变、默认场景切点云跳变，以及 render 与非 render 模式之间反向缺少环境渐变的问题。
- 修改文件：frontend/src/lib/scene/platformArena.ts、frontend/src/lib/ros/voxelGrowth.ts、frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/PROJECT_OVERVIEW.md、.agents/TASK_LOG.md。
- 主要变更：渲染模式改为 MeshStandardMaterial 单材质体系，通过 onBeforeCompile 注入底部锚定生长逻辑，动画结束不再切换材质；默认场地和离线点云仍在同一 scene 中，加载过渡期间锁定 demo controls 约束并保留机器狗视觉锚点，演示场地逐步淡出；voxel 延迟中心改为当前机器狗/controls target；render 环境渐变抽为独立 0-1 状态，进入和退出都用同一套 clamp/lerp，退出 render 不再瞬间恢复背景和灯光。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未通过浏览器录屏逐帧对照 G:\test\ros-test-platform 的 1-4 帧效果；默认机器狗作为离线地图视觉锚点是过渡表现层逻辑，不代表真实 ROS 位姿。

## 2026-09-09：机器狗相机跟随与三模式互切过渡

- 任务目标：修正真实位姿到来时机器狗瞬移、相机相对位置跳变，以及点云/体素/渲染三种模式互切时展示场景被错误拉回的问题。
- 修改文件：frontend/src/lib/scene/platformArena.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：机器狗从默认展示位姿到真实 pose 时使用 position lerp 与 quaternion slerp，避免收到位姿后直接刷新；离线地图加载过渡期间 camera position 与 controls target 同步平移，保持相机和机器狗相对静止；展示场地淡出只在从默认展示态首次加载地图时启用，点云/体素/渲染互切不会再显示展示场地；三模式互切增加当前对象淡出、目标对象淡入，只在两种目标显示之间过渡。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未用真实 rosbridge 位姿流与离线 PCD 在浏览器中目视确认相机跟随速度是否需要继续调参。

## 2026-09-10：占据网格模式恢复

- 任务目标：修复从渲染模式切到占据网格时先出现渲染过渡、随后占据网格消失的问题。
- 修改文件：frontend/src/lib/ros/offlineVoxelRender.ts、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：offlineVoxelRender 新增 restoreMeshMaterial，退出渲染模式时立即恢复 voxel shader 材质，只保留背景/光照做反向渐变；恢复占据网格材质后主动重置 uFade 和 uTime，避免之前点云/体素互切淡出把 shader 透明度留在 0。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未在浏览器中用真实离线地图目视确认占据网格切换观感。

## 2026-09-10：主视图显示项卡片化

- 任务目标：修复主视图显示项抽屉中条目和配置散落、摘要并列显示过多导致难以识别的问题。
- 修改文件：frontend/src/pages/NavigationWorkspace.vue、frontend/src/styles.css、.agents/TASK_LOG.md。
- 主要变更：移除“当前主视图显示 N 项”的长文本摘要 chips；每个显示项改为紧凑卡片，主行整合类型、名称、topic 和消息类型，移除按钮改为 hover 显示；颜色、点大小、Hz、透明度、TF 等配置默认收起，鼠标悬停或键盘聚焦时展开。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未在浏览器中目视微调抽屉宽度下的最长 topic 截断效果。

## 2026-09-10：诊断与离线地图面板卡片化

- 任务目标：按主视图显示项的整理方向，修复诊断界面接入检测、录制文件、链路延迟，以及平台设置离线地图中的样式和排版松散问题。
- 修改文件：frontend/src/pages/NavigationWorkspace.vue、frontend/src/styles.css、.agents/TASK_LOG.md。
- 主要变更：为离线地图设置区增加专用样式作用域；离线地图字段、加载动作和显示模式改为统一卡片分组；链路延迟的话题编辑、图例、录制入口和图表区域收束为紧凑条目；录制文件列表、预览和图表改为左右卡片化浏览布局；接入检测的配置键值、检测结果、能力和提示统一为卡片/标签样式。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未在浏览器中逐项目视确认四个抽屉在真实数据量下的 hover、截断和滚动表现。

## 2026-09-11：机器狗腿部关节方向修正

- 任务目标：修正默认机器狗动画中腿部关节反向折叠的问题。
- 修改文件：frontend/src/lib/scene/platformRobot.ts、.agents/TASK_LOG.md。
- 主要变更：腿部定义增加前后腿折叠方向，保留原对角步态相位；前腿与后腿的小腿/大腿旋转方向改为镜像折叠，避免四条腿都按同一方向形成反关节观感。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：尚未在浏览器中逐帧目视确认不同视角下的腿部动态观感。

## 2026-09-11：ROS 话题点云发光配置

- 任务目标：为主视图中通过 ROS 话题接入的点云显示项增加自发光效果，并把强度配置放到显示项小卡片上。
- 修改文件：frontend/src/lib/ros/displayRegistry.ts、frontend/src/composables/useNavigationController.ts、frontend/src/pages/NavigationWorkspace.vue、frontend/src/components/Nav3DViewer.vue、.agents/TASK_LOG.md。
- 主要变更：NavViewerDisplay 新增 pointEmissiveIntensity；点云显示项小卡片新增“发光”强度输入；保存布局读取、默认显示项和配置更新链路保留该字段；实时 PointCloud2 渲染按强度提亮颜色并在强度大于 0 时启用 additive blending，分层配色会同步重算颜色 buffer。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：Three.js PointsMaterial 没有 emissive 字段，本次以点材质颜色增强和叠加混合实现视觉自发光；尚未连接真实 rosbridge 目视确认不同强度下的现场观感。

## 2026-09-16：三维机器狗位姿改用 body TF

- 任务目标：将三维主场景机器狗位置从 `/display/tf` 的 `base_link` 改为读取 `body`。
- 修改文件：frontend/src/components/Nav3DViewer.vue、frontend/src/lib/ros/liveAdapter.ts、.agents/TASK_LOG.md。
- 主要变更：新增统一的 robotPoseFrame=`body`，机器狗姿态解析和底部 HUD 均使用 `body`；本地模拟适配器的 TF child_frame_id 同步改为 `body`，保持模拟链路和真实链路一致。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过，仍有 NavigationWorkspace/OrbitControls 大 chunk 常规警告。
- 限制：初始化点云局部转换仍保留 `base_link` 语义，未随本次机器狗显示位姿变更一起修改。

## 2026-09-11：三面板样式统一与离线裁剪坐标轴人性化

- 任务目标：统一「离线地图裁剪」「离线地图点云」「主视图显示项」三个面板的玻璃卡片风格与布局，并把裁剪坐标轴做得更易识别、可精调。
- 修改文件：frontend/src/components/Nav3DViewer.vue、frontend/src/pages/NavigationWorkspace.vue、frontend/src/styles.css、frontend/src/monitor.css、.agents/TASK_LOG.md。
- 主要变更：裁剪面板改为标题+分段控件+等轴测立方体线框+六个带轴向标签的胶囊手柄（X 橙/Y 绿/Z 蓝）+三行实时范围读数+重置按钮；新增 offlineClipBoundsView 响应式镜像在加载/清除/重置/设置边界四处同步读数；手柄由 span 改为 button 并接入方向键微调（复用原空置的 moveOfflineClipFace），pointerdown 后自动聚焦；离线点云表单拆分“文件来源/采样与占据参数”分组，数字参数改两列网格（label 在上、输入框全宽）；操作区改纵向排列并补上此前缺失的 .segmented-control 分段控件样式，状态消息允许换行不再截断；主视图显示项把支持类型标签与“当前显示 N 项”计数合并为一行，管理按钮移至标题右上，显示项卡片头部简化为 类型/名称/删除 三列，话题移入悬停展开行。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过；本机 5180 开发页实测：真实 PCD 加载成功，裁剪面板六手柄渲染与 X+ 拖拽读数变化、重置恢复均生效，显示项面板布局正常，console 无报错。
- 限制：方向键微调与 Y/Z 手柄拖拽未逐项实测；700px 以下窄屏断点仅静态检查未目视确认。

## 2026-09-11：右侧工具栏互斥展开与控制抽屉分组重排

- 任务目标：按用户反馈修复主视图多余箭头、离线裁剪面板改为放射状箭头并可缩起挂靠、与话题列表互斥展开，以及定位导航控制抽屉布局拥挤问题。
- 修改文件：frontend/src/components/Nav3DViewer.vue、frontend/src/pages/NavigationWorkspace.vue、frontend/src/styles.css、.agents/TASK_LOG.md。
- 主要变更：删除主视图无样式的 focus 罗盘按钮（与底部"重置视角"重复）；裁剪坐标轴由立方体线框改为中心 hub + 六向放射箭头，hover/点击亮起所在轴并与读数行联动；右上角新增数据驱动的竖排工具按钮栏（sideTools 注册表，新增面板只需追加定义），话题列表与地图裁剪面板互斥展开，加载离线地图自动切到裁剪面板、清除后回落话题列表；Nav3DViewer 新增 offlineClipPanelOpen prop 由父组件面板状态控制；定位导航控制抽屉重排为"任务控制/运动控制/初始位姿候选/手动输入位姿"四个分组卡片，初始位姿与手动输入行改网格布局；两面板与裁剪面板统一挂在按钮栏左侧（right: 66px，700px 断点 62px）。
- 已验证：frontend 下 `npm run typecheck` 与 `npm run build` 通过（仅常规大 chunk 警告）；5180 开发页浏览器实测：工具栏两按钮渲染、话题面板展开/收起互斥切换、地图裁剪按钮禁用态、定位导航抽屉四分组无溢出均正常，刷新后 console 无新增运行时错误。
- 限制：离线地图加载后的裁剪面板展开与放射箭头 hover 亮起效果未实测（需真实 PCD）；dev server HMR 编辑期会出现一次性的 Vue reload TypeError（reading 'flags'），硬刷新后不复现，非业务缺陷。

## 2026-09-11：坐标裁剪控件视觉重设计

- 任务目标：按用户详细设计规范重做离线地图裁剪面板的坐标轴控件视觉层，与平台 Low Poly 暖色毛玻璃风格统一；不改任何业务逻辑与事件绑定。
- 修改文件：frontend/src/components/Nav3DViewer.vue、frontend/src/styles.css、.agents/TASK_LOG.md。
- 主要变更：面板卡片改为规范毛玻璃参数（rgba(245,241,232,0.55)、blur(14px)、16px 圆角、柔和阴影），宽 192px；标题改"坐标裁剪/拖动轴向裁剪点云"两行；坐标轴控件重做为 SVG 几何层（两圈暖灰同心辅助圆 + 六条 2.5px 轴向细杆）+ 奶白半透明中心点 + 六个 28px 圆形命中区按钮（13px 小三角箭头、±X/±Y/±Z 标签）；三轴换低饱和暖色（X 珊瑚 #c96f5d、Y 鼠尾草 #7f9a7a、Z 赭黄 #a89a63），标签色更深一档；hover/拖拽态为淡光晕 + 箭头 1.05/1.08 缩放 + 轴杆 3.2px 变粗 + 其余方向压暗 0.35（:has() 渐进增强，容器 dragging-x/y/z 类由既有 activeOfflineClipFace 派生）；重置按钮改 32px ghost 风格"↻ 重置裁剪"；读数行标签同步新三色。所有 pointerdown/move/up、keydown、拖拽与裁剪逻辑、按钮 DOM 与事件绑定完全未动。
- 已验证：npm run typecheck 与 npm run build 通过；浏览器实测（加载真实 PCD map_origin.pcd）：面板/轴杆/箭头/标签/读数/重置渲染无重叠，hover 实测 ::before scale(1.05)+radial-gradient 光晕与轴杆 2.5→3.2px 变粗生效，重置按钮点击后读数与初始值完全一致，真实鼠标拖拽改变边界读数正常（第一轮代理曾误报重置异常，经初始值复核确认为误报）。
- 限制：拖拽中间态的"其余方向压暗 0.35"视觉由纯 CSS 类驱动，浏览器会话中未能截到按住瞬间的画面，未直接目视确认；合成 PointerEvent 因 setPointerCapture 拒绝合成 pointerId 无法自动化验证拖拽全程。

## 2026-09-11：定位导航抽屉非模态化与折叠状态记忆

- 任务目标：按用户反馈修复定位导航抽屉点击三维场景即收起、无法配合场景操作的问题；平台设置等抽屉内可折叠分组需记住上次展开/收起状态。
- 修改文件：frontend/src/composables/usePersistentDetails.ts（新增）、frontend/src/components/GlassDrawer.vue、frontend/src/pages/NavigationWorkspace.vue、frontend/src/styles.css、.agents/TASK_LOG.md。
- 主要变更：GlassDrawer 新增 persistent 非模态模式（无遮罩、drawer-layer pointer-events 穿透、抽屉本体恢复交互、跳过 Tab 焦点锁定、aria-modal false，Escape/X 仍可关闭）；定位导航（control）抽屉启用 persistent，打开时可正常旋转/点击三维场景；工具带三个抽屉按钮改为 toggle 语义（再点收起），话题列表"详情"跳转按钮保持打开语义不变；新增 usePersistentDetails（模块级状态 + localStorage ros-platform.details-open），平台设置（ROS 接入/离线地图/外观与场景）与诊断抽屉（话题详情/链路延迟/运行时参数/录制文件/接入检测/运行日志）共 9 个 details 分组改为受控绑定，展开状态跨抽屉开关与页面刷新保持。
- 已验证：npm run typecheck 与 npm run build 通过；浏览器实测：定位导航抽屉打开后点击/拖动 3D 场景不收起，按钮再点可收起；平台设置默认状态正确（ROS 接入展开、离线地图收起），改折叠状态后关开抽屉与刷新页面均保持（localStorage 实测值正确）；显示项等模态抽屉的遮罩关闭链路经 JS dismiss.click() 与 Escape 双路验证正常。
- 限制：自动化工具按视口坐标点击遮罩存在坐标偏移（事件落在 BODY），无法模拟真实用户点击遮罩关闭，该路径仅通过事件追踪+JS 触发间接验证；RelocalizationWorkspace 页面的 details 分组未纳入持久化（该页 details 为页面常驻或动态条件驱动，无抽屉销毁丢状态问题）。

## 2026-09-16：Android 直连机器狗适配

- 任务目标：参考 feat/ros_android 分支，把 ROS 测试平台当前分支适配为 Android App 可直接连接机器狗 IP/rosbridge，不依赖电脑后端完成话题读取、rosapi 查询和离线地图文件选择。
- 修改文件：frontend/android/**、frontend/capacitor.config.ts、frontend/package.json、frontend/package-lock.json、frontend/vite.config.ts、frontend/src/App.vue、frontend/src/composables/useNavigationController.ts、frontend/src/lib/nativeFilePicker.ts、frontend/src/lib/ros/directRosClient.ts、frontend/src/lib/ros/mobileAppState.ts、frontend/src/lib/ros/mobileCatalog.ts、.agents/TASK_LOG.md。
- 主要变更：恢复 Capacitor Android 工程、沉浸横屏 Activity、明文 ws/http 网络配置和原生文件选择插件；Vite 改为相对资源 base，保证 WebView 可加载打包资源；在后端 tools 接口不可用时提供 ROS 导航页面兜底工具定义；ROS 接入配置优先保存在本地缓存，后端保存失败时仍能在 Android 上继续使用；话题列表、接入检测和运行时参数在后端不可用时改走前端直连 rosbridge/rosapi；离线 PCD/YAML/PGM 在 Android 上通过原生文件选择与本地预览流程处理。
- 已验证：frontend 下 `npm run typecheck` 通过；`npm run build:android` 通过并完成 `npx cap sync android`；frontend/android 下 Gradle debug 包已产出 `frontend/android/app/build/outputs/apk/debug/app-debug.apk`。
- 限制：当前只验证 debug APK 构建，未做 release 签名；真机连接仍要求手机与机器狗网络互通，机器狗开放 rosbridge/rosapi，并允许 `ws://机器狗IP:9090` 这类明文连接；npm install 后仍提示 3 个 moderate 依赖审计项，未在本次处理。

## 2026-09-16：Android 包名与图标区分

- 任务目标：避免当前分支打出的 Android App 与 feat/ros_android 分支安装包互相覆盖或在桌面图标上混淆。
- 修改文件：frontend/capacitor.config.ts、frontend/android/app/build.gradle、frontend/android/app/src/main/AndroidManifest.xml、frontend/android/app/src/main/res/values/strings.xml、frontend/android/app/src/main/res/drawable/ros_platform_launcher.xml、frontend/android/app/src/main/java/com/moontoolbox/rosplatform/MainActivity.java、frontend/android/app/src/main/java/com/moontoolbox/rosplatform/RosFilePickerPlugin.java、.agents/TASK_LOG.md。
- 主要变更：appId/applicationId/namespace 从 `com.moontoolbox.rosnav` 改为 `com.moontoolbox.rosplatform`；应用名从 `MoonToolBox ROS Nav` 改为 `ROS Platform Dev`；MainActivity 与 RosFilePickerPlugin 移到新 Java package；Manifest 启动图标改用当前分支专用的暖色网格 ROS Platform 矢量图标。
- 已验证：frontend 下 `npm run build:android` 通过并同步生成 `capacitor.config.json`；frontend/android 下 `./gradlew.bat assembleDebug` 通过，debug APK 已重新产出。
- 限制：旧 `MoonToolBox ROS Nav` 如果已经装在手机上，本次包名不同，会作为新应用并存安装，不会自动升级覆盖旧应用。

## 2026-09-17：新增 IMU Allan 标定页面

- 任务目标：在 ROS_PLATFROM 分支新增可从左上角标题按钮切换进入的 IMU 标定模块，用于 Windows 本地解析 rosbag2 `.db3` 并做 Allan 方差/噪声参数估计。
- 修改文件：backend/app/catalog.py、backend/app/api/routes.py、backend/app/services/imu_calibration.py、data/tool_modules.json、frontend/src/api/client.ts、frontend/src/main.ts、frontend/src/App.vue、frontend/src/components/PlatformLauncher.vue、frontend/src/pages/ImuCalibrationPage.vue、.agents/PROJECT_OVERVIEW.md、.agents/TASK_LOG.md。
- 主要变更：新增 `imu_calibration` 工具、`/tools/imu-calibration` 路由和左上角工具箱第五项；后端直接读取 rosbag2 SQLite3 的 `topics/messages` 表，按 ROS2 CDR 对齐规则解析 `sensor_msgs/msg/Imu` 的 gyro/accel；新增 inspect/analyze API；前端页面支持 db3 选择、topic 检查、起始/时长/抽样/Tau 参数、Allan 双对数曲线、三轴估计表和 YAML 导出预览。
- 已验证：用 `G:\humble_loc\bags\livox_imu_allan_20260916_120110_0.db3` 检查出 `/livox/imu`、约 1401015 帧、约 200Hz；用 2 万帧抽样跑通 Allan 计算；`python -m compileall backend/app/services/imu_calibration.py backend/app/api/routes.py backend/app/catalog.py` 通过；frontend 下 `npm run build` 通过。
- 限制：当前只支持 `sensor_msgs/msg/Imu` 或 `sensor_msgs/Imu` 且 `serialization_format=cdr` 的 rosbag2 SQLite3；Allan 指标为第一版自动估计，拟合区间尚不能人工选择；本次样本显示 accel z 均值约 0.98，推断驱动可能按 g 而非 ROS 标准 m/s² 发布，页面当前按消息原单位展示。

## 2026-09-18 导航任务与定位面板分离

- 目标：参考图拆分导航侧栏，共享三维场景和机器人位置 HUD；支持当前位置与地图打点，导航通信延后接入。
- 修改文件：frontend/src/pages/NavigationWorkspace.vue；frontend/src/components/NavigationTasks.vue、Nav3DViewer.vue；frontend/src/lib/navigationTasks.ts；frontend/src/composables/useNavigationController.ts；frontend/tests/navigation-tasks.test.mjs；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 主要变更：顶部切换、任务增删改、点位增删排序、定位到点、编号/朝向/虚线、草稿取消与保存、本地持久化、JSON 导入导出。定位抽屉移除导航入口，旧消息方法保留但新导航面板不调用。HUD 无改动。
- 接口：新增 TaskScene 与 NavigationTransport；execute 返回未接入，开始不下发，继续/暂停/取消禁用。坐标单位 m，yaw 单位 rad；坐标系不符时禁止编辑。
- 验证：类型检查、Vite 构建、任务协议回归通过。Edge/Playwright 检查打点、变换模式、手动坐标、取消、刷新恢复、断线取点保护及通信占位；切换前后 canvas 对象一致，无页面脚本错误。
- 风险与限制：真实硬件位姿、离线地图射线吸附、真实导航消息与执行反馈尚未验证。构建仍有大包提示。任务保存在当前浏览器，可用 JSON 迁移；连线不是规划路径。

## 2026-09-18 修复局域网新建任务并实现顺序执行

- 目标：修复新建无响应，完善建任务/编辑点位界面，按上一点成功后才下发下一点实现调度。
- 已确认根因：局域网 HTTP 下 isSecureContext=false，crypto.randomUUID 为 undefined；旧新建事件抛错，任务数仍为 0。之前 localhost 回归未覆盖此场景。
- 修改文件：frontend/src/components/NavigationTasks.vue；frontend/src/lib/navigationTasks.ts；新增 frontend/src/lib/navigationRunner.ts；frontend/tests/navigation-tasks.test.mjs；新增 frontend/tests/navigation-runner.test.mjs；docs/NAVIGATION_TASKS.md；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 主要变更：兼容非安全上下文的编号；新建名称/类型表单及首点编辑；任务类型/时间/执行进度；编辑布局、坐标显示精度；真实/模拟执行切换；运行时锁定任务编辑；修改停止任务时清除旧进度。
- 执行逻辑：固定任务快照、单点下发、确认与到达分离；runId/goalId 过滤旧结果和重复反馈；到达后续发、失败停止；暂停期间记完成但不续发，继续确认后推进；取消后不下发后续点。模拟模式需人工反馈且不发 ROS 消息。
- 接口变化：整任务 execute 占位改为 sendGoal/control/subscribe；真实适配器仍返回未接入，可注入 NavigationTasks.transport。旧 ROS 控制器不受影响。
- 验证：协议测试、顺序执行回归、类型检查、构建通过；Edge/Playwright 在局域网 HTTP 5180 与 8100 验证新建、打点、三点编辑持久化、真实未接入、模拟顺序执行、暂停到达/继续、失败、取消和刷新，无页面脚本错误。
- 尚未验证：真实硬件位置取点、离线地图吸附、真实导航协议。仅持久化任务定义；真实执行恢复、断线/超时处理需通信适配层实现。构建大包警告仍存在。

## 2026-09-18 初始化与任务点改用组合位姿控件

- 目标：平移箭头和旋转圆环同时显示，无需点击按钮切换操作。
- 修改文件：frontend/src/lib/scene/combinedPoseControls.ts（新增）；frontend/src/components/Nav3DViewer.vue、NavigationTasks.vue；frontend/src/pages/NavigationWorkspace.vue；frontend/src/composables/useNavigationController.ts；frontend/src/lib/navigationTasks.ts；frontend/tests/combined-pose-controls.html、combined-pose-controls.test.cjs（新增）；docs/NAVIGATION_TASKS.md；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 主要变更：组合控件负责两个 TransformControls 的公开指针方法调用与互斥，平移在内侧、旋转在外侧；去除自由旋转中心球以免遮挡平移。初始化保留三轴局部旋转；任务数据仅包含 yaw，因此使用世界坐标平移与 Z 轴旋转。删除旧切换按钮、模式状态与内部 setInitialPoseTransformMode 接口，替换为直接操作提示。
- 生命周期：指针捕获、松开、取消、失焦、候选清除、组件销毁统一释放；拖动期间冻结相机阻尼，避免残余相机运动改变交互平面。定位发布与任务保存仍走原回调。
- 验证：类型检查与构建通过；独立浏览器真实拖动验证 X/Y 平移、Z/X 旋转、相机不动、任务仅 yaw、失焦/清除/销毁；任务实际页面连续旋转和平移无需切换且坐标同步正确；导航创建/编辑/模拟顺序执行流程回归通过，无脚本错误。
- 尚未验证：真实机器狗定位发布、实机点云绑定后的拖动、触屏设备现场操作。构建仍有原有大包提示。

## 2026-09-18 任务点补全三轴姿态

- 目标：修复任务编辑只有单轴旋转的问题，使任务点与初始化均显示三轴圆环。
- 修改文件：frontend/src/lib/scene/combinedPoseControls.ts、lib/navigationTasks.ts、components/Nav3DViewer.vue、components/NavigationTasks.vue；tests/combined-pose-controls.html、combined-pose-controls.test.cjs、navigation-tasks.test.mjs、navigation-runner.test.mjs；docs/NAVIGATION_TASKS.md；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 主要变更：取消任务点 showX/showY 限制，保留其世界坐标操作；新增 roll/pitch 输入、校验与持久化；完整姿态用于候选预览、机器人当前位置、重新编辑和场景方向箭头。下发点位通过原快照保留三轴数据。
- 兼容性：version 1 及原本地存储键不变，旧点位缺失 roll/pitch 自动补零；角度统一使用 XYZ 欧拉角和 rad。
- 验证：浏览器在初始化及任务模式实际拖动三轴旋转，任务表单完整姿态保存后重开与候选四元数一致；文件兼容/非法角度与下发字段回归通过。类型检查与生产构建通过。
- 尚未验证：真实机器狗三轴姿态取点和导航通信联调；实际导航端对横滚/俯仰的支持需后续适配。构建大包提示仍保留。

## 2026-09-18 导航任务弹窗与详情视觉优化

- 目标：仅优化新建任务弹窗及右侧详情的信息层级、密度和控件样式，与定位页面的暖灰工具界面一致。
- 修改文件：frontend/src/components/NavigationTasks.vue；docs/NAVIGATION_TASKS.md；.agents/TASK_LOG.md。
- 主要变更：弹窗宽度收为 320px，两行配置采用统一 30px 控件；压缩辅助文案，使用低饱和灰绿主按钮。详情宽度 310px，分为基础信息及任务点列表，元数据右对齐、小型状态标签、轻分隔线；点位行仅保留定位/编辑/删除图标，排序按钮移至点位编辑区。短窗口可滚动访问完整表单。
- 范围：未改动模式切换、左侧任务结构、三维场景、设备状态与底部执行控件；未变更通信或数据协议。项目地图无需更新。
- 验证：类型检查、生产构建通过；Edge 浏览器检查 1440x900 与 1280x720 排版、编辑排序；现有局域网浏览器回归覆盖创建、地图打点、保存刷新、模拟逐点执行、暂停继续、失败取消，无脚本错误。
- 限制：真实机器人通信与触屏设备尚未验证；构建仍有原有的大包警告。

## 2026-09-18 精简导航任务提示

- 目标：取消逐点导航常驻说明和点位保存成功提示；按操作节奏关闭新建、缺失机器人位姿及地图操作提示。
- 修改文件：frontend/src/components/NavigationTasks.vue；.agents/TASK_LOG.md。
- 主要变更：指定三类提示显示 2 秒；文档捕获阶段监听点击、指针按下及键盘操作关闭提示，不影响本次操作产生的新提示。地图提示每次切换打开任务仅显示一次，“不再提示”替换关闭图标，使用独立 localStorage 键 ros-platform.navigation-map-hint.dismissed 保存偏好，跨任务及刷新生效。卸载清理监听器与计时器；未修改导航调度和任务数据格式，项目地图无需更新。
- 验证：类型检查及生产构建通过；Edge 浏览器覆盖超时消失、操作关闭、同任务不重复、新任务恢复提示、跨任务和刷新持久关闭、静默保存，无脚本错误。
- 限制：偏好属于当前浏览器来源；清除站点数据会重置。构建保留原有大包警告，真实硬件通信尚未验证。

## 2026-09-18 导航任务编排流程与退出动效

- 目标：统一删除确认与文件展开反馈，移除模拟执行，添加渐隐，并改为先选择取点来源再创建点位。
- 修改文件：frontend/src/components/NavigationTasks.vue、Nav3DViewer.vue；frontend/src/pages/NavigationWorkspace.vue；frontend/src/lib/navigationRunner.ts；frontend/tests/navigation-runner.test.mjs、navigation-workflow.test.cjs（新增）；docs/NAVIGATION_TASKS.md；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 主要变更：删除任务改为暖灰页面内确认窗；文件箭头旋转为向下；弹窗/侧栏/提示/编辑区及任务点列表使用 180ms 淡出；定位模式覆盖层切换也加入淡出。移除执行模式选择、人工结果按钮及生产模拟适配器。
- 点位流程：先选机器狗取点或地图打点。机器狗有效位姿生成草稿后手动保存；地图连续点击或拖动直接新增并持久化，坐标轴和表单实时更新当前点，完成打点退出。地图编号命中优先于空白点选，并丢弃此前未完成的地面查询；控件指针仲裁仍优先，避免误新增。
- 接口：新增 Viewer taskPosePlaced 事件区分新增与 taskPoseChange 编辑；NavigationTransport/RunState 删除 mode 字段，sendGoal/control/subscribe 及顺序调度不变。
- 验证：类型检查、生产构建、任务协议和顺序执行回归通过；新增 Edge 交互测试覆盖连续自动保存、实际坐标轴拖动不新增、编号选点、文件箭头、渐隐离场、删除取消/确认、真实未接入保护及刷新持久化。开发环境使用测试替身验证有效机器人位姿的手动保存分支，生产构建跳过该调试入口替身分支。
- 限制：真实机器人位姿与导航消息联调、离线点云射线服务及触屏设备尚未验证；已有构建大包警告保留。

## 2026-09-20 排查 loaded_pointcloud_map 无数据

- 目标：定位 /debug/loaded_pointcloud_map 数据无法接收的原因；本次仅进行只读检查。
- 已确认：用户提供发布者与 rosbridge 订阅者均为 RELIABLE / TRANSIENT_LOCAL。直连当前配置的 rosbridge 可发现该话题，但独立订阅 15 秒没有收到地图消息；同链路 /tf_static 与 /lio/cloud_local_base_exact 正常返回。
- 关键证据：通过 /ndt_scan_matcher/list_parameters、get_parameters 读取到 dynamic_map_loading.publish_loaded_map=false；describe_parameters 返回 read_only=false，但是否动态更新实际发布行为尚未验证。Autoware 官方参数文档说明此参数控制 debug/loaded_pointcloud_map 发布。
- 结论：运行中 NDT 节点的调试地图发布开关关闭；话题存在和发布端数量不代表实际已发布地图帧。应在 ROS 端开启对应配置并确认加载后发布，不能通过前端解析或 QoS 修改解决此开关问题。
- 修改文件：仅 .agents/TASK_LOG.md；未更改前端、机器人运行参数或重启节点，项目地图无需更新。
- 限制：ROS 主机 SSH 无免密访问；未读取其实际部署源码、未验证参数热更新或开启后的地图接收。用户 CLI 不支持 --once / --field，原命令未执行订阅。

## 2026-09-20 接入默认 SCAN 真实导航协议

- 目标：根据用户提供的接口说明，将导航任务页面接入单点请求、编号关联反馈、控制命令和定位状态，保留平台逐点队列。
- 新增文件：frontend/src/lib/rosNavigationTransport.ts（协议适配）、navigationOwnership.ts（同来源浏览器控制租约）；frontend/src/composables/useTaskNavigation.ts（共享连接生命周期）；frontend/tests/ros-navigation-transport.test.mjs、navigation-ros-workflow.test.cjs。
- 修改文件：frontend/src/lib/navigationRunner.ts；frontend/src/components/NavigationTasks.vue；frontend/src/pages/NavigationWorkspace.vue；frontend/tests/navigation-workflow.test.cjs；docs/NAVIGATION_TASKS.md；.agents/PROJECT_OVERVIEW.md、TASK_LOG.md。
- 协议：发布 /nav2_goal_request 的 String JSON，goalId 对应唯一 request_planid，pose 包含 frame_id/x/y/z/yaw，context 携带任务/运行/点序号与名称。订阅 /nav2_goal_context，只有同编号 reached 且 request_completed=true 才成功推进；path_ready、WAIT_TARGET 和恢复原因不算到点。默认不使用 /nav2_status。
- 控制：pause/resume/cancel 发往 /nav2_goal_control 并等待状态确认；取消后的空编号只在同一连接周期等待本次 cancel 时处理。陌生编号、连接目标改变、租约丢失均禁止控制。取消与到点竞态停止剩余队列。
- 健康：订阅 /nav_ndt_status，1/2 可启动，0/3 不可。状态与定位超过 3 秒视为过期，确认等待 8 秒；超时显示 unknown 并锁定任务，不自动重发。新增 blocked/unknown 运行状态及可选进度订阅，恢复收到当前编号状态再对账。定位异常只阻断平台队列推进，机器人暂停仍由导航端负责。
- 界面：沿用暖灰工具条展示导航阶段、定位质量和未就绪原因，未就绪禁用开始；执行状态新增定位等待/状态未知。
- 兼容：任务 JSON 保留 roll/pitch，但线协议仅发送 yaw；reached 不代表最终朝向达标。切换定位/导航不重建连接或执行器，刷新不自动恢复执行。
- 验证：类型检查、生产构建、原逐点执行与新增协议测试通过。浏览器隔离全部 WebSocket 验证生产页面连接、连续目标、暂停/继续、断流、取消及原点位编辑流程。现场仅只读订阅：context 为 idle 且字段符合协议，nav_ndt_status=1；未发布测试目标或控制消息。
- 限制：真实机器人运动、定位自动暂停恢复、实际最终姿态尚未验证。同来源浏览器租约不是跨设备服务端互斥；外部控制不校验请求编号，现场仍需唯一控制源。大包构建提示保留。
- 补充边界：暂停/取消确认超时仍保留用户停止后续队列的意图；迟到的到点反馈不触发续发。新增对应回归并通过，最终生产页面协议回归通过。

## 2026-09-20 导航列表拖动与路线插点
- 目标：补齐任务点拖动排序和三维顺序路线点击插入。
- 文件：frontend/src/components/NavigationTasks.vue、Nav3DViewer.vue、frontend/src/pages/NavigationWorkspace.vue、frontend/src/lib/navigationTasks.ts；frontend/tests/navigation-route-editing.test.cjs；docs/NAVIGATION_TASKS.md、项目地图。
- 变更：拖放落点边缘提示、列表移动动画和边缘滚动；路线 8px 拾取与 5px 拖动排除，相邻编号校验，插点立即保存并选中。保留原点编辑模式与运行任务锁定。
- 验证：typecheck、Vite build 通过；浏览器双向拖放、路线插点、刷新持久化、视角拖动防误触及原连续打点/坐标轴回归通过；隔离 WebSocket 的导航逐点执行、暂停继续与取消回归通过。
- 限制：尚未验证触屏拖放和真实机器人执行；没有发送真实导航目标。构建仍有大于 500 kB 的分包提示。

## 2026-09-22 位姿编辑缩放、插点方向与多客户端位姿
- 文件：frontend/src/lib/scene/poseVisualScale.ts、combinedPoseControls.ts；frontend/src/lib/navigationTasks.ts；frontend/src/components/Nav3DViewer.vue、NavigationTasks.vue；frontend/tests/navigation-tasks.test.mjs、combined-pose-controls.html/.test.cjs、navigation-multiclient-pose.test.cjs；docs/NAVIGATION_TASKS.md、项目地图。
- 变更：控件/图标距离缩放衰减且封顶，编号显示与拾取优先；插点默认方向取入段/出段切线角平分线，处理折返/重合；重复选择同点也将列表居中。统一模型、HUD、狗当前位置 TF 解析，旧 body 无样本时降级至完整 base_link 链并标识。
- 现场只读证据：配置 robot_tf_frame=body；两个并发 WebSocket 各 10 秒收到 /display/tf 20 帧、/tf 20 帧、/tf_static 1 帧，抽样 TF 包含 base_link 未包含 body。未复现双客户端互相断流，不把配置问题等同于全部双机故障根因。未发送任何导航目标。
- 验证：类型检查和构建通过；连续打点、路线插点、列表拖动、三轴旋转与导航协议回归通过；新增隔离双浏览器覆盖接入/断开互不影响、base_link 降级、body 恢复优先、同点重复选中列表居中；方向边界单测通过。查看截图确认控件收敛和编号可见。
- 尚未验证：用户两台物理设备现场复测与真实机器人运动；构建仍有既有的大分包警告。

## 2026-09-22 Super-LIO 建图工作台界面

- 目标：在现有三维定位导航工作台内补齐建图模式，覆盖 Super-LIO 实时建图与录包处理的关键输入、预检、任务状态及产物信息。
- 修改文件：`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/components/MappingWorkspace.vue`、`.agents/PROJECT_OVERVIEW.md`、`.agents/TASK_LOG.md`。
- 主要变更：顶部模式增加“建图”；三维场景不重建，建图覆盖层左右分别展示输入校验和地图产物，底部提供本地状态机形式的开始、暂停、结束操作。录包模式明确要求先解析 rosbag2 metadata 并绑定 LiDAR/IMU/TF，实时模式明确校验外参与时间连续性；产物定义为全局点云、轨迹关键帧和可复现配置快照。
- 布局适配：建图输入面板改为受顶部和底部安全区约束的内部滚动容器；进入建图模式时隐藏仅供定位使用的“重置视角”与说明，避免小高度窗口覆盖输入参数。
- 验证：`frontend` 下 `npm run typecheck`、`npm run build` 通过；浏览器实测定位→建图切换、实时/录包切换及离线任务开始/结束状态均正常，无控制台异常。
- 限制：当前仅是前端交互与信息架构，未接入 Super-LIO 节点生命周期、真实 rosbag2 文件选择/解析、数据流频率检查、录制、PCD/轨迹导出或地图后处理；构建保留既有大于 500 kB 的分包警告。

## 2026-09-22 保存当前分支并准备 Android 适配方案
- 用户要求：先提交并推送当前全部修改，再参考 feat/ros_android 分支给出适配方案。
- 提交范围：当前平台重构、导航/定位/建图前端、ROS 通信、相关后端与测试，以及现有 Android 工程调整。
- 验证：本次提交前前端类型检查、生产构建与导航任务单测通过；Android APK 尚未构建验证。
- 推送与 Android 方案结果在本次会话说明。

- 推送结果：当前实现提交 1b72fa9 已推送并验证 origin/ROS_PLATFROM；直连失败后使用系统已有代理 127.0.0.1:7897 的单次 Git 参数完成，未修改全局配置。
- Android 方案：新建 docs/ANDROID_ADAPTATION_PLAN.md，已核对远端安卓分支 8b37ac9。确认旧悬浮框会实时写回，不符合确定才提交；当前 adjustNothing/Insets 消费、固定面板布局、JSON 网页导入导出与鼠标手势需统一适配。提出输入草稿事务、原生 IME 桥接、单面板布局、文件位置隔离及实机验收。只更新方案和项目地图，未实现 Android 新功能。

## 2026-09-22 同分支桌面/触屏/Android 交互分流
- 目标：业务共用、交互按能力适配，避免把桌面操作直接搬到 Android。
- 文件：frontend/src/platform/interaction.ts、mobile.css、components/MobileInputOverlay.vue、App.vue、main.ts、NavigationTasks.vue、Nav3DViewer.vue、lib/nativeFilePicker.ts；Android MainActivity.java、RosFilePickerPlugin.java；tests/mobile-interaction.test.cjs；相关导航/安卓文档与项目地图。
- 变更：确认式输入草稿（取消不写回、中文组合输入保护、数字约束）；原生 IME 遮挡桥接；JSON 原生系统读写；触屏编号排序、轻点放置和拖动防误插；解除低高度触屏工作区 500px 限制并分离详情/列表、底部按钮与位姿信息；缺少计算模块时提供说明和返回。
- 验证：vue-tsc、Vite 构建、Android :app:compileDebugJavaWithJavac --offline 通过。桌面连续打点/坐标轴、排序/插点、导航协议回归通过；触屏回归覆盖草稿取消确认、中文候选、模拟 Insets、负数坐标提交、真实触摸事件排序和低高度控件边界。已检查 915x412 截图。
- 限制：未安装或运行 APK，系统输入法、原生文件选择器、后台恢复仍需真机验证；PCD/IMU 等计算仍依赖后端，尚未统一所有计算服务地址及所有模块手势。此次未自动提交或推送。

## 2026-09-22 3200×1440 与常规手机布局预设
- 目标：修复 Android 三种工作模式的面板截断、状态栏和底部控件遮挡，允许本机选择布局。
- 文件：frontend/src/platform/interaction.ts、mobile.css、pages/NavigationWorkspace.vue、components/MappingWorkspace.vue、tests/layout-presets.test.cjs；项目地图与 Android 适配文档。
- 变更：新增自动/3200×1440 横屏/常规手机/桌面四项预设与本地持久化；按 CSS 视口约束左右面板并开放内部滚动，统一顶部/底部空间；手机建图输入与产物可切换。没有修改三维场景和导航通信。
- 验证：类型检查、生产构建、移动输入与触屏回归、桌面导航连续打点和路线插点排序回归通过；布局覆盖 800×360 DPR4、1280×576 DPR2.5、3200×1440 DPR1、915×412 和 390×844，检查三模式边界、遮挡、任务详情、滚动和设置持久化。
- 限制：真实 Android 3200×1440 设备尚未验证，需重新打包安装；构建仍有既有的大分包警告。本次未提交或推送。

## 2026-09-22 Windows 编译发行包与端口避让
- 目标：交付内置依赖的 Windows x64 安装包，C++/Python 不裸露源码，避免固定局域网地址和端口冲突。
- 文件：backend/desktop.py、app/paths.py、desktop_api.py、main.py、catalog.py、api/routes.py、services/{cpp_runner,nav_offline_map,nav_recordings,ros_data_source}.py；cpp/CMakeLists.txt；scripts/{build_dist,build_installer}.ps1、installer.iss、requirements-package.txt、package_notices.py；frontend/src/{main,bootstrap}.ts、platform/desktopProfile.ts；tests/test_distribution.py、frontend/tests/desktop-distribution.test.cjs、layout-presets.test.cjs；README、项目地图、Windows 发行说明。
- 实现：Nuitka standalone 编译 Python 3.12 x64，内置 Python/Tk/NumPy/相关 DLL；四个 C++ Release 程序静态链接 MSVC 运行库；Inno Setup 生成 ROSPlatformSetup.exe 并保留便携 ZIP 和 SHA256。白名单汇集运行文件，拒绝 .py/.cpp/.hpp/.pdb/.map 等源码/调试文件。构建产物不提交。
- 启动：发行入口仅绑定 127.0.0.1，首选上次端口/8100，占用时保留系统分配的监听套接字；目录文件锁和实例随机标识防止误打开其他服务。托盘与后端同进程；个人数据在 LOCALAPPDATA/ROSPlatform/UserData，安装/卸载不清理个人数据；源码开发原有配置目录保留。
- 偏好：发行版逐键同步任务与界面设置到本机文件，在 Vue 模块初始化前恢复，自动换端口后仍能读取；不持久化导航租约，不恢复任务执行。非发行网页及 Android 仍沿用原存储方式。
- 验证：类型检查、生产构建、Windows PowerShell 5 语法检查通过；发布 EXE 在清除 Python/开发工具 PATH 后通过端口冲突、单实例、页面路由、偏好跨端口、四个真实 C++ 算法和 IMU SQLite/NumPy 分析。浏览器验证实际跨端口任务/布局恢复与深层页面资源。中文安装路径静默安装及安装后全套计算测试通过，卸载退出码为 0，程序及注册项清理完成。源码审计通过，抽查 C++ 仅依赖 KERNEL32.dll。
- 构建修正：原开发 Python 3.13.4 与 Nuitka 不兼容，新增独立 build/package-env；npm ci 遇到正在运行的 esbuild 文件锁后，恢复开发依赖和 5180 预览服务，将发行前端构建改到 build/frontend-release，后续不修改开发环境依赖。
- 限制：未在另一台电脑或干净 Windows VM 上验证；尚未签名，发布者验证提示取决于 Windows 策略。ROS 真机与现场网络未验证，用户仍需配置机器人 rosbridge。编译不是防逆向保证，前端 JS 仍可查看。本次未提交或推送。

## 2026-09-22 提交当前修改并推送
- 用户要求 push；提交范围为 Android 交互适配、布局预设、Windows 编译发行与端口避让、测试和文档。项目地图已同步，沿用上轮通过的构建及发行验证，本次差异检查通过。
- 目标为 origin/ROS_PLATFROM；release/、build/ 等产物保持忽略，不上传安装包。不改写远端历史。

## 2026-10-09 定位右侧自定义指令

- 目标：增加与既有右侧工具一致的自定义按钮列表，用于测试场景固定 ROS 指令。
- 文件：`frontend/src/pages/NavigationWorkspace.vue`、`components/CustomCommandPanel.vue`、`composables/useCustomCommands.ts`、`lib/customCommands.ts`、`platform/mobile.css`、`tests/custom-commands.test.mjs`；`docs/NAVIGATION_TASKS.md`、项目地图和任务记录。
- 变更：右侧第三个工具互斥开合；列表搜索、增删改、鼠标/触屏手柄跟随拖拽占位排序、键盘方向键排序；定义本地持久化，配置表单复用平台下拉样式。配置 ROS 2 话题发布或服务调用，保存前校验目标/类型/JSON；只在明确点击且真实连接可用时执行，不自动重放。
- 验证：前端 `npm run typecheck`、`npm run build`、`node tests/custom-commands.test.mjs` 通过；未向真实机器人发送指令。
- 限制：尚未在目标设备和浏览器上验证拖拽手感或 rosbridge 实际收发；话题发布无执行回执，普通浏览器配置不跨设备同步。构建仍有既有大分包警告。

## 2026-10-10 Jetson 常驻 9090 转发

- 目标：保留 Ubuntu 单实例 rosbridge，为前端恢复 `ws://10.10.15.3:9090` 常驻入口。
- 文件：新增 `scripts/rosbridge-forward.service`，更新项目地图和任务记录；Jetson 安装同名 systemd 单元，停用其原本已启用但未运行的本机 `rosbridge.service`。
- 变更：Jetson `10.10.15.3:9090` 经已有 SSH 密钥转发到 Ubuntu `192.168.123.98` 的 `127.0.0.1:9090`；新服务开机启动并在断线后重试，原 `9020/9021` 隧道配置未改。
- 验证：Jetson 新服务 active/enabled 且监听指定地址；Windows 到 Jetson 的 WebSocket 握手返回 HTTP 101；`9020/9021` 仍返回 HTTP 200。
- 限制：未重启设备验证开机恢复，也未发送 ROS 消息或验证前端实际订阅；本次未提交或推送。

## 2026-10-10 自定义指令改为远程命令执行

- 目标：完整输入 ROS/Shell 命令；单次和持续命令分别显示远端输出，持续命令在原列表项中独立中断，页面断链中断前台会话。
- 文件：`backend/app/api/remote_commands.py`、`backend/app/main.py`、依赖清单；`frontend/src/lib/customCommands.ts`、`composables/useCustomCommands.ts`、`components/CustomCommandPanel.vue`、`pages/NavigationWorkspace.vue`、`vite.config.ts`；`scripts/build_dist.ps1`、`docs/NAVIGATION_TASKS.md`、`docs/WINDOWS_DISTRIBUTION.md`、项目地图和测试。
- 变更：每按钮独立 SSH PTY 与 WebSocket，输出/退出码/交互输入留在列表项；2 秒页面心跳、8 秒失联中断，无正常运行时长上限。SSH 主机/用户/端口/环境前缀可配置，密码仅在页面内存，主机指纹须已确认；旧按钮在读取时迁移为 CLI 命令。
- 验证：前端类型检查、构建、自定义指令测试和后端单测通过；在 Jetson 用无害 `printf` 和 `sleep` 实测了输出、选中中断和 WebSocket 断开后的前台进程退出。
- 限制：尚未在完整页面上人工验收；未重新打包 Windows 发行版；目标机 ROS 命令和 sudo 命令未执行验证。后台脱离会话的进程及已重启服务不会由页面撤销。本次未提交或推送。

## 2026-10-10 共用 ROS/SSH 设备地址与平台设置

- 目标：移除自定义指令内的重复 SSH 地址配置，平台设置只填写一次设备地址；ROS/SSH 各配端口，并支持多行远程环境初始化和受保护的局域网远程命令。
- 文件：`frontend/src/pages/NavigationWorkspace.vue`、`components/CustomCommandPanel.vue`、`composables/useCustomCommands.ts`、新增 `lib/ros/endpointSettings.ts` 及对应前端测试；`backend/app/api/remote_commands.py`、`tests/test_remote_commands.py`；导航/Windows 文档、项目地图和本记录。
- 变更：旧完整 ROS URL 拆分后在新表单展示，仍按原格式保存；SSH 目标从该 URL 提取主机，多行初始化按 Bash 脚本顺序运行并在失败时停止。密码和局域网令牌仅留页面内存。局域网命令要求同源 HTTPS/WSS 及服务端环境变量 `ROS_PLATFORM_REMOTE_COMMAND_TOKEN`，普通 HTTP/WS 不执行。
- 验证：前端类型检查、生产构建、端点与命令单测、后端单测通过。尚未配置 HTTPS 反向代理或做局域网端到端验证；未重新构建 Windows 发行包，未在真实设备上执行指令。本次未提交或推送。

## 2026-10-10 自定义指令终端交互收拢

- 目标：将远程交互输入合并到黑色输出框，并在连接失败或断开后隐藏终端框。
- 文件：`frontend/src/components/CustomCommandPanel.vue`、`frontend/src/composables/useCustomCommands.ts`、本记录。
- 变更：输入行使用终端内深色样式，仅 SSH 会话进入运行态才显示；WebSocket/SSH 报错、意外断开或主动中断后关闭终端区域并清除尚未发送的输入，列表项仍保留状态提示。正常退出的命令保留输出供查看。
- 验证：前端类型检查、生产构建、自定义指令测试及差异检查通过。尚未在真实浏览器和目标机上做交互视觉验收；本次未提交或推送。

## 2026-10-10 自定义指令终端折叠

- 目标：允许逐条收起完成后的终端输出，避免列表长期被日志占满。
- 文件：`frontend/src/components/CustomCommandPanel.vue`、本记录。
- 变更：黑色终端框右上角增加收起/展开按钮；折叠后保留紧凑标题栏，日志和交互输入暂时隐藏但不清空、不影响仍在运行的命令；再次执行同一按钮时自动展开新会话。
- 验证：前端类型检查、生产构建、自定义指令测试及差异检查通过。尚未在真实浏览器检查窄屏点击区域；本次未提交或推送。

## 2026-10-12 导航规划失败后保留目标控制

- 目标：修复导航端仍报告目标活动或待处理时，前端因规划失败禁用暂停、取消按钮的问题。
- 文件：`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/lib/navigationRunner.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/tests/ros-navigation-transport.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：同编号规划失败只有在导航端目标与请求标志均释放后才结束任务；仍被占用时显示未知状态并允许暂停/取消，控制继续受同编号、同连接、控制权及上下文时效约束。定位暂停、人工暂停仍按原状态显示。
- 验证：ROS 导航协议测试、执行器测试、前端类型检查、生产构建通过；差异检查通过。尚未在真实机器人上验证规划失败后的 SCAN 控制响应，刷新页面仍不恢复历史执行会话。

## 2026-10-12 导航残留目标显式接管

- 目标：修复页面已失去本地任务会话时，导航端残留规划失败目标导致暂停/取消仍置灰。
- 文件：`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/lib/navigationRunner.ts`、`frontend/src/composables/useTaskNavigation.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/tests/ros-navigation-transport.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：对当前连接、新鲜状态中带编号的规划失败残留目标开放暂停/取消确认框；发送前重新核对编号、连接周期和控制租约，只接受相应暂停或取消回执。页面不恢复旧任务队列，也不自动控制残留目标。
- 验证：ROS 协议测试、前端类型检查、生产构建通过。尚未在实机上验证 SCAN 对残留目标控制的应答；跨设备控制仍需导航端仲裁，本次未提交或推送。

## 2026-10-12 导航任务改为机器级取消

- 目标：让底部取消操作只针对当前 ROS 连接机器，不再依赖前端任务编号或本地执行会话。
- 文件：`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/lib/navigationRunner.ts`、`frontend/src/composables/useTaskNavigation.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/tests/ros-navigation-transport.test.mjs`、`frontend/tests/navigation-ros-workflow.test.cjs`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：经页面确认后发送无编号 `{"command":"cancel"}`；本地任务队列立即停止推进，收到同连接的新 canceled 回执才显示成功，断链/超时显示结果未知。暂停/继续及运行中点位替换仍使用编号约束。按目标机 dispatcher 和预转向门控源码核对了无编号取消语义，未改目标机项目。
- 验证：ROS 协议测试、前端类型检查、生产构建通过。浏览器端到端脚本已更新，但本机缺少 Playwright，尚未运行；实机取消响应尚未验证，本次未提交或推送。

## 2026-10-12 机器级取消后恢复任务下发

- 目标：修复导航端显示已取消、前端却仍禁止启动新任务的问题。
- 文件：`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/tests/ros-navigation-transport.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：机器级取消收到当前连接的新 canceled 终态后，除确认取消回执外同步结束本地 active 目标，释放任务下发锁；确认取消时清理临时单点导航的场景标记；新增取消后立即重新下发同一任务的回归测试。
- 验证：协议回归测试、前端类型检查和生产构建通过。尚未在实机验证取消与重新下发，本次未提交或推送。

## 2026-10-12 导航任务点到点指令与等待

- 目标：为每个导航任务点配置到达后的自定义命令和完成后等待时长，确认命令成功且计时结束才继续下一点。
- 文件：`frontend/src/lib/navigationTasks.ts`、`frontend/src/lib/navigationRunner.ts`、`frontend/src/composables/useCustomCommands.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/src/pages/NavigationWorkspace.vue`、对应导航任务测试、`docs/NAVIGATION_TASKS.md` 和项目地图。
- 变更：旧版任务兼容默认空命令/零等待；点位编辑支持套用已保存指令或输入完整命令及 0～3600 秒等待。独立 SSH 会话以退出码 0 确认，失败或断链停止队列；取消中断点位命令，等待阶段可暂停/继续。
- 验证：导航任务协议与执行器测试、类型检查、生产构建通过。尚未在目标机验证 SSH 命令回执与真实导航到点协同；大段命令和持续命令需现场验证，本次未提交或推送。

## 2026-10-13 导航点位编辑预览与面板定位

- 目标：坐标轴拖动时让三维编号和路线跟随点位草稿，并在进入编辑时自动露出右侧编辑区及保存按钮。
- 文件：`frontend/src/lib/navigationTasks.ts`、`frontend/src/components/NavigationTasks.vue`、`frontend/src/components/Nav3DViewer.vue`、`frontend/tests/navigation-tasks.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：已有点位的编辑草稿仅投影到场景，不提前写入任务；取消恢复原坐标。相同点位顺序下原地更新标记、箭头和虚线几何，避免每次拖动重建纹理。右侧详情面板独立滚动，短视口优先保证确认按钮可见。
- 验证：导航任务协议与执行器测试、前端类型检查和生产构建通过。尚未在不同分辨率的实际浏览器中做视觉/拖动验收；本次未提交或推送。

## 2026-10-13 PCT 三维全局规划接入

- 目标：在导航任务栏增加规划模式切换，并按目标链路接口接入 PCT 请求、状态、轨迹和目标高度。
- 文件：`frontend/src/lib/pctNavigationStatus.ts`、`rosNavigationTransport.ts`、`navigationRunner.ts`、`composables/useTaskNavigation.ts`、`components/NavigationTasks.vue`、`Nav3DViewer.vue`、`NavTopicPanelList.vue`、`pages/NavigationWorkspace.vue`、桌面/手机话题目录及对应测试；同步 `docs/NAVIGATION_TASKS.md` 与项目地图。
- 变更：Nav2/SCAN 默认行为保留；PCT 使用 `/nav_goal_request`、`/nav_goal_control`、`/nav_status`，严格关联目标和终态，点间等待调度器就绪；读取 PCT 机高或显式手填，三维地图取点采用地面 Z+机高，旧任务高度需确认；PCT 导航主视图临时显示 `/pct_path`。未修改外部 ROS 项目。
- 验证：前端类型检查、PCT 状态测试、原 ROS 传输/执行器/任务测试和生产构建通过；`git diff --check` 通过。浏览器端到端测试因本机缺少 Playwright 未运行。
- 风险与未验证：PCT 接口仅按只读文档实现，未在目标机核验实际话题、参数服务、QoS、地图射线与真实导航；浏览器实际视觉交互尚未验收。本次未提交或推送。

## 2026-10-13 导航全局规划浮窗布局

- 目标：避免全局规划配置占据任务列表，按示意图放在任务侧栏旁，可单独缩起并随任务侧栏整体隐藏。
- 文件：`frontend/src/components/NavigationTasks.vue`、`docs/NAVIGATION_TASKS.md`、`.agents/PROJECT_OVERVIEW.md`、`design-qa.md` 和本记录。
- 变更：将规划模式及高度配置从任务列表内部移至侧栏右侧独立浮窗，依据侧栏实际边界定位；窄屏空间不足时以可关闭的配置面板临时替代列表；调整 500～650px 侧栏宽度，避免标题被挤压。
- 验证：前端类型检查、生产构建、浏览器 530px 与 380px 视觉及收起交互通过；未连接实机 ROS，规划切换和导航下发的实机行为尚未验证。本次未提交或推送。

## 2026-10-13 全局规划浮窗缩放动画

- 目标：保持参考图的单行收起尺寸，为展开和收起补齐连续视觉过渡。
- 文件：`frontend/src/components/NavigationTasks.vue`、`design-qa.md` 和本记录。
- 变更：规划内容改为常驻的可折叠网格容器，展开/收起过渡高度、透明度和轻微缩放；窄屏浮窗进出增加过渡；隐藏内容禁用焦点并尊重系统减少动态效果设置。不修改规划协议。
- 验证：浏览器实测桌面收起 230 × 44 px、PCT 展开 230 × 268 px，并核对 380px 窄屏关闭后列表恢复；前端类型检查、生产构建通过。真实 ROS 未联调，本次未提交或推送。

## 2026-10-14 地图打点提示与任务点列表定位

- 目标：让 PCT 地图选点失败原因可见且可关闭，并恢复三维点位选中时列表定位。
- 文件：`frontend/src/components/Nav3DViewer.vue`、`NavigationTasks.vue`、`frontend/src/styles.css`、`docs/NAVIGATION_TASKS.md`、项目地图和本记录。
- 变更：主视图内新增可关闭的选点原因悬浮提示，模式、坐标系和高度配置变化时清除；三维点位选中后，点位列表内部平滑定位到对应行，同时保持右侧详情面板露出编辑和保存区。
- 验证：前端类型检查、生产构建及导航任务测试通过；浏览器验证提示显示/关闭和独立滚动。临时本地测试任务已按用户确认删除；真实 ROS 地图射线及不同屏幕尺寸尚未验证，本次未提交或推送。

## 2026-10-14 PCT 层析缓存预览与导航设置整合

- 目标：按新接入文档加载 PCT pickle 离线层析预览，记忆规划模式，保存整页配置和 SSH 凭据，去掉前端 PCT 高度门禁，并为新任务记录规划模式。
- 文件：`backend/app/services/pct_map_preview.py`、`backend/app/api/routes.py`、`frontend/src/api/client.ts`、`components/Nav3DViewer.vue`、`NavigationTasks.vue`、`pages/NavigationWorkspace.vue`、`composables/useNavigationController.ts`、`useTaskNavigation.ts`、`useCustomCommands.ts`、`lib/localSecrets.ts`、`lib/navigationTasks.ts`、对应测试、导航文档和项目地图。
- 变更：后端从可信本机路径受限读取 pickle，限量输出三层二进制预览并保留全量格供射线打点；缺缓存仍允许落点和手动编辑 Z，清除地图时旧异步结果不会重新挂载。新任务标记 Nav2/PCT，模式本机缓存；设置顶部统一保存页面参数，SSH 密码和访问令牌仅在主动保存时加密留于本浏览器，不进入后端 ROS 配置。
- 风险与未验证：pickle 即使限制构造器也只应读取可信来源，浏览器同源恶意脚本仍可访问已保存凭据；大缓存首次载入占用全量 RAM。合成缓存单测、前端类型检查、构建及导航任务协议测试通过；现场真实 pickle、HTTPS 凭据恢复、不同分辨率视觉、ROS 联调尚未验证。本次未提交或推送。

## 2026-10-14 PCT 缓存加载 405 排查

- 目标：定位页面显示 `Method Not Allowed` 的来源，不改外部 ROS 项目。
- 文件：`frontend/src/api/client.ts`、本日志。
- 已确认：当前本机后端 `POST /api/tools/ros_nav_test/pct-map` 接受请求；以 `C:/Users/Admin/Downloads/tomogram.pickle` 经本机和两个局域网入口实测返回 200，三个图层读取及射线查询也返回 200。截图当时的 405 未能在当前进程复现，旧后端或不同代理目标属于推断。
- 变更：若再遇到 405，页面明确显示请求方法、地址与需核对的后端版本，不再只显示 `Method Not Allowed`。浏览器当前页面重试及现场 ROS 联调尚未验证。

## 2026-10-14 PCT 预览显示模式与坐标裁剪

- 目标：让层析抽样图与离线 PCD 一样可切换点云、占据网格和渲染，并让坐标裁剪工具选择操作对象。
- 文件：`frontend/src/lib/scene/pctPreviewLayer.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/styles.css`、`frontend/tests/pct-preview-layer.test.mjs`、`docs/PCT_MAP_PREVIEW.md`、项目地图和本日志。
- 变更：PCT 三个抽样图层增加独立 voxel 预览（总预算 10 万）和受光照渲染；导航页可展开坐标裁剪，工具内选择 PCD/PCT，两个对象分别保留边界并只更新选中对象的显示几何。PCT 主视图裁剪不改后端全量 pickle、射线查格或导航目标；导航详情面板旁预留工具位置，窄视口时工具作为主动打开的覆盖层。
- 验证与限制：类型检查、生产构建和 PCT 图层模式/裁剪合成测试通过；本地浏览器自动化连接超时，不同分辨率视觉验收尚未完成。PCT voxel 基于限量抽样，并非全量占据格；本次不改外部 ROS 项目、不下发导航命令、不提交推送。

## 2026-10-14 导航裁剪工具自适应停靠

- 目标：解决导航模式裁剪窗按固定右偏移悬在主视图中间的问题。
- 文件：`frontend/src/composables/useClipDockPlacement.ts`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/styles.css`、`frontend/tests/clip-dock-placement.test.mjs`、项目地图和本日志。
- 变更：测量任务详情、左侧任务列表和裁剪工具的实际边界；无详情时贴右侧，有详情且空间足够时停在其左侧，不够时回右边作为主动覆盖层。详情出现/关闭、容器尺寸改变时重新计算，不再靠固定分辨率断点。
- 验证与限制：类型检查、停靠算法回归和生产构建通过；真实浏览器不同分辨率视觉仍需验收。不改导航或地图数据。

## 2026-10-14 PCT 裁剪后任务打点按可见图层选层

- 目标：防止隐藏或裁剪掉的 PCT 楼层继续抢占任务点高度。
- 文件：`frontend/src/lib/scene/pctPreviewLayer.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/api/client.ts`、`backend/app/services/pct_map_preview.py`、`backend/app/api/routes.py`、对应前后端测试、`docs/PCT_MAP_PREVIEW.md`、项目地图和本日志。
- 变更：按当前点云/占据/渲染模式拾取可见样本并携带层索引，再查询后端该层原始格点的精确机体高度；已加载地图但未命中可见点时阻止创建点位并提示，未加载地图仍保留手动 Z 路径。原始 pickle 和导航端地图不变。
- 验证与限制：PCT 前后端单测、前端类型检查与生产构建通过；现场多楼层大地图点击性能与 ROS 联调尚未验证。本次不改外部 ROS 项目、不提交推送。
## 2026-10-14 PCT 生成器内置到当前后端

- 目标：移除 PCT 源码路径、导航工程生成入口及 CUDA Python 的前端配置，生成过程不再调用 `ros_loc_nav`。
- 文件：`backend/app/services/pct_cuda/{tomogram.py,kernels.py,LICENSE,README.md,__init__.py}`、`backend/app/services/pct_tomogram_worker.py`、`backend/app/services/pct_tomogram_jobs.py`、`backend/app/catalog.py`、`frontend/src/pages/MappingPage.vue`、`tests/test_pct_tomogram_jobs.py`、`docs/PCT_GENERATION.md`、项目地图和本日志。
- 变更：复制原版 CUDA 核心并保留 GPLv2 许可；当前后端自己的独立进程读取 PCD、生成五通道 pickle、核对输入快照和原子写入；PCD 切片页面只保留输入输出、算法参数与覆盖操作。原版内核仅做包内导入适配。
- 验证与限制：任务/预览共 8 个测试、前端类型检查和生产构建通过，真实 CUDA 出图尚未验证。当前开发后端没有 Open3D/CuPy，独立 Windows 发行包未内置 CUDA 工作进程；发布前需核对 GPLv2 与根目录 MIT 的分发义务。

## 2026-10-15 实时 PGM 建图端迁移交接文档

- 目标：为后续定位导航/建图 Agent 整理现有前端 2D 射线栅格实现、无预设边界的建图端方案、可选录包及未来回环重建接口。
- 文件：`docs/REALTIME_PGM_MAPPING_HANDOFF.md`、本记录。
- 已确认：用户确认当前建图 world 与导航 map 数值对齐；只读核对外部 `ros_loc_nav` 的独立 Super-LIO 建图入口、配置和主处理链，未见回环检测或位姿图优化。现有 `record_raw_frames` 是采样保存配对点云/原点，不是完整 rosbag。
- 风险与验证：仅文档变更；未修改外部 ROS 项目或 Super-LIO，未运行 Ubuntu ROS 构建、实机建图、录包重放或大地图测试。建议的栅格话题、录包开关、稀疏分块与版本切换尚未实现。

## 2026-10-15 PCD 网格切片算法交接文档

- 目标：为后续建图端接入整理现有 PCD 切片的准确算法、格式、参数生效范围与验收边界，不混入同页其他功能。
- 文件：`docs/PCD_TILE_HANDOFF.md`、本记录。
- 已确认：C++ 按全局 XY 网格 `floor(coord/tile_size)` 单归属切片，Z 原样保留；metadata 为切片文件名到 XY 起点映射。`overlap` 和 `zip_output` 虽暴露给页面/CLI，但切片核心未使用；输入其他字段会丢弃，输出 intensity 固定 0；当前 `std::map` 保留所有点后再写盘。
- 风险与验证：仅只读源码分析和文档修改，未更改算法、未修改外部建图工程，未构建或执行大点云；历史烟测只验证文件产生，不验证重叠、压缩与完整格式语义。

## 2026-10-15 建图端实时栅格与停图切片接口实施

- 目标：按两份交接文档在外部 ros_loc_nav 完成建图端数据链，供后续前端/网关接入；本仓库前端业务代码未修改。
- 外部实现：`G:/ros_proj/ros_loc_nav/src/ros_func/docs/SUPERLIO_REALTIME_MAPPING.md` 为实际接口说明；默认 `maps/<session_id>`，C++ 稀疏射线栅格发布 `/superlio/mapping/occupancy_grid`（map，Reliable/Transient Local，1 Hz），点云和里程仍为 world，记录用户确认的数值对齐。
- 启动/停止：`start_superlio_mapping_container.sh` 每次可传 session_name/grid_enable/record_bag/generate_tiles/tile_size/tile_format/switch_current_map；实时栅格与停图切片默认开，录包和地图切换默认关。完整 PCD 保存及组件退出后独立用 PCL 切片，之后才允许激活。
- 控制：`/superlio/mapping/save_grid`、`reset_grid` 为 Trigger；`bash manage_mapping_map.sh status|activate --session ...` 返回 JSON，activate 支持 --check-only，仅替换 maps/map 软链接且拒绝覆盖真实目录。status 的 accessed_session_dir/current_link/is_current_map 按实际挂载判断。
- 前端注意：按 OccupancyGrid 完整尺寸/原点替换实时图，处理零尺寸重置；与离线编辑副本分开。根 map.yaml 引用版本化 raster/<version>/map.pgm，不能假设根 map.pgm 存在。ROS 节点停止后以 session.json 的 complete/deployment_ready 与实际链接状态为准；尚未实现本仓库订阅迁移或 HTTP/SSH 网关编排。
- 验证：纯 C++ 几何回归、12 组前端算法合成扫描共 555099 格对照、17 项会话回归、4 项模拟 Docker 启动接口和 Bash/Python/YAML/XML 静态检查通过。Ubuntu ROS/PCL 编译、实机 DDS、Docker 保存、完整录包重放、大图内存和 NDT/PCT 消费均尚未验证；未提交推送。

## 2026-10-15 前端接入建图端实时栅格可视化

- 目标：依据 `ros_func/docs/SUPERLIO_REALTIME_MAPPING.md` 将前端独立 Super-LIO 预设接入权威 `OccupancyGrid` 与状态 JSON，保留原有三维点云、轨迹、位姿及其他算法的浏览器射线选项。
- 文件：`frontend/src/lib/mapping/model.ts`、`occupancyPreview.ts`、`occupancyPreview.worker.ts`、`frontend/src/composables/useMapping.ts`、`frontend/src/lib/scene/mappingLayer.ts`、`frontend/src/components/MappingWorkspace.vue`、`frontend/tests/mapping-occupancy-preview.test.mjs`、`frontend/tests/mapping.test.mjs`、`docs/MAPPING_WORKSPACE.md`、项目地图和本记录。
- 变更：按快照宽高、分辨率和原点替换显示，支持零尺寸清屏、会话状态/重置提示与会话切换防混图；大图后台解码并以有限预算仅做显示抽样。权威 PGM/YAML 由建图端保存，浏览器不导出抽样图；离线栅格编辑和普通建图算法本地射线链保留。
- 验证与限制：前端类型检查、生产构建、现有建图测试及新增栅格解码/抽样测试通过。Windows 未连接真实 Ubuntu ROS 节点，rosbridge 大图吞吐、状态/快照时序、QoS 晚加入行为和视觉性能尚未验证；没有修改 `ros_loc_nav`，也未执行 ROS 控制或推送。

## 2026-10-15 PCT 层析点云外观配置

- 目标：允许导航页对已加载 pickle 的抽样点云设置点大小及分类颜色，并明确绿色和红色的来源与含义。
- 文件：`frontend/src/lib/scene/pctPreviewLayer.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/tests/pct-preview-layer.test.mjs`、`docs/PCT_MAP_PREVIEW.md`、本记录。
- 变更：新增折叠外观配置，地表、阻塞、可通行机体位置、顶面分别可改色；点大小即时作用于点云材质，颜色同步点云与抽样 voxel，偏好保存在浏览器本地。红色分类仍由原始 cost 与阈值决定，不影响后端全量缓存或导航算法。
- 验证与限制：前端类型检查、生产构建及图层测试通过；未在实机 pickle 或现场浏览器中验证视觉效果。未修改外部 `ros_loc_nav`，未推送。

## 2026-10-16 PCT pickle 数值标量兼容

- 目标：修复加载真实层析缓存时报 `numpy.core.multiarray.scalar` 不在受限反序列化白名单的问题。
- 文件：`backend/app/services/pct_map_preview.py`、`tests/test_pct_map_preview.py`、`docs/PCT_MAP_PREVIEW.md`、本记录。
- 变更：将 NumPy 1/2 的 scalar 构造入口映射到仅接受浮点／整数 dtype 与匹配长度原始字节的恢复函数；继续拒绝 object dtype 和任意其他全局对象。地图形状、frame、参数校验保持原样。
- 验证与限制：`python -m unittest discover -s tests -p test_pct_map_preview.py -v` 通过 5 项。用户现场 pickle 未提供，尚未验证实际文件是否包含其他未支持的构造形式；不应因此放宽到任意 pickle。

## 2026-10-19 PCT 目标高度参考修正

- 目标：消除 PCT 地图点先加机高、导航端按地面目标再加机高的重复转换，并说明实际逐点下发消息。
- 文件：`frontend/src/lib/navigationTasks.ts`、`frontend/src/lib/navigationRunner.ts`、`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/components/NavigationTasks.vue`、`frontend/tests/navigation-tasks.test.mjs`、`frontend/tests/navigation-runner.test.mjs`、`frontend/tests/ros-navigation-transport.test.mjs`、`docs/NAVIGATION_TASKS.md`、`docs/PCT_MAP_PREVIEW.md`、项目地图和本记录。
- 变更：PCT 查格点保存 ground Z 与参考，body TF 取点保存 body Z；旧无标记点维持原数值并补 body；前端请求显式携带 `pose.height_reference`，不加减 Z，Nav2 请求不变。无 pickle 回退点及插值点标为待核对；点位编辑可选参考并逐点确认，未确认时拒绝发送，运行中修改当前点也不先取消旧目标。
- 验证与限制：前端类型检查、生产构建、导航任务／执行器／ROS 协议测试通过。未向真实 ROS 发布合成目标，现场 PCT 新协议部署、机高配置、起点代价及规划成功仍需实机确认；未修改外部 `ros_loc_nav`，未推送。


## 2026-10-19 建图可视化地表修补

- 目标：将人工实测地表延展与四角补全加入 ros_platform 建图，不加入 tiles、PCT、PGM 后续联动，不修改 ros_loc_nav。
- 文件：新增 `SurfaceRepairPanel.vue`、`services/surface_repair.py`、`mapping_edit_cli/surface_repair.hpp`、`docs/SURFACE_REPAIR.md`、Python 和浏览器修补回归；修改 `MappingWorkspace.vue`、`NavigationWorkspace.vue`、`useMapping.ts`、mapping 的 model/cloud/offlineClient、scene/mappingLayer、mapping_offline.py、mapping_edit_cli/main.cpp、建图文档及项目地图。
- 变更：完整点云 CPU 拟合和四角插值、参考选区＋高度范围、显式凸边界和排除区、XYZ 顶点编辑、线框／补点独立着色、JSON 方案保存加载、预览确认及撤销。保留有效 XYZ 并追加补点；延续现有 XYZ-only 导出，不覆盖输入文件。前后端二进制预览协议新增补点样本尾段，需同步更新。
- 验证：MSVC Release mapping_edit_cli 编译、前端类型检查及生产构建通过；11 项 Python 离线测试通过，既有 mapping／mapping-source／mapping-sample 前端回归通过；Edge 浏览器验证拟合新增 2160 点、应用与撤销、鼠标四角圈选、编辑顶点 Z、取消预览且无页面异常。真实大地图、Ubuntu 与实机效果尚未验证。未提交或推送。

## 2026-10-19 PCT pickle 预览抽样预算配置

- 目标：公开 pickle 预览点云与占据网格的抽样预算，沿用离线地图参数区视觉样式。
- 文件：`backend/app/services/pct_map_preview.py`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/lib/scene/pctPreviewLayer.ts`、相关前后端测试、`docs/PCT_MAP_PREVIEW.md`、项目地图和本记录。
- 变更：每类图层最大点数默认 10 万、界面可设 1000～30 万，后端上限 30 万；占据 voxel 默认 10 万、界面可设 1000～20 万。设置保存在当前浏览器并于重新加载 pickle 时生效。全量格、查格和导航输入不变。
- 验证与限制：前端类型检查、生产构建、PCT 图层测试及 Python 6 项缓存测试通过。高预算的大型真实 pickle、浏览器内存和现场渲染性能尚未验证；未修改外部导航工程，未提交或推送。

## 2026-10-19 PCT 预览四类多选显示

- 目标：将普通地表和高代价地表分开显示，连同可通行位置、顶面提供四个独立开关。
- 文件：`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/lib/scene/pctPreviewLayer.ts`、`frontend/tests/pct-preview-layer.test.mjs`、`docs/PCT_MAP_PREVIEW.md`、项目地图和本记录。
- 变更：前端按缓存代价阈值区分同一 ground 样本的普通／高代价类别；开关同步控制点云几何、占据 voxel、渲染与打点候选，不改变后端 pickle、精确查格和导航代价。
- 验证与限制：前端类型检查、生产构建与 PCT 图层测试通过；未在现场大地图浏览器中验收。

## 2026-10-19 导航地图预览加载进度与取消

- 目标：解释并提高 PCT 预览 30 万点限制，PCT pickle 和导航离线 PCD 均提供可观察进度与取消小窗。
- 文件：新增 `backend/app/services/nav_preview_jobs.py`、`frontend/src/lib/navPreviewLoader.ts`、`tests/test_nav_preview_jobs.py`；修改 `backend/app/api/routes.py`、`backend/app/services/pct_map_preview.py`、`backend/app/services/nav_offline_map.py`、`cpp/src/nav_pcd_preview_cli/main.cpp`、`frontend/src/api/client.ts`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/pages/NavigationWorkspace.vue`、`tests/test_platform.py`、PCT 缓存测试、PCT 文档和项目地图。
- 变更：PCT 每类抽样上限从 30 万提升至 100 万，保留浏览器内存保护；后台任务分段报告 pickle 校验/抽样及 C++ PCD 实际扫描点数，前端可取消。PCT 在三个二进制图层传输完成后才激活查格会话；离线 PCD 在传输后才激活射线缓存。取消／失败不替换现有主视图和旧射线缓存。旧同步接口保留；原生 Android 文件接口仅阶段提示、取消后不挂载结果。
- 验证与限制：前端类型检查和构建、MSVC nav_pcd_preview_cli 编译、PCT 与后台任务测试以及 HTTP 路由回归通过；高预算现场 pickle、局域网慢速传输与 Android 原生解析取消尚未实测。pickle 反序列化本身无法实时中断，取消在读取完成后的检查点生效；未修改外部导航工程，未提交或推送。

## 2026-10-20 建图点云处理坐标裁剪隐藏

- 目标：建图点云处理复用定位／导航六向坐标裁剪；隐藏点不进入处理算法，但应用后仍保留原始 XYZ。
- 文件：`Nav3DViewer.vue`、`MappingWorkspace.vue`、`NavigationWorkspace.vue`、`useMapping.ts`、mapping model/cloud/worker/scene、`mapping_offline.py`、建图与项目地图文档、`mapping.test.mjs`、新增 `test_mapping_clip.py`。
- 变更：建图编辑分类显示裁剪工具，按可见范围预览；浏览器 Worker 和后端完整点云均先隔离可见点，只对其滤波／修补，再合并未修改的隐藏点。重置裁剪可重新显示隐藏区，确认应用与撤销遵循现有阶段历史；二维栅格与轨迹不受影响。
- 验证与限制：前端类型检查、生产构建、建图单测通过；后端用现有 C++ CLI 的真实三阶段处理测试通过 2 项，地表修补既有 6 项回归通过。大点云窄范围抽样可能显示稀疏，真实设备与超大 PCD 性能尚未验证；后端处理需要额外临时磁盘空间。未修改外部 `ros_loc_nav`，未推送。

## 2026-10-20 地表修补改为可见点云三维拾取

- 目标：避免屏幕多边形加手填高度误选楼层，让参考面和边界来自当前可见点云的真实点位。
- 文件：`SurfaceRepairPanel.vue`、`MappingWorkspace.vue`、`Nav3DViewer.vue`、`NavigationWorkspace.vue`、mapping model/scene、`backend/app/services/surface_repair.py`、`cpp/src/mapping_edit_cli/{main.cpp,surface_repair.hpp}`、修补测试与隔离页、`docs/SURFACE_REPAIR.md`、项目地图和本记录。
- 变更：修补选区进入点云拾取模式，点击显示点记录 XYZ，未命中给出提示；后端按每个参考点的三维邻域筛全量点，再拟合平面。移除新界面的投影高度和参考 Z 上下限，保留四角模式顶点 Z 编辑以及旧 API 的屏幕选区兼容。
- 验证与限制：C++ Release 构建、前端类型检查和生产构建、建图单测、7 项后端修补测试通过；浏览器隔离回归因当前环境缺少 Playwright 包尚未执行，真实大点云与多层现场拾取尚未验证。没有修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 地表参考点直选与离线预览渐增

- 目标：让参考面直接由离线 PCD 显示的真实 XYZ 点拾取，支持单点局部拟合；离线显示预算参照导航地图提高并允许暂停逐批显示。
- 文件：`SurfaceRepairPanel.vue`、`MappingWorkspace.vue`、`Nav3DViewer.vue`、`NavigationWorkspace.vue`、`useMapping.ts`、`mapping_offline.py`、`surface_repair.py`、`mapping_edit_cli/{main.cpp,surface_repair.hpp}`、前后端修补测试、`docs/{SURFACE_REPAIR,MAPPING_WORKSPACE}.md`、项目地图和本记录。
- 变更：参考点模式不绘制多边形，可选 1～16 个原 PCD 样本点，点标记吸附到命中的真实 XYZ；C++ 从完整 PCD 的三维邻域拟合。离线显示预算上限 30 万提高至 100 万，后端一次抽样后主视图逐批显示，暂停保留当前点数，继续后增加；原始点、算法输入和导出不受显示预算影响。
- 验证与限制：C++ Release 构建、前端类型检查与生产构建、建图单测、修补 8 项及裁剪/预算 4 项 Python 测试通过；现场浏览器交互待验。暂停只冻结可见点数，后端已开始的 PCD 扫描仍会完成；超大文件和多层场景性能尚未实测。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 离线 PCD 改为视野完整点加载

- 目标：按当前相机视野加载区域内全部原始点，不动态降采样；接近或超过点数保护阈值时明确告警。
- 文件：`cpp/src/mapping_edit_cli/main.cpp`、`backend/app/services/mapping_offline.py`、`backend/app/api/routes.py`、`frontend/src/lib/mapping/offlineClient.ts`、`frontend/src/composables/useMapping.ts`、`frontend/src/components/{Nav3DViewer,MappingWorkspace}.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`tests/test_mapping_clip.py`、`docs/{MAPPING_WORKSPACE,SURFACE_REPAIR}.md`、项目地图与本记录。
- 变更：离线导入、视角刷新与编辑预览可传真实视图投影矩阵；C++ 逐点判断视锥并计数，在 1,000～500 万点的自设阈值内返回全部点，超过阈值返回空视图与实际可见点数，不用截断云冒充完整地图。前端删除渐增显示，暂停／继续改为冻结／恢复视野刷新，80% 阈值预警。旧采样接口路径保留供未传矩阵的兼容调用与实时轻量预览。
- 验证与限制：C++ Release 构建、前端类型检查与生产构建、建图前端回归、后端裁剪与修补合计 14 项测试通过；真实 1 GB PCD 的扫描时延、实际浏览器内存/GPU 极限与现场多层点选尚未验证。点数阈值是用户可调保护值，不是可靠的硬件检测。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 地表修补顶点场景拖动

- 目标：已完成的补全边界及排除区可在三维主视图直接调整顶点，并说明参考地表点与补全边界的不同职责。
- 文件：`frontend/src/lib/scene/mappingLayer.ts`、`frontend/src/components/{Nav3DViewer,SurfaceRepairPanel,MappingWorkspace}.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`docs/SURFACE_REPAIR.md`、项目地图与本记录。
- 变更：场景增加独立可拾取的青色边界／红色排除区顶点；指针拖动在当前顶点 Z 平面更新 XY，线框及面板坐标实时同步，草稿改变不会重新上传完整点云。修补说明明确“参考点决定拟合地表，边界决定补全范围”；四角模式仍可在面板中精确调整 Z。拖动不会直接修改 PCD，须预览后确认应用。
- 验证与限制：前端类型检查与生产构建通过；实际浏览器拖动、触屏及大点云渲染流畅度尚未验证。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 地表修补顶点改为选中后坐标轴平移

- 目标：取消按住顶点直接拖动，改为单击顶点后显示可拖动的平移坐标轴。
- 文件：`frontend/src/lib/scene/combinedPoseControls.ts`、`frontend/src/lib/mapping/model.ts`、`frontend/src/components/{Nav3DViewer,SurfaceRepairPanel}.vue`、`docs/SURFACE_REPAIR.md`、项目地图与本记录。
- 变更：复用已有平移控件的指针仲裁；点击青色边界或红色排除区顶点选中，拟合与排除区显示 X/Y 平移轴，四角边界同时显示 Z 轴，隐藏中心／平面自由移动手柄。坐标轴移动实时更新修补草稿与数值表单，空白点击或离开编辑状态清除选中，旋转环不参与修补顶点。原始 PCD 仍只在预览确认后改变。
- 验证与限制：前端类型检查和生产构建通过；真实浏览器鼠标/触屏手柄操作尚未验证。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 当前工作版提交与推送

- 目标：将本轮建图、PCT 层析、导航交互及地表修补的功能代码、文档和测试整理为一个可追溯版本。
- 文件：本轮变更的 `backend/`、`cpp/`、`frontend/`、`docs/` 及 `.agents/` 文件；仅供视觉验收的 `design-qa.md` 留在本地。
- 验证与限制：前端类型检查、生产构建、建图与导航执行回归、29 项后端定向测试通过。真实 ROS 设备、超大点云及浏览器坐标轴手柄交互尚未验证。PCT CUDA 原算法保留 GPLv2 许可，整体分发前须核对许可义务。

## 2026-10-20 离线 PCD 取消动态加载与点数上限

- 目标：离线点云不随视角重载，不再按最大点数截断或拒绝显示；资源不足时直接报错。
- 文件：`cpp/src/mapping_edit_cli/main.cpp`、`backend/app/services/mapping_offline.py`、`backend/app/api/routes.py`、`frontend/src/{composables/useMapping.ts,lib/mapping/{offlineClient.ts,mapping.worker.ts},components/MappingWorkspace.vue}`、`tests/test_mapping_clip.py`、`docs/{MAPPING_WORKSPACE,SURFACE_REPAIR}.md`、项目地图与本记录。
- 变更：C++ 新增流式完整 XYZ 输出模式；离线导入、归档结束及编辑预览都一次返回完整阶段数据。删除相机变化重扫、暂停刷新、点数阈值及浏览器压缩 PCD 的 100 万点限制；离线上传不再设 8 GB 硬上限。实时浏览器预览及实时归档的独立资源限制不变。
- 验证与限制：C++ Release 构建、前端类型检查、建图前端回归及 20 项后端定向测试通过。大 PCD 的浏览器内存、GPU 和后端响应峰值尚未实测；进程遭系统终止时无法保证页面收到可读错误。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-20 离线点云增加仅显示降采样

- 目标：可配置离线点云显示密度，同时保证所有实际点云处理落在完整原始编辑阶段。
- 文件：`cpp/src/mapping_edit_cli/main.cpp`、`backend/app/services/mapping_offline.py`、`frontend/src/{composables/useMapping.ts,components/MappingWorkspace.vue,lib/mapping/{offlineClient.ts,mapping.worker.ts,sample.ts}}`、前后端建图测试、`docs/{MAPPING_WORKSPACE,SURFACE_REPAIR}.md`、项目地图与本记录。
- 变更：新增可关闭的显示体素尺寸配置（默认关闭）；C++ 每格保留一个真实原始点，元数据仍报告完整点数；浏览器解析的压缩 PCD 只对渲染数组执行同样的首点采样。滤波、裁剪、修补与导出使用完整 PCD／Worker 源数组。加载后手动应用显示设置，不跟随相机动态刷新；配置保存在当前浏览器。
- 验证与限制：C++ Release 构建、前端类型检查与生产构建、建图前端回归和 21 项后端定向测试通过。显示降采样可能减少可直接拾取的参考点，必要时缩小体素或关闭；真实超大地图和实机交互尚未验证。未修改外部 `ros_loc_nav`，未提交或推送。
## 2026-10-21 PCT 代价与离线点云渐变显示

- 目标：使 PCT 普通／高代价地表各自按原始代价加深；建图离线点云按稳健平均高度渐变；降低并开放平台离线 PCD 分层增强对比度。
- 文件：`frontend/src/lib/scene/{pctPreviewLayer,mappingLayer}.ts`、`frontend/src/lib/mapping/model.ts`、`frontend/src/composables/{useMapping,useNavigationController}.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/App.vue`、`backend/app/catalog.py`、相关前端测试、`docs/{PCT_MAP_PREVIEW,MAPPING_WORKSPACE}.md`、项目地图和本记录。
- 变更：PCT 保持原阈值分类，仅按代价调节基色明度；建图离线预览按截尾均值和分位高度计算 GPU 顶点颜色；平台离线地图新增 `offline_map_layer_contrast`（默认 0.45，范围 0～1.5），分层范围由最高点改为 95% 分位点，现有话题分层增强仍保留默认强度 1。
- 验证与限制：前端类型检查、生产构建、PCT／离线高度渐变单测及建图基础回归通过；实机／超大地图视觉验收尚未验证。此次均只调整浏览器预览，不修改点云、pickle 或导航判定；未修改外部 `ros_loc_nav`，未提交或推送。
## 2026-10-21 建图工作台接入全量 PCT pickle 分类编辑

- 目标：沿用离线 PCD 的预览／处理／撤销交互，新增 PCT 全量导入、分类显示与按类别和层索引处理，确保高代价区新增点仍保留高代价属性。
- 文件：`backend/app/services/mapping_pct.py`、`backend/app/api/routes.py`、`backend/app/main.py`、`frontend/src/lib/mapping/{pctClient,model}.ts`、`frontend/src/lib/scene/mappingLayer.ts`、`frontend/src/composables/useMapping.ts`、`frontend/src/components/{MappingWorkspace,SurfaceRepairPanel}.vue`、`frontend/src/pages/NavigationWorkspace.vue`、`tests/test_mapping_pct.py`、`frontend/tests/mapping-pct-client.test.mjs`、`docs/{MAPPING_PCT_EDIT,MAPPING_WORKSPACE}.md`、项目地图与本记录。
- 变更：后端磁盘阶段持有完整五通道栅格；前端体素抽样仅影响预览；处理目标为单一类别与层，调用既有 C++ 滤波，落格时阻止覆盖其他地表类别，高代价补点赋予高代价；导出完整 pickle 并更新来源指纹和代价差分通道。
- 验证与限制：前端类型检查／生产构建、分类协议与建图基础前端测试、4 项后端分类回写测试及既有 PCD/PCT 回归通过。大 pickle 的峰值内存／磁盘、浏览器主视图、真实导航端读取尚未验证；可通行机体为派生类别，删除会把对应地表标为不可通行。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-21 PCT 分类处理去掉层索引选择

- 目标：点云处理只选择类别，不要求用户判断 PCT 层索引。
- 文件：`backend/app/services/mapping_pct.py`、`backend/app/api/routes.py`、`frontend/src/lib/mapping/{pctClient,model}.ts`、`frontend/src/lib/scene/mappingLayer.ts`、`frontend/src/composables/useMapping.ts`、`frontend/src/components/{MappingWorkspace,SurfaceRepairPanel}.vue`、`tests/test_mapping_pct.py`、`docs/{MAPPING_PCT_EDIT,MAPPING_WORKSPACE}.md`、项目地图与本记录。
- 变更：后端对所选类别按原层逐层调用点云处理，并将结果回写各自原层；空层跳过，任一层失败则不发布新预览。前端移除层索引控件、请求字段和拾取过滤，仍保留底层层号用于原层回写与地图结构。
- 验证与限制：后端分类与相关回归共 20 项、前端类型检查、生产构建与分类协议测试通过；真实多层大地图的性能和地表修补效果尚未在实机验证。未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-21 修复 PCT 处理跨类别落格失败

- 目标：避免体素质心落入其他地表类别导致 PCT 预览直接失败，同时保护原有类别数据。
- 文件：`cpp/src/mapping_edit_cli/main.cpp`、`backend/app/services/mapping_pct.py`、`frontend/src/lib/mapping/pctClient.ts`、`frontend/src/composables/useMapping.ts`、前后端分类测试、`docs/MAPPING_PCT_EDIT.md`、项目地图与本记录。
- 变更：C++ 体素滤波增加仅供 PCT 使用的 `--voxel-original 1` 参数，返回体素内真实源点而非质心，普通 PCD 仍保留质心算法。其他处理生成的冲突点跳过并回报数量，不覆盖其他类别；若结果全部冲突仍拒绝预览。预览／撤销时同步管理冲突提示状态。
- 验证与限制：C++ Release 定向构建、后端相关 22 项测试、前端类型检查与分类协议测试通过；大地图和实际地表修补尚未实机验证。后端运行环境须使用重新构建的 `mapping_edit_cli`；未修改外部 `ros_loc_nav`，未提交或推送。

## 2026-10-21 导航点位 1 后续路线只读诊断

- 目标：检查点位 1 完成后，新路线是否已被导航端接收。
- 修改文件：仅追加本任务记录，未修改业务代码或配置；项目地图无需更新。
- 已确认：只读连接配置的 ws://10.10.15.3:9090，连续观察约 10 秒；/nav_status 保持 code=6、GOAL_REACHED、point_index=1、point_name=点位 1、request_completed=true、goal_active=false、request_sent=false，目标编号 7b35687a-fb87-4114-828a-4d797171432f 未变化；nav_ready=true，/nav_ndt_status=1。观察期未收到新目标请求或路径消息。
- 结论与限制：导航端仍保留点位 1 完成状态，未观察到后续目标被接收；无法据此判断历史上是否曾发送但被拒绝。浏览器工具未接入用户现有标签页，前端队列、到点指令、等待时间及暂停状态尚未验证；未发送目标或控制指令。

## 2026-10-21 PCT 3D 逐点派发链路检查与轮次结算修复

- 目标：直接核查 PCT 任务启动、编号确认、到点反馈、就绪等待与后续点下发。
- 修改文件：`frontend/src/lib/navigationRunner.ts`、`frontend/tests/ros-navigation-transport.test.mjs`、`docs/NAVIGATION_TASKS.md`、本任务记录。
- 已确认并修复：dispatch 原先先检查 PCT 派发就绪，再判断是否还有点位；最后一点已完成但 nav_ready=false 时误停 awaiting_ready。新增回归先复现失败，再将轮次结算移至派发门禁之前。实际发送下一目标的就绪校验不变。
- 定向验证：点位 1 完成时立即就绪、先未就绪后保持原编号 GOAL_REACHED 恢复就绪，均只发送一个新编号的点位 2；重复旧反馈不重复发送。最终点与单点任务到点时即使 nav_ready=false 仍正确完成。
- 验证结果：navigation-runner、ros-navigation-transport、pct-navigation-status 回归、前端类型检查与生产构建通过；构建存在既有大分块提示。
- 限制：以上派发测试使用隔离消息源；现场原页面队列、到点指令与暂停状态尚未验证，不能认定结算问题就是现场多点任务停住的根因。未发送现场移动或控制指令，未刷新用户页面，未提交或推送。项目地图无需调整，模块职责和协议保持不变。

## 2026-10-22 PCT 地图打点向下查询 pickle 地面

- 目标：PCT 3D 地图打点用点击位置沿 map 负 Z 查完整 pickle 地面，避免零高度回退及固定样本层号。
- 修改文件：`backend/app/services/pct_map_preview.py`、`backend/app/api/routes.py`、`frontend/src/api/client.ts`、`frontend/src/components/Nav3DViewer.vue`、`frontend/src/components/NavigationTasks.vue`、`tests/test_pct_map_preview.py`、`docs/PCT_MAP_PREVIEW.md`、`docs/NAVIGATION_TASKS.md`、`.agents/PROJECT_OVERVIEW.md`、本记录。
- 变更：新增同 XY 格全层向下查询，以可见未裁剪样本真实 XYZ 为起点，取不高于起点的最近有限地面高度，保存 ground；允许 1e-5 米浮点误差，不加机高。不加载 pickle、未命中样本、超出地图、下方无地面均不创建地图点；真实 body 取点和手工绝对 Z 编辑保留。接口 /cell 新增可选 z，旧 layer 请求兼容。
- 验证：7 项 pickle 服务测试通过，覆盖负高度、多层无序、稀疏预览、无下方地面及非法输入；接口分支冒烟确认新 XYZ 与旧 layer 请求各走对应路径；PCT 显示裁剪与 ROS 导航传输回归、前端类型检查及生产构建通过（既有大分块提示）。
- 限制：真实多层地图鼠标/触屏交互、现场运动尚未验证。向下查询使用全量 pickle，可能命中显示隐藏的下方地面，显示裁剪只限定点击起点；地面高度不保证可达性。前后端须同步更新并重启后端，未自动重启或刷新现有现场任务、未发送移动指令、未修改外部导航项目、未提交或推送。

## 2026-10-22 修复 PCT 临时阻塞或未知状态到点后不续发

- 目标：结合用户 11:10:49～11:10:59 导航端日志排查点位 1 完成后队列停住。
- 已确认：日志 11:10:52 导航端判到点并清除 SCAN 路径；实时只读 /nav_status 的 a80757ae-fbc5-43b9-a019-d526344c5d54 与日志一致，保持点位 1、GOAL_REACHED、request_completed=true、goal_active=false、request_sent=false、nav_ready=true，定位 /nav_ndt_status=1。观察期无新目标请求。
- 复现：执行器在 blocked 或 unknown 状态收到同编号 succeeded 时只记 completed，却不恢复 running；finishPoint 只在 running/executing/waiting 时推进，有到点动作也因状态门禁不执行。新增真实传输层隔离回归先得到请求数 1 而非 2 的失败，再修复。
- 修改文件：frontend/src/lib/navigationRunner.ts、frontend/tests/ros-navigation-transport.test.mjs、docs/NAVIGATION_TASKS.md、.agents/PROJECT_OVERVIEW.md、本记录。
- 变更：明确到点终态消除临时 blocked/unknown；继续遵守点位指令、等待、就绪门禁及暂停/取消意图，不自动重发未知目标。
- 验证：正常、受阻 code=5、定位丢失 code=9、未知 code=42 后直接到点，立即/延迟就绪、到点指令及旧反馈去重通过；navigation-runner、ros-navigation-transport、pct-navigation-status 回归、类型检查、生产构建通过。构建有既有大分块提示。
- 限制：现场日志缺少前端中间状态，无法证明本次现场恰好经过上述路径；此缺陷已代码复现并修复，真实机器人多点连续运动尚未验证。页面旧执行器须结束本轮后刷新再启动；未刷新现场页面、未补发或控制机器人、未提交或推送。

## 2026-12-04 定位与导航接入 ROS Gateway

- 目标：使用独立 ROS Gateway 获取定位和导航话题，并下发初始化位姿和导航指令。建图采集与归档继续使用 rosbridge。
- 修改文件：`frontend/src/lib/ros/{liveAdapter,gatewayLiveAdapter,gatewayDiscovery,navigationSource}.ts`、`frontend/src/lib/ros/gatewaySdk/`、`frontend/src/lib/rosNavigationTransport.ts`、`frontend/src/composables/{useNavigationController,useTaskNavigation,usePlatformTelemetry,useMapping}.ts`、`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/components/{Nav3DViewer,NavTopicPanelList}.vue`、`frontend/tests/{ros-gateway,ros-lifecycle}.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图及本记录。
- 变更：增加 `gateway` 数据源和独立的 HTTP(S) 管理地址，令牌按地址保存在当前页面内存。定位与导航共用网关双连接，支持已登记和授权临时订阅，ROS 发布等待网关确认，导航任务仍按业务状态话题确认。建图和 SSH 保留原连接配置。
- 验证：前端类型检查、生产构建、Gateway 模拟集成、ROS 生命周期、导航传输、逐点执行及建图回归通过。Gateway 测试区分网关发布确认与导航业务确认，并验证断线后仅恢复订阅。
- 限制：实际部署配置、真实 ROS 数据流及机器人指令尚未验证。全量运行时参数面板尚未接入 Gateway，已登记的 PCT 参数服务可供导航调用。生产构建提示大分块。

## 2026-12-04 Gateway 地址拼接与令牌保存

- 目标：Gateway 复用设备地址，管理端口和协议独立设置，并支持记住令牌。
- 修改文件：`frontend/src/pages/NavigationWorkspace.vue`、`frontend/src/composables/useNavigationController.ts`、`frontend/src/lib/ros/{endpointSettings,gatewayDiscovery}.ts`、`frontend/tests/ros-endpoint-settings.test.mjs`、`docs/NAVIGATION_TASKS.md`、项目地图及本记录。
- 变更：原完整管理地址由共用设备地址、HTTP(S) 和管理端口自动生成，默认端口 9080。旧版地址可拆分，旧主机冲突时沿用所选连接的数据源主机。用户勾选后按管理地址在当前浏览器记录令牌，取消勾选立即清理保存项。令牌存储键避开桌面版后端偏好同步。
- 验证：地址迁移、令牌持久化与地址隔离用例、Gateway 模拟集成、ROS 生命周期回归、前端类型检查及生产构建通过。
- 限制：现场网关登录和已安装发行版的浏览器交互尚未验证。

## 2026-12-10 汇总当前分支修改

- 目标：汇总当前工作区的 Gateway、建图与导航修改，提交到 `ROS_PLATFROM`。
- 范围：现有前后端及 C++ 源码、定向测试、项目地图、使用说明、视觉验收记录。本次追加任务记录，项目地图已覆盖功能变更。
- 验证：8 个前端定向测试文件、28 个后端测试、前端类型检查与生产构建通过。
- 限制：未重新进行现场 ROS 和机器人验证。

## 2026-12-10 前端布局、提示与窗口过渡

- 目标为统一工具表单与浮窗对齐，收纳静态说明与长日志，并改善面板开关和页面切换。
- 修改页面和入口包括 `frontend/src/App.vue`、`bootstrap.ts`、`pages/{NavigationWorkspace,MappingPage,ImuCalibrationPage,RelocalizationWorkspace}.vue`。PCD 两个页面在宽屏并排参数组，IMU 按起止时间、采样与 Tau 配对排版，导航设置配对显示端口与协议，窄屏修正位姿卡与任务操作栏重叠。
- 新增 `components/HelpHint.vue`、`components/LogOutput.vue`。调整同目录 GlassDrawer、DemoDock、CustomCommandPanel、MappingWorkspace、Nav3DViewer、NavigationTasks、PlatformSelect、RasterMapEditor、SurfaceRepairPanel，以及 styles.css、platform/mobile.css、composables/useToolbarPlacement.ts。问号支持悬停、聚焦、触屏，警告保留原位；追加日志只在读者位于末尾时跟随，持续任务使用已有进度值或运行状态。窗口保留退出过渡，并尊重系统减少动态效果偏好。
- 同步 README 与项目地图。新增 `frontend/tests/panel-layout.test.cjs`，更新 layout-presets、mobile-interaction 回归以等待退场并操作当前建图分类。Edge 浏览器验证工具箱跨模块导航、抽屉退出、问号、日志阅读位置、减少动画及五组桌面／手机布局；导航工作流、触屏输入和工具栏避让通过。前端类型检查与生产构建通过。
- 浏览器测试使用本机开发服务，长日志使用模拟 PCT 输出。真实设备运行中的 ROS、SSH 输出及 Android 原生 WebView 尚未验证。

## 2026-12-10 收拢说明文字与进度日志

- 建图接入与任务、数据源及底部待接收说明分别并入标题问号。MappingWorkspace、RasterMapEditor、SurfaceRepairPanel 与 useMapping 同步调整，导入、编辑和异常事件追加到独立滚动日志，空闲时不挂载底栏。实时点数、栅格数据和确认动作保留原位。
- NavigationWorkspace、NavigationTasks、Nav3DViewer、NavTopicPanelList 收起打点、坐标、录制和诊断说明；地图加载、定位控制和任务执行显示进度日志。话题录制窗口按时间正序追加，后台保存顺序不变。离线地图加载浮窗关闭后可以在对应配置中回看最近一次结果。
- MappingPage、RelocalizationWorkspace、useRelocalizationController、ImuCalibrationPage、CustomCommandPanel、PlatformLauncher 整理参数和操作提示。新增 useProgressLog，调整 LogOutput、styles.css、README 和项目地图。保留最近 160 条前端阶段记录，不修改服务端日志。
- panel-layout.test.cjs 新增截图三处提示默认收起、悬停与键盘展开、导入起始与错误连续记录、自动跟随与回看旧记录用例。前端类型检查、生产构建、五组布局、导航与触屏回归、建图计算和 Gateway 模拟测试通过。浏览器验证采用本机开发服务和隔离数据，现场 ROS 数据及 Android 原生容器尚未验证。

## 2026-12-10 工作台面板与表单对齐

- 修复用户截图中全局规划比导航任务低 10 个 CSS 像素的问题。NavigationTasks.vue 按任务列表实际顶边放置规划卡，统一标题行内边距和高度，规划标签随文字宽度显示。
- styles.css、platform/mobile.css、NavigationWorkspace.vue 统一定位、导航、建图的面板顶边与侧边距，调整桌面窄窗口的模式按钮和底部操作区。useClipDockPlacement.ts 按工具、裁剪卡与任务详情的占用空间决定规划卡能否并排。useToolbarPlacement.ts 将规划、裁剪、连接和执行状态纳入视角工具栏避让。
- MappingWorkspace.vue 让建图面板收起后的按钮保留原位。输入、下拉框和范围参数共用控件列，成组轴参数等宽。全局重定位的标题与候选、参数面板外沿对齐。项目地图已更新公共定位规则。
- layout-presets.test.cjs 和 panel-layout.test.cjs 检查外框与标题对齐、切换 Nav2/PCT、展开详情、收起建图、参数控件边界，以及重定位、PCD 地图/切片和 IMU 页面布局。Edge 八组视口和预设、触屏交互、导航执行与路线编辑、工具栏停靠、前端类型检查和生产构建通过。1440×900 视口下两张导航卡顶边均为 152px，标题中心均为 183px。Android 真机 WebView 尚未验证。

## 2026-12-17 提交并推送前端修复

- 将 12 月 10 日完成的面板对齐、标题问号、滚动日志和过渡动画随 frontend/src、frontend/tests、README.md 与 .agents 中的说明一并提交到 ROS_PLATFROM 分支。已核对项目地图和本次变更范围，验证记录见上述各项，Android 真机 WebView 尚未验证。
