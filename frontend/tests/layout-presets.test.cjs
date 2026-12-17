// 功能说明：验证物理分辨率与 CSS 视口不同情况下，三种工作模式的边界、滚动和预设持久化。
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
/** 比较实际绘制的边界，容许浏览器对子像素坐标的取整。 */
function sameEdge(a, b, edge, label) {
  assert.ok(a && b && Math.abs(a[edge] - b[edge]) <= 1, label + " " + JSON.stringify([a, b]));
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: "msedge" });
  try {
    for (const config of [
      { width: 1440, height: 900, dpr: 1, preset: "desktop" },
      { width: 800, height: 880, dpr: 1, preset: "desktop" },
      { width: 390, height: 844, dpr: 1, preset: "desktop" },
      { width: 800, height: 360, dpr: 4, preset: "wide-3200" },
      { width: 1280, height: 576, dpr: 2.5, preset: "wide-3200" },
      { width: 3200, height: 1440, dpr: 1, preset: "wide-3200" },
      { width: 915, height: 412, dpr: 2.625, preset: "phone" },
      { width: 390, height: 844, dpr: 3, preset: "phone" },
    ]) {
      const page = await browser.newPage({ viewport: { width: config.width, height: config.height }, deviceScaleFactor: config.dpr, hasTouch: config.preset !== "desktop", isMobile: config.preset !== "desktop" });
      const errors = []; page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(preset => {
        localStorage.setItem("ros-platform.layout-preset.v1", preset);
        localStorage.setItem("ros-platform.navigation-tasks.v1", JSON.stringify({ version: 1, tasks: Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, name: `巡检 ${i + 1}`, frame: "map", createdAt: new Date().toISOString(), points: [] })) }));
      }, config.preset);
      await page.goto(process.env.NAV_TEST_URL || "http://localhost:5180");
      await page.getByRole("button", { name: "平台设置", exact: true }).click();
      assert.equal(await page.getByRole("combobox", { name: "分辨率 / 布局预设" }).inputValue(), config.preset);
      await page.getByRole("button", { name: "关闭面板", exact: true }).click();
      for (const mode of ["定位", "导航", "建图"]) {
        await page.getByRole("button", { name: mode, exact: true }).click();
        await page.waitForTimeout(250);
        const axisGeometry = await page.locator(".view-axis").evaluate(element => {
          if (!element.checkVisibility({ visibilityProperty: true })) return null;
          const frame = element.getBoundingClientRect();
          return { frame: { width: frame.width, height: frame.height }, buttons: [...element.querySelectorAll("button")].map(button => {
            const box = button.getBoundingClientRect();
            return { width: box.width, height: box.height, left: box.left - frame.left, top: box.top - frame.top, right: box.right - frame.left, bottom: box.bottom - frame.top };
          }) };
        });
        if (axisGeometry) {
          assert.ok(Math.abs(axisGeometry.frame.width - axisGeometry.frame.height) < 1, `${config.width} ${mode} 坐标轴外框被拉伸`);
          for (const button of axisGeometry.buttons) {
            assert.ok(Math.abs(button.width - button.height) < 1, `${config.width} ${mode} 坐标轴端点被拉伸`);
            assert.ok(button.left >= -1 && button.top >= -1 && button.right <= axisGeometry.frame.width + 1 && button.bottom <= axisGeometry.frame.height + 1, `${config.width} ${mode} 坐标轴端点越界`);
          }
        }
        const selectors = mode === "定位" ? [".monitor-dock", ".topics-drawer", ".platform-toolbelt", ".pose-widget"] : mode === "导航" ? [".task-sidebar", ".task-controls", ".task-connection", ".pose-widget"] : [".mapping-source-panel", ".mapping-control-bar", ".pose-widget"];
        selectors.push(".platform-top-left");
        const boxes = await page.evaluate(selectors => selectors.flatMap(selector => {
          const element = document.querySelector(selector);
          if (!element || !element.checkVisibility({ visibilityProperty: true })) return [];
          const r = element.getBoundingClientRect();
          return [{ selector, x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }];
        }), selectors);
        for (const r of boxes) {
          assert.ok(r.x >= -1 && r.y >= -1 && r.right <= config.width + 1 && r.bottom <= config.height + 1 && r.height > 20, `${config.width} ${mode} 越界 ${JSON.stringify(r)}`);
        }
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          const overlap = Math.min(a.right,b.right)-Math.max(a.x,b.x) > 2 && Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>2;
          assert.ok(!overlap, `${config.width} ${mode} 遮挡 ${a.selector} / ${b.selector}`);
        }
        const origin = await page.locator(".platform-top-left").boundingBox();
        const box = selector => page.locator(selector).boundingBox();
        if (mode === "导航") {
          const list = await box(".task-sidebar");
          sameEdge(list, origin, "x", "导航任务与平台标题左边界");
          const compact = await page.locator(".task-protocol-launcher").isVisible();
          if (compact) await page.locator(".task-protocol-launcher").click();
          else await page.locator(".task-protocol-toggle").click();
          await page.locator(".task-protocol-overlay-enter-active").waitFor({ state: "detached" });
          const planner = await box(".task-protocol-float");
          sameEdge(planner, list, "y", "展开全局规划与任务列表顶边");
          if (compact) sameEdge(planner, list, "x", "窄屏全局规划替换列表后左边界");
          else {
            assert.ok(planner.x >= list.x + list.width, "并排规划占用任务列表");
            const listTitle = await box(".task-sidebar header > strong");
            const plannerTitle = await box(".task-protocol-toggle strong");
            assert.ok(Math.abs(listTitle.y + listTitle.height / 2 - plannerTitle.y - plannerTitle.height / 2) <= 1, "导航任务与全局规划标题纵向中心");
          }
          await page.locator(".task-protocol-options button").last().click();
          sameEdge(await box(".task-protocol-float"), list, "y", "切换 PCT 后的顶边");
          await page.locator(".task-protocol-options button").first().click();
          await page.locator(".task-protocol-toggle").click();
          if (compact) await page.locator(".task-protocol-float").waitFor({ state: "detached" });
        }
        if (mode === "建图") {
          const panel = await box(".mapping-source-panel");
          const controls = await page.locator(".mapping-body details[open] fieldset > label > :is(input,.platform-select)").evaluateAll(
            elements => elements.map(el => el.getBoundingClientRect()).filter(r => r.width > 0).map(r => [r.left, r.right]));
          assert.ok(controls.length >= 5 && controls.every(r => r.every((v, i) => Math.abs(v - controls[0][i]) <= 1)), "建图话题和下拉框左右边界");
          sameEdge(panel, origin, "x", "建图与平台标题左边界");
          await page.getByRole("button", { name: "收起建图面板" }).click();
          await page.locator(".mapping-source-panel").waitFor({ state: "hidden" });
          const reopen = await box(".mapping-reopen");
          sameEdge(panel, reopen, "x", "建图收起前后左边界");
          sameEdge(panel, reopen, "y", "建图收起前后顶边");
          await page.getByRole("button", { name: "展开建图面板" }).click();
        }
        if (mode === "定位") {
          sameEdge(await box(".topics-drawer"), await box(".nav-side-tools"), "y", "话题抽屉与工具栏顶边");
          const dock = page.locator(".monitor-dock");
          await dock.evaluate(el => { el.scrollTop = el.scrollHeight; });
          if (await dock.isVisible()) assert.ok(await dock.evaluate(el => el.scrollHeight <= el.clientHeight || el.scrollTop > 0), "监控内容应可滚动");
        }
        if (mode === "建图" && config.preset === "phone") {
          const panel = page.locator(".mapping-source-panel");
          await panel.getByRole("button", { name: "导航地图", exact: true }).click();
          await panel.getByText("地图导出", { exact: true }).waitFor({ state: "visible" });
          await panel.getByRole("button", { name: "接入与任务", exact: true }).click();
          await panel.getByText("数据源", { exact: true }).first().waitFor({ state: "visible" });
        }
        if (config.width === 800 && config.preset === "wide-3200") await page.screenshot({ path: `C:/Users/Admin/AppData/Local/Temp/layout-3200-${mode}.png`, scale: "css" });
        if (mode === "导航") {
          await page.locator(".task-card").first().click();
          const details = await page.locator(".task-details").boundingBox();
          sameEdge(details, await box(".nav-side-tools"), "y", "任务详情与侧栏工具顶边");
          await page.getByRole("button", { name: "关闭任务详情" }).click();
          assert.ok(details && details.y >= 0 && details.x >= 0 && details.x + details.width <= config.width + 1 && details.y + details.height <= config.height - 100, "任务详情应保持在面板安全区内");
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`PASS ${config.width}x${config.height} DPR ${config.dpr} ${config.preset}`);
    }
    const page = await browser.newPage({ viewport: { width: 800, height: 360 }, hasTouch: true, deviceScaleFactor: 4 });
    await page.goto(process.env.NAV_TEST_URL || "http://localhost:5180");
    await page.locator('html[data-layout]').waitFor();
    assert.equal(await page.locator("html").getAttribute("data-layout"), "wide-3200");
    await page.getByRole("button", { name: "平台设置", exact: true }).click();
    await page.getByRole("combobox", { name: "分辨率 / 布局预设" }).selectOption("phone");
    await page.reload();
    await page.locator('html[data-layout]').waitFor();
    assert.equal(await page.locator("html").getAttribute("data-layout"), "phone");
    console.log("PASS automatic 3200 detection, settings switch and persistence");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
