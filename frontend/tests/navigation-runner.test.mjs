// 功能说明：验证逐点调度、反馈去重、暂停竞态、失败停止及取消后的迟到消息。
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import ts from "typescript";
const compile = (source) =>
  `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64")}`;
const taskModule = compile(
  await readFile(
    new URL("../src/lib/navigationTasks.ts", import.meta.url),
    "utf8",
  ),
);
const runnerSource = (
  await readFile(
    new URL("../src/lib/navigationRunner.ts", import.meta.url),
    "utf8",
  )
).replace(/from ['"]\.\/navigationTasks['"]/, `from '${taskModule}'`);
const { NavigationRunner, navigationTransport } = await import(
  compile(runnerSource)
);
const makeTask = () => ({
  id: "task-1",
  name: "巡检",
  frame: "map",
  createdAt: new Date().toISOString(),
  points: [0, 1, 2].map((index) => ({
    id: `p${index}`,
    name: `点${index}`,
    x: index,
    y: 0,
    z: 0,
    yaw: 0,
  })),
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function harness(options = {}) {
  const sent = [],
    controls = [];
  let listener;
  const transport = {
    available: true,
    async sendGoal(request) {
      sent.push(request);
      return options.send
        ? options.send(request)
        : { ok: true, message: "接受" };
    },
    async control(command, request) {
      controls.push({ command, ...request });
      return options.control
        ? options.control(command)
        : { ok: true, message: "确认" };
    },
    subscribe(callback) {
      listener = callback;
      return () => {
        listener = null;
      };
    },
  };
  const runner = new NavigationRunner(transport, () => {}, options.executor);
  const feedback = (request = sent.at(-1), status = "succeeded") =>
    listener?.({ runId: request.runId, goalId: request.goalId, status });
  return { runner, sent, controls, feedback };
}
{
  const h = harness(),
    task = makeTask();
  task.points[0].roll = 0.3;
  task.points[0].pitch = -0.2;
  await h.runner.start(task);
  assert.equal(h.sent[0].point.roll, 0.3);
  assert.equal(h.sent[0].point.pitch, -0.2);
  assert.equal(h.sent.length, 1);
  assert.equal(h.runner.state.completed, 0);
  task.points[1].x = 999;
  const first = h.sent[0];
  h.feedback(first);
  await tick();
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].point.x, 1);
  h.feedback(first);
  h.feedback({ ...first, runId: "old" });
  await tick();
  assert.equal(h.sent.length, 2);
  h.feedback();
  await tick();
  assert.equal(h.sent.length, 3);
  h.feedback();
  await tick();
  assert.equal(h.runner.state.status, "completed");
  assert.equal(h.runner.state.completed, 3);
}
{
  const h = harness();
  await h.runner.start(makeTask());
  await h.runner.control("pause");
  h.feedback();
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.runner.state.status, "paused");
  await h.runner.control("resume");
  await tick();
  assert.equal(h.sent.length, 2);
  const second = h.sent[1];
  await h.runner.control("cancel");
  h.feedback(second);
  await tick();
  assert.equal(h.runner.state.status, "cancelled");
  assert.equal(h.sent.length, 2);
  await h.runner.start(makeTask());
  h.feedback(second);
  await tick();
  assert.equal(h.sent.length, 3);
}
{
  const ack = deferred(),
    h = harness({ control: () => ack.promise });
  await h.runner.start(makeTask());
  const pause = h.runner.control("pause");
  h.feedback();
  await tick();
  assert.equal(h.sent.length, 1);
  ack.resolve({ ok: true, message: "暂停" });
  await pause;
  assert.equal(h.runner.state.status, "paused");
  await h.runner.control("resume");
  await tick();
  assert.equal(h.sent.length, 2);
}
{
  const h = harness();
  await h.runner.start(makeTask());
  h.feedback(undefined, "failed");
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.runner.state.status, "failed");
  h.feedback();
  assert.equal(h.sent.length, 1);
}
{
  const ack = deferred(),
    h = harness({ send: () => ack.promise });
  const start = h.runner.start(makeTask());
  h.feedback();
  await tick();
  assert.equal(h.sent.length, 1);
  ack.resolve({ ok: true, message: "接受" });
  await start;
  await tick();
  assert.equal(h.sent.length, 2);
}
{
  const h = harness({ send: () => ({ ok: false, message: "拒绝" }) });
  await h.runner.start(makeTask());
  assert.equal(h.runner.state.status, "failed");
  assert.equal(h.sent.length, 1);
  const r = new NavigationRunner(navigationTransport, () => {});
  await r.start(makeTask());
  assert.equal(r.state.status, "idle");
  assert.match(r.state.message, /未下发/);
}
{
  const h = harness({
    control: () => {
      throw new Error("连接断开");
    },
  });
  await h.runner.start(makeTask());
  await h.runner.control("pause");
  assert.equal(h.runner.state.status, "running");
  assert.match(h.runner.state.message, /控制失败/);
  h.runner.dispose();
  h.feedback();
  assert.equal(h.sent.length, 1);
}
console.log(
  "逐点执行回归通过：确认不推进、到达后续发、重复/过期反馈、快照、暂停竞态、取消、失败与未接入保护。",
);
{
  const task = makeTask();
  task.points[0].arrivalCommand = "ros2 topic pub --once /test std_msgs/msg/String '{data: ok}'";
  const command = deferred();
  const calls = [];
  const h = harness({ executor: { ready: () => null, run: (value, signal) => {
    calls.push({ value, signal });
    return command.promise;
  } } });
  await h.runner.start(task);
  h.feedback();
  assert.equal(h.runner.state.status, "executing");
  assert.equal(h.sent.length, 1, "远端命令未确认时不得下发第二点");
  assert.equal(calls[0].value, task.points[0].arrivalCommand);
  command.resolve({ ok: true, message: "退出码 0" });
  await tick();
  assert.equal(h.sent.length, 2);
  h.runner.dispose();
}
{
  const task = makeTask();
  task.points[0].arrivalCommand = "false";
  const h = harness({ executor: { ready: () => null, run: async () => ({ ok: false, message: "退出码 1" }) } });
  await h.runner.start(task);
  h.feedback(); await tick();
  assert.equal(h.runner.state.status, "failed");
  assert.equal(h.sent.length, 1);
  h.runner.dispose();
}
{
  const task = makeTask();
  task.points[0].waitAfterCommandSeconds = 0.03;
  const h = harness();
  await h.runner.start(task);
  h.feedback();
  assert.equal(h.runner.state.status, "waiting");
  assert.equal(h.sent.length, 1);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(h.sent.length, 2);
  h.runner.dispose();
}
{
  const task = makeTask();
  task.points[0].waitAfterCommandSeconds = 0.05;
  const h = harness();
  await h.runner.start(task);
  h.feedback();
  await h.runner.control("pause");
  await new Promise(resolve => setTimeout(resolve, 65));
  assert.equal(h.sent.length, 1, "点位等待暂停后不能自动前往下一点");
  await h.runner.control("resume");
  await new Promise(resolve => setTimeout(resolve, 55));
  assert.equal(h.sent.length, 2);
  h.runner.dispose();
}
{
  const task = makeTask();
  task.points[0].arrivalCommand = "sleep 99";
  const command = deferred();
  let signal;
  const h = harness({ executor: { ready: () => null, run: (_, value) => { signal = value; return command.promise; } } });
  await h.runner.start(task);
  h.feedback();
  assert.equal(h.runner.state.status, "executing");
  await h.runner.control("cancel");
  assert.equal(signal.aborted, true);
  assert.equal(h.runner.state.status, "cancelled");
  command.resolve({ ok: true, message: "迟到的成功" });
  await tick();
  assert.equal(h.sent.length, 1);
  h.runner.dispose();
}
{
  const task = makeTask();
  task.points[0].arrivalCommand = "true";
  const h = harness();
  await h.runner.start(task);
  assert.equal(h.sent.length, 0);
  assert.match(h.runner.state.message, /执行通道未接入/);
  h.runner.dispose();
}
{
  const h = harness();
  await h.runner.start(makeTask());
  const changed = { ...makeTask().points[2], x: 42 };
  assert.equal((await h.runner.updatePoint(changed)).ok, true);
  h.feedback(); await tick(); h.feedback(); await tick();
  assert.equal(h.sent[2].point.x, 42, "尚未执行的点使用编辑后的坐标");
}
{
  const ack = deferred(), h = harness({ control: () => ack.promise });
  await h.runner.start(makeTask());
  const old = h.sent[0];
  const changing = h.runner.updatePoint({ ...old.point, x: 15 });
  h.feedback(old);
  assert.equal(h.sent.length, 1, "旧目标取消确认前不下发新目标");
  ack.resolve({ ok: true, message: "取消确认" });
  assert.equal((await changing).ok, true);
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].point.x, 15);
  assert.notEqual(h.sent[0].goalId, h.sent[1].goalId);
  h.feedback(old); await tick();
  assert.equal(h.sent.length, 2, "旧反馈不能推进编辑后的目标");
  assert.equal(h.runner.state.completed, 0);
}
{
  const h = harness(), task = { ...makeTask(), planner: "pct",
    points: makeTask().points.map(point => ({ ...point, heightReference: "ground" })) };
  await h.runner.start(task);
  const result = await h.runner.updatePoint({ ...task.points[0], heightNeedsReview: true });
  assert.equal(result.ok, false, "高度未核对时不能先取消当前目标");
  assert.equal(h.sent.length, 1);
  assert.equal(h.runner.state.status, "running");
  h.runner.dispose();
}
{
  const h = harness({ control: () => ({ ok: false, uncertain: true, message: "超时" }) });
  await h.runner.start(makeTask());
  assert.equal((await h.runner.updatePoint({ ...makeTask().points[0], x: 17 })).ok, false);
  assert.equal(h.sent.length, 1, "取消未确认不能重发");
  assert.equal(h.runner.state.status, "unknown");
}
{
  const h = harness(), task = { ...makeTask(), repeatCount: 2, loopIntervalSeconds: 0 };
  await h.runner.start(task);
  for (let i = 0; i < 3; i++) { h.feedback(); await tick(); }
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(h.runner.state.cycle, 2);
  assert.equal(h.runner.state.total, 6);
  assert.equal(h.sent.length, 4);
  for (let i = 0; i < 3; i++) { h.feedback(); await tick(); }
  assert.equal(h.runner.state.status, "completed");
  assert.equal(h.runner.state.completed, 6);
}
