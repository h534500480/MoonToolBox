"""功能说明：后台执行导航预览加载，提供真实阶段进度及可取消的 PCD 子进程。"""
from __future__ import annotations

import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from app.services.nav_offline_map import preview_nav_offline_map
from app.services.pct_map_preview import PctMapPreview


class PreviewCancelled(Exception):
    """用户取消后阻止未完成预览被发布。"""


@dataclass
class PreviewJob:
    kind: str
    payload: dict
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    state: str = "running"
    stage: str = "等待处理"
    percent: int = 0
    error: str = ""
    result: Any = None
    updated_at: float = field(default_factory=time.monotonic)
    cancel_event: threading.Event = field(default_factory=threading.Event)
    lock: threading.Lock = field(default_factory=threading.Lock)
    process: subprocess.Popen | None = None

    def progress(self, stage: str, percent: int) -> None:
        """工作线程按实际处理阶段更新；取消后立即阻止进入下一阶段。"""
        if self.cancel_event.is_set():
            raise PreviewCancelled()
        with self.lock:
            self.stage = stage
            self.percent = max(self.percent, min(95, int(percent)))
            self.updated_at = time.monotonic()

    def register_process(self, process: subprocess.Popen) -> None:
        with self.lock:
            self.process = process
            cancelled = self.cancel_event.is_set()
        if cancelled:
            process.terminate()

    def snapshot(self) -> dict:
        with self.lock:
            return {"id": self.id, "kind": self.kind, "state": self.state,
                    "stage": self.stage, "percent": self.percent, "error": self.error}


_jobs: dict[str, PreviewJob] = {}
_jobs_lock = threading.Lock()


def _run(job: PreviewJob) -> None:
    """仅在全部阶段成功且未取消时保留结果；旧同步接口不受影响。"""
    try:
        payload = job.payload
        if job.kind == "pct":
            max_points = int(payload.get("max_points") or 100000)
            if not 1 <= max_points <= 1000000:
                raise ValueError("预览点数应在 1～1000000 之间")
            preview = PctMapPreview(str(payload.get("path") or ""),
                                    float(payload.get("body_height") or 0.5), progress=job.progress)
            metadata = preview.build(max_points, payload.get("layer"), job.progress)
            result = (preview, metadata)
        else:
            job.progress("准备 PCD 扫描", 2)
            result = preview_nav_offline_map(
                pcd_path=str(payload.get("pcd_path") or ""),
                map_yaml_path=str(payload.get("map_yaml_path") or ""),
                map_pgm_path=str(payload.get("map_pgm_path") or ""),
                voxel_leaf_m=float(payload.get("voxel_leaf_m") or 0.2),
                occupancy_voxel_m=float(payload.get("occupancy_voxel_m") or 0.3),
                max_points=int(payload.get("max_points") or 60000),
                max_voxels=int(payload.get("max_voxels") or 60000),
                progress=job.progress, register_process=job.register_process, commit=False)
        job.progress("后端处理完成，等待传输", 95)
        with job.lock:
            if job.cancel_event.is_set():
                raise PreviewCancelled()
            job.result = result
            job.state = "done"
            job.updated_at = time.monotonic()
    except Exception as exc:
        with job.lock:
            job.state = "canceled" if job.cancel_event.is_set() else "failed"
            job.stage = "已取消" if job.cancel_event.is_set() else "加载失败"
            job.error = "" if job.cancel_event.is_set() else str(exc)
            job.updated_at = time.monotonic()
    finally:
        with job.lock:
            job.process = None


def start_preview(kind: str, payload: dict) -> dict:
    """同时只运行一个高内存预览任务，避免两个大型地图叠加耗尽内存。"""
    if kind not in {"pct", "pcd"} or not isinstance(payload, dict):
        raise ValueError("预览类型或参数无效")
    with _jobs_lock:
        now = time.monotonic()
        for key, previous in list(_jobs.items()):
            if previous.state in {"done", "failed", "canceled"} and now - previous.updated_at > 900:
                del _jobs[key]
        if any(job.state in {"running", "canceling"} for job in _jobs.values()):
            raise ValueError("已有地图预览任务正在处理或取消，请稍后再试")
        job = PreviewJob(kind=kind, payload=payload)
        _jobs[job.id] = job
    threading.Thread(target=_run, args=(job,), daemon=True, name="nav-preview").start()
    return job.snapshot()


def get_preview(job_id: str) -> PreviewJob:
    with _jobs_lock:
        job = _jobs.get(job_id)
    if job is None:
        raise ValueError("地图预览任务不存在或已过期")
    return job


def cancel_preview(job_id: str) -> dict:
    """取消 C++ 进程；pickle 反序列化完成后由进度检查点退出。"""
    job = get_preview(job_id)
    with job.lock:
        if job.state != "running":
            return {"id": job.id, "state": job.state}
        job.cancel_event.set()
        job.state = "canceling"
        job.stage = "正在终止加载"
        process = job.process
    if process and process.poll() is None:
        process.terminate()
    return job.snapshot()
