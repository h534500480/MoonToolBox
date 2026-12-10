"""功能说明：四模块 API 与公共文件、ROS 诊断入口。"""
import mimetypes
import pickle
import os
import secrets
import uuid
from urllib.parse import urlparse
from threading import Lock
from io import BytesIO
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from starlette.concurrency import run_in_threadpool

from app.catalog import get_tool_definitions, is_tool_enabled
from app.paths import DATA_ROOT
from app.models import (
    BrowseDialogRequest,
    BrowseDialogResponse,
    DeletePathRequest,
    NavRecordingFileListResponse,
    NavRecordingSaveRequest,
    OpenPathRequest,
    RosDataSourceConfig,
    RosInspectionResponse,
    RosRuntimeParamsResponse,
    RosTopicListResponse,
    TilePreviewResponse,
    ToolRunRequest,
    ToolRunResponse,
)
from app.services.cpp_runner import run_global_relocalization_candidates, run_pcd_map, run_pcd_tile
from app.services.dialogs import browse_local_path
from app.services.global_relocalization import (
    export_manual_candidates,
    load_candidates,
    preview_pcd_points,
)
from app.services.nav_recordings import (
    delete_nav_recording_file,
    list_nav_recording_files,
    read_nav_recording_text,
    save_nav_recording,
)
from app.services.nav_offline_map import preview_nav_offline_map, raycast_nav_offline_map, activate_nav_offline_cache
from app.services.pct_map_preview import PctMapPreview
from app.services.nav_preview_jobs import start_preview, get_preview, cancel_preview
from app.services.pct_tomogram_jobs import start_pct_tomogram, get_pct_tomogram, cancel_pct_tomogram
from app.services.pcd_preview import preview_pcd_tile
from app.services.ros_data_source import (
    inspect_ros_data_source,
    list_ros_topics,
    load_ros_data_source_config,
    save_ros_data_source_config,
)
from app.services.ros_runtime_params import list_ros_runtime_params
from app.services.system_actions import open_path_in_system
from app.services.imu_calibration import analyze_imu_bag, inspect_imu_bag, run_imu_calibration
from app.services.mapping_offline import (
    create_session, edit_session, export_path, preview_session,
    remove_session, sample_session, start_live_session, live_status, stop_live_session,
)
from app.services.mapping_pct import import_pct, remove_pct, sample_pct, preview_pct, edit_pct, export_pct
import json

import re
import shutil
import tempfile
from app.services.mapping_offline import SESSION_ROOT


router = APIRouter()
_pct_map_lock = Lock()
_pct_map_session: tuple[str, PctMapPreview] | None = None


@router.post("/tools/ros_nav_test/map-preview-jobs/{kind}")
def post_nav_preview_job(kind: str, payload: dict):
    """后台启动 PCT 或离线 PCD 预览，避免一次长请求阻塞进度与取消操作。"""
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return start_preview(kind, payload)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/tools/ros_nav_test/map-preview-jobs/{job_id}")
def get_nav_preview_job(job_id: str):
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return get_preview(job_id).snapshot()
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/tools/ros_nav_test/map-preview-jobs/{job_id}/cancel")
def post_nav_preview_cancel(job_id: str):
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return cancel_preview(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/tools/ros_nav_test/map-preview-jobs/{job_id}/result")
def get_nav_preview_result(job_id: str):
    """PCT 结果沿用原二进制图层协议，PCD 结果沿用原 JSON 预览协议。"""
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        job = get_preview(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    with job.lock:
        if job.state != "done" or job.result is None:
            raise HTTPException(status_code=409, detail="地图预览尚未完成或已取消")
        result = job.result
    if job.kind == "pcd":
        return result[0]
    _preview, metadata = result
    return {**metadata, "session": job_id}


@router.get("/tools/ros_nav_test/map-preview-jobs/{job_id}/layer/{kind}")
def get_nav_preview_layer(job_id: str, kind: str):
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        job = get_preview(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    with job.lock:
        if job.kind != "pct" or job.state != "done" or job.result is None:
            raise HTTPException(status_code=409, detail="PCT 预览尚未完成")
        preview = job.result[0]
    if kind not in preview.clouds:
        raise HTTPException(status_code=404, detail="PCT 显示图层不存在")
    return Response(preview.clouds[kind], media_type="application/octet-stream")


@router.post("/tools/ros_nav_test/map-preview-jobs/{job_id}/activate")
def activate_nav_preview_layer(job_id: str):
    """仅在浏览器接收完预览后切换对应拾取缓存，取消时保留旧地图。"""
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        job = get_preview(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    with job.lock:
        if job.state != "done" or job.result is None:
            raise HTTPException(status_code=409, detail="地图预览尚未完成")
        result = job.result
    if job.kind == "pcd":
        activate_nav_offline_cache(result[1])
        return {"session": job_id}
    preview = result[0]
    global _pct_map_session
    with _pct_map_lock:
        _pct_map_session = (job_id, preview)
    return {"session": job_id}


def _require_pct_generation_access(request: Request):
    """生成任务可调用本机 Python；局域网仅允许 HTTPS 页面携有效访问令牌调用。"""
    page = urlparse(request.headers.get("origin") or request.headers.get("referer") or "")
    peer = request.client.host if request.client else ""
    if page.hostname in {"localhost", "127.0.0.1"} and peer in {"localhost", "127.0.0.1", "::1"}:
        return
    token = os.environ.get("ROS_PLATFORM_REMOTE_COMMAND_TOKEN", "")
    supplied = request.headers.get("X-PCT-Access-Token", "")
    if page.scheme == "https" and token and secrets.compare_digest(supplied, token):
        return
    raise HTTPException(status_code=403, detail="PCT 文件操作仅限本机页面，或通过 HTTPS 页面并携平台访问令牌使用")


@router.post("/tools/pcd_tile/pct-generate")
def post_pct_generate(payload: dict, request: Request):
    """PCD 切片板块独立启动 CUDA 层析，不改变切片 CLI 的既有行为。"""
    if not is_tool_enabled("pcd_tile"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    _require_pct_generation_access(request)
    try:
        return start_pct_tomogram(payload)
    except (ValueError, OSError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/tools/pcd_tile/pct-generate")
def get_pct_generate(request: Request):
    if not is_tool_enabled("pcd_tile"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    _require_pct_generation_access(request)
    return get_pct_tomogram()


@router.post("/tools/pcd_tile/pct-generate/{job_id}/cancel")
def post_pct_generate_cancel(job_id: str, request: Request):
    if not is_tool_enabled("pcd_tile"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    _require_pct_generation_access(request)
    try:
        return cancel_pct_tomogram(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


def _current_pct_map(session: str) -> PctMapPreview:
    with _pct_map_lock:
        current = _pct_map_session
    if not current or current[0] != session:
        raise HTTPException(status_code=409, detail="PCT 地图预览已清除或被新地图替换，请重新加载")
    return current[1]


@router.post("/tools/ros_nav_test/pct-map")
async def load_pct_map(payload: dict):
    """仅从后端本机可信路径读取层析缓存；不接受浏览器上传的任意 pickle。"""
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        preview = await run_in_threadpool(PctMapPreview, str(payload.get("path") or ""),
                                          float(payload.get("body_height") or 0.5))
        metadata = await run_in_threadpool(preview.build, int(payload.get("max_points") or 100000),
                                           payload.get("layer"))
    except (ValueError, OSError, KeyError, TypeError, MemoryError) as exc:
        raise HTTPException(status_code=400, detail=f"PCT 缓存加载失败：{exc}") from exc
    session = uuid.uuid4().hex
    global _pct_map_session
    with _pct_map_lock:
        _pct_map_session = (session, preview)
    return {**metadata, "session": session}


@router.get("/tools/ros_nav_test/pct-map/{session}/{kind}")
def get_pct_map_layer(session: str, kind: str):
    preview = _current_pct_map(session)
    if kind not in preview.clouds:
        raise HTTPException(status_code=404, detail="PCT 显示图层不存在")
    return Response(preview.clouds[kind], media_type="application/octet-stream")


@router.post("/tools/ros_nav_test/pct-map/{session}/raycast")
async def post_pct_map_raycast(session: str, payload: dict):
    preview = _current_pct_map(session)
    try:
        return await run_in_threadpool(preview.raycast, payload.get("origin") or [], payload.get("direction") or [])
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/tools/ros_nav_test/pct-map/{session}/cell")
async def post_pct_map_cell(session: str, payload: dict):
    """带 Z 时沿竖直方向查下方地面，旧客户端仍可按层号查格。"""
    preview = _current_pct_map(session)
    try:
        if "z" in payload:
            return await run_in_threadpool(preview.query_ground_below, float(payload["x"]),
                                           float(payload["y"]), float(payload["z"]))
        return await run_in_threadpool(preview.query_cell, float(payload["x"]),
                                       float(payload["y"]), int(payload["layer"]))
    except (KeyError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"PCT 格点查询参数无效：{exc}") from exc


def _mapping_sample_response(payload, session_id):
    data, meta = payload
    return Response(content=data, media_type="application/octet-stream", headers={
        "X-Mapping-Session": session_id,
        "X-Mapping-Meta": json.dumps(meta, ensure_ascii=True, separators=(",", ":")),
        "Cache-Control": "no-store",
    })


def _mapping_pct_response(payload, session_id):
    data, meta = payload
    return Response(content=data, media_type="application/octet-stream", headers={
        "X-PCT-Edit-Session": session_id,
        "X-PCT-Edit-Meta": json.dumps(meta, ensure_ascii=True, separators=(",", ":")),
        "Cache-Control": "no-store",
    })


@router.post("/mapping/pct/import")
async def post_mapping_pct_import(request: Request):
    """受限反序列化整张地图；预览点数参数绝不截断后端编辑数据。"""
    _require_pct_generation_access(request)
    SESSION_ROOT.mkdir(parents=True, exist_ok=True)
    try:
        expected = int(request.headers.get("content-length", "0"))
        if expected and shutil.disk_usage(SESSION_ROOT).free < expected * 3 + 256 * 1024**2:
            raise ValueError("临时磁盘不足，PCT 编辑至少需要输入文件三倍容量及 256 MB")
        descriptor, upload = tempfile.mkstemp(prefix="pct_upload_", suffix=".pickle", dir=SESSION_ROOT)
        path = Path(upload)
        try:
            size = 0
            with os.fdopen(descriptor, "wb") as output:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size % (64 * 1024**2) < len(chunk) and shutil.disk_usage(SESSION_ROOT).free < 256 * 1024**2:
                        raise ValueError("PCT 上传期间临时磁盘剩余空间不足 256 MB")
                    output.write(chunk)
            if not size:
                raise ValueError("PCT 文件为空")
            threshold = float(request.headers.get("X-PCT-Cost-Threshold", "20"))
            body_height = float(request.headers.get("X-PCT-Body-Height", "0.5"))
            session_id = await run_in_threadpool(import_pct, path, threshold, body_height)
            try:
                display = json.loads(request.headers.get("X-Mapping-View") or "{}")
                return _mapping_pct_response(await run_in_threadpool(sample_pct, session_id, display), session_id)
            except BaseException:
                remove_pct(session_id)
                raise
        finally:
            path.unlink(missing_ok=True)
    except (ValueError, RuntimeError, TypeError, OSError, MemoryError, pickle.UnpicklingError) as exc:
        raise HTTPException(status_code=400, detail=f"PCT 导入失败：{exc}") from exc


@router.post("/mapping/pct/{session_id}/sample")
def post_mapping_pct_sample(session_id: str, payload: dict, request: Request):
    _require_pct_generation_access(request)
    try:
        return _mapping_pct_response(sample_pct(session_id, payload), session_id)
    except (ValueError, RuntimeError, TypeError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/pct/{session_id}/preview")
def post_mapping_pct_preview(session_id: str, payload: dict, request: Request):
    _require_pct_generation_access(request)
    try:
        preview_pct(session_id, payload.get("category"), payload.get("spec") or {})
        return _mapping_pct_response(sample_pct(session_id, payload.get("display") or {}), session_id)
    except (ValueError, RuntimeError, TypeError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/pct/{session_id}/edit")
def post_mapping_pct_edit(session_id: str, payload: dict, request: Request):
    _require_pct_generation_access(request)
    try:
        edit_pct(session_id, payload.get("action"))
        return _mapping_pct_response(sample_pct(session_id, payload.get("display") or {}), session_id)
    except (ValueError, RuntimeError, TypeError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/mapping/pct/{session_id}/download")
def get_mapping_pct_download(session_id: str, request: Request, name: str = "mapping"):
    _require_pct_generation_access(request)
    try:
        safe_name = re.sub(r"[^\w\-]", "_", name)[:80] or "mapping"
        return FileResponse(export_pct(session_id), media_type="application/octet-stream", filename=f"{safe_name}.pickle")
    except (ValueError, RuntimeError, TypeError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/mapping/pct/{session_id}")
def delete_mapping_pct(session_id: str, request: Request):
    _require_pct_generation_access(request)
    remove_pct(session_id)
    return {"status": "ok"}


@router.post("/mapping/offline/import")
async def post_mapping_offline_import(request: Request):
    try:
        SESSION_ROOT.mkdir(parents=True, exist_ok=True)
        expected = int(request.headers.get("content-length", "0"))
        if expected and shutil.disk_usage(SESSION_ROOT).free < expected * 2 + 256 * 1024**2:
            raise RuntimeError("临时磁盘空间不足，至少预留原始文件两倍容量及 256 MB")
        session_id, session = create_session()
        size = 0
        try:
            with session.current.open("wb") as output:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size % (64 * 1024**2) < len(chunk) and shutil.disk_usage(SESSION_ROOT).free < 256 * 1024**2:
                        raise RuntimeError("临时磁盘剩余空间不足 256 MB")
                    output.write(chunk)
            if size == 0:
                raise RuntimeError("PCD 文件为空")
            view_header = request.headers.get("X-Mapping-View")
            settings = json.loads(view_header) if view_header else {"full": True}
            return _mapping_sample_response(await run_in_threadpool(sample_session, session_id, settings), session_id)
        except BaseException:
            remove_session(session_id)
            raise
    except (RuntimeError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/offline/live")
def post_mapping_live_start(payload: dict):
    try:
        return {"sessionId": start_live_session(payload.get("url"), payload.get("topic"), payload.get("frame"), payload.get("cloudMode", "scan"))}
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/mapping/offline/{session_id}/live")
def get_mapping_live_status(session_id: str):
    try:
        return live_status(session_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/offline/{session_id}/live/stop")
def post_mapping_live_stop(session_id: str, payload: dict):
    try:
        sample, status = stop_live_session(session_id, payload)
        response = _mapping_sample_response(sample, session_id)
        response.headers["X-Mapping-Live"] = json.dumps(status, ensure_ascii=True, separators=(",", ":"))
        return response
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/offline/{session_id}/sample")
def post_mapping_offline_sample(session_id: str, payload: dict):
    try:
        return _mapping_sample_response(sample_session(session_id, payload), session_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/offline/{session_id}/preview")
def post_mapping_offline_preview(session_id: str, payload: dict):
    try:
        return _mapping_sample_response(preview_session(session_id, payload.get("spec") or {}, payload.get("display") or {}), session_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/mapping/offline/{session_id}/edit")
def post_mapping_offline_edit(session_id: str, payload: dict):
    try:
        return _mapping_sample_response(edit_session(session_id, payload.get("action"), payload.get("display") or {}), session_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/mapping/offline/{session_id}/download")
def get_mapping_offline_download(session_id: str, name: str = "mapping"):
    try:
        safe_name = re.sub(r"[^\w\-]", "_", name)[:80] or "mapping"
        return FileResponse(export_path(session_id), media_type="application/octet-stream", filename=f"{safe_name}.pcd")
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/mapping/offline/{session_id}")
def delete_mapping_offline(session_id: str):
    remove_session(session_id)
    return {"status": "ok"}


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/tools")
def list_tools():
    return get_tool_definitions()


@router.get("/ros/data-source", response_model=RosDataSourceConfig)
def get_ros_data_source():
    return load_ros_data_source_config()


@router.put("/ros/data-source", response_model=RosDataSourceConfig)
def put_ros_data_source(payload: RosDataSourceConfig):
    return save_ros_data_source_config(payload)


@router.post("/ros/data-source/inspect", response_model=RosInspectionResponse)
def post_ros_data_source_inspect(payload: RosDataSourceConfig):
    try:
        return inspect_ros_data_source(payload)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ros/topics", response_model=RosTopicListResponse)
def post_ros_topics(payload: RosDataSourceConfig):
    try:
        return list_ros_topics(payload)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ros/runtime-params", response_model=RosRuntimeParamsResponse)
def post_ros_runtime_params(payload: RosDataSourceConfig):
    try:
        return list_ros_runtime_params(payload)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/dialogs/browse", response_model=BrowseDialogResponse)
def post_browse_dialog(payload: BrowseDialogRequest):
    return BrowseDialogResponse(
        path=browse_local_path(
            mode=payload.mode,
            title=payload.title,
            initial_path=payload.initial_path,
        )
    )


@router.post("/dialogs/open-path")
def post_open_path(payload: OpenPathRequest):
    try:
        open_path_in_system(payload.path)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "ok"}


@router.get("/files/image")
def get_local_image(path: str):
    file_path = Path(path)
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail=f"文件不存在: {path}")
    media_type, _ = mimetypes.guess_type(str(file_path))
    if not media_type or not media_type.startswith("image/"):
        raise HTTPException(status_code=400, detail=f"不是图片文件: {path}")
    return FileResponse(file_path, media_type=media_type)


@router.get("/files/pgm-image")
def get_local_pgm_image(path: str):
    file_path = Path(path)
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail=f"文件不存在: {path}")
    try:
        from PIL import Image
    except ModuleNotFoundError as exc:
        raise HTTPException(status_code=500, detail="缺少 Pillow，无法转换 PGM 地图。") from exc
    try:
        with Image.open(file_path) as image:
            output = BytesIO()
            image.convert("L").save(output, format="PNG")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"PGM 地图转换失败: {path}") from exc
    return Response(content=output.getvalue(), media_type="image/png")


@router.get("/files/text")
def get_local_text(path: str):
    try:
        return {"path": path, "content": read_nav_recording_text(path)}
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/nav-recordings", response_model=NavRecordingFileListResponse)
def get_nav_recordings():
    return list_nav_recording_files()


@router.post("/nav-recordings", response_model=NavRecordingFileListResponse)
def post_nav_recording(payload: NavRecordingSaveRequest):
    return save_nav_recording(payload)


@router.delete("/nav-recordings", response_model=NavRecordingFileListResponse)
def delete_nav_recording(payload: DeletePathRequest):
    try:
        return delete_nav_recording_file(payload.path)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/tools/pcd_tile/preview", response_model=TilePreviewResponse)
def get_pcd_tile_preview(path: str, tile_size: float = 20.0):
    if not is_tool_enabled("pcd_tile"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    return preview_pcd_tile(path=path, tile_size=tile_size)


@router.get("/tools/global_relocalization_candidates/pcd-preview")
def get_global_relocalization_pcd_preview(path: str, max_points: int = 90000):
    if not is_tool_enabled("global_relocalization_candidates"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return preview_pcd_points(path=path, max_points=max_points)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/tools/ros_nav_test/offline-map-preview")
def get_ros_nav_offline_map_preview(
    pcd_path: str,
    map_yaml_path: str = "",
    map_pgm_path: str = "",
    voxel_leaf_m: float = 0.20,
    occupancy_voxel_m: float = 0.30,
    max_points: int = 60000,
    max_voxels: int = 60000,
):
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return preview_nav_offline_map(
            pcd_path=pcd_path,
            map_yaml_path=map_yaml_path,
            map_pgm_path=map_pgm_path,
            voxel_leaf_m=voxel_leaf_m,
            occupancy_voxel_m=occupancy_voxel_m,
            max_points=max_points,
            max_voxels=max_voxels,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"离线地图预览接口异常: {type(exc).__name__}: {exc}") from exc


@router.post("/tools/ros_nav_test/offline-map-raycast")
def post_ros_nav_offline_map_raycast(payload: dict):
    if not is_tool_enabled("ros_nav_test"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return raycast_nav_offline_map(
            origin=payload.get("origin") or [],
            direction=payload.get("direction") or [],
            max_distance_m=float(payload.get("max_distance_m") or 80.0),
            normal_radius_m=float(payload.get("normal_radius_m") or 0.8),
            ground_max_slope_deg=float(payload.get("ground_max_slope_deg") or 30.0),
            clip_bounds=payload.get("clip_bounds"),
            use_visible_voxels=payload.get("use_visible_voxels") is not False,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"离线地图射线查询异常: {type(exc).__name__}: {exc}") from exc


@router.get("/tools/global_relocalization_candidates/candidates")
def get_global_relocalization_candidates(path: str, max_candidates: int = 200000):
    if not is_tool_enabled("global_relocalization_candidates"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return load_candidates(path=path, max_candidates=max_candidates)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/tools/global_relocalization_candidates/manual-export")
def post_global_relocalization_manual_export(payload: dict):
    if not is_tool_enabled("global_relocalization_candidates"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return export_manual_candidates(payload)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/tools/global_relocalization_candidates/final-export")
def post_global_relocalization_final_export(payload: dict):
    if not is_tool_enabled("global_relocalization_candidates"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    raise HTTPException(status_code=400, detail="final-export 已停用；请使用“确认候选点”，该入口会调用 C++ 基于 PCD 生成真实 descriptors.npy/ring_keys.npy。")


@router.get("/tools/imu_calibration/inspect")
def get_imu_calibration_inspect(path: str):
    if not is_tool_enabled("imu_calibration"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return inspect_imu_bag(path)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"IMU 包检查异常: {type(exc).__name__}: {exc}") from exc


@router.post("/tools/imu_calibration/analyze")
def post_imu_calibration_analyze(payload: dict):
    if not is_tool_enabled("imu_calibration"):
        raise HTTPException(status_code=404, detail="Tool not enabled")
    try:
        return analyze_imu_bag(payload)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"IMU 标定异常: {type(exc).__name__}: {exc}") from exc


@router.post("/tools/{tool_key}/run", response_model=ToolRunResponse)
def run_tool(tool_key: str, request: ToolRunRequest):
    if not is_tool_enabled(tool_key):
        raise HTTPException(status_code=404, detail="Tool not enabled")

    tool = next((item for item in get_tool_definitions() if item.key == tool_key), None)
    if tool is None:
        raise HTTPException(status_code=404, detail="Tool not found")

    values = {key: str(value) for key, value in request.values.items()}
    # 所有 CLI 与本地文件服务使用同一工作区基准，避免启动目录改变输出位置。
    workspace = DATA_ROOT
    for key in ["input_pcd", "output_dir", "config_path", "candidate_file", "manual_file"]:
        if values.get(key, "").strip():
            path = Path(values[key]).expanduser()
            values[key] = str(path if path.is_absolute() else workspace / path)
    try:
        if tool_key == "pcd_map":
            return run_pcd_map(values)
        if tool_key == "pcd_tile":
            return run_pcd_tile(values)
        if tool_key == "global_relocalization_candidates":
            return run_global_relocalization_candidates(values)
        if tool_key == "ros_nav_test":
            inspection = inspect_ros_data_source(RosDataSourceConfig(
                provider=values.get("ros_provider") or "rosbridge",
                options={"url": values.get("ros_bridge_url", ""), "rosapi_service": values.get("ros_api_service") or "/rosapi/topics_and_raw_types", "timeout_ms": values.get("timeout_ms") or "8000"},
            ))
            return ToolRunResponse(tool=tool_key, status=inspection.status, summary=inspection.message,
                logs=[inspection.message, *inspection.detected_hints], data=inspection.model_dump())
        if tool_key == "imu_calibration":
            return run_imu_calibration(values)
    except RuntimeError as exc:
        return ToolRunResponse(
            tool=tool_key,
            status="error",
            summary=str(exc),
            logs=[f"[ERROR] {exc}"],
            data={},
        )

    raise HTTPException(status_code=404, detail="未知工具")
