// 功能说明：使用隔离消息源验证 ROS 协议关联、逐点队列、控制确认与断流保护。
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import ts from "typescript";
const compile = (source) =>
  `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64")}`;
const tasks = compile(
  await readFile(
    new URL("../src/lib/navigationTasks.ts", import.meta.url),
    "utf8",
  ),
);
const runnerCode = (
  await readFile(
    new URL("../src/lib/navigationRunner.ts", import.meta.url),
    "utf8",
  )
).replace(/from ["']\.\/navigationTasks["']/, `from '${tasks}'`);
const { NavigationRunner } = await import(compile(runnerCode));
const pctStatusModule = compile(await readFile(new URL("../src/lib/pctNavigationStatus.ts", import.meta.url), "utf8"));
const transportSource = (await readFile(new URL("../src/lib/rosNavigationTransport.ts", import.meta.url), "utf8"))
  .replace(/from ["']\.\/pctNavigationStatus["']/, `from '${pctStatusModule}'`);
const { RosNavigationTransport } = await import(compile(transportSource));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const goalContext = (id, result = "path_ready", extra = {}) => ({
  request_planid: id,
  last_result: result,
  goal_active: result === "path_ready",
  request_sent: result === "planning" || result === "path_ready",
  request_completed: result === "reached",
  paused_by_user: false,
  paused_by_localization: false,
  ...extra,
});
function harness(withOwnership = false) {
  let now = 10000,
    connected = true;
  const listeners = new Map(),
    sent = [];
  const adapter = {
    getConnectionSnapshot: () => ({ connected }),
    subscribe: (topic, type, cb) => {
      listeners.set(topic, cb);
      return () => listeners.delete(topic);
    },
    publish: (topic, type, msg) =>
      sent.push({ topic, type, data: JSON.parse(msg.data) }),
  };
  const ownership = withOwnership ? {
    available: () => true,
    acquire: async () => true,
    owns: () => true,
    refresh: () => {},
    dispose: () => {},
  } : undefined;
  const transport = new RosNavigationTransport(
    () => {},
    () => now,
    { freshnessMs: 3000, acknowledgementMs: 40 },
    ownership,
  );
  transport.bind(adapter, "robot-a");
  const context = (id, result, extra) =>
    listeners.get("/nav2_goal_context")({
      data: JSON.stringify(goalContext(id, result, extra)),
    });
  const loc = (value) => listeners.get("/nav_ndt_status")({ data: value });
  loc(1);
  context("", "idle");
  const runner = new NavigationRunner(transport, () => {});
  const task = {
    id: "task",
    name: "任务",
    frame: "map",
    createdAt: new Date().toISOString(),
    points: [0, 1, 2].map((i) => ({
      id: `p${i}`,
      name: `点${i}`,
      x: i,
      y: 1,
      z: 0.3,
      roll: 0.2,
      pitch: 0.1,
      yaw: 0.5,
    })),
  };
  return {
    transport,
    runner,
    task,
    sent,
    context,
    loc,
    advance: (t) => {
      now += t;
      transport.connectionChanged(connected);
    },
    disconnect: () => {
      connected = false;
      transport.connectionChanged(false);
    },
    reconnect: () => {
      connected = true;
      transport.connectionChanged(true);
    },
    dispose: () => {
      runner.dispose();
      transport.dispose();
    },
    id: () =>
      sent.filter((m) => m.topic === "/nav2_goal_request").at(-1)?.data
        .request_planid,
  };
}
{
  const h = harness(true);
  h.context("orphan", "planning_failed", { request_sent: true });
  assert.equal(h.transport.snapshot().recoverableGoal, true);
  const cancellation = h.transport.recoverHeldGoal("cancel", "orphan");
  await tick();
  assert.deepEqual(h.sent.at(-1).data, { command: "cancel" });
  h.context("", "canceled");
  assert.equal((await cancellation).ok, true);
  assert.equal(h.transport.snapshot().recoverableGoal, false);
  h.dispose();
}
{
  const h = harness(true);
  h.context("orphan", "planning_failed", { goal_active: true });
  const pause = h.transport.recoverHeldGoal("pause", "orphan");
  await tick();
  h.context("orphan", "planning_failed", { goal_active: true, paused_by_user: true });
  assert.equal((await pause).ok, true);
  assert.equal(h.transport.snapshot().retainedPaused, true);
  assert.equal(h.sent.filter((message) => message.topic === "/nav2_goal_request").length, 0);
  h.dispose();
}
{
  const h = harness(true);
  h.context("orphan", "planning_failed", { request_sent: true });
  h.context("another", "planning_failed", { request_sent: true });
  assert.equal((await h.transport.recoverHeldGoal("cancel", "orphan")).ok, false);
  assert.equal(h.sent.length, 0);
  h.dispose();
}
{
  const h = harness(true);
  h.context("", "planning_failed", { goal_active: true });
  assert.equal(h.transport.snapshot().recoverableGoal, false);
  assert.match(h.transport.snapshot().message, /目标无编号/);
  h.dispose();
}
{
  const h = harness();
  h.context("", "planning_failed", { goal_active: true });
  h.advance(3100);
  assert.equal(h.transport.snapshot().contextFresh, false);
  const cancellation = h.transport.cancelMachineGoal();
  assert.deepEqual(h.sent.at(-1).data, { command: "cancel" });
  h.context("", "canceled");
  assert.equal((await cancellation).ok, true);
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id, "path_ready");
  await start;
  const cancellation = h.runner.cancelMachineGoal();
  assert.equal(h.runner.state.status, "cancelling");
  h.context("", "canceled");
  assert.equal((await cancellation).ok, true);
  assert.equal(h.runner.state.status, "cancelled");
  assert.equal(h.transport.snapshot().ready, true);
  assert.equal(h.sent.filter((message) => message.topic === "/nav2_goal_request").length, 1);
  const restart = h.runner.start(h.task);
  assert.equal(h.sent.filter((message) => message.topic === "/nav2_goal_request").length, 2);
  h.context(h.id(), "planning");
  await restart;
  assert.equal(h.runner.state.status, "running");
  h.dispose();
}
{
  const h = harness();
  h.context("foreign", "path_ready");
  const cancellation = h.transport.cancelMachineGoal();
  h.disconnect();
  assert.equal((await cancellation).uncertain, true);
  h.dispose();
}
{
  const h = harness();
  const starting = h.runner.start(h.task);
  assert.equal(h.runner.state.status, "sending");
  assert.equal(h.sent.length, 1);
  const first = h.id();
  assert.deepEqual(h.sent[0].data.pose, {
    frame_id: "map",
    x: 0,
    y: 1,
    z: 0.3,
    yaw: 0.5,
  });
  assert.equal(h.sent[0].data.context.point_index, 1);
  h.context("old", "reached");
  assert.equal(h.sent.length, 1);
  h.context(first, "planning");
  await starting;
  assert.equal(h.runner.state.status, "running");
  h.context(first, "path_ready", { scan_state: "WAIT_TARGET" });
  h.context(first, "reached", { request_completed: false });
  assert.equal(h.sent.length, 1);
  h.context(first, "odom_timeout");
  assert.equal(h.runner.state.status, "running");
  h.loc(0);
  h.context(first, "reached");
  assert.equal(h.runner.state.status, "blocked");
  assert.equal(h.sent.length, 1);
  h.loc(1);
  await tick();
  assert.equal(h.sent.length, 2);
  assert.equal(h.runner.state.completed, 1);
  const second = h.id();
  assert.notEqual(second, first);
  h.context(first, "reached");
  assert.equal(h.sent.length, 2);
  h.context(second, "path_ready");
  await tick();
  h.advance(3100);
  assert.equal(h.runner.state.status, "unknown");
  assert.equal(h.sent.length, 2);
  h.context(second, "reached");
  assert.equal(h.sent.length, 2);
  h.loc(2);
  await tick();
  assert.equal(h.sent.length, 3);
  h.context(h.id(), "planning_failed");
  await tick();
  assert.equal(h.runner.state.status, "failed");
  assert.equal(h.runner.state.completed, 2);
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id);
  await start;
  const pause = h.runner.control("pause");
  assert.equal(h.runner.state.status, "pausing");
  assert.deepEqual(h.sent.at(-1).data, { command: "pause" });
  h.context(id, "paused", { paused_by_user: true });
  await pause;
  assert.equal(h.runner.state.status, "paused");
  const resume = h.runner.control("resume");
  h.context(id, "planning");
  await resume;
  assert.equal(h.runner.state.status, "running");
  const cancel = h.runner.control("cancel");
  h.context("", "canceled");
  await cancel;
  assert.equal(h.runner.state.status, "cancelled");
  assert.equal(h.runner.state.completed, 0);
  assert.equal(
    h.sent.filter((m) => m.topic === "/nav2_goal_request").length,
    1,
  );
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id, "planning_failed", { goal_active: true, request_sent: true });
  await start;
  assert.equal(h.runner.state.status, "unknown");
  assert.match(h.runner.state.message, /仍保留目标/);
  const pause = h.runner.control("pause");
  assert.equal(h.sent.at(-1).topic, "/nav2_goal_control");
  assert.deepEqual(h.sent.at(-1).data, { command: "pause" });
  h.context(id, "planning_failed", { goal_active: true, request_sent: true, paused_by_user: true });
  await pause;
  assert.equal(h.runner.state.status, "paused");
  const cancel = h.runner.control("cancel");
  assert.deepEqual(h.sent.at(-1).data, { command: "cancel" });
  h.context("", "canceled");
  await cancel;
  assert.equal(h.runner.state.status, "cancelled");
  assert.equal(h.sent.filter((message) => message.topic === "/nav2_goal_request").length, 1);
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id, "planning_failed", { request_sent: true });
  await start;
  assert.equal(h.runner.state.status, "unknown");
  const cancel = h.runner.control("cancel");
  h.context(id, "planning_failed", { request_sent: false });
  await cancel;
  assert.equal(h.runner.state.status, "failed");
  assert.equal(h.sent.filter((message) => message.topic === "/nav2_goal_request").length, 1);
  h.dispose();
}
{
  const h = harness();
  await h.runner.start(h.task);
  assert.equal(h.runner.state.status, "unknown");
  assert.equal(h.sent.length, 1);
  const id = h.id();
  h.context(id, "path_ready");
  assert.equal(h.runner.state.status, "running");
  h.context("external", "path_ready");
  assert.equal(h.runner.state.status, "unknown");
  await h.runner.control("cancel");
  assert.equal(h.sent.length, 1);
  h.context(id, "path_ready");
  h.disconnect();
  assert.equal(h.runner.state.status, "unknown");
  h.reconnect();
  assert.equal(h.transport.available, false);
  h.loc(1);
  h.context(id, "reached");
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.runner.state.status, "cancelled");
  h.dispose();
}
{
  const h = harness();
  h.loc(3);
  await h.runner.start(h.task);
  assert.equal(h.sent.length, 0);
  h.loc(1);
  h.context("external", "paused", { paused_by_user: true });
  await h.runner.start(h.task);
  assert.equal(h.sent.length, 0);
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id);
  await start;
  const cancel = h.runner.control("cancel");
  h.disconnect();
  h.reconnect();
  h.loc(1);
  h.context("", "canceled");
  await cancel;
  assert.equal(h.runner.state.status, "unknown");
  assert.equal(h.runner.state.completed, 0);
  assert.equal(
    h.sent.filter((m) => m.topic === "/nav2_goal_request").length,
    1,
  );
  h.dispose();
}
{
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id);
  await start;
  const cancel = h.runner.control("cancel");
  h.context(id, "reached");
  await cancel;
  assert.equal(h.runner.state.status, "cancelled");
  assert.equal(h.runner.state.completed, 1);
  assert.equal(
    h.sent.filter((m) => m.topic === "/nav2_goal_request").length,
    1,
  );
  h.dispose();
}
{
  const code = (
    await readFile(
      new URL("../src/lib/navigationOwnership.ts", import.meta.url),
      "utf8",
    )
  ).replace(/from ["']\.\/navigationTasks["']/, `from '${tasks}'`);
  const { createNavigationOwnership } = await import(compile(code));
  const values = new Map();
  globalThis.localStorage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const first = createNavigationOwnership(),
    second = createNavigationOwnership();
  assert.equal(await first.acquire("robot"), true);
  assert.equal(await second.acquire("robot"), false);
  first.dispose();
  assert.equal(await second.acquire("robot"), true);
  assert.equal(first.owns("robot"), false);
  second.dispose();
  delete globalThis.localStorage;
}
for (const command of ["pause", "cancel"]) {
  const h = harness();
  const start = h.runner.start(h.task);
  const id = h.id();
  h.context(id);
  await start;
  await h.runner.control(command);
  assert.equal(h.runner.state.status, "unknown");
  h.context(id, "reached");
  await tick();
  assert.equal(
    h.runner.state.status,
    command === "cancel" ? "cancelled" : "paused",
  );
  assert.equal(
    h.sent.filter((m) => m.topic === "/nav2_goal_request").length,
    1,
  );
  h.dispose();
}
for (const [readyAtArrival, beforeArrival] of [[false, 3], [true, 3], [true, 5], [false, 9], [true, 42]]) {
  const listeners = new Map(), sent = [];
  const adapter = {
    getConnectionSnapshot: () => ({ connected: true }),
    subscribe: (topic, _type, callback) => { listeners.set(topic, callback); return () => listeners.delete(topic); },
    publish: (topic, _type, payload) => sent.push({ topic, data: JSON.parse(payload.data) }),
  };
  const transport = new RosNavigationTransport(() => {}, Date.now, { freshnessMs: 3000, acknowledgementMs: 40 });
  transport.setProtocol("pct");
  transport.bind(adapter, "robot-pct");
  const status = (code, id = "", changes = {}, outer = {}) => {
    const goal = { request_planid: id, last_result: code === 6 ? "reached" : code === 8 ? "canceled" : "executing",
      request_completed: code === 6, goal_active: code === 3, request_sent: code === 3,
      paused_by_user: false, paused_by_localization: false, paused_by_obstacle: false, recovery_active: false, ...changes };
    listeners.get("/nav_status")({ data: JSON.stringify({ source: "nav_path_dispatcher", code,
      state: ({ 1: "READY", 3: "NAVIGATING", 6: "GOAL_REACHED", 7: "FAILED", 8: "CANCELED", 14: "PAUSED" })[code] || "BLOCKED",
      nav_ready: true, goal_context: goal, ...outer }) });
  };
  listeners.get("/nav_ndt_status")({ data: 1 });
  status(1, "", { last_result: "idle" });
  assert.equal(transport.available, true);
  let actions = 0;
  const runner = new NavigationRunner(transport, () => {}, {
    ready: () => null,
    run: async () => { actions++; return { ok: true, message: "完成" }; },
  });
  const task = { id: "pct-task", name: "PCT", planner: "pct", frame: "map", createdAt: new Date().toISOString(),
    points: [{ id: "a", name: "一", x: 1, y: 2, z: -0.36581873893737793, yaw: 0, heightReference: "ground",
      arrivalCommand: beforeArrival === 5 ? "到点动作测试" : "" },
      { id: "b", name: "二", x: 2, y: 3, z: 0.13418126106262207, yaw: 0, heightReference: "body" }] };
  const invalid = await transport.sendGoal({ runId: "invalid", goalId: "invalid", taskId: task.id,
    frame: "map", index: 0, point: { ...task.points[0], heightNeedsReview: true } });
  assert.equal(invalid.ok, false, "未经核对的地面回退点不得发布");
  assert.equal(sent.length, 0);
  const starting = runner.start(task);
  await tick();
  const first = sent.find(item => item.topic === "/nav_goal_request");
  assert.equal(first.data.pose.z, -0.36581873893737793);
  assert.equal(first.data.pose.height_reference, "ground");
  assert.equal(first.data.context.point_index, 1);
  status(3, first.data.request_planid);
  await starting;
  status(beforeArrival, first.data.request_planid);
  status(6, first.data.request_planid, {}, { nav_ready: readyAtArrival });
  await tick();
  if (!readyAtArrival) {
    assert.equal(runner.state.status, "awaiting_ready");
    assert.equal(sent.filter(item => item.topic === "/nav_goal_request").length, 1);
    // 现场保留上一点到点上下文；无需先切换为空编号 READY 才能续发。
    status(6, first.data.request_planid);
    await tick();
  }
  const requests = sent.filter(item => item.topic === "/nav_goal_request");
  assert.equal(requests.length, 2);
  assert.equal(actions, beforeArrival === 5 ? 1 : 0, "阻塞后到点仍须执行指令再续发");
  assert.equal(requests[1].data.context.point_index, 2);
  assert.equal(requests[1].data.pose.z, 0.13418126106262207);
  assert.equal(requests[1].data.pose.height_reference, "body");
  assert.notEqual(requests[0].data.request_planid, requests[1].data.request_planid);
  status(6, first.data.request_planid);
  await tick();
  assert.equal(sent.filter(item => item.topic === "/nav_goal_request").length, 2, "重复到点反馈不能重复下发");
  status(3, requests[1].data.request_planid);
  status(6, requests[1].data.request_planid, {}, { nav_ready: false });
  await tick();
  assert.equal(runner.state.status, "completed", "最后一点完成不应等待下一目标派发就绪");
  status(1, "", { last_result: "idle" });
  const again = runner.start(task);
  await tick();
  const currentId = sent.filter(item => item.topic === "/nav_goal_request").at(-1).data.request_planid;
  status(3, currentId);
  await again;
  const pausing = runner.control("pause");
  assert.equal(sent.at(-1).topic, "/nav_goal_control");
  status(14, currentId, { paused_by_user: true, goal_active: true, request_sent: true, last_result: "paused" });
  await pausing;
  assert.equal(runner.state.status, "paused");
  const resuming = runner.control("resume");
  status(3, currentId);
  await resuming;
  assert.equal(runner.state.status, "running");
  const cancelling = runner.cancelMachineGoal();
  status(8);
  assert.equal((await cancelling).ok, true);
  assert.equal(runner.state.status, "cancelled");
  const singleStarting = runner.start({ ...task, points: task.points.slice(0, 1) });
  await tick();
  const singleId = sent.filter(item => item.topic === "/nav_goal_request").at(-1).data.request_planid;
  status(3, singleId);
  await singleStarting;
  const requestCount = sent.filter(item => item.topic === "/nav_goal_request").length;
  status(6, singleId, {}, { nav_ready: false });
  await tick();
  assert.equal(runner.state.status, "completed", "单点 PCT 任务到点后应直接完成");
  assert.equal(runner.state.completed, 1);
  assert.equal(sent.filter(item => item.topic === "/nav_goal_request").length, requestCount);
  runner.dispose(); transport.dispose();
}
console.log(
  "ROS navigation protocol tests passed: correlation, acceptance, completion, sequential dispatch, recovery, localization, machine-wide cancel, stale status, pause/resume/cancel, timeout and foreign goal protection.",
);
