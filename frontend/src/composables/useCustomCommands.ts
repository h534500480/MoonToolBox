// 功能说明：保存自定义远程命令，并为每个按钮独立管理 SSH 执行会话。
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  CUSTOM_COMMANDS_STORAGE_KEY, parseCustomCommands, reorderVisibleCommands,
  validateCustomCommand, type CustomCommand,
} from "../lib/customCommands";
import { loadRemoteSecrets, saveRemoteSecrets } from "../lib/localSecrets";

export interface RemoteCommandSettings {
  port: number;
  username: string;
  password: string;
  initCommand: string;
  accessToken: string;
}
export interface RemoteCommandJob {
  status: "connecting" | "running" | "stopping" | "done" | "error";
  terminalVisible: boolean;
  startedAt: number;
  output: string;
  exitCode: number | null;
  message: string;
}

const SETTINGS_KEY = "ros-platform.remote-command-settings.v1";
const ACTIVE_STATUSES = new Set<RemoteCommandJob["status"]>(["connecting", "running", "stopping"]);

function loadCommands(): CustomCommand[] {
  try { return parseCustomCommands(localStorage.getItem(CUSTOM_COMMANDS_STORAGE_KEY)); }
  catch { return []; }
}

function loadSettings(): RemoteCommandSettings {
  const defaults = { port: 22, username: "jetson", password: "", initCommand: "source /opt/ros/humble/setup.bash", accessToken: "" };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as Partial<RemoteCommandSettings>;
    return { ...defaults, ...saved, password: "", accessToken: "" };
  } catch { return defaults; }
}

/** 凭据只在用户主动保存时持久化；每条命令仍使用独立 WebSocket。 */
export function useCustomCommands(rosBridgeUrl: () => string) {
  const items = ref<CustomCommand[]>(loadCommands());
  const settings = ref<RemoteCommandSettings>(loadSettings());
  const jobs = ref<Record<string, RemoteCommandJob>>({});
  const feedback = ref("");
  const now = ref(Date.now());
  const sockets = new Map<string, WebSocket>();
  const taskSockets = new Set<WebSocket>();
  const heartbeatTimers = new Map<string, number>();
  let clockTimer: number | null = null;

  async function saveSettings(): Promise<void> {
    const value = settings.value;
    await saveRemoteSecrets({ password: value.password, accessToken: value.accessToken });
    try {
      const publicSettings = { port: value.port, username: value.username, initCommand: value.initCommand };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(publicSettings));
    } catch (error) { throw new Error(`保存 SSH 设置失败：${String(error)}`); }
  }

  function persist(next: CustomCommand[]): boolean {
    try {
      localStorage.setItem(CUSTOM_COMMANDS_STORAGE_KEY, JSON.stringify(next));
      items.value = next;
      return true;
    } catch (error) {
      feedback.value = `保存自定义命令失败：${String(error)}`;
      return false;
    }
  }

  function upsert(command: CustomCommand): string | null {
    const normalized = { ...command, name: command.name.trim(), description: command.description.trim(), command: command.command.trim() };
    const error = validateCustomCommand(normalized);
    if (error) return error;
    const index = items.value.findIndex(item => item.id === command.id);
    const next = [...items.value];
    if (index >= 0) next[index] = normalized;
    else next.push(normalized);
    return persist(next) ? null : feedback.value;
  }

  function remove(id: string) {
    stop(id);
    persist(items.value.filter(item => item.id !== id));
    const next = { ...jobs.value };
    delete next[id];
    jobs.value = next;
  }
  function reorderVisible(orderedIds: string[]) {
    const next = reorderVisibleCommands(items.value, orderedIds);
    if (next !== items.value) persist(next);
  }

  function clearHeartbeat(id: string) {
    const timer = heartbeatTimers.get(id);
    if (timer !== undefined) window.clearInterval(timer);
    heartbeatTimers.delete(id);
  }

  function setJob(id: string, update: Partial<RemoteCommandJob>) {
    const current = jobs.value[id];
    if (current) jobs.value = { ...jobs.value, [id]: { ...current, ...update } };
  }

  /** 按平台设置准备同一个远程命令通道；任务点和手动按钮共用地址与安全约束。 */
  function remoteRequest(command: string): { url: string; payload: string } | { error: string } {
    const config = settings.value;
    let host = "";
    try { host = new URL(rosBridgeUrl()).hostname; } catch { /* 无效地址由下方统一提示。 */ }
    if (!host || !config.username.trim() || !config.password)
      return { error: "请先在平台设置中填写共享地址、SSH 用户名和本次连接密码。" };
    const localPage = ["localhost", "127.0.0.1"].includes(window.location.hostname);
    if (!localPage && window.location.protocol !== "https:")
      return { error: "局域网页面须通过 HTTPS/WSS 访问才能发送 SSH 密码。" };
    if (!localPage && !config.accessToken)
      return { error: "请先在平台设置中输入局域网远程命令访问令牌。" };
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    return {
      url: `${scheme}//${window.location.host}/api/remote-command/ws`,
      payload: JSON.stringify({ ...config, host, command }),
    };
  }

  /** 到点动作只在远端退出码为 0 时成功；断线、非零退出或中断均不推进导航队列。 */
  function runTaskAction(command: string, signal: AbortSignal): Promise<{ ok: boolean; uncertain?: boolean; message: string }> {
    const request = remoteRequest(command);
    if ("error" in request) return Promise.resolve({ ok: false, message: request.error });
    if (signal.aborted) return Promise.resolve({ ok: false, uncertain: true, message: "点位指令已中断。" });
    return new Promise(resolve => {
      let socket: WebSocket;
      let heartbeat: number | null = null;
      let settled = false;
      let output = "";
      const finish = (result: { ok: boolean; uncertain?: boolean; message: string }) => {
        if (settled) return;
        settled = true;
        if (heartbeat !== null) window.clearInterval(heartbeat);
        signal.removeEventListener("abort", abort);
        taskSockets.delete(socket);
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
        resolve(result);
      };
      const abort = () => finish({ ok: false, uncertain: true, message: "点位指令已中断。" });
      try { socket = new WebSocket(request.url); }
      catch (error) { resolve({ ok: false, message: `命令通道创建失败：${String(error)}` }); return; }
      taskSockets.add(socket);
      signal.addEventListener("abort", abort, { once: true });
      socket.onopen = () => {
        socket.send(request.payload);
        heartbeat = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "heartbeat" }));
        }, 2000);
      };
      socket.onmessage = event => {
        let message: { type: string; code?: number; text?: string; message?: string };
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.type === "output") output = `${output}${message.text || ""}`.slice(-500);
        if (message.type === "error") finish({ ok: false, message: message.message || "远程命令执行失败。" });
        if (message.type === "exit") {
          const code = typeof message.code === "number" ? message.code : null;
          finish({ ok: code === 0, message: code === 0 ? "到点指令执行成功。" : `到点指令退出码 ${code ?? "未知"}：${output.trim().slice(-180)}` });
        }
      };
      socket.onerror = () => finish({ ok: false, uncertain: true, message: "点位命令通道连接失败。" });
      socket.onclose = () => finish({ ok: false, uncertain: true, message: "点位命令通道断开，执行结果未知。" });
    });
  }

  /** 直接运行用户保存的整段命令；执行状态来自远端退出码，不把发送成功当成执行成功。 */
  function execute(command: CustomCommand) {
    if (sockets.has(command.id)) return;
    const error = validateCustomCommand(command);
    if (error) { feedback.value = error; return; }
    const request = remoteRequest(command.command);
    if ("error" in request) { feedback.value = request.error; return; }
    const socket = new WebSocket(request.url);
    sockets.set(command.id, socket);
    jobs.value = { ...jobs.value, [command.id]: { status: "connecting", terminalVisible: true, startedAt: Date.now(), output: "", exitCode: null, message: "正在连接 SSH…" } };
    socket.onopen = () => {
      socket.send(request.payload);
      heartbeatTimers.set(command.id, window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "heartbeat" }));
      }, 2000));
    };
    socket.onmessage = event => {
      let message: { type: string; text?: string; code?: number; message?: string };
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.type === "started") setJob(command.id, { status: "running", startedAt: Date.now(), message: "执行中" });
      if (message.type === "output") {
        const output = (jobs.value[command.id]?.output || "") + (message.text || "");
        setJob(command.id, { output: output.slice(-20000) });
      }
      if (message.type === "error") {
        setJob(command.id, { status: "error", terminalVisible: false, message: message.message || "远程执行失败" });
        feedback.value = `${command.name}：${message.message || "远程执行失败"}`;
      }
      if (message.type === "exit") {
        const code = typeof message.code === "number" ? message.code : null;
        const interrupted = jobs.value[command.id]?.status === "stopping";
        setJob(command.id, { status: interrupted || code === 0 ? "done" : "error", exitCode: code,
          message: interrupted ? "已中断" : code === 0 ? "执行成功" : `进程退出（${code ?? "无退出码"}）` });
        feedback.value = `${command.name}：${interrupted ? "已中断" : code === 0 ? "执行成功" : `退出码 ${code ?? "未知"}`}`;
      }
    };
    socket.onerror = () => {
      if (ACTIVE_STATUSES.has(jobs.value[command.id]?.status))
        setJob(command.id, { status: "error", terminalVisible: false, message: "命令通道连接失败" });
    };
    socket.onclose = () => {
      clearHeartbeat(command.id);
      sockets.delete(command.id);
      if (jobs.value[command.id]?.status === "stopping")
        setJob(command.id, { status: "done", terminalVisible: false, message: "已中断" });
      else if (ACTIVE_STATUSES.has(jobs.value[command.id]?.status))
        setJob(command.id, { status: "error", terminalVisible: false, message: "连接已断开，远端前台命令已请求中断" });
    };
  }

  /** 中断单个会话；服务端同时在通道断开时执行收尾。 */
  function stop(id: string) {
    const socket = sockets.get(id);
    if (!socket) return;
    setJob(id, { status: "stopping", message: "正在中断…" });
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "stop" }));
    else socket.close();
  }

  function sendInput(id: string, value: string) {
    const socket = sockets.get(id);
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ type: "input", text: `${value}\n` }));
  }

  function stopAll() {
    for (const [id, socket] of sockets) {
      clearHeartbeat(id);
      setJob(id, { status: "stopping", message: "页面已关闭，正在中断" });
      socket.close();
    }
    sockets.clear();
  }

  /** 页面退出时关闭任务点命令连接；隐藏手动命令面板不影响导航任务。 */
  function closePageSessions() {
    stopAll();
    for (const socket of taskSockets) socket.close();
    taskSockets.clear();
  }

  onMounted(() => {
    void loadRemoteSecrets().then(saved => {
      if (!saved) return;
      if (!settings.value.password) settings.value.password = saved.password;
      if (!settings.value.accessToken) settings.value.accessToken = saved.accessToken;
    }).catch(error => { feedback.value = `读取已保存 SSH 凭据失败：${String(error)}`; });
    clockTimer = window.setInterval(() => { now.value = Date.now(); }, 1000);
    window.addEventListener("pagehide", closePageSessions);
  });
  onBeforeUnmount(() => {
    closePageSessions();
    if (clockTimer !== null) window.clearInterval(clockTimer);
    window.removeEventListener("pagehide", closePageSessions);
  });
  return { items, settings, jobs, feedback, now,
    activeCount: computed(() => Object.values(jobs.value).filter(job => ACTIVE_STATUSES.has(job.status)).length),
    upsert, remove, reorderVisible, execute, stop, stopAll, sendInput, runTaskAction, saveSettings,
    taskActionError: () => { const request = remoteRequest("true"); return "error" in request ? request.error : null; } };
}
