"""功能说明：管理 PCD 切片板块的 PCT CPU/CUDA 生成进程及可取消状态。"""
from __future__ import annotations

import math
import json
import subprocess
import sys
import threading
import uuid
from pathlib import Path

from app.paths import PACKAGED


DEFAULTS = {
    "resolution": 0.10, "slice_dh": 0.5,
    "kernel_size": 7, "interval_min": 0.50, "interval_free": 0.65,
    "slope_max": 0.36, "step_max": 0.17, "standable_ratio": 0.20,
    "cost_barrier": 50.0, "safe_margin": 0.4, "inflation": 0.2,
    "max_grid_cells": 30000000,
    "cpu_threads": 2, "cpu_grid_memory_mb": 1024,
}
_lock = threading.Lock()
_job: dict | None = None


def _settings(values: dict) -> dict:
    """在启动子进程前完成模式、数值与内存预算校验。"""
    backend = str(values.get("backend", "cpu")).strip().lower()
    if backend not in ("cpu", "cuda"):
        raise ValueError("PCT 生成模式仅支持 CPU 或 CUDA")
    result = {}
    for key, default in DEFAULTS.items():
        raw = values.get(key, default)
        number = float(raw)
        if not math.isfinite(number):
            raise ValueError(f"{key} 必须为有限数")
        if key in ("kernel_size", "max_grid_cells", "cpu_threads") and number != int(number):
            raise ValueError(f"{key} 必须为整数")
        result[key] = int(number) if key in ("kernel_size", "max_grid_cells", "cpu_threads") else number
    if not (0 < result["resolution"] <= 2 and 0 < result["slice_dh"] <= 10 and
            1 <= result["kernel_size"] <= 101 and result["kernel_size"] % 2 == 1 and
            0 < result["interval_min"] <= result["interval_free"] <= 10 and
            0 < result["slope_max"] < math.pi / 2 and 0 <= result["step_max"] <= 5 and
            0 <= result["standable_ratio"] <= 1 and result["cost_barrier"] > 0 and
            0 <= result["safe_margin"] <= 10 and 0 <= result["inflation"] <= 10 and
            1 <= result["max_grid_cells"] <= 300000000 and
            1 <= result["cpu_threads"] <= 256 and
            1 <= result["cpu_grid_memory_mb"] <= 131072):
        raise ValueError("PCT 层析参数范围无效，请检查分辨率、间距、坡度及栅格预算")
    result["backend"] = backend
    return result


def _snapshot(job: dict) -> dict:
    return {key: job[key] for key in ("id", "status", "message", "logs", "output_path")}


def _collect(job: dict):
    """持续收集原生成器输出；任务结束时保留结果，页面切走再回来仍能查询。"""
    process = job["process"]
    try:
        for line in process.stdout:
            line = line.rstrip()
            if not line:
                continue
            with _lock:
                job["logs"].append(line)
                job["logs"] = job["logs"][-200:]
        code = process.wait()
        with _lock:
            if job["status"] == "running":
                job["status"] = "success" if code == 0 else "error"
                job["message"] = "PCT pickle 生成完成" if code == 0 else f"PCT 生成失败，退出码 {code}"
    except Exception as error:
        with _lock:
            job["status"] = "error"
            job["message"] = f"PCT 任务日志读取失败：{error}"
    finally:
        process.stdout.close()


def start_pct_tomogram(values: dict) -> dict:
    """启动内置 CPU/CUDA 生成任务；输入只读、输出固定在切片目录的 pct 子目录。"""
    global _job
    source = Path(str(values.get("input_pcd", ""))).expanduser().resolve()
    if not (source.is_file() and source.suffix.lower() == ".pcd" or
            source.is_dir() and any(source.glob("*.pcd"))):
        raise ValueError("请选择后端可访问的 PCD 文件或含 PCD 切片的目录")
    output_dir = Path(str(values.get("output_dir", ""))).expanduser().resolve()
    output = output_dir / "pct" / "tomogram.pickle"
    overwrite = str(values.get("overwrite_pct", "false")).lower() == "true"
    if output.exists() and not overwrite:
        raise ValueError(f"目标文件已存在：{output}；若确需覆盖，请勾选覆盖已有 PCT 缓存")
    if PACKAGED:
        raise ValueError("当前独立发行包未内置 PCT 工作进程；请使用源码后端生成")
    worker = Path(__file__).with_name("pct_tomogram_worker.py")
    if not worker.is_file():
        raise RuntimeError("本项目内置的 PCT 层析工作进程缺失")
    settings = _settings(values)
    with _lock:
        if _job and _job["status"] == "running":
            raise ValueError("已有 PCT 生成任务在执行，请先等待或取消")
        output.parent.mkdir(parents=True, exist_ok=True)
        command = [sys.executable, "-u", str(worker), "--pcd", str(source),
                   "--output", str(output), "--settings", json.dumps(settings)]
        if overwrite:
            command.append("--overwrite")
        process = subprocess.Popen(command, cwd=str(output_dir), stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                   errors="replace", bufsize=1,
                                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        _job = {"id": uuid.uuid4().hex, "process": process, "status": "running",
                "message": f"正在调用内置 PCT {settings['backend'].upper()} 层析算法", "logs": [], "output_path": str(output)}
        threading.Thread(target=_collect, args=(_job,), daemon=True).start()
        return _snapshot(_job)


def get_pct_tomogram() -> dict:
    with _lock:
        return _snapshot(_job) if _job else {"id": "", "status": "idle", "message": "尚未开始生成",
                                              "logs": [], "output_path": ""}


def cancel_pct_tomogram(job_id: str) -> dict:
    """仅中断当前同编号进程；输出以临时文件写入，不会留下半成品 pickle。"""
    with _lock:
        if not _job or _job["id"] != job_id or _job["status"] != "running":
            raise ValueError("PCT 生成任务不存在或已结束")
        code = _job["process"].poll()
        if code is not None:
            _job["status"] = "success" if code == 0 else "error"
            _job["message"] = "PCT pickle 生成完成" if code == 0 else f"PCT 生成失败，退出码 {code}"
            return _snapshot(_job)
        _job["status"] = "canceled"
        _job["message"] = "PCT 生成已取消"
        process = _job["process"]
        result = _snapshot(_job)
    process.terminate()
    return result
