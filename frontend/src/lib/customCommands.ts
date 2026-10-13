// 功能说明：定义远程自定义命令、兼容旧版 ROS 按钮并维护列表顺序。
export interface CustomCommand {
  id: string;
  name: string;
  description: string;
  command: string;
}

export const CUSTOM_COMMANDS_STORAGE_KEY = "ros-platform.custom-commands.v1";

/** 保存前只校验界面约束；命令由已授权的 SSH 用户在目标机执行。 */
export function validateCustomCommand(input: CustomCommand): string | null {
  if (!input.name.trim()) return "请输入按钮名称。";
  if (!input.command.trim()) return "请输入完整的远程命令。";
  if (input.command.length > 8192) return "命令不得超过 8192 字符。";
  return null;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/** 旧按钮在读取时转换为等价的 ROS CLI 文本，避免已有配置消失。 */
function normalizeStoredCommand(value: unknown): CustomCommand | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || typeof item.name !== "string" ||
    typeof item.description !== "string") return null;
  if (typeof item.command === "string") {
    const command = { id: item.id, name: item.name, description: item.description, command: item.command };
    return validateCustomCommand(command) ? null : command;
  }
  if (typeof item.target !== "string" || typeof item.messageType !== "string" ||
    typeof item.payload !== "string" || !["topic", "service"].includes(String(item.kind))) return null;
  const verb = item.kind === "topic" ? "topic pub -1" : "service call";
  const command = {
    id: item.id, name: item.name, description: item.description,
    command: `ros2 ${verb} ${shellQuote(item.target)} ${shellQuote(item.messageType)} ${shellQuote(item.payload)}`,
  };
  return validateCustomCommand(command) ? null : command;
}

/** 过滤损坏项并去重；读取旧版 topic/service 定义时转换为完整命令。 */
export function parseCustomCommands(raw: string | null): CustomCommand[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ids = new Set<string>();
    return parsed.flatMap(item => {
      const command = normalizeStoredCommand(item);
      if (!command || ids.has(command.id)) return [];
      ids.add(command.id);
      return [command];
    });
  } catch {
    return [];
  }
}

/** 搜索期间只重排可见项，隐藏项留在原槽位。 */
export function reorderVisibleCommands(items: CustomCommand[], orderedIds: string[]): CustomCommand[] {
  const visible = new Set(orderedIds);
  if (visible.size !== orderedIds.length ||
    orderedIds.some(id => !items.some(item => item.id === id))) return items;
  const byId = new Map(items.map(item => [item.id, item]));
  let cursor = 0;
  return items.map(item => visible.has(item.id) ? byId.get(orderedIds[cursor++])! : item);
}
