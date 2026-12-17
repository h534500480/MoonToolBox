// 功能说明：启动平台 Vue 应用与历史路由。
import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import "./styles.css";
import { installInteractionCapabilities } from "./platform/interaction";
import "./platform/mobile.css";
installInteractionCapabilities();
const loadMappingPage = () => import("./pages/MappingPage.vue");
const router = createRouter({
  history: createWebHistory(),
  // 路由先解析目标模块，再让旧页面退出，以免首次切页时等待代码分块造成空屏。
  routes: [
    { path: "/", component: () => import("./pages/NavigationWorkspace.vue") },
    { path: "/tools/pcd-map", component: loadMappingPage },
    { path: "/tools/pcd-tile", component: loadMappingPage },
    { path: "/tools/global-relocalization", component: () => import("./pages/RelocalizationWorkspace.vue") },
    { path: "/tools/imu-calibration", component: () => import("./pages/ImuCalibrationPage.vue") },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
createApp(App).use(router).mount("#app");
