"""功能说明：通过本机或受保护的局域网 WebSocket 管理独立 SSH 命令会话。"""

import asyncio
import os
import secrets
import shlex
from pathlib import Path
from urllib.parse import urlparse

import asyncssh
from fastapi import APIRouter, WebSocket, WebSocketDisconnect


router = APIRouter()
MAX_COMMAND_LENGTH = 8192
HEARTBEAT_SECONDS = 8


def _local_browser_origin(websocket: WebSocket) -> bool:
    """只接受本机页面发起的命令通道，避免开发服务器的局域网代理暴露远程 Shell。"""
    origin = websocket.headers.get("origin", "")
    parsed = urlparse(origin)
    endpoint = urlparse(str(websocket.url))
    peer = websocket.client.host if websocket.client else ""
    return (parsed.scheme in {"http", "https"}
            and parsed.hostname in {"localhost", "127.0.0.1"}
            and endpoint.hostname in {"localhost", "127.0.0.1"}
            and peer in {"127.0.0.1", "::1"})


def _lan_browser_origin(websocket: WebSocket) -> bool:
    """局域网命令只接受同源 HTTPS 页面经 WSS 接入，避免在明文连接上传送密码。"""
    origin = urlparse(websocket.headers.get("origin", ""))
    endpoint = urlparse(str(websocket.url))
    return (origin.scheme == "https" and endpoint.scheme == "wss"
            and origin.hostname == endpoint.hostname and origin.port == endpoint.port)


def _parse_request(payload: object) -> tuple[str, int, str, str, str, str]:
    """校验连接和命令参数；密码只在当前 WebSocket 的内存里使用。"""
    if not isinstance(payload, dict):
        raise ValueError("远程命令请求格式错误")
    host = str(payload.get("host", "")).strip()
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    command = str(payload.get("command", "")).strip()
    init_command = str(payload.get("initCommand", "")).strip()
    try:
        port = int(payload.get("port", 22))
    except (TypeError, ValueError) as exc:
        raise ValueError("SSH 端口无效") from exc
    if not host or any(char.isspace() for char in host) or len(host) > 255:
        raise ValueError("SSH 主机地址无效")
    if not username or any(char.isspace() for char in username) or len(username) > 64:
        raise ValueError("SSH 用户名无效")
    if not password:
        raise ValueError("请先输入 SSH 密码；密码仅用于本次连接")
    if not 1 <= port <= 65535:
        raise ValueError("SSH 端口须在 1–65535 之间")
    if not command or len(command) > MAX_COMMAND_LENGTH or len(init_command) > 2048:
        raise ValueError("命令不能为空，且长度不得超过 8192 字符")
    return host, port, username, password, command, init_command


async def _forward_output(process: asyncssh.SSHClientProcess[str], websocket: WebSocket) -> None:
    """按块转发 PTY 输出，保留无换行的 sudo 提示。"""
    while True:
        chunk = await process.stdout.read(2048)
        if not chunk:
            return
        await websocket.send_json({"type": "output", "text": chunk})


async def _stop_process(process: asyncssh.SSHClientProcess[str]) -> None:
    """优先让前台命令收到 Ctrl+C，再关闭 PTY 以触发挂断。"""
    if process.exit_status is not None:
        return
    try:
        process.stdin.write("\x03")
        await asyncio.wait_for(process.wait(), timeout=2)
    except (asyncio.TimeoutError, OSError):
        process.close()
        try:
            await asyncio.wait_for(process.wait_closed(), timeout=2)
        except asyncio.TimeoutError:
            pass


@router.websocket("/remote-command/ws")
async def remote_command_socket(websocket: WebSocket) -> None:
    """每条命令独占 SSH PTY；页面失联或中断只关闭对应的前台进程。"""
    local_origin = _local_browser_origin(websocket)
    lan_origin = _lan_browser_origin(websocket)
    lan_token = os.environ.get("ROS_PLATFORM_REMOTE_COMMAND_TOKEN", "")
    if not local_origin and (not lan_origin or not lan_token):
        await websocket.close(code=1008, reason="局域网命令需要同源 HTTPS/WSS 和服务端访问令牌")
        return
    await websocket.accept()
    connection: asyncssh.SSHClientConnection | None = None
    process: asyncssh.SSHClientProcess[str] | None = None
    output_task: asyncio.Task[None] | None = None
    receive_task: asyncio.Task[dict] | None = None
    exit_task: asyncio.Task | None = None
    try:
        request = await asyncio.wait_for(websocket.receive_json(), timeout=15)
        if not local_origin:
            supplied = str(request.get("accessToken", "")) if isinstance(request, dict) else ""
            if not secrets.compare_digest(supplied, lan_token):
                raise ValueError("局域网远程命令访问令牌无效")
        host, port, username, password, command, init_command = _parse_request(request)
        known_hosts = Path.home() / ".ssh" / "known_hosts"
        if not known_hosts.is_file():
            raise ValueError("尚无 SSH 主机指纹记录；请先用系统 SSH 登录目标机并确认指纹")
        connection = await asyncssh.connect(
            host, port=port, username=username, password=password,
            client_keys=[], known_hosts=str(known_hosts), connect_timeout=10,
        )
        script = f"set -e\n{init_command}\n{command}" if init_command else command
        process = await connection.create_process(
            f"bash -lc {shlex.quote(script)}", term_type="xterm", encoding="utf-8", errors="replace",
        )
        await websocket.send_json({"type": "started"})
        output_task = asyncio.create_task(_forward_output(process, websocket))
        exit_task = asyncio.create_task(process.wait())
        while True:
            receive_task = asyncio.create_task(websocket.receive_json())
            done, pending = await asyncio.wait(
                {receive_task, exit_task}, timeout=HEARTBEAT_SECONDS,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if not done:
                await websocket.send_json({"type": "error", "message": "页面心跳中断，已停止远程命令"})
                break
            if exit_task in done:
                receive_task.cancel()
                if output_task:
                    await asyncio.gather(output_task, return_exceptions=True)
                result = exit_task.result()
                await websocket.send_json({"type": "exit", "code": result.exit_status})
                break
            message = receive_task.result()
            if not isinstance(message, dict):
                continue
            if message.get("type") == "stop":
                await _stop_process(process)
                continue
            if message.get("type") == "input":
                value = str(message.get("text", ""))
                if len(value) <= 4096:
                    process.stdin.write(value)
            # heartbeat 无需返回：下一条消息会重新开始失联倒计时。
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except (ValueError, asyncssh.Error, OSError, asyncio.TimeoutError) as exc:
        try:
            await websocket.send_json({"type": "error", "message": str(exc)})
        except (RuntimeError, WebSocketDisconnect):
            pass
    finally:
        if receive_task and not receive_task.done():
            receive_task.cancel()
        if process:
            await _stop_process(process)
        if output_task and not output_task.done():
            output_task.cancel()
        if connection:
            connection.close()
            await connection.wait_closed()
        try:
            await websocket.close()
        except (RuntimeError, WebSocketDisconnect):
            pass
