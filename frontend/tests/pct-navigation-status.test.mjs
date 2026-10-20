// 功能说明：验证 PCT 汇总状态校验、可派发条件与严格到点判定。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/pctNavigationStatus.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022 } }).outputText;
const { parsePctNavigationStatus, pctCanDispatch, pctReached } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

const goal = { request_planid: "", last_result: "idle", request_completed: false,
  goal_active: false, request_sent: false, paused_by_user: false,
  paused_by_localization: false, paused_by_obstacle: false, recovery_active: false };
const status = { source: "nav_path_dispatcher", code: 1, state: "READY",
  nav_ready: true, goal_context: goal };
const parse = value => parsePctNavigationStatus({ data: JSON.stringify(value) });
assert.equal(pctCanDispatch(parse(status)), true);
assert.equal(pctCanDispatch(parse({ ...status, nav_ready: false })), false);
assert.equal(pctCanDispatch(parse({ ...status, goal_context: { ...goal, request_sent: true } })), false);
assert.equal(pctCanDispatch(parse({ ...status, code: 3 })), false);
assert.throws(() => parse({ ...status, source: "foreign" }));
assert.throws(() => parse({ ...status, goal_context: { ...goal, paused_by_obstacle: undefined } }));
const reached = parse({ ...status, code: 6, state: "GOAL_REACHED",
  goal_context: { ...goal, request_planid: "goal-1", request_completed: true, last_result: "reached" } });
assert.equal(pctReached(reached, "goal-1"), true);
assert.equal(pctReached(reached, "goal-2"), false);
assert.equal(pctReached({ ...reached, state: "NAVIGATING" }, "goal-1"), false);
console.log("PCT 导航状态协议测试通过。");
