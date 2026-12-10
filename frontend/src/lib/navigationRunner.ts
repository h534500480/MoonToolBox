// 功能说明：按任务快照逐点导航，仅当前目标成功反馈可触发下一点。
import {
  createTaskId,
  parseTasks,
  type NavigationTask,
  type TaskPoint,
} from "./navigationTasks";

export type RunStatus =
  | "idle"
  | "sending"
  | "running"
  | "unknown"
  | "blocked"
  | "pausing"
  | "paused"
  | "resuming"
  | "cancelling"
  | "executing"
  | "waiting"
  | "awaiting_ready"
  | "completed"
  | "failed"
  | "cancelled";
export type GoalResult = "succeeded" | "failed" | "cancelled";
export interface GoalRequest {
  runId: string;
  goalId: string;
  taskId: string;
  frame: string;
  index: number;
  point: TaskPoint;
}
export interface GoalFeedback {
  runId: string;
  goalId: string;
  status: GoalResult;
  message?: string;
}
export interface GoalProgress {
  runId: string;
  goalId: string;
  status: "running" | "paused" | "unknown" | "blocked";
  message: string;
}
export interface CommandResult {
  uncertain?: boolean;
  retryWhenReady?: boolean;
  ok: boolean;
  message: string;
}
/** 到点命令由页面注入，执行器只依赖成功/失败与中断信号。 */
export interface PointActionExecutor {
  ready(): string | null;
  run(command: string, signal: AbortSignal): Promise<CommandResult>;
}
/** sendGoal 的确认只代表接受目标；到达结果必须通过订阅反馈携带同一 runId/goalId。 */
export interface NavigationTransport {
  readonly available: boolean;
  readonly unavailableReason?: string;
  readonly deferUntilReady?: boolean;
  readonly sessionKey?: string;
  subscribeAvailability?(listener: () => void): () => void;
  subscribeProgress?(listener: (progress: GoalProgress) => void): () => void;
  recoverHeldGoal?(command: "pause" | "cancel", goalId: string): Promise<CommandResult>;
  cancelMachineGoal?(): Promise<CommandResult>;
  sendGoal(request: GoalRequest): Promise<CommandResult>;
  control(
    command: "pause" | "resume" | "cancel",
    request: { runId: string; goalId: string },
  ): Promise<CommandResult>;
  subscribe(listener: (feedback: GoalFeedback) => void): () => void;
}
export const navigationTransport: NavigationTransport = {
  available: false,
  async sendGoal() {
    return { ok: false, message: "导航通信尚未接入，任务未下发。" };
  },
  async control() {
    return { ok: false, message: "导航通信尚未接入。" };
  },
  subscribe() {
    return () => {};
  },
};
export interface RunState {
  status: RunStatus;
  runId: string;
  goalId: string;
  taskId: string;
  taskName: string;
  index: number;
  total: number;
  completed: number;
  cycle: number;
  cycles: number;
  pointName: string;
  message: string;
}
export const runStatusLabels: Record<RunStatus, string> = {
  idle: "待执行",
  sending: "下发中",
  running: "导航中",
  unknown: "状态未知",
  blocked: "定位等待",
  pausing: "暂停中",
  paused: "已暂停",
  resuming: "继续中",
  cancelling: "取消中",
  executing: "执行点位指令",
  waiting: "等待中",
  awaiting_ready: "等待导航就绪",
  completed: "已完成",
  failed: "失败停止",
  cancelled: "已取消",
};
export const isRunActive = (state: RunState) =>
  [
    "sending",
    "running",
    "unknown",
    "blocked",
    "pausing",
    "paused",
    "resuming",
    "cancelling",
    "executing",
    "waiting",
    "awaiting_ready",
  ].includes(state.status);

/** 执行期间固定点位快照；忽略重复、旧目标和旧任务反馈，避免跳点或重复下发。 */
export class NavigationRunner {
  state: RunState;
  private task: NavigationTask | null = null;
  private succeeded = false;
  private earlyFeedback: GoalFeedback | null = null;
  private unsubscribe: () => void;
  private disposed = false;
  private earlyProgress: GoalProgress | null = null;
  private unsubscribeProgress?: () => void;
  private haltAfterCurrent: "pause" | "cancel" | null = null;
  private cycleTimer: ReturnType<typeof setTimeout> | null = null;
  private cycleDeadline = 0;
  private waitingForCycle = false;
  private pointActionPending = false;
  private pointActionController: AbortController | null = null;
  private pointWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private pointWaitDeadline = 0;
  private pointWaitRemaining = 0;
  private waitingForPoint = false;
  private replacingGoal = false;
  private pendingDispatch = false;
  private runSessionKey = "";
  private unsubscribeAvailability?: () => void;
  constructor(
    private transport: NavigationTransport,
    private changed: (state: RunState) => void,
    private pointActionExecutor?: PointActionExecutor,
  ) {
    this.state = {
      status: "idle",
      runId: "",
      goalId: "",
      taskId: "",
      taskName: "",
      index: 0,
      total: 0,
      completed: 0,
      cycle: 1,
      cycles: 1,
      pointName: "",
      message: "",
    };
    this.unsubscribeProgress = transport.subscribeProgress?.((progress) =>
      this.receiveProgress(progress),
    );
    this.unsubscribe = transport.subscribe((feedback) =>
      this.receive(feedback),
    );
    this.unsubscribeAvailability = transport.subscribeAvailability?.(() => this.tryPendingDispatch());
  }
  private update(patch: Partial<RunState>) {
    this.state = { ...this.state, ...patch };
    this.changed({ ...this.state });
  }
  private clearCycleTimer() {
    if (this.cycleTimer) clearTimeout(this.cycleTimer);
    this.cycleTimer = null;
  }
  private clearPointWaitTimer() {
    if (this.pointWaitTimer) clearTimeout(this.pointWaitTimer);
    this.pointWaitTimer = null;
  }
  private stopPointAction() {
    this.pointActionController?.abort();
    this.pointActionController = null;
    this.clearPointWaitTimer();
    this.waitingForPoint = false;
    this.pointActionPending = false;
  }
  /** 已停止任务发生编辑后清除旧快照结果，避免把历史完成标记套到新点位。 */
  clearResult() {
    if (this.disposed || isRunActive(this.state)) return;
    this.task = null;
    this.succeeded = false;
    this.earlyFeedback = null;
    this.clearCycleTimer();
    this.stopPointAction();
    this.waitingForCycle = false;
    this.pendingDispatch = false;
    this.update({
      status: "idle",
      runId: "",
      goalId: "",
      taskId: "",
      taskName: "",
      index: 0,
      total: 0,
      completed: 0,
      cycle: 1,
      cycles: 1,
      pointName: "",
      message: "",
    });
  }
  async start(task: NavigationTask) {
    if (this.disposed || isRunActive(this.state)) return;
    if (!this.transport.available) {
      this.update({
        message:
          this.transport.unavailableReason || "导航通信尚未接入，任务未下发。",
      });
      return;
    }
    try {
      this.task = parseTasks(JSON.stringify({ version: 1, tasks: [task] }))[0];
      if (!this.task.points.length) throw new Error("请先添加任务点位。");
      if (this.task.points.some(point =>
        point.heightNeedsReview || (this.task?.planner === "pct" && !point.heightReference)))
        throw new Error("PCT 点位高度尚未核对，请确认每点的 Z 与地面／机体参考。");
      if (this.task.points.some(point => point.arrivalCommand?.trim())) {
        const error = this.pointActionExecutor?.ready() || (!this.pointActionExecutor ? "到点指令执行通道未接入。" : null);
        if (error) throw new Error(error);
      }
    } catch (error) {
      this.update({ message: (error as Error).message });
      return;
    }
    this.haltAfterCurrent = null;
    this.stopPointAction();
    this.waitingForCycle = false;
    this.replacingGoal = false;
    this.pendingDispatch = false;
    this.runSessionKey = this.transport.sessionKey || "";
    this.update({
      runId: createTaskId(),
      taskId: task.id,
      taskName: task.name,
      index: 0,
      total: task.points.length * (this.task.repeatCount ?? 1),
      completed: 0,
      cycle: 1,
      cycles: this.task.repeatCount ?? 1,
    });
    await this.dispatch();
  }
  /** 每次仅发送当前索引；接受响应不推进进度，等待终态反馈。 */
  private async dispatch() {
    if (this.disposed || !this.task) return;
    const point = this.task.points[this.state.index];
    // 轮次结算不依赖下一目标的派发门禁，避免最终到点后仍等待导航就绪。
    if (!point) {
      this.pendingDispatch = false;
      this.completeCycle();
      return;
    }
    if (this.transport.deferUntilReady && !this.transport.available) {
      this.pendingDispatch = true;
      this.update({ status: "awaiting_ready", goalId: "", pointName: this.task.points[this.state.index]?.name || "",
        message: this.transport.unavailableReason || "等待导航端就绪后下发下一点。" });
      return;
    }
    this.pendingDispatch = false;
    this.succeeded = false;
    this.earlyFeedback = null;
    this.stopPointAction();
    const runId = this.state.runId,
      goalId = createTaskId();
    this.update({
      status: "sending",
      goalId,
      pointName: point.name,
      message: `正在下发第 ${this.state.index + 1} 个点：${point.name}`,
    });
    try {
      const result = await this.transport.sendGoal({
        runId,
        goalId,
        taskId: this.task.id,
        frame: this.task.frame,
        index: this.state.index,
        point: { ...point },
      });
      if (
        this.disposed ||
        this.state.runId !== runId ||
        this.state.goalId !== goalId ||
        this.state.status !== "sending"
      )
        return;
      if (result.retryWhenReady && this.transport.deferUntilReady) {
        this.pendingDispatch = true;
        this.update({ status: "awaiting_ready", goalId: "", message: result.message });
        return;
      }
      this.update({
        status: result.ok ? "running" : result.uncertain ? "unknown" : "failed",
        message: result.message,
      });
      const feedback = this.earlyFeedback;
      this.earlyFeedback = null;
      if (result.ok && this.earlyProgress)
        this.receiveProgress(this.earlyProgress);
      this.earlyProgress = null;
      if (result.ok && feedback) this.receive(feedback);
    } catch (error) {
      if (
        !this.disposed &&
        this.state.runId === runId &&
        this.state.goalId === goalId
      )
        this.update({
          status: "failed",
          message: `目标下发失败：${(error as Error).message}`,
        });
    }
  }
  /** 到点后只保留待派发意图，不生成编号；状态更新后再下发唯一目标。 */
  private tryPendingDispatch() {
    if (!this.pendingDispatch || this.disposed || this.haltAfterCurrent || this.state.status !== "awaiting_ready") return;
    if (this.runSessionKey !== (this.transport.sessionKey || "")) {
      this.pendingDispatch = false;
      this.update({ status: "unknown", message: "导航连接或协议已变化，未向新目标机续发任务。" });
      return;
    }
    if (!this.transport.available) return;
    this.pendingDispatch = false;
    void this.dispatch();
  }
  /** 下一轮只在完整一轮到达后计时；等待期间保持任务锁，取消不会再下发目标。 */
  private completeCycle() {
    if (!this.task) return;
    if (this.state.cycle >= this.state.cycles) {
      this.update({ status: "completed", goalId: "", message: "全部循环已完成。" });
      return;
    }
    this.waitingForCycle = true;
    this.cycleDeadline = Date.now() + (this.task.loopIntervalSeconds ?? 0) * 1000;
    this.scheduleCycle();
  }
  private scheduleCycle() {
    this.clearCycleTimer();
    if (!this.waitingForCycle) return;
    const remaining = Math.max(0, this.cycleDeadline - Date.now());
    this.update({ status: "waiting", goalId: "", message: `第 ${this.state.cycle} 轮完成，${(remaining / 1000).toFixed(0)} 秒后开始下一轮。` });
    this.cycleTimer = setTimeout(() => {
      if (this.disposed || !this.waitingForCycle || this.state.status !== "waiting") return;
      this.waitingForCycle = false;
      this.update({ cycle: this.state.cycle + 1, index: 0 });
      void this.dispatch();
    }, remaining);
  }
  /** 到点后先执行快照中的命令，再从命令成功时起计等待时间。 */
  private startPointAction() {
    if (!this.task || !this.pointActionPending || this.haltAfterCurrent || this.state.status !== "running") return;
    const point = this.task.points[this.state.index];
    if (!point) return;
    const command = point.arrivalCommand?.trim() || "";
    if (!command) {
      this.schedulePointWait(point.waitAfterCommandSeconds ?? 0);
      return;
    }
    const executor = this.pointActionExecutor;
    if (!executor) {
      this.update({ status: "failed", message: `${point.name}：到点指令执行通道未接入。` });
      return;
    }
    const controller = new AbortController();
    this.pointActionController = controller;
    const runId = this.state.runId;
    const goalId = this.state.goalId;
    this.update({ status: "executing", message: `${point.name} 已到达，正在执行点位指令。` });
    void executor.run(command, controller.signal).then(result => {
      if (this.disposed || controller !== this.pointActionController ||
        runId !== this.state.runId || goalId !== this.state.goalId) return;
      this.pointActionController = null;
      if (!result.ok) {
        this.pointActionPending = false;
        this.update({ status: "failed", message: `${point.name}：${result.message}；未下发下一点。` });
        return;
      }
      this.schedulePointWait(point.waitAfterCommandSeconds ?? 0);
    }).catch(error => {
      if (this.disposed || controller !== this.pointActionController) return;
      this.pointActionController = null;
      this.pointActionPending = false;
      this.update({ status: "failed", message: `${point.name}：点位指令异常：${(error as Error).message}；未下发下一点。` });
    });
  }
  private schedulePointWait(seconds: number) {
    if (this.haltAfterCurrent) return;
    if (seconds <= 0) {
      this.finishPoint();
      return;
    }
    this.waitingForPoint = true;
    this.pointWaitRemaining = seconds * 1000;
    this.resumePointWait();
  }
  private resumePointWait() {
    this.clearPointWaitTimer();
    if (!this.waitingForPoint || this.haltAfterCurrent) return;
    this.pointWaitDeadline = Date.now() + this.pointWaitRemaining;
    this.update({ status: "waiting", message: `到点动作已完成，等待 ${(this.pointWaitRemaining / 1000).toFixed(1)} 秒后前往下一点。` });
    this.pointWaitTimer = setTimeout(() => {
      if (this.disposed || !this.waitingForPoint || this.state.status !== "waiting") return;
      this.waitingForPoint = false;
      this.pointWaitRemaining = 0;
      this.finishPoint();
    }, this.pointWaitRemaining);
  }
  private finishPoint() {
    this.pointActionPending = false;
    this.update({
      completed: (this.state.cycle - 1) * (this.task?.points.length ?? 0) + this.state.index + 1,
      message: `${this.state.pointName} 的到点动作已完成。`,
    });
    if (["running", "executing", "waiting"].includes(this.state.status)) this.advance();
  }
  /** 实时状态只更新当前编号；控制确认期间不覆盖待确认状态。 */
  private receiveProgress(progress: GoalProgress) {
    if (
      this.disposed ||
      !isRunActive(this.state) ||
      progress.runId !== this.state.runId ||
      progress.goalId !== this.state.goalId ||
      this.succeeded || this.replacingGoal
    )
      return;
    if (this.state.status === "sending") {
      this.earlyProgress = progress;
      return;
    }
    if (["pausing", "resuming", "cancelling"].includes(this.state.status)) {
      this.update({ message: progress.message });
      return;
    }
    this.update({ status: progress.status, message: progress.message });
  }
  private advance() {
    // 控制确认丢失时仍保留用户停止队列的意图，不能因迟到的到点消息续发。
    if (this.haltAfterCurrent) {
      this.update({
        status: this.haltAfterCurrent === "cancel" ? "cancelled" : "paused",
        message:
          this.haltAfterCurrent === "cancel"
            ? "当前点已到达，已停止剩余任务点。"
            : "当前点已到达，队列已暂停。",
      });
      return;
    }
    this.update({ index: this.state.index + 1 });
    void this.dispatch();
  }
  /** 暂停或控制确认期间收到成功结果仅记进度，继续确认后再发送下一点。 */
  receive(feedback: GoalFeedback) {
    if (
      this.disposed ||
      !isRunActive(this.state) ||
      feedback.runId !== this.state.runId ||
      feedback.goalId !== this.state.goalId ||
      this.succeeded || this.replacingGoal
    )
      return;
    if (this.state.status === "sending") {
      this.earlyFeedback ??= feedback;
      return;
    }
    if (feedback.status !== "succeeded") {
      this.update({
        status: feedback.status === "failed" ? "failed" : "cancelled",
        message: feedback.message || "当前点未完成，任务已停止，未下发下一点。",
      });
      return;
    }
    this.succeeded = true;
    // 同编号到点终态已消除临时阻塞或未知状态；保留人工暂停和取消中的队列意图。
    if (["blocked", "unknown"].includes(this.state.status))
      this.update({ status: "running" });
    const point = this.task?.points[this.state.index];
    this.pointActionPending = !!(point?.arrivalCommand?.trim() || (point?.waitAfterCommandSeconds ?? 0) > 0);
    if (this.pointActionPending) {
      this.update({ message: `${this.state.pointName} 已到达，等待执行到点动作。` });
      this.startPointAction();
    } else this.finishPoint();
  }
  /** 未执行点直接更新队列；当前点先确认取消旧请求，成功后以新 goalId 下发，旧反馈随后失效。 */
  async updatePoint(point: TaskPoint): Promise<CommandResult> {
    if (!this.task || !isRunActive(this.state) || this.replacingGoal)
      return { ok: false, message: "当前任务不可修改点位。" };
    const index = this.task.points.findIndex((item) => item.id === point.id);
    if (index < 0) return { ok: false, message: "运行快照中找不到该点位。" };
    if (point.heightNeedsReview || (this.task.planner === "pct" && !point.heightReference))
      return { ok: false, message: "PCT 点位高度未核对，保留当前目标不变。" };
    if (index !== this.state.index || this.waitingForCycle || this.pendingDispatch) {
      this.task.points[index] = { ...point };
      return { ok: true, message: "后续点位已更新，到达该点前使用新坐标。" };
    }
    if (!["running", "blocked", "unknown"].includes(this.state.status))
      return { ok: false, message: "当前目标正在切换或暂停，暂不能修改。" };
    const runId = this.state.runId, goalId = this.state.goalId;
    this.replacingGoal = true;
    this.update({ status: "cancelling", message: "正在取消旧目标，等待导航端确认。" });
    try {
      const result = await this.transport.control("cancel", { runId, goalId });
      if (this.disposed || this.state.runId !== runId || this.state.goalId !== goalId)
        return { ok: false, message: "运行目标已经变化，未重发。" };
      if (!result.ok) {
        this.update({ status: "unknown", message: `未确认旧目标已取消：${result.message}` });
        return result;
      }
      if (this.haltAfterCurrent === "cancel")
        return { ok: false, message: "机器级取消已请求，未重新下发目标。" };
      this.task.points[index] = { ...point };
      this.replacingGoal = false;
      await this.dispatch();
      return { ok: true, message: this.state.message };
    } catch (error) {
      this.update({ status: "unknown", message: `取消旧目标失败：${(error as Error).message}` });
      return { ok: false, uncertain: true, message: this.state.message };
    } finally { this.replacingGoal = false; }
  }
  async control(command: "pause" | "resume" | "cancel") {
    if (this.disposed || this.replacingGoal) return;
    const previous = this.state.status;
    const allowed =
      command === "pause"
        ? ["running", "waiting", "awaiting_ready", "blocked", "unknown"].includes(previous)
        : command === "resume"
          ? previous === "paused"
          : ["sending", "running", "paused", "blocked", "unknown", "executing", "waiting", "awaiting_ready"].includes(
              previous,
            );
    if (!allowed) return;
    if (command === "pause" || command === "cancel")
      this.haltAfterCurrent = command;
    const pending: RunStatus =
      command === "pause"
        ? "pausing"
        : command === "resume"
          ? "resuming"
          : "cancelling";
    const runId = this.state.runId,
      goalId = this.state.goalId;
    this.update({ status: pending });
    try {
      // 已到达但暂停在点间时，没有机器人目标需要继续或取消。
      const result = this.succeeded || this.waitingForCycle || this.pendingDispatch
        ? { ok: true, message: "" }
        : await this.transport.control(command, { runId, goalId });
      if (
        this.disposed ||
        this.state.runId !== runId ||
        this.state.goalId !== goalId ||
        this.state.status !== pending
      )
        return;
      if (!result.ok) {
        this.update({
          status: result.uncertain ? "unknown" : previous,
          message: result.message,
        });
        if (!result.uncertain && previous === "running" && this.succeeded) {
          if (this.pointActionPending) this.update({ status: "paused", message: "当前点已到达，点位指令等待继续后执行。" });
          else this.advance();
        }
        return;
      }
      if (command === "resume") this.haltAfterCurrent = null;
      if (command === "pause" && this.waitingForCycle) this.clearCycleTimer();
      if (command === "pause" && this.waitingForPoint) {
        this.pointWaitRemaining = Math.max(0, this.pointWaitDeadline - Date.now());
        this.clearPointWaitTimer();
      }
      if (command === "cancel" && this.waitingForCycle) { this.clearCycleTimer(); this.waitingForCycle = false; }
      if (command === "cancel") this.stopPointAction();
      this.update({
        status:
          command === "pause"
            ? "paused"
            : command === "resume"
              ? "running"
              : "cancelled",
        message:
          command === "pause"
            ? "任务已暂停。"
            : command === "resume"
              ? "任务继续执行。"
              : "任务已取消，未下发后续点位。",
      });
      if (command === "resume" && this.waitingForPoint) this.resumePointWait();
      else if (command === "resume" && this.pendingDispatch) {
        this.update({ status: "awaiting_ready" });
        this.tryPendingDispatch();
      }
      else if (command === "resume" && this.succeeded && !this.waitingForCycle) {
        if (this.pointActionPending) this.startPointAction();
        else this.advance();
      }
      if (command === "resume" && this.waitingForCycle) this.scheduleCycle();
      if (command === "cancel") this.pendingDispatch = false;
    } catch (error) {
      if (
        this.disposed ||
        this.state.runId !== runId ||
        this.state.goalId !== goalId ||
        this.state.status !== pending
      )
        return;
      this.update({
        status: previous,
        message: `控制失败：${(error as Error).message}`,
      });
      if (previous === "running" && this.succeeded) {
        if (this.pointActionPending) this.update({ status: "paused", message: "当前点已到达，点位指令等待继续后执行。" });
        else this.advance();
      }
    }
  }
  /** 用户显式取消当前 ROS 连接机器的目标时，先锁住本地队列，再等待机器级取消回执。 */
  async cancelMachineGoal(): Promise<CommandResult> {
    if (this.disposed || !this.transport.cancelMachineGoal)
      return { ok: false, message: "当前导航连接不支持机器级取消。" };
    const runId = this.state.runId;
    this.haltAfterCurrent = "cancel";
    this.stopPointAction();
    this.pendingDispatch = false;
    if (isRunActive(this.state)) this.update({ status: "cancelling", message: "正在取消当前机器的导航目标。" });
    let result: CommandResult;
    try {
      result = await this.transport.cancelMachineGoal();
    } catch (error) {
      result = { ok: false, uncertain: true, message: `机器级取消结果未知：${(error as Error).message}` };
    }
    if (this.disposed || this.state.runId !== runId) return result;
    if (result.ok) {
      this.clearCycleTimer();
      this.waitingForCycle = false;
      if (isRunActive(this.state)) this.update({ status: "cancelled", message: result.message });
    } else if (this.state.status === "cancelling") {
      this.update({ status: "unknown", message: result.message });
    }
    return result;
  }
  /** 卸载只解除反馈订阅；不把页面退出冒充为机器人取消确认。 */
  dispose() {
    this.disposed = true;
    this.clearCycleTimer();
    this.stopPointAction();
    this.unsubscribe();
    this.unsubscribeProgress?.();
    this.unsubscribeAvailability?.();
  }
}
