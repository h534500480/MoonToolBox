// 功能说明：监听工作区和浮动面板的真实尺寸，驱动三维视角工具栏避让布局。
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import { placeViewToolbar, type ToolbarPlacement, type UiRect } from "../lib/toolbarPlacement";

const OBSTACLES = ".settings-button,.monitor-dock,.topics-drawer,.nav-side-tools,.pose-widget,.task-connection,.task-execution,.task-sidebar,.task-protocol-float,.nav-offline-clip-widget,.task-details,.mapping-source-panel,.mapping-output-panel,.platform-toolbelt,.task-controls,.mapping-control-bar,.workspace-mode-switch,.status-hud,.platform-top-left";

export function useToolbarPlacement(workspace: Ref<HTMLElement | undefined>, toolbar: Ref<HTMLElement | undefined>) {
  const placement = ref<ToolbarPlacement>({ left: 20, top: 20, layout: "row", axisVisible: true });
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let frame = 0;

  /** DOM 矩形先转为工作区坐标；不可见面板不参与碰撞，避免切换模式后留下空白。 */
  function measure() {
    frame = 0;
    const root = workspace.value, bar = toolbar.value;
    if (!root || !bar) return;
    const area = root.getBoundingClientRect();
    const reset = bar.querySelector<HTMLButtonElement>(".pill-button");
    if (!reset || area.width <= 0 || area.height <= 0) return;
    const obstacles: UiRect[] = [];
    root.querySelectorAll<HTMLElement>(OBSTACLES).forEach(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (rect.width <= 0 || rect.height <= 0 || style.display === "none" || style.visibility === "hidden") return;
      obstacles.push({ left: rect.left - area.left, top: rect.top - area.top, right: rect.right - area.left, bottom: rect.bottom - area.top });
      resizeObserver?.observe(element);
    });
    placement.value = placeViewToolbar(area.width, area.height, Math.max(90, reset.offsetWidth), Math.max(34, reset.offsetHeight), obstacles);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }
  onMounted(() => {
    resizeObserver = new ResizeObserver(schedule);
    if (workspace.value) {
      resizeObserver.observe(workspace.value);
      mutationObserver = new MutationObserver(records => {
        if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && (node.matches(OBSTACLES) || node.querySelector(OBSTACLES))))) schedule();
      });
      mutationObserver.observe(workspace.value, { childList: true, subtree: true });
    }
    window.addEventListener("resize", schedule);
    schedule();
  });
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    window.removeEventListener("resize", schedule);
  });
  return { placement, schedule };
}
