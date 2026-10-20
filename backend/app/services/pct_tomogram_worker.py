"""功能说明：在独立进程中使用本项目内置 PCT CPU/CUDA 核心生成离线层析 pickle。"""
from __future__ import annotations

import argparse
import json
import math
import os
import pickle
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace


def _sources(source: Path) -> tuple[list[Path], list[tuple[str, int, int]]]:
    """列出当前输入快照；生成后再次核对，避免混用不同版本的切片。"""
    files = [source] if source.is_file() else sorted(source.glob("*.pcd"))
    stamps = [(path.name, path.stat().st_size, path.stat().st_mtime_ns) for path in files]
    return files, stamps


def _geometry(low, high, settings, np):
    """预估原版层析核心的三维栅格，在 GPU 分配之前拒绝超预算输入。"""
    resolution = settings["resolution"]
    slice_dh = settings["slice_dh"]
    center = (low[:2] + high[:2]) / 2
    dims = np.ceil((high[:2] - low[:2]) / resolution) + 4
    if not np.isfinite(dims).all() or np.any(dims > np.iinfo(np.int32).max):
        raise ValueError("层析水平尺寸超出索引范围")
    nx, ny = dims.astype(int).tolist()
    # 原核心简化阶段舍弃顶层；留两层以免最高地表被截断。
    ns = max(3, math.ceil((float(high[2]) - float(low[2])) / slice_dh) + 2)
    if ns > np.iinfo(np.int32).max or nx * ny * ns > settings["max_grid_cells"]:
        raise ValueError("层析栅格超出 max_grid_cells，请增大分辨率或缩小地图范围")
    return center, nx, ny, ns, float(low[2]) + slice_dh


def _read_points(o3d, np, path: Path):
    """逐片读取有限 XYZ；CPU 两遍读取以限制驻留内存为单个分片。"""
    points = np.asarray(o3d.io.read_point_cloud(str(path)).points)
    points = np.ascontiguousarray(points[np.isfinite(points).all(axis=1)], dtype=np.float32)
    if not np.isfinite(points).all():
        raise ValueError(f"PCD 坐标超出 float32 范围：{path}")
    return points


def _cpu_map(files, settings, o3d, np):
    """两遍读取 PCD：先定栅格范围，再按分片把点送入移植的 C++ 核心。"""
    from app.services.pct_cpu_backend import CPUTomogram

    low = np.full(3, np.inf, dtype=np.float32)
    high = np.full(3, -np.inf, dtype=np.float32)
    for index, path in enumerate(files, 1):
        points = _read_points(o3d, np, path)
        if len(points):
            low = np.minimum(low, points.min(axis=0))
            high = np.maximum(high, points.max(axis=0))
        print(f"扫描 PCD {index}/{len(files)}：{path.name}，有效点 {len(points)}", flush=True)
    if not np.isfinite(low).all():
        raise ValueError("PCD 地图中没有有效三维点")
    center, nx, ny, ns, slice_h0 = _geometry(low, high, settings, np)
    estimate = nx * ny * (40 * ns + 12 * min(settings["cpu_threads"], ns))
    if estimate > settings["cpu_grid_memory_mb"] * 1024 * 1024:
        raise ValueError(f"CPU 栅格预计需 {estimate / 1024 / 1024:.1f} MiB，超过内存预算")
    print(f"CPU 层析：{nx}×{ny}×{ns}，估算工作内存 {estimate / 1024 / 1024:.1f} MiB", flush=True)
    with CPUTomogram(settings, center, nx, ny, ns, slice_h0) as tomo:
        for index, path in enumerate(files, 1):
            points = _read_points(o3d, np, path)
            for offset in range(0, len(points), 100000):
                tomo.add_points(points[offset:offset + 100000])
            print(f"累计 PCD {index}/{len(files)}：{path.name}，有效点 {len(points)}", flush=True)
        data = tomo.finish()
    return data, center, slice_h0


def _cuda_map(files, settings, o3d, np):
    """保留原版 CuPy 执行路径；CUDA 模式一次持有全部点云。"""
    try:
        from pct_cuda.tomogram import Tomogram
    except ImportError as error:
        raise RuntimeError("CUDA 模式缺少匹配 CUDA 的 CuPy") from error
    clouds = []
    for index, path in enumerate(files, 1):
        points = _read_points(o3d, np, path)
        if len(points):
            clouds.append(points)
        print(f"读取 PCD {index}/{len(files)}：{path.name}，有效点 {len(points)}", flush=True)
    if not clouds:
        raise ValueError("PCD 地图中没有有效三维点")
    points = np.ascontiguousarray(np.concatenate(clouds), dtype=np.float32)
    center, nx, ny, ns, slice_h0 = _geometry(points.min(axis=0), points.max(axis=0), settings, np)
    print(f"原版 CUDA 层析：{nx}×{ny}×{ns}，点数 {len(points)}", flush=True)
    cfg = SimpleNamespace(
        map=SimpleNamespace(resolution=settings["resolution"], slice_dh=settings["slice_dh"]),
        trav=SimpleNamespace(**{key: settings[key] for key in (
            "kernel_size", "interval_min", "interval_free", "slope_max", "step_max",
            "standable_ratio", "cost_barrier", "safe_margin", "inflation")}))
    tomo = Tomogram(cfg)
    tomo.initMappingEnv(center, nx, ny, ns, slice_h0)
    data = np.stack(tomo.point2map(points)[:5]).astype(np.float32)
    return data, center, slice_h0


def generate(source: Path, output: Path, settings: dict, overwrite: bool) -> None:
    """按模式生成五通道地图；仅在输入未变化且计算成功后原子替换输出。"""
    try:
        import numpy as np
        import open3d as o3d
    except ImportError as error:
        raise RuntimeError("后端 Python 缺少 NumPy 或 Open3D，请安装 PCT 生成依赖") from error
    files, stamps = _sources(source)
    if not files:
        raise ValueError("输入目录没有顶层 PCD 文件")
    backend = settings["backend"]
    generator = {"cpu": _cpu_map, "cuda": _cuda_map}.get(backend)
    if generator is None:
        raise ValueError("PCT 生成模式仅支持 cpu 或 cuda")
    data, center, slice_h0 = generator(files, settings, o3d, np)
    if _sources(source)[1] != stamps:
        raise ValueError("生成期间 PCD 文件发生变化，请地图保存完成后重试")
    semantic = {key: value for key, value in settings.items()
                if key not in ("backend", "cpu_threads", "cpu_grid_memory_mb")}
    fingerprint = json.dumps({"frame_id": "map", "settings": semantic, "files": stamps}, sort_keys=True)
    payload = {"data": data, "resolution": settings["resolution"], "center": center,
               "slice_h0": slice_h0, "slice_dh": settings["slice_dh"], "frame_id": "map",
               "generation_backend": backend, "source_fingerprint": fingerprint}
    output.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".pct-", dir=str(output.parent))
    try:
        with os.fdopen(descriptor, "wb") as stream:
            pickle.dump(payload, stream, protocol=pickle.HIGHEST_PROTOCOL)
        if output.exists() and not overwrite:
            raise ValueError("输出已存在；若确需覆盖，请勾选覆盖已有 PCT 缓存")
        os.replace(temporary, output)
    finally:
        Path(temporary).unlink(missing_ok=True)
    print(f"PCT 层析地图已生成：{output}", flush=True)


def main() -> None:
    """独立进程入口；前端只传地图路径和参数，不接受任何外部源码路径。"""
    parser = argparse.ArgumentParser()
    parser.add_argument("--pcd", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--settings", required=True)
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()
    generate(Path(args.pcd), Path(args.output), json.loads(args.settings), args.overwrite)


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    main()
