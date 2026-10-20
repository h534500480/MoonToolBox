"""功能说明：通过 ctypes 调用本项目编译的 PCT CPU 层析核心，按批累计 XYZ。"""
from __future__ import annotations

import ctypes as ct
import os
from pathlib import Path

import numpy as np


def load_cpu_library():
    """只从当前项目的源码构建目录加载原生库，不访问外部 ROS 工程。"""
    root = Path(__file__).resolve().parents[3]
    name = "pct_tomogram_cpu.dll" if os.name == "nt" else "libpct_tomogram_cpu.so"
    candidates = (root / "cpp" / "build" / name, root / "build" / "cpp-release" / name)
    path = next((item for item in candidates if item.is_file()), None)
    if path is None:
        raise RuntimeError("本项目 PCT CPU 库尚未编译；请执行 cmake -S cpp -B cpp/build 和 cmake --build cpp/build --target pct_tomogram_cpu")
    try:
        api = ct.CDLL(str(path))
    except OSError as error:
        raise RuntimeError(f"本项目 PCT CPU 库加载失败：{path}：{error}") from error
    api.pct_cpu_version.restype = ct.c_int
    if api.pct_cpu_version() != 2:
        raise RuntimeError("PCT CPU 库接口版本不匹配，请重新编译当前项目")
    message = [ct.c_char_p, ct.c_size_t]
    api.pct_cpu_create.argtypes = [ct.c_int, ct.c_int, ct.c_int, ct.POINTER(ct.c_double)] + message
    api.pct_cpu_create.restype = ct.c_void_p
    api.pct_cpu_add.argtypes = [ct.c_void_p, ct.POINTER(ct.c_float), ct.c_size_t] + message
    api.pct_cpu_add.restype = ct.c_int
    api.pct_cpu_finish.argtypes = [ct.c_void_p] + message
    api.pct_cpu_finish.restype = ct.c_int
    api.pct_cpu_copy.argtypes = [ct.c_void_p, ct.POINTER(ct.c_float), ct.c_size_t] + message
    api.pct_cpu_copy.restype = ct.c_int
    api.pct_cpu_destroy.argtypes = [ct.c_void_p]
    api.pct_cpu_destroy.restype = None
    return api


class CPUTomogram:
    """持有一个原生层析对象；异常时由 with 块释放，不跨任务共享句柄。"""

    def __init__(self, settings: dict, center, nx: int, ny: int, ns: int, h0: float):
        self.api = load_cpu_library()
        self.nx, self.ny = nx, ny
        self.error = ct.create_string_buffer(1024)
        parameters = [settings["resolution"], settings["slice_dh"], h0, *center,
                      *[settings[key] for key in (
                          "kernel_size", "interval_min", "interval_free", "slope_max", "step_max",
                          "standable_ratio", "cost_barrier", "safe_margin", "inflation")],
                      settings["cpu_threads"]]
        self.handle = self.api.pct_cpu_create(nx, ny, ns, (ct.c_double * 15)(*parameters),
                                              self.error, len(self.error))
        if not self.handle:
            raise RuntimeError(self.error.value.decode("utf-8", errors="replace"))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        """释放原生资源；允许任务失败后重复调用。"""
        if self.handle:
            self.api.pct_cpu_destroy(self.handle)
            self.handle = None

    def add_points(self, points):
        """消费一批 N×3 float32 点；调用返回后可释放输入数组。"""
        if not self.handle:
            raise RuntimeError("CPU 层析对象已释放")
        points = np.ascontiguousarray(points, dtype=np.float32)
        if points.ndim != 2 or points.shape[1] != 3:
            raise ValueError("CPU 层析输入必须为 N×3 XYZ")
        result = self.api.pct_cpu_add(self.handle, points.ctypes.data_as(ct.POINTER(ct.c_float)),
                                      len(points), self.error, len(self.error))
        if result:
            raise RuntimeError(self.error.value.decode("utf-8", errors="replace"))

    def finish(self):
        """生成并复制五通道数组；输出形状与 CUDA 结果保持一致。"""
        if not self.handle:
            raise RuntimeError("CPU 层析对象已释放")
        layers = self.api.pct_cpu_finish(self.handle, self.error, len(self.error))
        if layers < 1:
            raise RuntimeError(self.error.value.decode("utf-8", errors="replace"))
        output = np.empty((5, layers, self.nx, self.ny), dtype=np.float32)
        result = self.api.pct_cpu_copy(self.handle, output.ctypes.data_as(ct.POINTER(ct.c_float)),
                                       output.size, self.error, len(self.error))
        if result:
            raise RuntimeError(self.error.value.decode("utf-8", errors="replace"))
        self.close()
        return output
