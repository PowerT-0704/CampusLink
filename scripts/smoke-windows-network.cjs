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
  const server = http.createServer((request, response) => {
    if (request.socket.remoteAddress !== address) { request.socket.destroy(); return; }
    if (request.url === '/api/status') { reads++; lastReadAt = performance.now(); response.end(JSON.stringify({ online: true })); return; }
    actions++;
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
    profiles: [profile], credential: null, onboardingComplete: true,
  }));
  const env = { ...process.env, CAMPUS_LINK_DATA_DIR: directory };
  delete env.CAMPUS_LINK_TEST_LEGACY_NETWORK;
  delete env.CAMPUS_LINK_LEGACY_DATA_DIR;
  delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  const open = async () => {
    app = await electron.launch({ args: [root], cwd: root, env });
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    return page;
  };
  try {
    let page = await open();
    await expect(page.getByLabel('校园网接入模式')).toHaveValue('auto');
    await expect(page.getByText(/当前使用有线网络/).first()).toBeVisible();
    assert.equal(reads, 1);
    await expect(page.getByRole('button', { name: '记住此校园网' })).toHaveCount(0);
    await page.getByRole('button', { name: '连接概览', exact: true }).click();
    await expect(page.locator('.banner-meta')).toContainText('有线网络已接入');
    await page.getByRole('button', { name: '检测网络', exact: true }).click();
    await expect(page.getByRole('button', { name: '记住此校园网' })).toBeVisible();
    await page.getByRole('button', { name: '记住此校园网' }).click();
    await expect(page.getByText('已记住此校园网。')).toBeVisible();
    await app.close();
    app = null;

    const beforeRestart = reads;
    page = await open();
    await expect.poll(() => reads).toBeGreaterThan(beforeRestart);
    await expect(page.getByText(/已记住校园网/).first()).toBeVisible();
    const mode = page.getByLabel('校园网接入模式');
    const beforeWireless = reads;
    await mode.selectOption('wireless');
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
    await mode.selectOption('auto');
    await expect.poll(() => reads).toBeGreaterThan(beforeWireless);
    const firstReadDelay = Math.round(lastReadAt - readyForAuto);
    await expect(page.getByText(/已记住校园网/).first()).toBeVisible();
    await page.getByRole('button', { name: /移除校园网记录/ }).click();
    await expect(page.getByRole('button', { name: /移除校园网记录/ })).toHaveCount(0);
    assert.equal(actions, 0, 'Remembering networks and inspecting the route never posts credentials');
    console.log('Windows network smoke passed: reported cable, physical route, single wired status read, explicit remembrance, restart, access mode, and removal. Ready mock route to first read: ' + firstReadDelay + ' ms.');
  } finally {
    await app?.close().catch(() => {});
    await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exit(1); });
