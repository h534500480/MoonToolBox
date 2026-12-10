// 功能说明：隔离验证共享连接退出、握手取消、页面离开、重连订阅与标签页接入意图。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const compile = source => "data:text/javascript;base64," + Buffer.from(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText).toString("base64");
const events = new Map(), timers = new Map();
let sequence = 0;
globalThis.window = {
  addEventListener: (name, handler) => events.set(name, handler),
  setTimeout: handler => { const id = ++sequence; timers.set(id, handler); return id; },
  clearTimeout: id => timers.delete(id),
};
globalThis.__rosTest = { sockets: [], topics: [], autoConnect: true };
const fake = compile(`
import { EventEmitter } from 'node:events';
export class Ros extends EventEmitter {
  constructor() { super(); globalThis.__rosTest.sockets.push(this); }
  connect() { if (globalThis.__rosTest.autoConnect) queueMicrotask(() => this.emit('connection')); }
  close() { this.closed = true; this.emit('close'); }
}
export class Topic {
  constructor(config) { this.config = config; globalThis.__rosTest.topics.push(this); }
  subscribe(handler) { this.handler = handler; }
  unsubscribe() { this.unsubscribed = true; }
}
`);
const source = (await readFile(new URL("../src/lib/ros/liveAdapter.ts", import.meta.url), "utf8"))
  .replace('from "roslib"', `from '${fake}'`)
  .replace('from "./gatewayLiveAdapter"', `from '${compile("export class GatewayLiveAdapter {}")}'`);
const { createSharedRosLiveAdapter, getSharedRosSessionStats } = await import(compile(source));
const config = { provider: "rosbridge", url: "ws://isolated", sharedKey: "lifecycle", autoReconnect: true };
const first = createSharedRosLiveAdapter(config), second = createSharedRosLiveAdapter(config);
first.subscribe("/pose", "geometry_msgs/PoseStamped", () => {});
second.subscribe("/pose", "geometry_msgs/PoseStamped", () => {});
await Promise.all([first.connect(), second.connect()]);
assert.equal(__rosTest.sockets.length, 1);
assert.equal(__rosTest.topics.length, 1);
assert.equal(__rosTest.topics[0].config.reconnect_on_close, false);
first.disconnect();
assert.equal(__rosTest.sockets[0].closed, undefined);
assert.equal(__rosTest.topics[0].unsubscribed, undefined);
second.disconnect();
assert.equal(__rosTest.sockets[0].closed, true);
assert.equal(__rosTest.topics[0].unsubscribed, true);
assert.equal(getSharedRosSessionStats("lifecycle").exists, false);

__rosTest.autoConnect = false;
const pending = createSharedRosLiveAdapter(config);
const handshake = pending.connect();
pending.disconnect();
await assert.rejects(handshake, /中止/);
assert.equal(timers.size, 0);
__rosTest.autoConnect = true;
const restored = createSharedRosLiveAdapter(config);
restored.subscribe("/pose", "geometry_msgs/PoseStamped", () => {});
await restored.connect();
const oldSocket = __rosTest.sockets.at(-1);
oldSocket.emit("close");
assert.equal(restored.getConnectionSnapshot().reconnecting, true);
const retry = [...timers.entries()][0];
timers.delete(retry[0]);
retry[1]();
await new Promise(resolve => setImmediate(resolve));
assert.equal(restored.getConnectionSnapshot().connected, true);
assert.equal(__rosTest.topics.at(-1).config.name, "/pose");
__rosTest.autoConnect = false;
__rosTest.sockets.at(-1).emit("close");
for (let attempt = 0; attempt < 6; attempt++) {
  const retry = [...timers.entries()][0];
  timers.delete(retry[0]);
  retry[1]();
  __rosTest.sockets.at(-1).emit("error", new Error("isolated offline"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(restored.getConnectionSnapshot().reconnecting, true);
}
__rosTest.autoConnect = true;
const recovery = [...timers.entries()][0];
timers.delete(recovery[0]);
recovery[1]();
await new Promise(resolve => setImmediate(resolve));
assert.equal(restored.getConnectionSnapshot().connected, true);
events.get("pagehide")({ persisted: true });
assert.equal(restored.getConnectionSnapshot().connected, false);
assert.equal(__rosTest.topics.at(-1).unsubscribed, true);
events.get("pageshow")({ persisted: true });
await new Promise(resolve => setImmediate(resolve));
assert.equal(restored.getConnectionSnapshot().connected, true);
restored.disconnect();
assert.equal(timers.size, 0);

const storage = new Map();
globalThis.sessionStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const intent = await import(compile(await readFile(new URL("../src/lib/ros/connectionIntent.ts", import.meta.url), "utf8")));
assert.equal(intent.readRosConnectionIntent(), false);
intent.saveRosConnectionIntent(true);
assert.equal(intent.readRosConnectionIntent(), true);
intent.saveRosConnectionIntent(false);
assert.equal(intent.readRosConnectionIntent(), false);
console.log("ROS 生命周期：共享释放、取消握手、恢复订阅、页面离开与接入意图通过");
