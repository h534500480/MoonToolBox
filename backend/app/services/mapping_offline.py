"""功能说明：隔离离线大点云会话，调用 C++ 流式处理原始 PCD 与完整预览。"""
import atexit
import base64
import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
import threading
import uuid
from pathlib import Path
from websockets.sync.client import connect

from app.paths import CPP_BUILD_DIR, DATA_ROOT

CLI = CPP_BUILD_DIR / "mapping_edit_cli.exe"
SESSION_ROOT = Path(os.environ.get("ROS_PLATFORM_MAPPING_TEMP_DIR", DATA_ROOT / "mapping_sessions"))
MAX_UPLOAD = 8 * 1024**3
MAX_HISTORY = 3
_sessions = {}
_registry_lock = threading.Lock()


class OfflineSession:
    def __init__(self, directory: tempfile.TemporaryDirectory):
        self.directory = directory
        self.root = Path(directory.name)
        self.current = self.root / "original.pcd"
        self.preview = None
        self.repair = None
        self.undo = []
        self.redo = []
        self.sequence = 0
        self.lock = threading.Lock()
        self.live_stop = threading.Event()
        self.live_ready = threading.Event()
        self.live_thread = None
        self.live_error = ""
        self.live_points = 0
        self.live_frames = 0

    def next_path(self):
        self.sequence += 1
        return self.root / f"stage_{self.sequence}.pcd"


def create_session():
    if not CLI.is_file():
        raise RuntimeError("缺少 mapping_edit_cli；请先构建本项目 C++ 工具")
    SESSION_ROOT.mkdir(parents=True, exist_ok=True)
    with _registry_lock:
        if len(_sessions) >= 4:
            raise RuntimeError("离线点云会话已满，请先清除不用的任务")
        session_id = uuid.uuid4().hex
        directory = tempfile.TemporaryDirectory(prefix="ros_mapping_", dir=SESSION_ROOT)
        session = OfflineSession(directory)
        _sessions[session_id] = session
    return session_id, session


def get_session(session_id):
    with _registry_lock:
        session = _sessions.get(session_id)
    if session is None:
        raise RuntimeError("离线点云会话不存在或已清除")
    return session


def remove_session(session_id):
    with _registry_lock:
        session = _sessions.pop(session_id, None)
    if session:
        session.live_stop.set()
        if session.live_thread:
            session.live_thread.join(timeout=5)
        with session.lock:
            session.directory.cleanup()


def _pcd_header(count):
    number = f"{count:020d}"
    return ("# .PCD v0.7\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\n"
            f"COUNT 1 1 1\nWIDTH {number}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\n"
            f"POINTS {number}\nDATA binary\n").encode("ascii")


def _append_ros_cloud(output, message, frame):
    if str(message.get("header", {}).get("frame_id", "")).lstrip("/") != frame.lstrip("/"):
        raise RuntimeError("归档点云坐标系与建图固定坐标系不一致")
    width, height = int(message["width"]), int(message["height"])
    step, row = int(message["point_step"]), int(message["row_step"])
    if width < 1 or height < 1 or width * height > 2000000 or step < 12 or row < width * step:
        raise RuntimeError("归档点云尺寸无效")
    fields = {item["name"]: item for item in message["fields"]}
    if any(name not in fields or fields[name]["datatype"] not in (7, 8) for name in ("x", "y", "z")):
        raise RuntimeError("归档点云缺少浮点 XYZ 字段")
    formats = []
    for name in ("x", "y", "z"):
        field = fields[name]
        offset = int(field["offset"])
        size = 8 if field["datatype"] == 8 else 4
        if offset < 0 or offset + size > step:
            raise RuntimeError("归档点云字段偏移无效")
        formats.append((offset, "d" if size == 8 else "f"))
    raw = message["data"]
    data = base64.b64decode(raw, validate=True) if isinstance(raw, str) else bytes(raw)
    if len(data) < row * (height - 1) + width * step:
        raise RuntimeError("归档点云数据截断")
    endian = ">" if message.get("is_bigendian") else "<"
    count = 0
    for y in range(height):
        for x in range(width):
            start = y * row + x * step
            point = [struct.unpack_from(endian + fmt, data, start + offset)[0] for offset, fmt in formats]
            if all(math.isfinite(value) and abs(value) < 1e7 for value in point):
                output.write(struct.pack("<fff", *point))
                count += 1
    return count


def start_live_session(url, topic, frame, cloud_mode="scan"):
    if not isinstance(url, str) or not url.startswith(("ws://", "wss://")) or not isinstance(topic, str) or not topic.startswith("/") or not isinstance(frame, str) or not frame.strip():
        raise RuntimeError("实时归档连接参数无效")
    if cloud_mode not in {"scan", "map"}:
        raise RuntimeError("点云语义无效")
    session_id, session = create_session()

    def receive():
        last_stamp = None
        try:
            with session.current.open("wb+") as output:
                output.write(_pcd_header(0))
                with connect(url, open_timeout=8, close_timeout=3, max_size=100 * 1024 * 1024, max_queue=4) as ws:
                    ws.send(json.dumps({"op": "subscribe", "id": f"mapping-{session_id}", "topic": topic, "type": "sensor_msgs/msg/PointCloud2", "queue_length": 8}))
                    session.live_ready.set()
                    while not session.live_stop.is_set():
                        try:
                            packet = json.loads(ws.recv(timeout=1))
                        except TimeoutError:
                            continue
                        if packet.get("op") != "publish" or packet.get("topic") != topic:
                            continue
                        message = packet.get("msg") or {}
                        stamp = message.get("header", {}).get("stamp", {})
                        current_stamp = float(stamp.get("sec", stamp.get("secs", "nan"))) + float(stamp.get("nanosec", stamp.get("nsecs", 0))) * 1e-9
                        if not math.isfinite(current_stamp):
                            raise RuntimeError("归档点云时间戳无效")
                        if last_stamp is not None and current_stamp < last_stamp:
                            raise RuntimeError("归档点云时间倒退，可能重启建图；请新建任务，禁止拼接两轮地图")
                        if current_stamp == last_stamp:
                            continue
                        # 先完整解码当前帧，避免异常消息覆盖上一次有效的完整地图。
                        with tempfile.SpooledTemporaryFile(max_size=16 * 1024**2) as frame_file:
                            added = _append_ros_cloud(frame_file, message, frame)
                            frame_file.seek(0)
                            if cloud_mode == "map":
                                output.seek(0)
                                output.truncate()
                                output.write(_pcd_header(0))
                                session.live_points = 0
                            shutil.copyfileobj(frame_file, output, length=1024 * 1024)
                        session.live_points += added
                        last_stamp = current_stamp
                        session.live_frames += 1
                        if output.tell() > MAX_UPLOAD:
                            raise RuntimeError("实时点云归档超过 8 GB 上限")
                        if session.live_frames % 100 == 0 and shutil.disk_usage(SESSION_ROOT).free < 256 * 1024**2:
                            raise RuntimeError("实时点云归档磁盘剩余空间不足 256 MB")
                    output.flush()
                output.seek(0)
                output.write(_pcd_header(session.live_points))
        except Exception as exc:
            session.live_error = str(exc)
            session.live_ready.set()
            # 保留已成功接收的帧；失败帧不会被计入 PCD 头部。
            try:
                with session.current.open("r+b") as output:
                    output.write(_pcd_header(session.live_points))
            except OSError:
                pass

    session.live_thread = threading.Thread(target=receive, daemon=True, name=f"mapping-archive-{session_id[:8]}")
    session.live_thread.start()
    session.live_ready.wait(timeout=10)
    if session.live_error or not session.live_ready.is_set():
        reason = session.live_error or "实时归档连接超时"
        remove_session(session_id)
        raise RuntimeError(reason)
    return session_id


def live_status(session_id):
    session = get_session(session_id)
    return {"points": session.live_points, "frames": session.live_frames,
            "running": bool(session.live_thread and session.live_thread.is_alive() and not session.live_stop.is_set()),
            "error": session.live_error}


def stop_live_session(session_id, settings):
    session = get_session(session_id)
    session.live_stop.set()
    if session.live_thread:
        session.live_thread.join(timeout=10)
        if session.live_thread.is_alive():
            raise RuntimeError("实时归档尚未完成写盘，请稍后重试")
    with session.lock:
        return _sample(session, settings), live_status(session_id)


def _run(args):
    try:
        completed = subprocess.run(
            [str(CLI), *map(str, args)], cwd=str(CPP_BUILD_DIR), capture_output=True,
            text=True, encoding="utf-8", errors="replace", check=False, timeout=900,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("点云处理超过 15 分钟，请先裁剪范围、减小邻居点数或进行体素降采样") from exc
    if completed.returncode:
        raise RuntimeError(completed.stderr.strip() or "C++ 点云处理失败")
    return json.loads(completed.stdout)


def _finite_vector(value, size, label):
    if not isinstance(value, list) or len(value) != size or any(not isinstance(n, (float, int)) or not math.isfinite(n) for n in value):
        raise RuntimeError(f"{label}参数无效")
    return value


def _remove_stage(path):
    """删除丢弃阶段及其补点预览侧文件，避免多轮修补积累无用副本。"""
    path.unlink(missing_ok=True)
    Path(str(path) + ".added.bin").unlink(missing_ok=True)


def _merge_xyz_stages(hidden, processed, destination, hidden_count, processed_count):
    """合并两份 CLI 标准 XYZ PCD：隐藏点保持原值，处理结果只替换可见点。"""
    with destination.open("wb") as target:
        target.write(_pcd_header(hidden_count + processed_count))
        for source in (hidden, processed):
            with source.open("rb") as stream:
                for _ in range(64):
                    line = stream.readline()
                    if not line:
                        raise RuntimeError("点云处理阶段缺少 PCD 数据段")
                    if line.strip() == b"DATA binary":
                        break
                else:
                    raise RuntimeError("点云处理阶段 PCD 头部过长")
                shutil.copyfileobj(stream, target, 1024 * 1024)


def _csv(values):
    return ",".join(str(value) for value in values)


def _sample(session, settings):
    display_voxel = settings.get("displayVoxel")
    if settings.get("full") is True or display_voxel is not None:
        if display_voxel is not None and (isinstance(display_voxel, bool) or not isinstance(display_voxel, (int, float)) or
                                          not math.isfinite(display_voxel) or not .001 <= display_voxel <= 100):
            raise RuntimeError("显示体素尺寸须为 0.001～100 m")
        sample_path = session.root / "sample.bin"
        source = session.preview or session.current
        try:
            mode_args = ["--mode", "display", "--leaf", display_voxel] if display_voxel is not None else ["--mode", "full"]
            info = _run([*mode_args, "--input", source, "--output", sample_path])
            data = sample_path.read_bytes()
            overlay = Path(str(session.preview) + ".added.bin") if session.preview and session.repair else None
            added = overlay.read_bytes() if overlay and overlay.is_file() else b""
        except (MemoryError, OSError) as exc:
            raise RuntimeError(f"完整点云加载失败，请检查可用内存及临时磁盘空间：{exc}") from exc
        finally:
            sample_path.unlink(missing_ok=True)
        return (data + added if added else data), {**info, "repair": session.repair if session.preview else None,
                              "added_preview_count": len(added) // 12, "preview": session.preview is not None,
                              "undo": len(session.undo), "redo": len(session.redo)}
    budget = settings.get("budget", 60000)
    matrix = settings.get("matrix")
    if matrix is not None:
        matrix = _finite_vector(matrix, 16, "视图投影矩阵")
        if not any(abs(value) > 1e-12 for value in matrix):
            raise RuntimeError("视图投影矩阵无效")
        if type(budget) is not int or not 1000 <= budget <= 5000000:
            raise RuntimeError("可见点数保护上限无效")
        sample_path = session.root / "sample.bin"
        source = session.preview or session.current
        try:
            info = _run(["--mode", "view", "--input", source, "--output", sample_path,
                         "--budget", budget, "--matrix", _csv(matrix)])
            data = sample_path.read_bytes()
        finally:
            sample_path.unlink(missing_ok=True)
        overlay = Path(str(session.preview) + ".added.bin") if session.preview and session.repair and not info["over_budget"] else None
        added = overlay.read_bytes() if overlay and overlay.is_file() else b""
        return data + added, {**info, "repair": session.repair if session.preview else None,
                              "added_preview_count": len(added) // 12, "preview": session.preview is not None,
                              "undo": len(session.undo), "redo": len(session.redo)}
    radius = settings.get("radius", 0)
    share = settings.get("nearShare", .75)
    camera = _finite_vector(settings.get("camera", [0, 0, 0]), 3, "相机")
    if not isinstance(budget, int) or not 1000 <= budget <= 1000000 or not isinstance(radius, (int, float)) or not math.isfinite(radius) or not 0 <= radius <= 100000 or not isinstance(share, (int, float)) or not math.isfinite(share) or not 0 <= share <= 1:
        raise RuntimeError("显示预算或相机邻域参数无效")
    sample_path = session.root / "sample.bin"
    source = session.preview or session.current
    info = _run(["--mode", "sample", "--input", source, "--output", sample_path,
                 "--budget", budget, "--camera", _csv(camera), "--radius", radius, "--near-share", share])
    data = sample_path.read_bytes()
    sample_path.unlink(missing_ok=True)
    overlay = Path(str(session.preview) + ".added.bin") if session.preview and session.repair else None
    added = overlay.read_bytes() if overlay and overlay.is_file() else b""
    return data + added, {**info, "repair": session.repair if session.preview else None, "added_preview_count": len(added) // 12, "preview": session.preview is not None, "undo": len(session.undo), "redo": len(session.redo)}


def sample_session(session_id, settings):
    session = get_session(session_id)
    with session.lock:
        return _sample(session, settings)


def preview_session(session_id, spec, settings):
    session = get_session(session_id)
    with session.lock:
        kind = spec.get("kind")
        if kind not in {"box", "screenPolygon", "voxel", "sor", "radius", "surfaceRepair"}:
            raise RuntimeError("不支持的点云处理方式")
        args = ["--mode", "filter", "--input", session.current, "--output", session.next_path(), "--filter", kind]
        output = Path(args[args.index("--output") + 1])
        if kind == "surfaceRepair":
            from app.services.surface_repair import repair_arguments
            args = ["--mode", "repair", "--input", session.current, "--output", output, *repair_arguments(spec)]
        elif kind == "box":
            low = _finite_vector(spec.get("min"), 3, "下界")
            high = _finite_vector(spec.get("max"), 3, "上界")
            args.extend(["--min", _csv(low), "--max", _csv(high), "--inside", "1" if spec.get("inside") is True else "0"])
        elif kind == "screenPolygon":
            matrix = _finite_vector(spec.get("matrix"), 16, "投影矩阵")
            polygon = spec.get("polygon")
            if not isinstance(polygon, list) or not 3 <= len(polygon) <= 256:
                raise RuntimeError("多边形顶点数无效")
            vertices = [_finite_vector(point, 2, "顶点") for point in polygon]
            if any(abs(value) > 1 for point in vertices for value in point):
                raise RuntimeError("多边形超出视图范围")
            args.extend(["--matrix", _csv(matrix), "--polygon", ";".join(_csv(point) for point in vertices), "--inside", "1" if spec.get("inside") is True else "0"])
        elif kind == "voxel":
            leaf = spec.get("leaf")
            if not isinstance(leaf, (float, int)) or not math.isfinite(leaf) or not .001 <= leaf <= 100:
                raise RuntimeError("体素尺寸无效")
            args.extend(["--leaf", leaf])
        else:
            neighbors = spec.get("neighbors")
            if type(neighbors) is not int or not 1 <= neighbors <= 100:
                raise RuntimeError("邻居点数须为 1～100 的整数")
            args.extend(["--neighbors", neighbors])
            name, value, low, high = ("sigma", spec.get("sigma"), .01, 10) if kind == "sor" else ("radius", spec.get("radius"), .001, 100)
            if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value) or not low <= value <= high:
                raise RuntimeError(f"{name}参数无效")
            args.extend([f"--{name}", value])
        selection = spec.get("selection")
        selected_stage = None
        hidden_stage = None
        processed_stage = None
        if selection is not None:
            if not isinstance(selection, dict):
                raise RuntimeError("可见点云裁剪范围无效")
            low = _finite_vector(selection.get("min"), 3, "可见范围下界")
            high = _finite_vector(selection.get("max"), 3, "可见范围上界")
            if any(a > b for a, b in zip(low, high)):
                raise RuntimeError("可见点云裁剪下界不能大于上界")
            selected_stage = session.next_path()
            try:
                _run(["--mode", "filter", "--input", session.current, "--output", selected_stage,
                      "--filter", "box", "--min", _csv(low), "--max", _csv(high), "--inside", "1"])
            except Exception:
                selected_stage.unlink(missing_ok=True)
                raise
            args[args.index("--input") + 1] = selected_stage
        previous = session.preview
        previous_repair = session.repair
        try:
            result_info = _run(args)
            if selected_stage:
                processed_stage = output
                hidden_stage = session.next_path()
                hidden_info = _run(["--mode", "filter", "--input", session.current, "--output", hidden_stage,
                                    "--filter", "box", "--min", _csv(low), "--max", _csv(high), "--inside", "0"])
                output = session.next_path()
                _merge_xyz_stages(hidden_stage, processed_stage, output,
                                  hidden_info["point_count"], result_info["point_count"])
                overlay = Path(str(processed_stage) + ".added.bin")
                if overlay.is_file():
                    overlay.replace(Path(str(output) + ".added.bin"))
            session.repair = result_info.get("repair") if kind == "surfaceRepair" else None
            session.preview = output
            result = _sample(session, settings)
            if previous: _remove_stage(previous)
            return result
        except Exception:
            session.preview = previous
            session.repair = previous_repair
            Path(str(output) + ".added.bin").unlink(missing_ok=True)
            _remove_stage(output)
            raise
        finally:
            if selected_stage:
                selected_stage.unlink(missing_ok=True)
            if hidden_stage:
                hidden_stage.unlink(missing_ok=True)
            if processed_stage:
                _remove_stage(processed_stage)


def edit_session(session_id, action, settings):
    session = get_session(session_id)
    with session.lock:
        if action == "apply":
            if session.preview is None:
                raise RuntimeError("没有待应用的预览")
            session.undo.append(session.current)
            session.current = session.preview
            Path(str(session.current) + ".added.bin").unlink(missing_ok=True)
            session.preview = None
            for path in session.redo: _remove_stage(path)
            session.redo.clear()
            while len(session.undo) > MAX_HISTORY:
                old = session.undo.pop(0)
                if old.name != "original.pcd": _remove_stage(old)
        elif action == "discard":
            if session.preview: _remove_stage(session.preview)
            session.preview = None
        elif action == "undo" and session.undo:
            session.redo.append(session.current)
            session.current = session.undo.pop()
            if session.preview: _remove_stage(session.preview)
            session.preview = None
        elif action == "redo" and session.redo:
            session.undo.append(session.current)
            session.current = session.redo.pop()
            if session.preview: _remove_stage(session.preview)
            session.preview = None
        elif action not in {"undo", "redo"}:
            raise RuntimeError("未知编辑操作")
        return _sample(session, settings)


def export_path(session_id):
    session = get_session(session_id)
    return session.current


def _cleanup():
    with _registry_lock:
        ids = list(_sessions)
    for session_id in ids:
        remove_session(session_id)


atexit.register(_cleanup)
