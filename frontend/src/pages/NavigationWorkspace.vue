<!-- 功能说明：platform 全屏工作台；业务操作保留旧控制器语义并分组放入玻璃面板。 -->
<script setup lang="ts">
import { useProgressLog } from "../composables/useProgressLog";
import LogOutput from "../components/LogOutput.vue";
import HelpHint from "../components/HelpHint.vue";
import { ref, shallowRef, computed, watch, reactive, onBeforeUnmount } from "vue";
import { useMapping } from "../composables/useMapping";
import { useTaskNavigation } from "../composables/useTaskNavigation";
import type { NavigationProtocol } from "../lib/rosNavigationTransport";
import type { NavViewerDisplay } from "../lib/ros/displayRegistry";
import { DEFAULT_PCT_VISUAL_SETTINGS, type PctVisualSettings } from "../lib/scene/pctPreviewLayer";
import { usePlatformTelemetry } from "../composables/usePlatformTelemetry";
import {
  isDetailsOpen,
  onDetailsToggle,
} from "../composables/usePersistentDetails";
import { openLocalPath, buildBackendImageUrl, fetchNavPctPreviewResult, type PctMapPreview } from "../api/client";
import { runNavPreviewJob } from "../lib/navPreviewLoader";
import {
  Settings,
  RotateCcw,
  Battery,
  LocateFixed,
  Radar,
  Gauge,
  Radio,
  SlidersHorizontal,
  Activity,
  FolderOpen,
  Navigation,
  TerminalSquare,
  X,
} from "@lucide/vue";
import PlatformLauncher from "../components/PlatformLauncher.vue";
import GlassDrawer from "../components/GlassDrawer.vue";
import Nav3DViewer from "../components/Nav3DViewer.vue";
import NavTopicPanelList from "../components/NavTopicPanelList.vue";
import NavigationTasks from "../components/NavigationTasks.vue";
import CustomCommandPanel from "../components/CustomCommandPanel.vue";
import PlatformSelect from "../components/PlatformSelect.vue";
import { useCustomCommands } from "../composables/useCustomCommands";
import { buildGatewayEndpoint, buildRosEndpoint, parseDeviceEndpoints, parseRosEndpoint } from "../lib/ros/endpointSettings";
import { gatewayToken, rememberedGatewayToken, setGatewayToken, storeGatewayToken } from "../lib/ros/gatewayDiscovery";
import { navigationRosSource } from "../lib/ros/navigationSource";
import type { CustomCommand } from "../lib/customCommands";
import MappingWorkspace from "../components/MappingWorkspace.vue";
import type { RasterVisualState } from "../lib/mapping/rasterMap";
import ViewAxis from "../components/ViewAxis.vue";
import { useToolbarPlacement } from "../composables/useToolbarPlacement";
import { useClipDockPlacement } from "../composables/useClipDockPlacement";
import type { TaskPoint } from "../lib/navigationTasks";
import type { PointActionExecutor } from "../lib/navigationRunner";
import DemoDock from "../components/DemoDock.vue";
import { demoData, demoTopics } from "../platform/demo";
import { visual, platformState } from "../platform/ui";
import { interaction, setLayoutPreset } from "../platform/interaction";
import { useNavigationController } from "../composables/useNavigationController";
import type { ToolDefinition } from "../types";
const props = defineProps<{
  tool: ToolDefinition;
  loading: boolean;
  summary: string;
  logs: string[];
  resultData: Record<string, any>;
}>();
const emit = defineEmits<{
  run: [values: Record<string, string>];
  clearLogs: [];
}>();
const {
  connectionEnabled,
  formValues,
  defaultMainDisplayColor,
  selectedNavTopics,
  navSidePanels,
  navFullPanels,
  navMainDisplays,
  rosRuntimeParamsLoading,
  rosTopicQuery,
  rosTopicOptions,
  rosInspectResult,
  rosTopicsMessage,
  rosReconnectToken,
  rosDataSourceConfigLoaded,
  rosRuntimeParams,
  rosRuntimeParamsMessage,
  rosSharedSessionStats,
  navDelayPanelCollapsed,
  navViewerRef,
  navDelayTopicsInput,
  navDelayAggregateLines,
  navDelayOverviewRecording,
  navDelayMessage,
  navRuntimeParamsPanelCollapsed,
  navDisplayManagerCollapsed,
  navRecordingFiles,
  navRecordingFilesDirectory,
  navRecordingFilesLoading,
  navRecordingFilesMessage,
  navRecordingPreviewPath,
  navRecordingPreviewText,
  navRecordingPreviewKind,
  navRecordingParsedPayload,
  navRecordingChartMetricLabel,
  navRecordingChartRangeStart,
  navRecordingChartRangeEnd,
  navRecordingChartHover,
  navInteractionMode,
  navControlLoading,
  navControlMessage,
  manualInitialPoseX,
  manualInitialPoseY,
  manualInitialPoseZ,
  manualInitialPoseYaw,
  initialPosePointCloudTopic,
  initialPosePointCloudLoading,
  initialPosePointCloudSize,
  initialPoseTopicDropdownOpen,
  offlineMapLoading,
  offlineMapMessage,
  offlineMapPreview,
  offlineMapDisplayMode,
  selectedNavTopicOptions,
  filteredInitialPosePointCloudTopicOptions,
  mergedToolLogs,
  navDisplayManagerLabel,
  initialPoseModeButtonLabel,
  filteredRosTopicOptions,
  navDelayTopicDefinitions,
  navDelayOverviewAxisInfo,
  normalizeRosBridgeTimeoutMs,
  clearToolLogs,
  handleRosRuntimeLog,
  triggerRosReconnect,
  disconnectNavControlAdapter,
  navDelayRecordingDurationText,
  toggleNavDelayOverviewRecording,
  disconnectNavDelayPanel,
  applyNavDelayTopics,
  reconnectNavDelayPanel,
  toggleNavDelayPanel,
  isNavDelayOverviewTopicSelected,
  toggleNavDelayOverviewTopic,
  browseField,
  saveRosNavConfig,
  inspectRosNavSource,
  refreshRosTopics,
  loadRosRuntimeParamsPanel,
  formatRuntimeParamValue,
  toggleNavRuntimeParamsPanel,
  toggleNavRuntimeGroup,
  isNavRuntimeGroupCollapsed,
  toggleNavRuntimeNode,
  isNavRuntimeNodeCollapsed,
  enterInitialPoseMode,
  enterNavGoalMode,
  submitManualInitialPose,
  offlineMapDisplayedVoxelCount,
  offlineMapTotalVoxelCount,
  normalizedInitialPoseBaseHeightOffset,
  normalizedInitialPoseGroundNormalRadius,
  normalizedInitialPoseGroundMaxSlope,
  openInitialPoseTopicDropdown,
  selectInitialPosePointCloudTopic,
  handleInitialPoseTopicInputKeydown,
  captureInitialPosePointCloudFrame,
  loadOfflineMapPointCloud,
  clearOfflineMapPointCloud,
  setOfflineMapDisplayMode,
  cancelInitialPoseCandidate,
  confirmInitialPoseCandidate,
  handleNavViewerInteraction,
  sendNavControlCommand,
  triggerAutoLocalization,
  loadNavRecordingFiles,
  resetNavRecordingChartState,
  activeNavRecordingMetric,
  activeNavRecordingMetricSamples,
  navRecordingChartTimeText,
  navRecordingChartPolylinePoints,
  setNavRecordingMetric,
  zoomNavRecordingChart,
  handleNavRecordingChartWheel,
  handleNavRecordingChartPointerDown,
  handleNavRecordingChartPointerMove,
  stopNavRecordingChartDrag,
  previewNavRecordingFile,
  removeNavRecordingFile,
  addSelectedTopicsAsSidePanels,
  addSelectedTopicsToMainView,
  addTopicToDelayWindow,
  addTopicToMainView,
  addTopicAsSidePanel,
  addTopicAsFullPanel,
  removeMainDisplay,
  updateMainDisplayPointSize,
  updateMainDisplayPointEmissiveIntensity,
  updateMainDisplayHzLimit,
  updateMainDisplayPointColorMode,
  updateMainDisplayColor,
  updateMainDisplayMapOpacity,
  updateMainDisplayTfLabelSize,
  updateMainDisplayTfShowNames,
  tfFramesForDisplay,
  isTfFrameSelected,
  showAllMainDisplayTfFrames,
  toggleMainDisplayTfFrame,
  handleTfFramesChange,
  toggleNavDisplayManager,
  toggleNavSidePanel,
  toggleNavFullPanel,
  removeNavSidePanel,
  removeNavFullPanel,
  updateNavSidePanelConfig,
  updateNavFullPanelConfig,
} = useNavigationController(props, emit);
const rasterVisual = shallowRef<RasterVisualState>({ document: null, revision: 0, pixelRevision: 0, editing: false });
const mappingPanel = ref<InstanceType<typeof MappingWorkspace>>();
const workspaceElement = ref<HTMLElement>();
const viewToolbarElement = ref<HTMLElement>();
const { placement: viewToolbarPlacement } = useToolbarPlacement(workspaceElement, viewToolbarElement);
const mappingFocusToken = ref(0);
const viewQuaternion = ref<[number, number, number, number]>([0, 0, 0, 1]);
function snapAxisView(axis: 'x' | 'y' | 'z', sign: number) { navViewerRef.value?.snapAxisView(axis, sign); }
function rotateAxisView(dx: number, dy: number) { navViewerRef.value?.rotateAxisView(dx, dy); }
const mappingCropActive = ref(false);
const mappingCropVertices = ref(0);
const mappingCropInside = ref(true);
const mappingCropPointMode = ref(false);
const mappingCropReferenceMode = ref(false);
function handleMappingCrop(active: boolean, inside: boolean, pointMode = false, referenceMode = false) {
  mappingCropActive.value = active;
  mappingCropInside.value = inside;
  mappingCropPointMode.value = active && pointMode;
  mappingCropReferenceMode.value = active && referenceMode;
  mappingCropVertices.value = 0;
}
const rosConnectionReady = computed(() => connectionEnabled.value && rosDataSourceConfigLoaded.value);
const navRos = computed(() => navigationRosSource(formValues));
const deviceEndpoints = ref(parseDeviceEndpoints(formValues.ros_bridge_url || "", formValues.ros_gateway_url || "", navRos.value.provider));
let localBridgeUrl = "";
let localGatewayUrl = "";

// 配置保存仍用完整地址，以兼容旧版设置和建图、SSH 的读取入口。
watch(() => [formValues.ros_bridge_url || "", formValues.ros_gateway_url || ""], ([bridge, gateway]) => {
  if (bridge === localBridgeUrl && gateway === localGatewayUrl) return;
  deviceEndpoints.value = parseDeviceEndpoints(bridge, gateway, navRos.value.provider);
});
watch(deviceEndpoints, ({ host, bridge, gateway }) => {
  localBridgeUrl = buildRosEndpoint({ ...bridge, host });
  localGatewayUrl = buildGatewayEndpoint({ ...gateway, host });
  formValues.ros_bridge_url = localBridgeUrl;
  formValues.ros_gateway_url = localGatewayUrl;
}, { deep: true, immediate: true });

const gatewayTokenInput = ref("");
const rememberGatewayToken = ref(false);
const gatewaySettingsError = ref("");
watch(() => formValues.ros_gateway_url, (url) => {
  gatewayTokenInput.value = gatewayToken(url || "");
  rememberGatewayToken.value = Boolean(rememberedGatewayToken(url || ""));
  gatewaySettingsError.value = "";
}, { immediate: true });

/** 忘记令牌时立即清除浏览器记录，当前连接仍可使用内存中的令牌。 */
function persistGatewayToken() {
  const url = formValues.ros_gateway_url;
  if (!url) return;
  try {
    storeGatewayToken(url, rememberGatewayToken.value ? gatewayTokenInput.value : "");
  } catch {
    gatewaySettingsError.value = "浏览器无法更新已记住的 Gateway 令牌。";
  }
}

function updateGatewayTokenPreference(remember: boolean) {
  rememberGatewayToken.value = remember;
  gatewaySettingsError.value = "";
  persistGatewayToken();
}

/** 将当前令牌应用到选定网关，输入错误留在设置区内。 */
function applyGatewaySettings() {
  if (navRos.value.provider !== "gateway") return true;
  try {
    if (!gatewayTokenInput.value.trim()) throw new Error("请输入 ROS Gateway 访问令牌。");
    setGatewayToken(navRos.value.url, gatewayTokenInput.value);
    gatewaySettingsError.value = "";
    if (rememberGatewayToken.value) persistGatewayToken();
    return true;
  } catch (error) {
    gatewaySettingsError.value = (error as Error).message;
    return false;
  }
}

function inspectNavigationSource() {
  if (applyGatewaySettings()) void inspectRosNavSource();
}

const customCommands = useCustomCommands(() => formValues.ros_bridge_url || "");
const mapping = reactive(useMapping(connectionEnabled, formValues, () => customCommands.settings.value.accessToken));
const pointActionExecutor: PointActionExecutor = {
  ready: customCommands.taskActionError,
  run: customCommands.runTaskAction,
};
const remoteCommandHost = computed(() => parseRosEndpoint(formValues.ros_bridge_url || "").host);
const remoteCommandLocalPage = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const remoteCommandReady = computed(() => Boolean(remoteCommandHost.value && customCommands.settings.value.username
  && customCommands.settings.value.password && (remoteCommandLocalPage
    || (window.location.protocol === 'https:' && customCommands.settings.value.accessToken))));
const remoteCommandSettingsOpen = ref(false);
function openRemoteCommandSettings() {
  remoteCommandSettingsOpen.value = true;
  activeDrawer.value = 'settings';
}
function onRemoteCommandSettingsToggle(event: Event) {
  remoteCommandSettingsOpen.value = (event.target as HTMLDetailsElement).open;
  onDetailsToggle('settings-remote-command', event);
}
const commandDraft = ref<CustomCommand>(blankCustomCommand());
const commandError = ref("");
function blankCustomCommand(): CustomCommand {
  return { id: globalThis.crypto?.randomUUID?.() || `command-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: "", description: "", command: "" };
}
function openCommandEditor(id?: string) {
  const existing = customCommands.items.value.find(item => item.id === id);
  commandDraft.value = existing ? { ...existing } : blankCustomCommand();
  commandError.value = "";
  activeDrawer.value = "customCommand";
}
function saveCommandDraft() {
  const error = customCommands.upsert(commandDraft.value);
  if (error) { commandError.value = error; return; }
  activeDrawer.value = "";
}
function runCustomCommand(id: string) {
  const command = customCommands.items.value.find(item => item.id === id);
  if (command) void customCommands.execute(command);
}
const { batteryText, speedText } = usePlatformTelemetry(
  rosConnectionReady,
  formValues,
);
const navigationProtocolKey = "ros-platform.navigation-protocol.v1";
function restoreNavigationProtocol(): NavigationProtocol {
  try { return localStorage.getItem(navigationProtocolKey) === "pct" ? "pct" : "nav2"; }
  catch { return "nav2"; }
}
const navigationProtocol = ref<NavigationProtocol>(restoreNavigationProtocol());
watch(navigationProtocol, value => {
  try { localStorage.setItem(navigationProtocolKey, value); }
  catch (error) { console.warn("无法保存全局规划模式", error); }
});
const { transport: taskTransport, status: taskNavigationStatus,
  bodyHeight: pctParameterHeight, bodyHeightSource: pctParameterSource } =
  useTaskNavigation(rosConnectionReady, formValues, navigationProtocol);
const pctBodyHeight = pctParameterHeight;
const pctHeightSource = pctParameterSource;
const pctMap = shallowRef<PctMapPreview | null>(null);
const pctMapLoading = ref(false);
const pctMapMessage = ref("");
const pctMapLayer = ref("all");
const pctMapVisible = reactive({ ground: true, blocked: true, traversable: true, ceiling: false });
const pctDisplayMode = ref<"voxel" | "pointcloud" | "render">("pointcloud");
const pctPreviewBudgetKey = "ros-platform-pct-preview-budget";
function restorePctPreviewBudget() {
  try {
    const saved = JSON.parse(localStorage.getItem(pctPreviewBudgetKey) || "null");
    return {
      maxPoints: Number.isInteger(saved?.maxPoints) && saved.maxPoints >= 1000 && saved.maxPoints <= 1000000 ? saved.maxPoints : 100000,
      maxVoxels: Number.isInteger(saved?.maxVoxels) && saved.maxVoxels >= 1000 && saved.maxVoxels <= 200000 ? saved.maxVoxels : 100000,
    };
  } catch { return { maxPoints: 100000, maxVoxels: 100000 }; }
}
const pctPreviewBudget = reactive(restorePctPreviewBudget());
watch(pctPreviewBudget, budget => {
  if (!Number.isInteger(budget.maxPoints) || budget.maxPoints < 1000 || budget.maxPoints > 1000000 ||
      !Number.isInteger(budget.maxVoxels) || budget.maxVoxels < 1000 || budget.maxVoxels > 200000) return;
  try { localStorage.setItem(pctPreviewBudgetKey, JSON.stringify(budget)); }
  catch (error) { console.warn("无法保存 PCT 预览预算", error); }
});
const pctVisualStorageKey = "ros-platform-pct-visual-settings";
function restorePctVisualSettings(): PctVisualSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(pctVisualStorageKey) || "null");
    if (!saved || typeof saved !== "object") return { ...DEFAULT_PCT_VISUAL_SETTINGS };
    const restored = { ...DEFAULT_PCT_VISUAL_SETTINGS, ...saved };
    if (!Number.isFinite(restored.pointSize) || restored.pointSize < 0.005 || restored.pointSize > 1)
      restored.pointSize = DEFAULT_PCT_VISUAL_SETTINGS.pointSize;
    for (const key of ["groundColor", "blockedColor", "traversableColor", "ceilingColor"] as const)
      if (typeof restored[key] !== "string" || !/^#[0-9a-fA-F]{6}$/.test(restored[key]))
        restored[key] = DEFAULT_PCT_VISUAL_SETTINGS[key];
    return restored;
  } catch { return { ...DEFAULT_PCT_VISUAL_SETTINGS }; }
}
const pctVisualSettings = reactive(restorePctVisualSettings());
watch(pctVisualSettings, settings => {
  navViewerRef.value?.setPctMapVisualSettings({ ...settings });
  try { localStorage.setItem(pctVisualStorageKey, JSON.stringify(settings)); }
  catch (error) { console.warn("无法保存 PCT 预览外观", error); }
});
const settingsSaveMessage = ref("");
let pctMapLoadRevision = 0;
const mapLoadActivity = ref<{ kind: "pct" | "pcd"; stage: string; percent: number | null;
  controller: AbortController } | null>(null);
const mapLoadLog = useProgressLog(() => {
  const activity = mapLoadActivity.value;
  if (!activity) return "";
  return activity.percent === null ? activity.stage : `${activity.stage} · ${activity.percent}%`;
}, () => mapLoadActivity.value?.controller);
const controlLog = useProgressLog(() => navControlMessage.value, () => navRos.value.sharedKey);
function updateMapLoadActivity(controller: AbortController, stage: string, percent: number | null) {
  if (mapLoadActivity.value?.controller === controller)
    mapLoadActivity.value = { ...mapLoadActivity.value,
      stage: controller.signal.aborted ? "正在取消加载…" : percent !== null && percent >= 99 ? "正在解析并切换预览…" : stage,
      percent };
}
const lastMapLoad = ref<{ kind: "pct" | "pcd"; result: string; log: string } | null>(null);
/** 进度浮窗关闭后，仍可在对应的离线地图配置中回看最近一次加载结果。 */
function finishMapLoad(controller: AbortController, result: string) {
  const activity = mapLoadActivity.value;
  if (activity?.controller !== controller) return;
  lastMapLoad.value = { kind: activity.kind, result, log: [mapLoadLog.value, result].filter(Boolean).join("\n") };
  mapLoadActivity.value = null;
}
function cancelMapLoad() {
  const activity = mapLoadActivity.value;
  if (!activity || activity.controller.signal.aborted) return;
  updateMapLoadActivity(activity.controller, "正在取消加载…", activity.percent);
  activity.controller.abort();
}
onBeforeUnmount(cancelMapLoad);

async function startOfflineMapLoad() {
  if (mapLoadActivity.value) return;
  const controller = new AbortController();
  mapLoadActivity.value = { kind: "pcd", stage: "准备加载离线点云", percent: 0, controller };
  try {
    await loadOfflineMapPointCloud((stage, percent) => updateMapLoadActivity(controller, stage, percent), controller.signal);
  } finally {
    finishMapLoad(controller, offlineMapMessage.value);
  }
}

/** 只把可信后端本机路径交给读取服务；显示样本不充当完整导航地图。 */
async function loadPctMap() {
  const path = formValues.pct_map_path?.trim();
  if (!path) { pctMapMessage.value = "请先选择后端电脑上的 PCT .pickle 缓存。"; return; }
  if (mapLoadActivity.value) return;
  if (!Number.isInteger(pctPreviewBudget.maxPoints) || pctPreviewBudget.maxPoints < 1000 || pctPreviewBudget.maxPoints > 1000000 ||
      !Number.isInteger(pctPreviewBudget.maxVoxels) || pctPreviewBudget.maxVoxels < 1000 || pctPreviewBudget.maxVoxels > 200000) {
    pctMapMessage.value = "预览点数须为 1000～1000000 的整数，最大 voxel 须为 1000～200000 的整数。";
    return;
  }
  const controller = new AbortController();
  mapLoadActivity.value = { kind: "pct", stage: "准备读取 PCT 缓存", percent: 0, controller };
  const revision = ++pctMapLoadRevision;
  pctMapLoading.value = true;
  pctMapMessage.value = "正在读取 PCT 层析缓存…";
  try {
    const layer = pctMapLayer.value === "all" ? null : Number(pctMapLayer.value);
    const jobId = await runNavPreviewJob("pct", { path, body_height: pctBodyHeight.value ?? 0.5,
      max_points: pctPreviewBudget.maxPoints, layer }, controller.signal,
    status => updateMapLoadActivity(controller, status.stage, status.percent));
    const preview = await fetchNavPctPreviewResult(jobId, controller.signal, (received, total) =>
      updateMapLoadActivity(controller, `传输 PCT 图层 · ${(received / 1048576).toFixed(1)} MiB`,
        total > 0 ? 95 + Math.min(4, Math.floor(4 * received / total)) : null));
    if (revision !== pctMapLoadRevision) return;
    updateMapLoadActivity(controller, "更新三维主视图", 99);
    navViewerRef.value?.attachPctMapPreview(preview, pctPreviewBudget.maxVoxels);
    navViewerRef.value?.setPctMapLayers(pctMapVisible);
    navViewerRef.value?.setPctMapVisualSettings({ ...pctVisualSettings });
    navViewerRef.value?.setClipTarget("pct");
    pctMap.value = preview;
    pctMapMessage.value = `已加载 ${preview.shape[0]} 层；地表 ${preview.maps.ground.points} 点、可通行 ${preview.maps.traversable.points} 点。`;
  } catch (error) {
    if (revision === pctMapLoadRevision) {
      pctMapMessage.value = (error as Error).name === "AbortError" ? "已取消 PCT 缓存加载。" : (error as Error).message;
    }
  } finally {
    if (revision === pctMapLoadRevision) pctMapLoading.value = false;
    finishMapLoad(controller, pctMapMessage.value);
  }
}
watch(pctBodyHeight, value => {
  if (pctMap.value && value && Math.abs(pctMap.value.body_height - value) > 0.001)
    void loadPctMap();
});
function clearPctMap() {
  if (mapLoadActivity.value?.kind === "pct") cancelMapLoad();
  pctMapLoadRevision++;
  pctMapLoading.value = false;
  navViewerRef.value?.clearPctMapPreview();
  pctMap.value = null;
  pctMapMessage.value = "已清除 PCT 层析预览。";
}
function updatePctMapLayers() { navViewerRef.value?.setPctMapLayers(pctMapVisible); }
async function savePlatformSettings() {
  settingsSaveMessage.value = "正在保存页面配置…";
  if (navRos.value.provider === "gateway" && rememberGatewayToken.value) {
    gatewaySettingsError.value = "";
    persistGatewayToken();
  }
  try {
    await saveRosNavConfig();
    await customCommands.saveSettings();
    settingsSaveMessage.value = "页面配置与本机 SSH 凭据已保存。";
  } catch (error) { settingsSaveMessage.value = `保存未完成：${(error as Error).message}`; }
}
const navigationDisplays = computed<NavViewerDisplay[]>(() => {
  if (navigationProtocol.value !== "pct" || workspaceMode.value !== "navigation") return navMainDisplays.value;
  const displays = navMainDisplays.value.filter(display => display.topic !== "/plan");
  if (displays.some(display => display.topic === "/pct_path")) return displays;
  return [...displays, { topic: "/pct_path", messageType: "nav_msgs/msg/Path",
    label: "PCT 三维全局路线", kind: "path", color: "#e49a62" }];
});
function switchNavigationProtocol(value: NavigationProtocol) {
  if (value === navigationProtocol.value) return;
  try {
    taskTransport.setProtocol(value);
    navigationProtocol.value = value;
  } catch (error) {
    taskPanel.value?.notifyProtocolError((error as Error).message);
  }
}
const activeDrawer = ref("");
const poseHelperHint =
  "直接拖动箭头或平面移动，拖动外侧圆环旋转，无需切换模式。";
const workspaceMode = ref<"localization" | "navigation" | "mapping">(
  "localization",
);
const taskPanel = ref<InstanceType<typeof NavigationTasks>>();
const taskPicking = ref(false);
const taskPoints = ref<TaskPoint[]>([]);
/** 顶部只切换工具面板，共用同一个 Viewer 和 ROS 会话。 */
function switchWorkspace(mode: "localization" | "navigation" | "mapping") {
  if (mode === workspaceMode.value) return;
  navInteractionMode.value = "none";
  navViewerRef.value?.clearInitialPoseCandidate();
  activeDrawer.value = "";
  taskPicking.value = false;
  mappingCropActive.value = false;
  mappingCropPointMode.value = false;
  mappingCropReferenceMode.value = false;
  mappingCropVertices.value = 0;
  workspaceMode.value = mode;
  if (mode === "navigation" && pctMap.value) navViewerRef.value?.setClipTarget("pct");
  if (mode === "localization" && offlineMapPreview.value) navViewerRef.value?.setClipTarget("offline");
}
/** 工具带抽屉按钮：点击已打开的抽屉时收起，便于配合场景反复操作。 */
function toggleDrawer(id: string) {
  activeDrawer.value = activeDrawer.value === id ? "" : id;
}
// 右侧工具面板：单值互斥展开，null 表示全部收起
type SideToolId = "topics" | "offlineClip" | "commands";
const activeSideTool = ref<SideToolId | null>("topics");
const clipDockPlacement = useClipDockPlacement(workspaceElement, workspaceMode, activeSideTool);
/** 右侧工具栏注册表：新增工具面板时在此追加定义即可接入互斥展开。 */
const sideTools = computed<
  { id: SideToolId; label: string; icon: typeof Radio; enabled: boolean }[]
>(() => workspaceMode.value === "navigation" ? [
  { id: "offlineClip", label: "地图裁剪", icon: SlidersHorizontal, enabled: Boolean(pctMap.value || offlineMapPreview.value) },
] : [
  { id: "topics", label: "话题列表", icon: Radio, enabled: true },
  {
    id: "offlineClip",
    label: "地图裁剪",
    icon: SlidersHorizontal,
    enabled: Boolean(offlineMapPreview.value || pctMap.value),
  },
  { id: "commands", label: "自定义指令", icon: TerminalSquare, enabled: true },
]);
function toggleSideTool(id: SideToolId) {
  activeSideTool.value = activeSideTool.value === id ? null : id;
}
watch([workspaceMode, activeSideTool], ([mode, tool]) => {
  if (mode !== "localization" || tool !== "commands") customCommands.stopAll();
});
// 离线地图加载成功后自动展开裁剪面板，清除后回落到话题列表
watch(offlineMapPreview, (preview) => {
  if (preview && activeSideTool.value !== "offlineClip") {
    activeSideTool.value = "offlineClip";
  } else if (!preview && !pctMap.value && activeSideTool.value === "offlineClip") {
    activeSideTool.value = "topics";
  }
});
watch(pctMap, preview => {
  if (preview && workspaceMode.value === "navigation") activeSideTool.value = "offlineClip";
  else if (!preview && !offlineMapPreview.value && activeSideTool.value === "offlineClip") activeSideTool.value = "topics";
});
const demoDock = ref<InstanceType<typeof DemoDock>>();
const selectedTopic = ref("/plan");
const displayedTopics = computed(() =>
  platformState.demo
    ? demoTopics.filter((t) =>
        t.key.toLowerCase().includes(rosTopicQuery.value.toLowerCase()),
      )
    : filteredRosTopicOptions.value,
);
function addMonitor(topic: {
  key: string;
  type: string;
  label: string;
  note: string;
}) {
  if (platformState.demo) demoDock.value?.add(topic.key);
  else addTopicAsSidePanel(topic);
}
const customName = ref(""),
  customType = ref("std_msgs/msg/Float64"),
  customError = ref("");
function addCustom() {
  customError.value = "";
  activeDrawer.value = "custom";
}
/** 自定义话题使用同一监控入口，演示模式不编造未知类型的数据。 */
function confirmCustom() {
  const name = customName.value.trim(),
    type = customType.value.trim();
  if (!/^\/[A-Za-z0-9_/]+$/.test(name) || !type.includes("/")) {
    customError.value = "请输入以 / 开头的话题名及完整消息类型。";
    return;
  }
  const topic = { key: name, label: name, type, note: "" };
  if (!rosTopicOptions.value.some((t) => t.key === name))
    rosTopicOptions.value.push(topic);
  if (platformState.demo && !demoTopics.some((t) => t.key === name))
    demoTopics.push(topic);
  addMonitor(topic);
  activeDrawer.value = "";
}
const drawerTitles: Record<string, string> = {
  settings: "平台设置",
  control: "定位控制",
  displays: "主视图显示项",
  diagnostics: "诊断与录制",
  custom: "添加话题",
  customCommand: "配置自定义指令",
};
const mainDisplayKindLabels: Record<string, string> = {
  map: "地图",
  pointcloud: "点云",
  path: "路径",
  bspline: "轨迹",
  pose: "定位",
  pose_array: "位姿",
  tf: "TF",
  marker: "标记",
  twist: "速度",
  obstacle_zone: "风险区",
};
function mainDisplayKindLabel(kind: string) {
  return mainDisplayKindLabels[kind] || kind;
}
function compactMessageType(type: string) {
  return type.split("/").slice(-1)[0] || type;
}
function connect() {
  if (!applyGatewaySettings()) return;
  connectionEnabled.value = true;
  triggerRosReconnect();
  void refreshRosTopics();
}
function returnDemo() {
  connectionEnabled.value = false;
  disconnectNavControlAdapter();
  disconnectNavDelayPanel();
  clearOfflineMapPointCloud();
  platformState.demo = true;
  platformState.connected = false;
}
/** 卡片顺序保存在原有工作台配置中。 */
function movePanel(list: typeof navSidePanels.value, from: string, to: string) {
  const a = list.findIndex((p) => p.id === from),
    b = list.findIndex((p) => p.id === to);
  if (a < 0 || b < 0 || a === b) return;
  list.splice(b, 0, list.splice(a, 1)[0]);
}
function dragTopic(event: DragEvent, topic: string) {
  event.dataTransfer?.setData("text/ros-topic", topic);
  event.dataTransfer?.setData("text/plain", topic);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "copy";
  }
}
function findDraggedTopic(event: DragEvent) {
  const topicKey =
    event.dataTransfer?.getData("text/ros-topic") ||
    event.dataTransfer?.getData("text/plain") ||
    "";
  return displayedTopics.value.find((t) => t.key === topicKey);
}
function dropTopic(event: DragEvent) {
  const topic = findDraggedTopic(event);
  if (topic) addMonitor(topic);
}
function dropTopicFromPanel(topicKey: string) {
  const topic = displayedTopics.value.find((t) => t.key === topicKey);
  if (topic) addMonitor(topic);
}
</script>
<template>
  <main
    ref="workspaceElement"
    class="navigation-workspace"
    :class="{ 'clip-dock-overlay': workspaceMode === 'navigation' && activeSideTool === 'offlineClip' && clipDockPlacement.overlay,
      'mapping-clip-open': workspaceMode === 'mapping' && mapping.clipPanelOpen && !mapping.running && !!mapping.clipBounds }"
    :style="{ '--glass-alpha': visual.hudOpacity, '--nav-clip-tools-right': `${clipDockPlacement.toolsRight}px`, '--nav-clip-widget-right': `${clipDockPlacement.widgetRight}px` }"
  >
    <div class="scene-fill">
      <Nav3DViewer
        ref="navViewerRef"
        :connection-requested="connectionEnabled"
        :provider="navRos.provider"
        :url="
          connectionEnabled && rosDataSourceConfigLoaded
            ? navRos.url
            : ''
        "
        :timeout-ms="Number(normalizeRosBridgeTimeoutMs(formValues.timeout_ms))"
        :fixed-frame="workspaceMode === 'mapping' ? mapping.config.frame : formValues.fixed_frame || 'map'"
        :mapping-visual="workspaceMode === 'mapping' ? mapping.visual : null"
        :raster-visual="workspaceMode === 'mapping' ? rasterVisual : null"
        @raster-paint="(x, y) => mappingPanel?.paintRasterCell(x, y)"
        @raster-stroke-end="mappingPanel?.endRasterStroke()"
        :mapping-focus-token="mappingFocusToken"
        :mapping-crop-active="workspaceMode === 'mapping' && mappingCropActive"
        :mapping-crop-point-mode="mappingCropPointMode"
        :mapping-crop-reference-mode="mappingCropReferenceMode"
        :mapping-crop-inside="mappingCropInside"
        :mapping-clip-bounds="workspaceMode === 'mapping' ? mapping.clipBounds : null"
        :mapping-clip-original="workspaceMode === 'mapping' ? mapping.clipOriginal : null"
        :mapping-clip-panel-open="workspaceMode === 'mapping' && mapping.clipPanelOpen && !mapping.running"
        :mapping-repair-editable="workspaceMode === 'mapping' && mapping.offlineReady && !mapping.running && !mapping.busy && !mappingCropActive && !rasterVisual?.editing"
        @mapping-clip-change="mapping.setClipBounds($event)"
        @mapping-repair-vertex-move="(target, region, index, position) => mappingPanel?.moveRepairVertex(target, region, index, position)"
        @mapping-crop="mappingPanel?.acceptCrop($event); mappingCropActive = false"
        @mapping-cloud-polygon="mappingPanel?.acceptCloudSelection($event); mappingCropActive = false"
        @mapping-point-miss="mappingPanel?.reportPointMiss()"
        @mapping-crop-vertices="mappingCropVertices = $event"
        @view-orientation="viewQuaternion = $event"
        @mapping-camera="(position, distance, matrix) => mapping.setCamera(position, distance, matrix)"
        :robot-pose-frame="formValues.robot_tf_frame || 'body'"
        :map-topic="formValues.map_topic || '/debug/loaded_pointcloud_map'"
        :map-topic-type="rosTopicOptions.find(item => item.key === formValues.map_topic)?.type || (formValues.map_topic === '/map' ? 'nav_msgs/msg/OccupancyGrid' : 'sensor_msgs/msg/PointCloud2')"
        :displays="workspaceMode === 'mapping' ? [] : navigationDisplays"
        :navigation-protocol="navigationProtocol"
        :interaction-mode="
          workspaceMode === 'navigation'
            ? taskPicking
              ? 'waypoint'
              : 'none'
            : navInteractionMode
        "
        :task-points="workspaceMode === 'mapping' ? [] : taskPoints"
        :task-editing="workspaceMode === 'navigation'"
        @task-pose-change="taskPanel?.receivePose($event)"
        @task-pose-placed="taskPanel?.placeMapPoint($event)"
        @task-point-select="taskPanel?.editPoint($event)"
        @task-route-insert="taskPanel?.insertRoutePoint($event)"
        :reconnect-token="rosReconnectToken"
        :initial-pose-base-height-offset-m="
          normalizedInitialPoseBaseHeightOffset()
        "
        :initial-pose-ground-normal-radius-m="
          normalizedInitialPoseGroundNormalRadius()
        "
        :initial-pose-ground-max-slope-deg="
          normalizedInitialPoseGroundMaxSlope()
        "
        :offline-clip-panel-open="
          (workspaceMode === 'localization' || workspaceMode === 'navigation') && activeSideTool === 'offlineClip'
        "
        :pct-display-mode="pctDisplayMode"
        @pct-display-mode-change="pctDisplayMode = $event"
        @interaction-complete="handleNavViewerInteraction"
        @tf-frames-change="handleTfFramesChange"
        @ros-log="handleRosRuntimeLog"
      />
    </div>
    <Teleport to="body">
      <Transition name="panel"><div v-if="mapLoadActivity" class="glass map-load-float" :style="{ '--glass-alpha': visual.hudOpacity }" role="region" aria-label="地图加载进度窗口">
        <div class="map-load-float-head"><strong>{{ mapLoadActivity.kind === 'pct' ? '加载 PCT 层析缓存' : '加载离线点云' }}</strong>
          <button type="button" class="secondary-btn small" :disabled="mapLoadActivity.controller.signal.aborted || (mapLoadActivity.percent !== null && mapLoadActivity.percent >= 99)" @click="cancelMapLoad">
            {{ mapLoadActivity.controller.signal.aborted ? '取消中…' : mapLoadActivity.percent !== null && mapLoadActivity.percent >= 99 ? '完成中…' : '取消加载' }}
          </button>
        </div>
        <LogOutput label="地图加载日志" class="progress-log-compact" :text="mapLoadLog" follow />
        <progress :value="mapLoadActivity.percent ?? undefined" max="100" aria-label="地图加载进度"></progress>
        <small v-if="mapLoadActivity.percent !== null">{{ mapLoadActivity.percent }}%</small>
      </div></Transition>
    </Teleport>
    <div class="workspace-mode-switch glass" role="group" aria-label="工作模式">
      <button
        :class="{ active: workspaceMode === 'localization' }"
        :aria-pressed="workspaceMode === 'localization'"
        @click="switchWorkspace('localization')"
      >
        定位
      </button>
      <button
        :class="{ active: workspaceMode === 'navigation' }"
        :aria-pressed="workspaceMode === 'navigation'"
        @click="switchWorkspace('navigation')"
      >
        导航
      </button>
      <button
        :class="{ active: workspaceMode === 'mapping' }"
        :aria-pressed="workspaceMode === 'mapping'"
        @click="switchWorkspace('mapping')"
      >
        建图
      </button>
    </div>
    <NavigationTasks
      ref="taskPanel"
      :planner-right-inset="clipDockPlacement.plannerRightInset"
      :active="workspaceMode === 'navigation'"
      :frame="formValues.fixed_frame || 'map'"
      :viewer="navViewerRef"
      :transport="taskTransport"
      :point-action-executor="pointActionExecutor"
      :command-presets="customCommands.items.value"
      :navigation-status="taskNavigationStatus"
      :protocol="navigationProtocol"
      :pct-height-source="pctHeightSource"
      :pct-map-loaded="!!pctMap"
      @protocol-change="switchNavigationProtocol"
      @picking="taskPicking = $event"
      @points="taskPoints = $event"
    />
    <MappingWorkspace ref="mappingPanel" :active="workspaceMode === 'mapping'" :controller="mapping"
      @raster-change="rasterVisual = $event"
      :crop-active="mappingCropActive" :crop-vertices="mappingCropVertices" :crop-point-mode="mappingCropPointMode" :crop-reference-mode="mappingCropReferenceMode" @focus="mappingFocusToken++"
      @crop="handleMappingCrop" @crop-finish="navViewerRef?.completeMappingCrop()"
      @crop-undo="navViewerRef?.undoMappingCropVertex()" />
    <div class="platform-top-left">
      <PlatformLauncher />
      <div class="glass status-hud">
        <div
          v-for="item in [
            {
              icon: Battery,
              label: '电量',
              value: platformState.demo
                ? Math.round(demoData.battery) + '%'
                : platformState.connected
                  ? batteryText
                  : '—',
            },
            {
              icon: LocateFixed,
              label: '定位',
              value: platformState.demo
                ? '演示'
                : platformState.connected
                  ? '已连接'
                  : '未连接',
            },
            {
              icon: Radar,
              label: 'LiDAR',
              value: platformState.demo
                ? '演示'
                : platformState.lidarActive
                  ? '接收中'
                  : '待话题',
            },
            {
              icon: Gauge,
              label: '速度',
              value: platformState.demo
                ? demoData.speed.toFixed(2) + ' m/s'
                : platformState.connected
                  ? speedText
                  : '—',
            },
          ]"
          :key="item.label"
        >
          <span class="hud-icon"><component :is="item.icon" :size="14" /></span
          ><span
            ><strong
              >{{ item.value }}
              <i
                class="dot"
                :class="{
                  'dot-ok': platformState.demo || platformState.connected,
                }" /></strong
            ><small>{{ item.label }}</small></span
          >
        </div>
      </div>
    </div>
    <button
      class="glass settings-button icon-button"
      aria-label="平台设置"
      @click="activeDrawer = 'settings'"
    >
      <Settings :size="19" />
    </button>
    <Transition name="workspace-fade"
      ><div
        v-show="workspaceMode === 'localization'"
        class="monitor-dock"
        @dragover.prevent
        @drop.prevent="dropTopic"
      >
        <DemoDock v-if="platformState.demo" ref="demoDock" /><NavTopicPanelList
          v-if="!platformState.demo"
          :provider="navRos.provider"
          :url="
            connectionEnabled && rosDataSourceConfigLoaded
              ? navRos.url
              : ''
          "
          :timeout-ms="
            Number(normalizeRosBridgeTimeoutMs(formValues.timeout_ms))
          "
          :panels="navSidePanels"
          :compact="true"
          :reconnect-token="rosReconnectToken"
          @reorder="(from, to) => movePanel(navSidePanels, from, to)"
          @toggle="toggleNavSidePanel"
          @remove="removeNavSidePanel"
          @update-config="updateNavSidePanelConfig"
          @add-topic="dropTopicFromPanel"
          @recording-saved="loadNavRecordingFiles"
          @ros-log="handleRosRuntimeLog"
        /></div
    ></Transition>
    <Transition name="workspace-fade"
      ><div
        v-show="workspaceMode === 'localization' || workspaceMode === 'navigation'"
        class="nav-side-tools glass"
        :class="{ 'navigation-tools': workspaceMode === 'navigation' }"
      >
        <button
          v-for="tool in sideTools"
          :key="tool.id"
          type="button"
          class="nav-side-tool-btn"
          :class="{ active: activeSideTool === tool.id }"
          :disabled="!tool.enabled"
          :title="tool.label"
          :aria-label="tool.label"
          :aria-pressed="activeSideTool === tool.id"
          @click="toggleSideTool(tool.id)"
        >
          <component :is="tool.icon" :size="15" />
        </button></div
    ></Transition>
    <Transition name="popover"
      ><aside
        v-if="workspaceMode === 'localization' && activeSideTool === 'topics'"
        class="glass-panel topics-drawer"
      >
        <header>
          <Radio :size="14" /><strong>ROS 话题<HelpHint label="ROS 话题" text="拖拽话题到左侧监控区。" /></strong
          ><span class="glass-chip">{{ displayedTopics.length }}</span>
        </header>
        <input
          v-model="rosTopicQuery"
          class="text-field topic-search"
          placeholder="搜索话题…"
        />
        <div class="topic-list">
          <article
            v-for="topic in displayedTopics"
            :key="topic.key"
            :class="{ selected: selectedTopic === topic.key }"
            @click="selectedTopic = topic.key"
            @dblclick="addMonitor(topic)"
            draggable="true"
            @dragstart="dragTopic($event, topic.key)"
          >
            <label
              ><input
                v-if="!platformState.demo"
                v-model="selectedNavTopics"
                @click.stop
                type="checkbox"
                :value="topic.key"
              /><strong :title="topic.key">{{ topic.key }}</strong></label
            ><small>{{ topic.type }}</small>
            <div
              class="topic-actions"
              v-if="!platformState.demo && selectedTopic === topic.key"
            >
              <button @click.stop="addMonitor(topic)">+ 监控</button
              ><button
                @click="
                  addTopicAsFullPanel(topic);
                  activeDrawer = 'diagnostics';
                "
              >
                详情</button
              ><button @click="addTopicToMainView(topic)">3D</button
              ><button @click="addTopicToDelayWindow(topic)">延迟</button>
            </div>
          </article>
        </div>
        <footer>
          <button v-if="platformState.demo" @click="addCustom">
            ＋ 添加话题</button
          ><button v-else @click="refreshRosTopics">刷新</button
          ><button
            v-if="!platformState.demo"
            :disabled="!selectedNavTopics.length"
            @click="addSelectedTopicsAsSidePanels"
          >
            批量监控</button
          ><button
            v-if="!platformState.demo"
            :disabled="!selectedNavTopics.length"
            @click="addSelectedTopicsToMainView"
          >
            批量 3D
          </button>
        </footer>
        <small v-if="!platformState.demo" role="status">{{ rosTopicsMessage }}</small>
      </aside>
    </Transition>
    <Transition name="popover">
      <CustomCommandPanel
        v-if="workspaceMode === 'localization' && activeSideTool === 'commands'"
        :items="customCommands.items.value"
        :ready="remoteCommandReady"
        :jobs="customCommands.jobs.value"
        :now="customCommands.now.value"
        :feedback="customCommands.feedback.value"
        @add="openCommandEditor()"
        @edit="openCommandEditor"
        @remove="customCommands.remove"
        @execute="runCustomCommand"
        @settings="openRemoteCommandSettings"
        @stop="customCommands.stop"
        @input="customCommands.sendInput"
        @reorder="customCommands.reorderVisible"
      />
    </Transition>
    <div ref="viewToolbarElement" class="platform-bottom-left" :style="{
      left: `${viewToolbarPlacement.left}px`, top: `${viewToolbarPlacement.top}px`,
      right: 'auto', bottom: 'auto',
      flexDirection: viewToolbarPlacement.layout === 'row' ? 'row' : 'column-reverse',
      alignItems: viewToolbarPlacement.layout === 'row' ? 'center' : 'flex-end',
      gap: viewToolbarPlacement.layout === 'row' ? '12px' : '6px',
    }">
      <button class="glass pill-button" aria-label="重置视角" @click="platformState.cameraReset++">
        <RotateCcw :size="13" />重置视角</button
      ><ViewAxis v-show="viewToolbarPlacement.axisVisible" :quaternion="viewQuaternion" @snap="snapAxisView" @rotate="rotateAxisView" />
    </div>
    <Transition name="workspace-fade"
      ><div
        v-show="workspaceMode === 'localization'"
        class="platform-toolbelt glass"
      >
        <button title="定位控制" @click="toggleDrawer('control')">
          <Navigation :size="16" />定位控制</button
        ><button title="主视图显示项" @click="toggleDrawer('displays')">
          <SlidersHorizontal :size="16" />显示项</button
        ><button title="诊断与录制" @click="toggleDrawer('diagnostics')">
          <Activity :size="16" />诊断
        </button>
      </div></Transition
    >
    <Transition name="panel"><div v-show="workspaceMode !== 'mapping'" class="glass pose-widget">
      <header>
        <strong>机器人位置信息</strong
        ><span class="glass-chip">{{ formValues.fixed_frame || "map" }}</span
        ><small>pose</small>
      </header>
      <div v-if="platformState.demo" class="pose-values">
        <span v-for="axis in ['x', 'y', 'z', 'yaw'] as const" :key="axis"
          ><small>{{ axis }}</small
          ><b
            >{{ demoData.pose[axis].toFixed(3) }}
            {{ axis === "yaw" ? "rad" : "m" }}</b
          ></span
        >
      </div>
      <pre v-else>{{ platformState.pose }}</pre>
    </div></Transition>
    <GlassDrawer
      :open="!!activeDrawer"
      :title="drawerTitles[activeDrawer] || ''"
      :wide="activeDrawer === 'diagnostics'"
      :persistent="activeDrawer === 'control'"
      @close="activeDrawer = ''"
    >
      <template v-if="activeDrawer === 'custom'"
        ><form @submit.prevent="confirmCustom">
          <label class="field"
            >话题名称<input
              v-model="customName"
              class="text-field"
              placeholder="/my_topic"
              required /></label
          ><label class="field"
            >消息类型<input
              v-model="customType"
              class="text-field"
              placeholder="std_msgs/msg/Float64"
              required
          /></label>
          <p class="feedback" role="alert">{{ customError }}</p>
          <button class="primary-btn" type="submit">添加到监控</button>
        </form></template
      ><template v-if="activeDrawer === 'customCommand'">
        <form class="custom-command-form" @submit.prevent="saveCommandDraft">
          <label class="field">按钮名称<input v-model="commandDraft.name" class="text-field" maxlength="60" placeholder="例如：关闭雷达" required /></label>
          <label class="field">说明<input v-model="commandDraft.description" class="text-field" maxlength="160" placeholder="简要说明执行效果" /></label>
          <div class="field"><span><label for="custom-command-body">完整命令</label><HelpHint label="完整命令" text="输入在目标机执行的完整命令。每次点击启动独立会话；持续命令在列表内显示输出与中断按钮。" /></span>
            <textarea id="custom-command-body" v-model="commandDraft.command" class="text-field custom-command-payload" rows="7" spellcheck="false" maxlength="8192" placeholder="ros2 topic pub -1 /utlidar/switch std_msgs/msg/String &quot;{data: 'OFF'}&quot;" required></textarea>
          </div>
          <p v-if="commandError" class="feedback" role="alert">{{ commandError }}</p>
          <div class="custom-command-form-actions"><button type="button" @click="activeDrawer = ''">取消</button><button type="submit" class="primary-btn">保存按钮</button></div>
        </form>
      </template
      ><template v-if="activeDrawer === 'settings'"
        ><div class="button-row platform-settings-save"><button type="button" class="primary-btn" @click="savePlatformSettings">保存当前页面配置</button><small>{{ settingsSaveMessage }}</small></div>
        <section class="layout-preference">
          <div class="field">
            <span><label for="platform-layout">分辨率 / 布局预设</label><HelpHint label="布局预设" :text="`当前可用区域 ${interaction.width} × ${interaction.height}，像素比 ${interaction.pixelRatio.toFixed(2)}。预设会自动保存到本机。`" /></span>
            <select id="platform-layout"
              class="text-field"
              aria-label="分辨率 / 布局预设"
              :value="interaction.preset"
              @change="
                setLayoutPreset(($event.target as HTMLSelectElement).value)
              "
            >
              <option value="auto">自动适配</option>
              <option value="wide-3200">3200 × 1440 横屏</option>
              <option value="phone">常规手机</option>
              <option value="desktop">桌面布局</option>
            </select>
          </div>
          <p v-if="interaction.preferenceError" class="feedback" role="alert">
            {{ interaction.preferenceError }}
          </p>
        </section>
        <div class="settings-shared-host">
          <div class="field"><span><label for="settings-device-host">设备地址 / 主机名</label><HelpHint label="设备地址" text="ROS Gateway、rosbridge 与 SSH 共用此地址，分别设置端口。" /></span><input id="settings-device-host" v-model.trim="deviceEndpoints.host" class="text-field" placeholder="10.10.15.2" spellcheck="false" /></div>
        </div>
        <details
          :open="isDetailsOpen('settings-ros', true)"
          @toggle="onDetailsToggle('settings-ros', $event)"
        >
          <summary>ROS 接入</summary>
          <label class="field">定位与导航数据源
            <PlatformSelect
              :model-value="navRos.provider"
              label="定位与导航数据源"
              :options="[{ value: 'rosbridge', label: 'rosbridge' }, { value: 'gateway', label: 'ROS Gateway' }, { value: 'mock', label: '模拟数据' }]"
              @update:model-value="formValues.ros_provider = String($event)"
            />
          </label>
          <template v-if="navRos.provider === 'gateway'">
            <div class="connection-field-pair">
              <label class="field">Gateway 管理端口<input v-model.number="deviceEndpoints.gateway.port" class="text-field" type="number" min="1" max="65535" /></label>
              <label class="field">Gateway 管理协议<PlatformSelect :model-value="deviceEndpoints.gateway.secure" label="Gateway 管理协议" :options="[{ value: false, label: 'HTTP' }, { value: true, label: 'HTTPS' }]" @update:model-value="deviceEndpoints.gateway.secure = $event === true" /></label>
            </div>
            <p class="feedback">Gateway 管理地址 {{ navRos.url || '请填写设备地址和有效端口' }}</p>
            <label class="field">Gateway 访问令牌<input v-model="gatewayTokenInput" class="text-field" type="password" autocomplete="off" /></label>
            <label class="field"><span><input type="checkbox" :checked="rememberGatewayToken" @change="updateGatewayTokenPreference(($event.target as HTMLInputElement).checked)" /> 记住令牌（仅此浏览器）</span></label>
            <p v-if="gatewaySettingsError" class="feedback" role="alert">{{ gatewaySettingsError }}</p>
          </template>
          <div class="connection-field-pair">
            <label class="field">rosbridge 端口<input v-model.number="deviceEndpoints.bridge.port" class="text-field" type="number" min="1" max="65535" /></label>
            <label class="field">rosbridge 协议<PlatformSelect :model-value="deviceEndpoints.bridge.secure" label="rosbridge 协议" :options="[{ value: false, label: 'ws' }, { value: true, label: 'wss' }]" @update:model-value="deviceEndpoints.bridge.secure = $event === true" /></label>
          </div>
          <label class="field"
            >机器人 TF 坐标系<input
              v-model="formValues.robot_tf_frame"
              class="text-field"
              placeholder="body"
          /></label>
          <div class="button-row">
            <button class="primary-btn" @click="connect">
              {{ platformState.connected ? "重新连接" : "连接 ROS" }}</button
            ><button @click="inspectNavigationSource">检测接入</button
            ><button @click="returnDemo">返回演示</button>
          </div>
          <p class="feedback">{{ rosSharedSessionStats.message }}</p>
          <label
            v-for="field in tool.fields.filter(
              (f) =>
                !f.key.startsWith('offline_map') &&
                f.key !== 'ros_bridge_url' &&
                f.key !== 'ros_provider' &&
                (f.key !== 'ros_api_service' || navRos.provider !== 'gateway') &&
                f.key !== 'robot_tf_frame',
            )"
            :key="field.key"
            class="field"
            ><span>{{ field.label }}</span
            ><input v-model="formValues[field.key]" class="text-field"
          /></label>
        </details>
        <details
          :open="remoteCommandSettingsOpen || isDetailsOpen('settings-remote-command', false)"
          @toggle="onRemoteCommandSettingsToggle"
        >
          <summary>远程命令连接<HelpHint label="远程命令连接" text="每个持续命令使用独立终端，断链时中断。请通过系统 SSH 确认主机指纹。点击设置顶部保存后，SSH 密码和访问令牌会加密保存于当前浏览器；同源页面脚本仍可能读取，请仅在可信设备使用。局域网访问须使用 HTTPS/WSS。" /></summary>
          <p class="feedback">SSH 目标：{{ remoteCommandHost || '请先填写设备地址' }}</p>
          <div class="connection-field-pair">
            <label class="field">SSH 端口<input v-model.number="customCommands.settings.value.port" class="text-field" type="number" min="1" max="65535" /></label>
            <label class="field">SSH 用户名<input v-model="customCommands.settings.value.username" class="text-field" spellcheck="false" autocomplete="username" /></label>
          </div>
          <label class="field">SSH 密码<input v-model="customCommands.settings.value.password" class="text-field" type="password" autocomplete="off" /></label>
          <label class="field">执行前加载环境（每行一条命令）<textarea v-model="customCommands.settings.value.initCommand" class="text-field custom-command-payload" rows="5" maxlength="2048" spellcheck="false" placeholder="source /opt/ros/humble/setup.bash&#10;source ~/robot_ws/install/setup.bash"></textarea></label>
          <label v-if="!remoteCommandLocalPage" class="field">局域网远程命令访问令牌<input v-model="customCommands.settings.value.accessToken" class="text-field" type="password" autocomplete="off" /></label>
        </details>
        <details
          :open="isDetailsOpen('settings-offline-map', false)"
          @toggle="onDetailsToggle('settings-offline-map', $event)"
        >
          <summary>离线地图</summary>
          <div class="nav-control-card nav-offline-map-card">
            <div class="nav-control-card-head">
              <div class="result-title">PCT 层析缓存<HelpHint label="PCT 层析缓存" text="仅加载可信来源的 .pickle；后端保留全量格，主视图按预算抽样显示。" /></div>
            </div>
            <label class="nav-display-config-item"><span class="kv-key">后端本机 .pickle 路径</span>
              <div class="field-row"><input v-model="formValues.pct_map_path" class="field-input" placeholder="复制到平台后端电脑后的路径" />
                <button class="field-browse-btn" type="button" @click="browseField('pct_map_path', 'PCT 层析缓存')">选择</button></div>
            </label>
            <div class="offline-map-param-grid">
              <label class="nav-display-config-item"><span class="kv-key">缓存层（索引）</span>
                <PlatformSelect :model-value="pctMapLayer" label="PCT 缓存层" :options="[{value:'all',label:'全部层'}, ...Array.from({length: pctMap?.shape[0] || 0}, (_, index) => ({value:String(index),label:`第 ${index} 层`}))]" @update:model-value="pctMapLayer = String($event)" />
              </label>
              <span class="nav-display-config-item"><span class="kv-key">机高来源<HelpHint label="机高来源" text="未读取 PCT 参数时预览使用 0.5 m，导航目标 Z 不自动修改。" /></span><small>{{ pctHeightSource || '预览默认 0.5 m' }}</small></span>
            </div>
            <div class="offline-map-group-label"><span class="kv-key">预览采样与占据参数<HelpHint label="预览采样与占据参数" text="每类最大点数分别用于地表、可通行机体和顶面；全部层时在各层间均分。上限 100 万是浏览器预览保护，并非 pickle 读取上限；高预算可能占用数百 MiB 内存。voxel 预算仅影响占据网格和渲染；参数修改后需重新加载。" /></span></div>
            <div class="offline-map-param-grid">
              <label class="nav-display-config-item"><span class="kv-key">每类最大点数</span>
                <input v-model.number="pctPreviewBudget.maxPoints" class="field-input" type="number" min="1000" max="1000000" step="1000" />
              </label>
              <label class="nav-display-config-item"><span class="kv-key">最大 voxel</span>
                <input v-model.number="pctPreviewBudget.maxVoxels" class="field-input" type="number" min="1000" max="200000" step="1000" />
              </label>
            </div>
            <div class="button-row"><button type="button" class="primary-btn" :disabled="!!mapLoadActivity" @click="loadPctMap">{{ pctMapLoading ? '加载中…' : '加载层析缓存' }}</button>
              <button type="button" :disabled="!pctMap" @click="clearPctMap">清除</button></div>
            <div class="segmented-control offline-map-display-mode" role="group" aria-label="PCT 层析显示模式">
              <button v-for="option in [{value:'voxel',label:'占据网格'}, {value:'pointcloud',label:'点云'}, {value:'render',label:'渲染'}]" :key="option.value" type="button"
                :class="{ active: pctDisplayMode === option.value }" :disabled="!pctMap"
                @click="pctDisplayMode = option.value as typeof pctDisplayMode">{{ option.label }}</button>
            </div>
            <div class="button-row pct-map-layers"><label><input v-model="pctMapVisible.ground" type="checkbox" @change="updatePctMapLayers" />普通地表</label>
              <label><input v-model="pctMapVisible.blocked" type="checkbox" @change="updatePctMapLayers" />高代价区</label>
              <label><input v-model="pctMapVisible.traversable" type="checkbox" @change="updatePctMapLayers" />可通行位置</label>
              <label><input v-model="pctMapVisible.ceiling" type="checkbox" @change="updatePctMapLayers" />顶面</label></div>
            <details class="pct-visual-settings">
              <summary>预览点云外观<HelpHint label="预览点云外观" text="默认灰色为地表、红色为高代价或净空不足、绿色为可通行机体位置、蓝色为顶面。颜色调整也会同步到抽样占据网格；点大小只影响点云模式，不修改 pickle 或导航判定。" /></summary>
              <div class="offline-map-param-grid">
                <label class="nav-display-config-item"><span class="kv-key">点大小 m</span>
                  <input v-model.number="pctVisualSettings.pointSize" class="field-input" type="number" min="0.005" max="1" step="0.005" />
                </label>
                <label class="nav-display-config-item"><span class="kv-key">普通地表</span>
                  <input v-model="pctVisualSettings.groundColor" class="field-input color-input" type="color" />
                </label>
                <label class="nav-display-config-item"><span class="kv-key">高代价／净空不足</span>
                  <input v-model="pctVisualSettings.blockedColor" class="field-input color-input" type="color" />
                </label>
                <label class="nav-display-config-item"><span class="kv-key">可通行机体位置</span>
                  <input v-model="pctVisualSettings.traversableColor" class="field-input color-input" type="color" />
                </label>
                <label class="nav-display-config-item"><span class="kv-key">顶面</span>
                  <input v-model="pctVisualSettings.ceilingColor" class="field-input color-input" type="color" />
                </label>
              </div>
            </details>
            <LogOutput v-if="!mapLoadActivity && lastMapLoad?.kind === 'pct' && lastMapLoad.result === pctMapMessage" label="上次 PCT 加载日志" :text="lastMapLoad.log" follow />
            <p v-else-if="pctMapMessage && !pctMapLoading" class="feedback">{{ pctMapMessage }}</p>
          </div>
          <div class="nav-control-card nav-offline-map-card">
            <div class="nav-control-card-head">
              <div class="result-title">离线地图点云<HelpHint label="离线地图点云" text="PCD 会按体素强度下采样后加载，map.yaml/PGM 用于显示地图坐标范围。" /></div>
            </div>
            <div class="offline-map-group-label">
              <span class="kv-key">文件来源</span>
            </div>
            <div class="offline-map-file-grid">
              <label class="nav-display-config-item">
                <span class="kv-key">离线地图 PCD</span>
                <div class="field-row">
                  <input
                    v-model="formValues.offline_map_pcd"
                    class="field-input"
                    placeholder="G:/path/map.pcd"
                  />
                  <button
                    class="field-browse-btn"
                    type="button"
                    title="选择 PCD 文件"
                    @click="browseField('offline_map_pcd', '离线地图 PCD')"
                  >
                    选择
                  </button>
                </div>
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">map.yaml</span>
                <div class="field-row">
                  <input
                    v-model="formValues.offline_map_yaml"
                    class="field-input"
                    placeholder="G:/path/map.yaml"
                  />
                  <button
                    class="field-browse-btn"
                    type="button"
                    title="选择 map.yaml 文件"
                    @click="browseField('offline_map_yaml', 'map.yaml')"
                  >
                    选择
                  </button>
                </div>
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">map.pgm</span>
                <div class="field-row">
                  <input
                    v-model="formValues.offline_map_pgm"
                    class="field-input"
                    placeholder="不填则使用 map.yaml 的 image"
                  />
                  <button
                    class="field-browse-btn"
                    type="button"
                    title="选择 map.pgm 文件"
                    @click="browseField('offline_map_pgm', 'map.pgm')"
                  >
                    选择
                  </button>
                </div>
              </label>
            </div>
            <div class="offline-map-group-label">
              <span class="kv-key">采样与占据参数</span>
            </div>
            <div class="offline-map-param-grid">
              <label class="nav-display-config-item">
                <span class="kv-key">下采样 m</span>
                <input
                  v-model="formValues.offline_map_voxel_leaf_m"
                  class="field-input"
                  type="number"
                  min="0.01"
                  max="5"
                  step="0.01"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">占据 voxel m</span>
                <input
                  v-model="formValues.offline_map_occupancy_voxel_m"
                  class="field-input"
                  type="number"
                  min="0.05"
                  max="2"
                  step="0.01"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">最大点数</span>
                <input
                  v-model="formValues.offline_map_max_points"
                  class="field-input"
                  type="number"
                  min="1000"
                  max="300000"
                  step="1000"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">最大 voxel</span>
                <input
                  v-model="formValues.offline_map_max_voxels"
                  class="field-input"
                  type="number"
                  min="1000"
                  max="200000"
                  step="1000"
                />
              </label>
            </div>
            <div class="offline-map-group-label">
              <span class="kv-key">显示外观（加载后可即时调整）</span>
            </div>
            <div class="offline-map-param-grid">
              <label class="nav-display-config-item">
                <span class="kv-key">显示方式</span>
                <select
                  v-model="formValues.offline_map_display_mode"
                  class="field-input"
                  :disabled="offlineMapLoading"
                  @change="
                    setOfflineMapDisplayMode(
                      formValues.offline_map_display_mode === 'pointcloud' ||
                        formValues.offline_map_display_mode === 'render'
                        ? formValues.offline_map_display_mode
                        : 'voxel',
                    )
                  "
                >
                  <option value="voxel">占据网格</option>
                  <option value="pointcloud">点云</option>
                  <option value="render">占据网格渲染</option>
                </select>
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">点云大小 m</span>
                <input
                  v-model="formValues.offline_map_point_size"
                  class="field-input"
                  type="number"
                  min="0.005"
                  max="1"
                  step="0.005"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">点云颜色</span>
                <input
                  v-model="formValues.offline_map_point_color"
                  class="field-input color-input"
                  type="color"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">高度分层对比度（0～1.5）</span>
                <input v-model="formValues.offline_map_layer_contrast" class="field-input"
                  type="number" min="0" max="1.5" step="0.05" />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">占据网格颜色</span>
                <input
                  v-model="formValues.offline_map_voxel_color"
                  class="field-input color-input"
                  type="color"
                />
              </label>
            </div>
            <div class="offline-map-param-grid">
              <label class="nav-display-config-item">
                <span class="kv-key">base 高度偏移 m</span>
                <input
                  v-model="formValues.initial_pose_base_height_offset_m"
                  class="field-input"
                  type="number"
                  min="-1"
                  max="3"
                  step="0.01"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">法线半径 m</span>
                <input
                  v-model="formValues.initial_pose_ground_normal_radius_m"
                  class="field-input"
                  type="number"
                  min="0.15"
                  max="3"
                  step="0.05"
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">最大坡度 °</span>
                <input
                  v-model="formValues.initial_pose_ground_max_slope_deg"
                  class="field-input"
                  type="number"
                  min="1"
                  max="75"
                  step="1"
                />
              </label>
            </div>
            <div class="offline-map-actions">
              <div class="offline-map-action-buttons">
                <button
                  class="primary-btn"
                  type="button"
                  :disabled="!!mapLoadActivity"
                  @click="startOfflineMapLoad"
                >
                  {{ offlineMapLoading ? "加载中..." : "加载离线点云" }}
                </button>
                <button
                  class="secondary-btn"
                  type="button"
                  :disabled="offlineMapLoading || !offlineMapPreview"
                  @click="clearOfflineMapPointCloud"
                >
                  清除离线点云
                </button>
              </div>
              <div
                class="segmented-control offline-map-display-mode"
                role="group"
                aria-label="离线地图显示模式"
              >
                <button
                  type="button"
                  :class="{ active: offlineMapDisplayMode === 'voxel' }"
                  :disabled="offlineMapLoading || !offlineMapPreview"
                  title="显示占据 voxel 方块"
                  @click="setOfflineMapDisplayMode('voxel')"
                >
                  占据网格
                </button>
                <button
                  type="button"
                  :class="{ active: offlineMapDisplayMode === 'pointcloud' }"
                  :disabled="offlineMapLoading || !offlineMapPreview"
                  title="显示下采样点云"
                  @click="setOfflineMapDisplayMode('pointcloud')"
                >
                  点云
                </button>
                <button
                  type="button"
                  :class="{ active: offlineMapDisplayMode === 'render' }"
                  :disabled="offlineMapLoading || !offlineMapPreview"
                  title="使用暮光材质和阴影渲染占据 voxel"
                  @click="setOfflineMapDisplayMode('render')"
                >
                  渲染
                </button>
              </div>
              <LogOutput v-if="!mapLoadActivity && lastMapLoad?.kind === 'pcd' && lastMapLoad.result === offlineMapMessage" label="上次点云加载日志" :text="lastMapLoad.log" follow />
              <span v-else-if="!offlineMapLoading" class="nav-viewer-status offline-map-status">
                {{ offlineMapMessage || "未加载离线地图点云" }}
              </span>
            </div>
            <div v-if="offlineMapPreview" class="stat-strip offline-map-stats">
              <div>
                <span>输入点数</span>
                <strong>{{ offlineMapPreview.pcd.input_points }}</strong>
              </div>
              <div>
                <span>显示点数</span>
                <strong>{{ offlineMapPreview.pcd.sampled_count }}</strong>
              </div>
              <div>
                <span>占据 voxel</span>
                <strong
                  >{{ offlineMapDisplayedVoxelCount() }} /
                  {{ offlineMapTotalVoxelCount() }}</strong
                >
              </div>
              <div>
                <span>体素强度</span>
                <strong
                  >{{
                    (
                      offlineMapPreview.occupancy?.voxel_m ||
                      offlineMapPreview.pcd.voxel_leaf_m
                    ).toFixed(2)
                  }}m</strong
                >
              </div>
              <div>
                <span>PGM 地图</span>
                <strong>{{
                  offlineMapPreview.map
                    ? `${offlineMapPreview.map.width}x${offlineMapPreview.map.height}`
                    : "未绑定"
                }}</strong>
              </div>
            </div>
          </div>
        </details>
        <details
          :open="isDetailsOpen('settings-appearance', true)"
          @toggle="onDetailsToggle('settings-appearance', $event)"
        >
          <summary>外观与场景</summary>
          <label class="field"
            >HUD 透明度<input
              v-model.number="visual.hudOpacity"
              type="range"
              min="0.12"
              max="0.65"
              step="0.01" /></label
          ><label
            v-for="option in [
              { key: 'showGrid', label: '地面网格' },
              { key: 'showTrail', label: '运动轨迹' },
              { key: 'showCone', label: '传感器视野' },
              { key: 'showShadows', label: '柔和阴影' },
            ]"
            :key="option.key"
            class="toggle-row"
            >{{ option.label
            }}<input
              v-model="visual[option.key as keyof typeof visual]"
              type="checkbox"
          /></label>
          <div class="segmented">
            <button
              v-for="mode in ['idle', 'walk', 'run'] as const"
              :key="mode"
              :class="{ active: visual.robotAnim === mode }"
              @click="visual.robotAnim = mode"
            >
              {{ { idle: "待机", walk: "行走", run: "奔跑" }[mode] }}
            </button>
          </div>
        </details></template
      >
      <template v-if="activeDrawer === 'control'"
        ><div class="nav-control-card">
          <div class="nav-control-card-head">
            <div class="result-title">定位控制<HelpHint label="定位控制" text="初始化定位会先生成三维候选位姿，可绑定一帧点云微调后再确认下发。" /></div>
          </div>

          <div class="nav-tool-group">
            <div class="nav-tool-group-title">任务控制</div>
            <div class="nav-control-grid">
              <button
                class="primary-btn"
                type="button"
                :disabled="navControlLoading"
                @click="enterInitialPoseMode"
              >
                {{ initialPoseModeButtonLabel }}
              </button>
              <button
                class="primary-btn"
                type="button"
                :disabled="navControlLoading"
                @click="triggerAutoLocalization"
              >
                自动定位
              </button>
            </div>
          </div>
          <div class="nav-tool-group">
            <div class="nav-tool-group-title">初始位姿候选<HelpHint label="初始位姿候选" :text="poseHelperHint" /></div>
            <div class="initial-pose-3d-row">
              <label class="nav-display-config-item initial-pose-topic-field">
                <span class="kv-key">点云 Topic</span>
                <div class="initial-pose-topic-combobox">
                  <input
                    v-model="initialPosePointCloudTopic"
                    class="field-input"
                    placeholder="/cloud_registered_bl"
                    autocomplete="off"
                    @focus="openInitialPoseTopicDropdown"
                    @input="openInitialPoseTopicDropdown"
                    @keydown="handleInitialPoseTopicInputKeydown"
                  />
                  <button
                    class="initial-pose-topic-toggle"
                    type="button"
                    aria-label="展开点云 Topic"
                    @mousedown.prevent
                    @click="
                      initialPoseTopicDropdownOpen =
                        !initialPoseTopicDropdownOpen
                    "
                  ></button>
                  <Transition name="panel"><div
                    v-if="initialPoseTopicDropdownOpen"
                    class="initial-pose-topic-menu"
                  >
                    <button
                      v-for="topic in filteredInitialPosePointCloudTopicOptions"
                      :key="topic.key"
                      class="initial-pose-topic-option"
                      type="button"
                      @mousedown.prevent="
                        selectInitialPosePointCloudTopic(topic)
                      "
                    >
                      <strong>{{ topic.key }}</strong>
                      <span>{{ topic.label }}</span>
                    </button>
                    <div
                      v-if="
                        filteredInitialPosePointCloudTopicOptions.length === 0
                      "
                      class="initial-pose-topic-empty"
                    >
                      没有匹配的点云 topic
                    </div>
                  </div></Transition>
                </div>
              </label>
              <label class="nav-display-config-item initial-pose-size-field">
                <span class="kv-key">点大小</span>
                <input
                  v-model="initialPosePointCloudSize"
                  class="field-input"
                  type="number"
                  min="0.005"
                  max="0.8"
                  step="0.005"
                />
              </label>
              <button
                class="secondary-btn"
                type="button"
                :disabled="navControlLoading || initialPosePointCloudLoading"
                @click="captureInitialPosePointCloudFrame"
              >
                {{ initialPosePointCloudLoading ? "抓取中..." : "刷新点云帧" }}
              </button>
              <button
                class="primary-btn"
                type="button"
                :disabled="navControlLoading"
                @click="confirmInitialPoseCandidate"
              >
                确定初始化位姿
              </button>
              <button
                class="secondary-btn"
                type="button"
                :disabled="navControlLoading"
                @click="cancelInitialPoseCandidate"
              >
                取消预览
              </button>
            </div>
          </div>
          <div class="nav-tool-group">
            <div class="nav-tool-group-title">手动输入位姿</div>
            <div class="manual-initial-pose-row">
              <input
                v-model="manualInitialPoseX"
                class="field-input compact-input"
                type="number"
                step="0.001"
                placeholder="x"
              />
              <input
                v-model="manualInitialPoseY"
                class="field-input compact-input"
                type="number"
                step="0.001"
                placeholder="y"
              />
              <input
                v-model="manualInitialPoseZ"
                class="field-input compact-input"
                type="number"
                step="0.001"
                placeholder="z"
              />
              <input
                v-model="manualInitialPoseYaw"
                class="field-input compact-input"
                type="number"
                step="0.01"
                placeholder="yaw(rad)"
              />
              <button
                class="primary-btn"
                type="button"
                :disabled="navControlLoading"
                @click="submitManualInitialPose"
              >
                确认初始化
              </button>
            </div>
          </div>
        </div>
        <LogOutput v-if="controlLog" label="定位控制日志" :text="controlLog" follow /></template
      >
      <template v-if="activeDrawer === 'displays'"
        ><div class="section-head nav-display-section-head">
          <div>
            <div class="result-title">三维主视图<HelpHint label="三维主视图" text="从右侧话题列表添加主视图显示项。当前支持 Map / TF / Path / Pose / ObstacleZone 等常用显示项，交互方式按 RViz 的“添加显示项”思路组织。" /></div>
          </div>
          <button
            class="secondary-btn nav-display-manage-btn"
            type="button"
            @click="toggleNavDisplayManager"
          >
            {{ navDisplayManagerLabel }}
          </button>
        </div>
        <div class="nav-view-tags-row">
          <div class="nav-view-tags" aria-label="支持的显示项类型">
            <span class="nav-view-tag">地图</span>
            <span class="nav-view-tag">定位</span>
            <span class="nav-view-tag">路径</span>
            <span class="nav-view-tag">TF</span>
            <span class="nav-view-tag">风险区</span>
          </div>
          <div class="nav-display-count">
            当前显示
            <span class="glass-chip nav-display-count-chip">{{
              navMainDisplays.length
            }}</span>
            项
          </div>
        </div>
        <div v-if="!navDisplayManagerCollapsed" class="nav-display-strip">
          <div
            v-for="display in navMainDisplays"
            :key="display.topic"
            class="nav-display-chip"
          >
            <div class="nav-display-chip-head">
              <span class="nav-display-kind">{{
                mainDisplayKindLabel(display.kind)
              }}</span>
              <div class="nav-display-chip-main">
                <strong :title="display.topic">{{ display.label }}<HelpHint v-if="display.kind === 'obstacle_zone'" :label="display.label" :text="`绑定当前主位姿话题绘制检测圈、冷静区、危险区与忽略区，状态来自 ${display.topic}。`" /></strong>
                <span :title="display.messageType">{{
                  compactMessageType(display.messageType)
                }}</span>
              </div>
              <button
                class="nav-display-remove"
                type="button"
                title="移除显示项"
                @click="removeMainDisplay(display.topic)"
              >
                <X :size="13" />
              </button>
            </div>
            <div class="nav-display-detail">
              <span class="kv-key">话题</span>
              <span class="kv-value">{{ display.topic }}</span>
            </div>
            <div
              v-if="display.kind === 'pointcloud'"
              class="nav-display-config-row"
            >
              <label class="nav-display-config-item">
                <span class="kv-key">颜色</span>
                <input
                  class="nav-display-color-input"
                  type="color"
                  :value="display.color ?? '#ffffff'"
                  @input="
                    updateMainDisplayColor(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">点大小</span>
                <input
                  class="field-input nav-display-config-input"
                  type="number"
                  min="0.01"
                  max="0.6"
                  step="0.01"
                  :value="display.pointSize ?? 0.08"
                  @input="
                    updateMainDisplayPointSize(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">发光</span>
                <input
                  class="field-input nav-display-config-input"
                  type="number"
                  min="0"
                  max="3"
                  step="0.1"
                  :value="display.pointEmissiveIntensity ?? 0"
                  @input="
                    updateMainDisplayPointEmissiveIntensity(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">Hz 限制</span>
                <input
                  class="field-input nav-display-config-input"
                  type="number"
                  min="0"
                  max="60"
                  step="1"
                  :value="display.hzLimit ?? 5"
                  @input="
                    updateMainDisplayHzLimit(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
              <label class="nav-display-config-item">
                <span class="kv-key">配色</span>
                <select
                  class="field-input nav-display-config-input"
                  :value="display.pointColorMode ?? 'solid'"
                  @change="
                    updateMainDisplayPointColorMode(
                      display.topic,
                      ($event.target as HTMLSelectElement).value,
                    )
                  "
                >
                  <option value="solid">纯色</option>
                  <option value="layered">分层增强</option>
                </select>
              </label>
            </div>
            <div
              v-else-if="
                display.kind === 'path' ||
                display.kind === 'pose' ||
                display.kind === 'marker' ||
                display.kind === 'bspline' ||
                display.kind === 'twist'
              "
              class="nav-display-config-row"
            >
              <label class="nav-display-config-item">
                <span class="kv-key">颜色</span>
                <input
                  class="nav-display-color-input"
                  type="color"
                  :value="
                    display.color ??
                    defaultMainDisplayColor(display.topic, display.kind)
                  "
                  @input="
                    updateMainDisplayColor(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
            </div>
            <div
              v-else-if="display.kind === 'map'"
              class="nav-display-config-row"
            >
              <label class="nav-display-config-item">
                <span class="kv-key">透明度</span>
                <input
                  class="field-input nav-display-config-input"
                  type="number"
                  min="0.05"
                  max="1"
                  step="0.05"
                  :value="display.mapOpacity ?? 0.94"
                  @input="
                    updateMainDisplayMapOpacity(
                      display.topic,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </label>
            </div>
            <div
              v-else-if="display.kind === 'tf'"
              class="nav-display-tf-config"
            >
              <div class="nav-display-config-row tf">
                <label class="nav-display-config-item nav-display-check-item">
                  <span class="kv-key">显示名字</span>
                  <input
                    type="checkbox"
                    :checked="display.tfShowNames !== false"
                    @change="
                      updateMainDisplayTfShowNames(
                        display.topic,
                        ($event.target as HTMLInputElement).checked,
                      )
                    "
                  />
                </label>
                <label class="nav-display-config-item">
                  <span class="kv-key">名字大小</span>
                  <input
                    class="field-input nav-display-config-input"
                    type="number"
                    min="0.2"
                    max="2"
                    step="0.1"
                    :value="display.tfLabelSize ?? 0.5"
                    @input="
                      updateMainDisplayTfLabelSize(
                        display.topic,
                        ($event.target as HTMLInputElement).value,
                      )
                    "
                  />
                </label>
              </div>
              <div class="nav-tf-frame-filter">
                <div class="nav-tf-frame-filter-head">
                  <span class="kv-key">TF 节点筛选<HelpHint label="TF 节点筛选" text="连接后读取 TF 节点列表。" /></span>
                  <button
                    class="secondary-btn small"
                    type="button"
                    @click="showAllMainDisplayTfFrames(display.topic)"
                  >
                    显示全部
                  </button>
                </div>
                <div
                  v-if="tfFramesForDisplay(display.topic).length > 0"
                  class="nav-tf-frame-chip-list"
                >
                  <button
                    v-for="frameName in tfFramesForDisplay(display.topic)"
                    :key="frameName"
                    class="nav-tf-frame-chip"
                    :class="{ active: isTfFrameSelected(display, frameName) }"
                    type="button"
                    @click="toggleMainDisplayTfFrame(display.topic, frameName)"
                  >
                    {{ frameName }}
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div v-if="navMainDisplays.length === 0" class="section-empty">
            暂无主视图显示项
          </div>
        </div></template
      >
      <template v-if="activeDrawer === 'diagnostics'"
        ><details
          :open="isDetailsOpen('diagnostics-topic-panels', true)"
          @toggle="onDetailsToggle('diagnostics-topic-panels', $event)"
        >
          <summary>话题详情</summary>
          <section class="panel nav-panel-list-panel">
            <div class="section-head">
              <div>
                <div class="result-title">完整小窗列表<HelpHint label="完整小窗列表" text="这里保留更大的卡片视图，方便完整查看折线和消息内容。" /></div>
              </div>
            </div>

            <NavTopicPanelList
              v-if="!platformState.demo"
              :provider="navRos.provider"
              :url="
                connectionEnabled && rosDataSourceConfigLoaded
                  ? navRos.url
                  : ''
              "
              :timeout-ms="
                Number(normalizeRosBridgeTimeoutMs(formValues.timeout_ms))
              "
              :panels="navFullPanels"
              :reconnect-token="rosReconnectToken"
              @reorder="(from, to) => movePanel(navFullPanels, from, to)"
              @toggle="toggleNavFullPanel"
              @remove="removeNavFullPanel"
              @update-config="updateNavFullPanelConfig"
              @recording-saved="loadNavRecordingFiles"
              @ros-log="handleRosRuntimeLog"
            />
          </section>
        </details>
        <details
          :open="isDetailsOpen('diagnostics-latency', false)"
          @toggle="onDetailsToggle('diagnostics-latency', $event)"
        >
          <summary>链路延迟与时间戳<HelpHint label="链路延迟与时间戳" text="按主链路显示各话题的时间戳与年龄变化。" /></summary>
          <section class="panel nav-delay-panel">
            <div class="section-head">
              <button
                class="nav-runtime-toggle"
                type="button"
                @click="toggleNavDelayPanel"
              >
                <span class="collapse-trigger-label">
                  <span
                    class="collapse-caret"
                    :class="{ expanded: !navDelayPanelCollapsed }"
                    >▸</span
                  >
                  <span>链路延迟窗口</span>
                </span>
              </button>
              <div class="nav-recordings-actions">
                <button
                  class="secondary-btn"
                  type="button"
                  @click="reconnectNavDelayPanel"
                >
                  重连延迟窗口
                </button>
              </div>
            </div>

            <div
              v-if="!navDelayPanelCollapsed"
              class="section-subtitle nav-topic-feedback"
            >
              {{ navDelayMessage }}
            </div>

            <div v-if="!navDelayPanelCollapsed" class="nav-delay-overview-card">
              <div class="nav-delay-overview-head">
                <div>
                  <div class="result-title">链路时间戳总览<HelpHint label="链路时间戳总览" text="同一张图里叠加所有主链路话题的绝对时间戳，并对显示做去趋势处理，方便把话题之间的时间差拉开看清楚；录制文件会同时保留绝对时间戳与 age_ms。" /></div>
                </div>
                <div class="nav-delay-overview-tools">
                  <div class="nav-delay-topic-editor">
                    <textarea
                      v-model="navDelayTopicsInput"
                      class="field-input nav-delay-topic-textarea"
                      rows="5"
                      placeholder="/cloud_registered_body&#10;/cloud_registered_bl&#10;/points_aligned"
                    ></textarea>
                    <div class="nav-delay-topic-editor-actions">
                      <button
                        class="secondary-btn small"
                        type="button"
                        @click="applyNavDelayTopics"
                      >
                        应用话题
                      </button>
                    </div>
                  </div>
                  <div class="nav-delay-legend">
                    <button
                      v-for="definition in navDelayTopicDefinitions"
                      :key="`legend-${definition.topic}`"
                      class="nav-delay-legend-item"
                      :class="{
                        active: isNavDelayOverviewTopicSelected(
                          definition.topic,
                        ),
                      }"
                      type="button"
                      @click="toggleNavDelayOverviewTopic(definition.topic)"
                    >
                      <span
                        class="nav-delay-legend-dot"
                        :style="{ backgroundColor: definition.color }"
                      ></span>
                      <span
                        >{{ definition.label
                        }}<template v-if="!definition.resolved"
                          >（未识别类型）</template
                        ></span
                      >
                    </button>
                  </div>
                  <div class="nav-recording-inline">
                    <span
                      v-if="
                        navDelayOverviewRecording.isRecording ||
                        navDelayOverviewRecording.entries.length
                      "
                      class="nav-recording-pill"
                      :class="{ active: navDelayOverviewRecording.isRecording }"
                    >
                      {{
                        navDelayOverviewRecording.isRecording
                          ? "录制中"
                          : "已录制"
                      }}
                    </span>
                    <span
                      v-if="
                        navDelayOverviewRecording.isRecording ||
                        navDelayOverviewRecording.entries.length
                      "
                      class="nav-recording-meta"
                    >
                      {{
                        navDelayRecordingDurationText(navDelayOverviewRecording)
                      }}
                    </span>
                    <button
                      class="secondary-btn small"
                      :class="{
                        recording: navDelayOverviewRecording.isRecording,
                      }"
                      type="button"
                      @click="toggleNavDelayOverviewRecording"
                    >
                      {{
                        navDelayOverviewRecording.isRecording
                          ? "停止录制"
                          : "录制总览"
                      }}
                    </button>
                  </div>
                </div>
              </div>

              <svg
                class="nav-delay-overview-chart"
                viewBox="0 0 100 48"
                preserveAspectRatio="none"
              >
                <line
                  x1="0"
                  y1="46"
                  x2="100"
                  y2="46"
                  class="nav-delay-axis-line"
                />
                <polyline
                  v-for="line in navDelayAggregateLines"
                  :key="`line-${line.topic}`"
                  :points="line.points"
                  fill="none"
                  :stroke="line.color"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              <div class="nav-delay-axis-meta">
                <span>{{ navDelayOverviewAxisInfo.yLabel }}</span>
                <span>min {{ navDelayOverviewAxisInfo.minText }}</span>
                <span>max {{ navDelayOverviewAxisInfo.maxText }}</span>
                <span>{{ navDelayOverviewAxisInfo.xLabel }}</span>
              </div>
            </div>
          </section>
        </details>
        <details
          :open="isDetailsOpen('diagnostics-runtime-params', false)"
          @toggle="onDetailsToggle('diagnostics-runtime-params', $event)"
        >
          <summary>运行时参数<HelpHint label="运行时参数" text="按 Nav2 / NDT 分组显示实时参数。参数窗口按需手动刷新；已经展开过的分组和节点会在刷新后保持展开，其余默认收起。读取参数需要 rosbridge 连通且参数服务可访问。" /></summary>
          <section class="panel nav-runtime-params-panel">
            <div class="section-head">
              <button
                class="nav-runtime-toggle"
                type="button"
                @click="toggleNavRuntimeParamsPanel"
              >
                <span class="collapse-trigger-label">
                  <span
                    class="collapse-caret"
                    :class="{ expanded: !navRuntimeParamsPanelCollapsed }"
                    >▸</span
                  >
                  <span>运行时参数窗口</span>
                </span>
              </button>
              <div class="nav-recordings-actions">
                <button
                  class="secondary-btn"
                  type="button"
                  :disabled="rosRuntimeParamsLoading"
                  @click="loadRosRuntimeParamsPanel"
                >
                  {{ rosRuntimeParamsLoading ? "刷新中..." : "刷新参数" }}
                </button>
              </div>
            </div>

            <div
              v-if="!navRuntimeParamsPanelCollapsed && rosRuntimeParamsMessage"
              class="section-subtitle nav-topic-feedback"
            >
              {{ rosRuntimeParamsMessage }}
            </div>

            <div
              v-if="
                !navRuntimeParamsPanelCollapsed &&
                rosRuntimeParams?.groups?.length
              "
              class="nav-runtime-groups"
            >
              <section
                v-for="group in rosRuntimeParams.groups"
                :key="group.key"
                class="nav-runtime-group"
              >
                <div class="nav-runtime-group-head">
                  <button
                    class="nav-runtime-group-toggle"
                    type="button"
                    @click="toggleNavRuntimeGroup(group.key)"
                  >
                    <span class="collapse-trigger-label">
                      <span
                        class="collapse-caret"
                        :class="{
                          expanded: !isNavRuntimeGroupCollapsed(group.key),
                        }"
                        >▸</span
                      >
                      <span class="result-title">{{ group.label }}</span>
                    </span>
                  </button>
                  <span
                    class="status-pill"
                    :class="{ success: rosRuntimeParams.status === 'success' }"
                    >{{ rosRuntimeParams.updated_at || "未更新时间" }}</span
                  >
                </div>

                <template v-if="!isNavRuntimeGroupCollapsed(group.key)">
                  <div
                    v-for="section in group.sections"
                    :key="`${group.key}-${section.title}`"
                    class="nav-runtime-section"
                  >
                    <div class="nav-runtime-section-title">
                      {{ section.title }}
                    </div>
                    <div
                      v-for="node in section.nodes"
                      :key="node.node"
                      class="nav-runtime-node"
                    >
                      <div class="nav-runtime-node-head">
                        <button
                          class="nav-runtime-node-toggle"
                          type="button"
                          @click="toggleNavRuntimeNode(group.key, node.node)"
                        >
                          <span class="collapse-trigger-label">
                            <span
                              class="collapse-caret"
                              :class="{
                                expanded: !isNavRuntimeNodeCollapsed(
                                  group.key,
                                  node.node,
                                ),
                              }"
                              >▸</span
                            >
                            <strong>{{ node.node }}</strong>
                          </span>
                        </button>
                        <span
                          v-if="node.error"
                          class="nav-runtime-node-error"
                          >{{ node.error }}</span
                        >
                        <span v-else class="nav-runtime-node-count"
                          >{{
                            Object.keys(node.params || {}).length
                          }}
                          个参数</span
                        >
                      </div>
                      <div
                        v-if="
                          !isNavRuntimeNodeCollapsed(group.key, node.node) &&
                          !node.error &&
                          Object.keys(node.params || {}).length
                        "
                        class="nav-runtime-param-grid"
                      >
                        <div
                          v-for="(value, key) in node.params"
                          :key="`${node.node}-${key}`"
                          class="nav-runtime-param-item"
                        >
                          <span class="kv-key">{{ key }}</span>
                          <span
                            class="kv-value"
                            :title="formatRuntimeParamValue(value)"
                            >{{ formatRuntimeParamValue(value) }}</span
                          >
                        </div>
                      </div>
                      <div
                        v-else-if="
                          !isNavRuntimeNodeCollapsed(group.key, node.node) &&
                          !node.error
                        "
                        class="section-empty"
                      >
                        当前节点没有读取到参数。
                      </div>
                    </div>
                  </div>
                </template>
              </section>
            </div>

            <div
              v-else-if="!navRuntimeParamsPanelCollapsed"
              class="section-empty"
            >
              暂无运行时参数
            </div>

            <div
              v-if="
                !navRuntimeParamsPanelCollapsed &&
                rosRuntimeParams?.failed_nodes?.length
              "
              class="logs nav-runtime-failures"
            >
              {{ rosRuntimeParams.failed_nodes.join("\n") }}
            </div>
          </section>
        </details>
        <details
          :open="isDetailsOpen('diagnostics-recordings', false)"
          @toggle="onDetailsToggle('diagnostics-recordings', $event)"
        >
          <summary>录制文件<HelpHint label="录制文件" text="录制停止后会在固定目录中生成录制文本文件；若文本中包含指标数据，这里会自动生成可交互图表。选择文件即可预览文本或图片。" /></summary>
          <section class="panel nav-recordings-panel-shell">
            <div class="nav-recordings-panel">
              <div class="section-head">
                <div>
                  <div class="result-title">录制文件<HelpHint label="录制文件" text="固定读取录制目录中的文本和图片，便于回看和整理。" /></div>
                </div>
                <div class="nav-recordings-actions">
                  <button
                    class="secondary-btn"
                    type="button"
                    :disabled="navRecordingFilesLoading"
                    @click="loadNavRecordingFiles"
                  >
                    {{ navRecordingFilesLoading ? "刷新中..." : "刷新文件" }}
                  </button>
                  <button
                    class="secondary-btn"
                    type="button"
                    @click="
                      openLocalPath(
                        navRecordingFilesDirectory || 'output_nav/recordings',
                      )
                    "
                  >
                    打开目录
                  </button>
                </div>
              </div>

              <div v-if="navRecordingFilesMessage" class="section-subtitle nav-topic-feedback">
                {{ navRecordingFilesMessage }}
              </div>

              <div class="nav-recordings-browser">
                <div class="nav-recordings-filelist">
                  <div
                    v-for="item in navRecordingFiles"
                    :key="item.path"
                    class="nav-recordings-fileitem"
                    :class="{ active: navRecordingPreviewPath === item.path }"
                  >
                    <button
                      class="nav-recordings-filemain"
                      type="button"
                      @click="previewNavRecordingFile(item)"
                    >
                      <span class="nav-recordings-filemeta">
                        <strong>{{ item.name }}</strong>
                        <span>{{ item.modified_at }} · {{ item.kind }}</span>
                      </span>
                    </button>
                    <span class="nav-recordings-filemeta">
                      <button
                        class="secondary-btn small"
                        type="button"
                        @click.stop="removeNavRecordingFile(item.path)"
                      >
                        删除
                      </button>
                    </span>
                  </div>
                  <div
                    v-if="navRecordingFiles.length === 0"
                    class="section-empty"
                  >
                    当前没有录制文件。
                  </div>
                </div>

                <div class="nav-recordings-preview">
                  <img
                    v-if="
                      navRecordingPreviewKind === 'image' &&
                      navRecordingPreviewPath
                    "
                    class="nav-recordings-preview-image"
                    :src="buildBackendImageUrl(navRecordingPreviewPath)"
                    alt="录制图片预览"
                  />
                  <template
                    v-else-if="
                      navRecordingPreviewKind === 'text' &&
                      navRecordingPreviewPath
                    "
                  >
                    <pre class="logs nav-recordings-preview-text">{{
                      navRecordingPreviewText
                    }}</pre>
                    <div
                      v-if="navRecordingParsedPayload?.metric_series?.length"
                      class="nav-recordings-chart"
                    >
                      <div class="nav-recordings-chart-head">
                        <div class="result-title">录制图表<HelpHint label="录制图表" text="X 轴单位为毫秒；滚轮缩放，按住拖动可横向平移。" /></div>
                        <div class="nav-recordings-chart-actions">
                          <button
                            v-for="metric in navRecordingParsedPayload.metric_series"
                            :key="metric.label"
                            class="nav-recordings-chart-chip"
                            :class="{
                              active:
                                navRecordingChartMetricLabel === metric.label,
                            }"
                            type="button"
                            @click="setNavRecordingMetric(metric.label)"
                          >
                            {{ metric.label }}
                          </button>
                          <button
                            class="secondary-btn small"
                            type="button"
                            @click="zoomNavRecordingChart(0.8)"
                          >
                            放大
                          </button>
                          <button
                            class="secondary-btn small"
                            type="button"
                            @click="zoomNavRecordingChart(1.25)"
                          >
                            缩小
                          </button>
                          <button
                            class="secondary-btn small"
                            type="button"
                            @click="
                              resetNavRecordingChartState(
                                navRecordingParsedPayload,
                              )
                            "
                          >
                            重置
                          </button>
                        </div>
                      </div>
                      <div
                        class="nav-recordings-chart-canvas"
                        @wheel.prevent="handleNavRecordingChartWheel"
                        @pointerdown="handleNavRecordingChartPointerDown"
                        @pointermove="handleNavRecordingChartPointerMove"
                        @pointerup="stopNavRecordingChartDrag"
                        @pointerleave="stopNavRecordingChartDrag"
                      >
                        <div
                          v-if="navRecordingChartHover"
                          class="nav-recordings-chart-tooltip"
                        >
                          <strong>{{
                            navRecordingChartTimeText(
                              navRecordingChartHover.offsetMs,
                            )
                          }}</strong>
                          <span
                            >{{ activeNavRecordingMetric?.label }}:
                            {{ navRecordingChartHover.value.toFixed(3) }}</span
                          >
                        </div>
                        <svg
                          class="nav-recordings-chart-svg"
                          viewBox="0 0 1000 220"
                          preserveAspectRatio="none"
                        >
                          <line
                            x1="0"
                            y1="190"
                            x2="1000"
                            y2="190"
                            stroke="#21334d"
                            stroke-width="1"
                          />
                          <line
                            x1="0"
                            y1="24"
                            x2="0"
                            y2="190"
                            stroke="#21334d"
                            stroke-width="1"
                          />
                          <polyline
                            v-if="activeNavRecordingMetricSamples.length"
                            :points="navRecordingChartPolylinePoints()"
                            :stroke="
                              activeNavRecordingMetric?.color || '#2f8cff'
                            "
                            stroke-width="2"
                            fill="none"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            vector-effect="non-scaling-stroke"
                          />
                          <line
                            v-if="navRecordingChartHover"
                            :x1="navRecordingChartHover.x"
                            :x2="navRecordingChartHover.x"
                            y1="24"
                            y2="190"
                            stroke="#8ea1ba"
                            stroke-dasharray="4 4"
                            stroke-width="1"
                          />
                        </svg>
                      </div>
                      <div class="nav-recordings-chart-axis">
                        <span>{{ navRecordingChartRangeStart }} ms</span>
                        <span>{{ navRecordingChartRangeEnd }} ms</span>
                      </div>
                    </div>
                  </template>
                  <div v-else class="section-empty">
                    未选择录制文件
                  </div>
                </div>
              </div>
            </div>
          </section>
        </details>
        <details
          :open="isDetailsOpen('diagnostics-inspection', false)"
          @toggle="onDetailsToggle('diagnostics-inspection', $event)"
        >
          <summary>接入检测</summary>
          <section class="panel nav-status-panel">
            <div class="section-head">
              <div>
                <div class="result-title">主视图状态<HelpHint label="主视图状态" text="这里同时展示数据层检测结果，便于判断机器狗当前到底暴露了什么接入方式。" /></div>
              </div>
            </div>

            <div class="kv-list">
              <div class="kv-item">
                <span class="kv-key">接入方式</span>
                <span class="kv-value">{{
                  formValues.ros_provider || "rosbridge"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">数据源地址</span>
                <span class="kv-value">{{
                  navRos.url || "未配置"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">地图 Topic</span>
                <span class="kv-value">{{
                  formValues.map_topic || "/debug/loaded_pointcloud_map"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">定位 Topic</span>
                <span class="kv-value">{{
                  formValues.pose_topic || "/ndt_pose"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">计划路径 Topic</span>
                <span class="kv-value">{{
                  formValues.path_topic || "/plan"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">已选 Topic</span>
                <span class="kv-value">{{
                  selectedNavTopicOptions.map((item) => item.key).join("、") ||
                  "暂未临时选择"
                }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-key">共享连接键</span>
                <span class="kv-value">{{
                  rosSharedSessionStats.sharedKey || "未生成"
                }}</span>
              </div>
            </div>

            <div class="nav-detection-card">
              <div class="result-title nav-detection-title">接入检测结果<HelpHint label="接入检测结果" :text="rosInspectResult?.detected_hints?.length ? rosInspectResult.detected_hints.join('；') : '点击检测接入方式，查看桥接能力和话题检测结果。'" /></div>
              <p v-if="rosInspectResult?.message" class="summary">{{ rosInspectResult.message }}</p>
              <div class="nav-detection-meta">
                <span
                  class="status-pill"
                  :class="{ success: rosInspectResult?.status === 'success' }"
                  >{{ rosInspectResult?.status || "未检测" }}</span
                >
                <span class="nav-detection-count"
                  >topics: {{ rosInspectResult?.topics_count ?? 0 }}</span
                >
              </div>
              <div
                v-if="rosInspectResult?.capabilities?.length"
                class="nav-capability-list"
              >
                <span
                  v-for="capability in rosInspectResult.capabilities"
                  :key="capability"
                  class="nav-capability-chip"
                  >{{ capability }}</span
                >
              </div>
            </div>
          </section>
        </details>
        <details
          :open="isDetailsOpen('diagnostics-logs', false)"
          @toggle="onDetailsToggle('diagnostics-logs', $event)"
        >
          <summary>运行日志</summary>
          <button @click="clearToolLogs">清空日志</button>
          <LogOutput label="运行日志" :text="mergedToolLogs.join('\n') || '暂无运行日志。'" follow />
        </details></template
      >
    </GlassDrawer>
  </main>
</template>

<style scoped>
.custom-command-form { display: grid; gap: 2px; }
.custom-command-payload { min-height: 116px; resize: vertical; line-height: 1.5; }
.custom-command-form-actions { display: flex; justify-content: flex-end; gap: 7px; margin-top: 10px; }
.connection-field-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 10px; }
.connection-field-pair .platform-select { width: 100%; }
.connection-field-pair :deep(.platform-select-trigger), .connection-field-pair input { min-height: 32px; }
.settings-shared-host { padding: 10px 0 12px; border-bottom: 1px solid #ffffff80; }
.platform-settings-save { align-items: center; justify-content: space-between; padding: 0 0 12px; border-bottom: 1px solid #ffffff80; }
.platform-settings-save small { color: #74776c; font-size: 11px; }
.pct-map-layers { flex-wrap: wrap; gap: 10px; }
.pct-map-layers label { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }
.map-load-float { position: fixed; z-index: 100; left: 50%; bottom: 100px; transform: translateX(-50%);
  width: min(350px, calc(100% - 32px)); padding: 12px 14px; display: grid; gap: 7px; border-radius: 18px; }
.map-load-float-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.map-load-float-head strong { font-size: 13px; }
.map-load-float small { color: #77736c; font-size: 11px; overflow-wrap: anywhere; }
.map-load-float progress { width: 100%; height: 5px; accent-color: #77886b; }
.settings-shared-host .feedback { margin: 5px 0 0; overflow-wrap: anywhere; }
.workspace-fade-enter-active,
.workspace-fade-leave-active {
  transition: opacity 180ms ease;
}
.workspace-fade-enter-from,
.workspace-fade-leave-to {
  opacity: 0;
}
.workspace-fade-leave-active {
  pointer-events: none;
}
.workspace-mode-switch {
  position: absolute;
  top: var(--workspace-header-top);
  left: 50%;
  transform: translateX(-50%);
  z-index: 15;
  display: flex;
  padding: 4px;
  border-radius: 14px;
}
.workspace-mode-switch button {
  border: 0;
  background: transparent;
  padding: 10px 32px;
  font-size: 15px;
  font-weight: 600;
}
.workspace-mode-switch button.active {
  background: #ee5268;
  color: white;
  box-shadow: 0 3px 12px #ee526830;
}
@media (max-width: 850px) {
  .workspace-mode-switch {
    left: auto;
    right: calc(var(--workspace-edge) + 52px);
    transform: none;
  }
  .workspace-mode-switch button {
    padding: 7px 22px;
    white-space: nowrap;
  }
}
@media (max-width: 700px) {
  .workspace-mode-switch {
    top: 140px;
    right: auto;
    left: var(--workspace-edge);
  }
}
</style>
