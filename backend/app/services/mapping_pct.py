"""功能说明：全量 PCT 栅格的分类编辑会话；显示抽样与原始 pickle 输出相互隔离。"""
from __future__ import annotations

import atexit
import math
import hashlib
import os
import pickle
import tempfile
import threading
import uuid
from pathlib import Path

import numpy as np

from app.services.mapping_offline import SESSION_ROOT, _csv, _finite_vector, _pcd_header, _run
from app.services.pct_map_preview import _NumpyMapUnpickler

CATEGORIES = ("ground", "blocked", "traversable", "ceiling")
_sessions: dict[str, "PctEditSession"] = {}
_registry = threading.Lock()


class PctEditSession:
    """用磁盘阶段保存全量五通道栅格，避免预览和撤销额外驻留整图内存。"""

    def __init__(self, directory: tempfile.TemporaryDirectory, payload: dict, threshold: float, body_height: float):
        self.directory = directory
        self.root = Path(directory.name)
        self.payload = payload
        self.threshold = threshold
        self.body_height = body_height
        self.resolution = float(payload["resolution"])
        self.center = np.asarray(payload["center"], dtype=np.float64)
        self.shape = tuple(payload["data"].shape)
        self.dtype = payload["data"].dtype
        self.current = self.root / "original.npy"
        self.preview: Path | None = None
        self.preview_conflicts = 0
        self.undo: list[Path] = []
        self.redo: list[Path] = []
        self.sequence = 0
        self.lock = threading.Lock()
        data = np.lib.format.open_memmap(self.current, mode="w+", dtype=self.dtype, shape=self.shape)
        np.copyto(data, payload.pop("data"), casting="unsafe")
        data.flush()
        del data

    def next_stage(self) -> Path:
        self.sequence += 1
        return self.root / f"stage_{self.sequence}.npy"

    def data(self) -> np.memmap:
        return np.load(self.preview or self.current, mmap_mode="r")


def _session(session_id: str) -> PctEditSession:
    with _registry:
        found = _sessions.get(session_id)
    if found is None:
        raise ValueError("PCT 编辑会话不存在或已清除")
    return found


def import_pct(path: Path, threshold: float = 20, body_height: float = 0.5) -> str:
    """仅读取受限 NumPy pickle，并验证地图结构后建立独立编辑阶段。"""
    if not path.is_file() or path.suffix.lower() not in {".pickle", ".pkl"}:
        raise ValueError("请选择 PCT .pickle 文件")
    if not math.isfinite(threshold) or threshold <= 0 or not math.isfinite(body_height) or body_height <= 0:
        raise ValueError("PCT 代价阈值或机体高度无效")
    with path.open("rb") as stream:
        payload = _NumpyMapUnpickler(stream).load()
    if not isinstance(payload, dict):
        raise ValueError("PCT 缓存根对象不是地图字典")
    data = payload.get("data")
    center = np.asarray(payload.get("center"), dtype=np.float64)
    resolution = float(payload.get("resolution", 0))
    if (not isinstance(data, np.ndarray) or data.ndim != 4 or data.shape[0] != 5 or
            min(data.shape[1:]) < 1 or data.dtype.kind != "f" or
            center.shape != (2,) or not np.isfinite(center).all() or
            not math.isfinite(resolution) or resolution <= 0 or payload.get("frame_id", "map") != "map"):
        raise ValueError("PCT 编辑需要浮点五通道缓存及有效 map 坐标系、中心和分辨率")
    SESSION_ROOT.mkdir(parents=True, exist_ok=True)
    with _registry:
        if len(_sessions) >= 4:
            raise ValueError("PCT 编辑会话已满，请先清除不用的地图")
        directory = tempfile.TemporaryDirectory(prefix="ros_pct_edit_", dir=SESSION_ROOT)
        session_id = uuid.uuid4().hex
        try:
            _sessions[session_id] = PctEditSession(directory, payload, threshold, body_height)
        except BaseException:
            directory.cleanup()
            raise
    return session_id


def remove_pct(session_id: str) -> None:
    with _registry:
        session = _sessions.pop(session_id, None)
    if session:
        with session.lock:
            session.directory.cleanup()


def _category_mask(data: np.ndarray, layer: int, category: str, threshold: float, body_height: float):
    ground = data[3, layer]
    ceiling = data[4, layer]
    raw = data[0, layer]
    valid = np.isfinite(ground) & np.isfinite(raw) & (np.where(np.isnan(ceiling), np.inf, ceiling) - ground >= body_height)
    low = valid & (raw <= threshold)
    return {"ground": low, "blocked": np.isfinite(ground) & ~low,
            "traversable": low, "ceiling": np.isfinite(ceiling)}[category]


def _coordinates(session: PctEditSession, layer: int, indices: tuple[np.ndarray, np.ndarray], height: np.ndarray):
    ix, iy = indices
    return np.column_stack((session.center[0] + (ix - session.shape[2] // 2) * session.resolution,
                            session.center[1] + (iy - session.shape[3] // 2) * session.resolution,
                            height)).astype("<f4", copy=False)


def _selected(session: PctEditSession, data: np.ndarray, layer: int, category: str):
    mask = _category_mask(data, layer, category, session.threshold, session.body_height)
    ix, iy = np.nonzero(mask)
    height = data[4, layer, ix, iy] if category == "ceiling" else data[3, layer, ix, iy]
    if category == "traversable":
        height = height + session.body_height
    return _coordinates(session, layer, (ix, iy), height), (ix, iy)


def _display_points(points: np.ndarray, voxel: float | None) -> np.ndarray:
    if voxel is None or not len(points):
        return points
    keys = np.floor(points[:, :3] / voxel).astype(np.int64)
    _, indexes = np.unique(keys, axis=0, return_index=True)
    return points[np.sort(indexes)]


def sample_pct(session_id: str, display: dict):
    """返回按类别分段的真实点样本；下采样仅改变响应，不改变编辑阶段。"""
    session = _session(session_id)
    voxel = display.get("displayVoxel")
    if voxel is not None and (isinstance(voxel, bool) or not isinstance(voxel, (int, float)) or
                              not math.isfinite(voxel) or not .001 <= voxel <= 100):
        raise ValueError("显示体素尺寸须为 0.001～100 m")
    with session.lock:
        data = session.data()
        chunks = []
        counts = {kind: 0 for kind in CATEGORIES}
        totals = {kind: 0 for kind in CATEGORIES}
        for category in CATEGORIES:
            for layer in range(session.shape[1]):
                points, indices = _selected(session, data, layer, category)
                totals[category] += len(points)
                raw_costs = data[0, layer, indices[0], indices[1]]
                costs = np.where(np.isfinite(raw_costs), raw_costs, 1e6)
                if category == "blocked":
                    costs = np.where(costs > session.threshold, costs, 1e6)
                rows = np.column_stack((points, costs)).astype("<f4", copy=False)
                displayed = _display_points(rows, voxel)
                if len(displayed):
                    tags = np.full((len(displayed), 1), layer, dtype="<f4")
                    chunks.append(np.column_stack((displayed, tags)).astype("<f4", copy=False))
                counts[category] += len(displayed)
        output = np.concatenate(chunks).astype("<f4", copy=False).tobytes() if chunks else b""
        meta = {"shape": session.shape[1:], "resolution": session.resolution,
                "center": session.center.tolist(), "cost_threshold": session.threshold,
                "body_height": session.body_height, "counts": counts, "totals": totals,
                "preview": session.preview is not None, "preview_conflicts": session.preview_conflicts,
                "undo": len(session.undo), "redo": len(session.redo)}
        return output, meta


def _pcd_points(path: Path) -> np.ndarray:
    with path.open("rb") as stream:
        for _ in range(64):
            line = stream.readline()
            if line.strip() == b"DATA binary":
                break
        else:
            raise ValueError("PCT 临时 PCD 缺少二进制数据段")
        raw = stream.read()
    if len(raw) % 12:
        raise ValueError("PCT 临时 PCD 数据长度无效")
    return np.frombuffer(raw, dtype="<f4").reshape(-1, 3)


def _filter_args(spec: dict) -> list[str]:
    kind = spec.get("kind")
    if kind == "box":
        low, high = _finite_vector(spec.get("min"), 3, "下界"), _finite_vector(spec.get("max"), 3, "上界")
        return ["--filter", kind, "--min", _csv(low), "--max", _csv(high), "--inside", "1" if spec.get("inside") is True else "0"]
    if kind == "screenPolygon":
        matrix = _finite_vector(spec.get("matrix"), 16, "投影矩阵")
        polygon = spec.get("polygon")
        if not isinstance(polygon, list) or not 3 <= len(polygon) <= 256:
            raise ValueError("屏幕多边形顶点数无效")
        vertices = [_finite_vector(point, 2, "顶点") for point in polygon]
        return ["--filter", kind, "--matrix", _csv(matrix), "--polygon", ";".join(_csv(point) for point in vertices),
                "--inside", "1" if spec.get("inside") is True else "0"]
    if kind == "voxel":
        leaf = float(spec.get("leaf", 0))
        if not math.isfinite(leaf) or not .001 <= leaf <= 100:
            raise ValueError("体素尺寸无效")
        return ["--filter", kind, "--leaf", str(leaf)]
    if kind in {"sor", "radius"}:
        neighbors = spec.get("neighbors")
        if type(neighbors) is not int or not 1 <= neighbors <= 100:
            raise ValueError("邻居点数须为 1～100 的整数")
        args = ["--filter", kind, "--neighbors", str(neighbors)]
        name, low, high = ("sigma", .01, 10) if kind == "sor" else ("radius", .001, 100)
        value = float(spec.get(name, 0))
        if not math.isfinite(value) or not low <= value <= high:
            raise ValueError(f"{name} 参数无效")
        return [*args, f"--{name}", str(value)]
    if kind == "surfaceRepair":
        from app.services.surface_repair import repair_arguments
        return repair_arguments(spec)
    raise ValueError("PCT 不支持此点云处理方式")


def _apply_result(session: PctEditSession, data: np.ndarray, layer: int, category: str,
                  selected: tuple[np.ndarray, np.ndarray], result: np.ndarray) -> int:
    """只回写当前类别和层；冲突结果点跳过并返回数量，供预览提示。"""
    ix, iy = selected
    threshold = session.threshold
    selected_linear = ix.astype(np.int64) * session.shape[3] + iy
    selected_cost = data[0, layer, ix, iy].copy()
    if category in {"ground", "blocked"}:
        data[3, layer, ix, iy] = np.nan
        data[0, layer, ix, iy] = max(threshold + 1, 100)
    elif category == "traversable":
        data[0, layer, ix, iy] = threshold + 1
    else:
        data[4, layer, ix, iy] = np.nan
    if not len(result):
        return 0
    target_x = np.rint((result[:, 0] - session.center[0]) / session.resolution).astype(np.int64) + session.shape[2] // 2
    target_y = np.rint((result[:, 1] - session.center[1]) / session.resolution).astype(np.int64) + session.shape[3] // 2
    if np.any((target_x < 0) | (target_x >= session.shape[2]) | (target_y < 0) | (target_y >= session.shape[3])):
        raise ValueError("处理结果超出原 PCT 栅格范围；请缩小处理范围")
    # 同格多个结果取最后一个；批量落格避免全量地图在 Python 中逐点循环。
    linear = target_x * session.shape[3] + target_y
    _, reverse_index = np.unique(linear[::-1], return_index=True)
    chosen = len(linear) - 1 - reverse_index
    tx, ty, z = target_x[chosen], target_y[chosen], result[chosen, 2]
    lookup = np.searchsorted(selected_linear, linear[chosen])
    matched = (lookup < len(selected_linear)) & (selected_linear[np.minimum(lookup, len(selected_linear) - 1)] == linear[chosen])
    original_cost = np.zeros(len(chosen), dtype=np.float32)
    original_cost[matched] = selected_cost[lookup[matched]]
    conflicts = np.zeros(len(chosen), dtype=bool)
    if category in {"ground", "blocked"}:
        conflicts = np.isfinite(data[3, layer, tx, ty])
    elif category == "traversable":
        conflicts = np.isfinite(data[3, layer, tx, ty]) & (data[0, layer, tx, ty] <= threshold)
    skipped = int(np.count_nonzero(conflicts))
    if skipped:
        if skipped == len(chosen):
            raise ValueError("处理结果全部命中其他地表类别，未生成预览；请缩小处理范围或体素尺寸")
        keep = ~conflicts
        tx, ty, z, matched, original_cost = (value[keep] for value in (tx, ty, z, matched, original_cost))
    if category in {"ground", "blocked"}:
        data[3, layer, tx, ty] = z
        if category == "ground":
            data[0, layer, tx, ty] = np.where(matched & np.isfinite(original_cost), original_cost, 0)
            ceiling = data[4, layer, tx, ty]
            insufficient = ~np.isfinite(ceiling) | (ceiling - z < session.body_height)
            data[4, layer, tx[insufficient], ty[insufficient]] = z[insufficient] + session.body_height + max(.05, session.resolution)
        else:
            data[0, layer, tx, ty] = np.maximum(threshold + 1, np.where(matched & np.isfinite(original_cost), original_cost, threshold + 1))
    elif category == "traversable":
        ground = z - session.body_height
        data[3, layer, tx, ty] = ground
        data[0, layer, tx, ty] = np.where(matched & np.isfinite(original_cost) & (original_cost <= threshold), original_cost, 0)
        ceiling = data[4, layer, tx, ty]
        insufficient = ~np.isfinite(ceiling) | (ceiling - ground < session.body_height)
        data[4, layer, tx[insufficient], ty[insufficient]] = ground[insufficient] + session.body_height + max(.05, session.resolution)
    else:
        data[4, layer, tx, ty] = z
    return skipped


def _refresh_cost_gradients(data: np.ndarray, layer: int) -> None:
    """生成器通道 1/2 是代价的 X/Y 中心差分；编辑通道 0 后同步重算。"""
    cost = data[0, layer]
    data[1, layer] = 0
    data[2, layer] = 0
    if cost.shape[0] > 2:
        data[1, layer, 1:-1, :] = cost[2:, :] - cost[:-2, :]
    if cost.shape[1] > 2:
        data[2, layer, :, 1:-1] = cost[:, 2:] - cost[:, :-2]


def preview_pct(session_id: str, category: str, spec: dict) -> None:
    """对所选类别的各层分别处理，全部成功后才切换预览，避免跨层混合。"""
    session = _session(session_id)
    if category not in CATEGORIES:
        raise ValueError("请选择有效的 PCT 处理类别")
    with session.lock:
        current = np.load(session.current, mmap_mode="r")
        selection = spec.get("selection")
        if selection is not None:
            low = _finite_vector(selection.get("min"), 3, "可见范围下界")
            high = _finite_vector(selection.get("max"), 3, "可见范围上界")
        args = _filter_args(spec)
        mode = "repair" if spec.get("kind") == "surfaceRepair" else "filter"
        source, output = session.root / "selected.pcd", session.root / "result.pcd"
        stage = session.next_stage()
        edited = None
        try:
            edited = np.lib.format.open_memmap(stage, mode="w+", dtype=session.dtype, shape=session.shape)
            np.copyto(edited, current)
            processed = 0
            conflicts = 0
            for layer in range(session.shape[1]):
                points, indexes = _selected(session, current, layer, category)
                if selection is not None and len(points):
                    active = np.all((points >= low) & (points <= high), axis=1)
                    points = points[active]
                    indexes = (indexes[0][active], indexes[1][active])
                if not len(points):
                    continue
                processed += 1
                try:
                    with source.open("wb") as stream:
                        stream.write(_pcd_header(len(points)))
                        stream.write(points.tobytes())
                    preserve_voxel = ["--voxel-original", "1"] if spec.get("kind") == "voxel" else []
                    _run(["--mode", mode, "--input", source, "--output", output, *args, *preserve_voxel])
                    result = _pcd_points(output)
                    if not np.isfinite(result).all():
                        raise ValueError("点云处理结果包含非有限坐标")
                finally:
                    source.unlink(missing_ok=True)
                    output.unlink(missing_ok=True)
                    Path(str(output) + ".added.bin").unlink(missing_ok=True)
                conflicts += _apply_result(session, edited, layer, category, indexes, result)
                if category != "ceiling":
                    _refresh_cost_gradients(edited, layer)
            if not processed:
                raise ValueError("当前裁剪范围内没有所选类别点")
            edited.flush()
            del edited
            edited = None
            if session.preview:
                session.preview.unlink(missing_ok=True)
            session.preview = stage
            session.preview_conflicts = conflicts
        except BaseException:
            if edited is not None:
                edited._mmap.close()
                del edited
            stage.unlink(missing_ok=True)
            raise


def edit_pct(session_id: str, action: str) -> None:
    session = _session(session_id)
    with session.lock:
        if action == "apply":
            if session.preview is None:
                raise ValueError("没有待应用的 PCT 预览")
            session.undo.append(session.current)
            session.current, session.preview = session.preview, None
            for stage in session.redo:
                stage.unlink(missing_ok=True)
            session.redo.clear()
            while len(session.undo) > 3:
                session.undo.pop(0).unlink(missing_ok=True)
        elif action == "discard":
            if session.preview:
                session.preview.unlink(missing_ok=True)
            session.preview = None
        elif action == "undo" and session.undo:
            session.redo.append(session.current)
            session.current = session.undo.pop()
            if session.preview:
                session.preview.unlink(missing_ok=True)
            session.preview = None
        elif action == "redo" and session.redo:
            session.undo.append(session.current)
            session.current = session.redo.pop()
            if session.preview:
                session.preview.unlink(missing_ok=True)
            session.preview = None
        else:
            raise ValueError("当前 PCT 编辑操作不可用")
        session.preview_conflicts = 0


def export_pct(session_id: str) -> Path:
    session = _session(session_id)
    with session.lock:
        if session.preview:
            raise ValueError("请先确认或取消处理预览")
        target = session.root / "edited.pickle"
        temporary = session.root / "edited.tmp"
        digest = hashlib.sha256()
        with session.current.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
        payload = {**session.payload, "data": np.asarray(np.load(session.current, mmap_mode="r")),
                   "original_source_fingerprint": session.payload.get("source_fingerprint", ""),
                   "source_fingerprint": f"ros_platform_pct_edit:{digest.hexdigest()}",
                   "edited_by": "ros_platform", "edit_cost_threshold": session.threshold,
                   "edit_body_height": session.body_height}
        try:
            with temporary.open("wb") as stream:
                pickle.dump(payload, stream, protocol=pickle.HIGHEST_PROTOCOL)
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
        return target


def _cleanup() -> None:
    """进程正常退出时清除未由页面显式释放的临时阶段。"""
    with _registry:
        ids = list(_sessions)
    for session_id in ids:
        remove_pct(session_id)


atexit.register(_cleanup)
