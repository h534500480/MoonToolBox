// 功能说明：用隔离网关替身验证共享适配器的话题发现、双连接、CDR 和导航发布确认。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

test("定位和导航通过 Gateway 共享收发，重连仅恢复订阅", async (t) => {
  const vite = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  t.after(() => vite.close());
  const { createSharedRosLiveAdapter, reconnectSharedRosSession } = await vite.ssrLoadModule("/src/lib/ros/liveAdapter.ts");
  const { RosNavigationTransport } = await vite.ssrLoadModule("/src/lib/rosNavigationTransport.ts");
  const { discoverGatewayTopics, setGatewayToken } = await vite.ssrLoadModule("/src/lib/ros/gatewayDiscovery.ts");
  const { CdrCodec } = await vite.ssrLoadModule("/src/lib/ros/gatewaySdk/cdr.ts");
  const { decodeFrame, encodeFrame } = await vite.ssrLoadModule("/src/lib/ros/gatewaySdk/wire.ts");
  const str = "std_msgs/msg/String", byte = "std_msgs/msg/UInt8";
  const schema = { schema_version: 1, types: { [str]: [["data", "string"]], [byte]: [["data", "uint8"]] } };
  const codec = new CdrCodec(schema);
  const url = "http://gateway.example:8080";
  const websocket = { control: "ws://gateway.example:8081/relay/control", data: "ws://gateway.example:8081/relay/data" };
  const channels = {
    status: { id: 1, name: "/nav_ndt_status", type: byte, direction: "subscribe", socket: "control" },
    goal: { id: 2, name: "/nav2_goal_request", type: str, direction: "publish", socket: "control" },
    context: { id: 3, name: "/nav2_goal_context", type: str, direction: "subscribe", socket: "control" },
  };
  const services = { locate: { name: "/fallback_global_localization_trigger", type: "std_srvs/srv/Trigger" } };
  setGatewayToken(url, "isolated-token");
  t.mock.method(globalThis, "fetch", async (target, init) => {
    const parsed = new URL(target);
    assert.equal(parsed.origin, url);
    assert.equal(init.headers.Authorization, "Bearer isolated-token");
    if (parsed.pathname === "/v1/capabilities") return Response.json({
      protocol: 1, channels, websocket, services, ros: { enabled: true, dynamic_subscriptions: true },
    });
    if (parsed.pathname === "/v1/ros/schema") return Response.json(schema);
    assert.equal(parsed.pathname, "/v1/ros/graph/topics");
    const page = parsed.searchParams.get("page");
    if (page === "0") return Response.json({ topics: [{ name: "/extra", types: [str] }], next_page: 1 });
    assert.equal(page, "1");
    return Response.json({ topics: [{ name: "/unknown", types: ["custom/msg/Unknown"] }], next_page: null });
  });

  const sockets = [], frames = [];
  const temporary = { id: 0x80000000, name: "/extra", type: str, direction: "subscribe", socket: "data" };
  let stallAttach = false;
  class Socket {
    readyState = 0;
    bufferedAmount = 0;
    messages = [];
    constructor(address) {
      this.address = address;
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState === 3) return;
        this.readyState = 1;
        this.onopen?.();
      });
    }
    receive(data) {
      this.onmessage?.({ data: typeof data === "object" && !(data instanceof ArrayBuffer) ? JSON.stringify(data) : data });
    }
    send(value) {
      if (typeof value !== "string") { frames.push(decodeFrame(value)); return; }
      const message = JSON.parse(value);
      this.messages.push(message);
      queueMicrotask(() => {
        if (message.op === "hello") this.receive({ op: "hello", channels, ticket: "test-ticket" });
        if (message.op === "attach" && !stallAttach) this.receive({ op: "attached" });
        if (message.op === "open_topic") this.receive({ op: "topic_result", id: message.id, ok: true, subscription: temporary });
        if (message.op === "service") this.receive({ op: "service_result", id: message.id, ok: true, response: { success: true } });
      });
    }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const webSocket = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = webSocket; });
  const pause = () => new Promise(resolve => setImmediate(resolve));
  const packet = (channel, sequence, type, data) => encodeFrame({
    kind: 1, channel, epoch: 1, sequence, receivedNs: 0n, payload: codec.encode(type, { data }),
  });

  assert.deepEqual((await discoverGatewayTopics(url)).topics.map(item => item.name), ["/extra", "/nav_ndt_status", "/nav2_goal_context"]);
  const config = { provider: "gateway", url, sharedKey: "gateway-test", reconnectBaseDelayMs: 5 };
  const viewer = createSharedRosLiveAdapter(config), navigation = createSharedRosLiveAdapter(config);
  t.after(() => { navigation.disconnect(); viewer.disconnect(); });
  const received = [], onStatus = (message) => received.push(message.data);
  viewer.subscribe("/nav_ndt_status", "std_msgs/UInt8", onStatus);
  navigation.subscribe("/nav_ndt_status", "std_msgs/UInt8", onStatus);
  viewer.subscribe("/extra", str, onStatus);
  await Promise.all([viewer.connect(), navigation.connect()]);
  await pause();
  assert.deepEqual(sockets.map(socket => socket.address), [websocket.control, websocket.data]);
  const [control, data] = sockets;
  assert.equal(control.messages[0].token, "isolated-token");
  assert.equal(data.messages[0].ticket, "test-ticket");
  assert.equal(control.messages.filter(message => message.op === "subscribe" && message.channel === 1).length, 1);
  control.receive(packet(1, 3n, byte, 2));
  data.receive(packet(temporary.id, 6n, str, "定位状态"));
  await pause();
  assert.deepEqual(received, [2, 2, "定位状态"]);
  assert.deepEqual(control.messages.filter(message => message.op === "ack").map(message => message.sequence), ["3", "6"]);
  assert.deepEqual(await navigation.callService(services.locate.name, services.locate.type, {}), { success: true });

  let confirmed = false;
  const publish = navigation.publish("/nav2_goal_request", str, { data: '{"request_planid":"test"}' }).then(() => { confirmed = true; });
  await pause();
  assert.equal(confirmed, false);
  assert.equal(frames[0].channel, 2);
  assert.equal(codec.decode(str, frames[0].payload).data, '{"request_planid":"test"}');
  control.receive({ op: "published", channel: 2, sequence: frames[0].sequence.toString() });
  await publish;
  await assert.rejects(navigation.publish("/missing", str, { data: "" }), /未登记发布话题/);

  const transport = new RosNavigationTransport(() => {}, Date.now, { freshnessMs: 3000, acknowledgementMs: 500 });
  t.after(() => transport.dispose());
  transport.bind(navigation, url);
  const navContext = (sequence, id, result, active) => control.receive(packet(3, sequence, str, JSON.stringify({
    request_planid: id, last_result: result, goal_active: active, request_sent: active, request_completed: false,
    paused_by_user: false, paused_by_localization: false,
  })));
  control.receive(packet(1, 4n, byte, 1));
  navContext(8n, "", "idle", false);
  const taskGoal = { runId: "run", goalId: "task-goal", taskId: "task", frame: "map", index: 0,
    point: { id: "point", name: "点位", x: 1, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0 } };
  let accepted = false;
  const execution = transport.sendGoal(taskGoal).then(result => { accepted = result.ok; return result; });
  await pause();
  assert.equal(JSON.parse(codec.decode(str, frames[1].payload).data).request_planid, "task-goal");
  control.receive({ op: "published", channel: 2, sequence: frames[1].sequence.toString() });
  await pause();
  assert.equal(accepted, false);
  navContext(9n, "task-goal", "path_ready", true);
  assert.equal((await execution).ok, true);
  transport.dispose();

  data.close();
  assert.equal(navigation.getConnectionSnapshot().connected, false);
  await reconnectSharedRosSession(config.sharedKey);
  await pause();
  assert.equal(sockets.length, 4);
  assert.equal(frames.length, 2);
  assert.ok(sockets[2].messages.some(message => message.op === "subscribe" && message.channel === 1));
  assert.ok(sockets[2].messages.some(message => message.op === "open_topic" && message.name === "/extra"));

  stallAttach = true;
  const pending = reconnectSharedRosSession(config.sharedKey);
  const cancelled = assert.rejects(pending, /断开|abort/i);
  await pause();
  viewer.disconnect();
  navigation.disconnect();
  await cancelled;
  assert.ok(sockets.every(socket => socket.readyState === 3));
});
