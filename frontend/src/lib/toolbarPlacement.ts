// 功能说明：根据工作区内实际面板矩形，为视角工具栏选择不遮挡内容的位置。
export interface UiRect { left: number; top: number; right: number; bottom: number }
export interface ToolbarPlacement { left: number; top: number; layout: "row" | "column"; axisVisible: boolean }

const EDGE = 12;
const GAP = 8;
const AXIS_SIZE = 90;
const ROW_GAP = 12;
const COLUMN_GAP = 6;

/** 在候选边缘位置中选择最低且无碰撞的落点；行布局优先由可用空间自然决定。 */
function findPosition(width: number, height: number, obstacles: UiRect[], areaWidth: number, areaHeight: number) {
  const xs = [EDGE, areaWidth - width - EDGE, ...obstacles.flatMap(rect => [rect.right + GAP, rect.left - width - GAP])];
  const ys = [EDGE, areaHeight - height - EDGE, ...obstacles.flatMap(rect => [rect.bottom + GAP, rect.top - height - GAP])];
  let best: { left: number; top: number } | null = null;
  for (const left of xs) for (const top of ys) {
    if (left < EDGE || top < EDGE || left + width > areaWidth - EDGE || top + height > areaHeight - EDGE) continue;
    const blocked = obstacles.some(rect => left < rect.right + GAP && left + width > rect.left - GAP && top < rect.bottom + GAP && top + height > rect.top - GAP);
    if (!blocked && (!best || top > best.top || (top === best.top && left < best.left))) best = { left, top };
  }
  return best;
}

/** 尺寸、面板增减或高度变化时重新计算；没有完整空位则只保留重置按钮。 */
export function placeViewToolbar(areaWidth: number, areaHeight: number, resetWidth: number, resetHeight: number, obstacles: UiRect[]): ToolbarPlacement {
  const rowWidth = resetWidth + ROW_GAP + AXIS_SIZE;
  const rowHeight = Math.max(resetHeight, AXIS_SIZE);
  const columnWidth = Math.max(resetWidth, AXIS_SIZE);
  const columnHeight = resetHeight + COLUMN_GAP + AXIS_SIZE;
  const row = findPosition(rowWidth, rowHeight, obstacles, areaWidth, areaHeight);
  const column = findPosition(columnWidth, columnHeight, obstacles, areaWidth, areaHeight);
  if (row && (!column || row.top >= column.top)) return { ...row, layout: "row", axisVisible: true };
  if (column) return { ...column, layout: "column", axisVisible: true };
  const reset = findPosition(resetWidth, resetHeight, obstacles, areaWidth, areaHeight);
  return { left: reset?.left ?? EDGE, top: reset?.top ?? EDGE, layout: "row", axisVisible: false };
}
