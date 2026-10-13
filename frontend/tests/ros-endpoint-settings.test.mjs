// 功能说明：验证旧版 ROS URL 拆分、共享主机编辑后重组及非法端口拦截。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/ros/endpointSettings.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { parseRosEndpoint, buildRosEndpoint } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const old = parseRosEndpoint("ws://10.10.15.3:9090/rosbridge?client=robot");
assert.deepEqual(old, { host: "10.10.15.3", port: 9090, secure: false, path: "/rosbridge?client=robot" });
assert.equal(buildRosEndpoint({ ...old, host: "192.168.123.98" }), "ws://192.168.123.98:9090/rosbridge?client=robot");
assert.equal(buildRosEndpoint({ ...old, secure: true }), "wss://10.10.15.3:9090/rosbridge?client=robot");
assert.equal(buildRosEndpoint({ ...old, port: 65536 }), "");
assert.equal(buildRosEndpoint({ ...old, host: "user@target" }), "");
console.log("ros endpoint settings tests passed");
