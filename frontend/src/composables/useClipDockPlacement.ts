// 功能说明：按导航任务面板的实际边界停靠地图裁剪工具，避免固定偏移在无详情时悬空。
import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";

interface ClipDockPlacement {
  toolsRight: number;
  widgetRight: number;
  overlay: boolean;
}

const EDGE = 16;
const GAP = 6;
const DETAIL_GAP = 12;

/** 详情旁空间不足时回到右边缘，交由主动打开的裁剪层覆盖详情。 */
export function placeClipDock(
  area: { left: number; right: number },
  detail: { left: number } | null,
  sidebar: { right: number } | null,
  toolWidth: number,
  widgetWidth: number,
  edge = EDGE,
): ClipDockPlacement {
  const dockAt = (right: number, overlay: boolean) => ({
    toolsRight: right, widgetRight: right + toolWidth + GAP, overlay,
  });
  if (!detail) return dockAt(edge, false);
  const right = area.right - detail.left + DETAIL_GAP;
  const widgetLeft = area.right - right - toolWidth - (widgetWidth ? GAP + widgetWidth : 0);
  const safeLeft = Math.max(area.left + edge, (sidebar?.right ?? area.left) + 10);
  return widgetLeft >= safeLeft ? dockAt(right, false) : dockAt(edge, true);
}

export function useClipDockPlacement(
  workspace: Ref<HTMLElement | undefined>,
  mode: Ref<string>,
  activeTool: Ref<string | null>,
) {
  const initial = { toolsRight: EDGE, widgetRight: EDGE + 50, overlay: false, plannerRightInset: EDGE + 50 };
  const placement = ref(initial);
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let observedDetail: HTMLElement | null = null;
  let frame = 0;

  function measure() {
    frame = 0;
    const root = workspace.value;
    if (!root || mode.value !== "navigation") {
      placement.value = initial;
      return;
    }
    const area = root.getBoundingClientRect();
    const detail = root.querySelector<HTMLElement>(".navigation-task-ui.has-selection .task-details");
    const sidebar = root.querySelector<HTMLElement>(".navigation-task-ui .task-sidebar:not(.collapsed)");
    const tools = root.querySelector<HTMLElement>(".nav-side-tools.navigation-tools");
    const widget = root.querySelector<HTMLElement>(".nav-offline-clip-widget.navigation-clip");
    const detailRect = detail?.getBoundingClientRect();
    const sidebarRect = sidebar?.getBoundingClientRect();
    const toolWidth = tools?.offsetWidth || 44;
    const widgetWidth = activeTool.value === "offlineClip" ? widget?.offsetWidth ?? 0 : 0;
    const edge = Number.parseFloat(getComputedStyle(root).getPropertyValue("--workspace-edge")) || EDGE;
    if (observedDetail !== detail) {
      if (observedDetail) resizeObserver?.unobserve(observedDetail);
      observedDetail = detail;
      if (detail) resizeObserver?.observe(detail);
    }
    if (sidebar) resizeObserver?.observe(sidebar);
    if (tools) resizeObserver?.observe(tools);
    if (widget && activeTool.value === "offlineClip") resizeObserver?.observe(widget);
    const dock = placeClipDock(
      area,
      detailRect?.width ? detailRect : null,
      sidebarRect?.width ? sidebarRect : null,
      toolWidth,
      widgetWidth,
      edge,
    );
    // 同行规划面板使用剩余空间，展开裁剪或详情后也能保留间隔。
    const occupied = widgetWidth ? dock.widgetRight + widgetWidth : dock.toolsRight + toolWidth;
    placement.value = { ...dock, plannerRightInset: Math.max(occupied, detailRect ? area.right - detailRect.left : 0) + GAP };
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(measure); }

  onMounted(() => {
    const root = workspace.value;
    if (!root) return;
    resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(root);
    mutationObserver = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches(".task-details,.nav-offline-clip-widget") || !!node.querySelector(".task-details,.nav-offline-clip-widget"))))) schedule();
    });
    mutationObserver.observe(root, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    schedule();
  });
  watch([mode, activeTool], schedule);
  onBeforeUnmount(() => {
    if (frame) cancelAnimationFrame(frame);
    resizeObserver?.disconnect();
    observedDetail = null;
    mutationObserver?.disconnect();
    window.removeEventListener("resize", schedule);
  });
  return placement;
}
