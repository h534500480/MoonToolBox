// 验证实际工作台中的标题提示、抽屉退场、模块切换与日志阅读位置。
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const url = process.env.NAV_TEST_URL || "http://localhost:5180";

/** 从工具箱进入目标模块，确保走与用户相同的异步路由和过渡。 */
async function switchPage(page, path, selector) {
  await page.getByRole("button", { name: "工具箱", exact: true }).click();
  await page.locator('.launcher-menu a[href="' + path + '"]').click();
  await page.locator(selector).waitFor({ state: "visible" });
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 840 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const lines = Array.from({ length: 180 }, (_, i) => "进度记录 " + i);
    await page.route("**/pcd_tile/pct-generate", route => route.fulfill({ json: {
      id: "layout-test", status: "running", message: "计算中", logs: lines, output_path: "",
    } }));
    await page.goto(url);
    await page.getByRole("button", { name: "平台设置", exact: true }).click();
    await page.locator(".drawer-enter-active").waitFor({ state: "detached" });
    const hint = page.getByRole("button", { name: "设备地址说明" });
    await hint.hover();
    const tooltip = page.getByRole("tooltip");
    assert.match(await tooltip.innerText(), /共用此地址/);
    await page.keyboard.press("Escape");
    await tooltip.waitFor({ state: "hidden" });
    await page.mouse.move(5, 5);
    await hint.focus();
    await tooltip.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    // 同一渲染任务内关闭，确认内容与外层共同保留到退出结束。
    assert.ok(await page.getByRole("button", { name: "关闭面板" }).evaluate(async button => {
      button.click();
      await Promise.resolve();
      const layer = document.querySelector(".drawer-leave-active");
      return layer?.textContent.includes("设备地址") && parseFloat(getComputedStyle(layer).transitionDuration) > 0;
    }));
    await page.locator(".drawer-layer").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "建图", exact: true }).click();
    const mappingPanel = page.locator(".mapping-source-panel");
    const idleText = await mappingPanel.innerText();
    assert.doesNotMatch(idleText, /接收已运行的建图节点|中途打开可恢复|配置话题后开始接收/);
    assert.equal(await mappingPanel.getByRole("region", { name: "建图日志" }).count(), 0);
    await mappingPanel.getByRole("button", { name: "接入与任务说明" }).hover();
    assert.match(await tooltip.innerText(), /配置话题后开始接收/);
    await mappingPanel.getByRole("button", { name: "数据源说明" }).focus();
    await page.waitForFunction(() => [...document.querySelectorAll('[role="tooltip"]')].some(el => el.textContent.includes("中途打开可恢复")));
    await page.keyboard.press("Escape");
    // 使用隔离的失败响应，检查同一次导入的开始与结束阶段均进入同一日志窗口。
    await page.route("**/api/mapping/offline/import", route => route.fulfill({ status: 422, json: { detail: "测试输入无效" } }));
    await mappingPanel.locator('input[accept=".pcd"]').setInputFiles({
      name: "layout.pcd", mimeType: "application/octet-stream", buffer: Buffer.from("DATA ascii"),
    });
    await page.waitForFunction(() => document.querySelector('[aria-label="建图日志"]')?.textContent.includes("测试输入无效"));
    assert.match(await mappingPanel.getByRole("region", { name: "建图日志" }).innerText(), /正在读取点云 layout.pcd[^\n]*\n导入失败/);
    await page.getByRole("button", { name: "收起建图面板" }).click();
    await page.locator(".mapping-source-panel").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "展开建图面板" }).click();
    await page.getByRole("button", { name: "导航", exact: true }).click();
    await page.locator(".task-sidebar").waitFor({ state: "visible" });

    await switchPage(page, "/tools/pcd-tile", ".pct-generate-panel");
    const output = page.getByRole("region", { name: "PCT 生成日志" });
    assert.ok(await output.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop > 0));
    lines.push("新增阶段自动跟随");
    await page.waitForFunction(() => {
      const el = document.querySelector('[aria-label="PCT 生成日志"]');
      return el?.textContent.includes("新增阶段自动跟随") && el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    });
    await output.evaluate(el => { el.scrollTop = 12; });
    lines.push("更新后仍可查看旧记录");
    await page.waitForFunction(() => document.querySelector('[aria-label="PCT 生成日志"]')?.textContent.includes("查看旧记录"));
    assert.equal(await output.evaluate(el => el.scrollTop), 12);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 840 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await switchPage(page, "/tools/pcd-map", ".map-preview, .mapping-title");
    await page.locator(".pct-generate-panel").waitFor({ state: "detached" });
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 840 });
      const groups = await page.locator(".mapping-content form > section").evaluateAll(elements => elements.map(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }));
      assert.ok(groups.length >= 3);
      const [first, second, third] = groups;
      assert.equal(first.left, second.left);
      if (width === 390) assert.equal(second.left, third.left);
      else assert.equal(second.top, third.top);
      assert.equal(first.right, third.right);
    }
    await switchPage(page, "/tools/imu-calibration", ".imu-page");
    const config = await page.locator(".imu-config").boundingBox();
    const topics = await page.locator(".imu-topics").boundingBox();
    assert.equal(config.y, topics.y);
    assert.equal(config.x, (await page.locator(".imu-chart").boundingBox()).x);
    assert.equal(topics.x, (await page.locator(".imu-result").boundingBox()).x);
    await page.setViewportSize({ width: 390, height: 840 });
    assert.equal((await page.locator(".imu-config").boundingBox()).x, (await page.locator(".imu-topics").boundingBox()).x);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await switchPage(page, "/tools/global-relocalization", ".candidate-panel");
    await page.getByRole("button", { name: "离线生成参数" }).click();
    await page.locator(".candidate-panel").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "关闭参数" }).click();
    await page.locator(".candidate-panel").waitFor({ state: "visible" });
    await page.setViewportSize({ width: 1366, height: 840 });
    await page.getByRole("button", { name: "离线生成参数" }).click();
    await page.locator(".reloc-params.panel-enter-active").waitFor({ state: "detached" });
    const params = await page.locator(".reloc-params").boundingBox();
    const candidates = await page.locator(".candidate-panel").boundingBox();
    assert.equal(candidates.y, params.y);
    assert.equal(candidates.y + candidates.height, params.y + params.height);
    const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
    await touch.goto(url + "/tools/imu-calibration");
    await touch.getByRole("button", { name: "IMU 标定说明" }).tap();
    const touchHint = touch.getByRole("tooltip");
    await touchHint.waitFor({ state: "visible" });
    const bounds = await touchHint.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.equal(await touchHint.evaluate(el => getComputedStyle(el).transitionDuration), "0s");
    await touch.locator(".imu-status").tap();
    await touchHint.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log("模块布局、标题提示、抽屉退场和滚动日志通过");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
