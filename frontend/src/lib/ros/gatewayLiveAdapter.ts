// 功能说明：将 ROS Gateway 双 WebSocket 接入平台的共享订阅、状态和导航服务调用。
import { GatewayClient } from "./gatewaySdk/client";
import { GatewayHttpError, gatewayOrigin, gatewayToken, loadGateway } from "./gatewayDiscovery";
import type { RosConnectionSnapshot, RosLiveAdapter, RosLiveConfig, RosMessageHandler } from "./liveAdapter";

interface Subscription {
  topic: string;
  type: string;
  handlers: Set<RosMessageHandler>;
  binding?: GatewayClient;
  unsubscribe?: () => void;
}

function canonicalType(type: string, kind: "msg" | "srv") {
  return type.split("/").length === 2 ? type.replace("/", `/${kind}/`) : type;
}

/** 每次重连建立新会话，再登记仍被使用的订阅。发布结果交给调用者，断线期间不缓存指令。 */
export class GatewayLiveAdapter implements RosLiveAdapter {
  private subscriptions = new Map<string, Subscription>();
  private snapshot: RosConnectionSnapshot = { provider: "gateway", connected: false, message: "未连接网关" };
  private client?: GatewayClient;
  private services: Awaited<ReturnType<typeof loadGateway>>["capabilities"]["services"] = {};
  private dynamic = false;
  private active = false;
  private handshake?: AbortController;
  private opening?: Promise<void>;
  private retry?: ReturnType<typeof setTimeout>;
  private attempts = 0;

  constructor(private config: RosLiveConfig, private lifecycle?: Set<RosLiveAdapter>) {}

  getConnectionSnapshot() { return this.snapshot; }

  connect(): Promise<void> {
    this.active = true;
    this.lifecycle?.add(this);
    if (this.snapshot.connected) return Promise.resolve();
    if (this.opening) return this.opening;
    clearTimeout(this.retry);
    this.retry = undefined;
    const handshake = this.handshake = new AbortController();
    this.opening = this.open(handshake).finally(() => {
      if (this.handshake === handshake) {
        this.opening = undefined;
        this.handshake = undefined;
      }
    });
    return this.opening;
  }

  disconnect() {
    this.close();
    this.update(false, "已断开网关");
  }

  requestReconnect(): Promise<void> {
    this.close();
    return this.connect();
  }

  subscribe(topic: string, type: string, handler: RosMessageHandler): () => void {
    const normalized = canonicalType(type, "msg");
    const key = `${topic}:${normalized}`;
    const record = this.subscriptions.get(key) ?? { topic, type: normalized, handlers: new Set<RosMessageHandler>() };
    this.subscriptions.set(key, record);
    record.handlers.add(handler);
    if (this.snapshot.connected && this.client) void this.bind(record, this.client);
    return () => {
      record.handlers.delete(handler);
      if (!record.handlers.size && (!record.binding || record.unsubscribe)) {
        this.subscriptions.delete(key);
        record.unsubscribe?.();
      }
    };
  }

  async publish(topic: string, type: string, message: Record<string, unknown>): Promise<void> {
    const client = this.connectedClient();
    const key = this.channelKey(client, topic, canonicalType(type, "msg"), "publish");
    if (!key) throw new Error(`网关未登记发布话题 ${topic} (${type})。`);
    await client.publish(key, message);
  }

  async callService(name: string, type: string, args: Record<string, unknown>, timeoutMs?: number) {
    const client = this.connectedClient();
    const normalized = canonicalType(type, "srv");
    const key = Object.keys(this.services).find(key => {
      const service = this.services[key];
      return service.name === name && service.type === normalized;
    });
    if (!key) throw new Error(`网关未登记服务 ${name} (${type})。`);
    return client.service(key, args, timeoutMs);
  }

  private connectedClient() {
    if (!this.snapshot.connected || !this.client) throw new Error("ROS Gateway 尚未连接。");
    return this.client;
  }

  private update(connected: boolean, message: string, reconnecting = false) {
    this.snapshot = { provider: "gateway", connected, message, reconnecting };
    this.config.onStatusChange?.(this.snapshot);
  }

  private close() {
    this.active = false;
    this.lifecycle?.delete(this);
    this.attempts = 0;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.handshake?.abort();
    this.handshake = undefined;
    this.opening = undefined;
    this.releaseClient();
    this.snapshot = { provider: "gateway", connected: false, message: "网关连接已关闭" };
  }

  private releaseClient() {
    const client = this.client;
    this.client = undefined;
    for (const [key, record] of this.subscriptions) {
      record.binding = undefined;
      record.unsubscribe = undefined;
      if (!record.handlers.size) this.subscriptions.delete(key);
    }
    client?.disconnect();
  }

  private async open(handshake: AbortController) {
    let canRetry = false;
    try {
      gatewayOrigin(this.config.url);
      if (!gatewayToken(this.config.url)) throw new Error("请输入此 ROS Gateway 的访问令牌。");
      canRetry = true;
      this.update(false, "正在连接 ROS Gateway", this.attempts > 0);
      const { origin, token, capabilities, schemas } = await loadGateway(this.config.url, this.config.timeoutMs, handshake.signal);
      handshake.signal.throwIfAborted();
      this.services = capabilities.services;
      this.dynamic = capabilities.ros.dynamic_subscriptions === true;
      const client = this.client = new GatewayClient({
        url: origin,
        token,
        websocket: capabilities.websocket,
        onGap: (reason) => {
          if (this.client !== client || !this.snapshot.connected) return;
          this.releaseClient();
          this.retryConnection(reason);
        },
        onProtocolError: message => this.config.onError?.({ scope: "Gateway", message, recoverable: false }),
      }, schemas);
      await client.connect();
      handshake.signal.throwIfAborted();
      this.attempts = 0;
      this.update(true, "ROS Gateway 已连接");
      for (const record of this.subscriptions.values()) void this.bind(record, client);
    } catch (error) {
      if (!handshake.signal.aborted) {
        this.releaseClient();
        const message = (error as Error).message;
        if (canRetry && !(error instanceof GatewayHttpError && [401, 403].includes(error.status))) {
          this.retryConnection(message);
        } else this.update(false, message);
      }
      throw error;
    }
  }

  private retryConnection(message: string) {
    const canRetry = this.active && this.config.autoReconnect !== false &&
      this.attempts < (this.config.reconnectMaxAttempts ?? Infinity);
    this.update(false, message, canRetry);
    if (!canRetry) return;
    const delay = Math.min(this.config.reconnectMaxDelayMs ?? 10000,
      (this.config.reconnectBaseDelayMs ?? 1000) * 2 ** this.attempts++);
    this.retry = setTimeout(() => {
      this.retry = undefined;
      if (this.active) void this.connect().catch(() => {});
    }, delay);
  }

  private channelKey(client: GatewayClient, topic: string, type: string, direction: "subscribe" | "publish") {
    return Object.keys(client.channels).find(key => {
      const channel = client.channels[key];
      return channel.name === topic && channel.type === type && channel.direction === direction;
    });
  }

  private async bind(record: Subscription, client: GatewayClient) {
    if (!record.handlers.size || record.binding === client) return;
    record.binding = client;
    const key = `${record.topic}:${record.type}`;
    const receive = (message: unknown) => {
      for (const handler of record.handlers) handler(message);
    };
    try {
      if (!Object.hasOwn(client.codec.schemas.types, record.type)) throw new Error("网关缺少 CDR 消息定义。");
      const channel = this.channelKey(client, record.topic, record.type, "subscribe");
      if (!channel && !this.dynamic) throw new Error("网关未登记此订阅。");
      const unsubscribe = channel
        ? client.subscribe(channel, receive)
        : (await client.subscribeTopic(record.topic, record.type, receive)).unsubscribe;
      if (this.client === client && record.handlers.size) record.unsubscribe = unsubscribe;
      else unsubscribe();
    } catch (error) {
      if (this.client === client && record.handlers.size) {
        this.config.onError?.({ scope: record.topic, message: (error as Error).message, recoverable: false });
      }
    } finally {
      if (this.client === client && !record.handlers.size) this.subscriptions.delete(key);
      // 未取得取消函数时，没有待清理的服务端订阅；保留其他话题继续接收。
      if (this.client === client && !record.unsubscribe) record.binding = undefined;
    }
  }
}
