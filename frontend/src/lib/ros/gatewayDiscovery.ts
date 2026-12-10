// 功能说明：读取网关 v1 的能力和话题，并按管理地址维护浏览器凭据。
import type { RosTopicListResponse } from "../../types";
import type { Schemas } from "./gatewaySdk/cdr";
import type { Channel } from "./gatewaySdk/client";

interface Capabilities {
  protocol: number;
  websocket: { control: string; data: string };
  ros: { enabled: boolean; dynamic_subscriptions?: boolean };
  channels: Record<string, Channel>;
  services: Record<string, { name: string; type: string }>;
}

const tokens = new Map<string, string>();
// 独立于桌面版会同步到后端的 ros-platform.* 偏好键。
const rememberedTokenPrefix = "ros-gateway.remembered-token.v1:";

/** 地址仅接收 HTTP(S) 管理入口。令牌按入口隔离，切换设备时不会转发旧令牌。 */
export function gatewayOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("请填写有效的 ROS Gateway 管理地址。");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("ROS Gateway 管理地址应为 HTTP(S) 主机和端口。");
  }
  return url.origin;
}

export function gatewayToken(value: string): string {
  try {
    const origin = gatewayOrigin(value);
    const active = tokens.get(origin);
    if (active !== undefined) return active;
    const saved = rememberedGatewayToken(origin);
    if (saved) tokens.set(origin, saved);
    return saved;
  }
  catch { return ""; }
}

export function setGatewayToken(value: string, token: string) {
  const origin = gatewayOrigin(value);
  tokens.set(origin, token.trim());
}

/** 令牌以完整管理地址为键，主机、端口或协议变化时只读取该地址的记录。 */
export function rememberedGatewayToken(value: string): string {
  try { return window.localStorage.getItem(rememberedTokenPrefix + gatewayOrigin(value)) || ""; }
  catch { return ""; }
}

/** 仅由页面的记住令牌选项调用，保存失败交由调用方显示。 */
export function storeGatewayToken(value: string, token: string) {
  const key = rememberedTokenPrefix + gatewayOrigin(value);
  const normalized = token.trim();
  if (normalized) window.localStorage.setItem(key, normalized);
  else window.localStorage.removeItem(key);
}

export class GatewayHttpError extends Error {
  constructor(readonly status: number, path: string) {
    super(status === 401 || status === 403
      ? `网关拒绝访问 (${status})，请核对令牌和浏览器来源。`
      : `网关请求失败 (${status})：${path}`);
  }
}

async function getJson<T>(origin: string, path: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(new URL(path, origin), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal,
  });
  if (!response.ok) throw new GatewayHttpError(response.status, path);
  return response.json() as Promise<T>;
}

/** 连接与发现使用同一份登记和 CDR 定义，并保留服务端公布的两个 WebSocket 完整地址。 */
export async function loadGateway(url: string, timeoutMs = 8000, cancel?: AbortSignal) {
  const origin = gatewayOrigin(url);
  const token = gatewayToken(origin);
  if (!token) throw new Error("请输入此 ROS Gateway 的访问令牌。");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
  const [capabilities, schemas] = await Promise.all([
    getJson<Capabilities>(origin, "/v1/capabilities", token, signal),
    getJson<Schemas>(origin, "/v1/ros/schema", token, signal),
  ]);
  if (capabilities.protocol !== 1 || schemas.schema_version !== 1 || !schemas.types ||
      !capabilities.channels || !capabilities.services || !capabilities.websocket) {
    throw new Error("ROS Gateway 协议或消息定义版本不兼容。");
  }
  if (!capabilities.ros?.enabled) throw new Error("网关未启用 ROS 转发。");
  return { origin, token, capabilities, schemas, signal };
}

type GraphPage = {
  topics: { name: string; types: string[] }[];
  next_page: number | null;
};

/** 固定通道始终可列出。部署允许临时订阅时，再补充有 CDR 定义的 DDS 话题。 */
export async function discoverGatewayTopics(url: string, timeoutMs?: number): Promise<RosTopicListResponse> {
  const { origin, token, capabilities, schemas, signal } = await loadGateway(url, timeoutMs);
  const topics = new Map<string, { name: string; type: string }>();
  const add = (name: string, type: string) => {
    if (!topics.has(name) && Object.hasOwn(schemas.types, type)) topics.set(name, { name, type });
  };
  for (const channel of Object.values(capabilities.channels)) {
    if (channel.direction === "subscribe") add(channel.name, channel.type);
  }
  let graphError = "";
  if (capabilities.ros.dynamic_subscriptions) {
    try {
      for (let page: number | null = 0; page !== null && page < 8;) {
        const result: GraphPage = await getJson(origin, `/v1/ros/graph/topics?page=${page}`, token, signal);
        for (const topic of result.topics) {
          const supported = topic.types.filter(type => Object.hasOwn(schemas.types, type));
          if (supported.length === 1) add(topic.name, supported[0]);
        }
        page = result.next_page !== null && result.next_page > page ? result.next_page : null;
      }
    } catch (error) {
      graphError = `，DDS 话题发现未完成：${(error as Error).message}`;
    }
  }
  return {
    provider: "gateway",
    status: graphError ? "partial" : "success",
    message: `网关可订阅话题 ${topics.size} 项${graphError}。`,
    topics: [...topics.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
