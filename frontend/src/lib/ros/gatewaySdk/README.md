# ROS Gateway 客户端源码

本目录收录独立 `ros_gateway/sdk/typescript/src` 中的 `client.ts`、`cdr.ts` 和 `wire.ts`。这些文件负责双 WebSocket、CDR 编解码和 GW01 帧，随平台源码构建，构建环境无需同时检出独立网关项目。

平台侧客户端补充了完整 WebSocket 地址、可取消握手、服务超时和单独的协议错误事件。网关发现和界面生命周期由相邻的 `gatewayDiscovery.ts`、`gatewayLiveAdapter.ts` 管理。同步上游后运行 `node --test tests/ros-gateway.test.mjs`，核对握手、数据确认和导航发布。
