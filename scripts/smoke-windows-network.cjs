'use strict';

const { _electron: electron, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { WindowsNetworkObserver } = require('../electron/windows-network.cjs');

async function run() {
  const root = path.resolve(__dirname, '..');
  const observer = new WindowsNetworkObserver(path.join(root, 'dist', 'CampusLink.NetworkObserver.exe'));
  const ready = once(observer, 'change', { signal: AbortSignal.timeout(5000) });
  observer.start();
  let address;
  try {
    await ready;
    while (!observer.ready) await once(observer, 'change', { signal: AbortSignal.timeout(5000) });
    assert.equal(observer.wireConnected, true, 'Physical Ethernet link must be reported separately from the ready address rows');
    for (const row of observer.rows) {
      const candidate = row.addresses[0];
      if ((await observer.route(candidate))?.index === row.index && row.type === 'wired') { address = candidate; break; }
    }
  } finally { observer.stop(); }
  assert.ok(address, 'The integration smoke needs one connected physical Ethernet adapter');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-network-desktop-'));
  let reads = 0;
  let lastReadAt = 0;
  let actions = 0;
  let online = true;
  let loginAt = 0;
  let logouts = 0;
  let allowLogin = false;
  const server = http.createServer((request, response) => {
    if (request.socket.remoteAddress !== address) { request.socket.destroy(); return; }
    if (request.url === '/api/status') { reads++; lastReadAt = performance.now(); response.end(JSON.stringify({ online })); return; }
    if (request.url === '/api/logout' && request.method === 'POST') {
      logouts++;
      online = false;
      response.end(JSON.stringify({ success: true }));
      return;
    }
    actions++;
    if (request.url === '/api/login' && request.method === 'POST' && allowLogin) {
      online = true;
      loginAt = performance.now();
      response.end(JSON.stringify({ success: true }));
      return;
    }
    response.writeHead(405).end();
  });
  await new Promise(resolve => server.listen(0, address, resolve));
  const localOrigin = 'http://' + address + ':' + server.address().port;
  const profile = JSON.parse(fs.readFileSync(path.join(root, 'examples/custom-campus.example.json'), 'utf8'));
  profile.id = 'windows-network-smoke';
  profile.name = 'Windows 校园网模拟方案';
  profile.homepage = localOrigin + '/';
  for (const operation of Object.values(profile.operations)) operation.url = operation.url.replace('https://campus.example.invalid', localOrigin);
  const { defaults } = require('../electron/service.cjs');
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify({
    version: 1,
    settings: { ...defaults(), profileId: profile.id, parameters: { operator: 'campus' } },
    profiles: [profile], credential: null, onboardingComplete: false,
  }));
  const env = { ...process.env, CAMPUS_LINK_DATA_DIR: directory };
  delete env.CAMPUS_LINK_TEST_LEGACY_NETWORK;
  delete env.CAMPUS_LINK_LEGACY_DATA_DIR;
  delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  const open = async (firstRun = false) => {
    app = await electron.launch({ args: [root], cwd: root, env });
    const page = await app.firstWindow();
    if (firstRun) {
      const welcome = page.getByRole('dialog', { name: '欢迎使用 · 岚连' });
      const picker = welcome.getByRole('radiogroup', { name: '校园网接入模式' });
      const automatic = picker.getByRole('radio', { name: '自动识别', exact: true });
      await expect(automatic).toBeChecked();
      await automatic.focus();
      await automatic.press('ArrowRight');
      await expect(picker.getByRole('radio', { name: '仅有线', exact: true })).toBeChecked();
      await automatic.check();
      await welcome.getByRole('radio', { name: '经典', exact: true }).check();
      await welcome.getByLabel('断连检测间隔（秒）').fill('3');
      await welcome.getByRole('button', { name: '稍后填写账号', exact: true }).click();
      await expect(welcome).not.toBeVisible();
    }
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    return page;
  };
  const windowState = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => ({
    id: window.id, visible: window.isVisible(), minimized: window.isMinimized(),
  })));
  const reopen = async () => {
    // Exercise the same handler used by the tray and repeated launches.
    await app.evaluate(({ app }) => { app.emit('second-instance'); app.emit('activate'); });
    await expect.poll(async () => (await windowState()).filter(window => window.visible && !window.minimized).length).toBe(1);
    assert.equal((await windowState()).length, 1);
    return app.firstWindow();
  };
  try {
    let page = await open(true);
    await expect(page.getByLabel('检测间隔（秒）', { exact: true })).toHaveValue('3');
    await expect(page.getByRole('radio', { name: '自动识别', exact: true })).toBeChecked();
    await expect(page.getByText(/当前使用有线网络/).first()).toBeVisible();
    assert.equal(reads, 1);
    await expect(page.getByRole('button', { name: '记住此校园网' })).toHaveCount(0);
    await page.getByRole('button', { name: '连接概览', exact: true }).click();
    await expect(page.locator('.banner-meta')).toContainText('有线网络已接入');
    await page.getByRole('button', { name: '检测网络', exact: true }).click();
    await expect(page.getByRole('button', { name: '记住此校园网' })).toBeVisible();
    await page.getByRole('button', { name: '记住此校园网' }).click();
    await expect(page.getByText('已记住此校园网', { exact: true })).toBeVisible();
    await app.close();
    app = null;

    const beforeRestart = reads;
    page = await open();
    await expect.poll(() => reads).toBeGreaterThan(beforeRestart);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'classic');
    await expect(page.getByText(/已记住校园网/).first()).toBeVisible();
    const mode = page.getByRole('radiogroup', { name: '校园网接入模式' });
    const beforeWireless = reads;
    await mode.getByRole('radio', { name: '仅无线', exact: true }).click();
    await expect(mode.getByRole('radio', { name: '仅无线', exact: true })).toBeChecked();
    await expect(page.getByText(/请拔下网线后使用仅无线模式/).first()).toBeVisible();
    assert.equal(reads, beforeWireless);
    const profileWhileWaiting = await page.evaluate(async ({ builtin, mock }) => {
      const switched = await window.campus.saveSettings({ profileId: builtin });
      await window.campus.saveSettings({ profileId: mock });
      return switched.settings.profileId;
    }, { builtin: defaults().profileId, mock: profile.id });
    assert.equal(profileWhileWaiting, defaults().profileId);
    assert.equal(reads, beforeWireless);
    const readyForAuto = performance.now();
    await mode.getByRole('radio', { name: '自动识别', exact: true }).click();
    await expect(mode.getByRole('radio', { name: '自动识别', exact: true })).toBeChecked();
    await expect.poll(() => reads).toBeGreaterThan(beforeWireless);
    const firstReadDelay = Math.round(lastReadAt - readyForAuto);
    await expect(page.getByText(/已记住校园网/).first()).toBeVisible();
    assert.equal(actions, 0, 'Remembering networks and inspecting the route never posts credentials');
    const efficiency = () => page.getByRole('switch', { name: '效率模式', exact: true });
    const close = () => page.evaluate(() => {
      // A released renderer cannot acknowledge a Playwright mouse action.
      const button = document.querySelector('.window-close');
      setTimeout(() => button.click(), 25);
    });
    const initial = (await windowState())[0].id;
    await expect(efficiency()).toHaveAttribute('aria-checked', 'false');
    await close();
    await expect.poll(windowState).toEqual([{ id: initial, visible: false, minimized: false }]);
    page = await reopen();
    const gotoHome = () => page.getByRole('button', { name: '连接概览', exact: true }).click();
    const gotoSettings = () => page.getByRole('button', { name: '应用设置', exact: true }).click();
    const respondToEfficiencyPrompt = response => app.evaluate(({ dialog }, selectedButton) => {
      dialog.showMessageBox = async (_window, options) => {
        global.efficiencyPrompt = { buttons: options.buttons, detail: options.detail };
        return { response: selectedButton };
      };
    }, response);
    await page.evaluate(() => window.campus.saveSettings({ minimizeToTray: false }));
    await gotoHome();
    await respondToEfficiencyPrompt(0);
    await efficiency().click();
    await expect.poll(() => app.evaluate(() => global.efficiencyPrompt?.detail)).toMatch(/关闭时最小化到托盘/);
    await expect(efficiency()).toHaveAttribute('aria-checked', 'false');
    assert.equal((await page.evaluate(() => window.campus.getSnapshot())).settings.minimizeToTray, false);
    assert.deepEqual(await windowState(), [{ id: initial, visible: true, minimized: false }]);
    await gotoSettings();
    await page.getByLabel('检测间隔（秒）', { exact: true }).fill('11');
    await gotoHome();
    await respondToEfficiencyPrompt(1);
    await efficiency().click();
    await expect.poll(windowState).toEqual([{ id: initial, visible: false, minimized: false }]);
    page = await reopen();
    await expect(efficiency()).toHaveAttribute('aria-checked', 'true');
    assert.equal((await page.evaluate(() => window.campus.getSnapshot())).settings.minimizeToTray, true);
    await page.getByRole('button', { name: '最小化', exact: true }).click();
    await expect.poll(async () => (await windowState())[0]?.minimized).toBe(true);
    page = await reopen();
    assert.equal((await windowState())[0].id, initial);
    await gotoSettings();
    const interval = page.getByLabel('检测间隔（秒）', { exact: true });
    await expect(interval).toHaveValue('11');
    await close();
    await expect.poll(windowState).toEqual([{ id: initial, visible: false, minimized: false }]);
    page = await reopen();
    await expect(interval).toHaveValue('11');
    await interval.fill('5');
    await page.getByRole('button', { name: '保存间隔', exact: true }).click();
    await expect(page.getByRole('button', { name: '保存间隔', exact: true })).toBeDisabled();

    await page.getByRole('button', { name: '管理账号密码', exact: true }).click();
    const manager = page.getByRole('dialog', { name: '管理账号与密码' });
    await manager.getByLabel('登录密码', { exact: true }).fill('isolated-draft');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(windowState).toEqual([{ id: initial, visible: false, minimized: false }]);
    page = await reopen();
    await expect(manager.getByLabel('登录密码', { exact: true })).toHaveValue('isolated-draft');
    await manager.getByRole('button', { name: '取消', exact: true }).click();

    await page.getByRole('button', { name: '管理账号密码', exact: true }).click();
    await manager.getByLabel('校园网账号', { exact: true }).fill('isolated-memory-test');
    await manager.getByLabel('登录密码', { exact: true }).fill('synthetic-local-password');
    await manager.getByRole('checkbox', { name: /记住密码/ }).check();
    await manager.getByRole('button', { name: '保存账号密码', exact: true }).click();
    await expect(manager).not.toBeVisible();
    await gotoHome();
    await efficiency().click();
    await expect(efficiency()).toHaveAttribute('aria-checked', 'false');
    assert.deepEqual(await windowState(), [{ id: initial, visible: true, minimized: false }]);
    await page.evaluate(() => {
      const toggle = document.querySelector('.quick-efficiency [role="switch"]');
      setTimeout(() => toggle.click(), 25);
    });
    await expect.poll(windowState).toEqual([]);
    assert.equal(page.isClosed(), true);
    const firstBackgroundRead = reads;
    const offlineAt = performance.now();
    allowLogin = true;
    online = false;
    await expect.poll(() => actions, { timeout: 12000 }).toBe(1);
    await expect.poll(() => reads, { timeout: 12000 }).toBeGreaterThan(firstBackgroundRead + 1);
    assert.equal(online, true);
    assert.equal(actions, 1);
    assert.equal((await windowState()).length, 0);

    page = await reopen();
    assert.notEqual((await windowState())[0].id, initial);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'classic');
    await expect(page.getByText('已登录校园网', { exact: true }).first()).toBeVisible();
    await page.evaluate(() => window.campus.setAppearance('liquid'));
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'liquid');
    await page.getByRole('button', { name: '注销校园网', exact: true }).click();
    await expect(page.getByRole('button', { name: '连接校园网', exact: true })).toBeEnabled();
    assert.equal(logouts, 1);
    await close();
    await expect.poll(windowState).toEqual([]);
    const beforeForeground = reads;
    online = true;
    page = await reopen();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'liquid');
    await expect(page.getByRole('heading', { name: '已登录校园网', exact: true })).toBeVisible();
    const restored = await page.evaluate(() => window.campus.getSnapshot());
    assert.equal(restored.connection.reconnectPaused, true);
    assert.equal(restored.connection.monitoring, false);
    assert.equal(reads, beforeForeground + 1);
    assert.equal(actions, 1);
    await app.close();
    app = null;

    page = await open();
    await expect(efficiency()).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /移除校园网记录/ }).click();
    await expect(page.getByRole('button', { name: /移除校园网记录/ })).toHaveCount(0);
    assert.equal(actions, 1);
    console.log('Windows network and efficiency smoke passed. Ready mock route to first read: ' + firstReadDelay +
      ' ms. Guard authenticated without a window after ' + Math.round(loginAt - offlineAt) + ' ms (5 s interval).');
  } finally {
    await app?.close().catch(() => {});
    await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exit(1); });
