// 功能说明：校验 PCT 导航汇总状态，并集中定义安全的目标派发与终态判定。
export interface PctGoalContext {
  request_planid: string;
  last_result: string;
  request_completed: boolean;
  goal_active: boolean;
  request_sent: boolean;
  paused_by_user: boolean;
  paused_by_localization: boolean;
  paused_by_obstacle: boolean;
  recovery_active: boolean;
}

export interface PctNavigationStatus {
  source: "nav_path_dispatcher";
  code: number;
  state: string;
  nav_ready: boolean;
  goal_context: PctGoalContext;
}

const booleanFields = [
  "request_completed", "goal_active", "request_sent", "paused_by_user",
  "paused_by_localization", "paused_by_obstacle", "recovery_active",
] as const;

/** 只接受调度器协议；异常或缺失字段不能被误判为空闲。 */
export function parsePctNavigationStatus(message: unknown): PctNavigationStatus {
  const data = (message as { data?: unknown } | null)?.data;
  const raw: unknown = typeof data === "string" ? JSON.parse(data) : null;
  if (!raw || typeof raw !== "object") throw new Error("状态不是 JSON 对象");
  const status = raw as Record<string, unknown>;
  const context = status.goal_context;
  if (status.source !== "nav_path_dispatcher" || !Number.isInteger(status.code) ||
    typeof status.state !== "string" || typeof status.nav_ready !== "boolean" ||
    !context || typeof context !== "object")
    throw new Error("PCT 状态外层字段不完整");
  const goal = context as Record<string, unknown>;
  if (typeof goal.request_planid !== "string" || typeof goal.last_result !== "string" ||
    booleanFields.some(field => typeof goal[field] !== "boolean"))
    throw new Error("PCT 目标上下文字段不完整");
  return status as unknown as PctNavigationStatus;
}

export function pctCanDispatch(status: PctNavigationStatus): boolean {
  const goal = status.goal_context;
  return status.nav_ready && [1, 6, 7, 8].includes(status.code) &&
    !goal.goal_active && !goal.request_sent && !goal.paused_by_user &&
    !goal.paused_by_localization && !goal.paused_by_obstacle && !goal.recovery_active;
}

export function pctReached(status: PctNavigationStatus, goalId: string): boolean {
  const goal = status.goal_context;
  return goal.request_planid === goalId && status.code === 6 &&
    status.state === "GOAL_REACHED" && goal.request_completed &&
    goal.last_result === "reached" && !goal.goal_active;
}
