# 建图工作台与 Super-LIO 接入

## 2026-10-15 建图端权威二维地图可视化接入

按 `G:/ros_proj/ros_loc_nav/src/ros_func/docs/SUPERLIO_REALTIME_MAPPING.md` 接入当前独立 Super-LIO 预设：前端仍订阅 `world` 下的 `/superlio/mapping/cloud_world`、`odom`、`path` 用于三维逐帧点云、IMU 参考点位姿及轨迹；二维图改订阅 `/superlio/mapping/occupancy_grid`（`nav_msgs/msg/OccupancyGrid`，`map` 坐标系）完整快照，并订阅 `/superlio/mapping/grid_status`（`std_msgs/msg/String`，JSON）展示会话、版本、已接收帧数、重置次数及错误。用户确认当前建图 `world` 与导航 `map` 数值对齐；这里只叠加显示，不添加 TF 或擅自改坐标。两个新话题和期望栅格 frame 可在“数据源”中配置；其他建图算法可切回浏览器射线累计。

- 新版默认由建图端逐帧累计权威栅格，浏览器 Worker 不再为该预设重复计算二维证据。每条快照按消息自带 `width/height/resolution/origin` 替换，支持非正方形、负坐标和零尺寸清屏；不沿用旧 80×80 m 固定范围。建图端的二维 `reset_count` 更新时清除旧预览，后续完整快照重新显示。若检测到不同 `session_id`，停止前端接收，要求新建任务，以免两轮三维点云混合。
- 栅格解码放在单独浏览器 Worker，支持 rosbridge 的数值数组和 base64 字节串；主视图最多约 100 万显示格，最长边不超过 2048 纹理像素。抽样只影响画面，障碍在同一抽样块内优先；栅格来源与状态分开提示。前端繁忙可以跳过中间快照，下一条仍是完整地图。浏览器输入超过 3000 万格会拒绝预览并报错，**不会声称后端地图丢失**。
- 当前界面中途进入能接收下一条完整二维快照，但三维点云仍只累计进入后的扫描，不能冒充完整 3D 地图。停图后栅格 ROS 话题不再发布，完整 PGM/YAML 应从建图端 `maps/<session>/map.yaml` 和 `raster/` 取得；此模式禁用浏览器 PGM/YAML 导出，避免把抽样预览误当权威地图。浏览器独立点云归档与建图端可选 rosbag/原生 PCD 是不同数据源。
- 浏览器直接经 rosbridge 接收完整 OccupancyGrid；极大地图的网络 JSON/base64 传输、rosbridge 延迟和 QoS 晚加入行为仍需现场验证。显示抽样不能减少上游快照传输量；若实机大图造成 WebSocket 压力，应由建图端或网关提供单独限量预览话题/传输方式，不能靠丢扫描降低权威地图质量。

实现入口：`frontend/src/composables/useMapping.ts` 管理新订阅、会话状态与视图；`frontend/src/lib/mapping/occupancyPreview.ts` 负责校验/抽样，`occupancyPreview.worker.ts` 在后台处理；`frontend/src/lib/scene/mappingLayer.ts` 渲染动态矩形栅格；`frontend/src/components/MappingWorkspace.vue` 展示来源、状态及导出边界。回归 `node tests/mapping-occupancy-preview.test.mjs`、`node tests/mapping.test.mjs`。本机类型检查/构建不等于已在 Ubuntu ROS、真实 rosbridge 和大图链路验证。

## 历史独立建图接入（2026-09-28；二维图已按上节迁移）

按用户提供的当前 `superlio_mid360_mapping.launch.py`、配置和发布源码核对说明调整；本轮没有修改或运行外部 ROS 项目，实机数据/QoS 尚未验证。默认订阅 `/superlio/mapping/cloud_world`（PointCloud2 当前帧）、`/superlio/mapping/odom`（Odometry 的 IMU 参考点位姿）、`/superlio/mapping/path`（完整累计 Path），固定坐标系 `world`。全套旧 `/superlio/raw_*` 默认话题仅在仍为 world/scan 时自动迁移，用户自定义组合不改动。

- 单帧世界点云在浏览器体素累计，后台独立归档收到的完整 XYZ；不是订阅 `global_map`，也不依赖原生 `/map`。当前建图 global_map 未初始化发布，initialpose 不是可用的建图位置重置入口。
- Path 每条消息整条替换，使用外层 header，允许各 PoseStamped 不带 header；超过 0.1 m 才更新，静止/原地旋转不更新不等同掉线。
- odom 不依赖 child_frame_id，直接显示 world 位姿轴/前向箭头，标注 IMU 参考点。建图主视图不订阅导航 map/base_link/body 的辅助 TF。robo_odom 的零外参不能证明机体中心已校准；cloud_local 需要 world→imu 变换，暂不作为世界地图输入。
- 独立提示最近点云/里程计接收状态，位姿过期标记缩小；轨迹只提示点数/尚无更新，不按静止超时报错。相机重置优先有效建图位姿，再地图中心，再 world 原点；全图取景仍针对点云范围。
- 旧版仅有开始接收之后的点云，临时后端会话不是 ROS 历史地图服务；新版仍不能补回此前全部三维扫描，但可接收建图端完整二维快照。每次节点重启必须新建接收任务，不能混合会话。
- 2026-09-28 时二维 PGM 仅由浏览器射线生成，ROS 建图端尚未发布二维图；当前独立 Super-LIO 已改为订阅建图端权威 OccupancyGrid。其他算法仍可选原浏览器射线模式。

## 历史 provider 源码核对（2026-09-23）

只读检查 `G:/ros_proj/ros_loc_nav`，未修改、编译或启动该项目。下列结论来自该副本，不假定其他 Super-LIO 分支一致。

| 用途 | Super-LIO 原生话题 | 项目 provider 重映射 | 说明 |
| --- | --- | --- | --- |
| 世界点云 | `/lio/cloud_world` | `/superlio/raw_cloud_world` | PointCloud2，world 坐标，当前帧，不是完整地图 |
| 轨迹 | `/lio/path` | `/superlio/raw_path` | Path，外层 world；移动超过约 0.1 m 追加轨迹点 |
| 扫描位姿 | `/lio/odom` | `/superlio/raw_odom` | Odometry，world 下的 IMU 位姿，与扫描使用 state.timestamp |
| 局部点云 | `/lio/cloud_local` | `/superlio/raw_cloud_local` | imu 坐标，不能直接与世界点云混用 |
| 高频位姿 | `/lio/imu/odom` | `/superlio/raw_imu_odom` | 不作为本页面默认射线原点输入 |
| 机器人位姿 | `/lio/robo/odom` | `/superlio/raw_robo_odom` | 不能在不调整外参的情况下替代 IMU 位姿 |
| 已有全局地图 | `/lio/global_map` | `/superlio/raw_global_map` | set_global_map 在重定位流程调用；不能仅凭 launch 有 remap 就认为建图节点发布此话题 |

核对文件：`src/ros_func/launch/superlio_mid360_provider.launch.py`、`src/ros_func/config/lio/superlio_mid360.yaml`、`src/Super-LIO/src/super_lio/src/ros/ROSWrapper.cpp`、`src/Super-LIO/src/super_lio/src/lio/super_lio.cpp` 与同目录 `super_lio_reloc.cpp`，以及 `src/apps/super_lio_node.cpp` 节点入口。

provider 启动 `super_lio_node`。当前配置 `lio.output.map=true`、`dense=false`；因此页面默认累计降采样后的扫描。`lio.map.save_map=false`，原生地图保存并未启用。节点退出调用 saveMap 的路径不等于可远程调用的保存服务；检查范围内未发现供本页面使用的启动/停止/保存服务。

## 使用流程（浏览器射线模式的历史说明）

1. 在平台设置配置并启用机器人 rosbridge；ROS 主机自行运行已有 Super-LIO。录包建图需在 ROS 主机回放原始 LiDAR、IMU，让 Super-LIO 重算，或回放已经录好的输出话题。网页不解析 rosbag，也不启动录包或节点。
2. 进入建图 → 接入与任务，选择项目/原生预设，或填写其他算法的 PointCloud2、Path、Odometry 话题及固定坐标系。
3. 逐帧世界点云选择“累计”；已经是完整地图的输入选择“替换”。所有消息必须已在同一固定坐标系；不做隐式 TF 转换。
4. 开始前配置体素、实时预览累计点数上限、同步容差、传感器偏移和栅格参数。默认开启“实时原始点云独立归档”：后端另连一次 rosbridge，顺序写盘同一固定坐标系的 XYZ；关闭归档时恢复原浏览器有上限的流程。任务开始后锁定数据语义。点击“开始接收”只建立订阅，不启动 ROS 算法；“结束接收”封存归档并冻结快照，不停止机器人。
5. 图层显示中开关点云、轨迹、射线栅格。离线 PCD 可关闭显示降采样以显示全部有效 XYZ，也可指定显示体素尺寸（0.001～100 m），每格仅传输一个真实原始点；相机移动不重新扫描。离线点云按显示点高度的截尾均值和 5%～95% 分位范围渐变着色，点云颜色配置作为中间色；负 Z 基线与孤立高点不会使正常高度全部同色。颜色只写 GPU 预览缓冲，不改原始 XYZ。加载后点击“应用显示设置”可重新生成显示点，不会修改完整 PCD、编辑输入或导出。实时浏览器预览仍使用独立抽样预算。切换工作模式隐藏建图图层，不混入原有离线地图或导航点位。

离线导入也支持完整 PCT pickle；显示降采样仅影响分类预览，处理时只选择类别，后端按原层逐层回写完整五通道栅格。导出仍为 pickle，不将分类信息丢失为普通 PCD。具体派生类别和落格边界见 `docs/MAPPING_PCT_EDIT.md`。
6. 结束接收后在点云处理中预览、应用，或撤销/重做；在导航地图中导出。大离线 PCD 经浏览器流式上传本机后端，原始文件与编辑阶段文件放在临时会话中；预览一次传输当前完整编辑阶段，下载 PCD 从完整阶段文件流出。离线 PCD 可清除、读取中可取消。新建任务有清空确认。刷新/离开页面前仍应导出，关闭会话会清理临时文件。

## 浏览器射线栅格的含义和限制

- 默认 0.1 m、800×800、左下角 (-40,-40)，覆盖 80×80 m；最大射线 30 m。这些是前端工作参数，不写回 Super-LIO。
- 默认障碍高度为固定世界坐标 Z=0.15～1.8 m，**不是相对机器人高度**。现场地面不在 Z=0 时必须调整。
- 默认 LiDAR 原点相对 IMU 偏移为项目配置的 (-0.011,-0.02329,0.04412) m，使用 Odometry 四元数旋转后平移到 world。其他设备/里程计参考点必须修改偏移。
- 按 ROS 时间戳匹配最近 Odometry，默认容差 0.03 s；超差不清空栅格。不使用整条 Path 猜测每帧原点；时间倒退中止当前接收，重新回放需新建任务。
- 同一帧按水平 0.25°角度分箱取高度带内最近回波，Bresenham 射线累计证据。障碍端点优先，至少两次空闲观测才显示自由；未观测区域保持未知。越界/超量程不制造边界假障碍。
- PGM 编码障碍 0、未知 205、空闲 254；内存栅格实时显示，结束后下载 PGM/YAML，不是实时写 ROS 主机磁盘。PGM 行序翻转与 YAML 左下角原点配套。
- **这是一种保守二维占据投影，不是地形可通行性分析。** 坡道、台阶、悬空、负障碍、动态障碍、多楼层、稀疏回波、运动畸变仍需现场验证和专用建图算法。累计/回环优化地图不含可靠逐帧射线，替换模式和离线 PCD 不生成虚假的自由区域。
- 点云编辑不修改原始射线证据：删掉一个点不代表射线穿过了那里。若要改变导航栅格，应重新处理原始扫描或使用后续独立栅格编辑流程，不能把已编辑 PCD 与原栅格误认为同步修改。

## 点云处理

实时预览与浏览器小文件编辑由独立 Worker 执行；完整 PCD 由本机 C++ 处理。两条路径均支持质心体素降采样、SOR（k 近邻平均距离与全局标准差阈值）、半径离群点、XYZ 框裁剪/高度直通，以及当前三维视角的屏幕多边形保留/删除。完整 PCD 的 SOR/半径过滤会先加载全部有效 XYZ 并建立精确 KD 树，按原始点顺序写出结果，不对显示抽样执行后伪称完整结果。邻居点数 1～100；半径 0.001～100 m；SOR 标准差倍数 0.01～10。主视图逐点单击圈选（至少三个顶点），点击起点或底部“完成选区”闭合，随后预览/确认。视图矩阵在完成选区时固定，镜头后方的点不会误选。浏览器最多八步撤销；后端最多三步，每一步占用额外临时磁盘空间。邻域滤波还需要约点数×16 字节的 XYZ/索引内存，SOR 另需约点数×4 字节保存距离；内存不足会报错，建议先裁剪或体素降采样。预览处理目前最长等待 15 分钟，超时不会应用结果；实际大图耗时取决于点数与分布。

建图点云处理分类现在复用定位／导航的六向坐标裁剪控件。X/Y/Z 收缩仅隐藏预览中的点，不立即更改原始点云；预览处理时，浏览器 Worker 或后端完整点云处理只对可见区执行滤波、框选及地表修补，隐藏区不参与邻域统计，处理输出再合并未修改的隐藏原始点。确认应用后重置裁剪可重新显示隐藏点，撤销仍可恢复处理前全量点云。后端需额外生成可见区、隐藏区和合并阶段文件，大文件处理期间应预留磁盘空间。该裁剪不改变建图端权威二维栅格、轨迹或原始射线证据；离线加载不会对原始点降采样，实际处理输入始终按后端全量点云计算。

交互参考 CloudCompare 的 [SOR](https://cloudcompare.org/doc/wiki/index.php?redirect=no&title=SOR_filter) 和 [Interactive Segmentation](https://cloudcompare.org/doc/wiki/index.php/Interactive_Segmentation_Tool)，并非嵌入 CloudCompare 或复刻其全部算法。当前裁剪是透视视图的二维屏幕多边形投影，沿视线深度一并选中，不是任意三维体积套索；暂不包含 ICP、法线平滑、地面分类和多地图拼接。

大文件后端支持 PCD ASCII/binary，不再按文件或点数设置人为上限；binary_compressed 仍由浏览器解析，显示体素也只改变 Worker 的渲染数组。后端不可用时直接报错，不再静默切换小文件模式。只处理、导出 XYZ，不保留 intensity、RGB、ring、逐点时间。关闭显示降采样时，导入与编辑预览传输完整点云；开启时后端按体素输出真实原始点样本，但滤波、裁剪、地表修补及导出仍读取完整编辑阶段文件。相机移动不触发重新扫描。实际仍受可用磁盘、后端与浏览器内存、GPU 能力、网络和处理时间约束，极大文件可能使浏览器或服务进程被系统终止。后端临时目录默认 `mapping_sessions/`，可用 `ROS_PLATFORM_MAPPING_TEMP_DIR` 指定；导入前建议预留至少原文件两倍磁盘空间，过滤及撤销可能继续占用空间，服务崩溃后的遗留临时目录需人工检查。实时浏览器累计默认 15 cm 体素首点代表、30 万点上限，但开启独立归档后该上限仅约束浏览器预览；完整归档保留从所配置 PointCloud2 话题收到的 XYZ。若归档断连、磁盘空间耗尽、rosbridge 上游丢消息或浏览器与后端接收边界不一致，文件仍可能不完整；**它不等同 rosbag 原始传感器记录，也不能替代 Super-LIO 原生高精度地图存档**。完整地图话题模式只保留最新一帧，逐帧扫描模式顺序累计。

## 导出及定位导航交接

### 离线二维栅格编辑

建图页“栅格编辑”分类可选择同一张地图的 PGM 与 YAML，仅支持灰度 P2/P5、8 位输出及 Nav2 `trinary` 三态模式（YAML 未指定 mode 时按 trinary）。YAML 的 `image` 必须与所选 PGM 文件名一致；保留分辨率、二维原点与偏航、negate 和占据阈值。上限为 1600 万格、单边 8192 格。文件区按 PGM/YAML 两行呈现，侧栏只管理导入、画笔、撤销/重做和导出；地图作为旋转后的 ROS XY 平面显示在三维主视图，绘制模式下用射线拾取格子。画笔可标为空闲、障碍或未知，支持 1～30 格半径、每笔撤销/重做（最多 20 笔）。主视图使用 512×512 分块纹理，纯按钮状态不重绘地图，涂绘只更新命中块；灰度像素只在内存中改动，点击导出才编码同名 PGM/YAML，不覆盖原文件、不修改建图射线证据、不发布 `/map`、不自动部署。

编辑的是二维占据状态，不是地面高度或可落脚性。尤其不能把未观测区域仅凭视觉空白涂为可通行；楼梯、坑洞、玻璃和陡坡仍需结合三维点云/高程及现场检查。离开当前定位导航工作台前应先导出，编辑状态不跨页面持久化。`scale`/`raw` 模式暂不支持，以免三态画笔破坏连续占据值语义。

- PCD：小端 binary float32 XYZ；后端大文件/归档会话导出完整当前编辑阶段，不是可见样本，供支持该格式的定位地图加载器使用。
- PGM + 同名 YAML：放在同一目录，保留 resolution、origin、三态阈值；不自动部署或切换当前导航地图。
- CSV：轨迹 XYZ，仅为路径几何，不是包含时间/姿态的 TUM 轨迹。
- JSON：输入话题、固定坐标系、偏移、栅格配置、点数/帧数/丢帧/越界指标及编辑参数；不包含完整点云或原始传感器数据，也不是 ROS 参数文件。

上线前必须检查：定位 PCD 与导航 PGM 的坐标一致（world 不会自动改成 map）、地面高度带、完整覆盖范围、未知区域、机器人 footprint/膨胀层、定位初始姿态及静态 TF。建议先在隔离环境验证定位收敛，再验证导航障碍与通行走廊。当前不提供一键发布地图，避免覆盖正在使用的地图。

## 实现与验证

- `useMapping.ts` 管理订阅/冻结/导入导出及显示预算；`lib/mapping` 定义协议、抽样、解码滤波、射线证据和 Worker；`scene/mappingLayer.ts` 只接收渲染样本；后端 `mapping_offline.py` 管理临时会话与独立 ROS 归档，`mapping_edit_cli` 复用 C++ PCDReader 扫描原始文件。两个 Mapping 组件负责分类和交互。
- 回归：`node tests/mapping-sample.test.mjs`、`python -m unittest tests.test_mapping_offline tests.test_platform`、`cmake --build cpp/build --config Release`。真实 1 GB 地图处理时间、机器狗端 rosbridge 带宽与归档完整性尚未验收。
- `node tests/mapping.test.mjs`：点云解码、大小端、行填充、滤波、坐标/时间校验、近墙遮挡、未知区、PGM 行序、PCD 字节序、YAML、失败预览和撤销重做。
- `node tests/raster-map.test.mjs`：离线 P2/P5 导入、地图元数据/反色阈值、配对校验及 PGM/YAML 导出。
- `node tests/raster-layer.test.mjs`：纹理分块、纯状态变更不重绘、单格涂绘只更新命中块、撤销全量刷新。
- 开发隔离验收：启动 `node tests/mapping-mock.cjs`，访问 Vite 的 `/tests/mapping-preview.html`，仅使用本机 9199 合成数据；测试页不进入生产构建。
- 浏览器已验证合成地图与轨迹、滤波预览/撤销、栅格统计，以及离线 PCD 导入/清除、平台风格下拉和主视图裁剪预览/取消；类型检查及生产构建通过。真实 ROS 设备、长时/百万点性能、Nav2 加载、Android 原生文件保存尚未验证。内嵌浏览器未返回下载完成事件，文件编码有单测，实际下载保存仍需目标浏览器验收。


## 可视化地表修补（2026-10-19）

“点云处理 → 地表修补”支持从离线预览点云直接点击 1～16 个真实 XYZ 参考点，再由完整 PCD 邻域拟合平面；补全边界、排除区、四角顶点编辑、青色补点预览、确认与撤销及方案 JSON 保存／加载沿用原流程。参考点不再用屏幕多边形或手填 Z 范围；只追加地表点，沿用 XYZ PCD 导出，不联动 tiles、PCT 或 PGM。需要重建 `mapping_edit_cli` 并重启后端。具体使用、限制和验证见 [SURFACE_REPAIR.md](SURFACE_REPAIR.md)。
