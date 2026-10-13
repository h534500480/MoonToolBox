// 功能说明：把界面中的共享主机、协议和 ROS 端口转换为现有连接层使用的完整 URL。
export interface RosEndpointParts {
  host: string;
  port: number;
  secure: boolean;
  path?: string;
}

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
  const host = parts.host.trim();
  if (!host || /[\s/@?#]/.test(host) || !Number.isInteger(parts.port) || parts.port < 1 || parts.port > 65535) return '';
  try {
    const url = new URL(`${parts.secure ? 'wss' : 'ws'}://${host}:${parts.port}${parts.path || ''}`);
    if (url.username || url.password || !url.hostname) return '';
    return url.href.replace(/\/$/, '');
  } catch { return ''; }
}
