# PCD 网格切片算法交接

更新日期：2026-10-15。本文供后续建图端集成现有 PCD 切片功能时参考，**只描述 PCD 切片**，不包含同一页面的其他计算功能。本次仅整理当前 `ros_platform` 源码，未修改切片实现或外部建图工程。

## 实际实现入口

| 位置 | 职责 |
| --- | --- |
| `cpp/src/slicing/tile_splitter.cpp` | `split_tiles()`：读点、计算 XY 网格键、缓存并写出切片及 metadata；这是切片算法的主要参考实现 |
| `cpp/include/ros_tool_suite/slicing/tile_splitter.hpp` | `TileSplitOptions`、`TileSplitResult`；默认尺寸、格式及当前暴露但未生效的参数 |
| `cpp/src/mapping/pcd_reader.cpp`、`cpp/include/ros_tool_suite/mapping/pcd_reader.hpp` | 共用 PCDReader，读取文件头并逐点回调 XYZ |
| `cpp/src/pcd_tile_cli/main.cpp` | 命令行参数解析及结果输出 |
| `backend/app/services/cpp_runner.py` 的 `run_pcd_tile()` | 后端校验路径、组装 CLI、回传执行结果 |
| `backend/app/services/pcd_preview.py` 的 `preview_pcd_tile()` | 预扫描范围、点数及预计不同 XY 格数量；预览算法与实际分片路径分开 |
| `backend/app/catalog.py` 的 `pcd_tile` 定义、`frontend/src/pages/MappingPage.vue` | 页面默认值、字段展示和提交；**不能仅按页面文案判断算法能力** |
| `tests/test_platform.py` | 当前 HTTP/CLI 集成烟测，只检查产生 PCD 与 metadata，并未验证重叠或压缩语义 |

## 输入、参数及当前支持范围

输入是**单个** PCD 文件路径，输出是一个目录；`tile_size` 默认 `20.0 m`，必须大于 0；`format` 在页面可选 `ascii`/`binary`，默认为 `binary`。预扫描返回点数、XYZ 极值与预计格数，但不产生切片文件。

`PCDReader` 要求头部包含标量 `x/y/z`，类型为 float32 或 float64；实际切片读取 `DATA ascii` 或 `DATA binary`，不支持 `binary_compressed`。读出时将 XYZ 转成 float32，其他输入字段不会保留。生成切片固定为 `FIELDS x y z intensity`，其中 `intensity` **统一写 0**；输入本身即使有强度、颜色、时间、ring 等字段也不会传递。切片不做坐标变换、滤波、降采样或高度分层，Z 值仅随点写出。

当前参数实际状态：

| 参数 | 页面/CLI 接口 | 切片核心实际行为 |
| --- | --- | --- |
| `tile_size` | 传入 `--tile-size` | 生效，作为 X/Y 两方向的网格边长 |
| `format` | 传入 `--format` | `ascii` 时输出 ASCII，其他值落入 binary 分支；核心没有独立枚举校验 |
| `overlap` | 传入 `--overlap`，默认 0 | **未使用**；当前每个点只进入一个切片，不存在重叠边带 |
| `zip_output` | true 时传入 `--zip-output` | **未使用**；当前只写普通 `.pcd` 与 YAML，不生成 ZIP |

`overlap`、`zip_output` 虽在 `TileSplitOptions` 中声明且 CLI 会解析，但 `split_tiles()` 未读取它们。当前产品目录中“支持重叠区域/压缩输出”的描述不能作为现有能力保证；后续接入应明确选择“保持当前行为”或“补实现并加测试”，不要静默声称已经支持。

## 切片算法与文件格式

对每个输入点 `(x,y,z)`，以全局坐标原点 `(0,0)` 对齐网格：

```text
tile_origin_x = floor(x / tile_size) * tile_size
tile_origin_y = floor(y / tile_size) * tile_size
tile_key = (tile_origin_x, tile_origin_y)
```

这里使用数学 `floor`，负坐标向负无穷方向归格。例如尺寸 20 m 时，`x=-0.1` 属于 X 起点 `-20` 的格，`x=20.0` 属于起点 `20` 的格。**仅 X/Y 决定切片，所有 Z 层共用同一 XY 切片。**每个读取点在当前实现中只归入一个 key；没有按重叠范围复制到邻格。核心没有显式过滤 NaN/Inf，也未校验 `tile_size` 是否为有限数，迁移时应在入口补齐校验。

实现用 `std::map<(x0,y0), vector<PointRecord>>` 在内存保存所有点，再按 key 升序写出；**读取回调是分段的，不代表整体切片为常量内存流式写出**。点数大时，内存开销至少与全部点数成正比。输出文件名为 `tile_<格式化X起点>_<格式化Y起点>.pcd`，例如 `tile_-20_0.pcd`；`format_coord()` 对整数不带小数，对其他数最多输出 6 位小数并去除尾零。极小或高精度的非整数切片尺寸可能使不同网格起点格式化成同一个文件名，建图端应单独处理此边界。切片头为 PCD v0.7、`WIDTH=POINTS=本片点数`、`HEIGHT=1`、`VIEWPOINT 0 0 0 1 0 0 0`，`DATA` 为 ASCII 或 binary；binary 连续写 float32 `x,y,z,intensity`。

同目录生成 `pointcloud_data_metadata.yaml`，前两项是：

```yaml
x_resolution: 20
y_resolution: 20
tile_-20_0.pcd: [-20, 0]
tile_0_0.pcd: [0, 0]
```

后续每个条目的值是该切片的 XY 网格左下角；metadata **没有 Z 范围、坐标系字段、点数、重叠参数或文件校验和**。这些值来自代码格式，不保证可直接替代建图端已有的地图索引格式，消费端必须核对解析约定。切片数据原样沿用输入数值坐标；按用户当前项目约定，建图 `world` 与导航 `map` 数值对齐，但 PCD 文件本身没有 ROS 消息 `frame_id`，建议在建图会话元数据中记录坐标约定。

## 现有调用与输出状态

页面“预扫描”调用 `GET /api/tools/pcd_tile/preview`，它按 `floor(x/tile_size), floor(y/tile_size)` 统计不同格，**不读取重叠参数**，所以其预计数不能用于验证未来重叠功能。执行时后端启动 `pcd_tile_cli --pcd <文件> --output-dir <目录> [--tile-size …] [--overlap …] [--format …] [--zip-output]`；CLI 成功时打印 `metadata_path`、`tile_count`、`summary`，后端转换为页面结果。

当前核心直接创建输出目录并以固定文件名写出，**不清理目录中上一轮遗留切片，也没有临时目录构建后原子替换**。同名文件会覆盖，旧而本轮未产生的文件可能残留；metadata 本轮重写，只列本轮切片。建图端接入时尤其要避免复用已有输出目录后把旧文件误认作新地图。失败时也可能留下部分已写文件；不能仅以目录存在判断任务成功。

## 建图端接入时的复现与验收重点

1. 若目标是复刻现有结果，应保持 XY 起点公式、负坐标 `floor`、单点只进一片、文件名/metadata 语义和输出字段，同时明确 `overlap/zip_output` 当前未实现；不要把 XY 切片误称为 Z 向切层。
2. 以原生保存的完整世界坐标 PCD 为输入，而不是浏览器限量显示样本。若改为运行中增量切片，应保证最终索引在写盘完成后再发布，并区分“本次会话完整”与“正在生成”。
3. 至少补边界测试：`x/y` 为正负边界及恰好落线、不同 Z 但相同 XY、ASCII/binary 输出解析、非整数 `tile_size`、输入附加强度字段、空云、重跑同一输出目录、写盘失败。若实施重叠/ZIP，则补“点复制到邻片”和压缩包可解开的专项测试；旧烟测不能证明这些能力。
4. 大地图需测整体内存峰值和落盘时间。当前 `std::map` 持有全部点，直接搬到长时间在线建图进程可能影响 LIO；建议切片独立进程或在保存阶段运行，并对输出会话做隔离。改变内存策略时，用同一输入对照切片归属和 metadata。

本文件为源码行为说明，不等于上述建议已实施。当前单测未覆盖切片边界、重叠/压缩语义及大图性能；建图端环境构建与实机消费**尚未验证**。
