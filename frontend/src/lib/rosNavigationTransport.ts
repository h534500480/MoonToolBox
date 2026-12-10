// 功能说明：将默认 SCAN 导航话题协议转换为逐点执行器接口，保留请求关联与消息时效。
import type { RosLiveAdapter } from "./ros/liveAdapter";
import type { NavigationOwnership } from "./navigationOwnership";
import type {
  CommandResult,
  GoalFeedback,
  GoalProgress,
  GoalRequest,
  NavigationTransport,
} from "./navigationRunner";
import { parsePctNavigationStatus, pctCanDispatch, pctReached, type PctNavigationStatus } from "./pctNavigationStatus";

export type NavigationProtocol = "nav2" | "pct";

export const NAVIGATION_TOPICS = {
  request: "/nav2_goal_request",
  control: "/nav2_goal_control",
  context: "/nav2_goal_context",
  localization: "/nav_ndt_status",
} as const;
export const PCT_NAVIGATION_TOPICS = {
  request: "/nav_goal_request",
  control: "/nav_goal_control",
  status: "/nav_status",
  localization: "/nav_ndt_status",
} as const;
const pctStageLabels: Record<number, string> = {
  1: "就绪", 2: "全局规划中", 3: "导航中", 4: "恢复中", 5: "受阻",
  6: "已到点", 7: "导航失败", 8: "已取消", 9: "定位丢失",
  13: "控制超时", 14: "人工暂停", 16: "定位自动暂停", 17: "障碍自动暂停",
};
export const NAVIGATION_TIMEOUTS = {
  freshnessMs: 3000,
  acknowledgementMs: 8000,
};
const failures = new Set([
  "planner_server_unavailable",
  "planning_rejected",
  "planning_failed",
  "planning_empty_path",
  "path_transform_failed",
]);
const recovery = new Set([
  "odom_timeout",
  "no_goal_pose",
  "odom_frame_mismatch",
  "scan_exit_not_reached",
]);
const labels: Record<string, string> = {
  idle: "空闲",
  planning: "规划中",
  path_ready: "路径已就绪",
  paused: "人工暂停",
  paused_by_localization: "定位暂停",
  reached: "已到点",
  canceled: "已取消",
  planner_server_unavailable: "规划服务不可用",
  planning_rejected: "规划被拒绝",
  planning_failed: "规划失败",
  planning_empty_path: "规划路径为空",
  path_transform_failed: "路径坐标变换失败",
};
interface GoalContext {
  request_planid: string;
  last_result: string;
  request_completed: boolean;
  goal_active: boolean;
  request_sent: boolean;
  paused_by_user: boolean;
  paused_by_localization: boolean;
  paused_by_obstacle?: boolean;
  scan_state?: string;
}
export interface NavigationConnectionState {
  connected: boolean;
  connectionTarget: string;
  ready: boolean;
  contextFresh: boolean;
  localizationFresh: boolean;
  localization: number | null;
  stage: string;
  scanState: string;
  requestId: string;
  recoverableGoal: boolean;
  retainedPaused: boolean;
  message: string;
}
interface Pending {
  kind: "send" | "pause" | "resume" | "cancel";
  connectionEpoch: number;
  finish: (value: CommandResult) => void;
}
/** 接口只发布请求及控制，绝不直接操作速度闸门或借用定位初始化消息。 */
export class RosNavigationTransport implements NavigationTransport {
  private adapter: RosLiveAdapter | null = null;
  private source = "";
  private active: (GoalRequest & { source: string }) | null = null;
  private context: GoalContext | null = null;
  private pctStatus: PctNavigationStatus | null = null;
  private protocol: NavigationProtocol = "nav2";
  private availability = new Set<() => void>();
  private contextAt = 0;
  private localization: number | null = null;
  private localizationAt = 0;
  private pending: Pending | null = null;
  private recovery: { goalId: string; command: "pause" | "cancel"; connectionEpoch: number } | null = null;
  private contextSequence = 0;
  private machineCancel: {
    source: string;
    epoch: number;
    afterSequence: number;
    finish: (result: CommandResult) => void;
  } | null = null;
  private unsubscribers: (() => void)[] = [];
  private feedback = new Set<(value: GoalFeedback) => void>();
  private progress = new Set<(value: GoalProgress) => void>();
  private lastProgress = "";
  private protocolError = "";
  private connectionEpoch = 0;
  private timer: ReturnType<typeof setInterval>;
  constructor(
    private changed: (state: NavigationConnectionState) => void,
    private now: () => number = Date.now,
    private timeouts = NAVIGATION_TIMEOUTS,
    private ownership?: NavigationOwnership,
  ) {
    this.timer = setInterval(() => this.refresh(), 250);
  }
  get available() {
    return this.snapshot().ready;
  }
  get unavailableReason() {
    return this.snapshot().message;
  }
  get deferUntilReady() { return this.protocol === "pct"; }
  get sessionKey() { return `${this.source}:${this.protocol}`; }
  subscribeAvailability(listener: () => void) {
    this.availability.add(listener);
    return () => this.availability.delete(listener);
  }
  /** 模式切换复用同一个共享连接；运行中的目标不得跨协议接管。 */
  setProtocol(protocol: NavigationProtocol) {
    if (protocol === this.protocol) return;
    if (this.active || this.pending || this.machineCancel) throw new Error("当前导航目标尚未结束，不能切换协议。");
    this.protocol = protocol;
    this.bind(this.adapter, this.source);
  }
  /** 连接切换清空旧时效；运行中请求仍绑定原连接，不能在另一台机器人上恢复或取消。 */
  bind(adapter: RosLiveAdapter | null, source: string) {
    this.unsubscribers.splice(0).forEach((stop) => stop());
    this.adapter = adapter;
    this.source = source;
    this.resetFreshness();
    if (!adapter && !this.active) this.ownership?.dispose();
    if (adapter) {
      this.unsubscribers.push(
        adapter.subscribe(
          this.protocol === "pct" ? PCT_NAVIGATION_TOPICS.status : NAVIGATION_TOPICS.context,
          "std_msgs/msg/String",
          (message) => this.protocol === "pct" ? this.receivePctStatus(message) : this.receiveContext(message),
        ),
      );
      this.unsubscribers.push(
        adapter.subscribe(
          NAVIGATION_TOPICS.localization,
          "std_msgs/msg/UInt8",
          (message) => {
            const value = message?.data;
            this.localization =
              Number.isInteger(value) && value >= 0 && value <= 3
                ? value
                : null;
            this.localizationAt = this.now();
            this.refresh();
          },
        ),
      );
    }
    this.refresh();
  }
  connectionChanged(connected: boolean) {
    if (!connected) this.resetFreshness();
    this.refresh();
  }
  private resetFreshness() {
    this.machineCancel?.finish({ ok: false, uncertain: true, message: "ROS 连接已切换或断开，取消结果未知。" });
    this.connectionEpoch++;
    this.context = null;
    this.pctStatus = null;
    this.contextAt = 0;
    this.localization = null;
    this.localizationAt = 0;
    this.lastProgress = "";
    this.protocolError = "";
  }
  snapshot(): NavigationConnectionState {
    if (this.protocol === "pct") return this.pctSnapshot();
    const connected = !!this.adapter?.getConnectionSnapshot().connected;
    const contextFresh =
      connected &&
      !!this.context &&
      this.now() - this.contextAt <= this.timeouts.freshnessMs;
    const localizationFresh =
      connected &&
      this.localization !== null &&
      this.now() - this.localizationAt <= this.timeouts.freshnessMs;
    const localized =
      localizationFresh && (this.localization === 1 || this.localization === 2);
    const context = this.context;
    const idle =
      context &&
      !context.goal_active &&
      !context.request_sent &&
      !context.paused_by_user &&
      !context.paused_by_localization &&
      (context.last_result === "idle" ||
        context.last_result === "canceled" ||
        failures.has(context.last_result) ||
        (context.last_result === "reached" && context.request_completed));
    const owned =
      !this.ownership ||
      (this.active
        ? this.ownership.owns(this.source)
        : this.ownership.available(this.source));
    const recoverableGoal = !!(
      contextFresh &&
      context?.request_planid &&
      failures.has(context.last_result) &&
      (context.goal_active || context.request_sent || context.paused_by_user || context.paused_by_localization) &&
      !this.active &&
      !this.pending &&
      owned
    );
    const message = !connected
      ? "请连接 ROS，任务未下发。"
      : !owned
        ? "导航控制权被其他页面占用或浏览器存储不可用。"
        : this.active && this.active.source !== this.source
          ? "连接目标已改变，请切回原导航连接。"
          : !contextFresh
            ? this.protocolError || "导航状态未收到或已超时，队列等待。"
            : !localizationFresh
              ? "定位状态未收到或已超时，队列等待。"
              : !localized
                ? `定位${this.localization === 0 ? "无效" : "异常"}，队列等待。`
                : !idle
                  ? context && failures.has(context.last_result)
                    ? context.request_planid
                      ? `${labels[context.last_result]}，但导航端仍有活动或等待的目标。`
                      : `${labels[context.last_result]}，目标无编号；不可接管暂停，仍可取消当前机器导航。`
                    : "导航端仍有活动或暂停的目标。"
                  : "导航就绪";
    return {
      connected,
      connectionTarget: this.source,
      ready: !!(
        owned &&
        contextFresh &&
        localized &&
        idle &&
        !this.active &&
        !this.pending
      ),
      contextFresh,
      localizationFresh,
      localization: localizationFresh ? this.localization : null,
      stage:
        contextFresh && context
          ? labels[context.last_result] ||
            (recovery.has(context.last_result)
              ? "恢复重规划中"
              : context.last_result)
          : "状态未知",
      scanState: contextFresh ? context?.scan_state || "—" : "—",
      requestId: contextFresh ? context?.request_planid || "" : "",
      recoverableGoal,
      retainedPaused: !!(contextFresh && context?.paused_by_user),
      message,
    };
  }
  private pctSnapshot(): NavigationConnectionState {
    const connected = !!this.adapter?.getConnectionSnapshot().connected;
    const contextFresh = connected && !!this.pctStatus && this.now() - this.contextAt <= this.timeouts.freshnessMs;
    const localizationFresh = connected && this.localization !== null && this.now() - this.localizationAt <= this.timeouts.freshnessMs;
    const localized = localizationFresh && [1, 2].includes(this.localization ?? -1);
    const status = this.pctStatus;
    const goal = status?.goal_context;
    const owned = !this.ownership || (this.active ? this.ownership.owns(this.source) : this.ownership.available(this.source));
    const ready = !!(owned && contextFresh && localized && status && pctCanDispatch(status) && !this.active && !this.pending);
    const message = !connected ? "请连接 ROS，任务未下发。" : !owned ? "导航控制权被其他页面占用。" :
      this.active && this.active.source !== this.source ? "连接目标已改变，请切回原导航连接。" :
      !contextFresh ? this.protocolError || "PCT 导航状态未收到或已超时，队列等待。" :
      !localizationFresh ? "定位状态未收到或已超时，队列等待。" :
      !localized ? "定位不可用，队列等待。" :
      !status?.nav_ready ? "PCT 导航端尚未就绪，队列等待。" :
      !status || !pctCanDispatch(status) ? "导航端仍有活动、暂停或恢复中的目标。" : "PCT 导航就绪";
    return { connected, connectionTarget: this.source, ready, contextFresh, localizationFresh,
      localization: localizationFresh ? this.localization : null,
      stage: contextFresh && status ? pctStageLabels[status.code] || `未知状态 ${status.code}` : "状态未知",
      scanState: contextFresh && status ? status.state : "—",
      requestId: contextFresh ? goal?.request_planid || "" : "",
      recoverableGoal: false, retainedPaused: !!(contextFresh && goal?.paused_by_user), message };
  }
  private receivePctStatus(message: unknown) {
    try {
      this.pctStatus = parsePctNavigationStatus(message);
      this.context = this.pctStatus.goal_context;
      this.contextAt = this.now();
      this.contextSequence++;
      this.protocolError = "";
      this.processMachineCancelContext();
      this.processPctStatus();
    } catch (error) {
      this.pctStatus = null;
      this.context = null;
      this.protocolError = `PCT 导航状态格式异常：${(error as Error).message}`;
    }
    this.refresh();
  }
  private receiveContext(message: unknown) {
    try {
      const raw = JSON.parse((message as { data: string }).data);
      if (
        !raw ||
        typeof raw.request_planid !== "string" ||
        typeof raw.last_result !== "string" ||
        [
          "request_completed",
          "goal_active",
          "request_sent",
          "paused_by_user",
          "paused_by_localization",
        ].some((key) => typeof raw[key] !== "boolean")
      )
        throw Error("字段不符合 SCAN context 协议");
      this.context = raw;
      this.contextAt = this.now();
      this.contextSequence++;
      this.protocolError = "";
      this.processMachineCancelContext();
      this.processRecoveryContext();
      this.processContext();
    } catch {
      this.context = null;
      this.protocolError = "导航状态格式异常，请确认使用 SCAN 导航链路。";
    }
    this.refresh();
  }
  private publishProgress(status: GoalProgress["status"], message: string) {
    if (!this.active) return;
    const signature = `${this.active.goalId}:${status}:${message}`;
    if (signature === this.lastProgress) return;
    this.lastProgress = signature;
    const { runId, goalId } = this.active;
    this.progress.forEach((listener) =>
      listener({ runId, goalId, status, message }),
    );
  }
  private refresh() {
    this.ownership?.refresh();
    const state = this.snapshot();
    this.changed(state);
    this.availability.forEach(listener => listener());
    if (this.protocol === "pct") { this.refreshPct(state); return; }
    this.processRecoveryContext();
    if (!this.active) return;
    if (
      (this.ownership && !this.ownership.owns(this.source)) ||
      this.active.source !== this.source ||
      !state.connected ||
      !state.contextFresh
    ) {
      this.publishProgress("unknown", state.message);
      return;
    }
    if (this.context?.request_planid !== this.active.goalId) {
      if (this.pending?.kind !== "send")
        this.publishProgress(
          "unknown",
          "导航请求编号已改变，停止队列推进；请核对其他控制端。",
        );
      return;
    }
    if (
      !state.localizationFresh ||
      ![1, 2].includes(state.localization ?? -1)
    ) {
      this.publishProgress("blocked", state.message);
      return;
    }
    this.processContext();
  }
  private refreshPct(state: NavigationConnectionState) {
    if (!this.active) return;
    if ((this.ownership && !this.ownership.owns(this.source)) || this.active.source !== this.source ||
      !state.connected || !state.contextFresh) {
      this.publishProgress("unknown", state.message);
      return;
    }
    if (this.pctStatus?.goal_context.request_planid !== this.active.goalId) {
      if (this.pending?.kind !== "send") this.publishProgress("unknown", "PCT 目标编号已改变，停止队列推进。");
      return;
    }
    this.processPctStatus();
  }
  /** PCT 的完成、失败和暂停均以同一份 /nav_status 为准。 */
  private processPctStatus() {
    const status = this.pctStatus, request = this.active;
    if (!status || !request || request.source !== this.source ||
      !this.adapter?.getConnectionSnapshot().connected ||
      (this.ownership && !this.ownership.owns(this.source))) return;
    const goal = status.goal_context;
    if (goal.request_planid !== request.goalId) {
      if (this.pending?.kind === "cancel" && goal.request_planid === "" && status.code === 8 &&
        goal.last_result === "canceled" && !goal.goal_active && !goal.request_sent) {
        this.pending.finish({ ok: true, message: "导航端已确认取消。" });
        this.finish("cancelled", "导航端已取消当前目标。");
      }
      return;
    }
    if (this.pending?.kind === "send") this.pending.finish({ ok: true, message: "PCT 导航端已缓存目标。" });
    if (status.code === 8 && goal.last_result === "canceled" && !goal.goal_active && !goal.request_sent) {
      this.finish("cancelled", "PCT 导航端已取消。");
      return;
    }
    if (status.code === 14 && goal.paused_by_user) {
      if (this.pending?.kind === "pause") this.pending.finish({ ok: true, message: "导航端已确认暂停。" });
      this.publishProgress("paused", "PCT 导航端已人工暂停。");
      return;
    }
    if (goal.paused_by_user) {
      this.publishProgress("paused", "PCT 目标保持人工暂停，等待状态确认。");
      return;
    }
    if (this.pending?.kind === "resume" && !goal.paused_by_user && !goal.paused_by_localization)
      this.pending.finish({ ok: true, message: "导航端已确认继续。" });
    if (pctReached(status, request.goalId)) {
      this.finish("succeeded", "PCT 导航端已确认到点（不保证最终朝向）。");
      return;
    }
    if (status.code === 7) {
      this.finish("failed", "PCT 导航端报告目标失败。");
      return;
    }
    if ([5, 9, 13, 16, 17].includes(status.code) || goal.paused_by_localization || goal.paused_by_obstacle) {
      this.publishProgress("blocked", pctStageLabels[status.code] || "导航端自动暂停，等待恢复。");
      return;
    }
    if (![2, 3, 4].includes(status.code)) {
      this.publishProgress("unknown", `PCT 状态 ${status.code}/${status.state} 尚不能判定当前目标结果。`);
      return;
    }
    if (!this.snapshot().localizationFresh || ![1, 2].includes(this.localization ?? -1)) {
      this.publishProgress("blocked", "定位状态未就绪，等待恢复。");
      return;
    }
    this.publishProgress("running", pctStageLabels[status.code] || `PCT 阶段：${status.state}`);
  }
  /** 机器级取消不依赖前端任务编号，只接受发送后、同一连接上的明确取消终态。 */
  private processMachineCancelContext() {
    const pending = this.machineCancel;
    const context = this.context;
    if (!pending || !context || pending.source !== this.source ||
      pending.epoch !== this.connectionEpoch || this.contextSequence <= pending.afterSequence ||
      !this.adapter?.getConnectionSnapshot().connected)
      return;
    if (context.last_result === "canceled" && (this.protocol !== "pct" || this.pctStatus?.code === 8) && !context.goal_active && !context.request_sent &&
      !context.paused_by_user && !context.paused_by_localization) {
      pending.finish({ ok: true, message: "当前机器导航端已确认取消。" });
      if (this.active?.source === pending.source)
        this.finish("cancelled", "当前机器导航端已确认取消。");
    }
  }
  /** 残留目标控制只接受发送前捕获的编号；空编号取消回执仅在同一连接周期内确认。 */
  private processRecoveryContext() {
    const recovery = this.recovery;
    const context = this.context;
    if (!recovery || !context || !this.pending || this.pending.kind !== recovery.command ||
      recovery.connectionEpoch !== this.connectionEpoch || !this.adapter?.getConnectionSnapshot().connected ||
      (this.ownership && !this.ownership.owns(this.source)))
      return;
    if (recovery.command === "pause") {
      if (context.request_planid === recovery.goalId && context.paused_by_user)
        this.pending.finish({ ok: true, message: "导航端已确认残留目标暂停。" });
      return;
    }
    if ((context.request_planid === recovery.goalId || context.request_planid === "") &&
      context.last_result === "canceled" && !context.goal_active && !context.request_sent)
      this.pending.finish({ ok: true, message: "导航端已确认残留目标取消。" });
  }
  /** 只有当前请求的明确到点终态才回报成功；恢复原因与 WAIT_TARGET 均不是完成。 */
  private processContext() {
    const context = this.context,
      request = this.active;
    if (
      !context ||
      !request ||
      (this.ownership && !this.ownership.owns(this.source)) ||
      request.source !== this.source ||
      !this.adapter?.getConnectionSnapshot().connected
    )
      return;
    if (context.request_planid !== request.goalId) {
      if (
        this.pending?.kind === "cancel" &&
        this.pending.connectionEpoch === this.connectionEpoch &&
        context.request_planid === "" &&
        context.last_result === "canceled" &&
        !context.goal_active &&
        !context.request_sent
      ) {
        this.pending.finish({ ok: true, message: "导航端已确认取消。" });
        this.finish("cancelled", "导航端已取消当前请求。");
      }
      return;
    }
    if (this.pending?.kind === "send" && context.last_result !== "idle")
      this.pending.finish({ ok: true, message: "导航端已确认当前请求。" });
    const planningFailure = failures.has(context.last_result);
    const targetStillHeld = context.goal_active || context.request_sent ||
      context.paused_by_user || context.paused_by_localization;
    if (planningFailure && !targetStillHeld) {
      this.finish("failed", labels[context.last_result]);
      return;
    }
    if (context.last_result === "canceled") {
      this.pending?.finish({
        ok: this.pending.kind === "cancel",
        message: "导航端已取消。",
      });
      this.finish("cancelled", "导航端已取消。");
      return;
    }
    if (this.pending?.kind === "pause" && context.paused_by_user)
      this.pending.finish({ ok: true, message: "导航端已确认暂停。" });
    if (context.paused_by_user || context.last_result === "paused") {
      this.publishProgress("paused", "已由导航端确认人工暂停。");
      return;
    }
    if (
      context.paused_by_localization ||
      context.last_result === "paused_by_localization"
    ) {
      this.publishProgress("blocked", "导航端因定位异常暂停，等待定位恢复。");
      return;
    }
    const health = this.snapshot();
    if (
      this.now() - this.contextAt > this.timeouts.freshnessMs ||
      !health.localizationFresh ||
      ![1, 2].includes(health.localization ?? -1)
    )
      return;
    const reached =
      context.request_completed && context.last_result === "reached";
    if (
      this.pending?.kind === "resume" &&
      !context.paused_by_user &&
      !context.paused_by_localization &&
      (context.request_sent ||
        context.goal_active ||
        reached ||
        context.last_result === "path_ready")
    )
      this.pending.finish({ ok: true, message: "导航端已确认恢复。" });
    if (planningFailure) {
      this.publishProgress("unknown", `${labels[context.last_result]}，导航端仍保留目标；可尝试暂停或取消。`);
      return;
    }
    if (reached) {
      if (this.pending?.kind === "pause")
        this.pending.finish({
          ok: false,
          message: "当前点已经到达，暂停未执行。",
        });
      if (this.pending?.kind === "cancel")
        this.pending.finish({
          ok: true,
          message: "当前点已经到达，停止后续队列。",
        });
      this.publishProgress("running", "导航端已确认当前点到达。");
      this.finish(
        "succeeded",
        "导航端已确认到点（位置条件，不代表最终朝向达标）。",
      );
      return;
    }
    this.publishProgress(
      "running",
      labels[context.last_result] ||
        (recovery.has(context.last_result)
          ? `恢复重规划中：${context.last_result}`
          : `导航阶段：${context.last_result}`),
    );
  }
  private finish(status: GoalFeedback["status"], message: string) {
    const request = this.active;
    if (!request) return;
    this.pending?.finish({
      ok: status === "cancelled" && this.pending.kind === "cancel",
      message,
    });
    this.active = null;
    this.lastProgress = "";
    this.feedback.forEach((listener) =>
      listener({
        runId: request.runId,
        goalId: request.goalId,
        status,
        message,
      }),
    );
  }
  /** 发布成功不代表接受；等待关联 context，超时按状态未知处理且不自动重发。 */
  private awaitAcknowledgement(
    kind: Pending["kind"],
    publish: () => void | Promise<void>,
  ): Promise<CommandResult> {
    return new Promise((resolve) => {
      const timer = setTimeout(
        () =>
          pending.finish({
            ok: false,
            uncertain: true,
            message: "等待导航确认超时，实际状态未知；未重发请求。",
          }),
        this.timeouts.acknowledgementMs,
      );
      const pending: Pending = {
        kind,
        connectionEpoch: this.connectionEpoch,
        finish: (value) => {
          if (this.pending !== pending) return;
          clearTimeout(timer);
          this.pending = null;
          resolve(value);
        },
      };
      this.pending = pending;
      const onPublishError = (error: unknown) => {
        pending.finish({
          ok: false,
          uncertain: true,
          message: `发送结果未知：${(error as Error).message}`,
        });
      };
      try {
        void Promise.resolve(publish()).catch(onPublishError);
      } catch (error) {
        onPublishError(error);
      }
    });
  }
  async sendGoal(request: GoalRequest): Promise<CommandResult> {
    if (this.protocol === "pct" && (request.frame !== "map" || !request.goalId ||
      [request.point.x, request.point.y, request.point.z, request.point.yaw].some(value => !Number.isFinite(value))))
      return { ok: false, message: "PCT 目标必须使用 map 坐标系和有限的 XYZ/yaw 数值。" };
    if (this.protocol === "pct" && (request.point.heightNeedsReview ||
      !["ground", "body"].includes(request.point.heightReference ?? "")))
      return { ok: false, message: "PCT 点位高度来源未核对；请确认地面或机体高度后再下发。" };
    if (!this.available || !this.adapter)
      return Promise.resolve({ ok: false, retryWhenReady: this.protocol === "pct" && !!this.adapter,
        message: this.unavailableReason });
    const source = this.source;
    if (this.ownership && !(await this.ownership.acquire(this.source)))
      return { ok: false, message: "未取得导航控制权，目标未发送。" };
    if (source !== this.source)
      return { ok: false, message: "连接目标已改变，目标未发送。" };
    if (!this.available || !this.adapter)
      return { ok: false, retryWhenReady: this.protocol === "pct" && !!this.adapter,
        message: this.unavailableReason };
    this.active = { ...request, source: this.source };
    const data = JSON.stringify({
      request_planid: request.goalId,
      pose: {
        frame_id: request.frame,
        x: request.point.x,
        y: request.point.y,
        z: request.point.z,
        ...(this.protocol === "pct" ? { height_reference: request.point.heightReference } : {}),
        yaw: request.point.yaw,
      },
      context: {
        task_id: request.taskId,
        run_id: request.runId,
        point_index: request.index + 1,
        point_name: request.point.name,
      },
    });
    return this.awaitAcknowledgement("send", () =>
      this.adapter!.publish(this.protocol === "pct" ? PCT_NAVIGATION_TOPICS.request : NAVIGATION_TOPICS.request, "std_msgs/msg/String", {
        data,
      }),
    );
  }
  control(
    command: "pause" | "resume" | "cancel",
    request: { runId: string; goalId: string },
  ): Promise<CommandResult> {
    const health = this.snapshot();
    if (
      !this.active ||
      (this.ownership && !this.ownership.owns(this.source)) ||
      this.active.goalId !== request.goalId ||
      this.active.runId !== request.runId ||
      this.active.source !== this.source ||
      !health.contextFresh ||
      this.context?.request_planid !== request.goalId ||
      this.pending ||
      !this.adapter
    )
      return Promise.resolve({
        ok: false,
        message: "无法确认当前目标归属或仍在等待确认，控制未发送。",
      });
    if (
      command === "resume" &&
      (!health.localizationFresh ||
        ![1, 2].includes(health.localization ?? -1) ||
        this.context.paused_by_localization ||
        (this.protocol === "pct" && this.context.paused_by_obstacle) ||
        !this.context.paused_by_user)
    )
      return Promise.resolve({
        ok: false,
        message: "定位未恢复或目标不是人工暂停，不能继续。",
      });
    return this.awaitAcknowledgement(command, () =>
      this.adapter!.publish(this.protocol === "pct" ? PCT_NAVIGATION_TOPICS.control : NAVIGATION_TOPICS.control, "std_msgs/msg/String", {
        data: JSON.stringify({ command }),
      }),
    );
  }
  /** 页面丢失本地执行会话时，显式接管同编号的规划失败残留目标；协议控制消息不带编号，发送前必须重验上下文。 */
  async recoverHeldGoal(command: "pause" | "cancel", goalId: string): Promise<CommandResult> {
    if (!goalId || !this.snapshot().recoverableGoal || this.context?.request_planid !== goalId ||
      !this.ownership || !this.adapter)
      return { ok: false, message: "残留目标已变化或不可接管，未发送控制。" };
    const source = this.source;
    const epoch = this.connectionEpoch;
    if (!(await this.ownership.acquire(source)))
      return { ok: false, message: "其他页面持有导航控制权，未发送控制。" };
    const context = this.context;
    if (source !== this.source || epoch !== this.connectionEpoch ||
      !this.snapshot().recoverableGoal || context?.request_planid !== goalId ||
      !failures.has(context.last_result) || this.active || this.pending ||
      (command === "pause" && context.paused_by_user)) {
      this.ownership.dispose();
      return { ok: false, message: "残留目标状态已变化，未发送控制。" };
    }
    this.recovery = { goalId, command, connectionEpoch: this.connectionEpoch };
    try {
      return await this.awaitAcknowledgement(command, () =>
        this.adapter!.publish(this.protocol === "pct" ? PCT_NAVIGATION_TOPICS.control : NAVIGATION_TOPICS.control, "std_msgs/msg/String", {
          data: JSON.stringify({ command }),
        }),
      );
    } finally {
      this.recovery = null;
      if (!this.active) this.ownership.dispose();
      this.refresh();
    }
  }
  /** 当前连接机器的全局取消：不携带 request_planid，也不要求本页面持有该任务。 */
  cancelMachineGoal(): Promise<CommandResult> {
    if (!this.adapter?.getConnectionSnapshot().connected)
      return Promise.resolve({ ok: false, message: "ROS 未连接，取消命令未发送。" });
    if (this.machineCancel)
      return Promise.resolve({ ok: false, message: "正在等待上一次机器级取消确认。" });
    const source = this.source;
    const epoch = this.connectionEpoch;
    const afterSequence = this.contextSequence;
    return new Promise((resolve) => {
      const timer = setTimeout(() => pending.finish({
        ok: false,
        uncertain: true,
        message: "取消命令已发送，但未收到导航端取消回执；实际状态未知。",
      }), this.timeouts.acknowledgementMs);
      const pending = {
        source,
        epoch,
        afterSequence,
        finish: (result: CommandResult) => {
          if (this.machineCancel !== pending) return;
          clearTimeout(timer);
          this.machineCancel = null;
          resolve(result);
        },
      };
      this.machineCancel = pending;
      try {
        const sent = this.adapter!.publish(this.protocol === "pct" ? PCT_NAVIGATION_TOPICS.control : NAVIGATION_TOPICS.control, "std_msgs/msg/String", {
          data: JSON.stringify({ command: "cancel" }),
        });
        void Promise.resolve(sent).catch((error: unknown) => {
          pending.finish({ ok: false, uncertain: true, message: `取消命令发送结果未知：${(error as Error).message}` });
        });
      } catch (error) {
        pending.finish({ ok: false, message: `取消命令未发送：${(error as Error).message}` });
      }
    });
  }
  subscribe(listener: (value: GoalFeedback) => void) {
    this.feedback.add(listener);
    return () => {
      this.feedback.delete(listener);
    };
  }
  subscribeProgress(listener: (value: GoalProgress) => void) {
    this.progress.add(listener);
    return () => {
      this.progress.delete(listener);
    };
  }
  dispose() {
    this.ownership?.dispose();
    clearInterval(this.timer);
    this.pending?.finish({
      ok: false,
      uncertain: true,
      message: "页面连接已关闭，导航实际状态未知。",
    });
    this.machineCancel?.finish({ ok: false, uncertain: true, message: "页面连接已关闭，取消结果未知。" });
    this.unsubscribers.splice(0).forEach((stop) => stop());
    this.feedback.clear();
    this.progress.clear();
    this.availability.clear();
  }
}
