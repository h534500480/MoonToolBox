"""功能说明：只读加载可信 PCT 层析缓存，提供限量二进制预览和精确射线查格。"""
from __future__ import annotations

import hashlib
import io
import math
import pickle
from pathlib import Path
from typing import Callable

import numpy as np


def _restore_numeric_scalar(dtype: object, value: object):
    """仅按原始字节恢复数值标量，拒绝对象 dtype 等可能携带非地图数据的类型。"""
    if (not isinstance(dtype, np.dtype) or dtype.kind not in "fiu" or
            dtype.itemsize > 16 or not isinstance(value, bytes) or
            len(value) != dtype.itemsize):
        raise ValueError("PCT 缓存包含不受支持的 NumPy 标量")
    return np.frombuffer(value, dtype=dtype, count=1)[0]


class _NumpyMapUnpickler(pickle.Unpickler):
    """仅放行 NumPy 数组缓存需要的构造器；不把任意 pickle 当作安全上传格式。"""

    _ALLOWED = {
        ("numpy.core.multiarray", "_reconstruct"),
        ("numpy._core.multiarray", "_reconstruct"),
        ("numpy.core.numeric", "_frombuffer"),
        ("numpy._core.numeric", "_frombuffer"),
        ("numpy", "ndarray"),
        ("numpy", "dtype"),
        ("numpy.dtypes", "Float32DType"),
        ("numpy.dtypes", "Float16DType"),
        ("numpy.dtypes", "Float64DType"),
    }

    def find_class(self, module: str, name: str):
        if (module, name) in {
                ("numpy.core.multiarray", "scalar"),
                ("numpy._core.multiarray", "scalar")}:
            return _restore_numeric_scalar
        if (module, name) not in self._ALLOWED:
            raise ValueError(f"不允许的 pickle 对象：{module}.{name}")
        return super().find_class(module, name)


class PctMapPreview:
    """保留全量格数据供查询，三个显示类别各按可配置预算抽样。"""

    def __init__(self, path: str, body_height: float, cost_threshold: float = 20.0,
                 progress: Callable[[str, int], None] | None = None):
        if progress:
            progress("读取 pickle 文件", 2)
        source = Path(path).expanduser().resolve(strict=True)
        if source.suffix.lower() not in {".pickle", ".pkl"} or not source.is_file():
            raise ValueError("请选择可信来源的 PCT .pickle 文件")
        if source.stat().st_size > 2 * 1024 ** 3:
            raise ValueError("PCT 缓存超过 2 GiB，请在目标机先导出预览")
        before = source.stat()
        with source.open("rb") as stream:
            payload = _NumpyMapUnpickler(stream).load()
        if progress:
            progress("校验全量栅格", 20)
        after = source.stat()
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("层析缓存读取期间发生变化，请重新导入")
        if not isinstance(payload, dict):
            raise ValueError("PCT 缓存根对象不是地图字典")
        self.data = np.asarray(payload.get("data"))
        self.resolution = float(payload.get("resolution", 0))
        self.center = np.asarray(payload.get("center"), dtype=np.float64)
        self.frame_id = payload.get("frame_id", "map")
        self.body_height = float(body_height)
        self.cost_threshold = float(cost_threshold)
        if (self.data.ndim != 4 or self.data.shape[0] != 5 or
                min(self.data.shape[1:]) < 1 or self.data.dtype.kind not in "fiu" or
                self.center.shape != (2,) or not np.isfinite(self.center).all() or
                self.frame_id != "map" or
                not np.isfinite([self.resolution, self.body_height, self.cost_threshold]).all() or
                min(self.resolution, self.body_height, self.cost_threshold) <= 0):
            raise ValueError("PCT 缓存形状、坐标系或参数无效")
        self.layers, self.nx, self.ny = self.data.shape[1:]
        self.offset_x, self.offset_y = self.nx // 2, self.ny // 2
        self.source = source
        self.source_size = before.st_size
        self.source_mtime_ns = before.st_mtime_ns
        fingerprint = payload.get("source_fingerprint", "")
        self.fingerprint = hashlib.sha256(str(fingerprint).encode()).hexdigest() if fingerprint else None
        self.clouds: dict[str, bytes] = {}

    def _chunks(self, layer: int, kind: str):
        ground = self.data[3, layer].reshape(-1)
        ceiling = self.data[4, layer].reshape(-1)
        raw_cost = self.data[0, layer].reshape(-1)
        for begin in range(0, ground.size, 65536):
            end = min(begin + 65536, ground.size)
            g = np.asarray(ground[begin:end], dtype=np.float64)
            c = np.asarray(ceiling[begin:end], dtype=np.float64)
            raw = np.asarray(raw_cost[begin:end], dtype=np.float64)
            valid = np.isfinite(g) & np.isfinite(raw) & (np.where(np.isnan(c), np.inf, c) - g >= self.body_height)
            cost = np.where(valid, raw, 1e6)
            height = c if kind == "ceiling" else g
            mask = np.isfinite(height)
            if kind == "traversable":
                mask &= cost <= self.cost_threshold
            yield begin, height, cost, mask

    def _sample(self, layer: int, kind: str, limit: int,
                progress: Callable[[float], None] | None = None):
        count = 0
        total = self.nx * self.ny
        for begin, _, _, mask in self._chunks(layer, kind):
            count += int(np.count_nonzero(mask))
            if progress:
                progress(0.5 * min(1, (begin + mask.size) / total))
        if not count or not limit:
            return np.empty((0, 5), dtype="<f4")
        ranks = np.linspace(0, count - 1, min(count, limit), dtype=np.int64)
        points = np.empty((ranks.size, 5), dtype="<f4")
        seen = 0
        for begin, height, cost, mask in self._chunks(layer, kind):
            indices = np.flatnonzero(mask)
            left, right = np.searchsorted(ranks, [seen, seen + indices.size])
            if right > left:
                local = indices[ranks[left:right] - seen]
                flat = begin + local
                x_index, y_index = flat // self.ny, flat % self.ny
                points[left:right, 0] = self.center[0] + (x_index - self.offset_x) * self.resolution
                points[left:right, 1] = self.center[1] + (y_index - self.offset_y) * self.resolution
                points[left:right, 2] = height[local] + (self.body_height if kind == "traversable" else 0)
                points[left:right, 3] = cost[local]
                points[left:right, 4] = layer
            seen += indices.size
            if progress:
                progress(0.5 + 0.5 * min(1, (begin + mask.size) / total))
        return points[np.isfinite(points).all(axis=1)]

    def build(self, max_points: int = 100000, layer: int | None = None,
              progress: Callable[[str, int], None] | None = None) -> dict:
        """按层分配预览预算；每次切换层重建预览，不改变全量地图。"""
        if not 1 <= max_points <= 1000000 or (layer is not None and not 0 <= layer < self.layers):
            raise ValueError("预览点数或层索引无效")
        selected = range(self.layers) if layer is None else [layer]
        quota, extra = divmod(max_points, len(selected))
        maps = {}
        kinds = ("ground", "traversable", "ceiling")
        for kind_index, kind in enumerate(kinds):
            chunks = []
            for ordinal, index in enumerate(selected):
                def report(fraction: float, position=kind_index * len(selected) + ordinal):
                    if progress:
                        progress(f"抽样{kind} · 第 {index} 层",
                                 20 + int(68 * (position + fraction) / (len(kinds) * len(selected))))
                chunks.append(self._sample(index, kind, quota + (ordinal < extra), report if progress else None))
            cloud = np.ascontiguousarray(np.concatenate(chunks), dtype="<f4")
            self.clouds[kind] = cloud.tobytes()
            maps[kind] = {"points": len(cloud), "bytes": len(self.clouds[kind]),
                          "height_reference": "body" if kind == "traversable" else kind}
        if progress:
            progress("准备预览图层", 90)
        return {"version": 1, "frame_id": self.frame_id, "shape": [self.layers, self.nx, self.ny],
                "resolution": self.resolution, "center": self.center.tolist(),
                "offset": [self.offset_x, self.offset_y], "body_height": self.body_height,
                "cost_threshold": self.cost_threshold, "selected_layer": layer, "sampled": True,
                "max_points_per_kind": max_points,
                "source_file": self.source.name, "source_size": self.source_size,
                "source_mtime_ns": str(self.source_mtime_ns),
                "source_fingerprint_sha256": self.fingerprint, "maps": maps}

    def raycast(self, origin: list[float], direction: list[float]) -> dict:
        """沿视线查全量地表格；预览抽样结果不得用于判定目标高度。"""
        if len(origin) != 3 or len(direction) != 3 or not np.isfinite(origin + direction).all():
            raise ValueError("无效的地图射线")
        unit = np.asarray(direction, dtype=np.float64)
        length = np.linalg.norm(unit)
        if length < 1e-9:
            raise ValueError("地图射线方向无效")
        unit /= length
        start = np.asarray(origin, dtype=np.float64)
        step = max(0.025, self.resolution * 0.5)
        for distance in np.arange(0, 80, step):
            x, y, z = start + unit * distance
            ix = int(np.rint((x - self.center[0]) / self.resolution)) + self.offset_x
            iy = int(np.rint((y - self.center[1]) / self.resolution)) + self.offset_y
            if not 0 <= ix < self.nx or not 0 <= iy < self.ny:
                continue
            for layer in range(self.layers):
                ground = float(self.data[3, layer, ix, iy])
                if math.isfinite(ground) and abs(z - ground) <= step * max(1, abs(unit[2])):
                    return {"hit": True, "x": float(self.center[0] + (ix - self.offset_x) * self.resolution),
                            "y": float(self.center[1] + (iy - self.offset_y) * self.resolution),
                            "z": ground, "body_z": ground + self.body_height, "layer": layer}
        return {"hit": False, "message": "视线未命中层析地表；仍可手动设置点位高度。"}

    def query_ground_below(self, x: float, y: float, z: float) -> dict:
        """从点击位置沿 map 负 Z 查询完整 pickle，返回不高于起点的最近地面。"""
        if not np.isfinite([x, y, z]).all():
            raise ValueError("PCT 向下查地面需要有限的 XYZ 坐标")
        ix = int(np.rint((x - self.center[0]) / self.resolution)) + self.offset_x
        iy = int(np.rint((y - self.center[1]) / self.resolution)) + self.offset_y
        if not 0 <= ix < self.nx or not 0 <= iy < self.ny:
            return {"hit": False, "message": "点击位置已超出 PCT 地图范围"}
        heights = self.data[3, :, ix, iy]
        # 只容忍 Float32 预览坐标误差，不按机高放宽，防止吸附到上方楼层。
        candidates = np.flatnonzero(np.isfinite(heights) & (heights <= z + 1e-5))
        if not len(candidates):
            return {"hit": False, "message": "点击位置下方没有有效的 pickle 地面高度，请重新点选"}
        layer = int(candidates[np.argmax(heights[candidates])])
        return self.query_cell(x, y, layer)

    def query_cell(self, x: float, y: float, layer: int) -> dict:
        """按指定层查询全量栅格；供旧客户端及向下地面查询复用。"""
        if not np.isfinite([x, y]).all() or not 0 <= layer < self.layers:
            raise ValueError("PCT 格点坐标或层索引无效")
        ix = int(np.rint((x - self.center[0]) / self.resolution)) + self.offset_x
        iy = int(np.rint((y - self.center[1]) / self.resolution)) + self.offset_y
        if not 0 <= ix < self.nx or not 0 <= iy < self.ny:
            return {"hit": False, "message": "可见样本对应格点已超出地图范围"}
        ground = float(self.data[3, layer, ix, iy])
        if not math.isfinite(ground):
            return {"hit": False, "message": "可见样本对应格点没有有效地表高度"}
        return {"hit": True,
                "x": float(self.center[0] + (ix - self.offset_x) * self.resolution),
                "y": float(self.center[1] + (iy - self.offset_y) * self.resolution),
                "z": ground, "body_z": ground + self.body_height, "layer": layer}
