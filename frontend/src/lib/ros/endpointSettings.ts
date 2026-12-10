// 功能说明：从一个设备主机和各自的端口生成 rosbridge 与 Gateway 地址，并恢复旧版完整地址。
export interface RosEndpointParts {
  host: string;
  port: number;
  secure: boolean;
  path?: string;
}

export const DEFAULT_GATEWAY_PORT = 9080;

/** 从已有配置读取连接参数；旧版完整 URL 仍可直接迁移到新表单。 */
export function parseRosEndpoint(value: string): RosEndpointParts {
  try {
    const url = new URL(value.trim());
    if (!['ws:', 'wss:'].includes(url.protocol)) throw new Error('unsupported protocol');
    return { host: url.hostname, port: Number(url.port) || (url.protocol === 'wss:' ? 443 : 80), secure: url.protocol === 'wss:', path: `${url.pathname}${url.search}` };
  } catch {
    return { host: '', port: 9090, secure: false };
  }
}

/** 不接受路径或凭据，避免共享主机输入悄悄改变连接目标。 */
export function buildRosEndpoint(parts: RosEndpointParts): string {
  return buildEndpoint(parts, parts.secure ? 'wss' : 'ws');
}

/** 按 Gateway 管理协议恢复端口，旧地址中的默认 HTTP(S) 端口也会保留。 */
export function parseGatewayEndpoint(value: string): RosEndpointParts {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) throw new Error('invalid gateway URL');
    const secure = url.protocol === 'https:';
    return { host: url.hostname, port: Number(url.port) || (secure ? 443 : 80), secure };
  } catch {
    return { host: '', port: DEFAULT_GATEWAY_PORT, secure: false };
  }
}

export function buildGatewayEndpoint(parts: RosEndpointParts): string {
  return buildEndpoint({ ...parts, path: undefined }, parts.secure ? 'https' : 'http');
}

/** 旧版两个地址的主机不同时，以当前选中的数据源为准，并保留各自的端口和协议。 */
export function parseDeviceEndpoints(bridgeUrl: string, gatewayUrl: string, provider: string) {
  const bridge = parseRosEndpoint(bridgeUrl);
  const gateway = parseGatewayEndpoint(gatewayUrl);
  const host = provider === 'gateway' ? gateway.host || bridge.host : bridge.host || gateway.host;
  return { host, bridge, gateway };
}

function buildEndpoint(parts: RosEndpointParts, protocol: 'ws' | 'wss' | 'http' | 'https'): string {
  const host = parts.host.trim();
  if (!host || /[\s\\/@?#]/.test(host) || !Number.isInteger(parts.port) || parts.port < 1 || parts.port > 65535) return '';
  try {
    const url = new URL(`${protocol}://${host}:${parts.port}${parts.path || ''}`);
    if (url.username || url.password || !url.hostname) return '';
    return url.href.replace(/\/$/, '');
  } catch { return ''; }
}
