// 功能说明：验证远程命令的输入边界、旧配置迁移和排序行为。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/customCommands.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { validateCustomCommand, parseCustomCommands, reorderVisibleCommands } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const command = {
  id: "one", name: "站立", description: "测试", command: "ros2 topic pub -1 /robot/stand std_msgs/msg/String '{data: stand}'",
};
assert.equal(validateCustomCommand(command), null);
assert.match(validateCustomCommand({ ...command, command: "  " }), /完整/);
assert.match(validateCustomCommand({ ...command, command: "x".repeat(8193) }), /8192/);
assert.deepEqual(parseCustomCommands(JSON.stringify([command, { ...command, id: "two" }, command])),
  [command, { ...command, id: "two" }]);
const legacy = { id: "old", name: "关闭雷达", description: "", kind: "topic", target: "/utlidar/switch",
  messageType: "std_msgs/msg/String", payload: '{"data":"OFF"}' };
assert.match(parseCustomCommands(JSON.stringify([legacy]))[0].command, /ros2 topic pub -1/);
assert.deepEqual(parseCustomCommands("broken"), []);
assert.deepEqual(reorderVisibleCommands([command, { ...command, id: "hidden" }, { ...command, id: "two" }], ["two", "one"]).map(item => item.id), ["two", "hidden", "one"]);
assert.equal(reorderVisibleCommands([command], ["missing"])[0], command);
console.log("custom commands tests passed");
