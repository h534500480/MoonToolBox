// 功能说明：验证正式建图面板的离线修补选择、原生预览及撤销，不连接 ROS。
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/mapping/offline**', async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: (process.env.REPAIR_BACKEND_URL || 'http://127.0.0.1:8100') + url.pathname + url.search });
      await route.fulfill({ response });
    });
    await page.goto((process.env.NAV_TEST_URL || 'http://127.0.0.1:5180') + '/tests/surface-repair-preview.html');
    await page.waitForFunction(() => window.repairQA);
    await page.evaluate(async () => {
      const rows = [];
      for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) rows.push(`${i/10} ${j/10} ${.1*i/10+.03}`);
      const header = `VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH ${rows.length}\nHEIGHT 1\nPOINTS ${rows.length}\nDATA ascii\n`;
      await repairQA.mapping.importPcd(new File([header + rows.join('\n')], 'plane.pcd'));
      repairQA.focus.value++;
    });
    await page.waitForFunction(() => repairQA.mapping.offlineReady);
    await page.getByRole('button', { name: '点云处理', exact: true }).click();
    await page.getByRole('button', { name: '选取参考地表点', exact: true }).click();
    await page.evaluate(() => repairQA.selectCloud([[0,0,.03]]));
    await page.getByRole('button', { name: '选取补全边界', exact: true }).click();
    await page.evaluate(() => repairQA.selectCloud([[-.7,-.7,-.04],[.7,-.7,.1],[.7,.7,.1],[-.7,.7,-.04]]));
    await page.getByRole('button', { name: '预览修补（青色补点）', exact: true }).click();
    await page.waitForFunction(() => !repairQA.mapping.busy && repairQA.mapping.snapshot?.preview, { timeout: 20000 });
    const state = await page.evaluate(() => ({ count: repairQA.mapping.totalPoints,
      added: repairQA.mapping.snapshot.repairPoints.length / 3, message: repairQA.mapping.message,
      draft: repairQA.mapping.visual.repairDraft.corners.length }));
    assert(state.count > 289); assert(state.added > 100); assert.equal(state.draft, 4);
    await page.screenshot({ path: process.env.REPAIR_SCREENSHOT || 'surface-repair-preview.png' });
    await page.getByRole('button', { name: '确认应用', exact: true }).click();
    await page.waitForFunction(() => !repairQA.mapping.busy && !repairQA.mapping.snapshot.preview);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await page.waitForFunction(() => !repairQA.mapping.busy && repairQA.mapping.totalPoints === 289);
    await page.getByLabel('地表修补方式', { exact: true }).click();
    await page.getByRole('option', { name: '四角曲面补全', exact: true }).click();
    await page.evaluate(() => repairQA.viewer.value.snapAxisView('z', 1));
    await page.getByRole('button', { name: '重新选取补全边界', exact: true }).click();
    await page.evaluate(() => repairQA.selectCloud([[-.6,-.6,-.03],[.6,-.6,.09],[.6,.6,.09],[-.6,.6,-.03]]));
    await page.locator('.repair-corner').nth(2).locator('input').nth(2).fill('0.15');
    await page.getByRole('button', { name: '预览修补（青色补点）', exact: true }).click();
    await page.waitForFunction(() => !repairQA.mapping.busy && repairQA.mapping.snapshot.preview);
    assert((await page.evaluate(() => repairQA.mapping.snapshot.repairPoints.length)) > 0);
    await page.getByRole('button', { name: '取消预览', exact: true }).click();
    await page.waitForFunction(() => !repairQA.mapping.busy && !repairQA.mapping.snapshot.preview);
    assert.equal(await page.getByLabel('主视图点云多边形裁剪区域').count(), 0);
    await page.getByRole('button', { name: '图层显示', exact: true }).click();
    await page.getByRole('button', { name: '点云处理', exact: true }).click();
    assert.equal(await page.locator('.repair-corner').count(), 4);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ...state, errors, undo: 'passed' }));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
