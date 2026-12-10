// 功能说明：验证旧地址迁移、双协议地址拼接和浏览器令牌持久化。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

async function loadModule(name, instance = "") {
  const source = await readFile(new URL(`../src/lib/ros/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}#${instance}`);
}
const { parseRosEndpoint, buildRosEndpoint, parseGatewayEndpoint, buildGatewayEndpoint, parseDeviceEndpoints } =
  await loadModule("endpointSettings");
const old = parseRosEndpoint("ws://10.10.15.3:9090/rosbridge?client=robot");
assert.deepEqual(old, { host: "10.10.15.3", port: 9090, secure: false, path: "/rosbridge?client=robot" });
assert.equal(buildRosEndpoint({ ...old, host: "192.168.123.98" }), "ws://192.168.123.98:9090/rosbridge?client=robot");
assert.equal(buildRosEndpoint({ ...old, secure: true }), "wss://10.10.15.3:9090/rosbridge?client=robot");
assert.equal(buildRosEndpoint({ ...old, port: 65536 }), "");
assert.equal(buildRosEndpoint({ ...old, host: "user@target" }), "");
const viewer = parseDeviceEndpoints("ws://10.10.15.2:9090", "", "rosbridge");
assert.equal(buildGatewayEndpoint({ ...viewer.gateway, host: viewer.host }), "http://10.10.15.2:9080");
const migrated = parseDeviceEndpoints("ws://robot.local:9090/bridge", "https://viewer.local:8443/", "gateway");
assert.equal(migrated.host, "viewer.local");
assert.equal(buildGatewayEndpoint({ ...migrated.gateway, host: migrated.host }), "https://viewer.local:8443");
assert.equal(buildRosEndpoint({ ...migrated.bridge, host: migrated.host }), "ws://viewer.local:9090/bridge");
assert.equal(parseDeviceEndpoints("ws://robot.local:9090", "https://viewer.local:8443", "rosbridge").host, "robot.local");
assert.equal(buildGatewayEndpoint(parseGatewayEndpoint("https://[::1]:443")), "https://[::1]");
assert.equal(buildGatewayEndpoint({ ...viewer.gateway, host: "device.local", port: 0 }), "");
assert.equal(buildGatewayEndpoint({ ...viewer.gateway, host: "device.local\\extra" }), "");

const stored = new Map();
globalThis.window = { localStorage: {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: key => stored.delete(key),
} };
try {
  const origin = "http://viewer.local:9080";
  const firstPage = await loadModule("gatewayDiscovery", "first");
  firstPage.setGatewayToken(origin, "temporary");
  assert.equal(stored.size, 0);
  firstPage.storeGatewayToken(origin, " remembered ");
  assert.ok([...stored.keys()].every(key => !key.startsWith("ros-platform.")));
  const reloaded = await loadModule("gatewayDiscovery", "reloaded");
  assert.equal(reloaded.gatewayToken(origin + "/"), "remembered");
  assert.equal(reloaded.gatewayToken("https://viewer.local:9080"), "");
  assert.equal(reloaded.gatewayToken("http://viewer.local:8080"), "");
  assert.equal(reloaded.gatewayToken("http://other.local:9080"), "");
  reloaded.storeGatewayToken(origin, "");
  assert.equal(reloaded.gatewayToken(origin), "remembered");
  const afterForgetting = await loadModule("gatewayDiscovery", "forgotten");
  assert.equal(afterForgetting.gatewayToken(origin), "");
} finally {
  delete globalThis.window;
}
console.log("ros endpoint settings tests passed");
