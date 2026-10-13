// 功能说明：仅绑定回环地址的 rosbridge 合成数据端，供浏览器验证 Worker、点云、轨迹和射线栅格。
const { WebSocketServer } = require("ws");
const server = new WebSocketServer({ host: "127.0.0.1", port: 9199 });
server.on("connection", (socket) => {
  const topics = new Set();
  let frame = 0;
  const path = [];
  socket.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m.op === "subscribe") topics.add(m.topic);
    if (m.op === "unsubscribe") topics.delete(m.topic);
    if (m.op === "call_service")
      socket.send(
        JSON.stringify({
          op: "service_response",
          id: m.id,
          service: m.service,
          result: true,
          values: { topics: [], types: [] },
        }),
      );
  });
  const timer = setInterval(() => {
    if (socket.readyState !== 1) return;
    frame++;
    const stamp = { sec: frame, nanosec: 0 },
      header = { stamp, frame_id: "world" };
    const x = Math.cos(frame / 15),
      y = Math.sin(frame / 15),
      p = {
        position: { x, y, z: 0.5 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
      };
    path.push({ header, pose: p });
    if (path.length > 400) path.shift();
    const points = [];
    for (let a = -3; a <= 3; a += 0.1)
      for (let z = 0.2; z <= 1.8; z += 0.2)
        points.push(4, a, z, a, 4, z, -4, a, z, a, -4, z);
    const bytes = Buffer.alloc(points.length * 4);
    points.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    const messages = {
      "/superlio/mapping/odom": { header, pose: { pose: p } },
      "/superlio/mapping/path": { header, poses: path.map(({ pose }) => ({ pose })) },
      "/superlio/mapping/cloud_world": {
        header,
        height: 1,
        width: points.length / 3,
        point_step: 12,
        row_step: bytes.length,
        is_bigendian: false,
        fields: ["x", "y", "z"].map((name, i) => ({
          name,
          offset: i * 4,
          datatype: 7,
          count: 1,
        })),
        data: bytes.toString("base64"),
      },
    };
    for (const [topic, msg] of Object.entries(messages))
      if (topics.has(topic))
        socket.send(JSON.stringify({ op: "publish", topic, msg }));
  }, 200);
  socket.on("close", () => clearInterval(timer));
});
console.log("建图测试端 ws://127.0.0.1:9199");
