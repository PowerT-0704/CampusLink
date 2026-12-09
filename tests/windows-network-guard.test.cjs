'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { CampusNetwork } = require('../electron/campus-network.cjs');
const { CampusService, defaults } = require('../electron/service.cjs');
const { CampusError } = require('../electron/transport.cjs');
const { portalRequest } = require('../electron/portal-transport.cjs');

const campus = { networkId: '10000000-0000-4000-8000-000000000001', type: 'wired', label: '校园网', index: 1, addresses: ['192.0.2.11'] };
const wireless = { networkId: '10000000-0000-4000-8000-000000000002', type: 'wireless', label: '校园网', index: 2, addresses: ['192.0.2.12'] };
const hotspot = { ...wireless, networkId: '10000000-0000-4000-8000-000000000003' };
const portal = 'http://192.0.2.1/';
const otherPortal = 'http://192.0.2.2/';
const recordId = '10000000-0000-4000-8000-000000000010';
const profile = { id: defaults().profileId, homepage: portal };
const record = { id: recordId, networkId: campus.networkId, type: campus.type, profileId: profile.id, label: campus.label, portal };

function fixture(t, { stored = true, startup = true, decrypt = value => value.toString() } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'campuslink-guard-'));
  const file = path.join(directory, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1, profiles: [],
    settings: { ...defaults(), username: 'fixture', rememberPassword: true, autoConnect: startup },
    credential: { profileId: profile.id, username: 'fixture', encrypted: Buffer.from('local-secret').toString('base64') },
    ...(stored ? { networkPreferences: { mode: 'auto', records: [record] } } : {}),
  }));
  const driver = { ready: true, wireConnected: true, rows: [campus], route: async () => driver.rows[0] };
  const calls = [], delays = [], sent = [], timers = new Set();
  let online = false, failures = 0;
  const current = new CampusNetwork(driver, {
    resolve: async () => ({ address: '192.0.2.3' }),
    request: async (url, options) => { sent.push({ url, options }); return ''; },
  });
  const services = [];
  const create = (network = current, platform = process.platform) => {
    const service = new CampusService({
      directory, network, platform,
      safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: decrypt },
      setTimer: callback => { const timer = { callback }; timers.add(timer); return timer; },
      clearTimer: timer => timers.delete(timer),
      networkWait: async milliseconds => { delays.push(milliseconds); },
      operation: async (_profile, action, context) => {
        calls.push({ action, username: context.username, password: context.password });
        if (action === 'status' && failures > 0) { failures--; throw new CampusError('模拟超时', 'TIMEOUT'); }
        if (action === 'login') online = true;
        return { online, portalUrl: portal, message: '模拟校园网' };
      },
    });
    services.push(service);
    return service;
  };
  t.after(() => { for (const service of services) service.dispose(); fs.rmSync(directory, { recursive: true, force: true }); });
  return { create, driver, current, calls, delays, timers, sent, setOnline: value => { online = value; }, setFailures: value => { failures = value; } };
}

test('first-run preferences can be saved without credentials and restore on restart', t => {
  const f = fixture(t);
  const service = f.create();
  assert.throws(() => service.completeOnboarding({ skip: true, networkMode: 'invalid', reconnectIntervalSeconds: 3 }), /接入模式/);
  assert.throws(() => service.completeOnboarding({ skip: true, networkMode: 'wireless', reconnectIntervalSeconds: 2 }), /检测间隔/);
  assert.throws(() => service.completeOnboarding({ skip: true, appearance: 'invalid' }), /界面外观/);
  assert.equal(service.settings.appearance, 'liquid');
  const saved = service.completeOnboarding({ skip: true, networkMode: 'wireless', reconnectIntervalSeconds: 3, appearance: 'classic' });
  assert.equal(saved.settings.appearance, 'classic');
  assert.equal(saved.network.mode, 'wireless');
  assert.equal(saved.settings.reconnectIntervalSeconds, 3);
  assert.equal(saved.app.firstRun, false);
  assert.equal(saved.hasPassword, true);
  const restored = f.create();
  assert.equal(restored.snapshot().network.mode, 'wireless');
  assert.equal(restored.settings.reconnectIntervalSeconds, 3);
  assert.equal(restored.settings.appearance, 'classic');
});

test('foreground rechecks a remembered network after DHCP without resuming a paused guard', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setOnline(true);
  await service.initialize();
  service.setGuardPaused(true);
  f.driver.rows = [];
  await service.onNetworkChanged();
  assert.equal(service.snapshot().connection.awaitingConfirmation, true);

  const before = f.calls.length;
  await service.refreshForegroundStatus();
  assert.equal(f.calls.length, before, 'There is no portal request before the IPv4 route exists');
  f.driver.rows = [campus];
  await service.onNetworkChanged();
  const restored = service.snapshot();
  assert.equal(restored.connection.status, 'connected');
  assert.equal(restored.connection.reconnectPaused, true);
  assert.equal(restored.connection.monitoring, false);
  assert.equal(restored.sessionUsername, undefined);
  await Promise.all([service.refreshForegroundStatus(), service.refreshForegroundStatus()]);
  assert.deepEqual(f.calls.slice(before).map(call => call.action), ['status']);
  assert.equal(f.timers.size, 0);
});

test('foreground discards a late campus result and never queries the hotspot', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setOnline(true);
  await service.initialize();
  service.setGuardPaused(true);
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const operation = service.operation;
  service.operation = async (...args) => { entered(); await held; return operation(...args); };
  const verification = service.refreshForegroundStatus();
  await started;
  // A second focus event is coalesced; the first read cannot affect the new route.
  await service.refreshForegroundStatus();
  f.driver.wireConnected = false;
  f.driver.rows = [hotspot];
  await service.onNetworkChanged();
  release();
  await verification;
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(service.snapshot().connection.status, 'connected');
  assert.equal(service.snapshot().connection.awaitingConfirmation, undefined);
  assert.equal(service.snapshot().connection.recoveryPhase, undefined);
  assert.equal(f.calls.filter(call => call.action === 'status').length, 2);
  assert.equal(f.calls.filter(call => call.action === 'login').length, 0);
});

test('foreground drops a result if the portal route changes while the interface stays up', async t => {
  const f = fixture(t);
  const service = f.create();
  service.setGuardPaused(true);
  f.driver.rows = [campus, hotspot];
  service.operation = async () => {
    f.driver.route = async () => hotspot;
    await service.onNetworkChanged({ routeOnly: true });
    return { online: true, portalUrl: portal, message: '已失效的路由响应' };
  };
  const result = await service.refreshForegroundStatus();
  assert.notEqual(result.connection.status, 'connected');
  assert.equal(result.connection.reconnectPaused, true);
});

test('confirmed outage stays in recovery presentation until the guard finishes its login', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setOnline(true);
  await service.initialize();
  const snapshots = [];
  service.on('snapshot', snapshot => snapshots.push(snapshot.connection));
  f.setOnline(false);
  await service.runNetworkCheck();
  assert.ok(snapshots.some(value => value.status === 'idle' && value.recoveryPhase === 'reconnecting'));
  assert.equal(snapshots.some(value => value.status === 'idle' && !value.recoveryPhase), false);
  assert.equal(service.snapshot().connection.status, 'connected');
  assert.equal(service.snapshot().connection.recoveryPhase, undefined);
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'status', 'login']);
});

test('current account reuses an already online portal without saving or resuming the guard', async t => {
  const f = fixture(t);
  const service = f.create();
  service.setGuardPaused(true);
  const originalSettings = fs.readFileSync(service.file, 'utf8');
  service.operation = async (_profile, operation, context) => {
    assert.equal(operation, 'login');
    assert.equal(context.requireNewLogin, true);
    return { online: true, alreadyOnline: true, portalUrl: portal, message: '模拟门户已认证' };
  };
  const known = await service.connectAccount({ profileId: profile.id, username: 'fixture', acceptExisting: true });
  assert.equal(known.connection.status, 'connected');
  assert.equal(known.connection.reconnectPaused, true);
  assert.equal(known.sessionUsername, undefined);
  assert.doesNotMatch(known.connection.message, /切换账号/);
  assert.equal(fs.readFileSync(service.file, 'utf8'), originalSettings);
});

test('current account checks for an online portal even when the saved password cannot be read', async t => {
  const f = fixture(t, { decrypt: () => { throw new Error('mock storage failure'); } });
  const service = f.create();
  assert.equal(service.snapshot().hasPassword, false);
  service.setGuardPaused(true);
  f.setOnline(true);
  const result = await service.connectAccount({ profileId: profile.id, username: 'fixture', acceptExisting: true });
  assert.equal(result.connection.status, 'connected');
  assert.equal(result.connection.reconnectPaused, true);
  assert.equal(result.sessionUsername, undefined);
  assert.deepEqual(f.calls.map(call => call.action), ['status']);
});

test('enabling efficiency commits both window preferences together', t => {
  const f = fixture(t);
  const service = f.create();
  service.saveSettings({ minimizeToTray: false });
  const persist = service.persist;
  service.persist = () => { throw new Error('模拟保存失败'); };
  assert.throws(() => service.enableEfficiencyMode(), /模拟保存失败/);
  assert.equal(service.settings.efficiencyMode, false);
  assert.equal(service.settings.minimizeToTray, false);
  service.persist = persist;
  const saved = service.enableEfficiencyMode().settings;
  assert.equal(saved.efficiencyMode, true);
  assert.equal(saved.minimizeToTray, true);
  const restored = f.create().settings;
  assert.equal(restored.efficiencyMode, true);
  assert.equal(restored.minimizeToTray, true);
});

test('CDUTYB overview is requested on demand once per session and ignores results after switching networks', async t => {
  const f = fixture(t, { stored: false, startup: false });
  const service = f.create(f.current, 'win32');
  const requests = [];
  let release;
  let started;
  let waitOnSummary = false;
  let deviceCount = '3';
  f.current.request = async (url, options) => {
    assert.equal(options.captureDiagnostics, false);
    requests.push({ path: url.pathname, method: options.method });
    if (url.pathname === '/') {
      options.onResponse({ status: 302, location: '/eportal/success.jsp?userIndex=synthetic-session', setCookies: [] });
      return '';
    }
    if (url.pathname === '/eportal/success.jsp') return '<html>模拟已上线</html>';
    assert.equal(url.searchParams.get('method'), 'getOnlineUserInfo');
    assert.deepEqual([...new URLSearchParams(options.body)], [['userIndex', 'synthetic-session']]);
    if (waitOnSummary) await new Promise(resolve => { release = resolve; started(); });
    return JSON.stringify({
      result: 'SUCCESS', userName: '测试同学',
      ballInfo: JSON.stringify([{ id: 'onlinedevice', type: 'deviceNum', displayName: 'Online devices', value: deviceCount, url: 'http://example.invalid/?password=private' }]),
      password: 'synthetic-credential',
    });
  };
  f.setOnline(true);
  await service.checkStatus();
  assert.equal(requests.length, 0);
  const { portalSessionId } = service.snapshot();
  assert.ok(portalSessionId);
  const expected = { status: 'ready', name: '测试同学', deviceCount: 3, localAddress: campus.addresses[0] };
  assert.deepEqual(await Promise.all([service.getPortalOverview(portalSessionId, false), service.getPortalOverview(portalSessionId, false)]), [expected, expected]);
  assert.deepEqual(await service.getPortalOverview(portalSessionId, false), expected);
  assert.equal(requests.filter(call => call.method === 'POST').length, 1);
  assert.doesNotMatch(JSON.stringify(service.snapshot()), /测试同学|synthetic-session|synthetic-credential/);
  deviceCount = '暂无法读取';
  assert.deepEqual(await service.getPortalOverview(portalSessionId, true), { ...expected, deviceCount: null });
  deviceCount = '0';
  assert.deepEqual(await service.getPortalOverview(portalSessionId, true), { ...expected, deviceCount: 0 });

  waitOnSummary = true;
  const pending = new Promise(resolve => { started = resolve; });
  const reading = service.getPortalOverview(portalSessionId, true);
  await pending;
  f.driver.rows = [hotspot];
  f.driver.wireConnected = false;
  await service.onNetworkChanged();
  release();
  assert.equal(await reading, null);
  assert.equal(await service.getPortalOverview(portalSessionId, true), null);
  assert.equal(service.snapshot().portalSessionId, undefined);
});

test('unknown wireless networks probe once, without credentials, and parked startup does not issue login', async t => {
  const f = fixture(t, { stored: false });
  f.driver.wireConnected = false;
  f.driver.rows = [wireless];
  const service = f.create();
  await service.initialize();
  await service.onNetworkChanged();
  await service.runNetworkCheck();
  assert.deepEqual(f.calls, [{ action: 'status', username: '', password: undefined }]);
  assert.equal(service.snapshot().network.state, 'candidate');
  assert.equal(service.snapshot().network.canRemember, false);
  assert.equal(service.snapshot().connection.refreshing, false);
  assert.equal(f.timers.size, 0);
  f.driver.rows = [hotspot];
  await service.onNetworkChanged();
  await service.refreshStatus();
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(call => call.action === 'status' && !call.password));
});

test('manual online evidence can be remembered and restored, and forgetting pauses checks', async t => {
  const f = fixture(t, { stored: false, startup: false });
  const service = f.create();
  f.setOnline(true);
  await service.checkStatus();
  assert.equal(service.snapshot().network.canRemember, true);
  await service.rememberNetwork();
  assert.equal(service.snapshot().network.state, 'remembered');
  assert.equal(service.snapshot().network.records[0].type, 'wired');
  assert.equal(Object.hasOwn(service.snapshot().network.records[0], 'networkId'), false);
  service.dispose();
  const restarted = f.create(new CampusNetwork(f.driver));
  await restarted.initialize();
  assert.equal(restarted.snapshot().network.state, 'remembered');
  restarted.forgetNetwork(restarted.snapshot().network.records[0].id);
  const before = f.calls.length;
  await restarted.monitorTick();
  assert.equal(f.calls.length, before);
  assert.equal(restarted.snapshot().network.records.length, 0);
  assert.equal(restarted.snapshot().connection.monitoring, false);
});

test('a trusted wire performs two bounded reads after timeouts and just one login', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setFailures(2);
  await service.initialize();
  assert.deepEqual(f.delays, [1000, 3000]);
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'status', 'status', 'login']);
  assert.equal(service.snapshot().connection.status, 'connected');
  assert.equal(f.timers.size, 1);
});

test('startup continues after temporary portal redirects on the same route', async t => {
  const f = fixture(t);
  const service = f.create();
  service.saveSettings({ autoReconnect: false });
  const operation = service.operation;
  let unavailable = 3;
  service.operation = async (profile, action, context) => {
    if (action === 'status' && unavailable > 0) {
      unavailable--;
      throw new CampusError('temporary redirect', 'PORTAL_REDIRECT');
    }
    return operation(profile, action, context);
  };
  await service.initialize();
  assert.deepEqual(f.delays, [1000, 3000]);
  assert.equal(service.networkStartup, true);
  assert.equal(f.calls.length, 0);
  assert.equal(f.timers.size, 1);
  await service.onNetworkChanged({ routeOnly: true });
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'login']);
  assert.equal(service.networkStartup, false);
  await service.onNetworkChanged({ routeOnly: true });
  assert.equal(f.calls.filter(call => call.action === 'login').length, 1);
});

test('a changed portal requires manual confirmation even after a readiness event', async t => {
  const f = fixture(t);
  const service = f.create();
  const operation = service.operation;
  service.operation = async () => { throw new CampusError('destination changed', 'NETWORK_PORTAL_CHANGED'); };
  await service.initialize();
  assert.match(service.snapshot().connection.message, /重新记住/);
  assert.deepEqual(f.delays, []);
  assert.equal(f.timers.size, 0);
  service.operation = operation;
  await service.onNetworkChanged({ routeOnly: true });
  assert.equal(f.calls.length, 0);
  await service.checkStatus();
  assert.equal(f.calls.filter(call => call.action === 'login').length, 0);
});

test('another account saves only after authentication and leaves the startup account assigned', async t => {
  const f = fixture(t);
  const service = f.create();
  const operation = service.operation;
  service.operation = async (profile, action, context) => {
    if (action === 'login' && context.username === 'reject') throw new CampusError('invalid login', 'AUTH_REJECTED');
    if (action === 'logout') f.setOnline(false);
    return operation(profile, action, context);
  };
  const initial = fs.readFileSync(service.file, 'utf8');
  const refused = await service.connectAccount({ profileId: profile.id, username: 'reject', password: 'reject-password', rememberPassword: true });
  assert.equal(refused.connection.status, 'error');
  assert.equal(fs.readFileSync(service.file, 'utf8'), initial);
  const connected = await service.connectAccount({ profileId: profile.id, username: 'other', password: 'other-password', rememberPassword: true });
  assert.equal(connected.sessionUsername, 'other');
  assert.equal(connected.settings.username, 'fixture');
  assert.equal(connected.settings.autoConnect, true);
  assert.equal(connected.selectedAccount.credentialStatus.storage, 'encrypted');
  assert.equal(JSON.stringify(connected).includes('other-password'), false);
  const disk = JSON.parse(fs.readFileSync(service.file, 'utf8'));
  assert.equal(disk.credential.username, 'fixture');
  assert.equal(disk.savedAccounts[0].username, 'other');
  assert.equal(JSON.stringify(disk).includes('other-password'), false);
  await assert.rejects(service.connectAccount({ profileId: profile.id, username: 'fixture' }), /注销/);
  const switched = await service.connectAccount({ profileId: profile.id, username: 'fixture', replace: true });
  assert.equal(switched.sessionUsername, 'fixture');
  assert.equal(f.calls.filter(call => call.action === 'logout').length, 1);
  service.setStartupAccount('other');
  assert.equal(service.snapshot().sessionUsername, 'fixture');
  assert.equal(service.snapshot().settings.username, 'other');
  const restored = f.create();
  f.setOnline(false);
  await restored.initialize();
  assert.equal(f.calls.filter(call => call.action === 'login').at(-1).username, 'other');
  assert.equal(restored.snapshot().savedAccounts.length, 2);
});

test('a failed credential write retains the old default and can be retried without another login', async t => {
  const f = fixture(t);
  const service = f.create();
  const persist = service.persist;
  service.persist = () => { throw new Error('simulated write failure'); };
  const result = await service.connectAccount({ profileId: profile.id, username: 'temporary', password: 'temporary-password', rememberPassword: true });
  assert.equal(result.connection.status, 'connected');
  assert.equal(result.selectedAccount.credentialStatus.needsRetry, true);
  assert.equal(result.settings.username, 'fixture');
  assert.equal(result.savedAccounts.length, 1);
  service.persist = persist;
  const saved = service.retryAccountSave();
  assert.equal(saved.selectedAccount.credentialStatus.storage, 'encrypted');
  assert.equal(saved.selectedAccount.credentialStatus.needsRetry, false);
  assert.equal(saved.settings.username, 'fixture');
  assert.equal(f.calls.filter(call => call.action === 'login').length, 1);
});

test('an unavailable wire makes no requests until Windows reports it ready, even with the same IP', async t => {
  const f = fixture(t);
  const service = f.create();
  f.driver.rows = [];
  await service.initialize();
  assert.equal(f.calls.length, 0);
  f.driver.rows = [campus];
  await service.onNetworkChanged();
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'login']);
  f.driver.rows = [];
  await service.onNetworkChanged();
  const before = f.calls.length;
  await service.monitorTick();
  assert.equal(f.calls.length, before);
  f.setOnline(false);
  f.driver.rows = [campus];
  await service.onNetworkChanged();
  assert.deepEqual(f.calls.slice(before).map(call => call.action), ['status', 'login']);
});

test('changing networks mid-read blocks the old identity and processes the pending event', async t => {
  const f = fixture(t);
  const service = f.create();
  let release;
  let started;
  const checking = new Promise(resolve => { started = resolve; });
  const deferred = new Promise(resolve => { release = resolve; });
  const operation = service.operation;
  let first = true;
  service.operation = async (...args) => {
    if (first) { first = false; started(); await deferred; }
    return operation(...args);
  };
  const startup = service.initialize();
  await checking;
  f.driver.wireConnected = false;
  f.driver.rows = [hotspot];
  await service.onNetworkChanged();
  release();
  await startup;
  for (let index = 0; index < 10 && f.calls.length < 2; index++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'status']);
  assert.equal(f.calls[1].username, '');
  assert.equal(service.snapshot().network.state, 'candidate');
});

test('physical routes and explicit mode take priority over friendly network names and saved IDs alone', async t => {
  const f = fixture(t);
  const wifiRecord = { ...record, networkId: wireless.networkId, type: 'wireless', portal: otherPortal };
  const records = [wifiRecord, record];
  f.driver.rows = [wireless, campus];
  f.driver.route = async address => address === '192.0.2.2' ? wireless : campus;
  const auto = await f.current.open(profile, {}, { mode: 'auto', records }, { trustedOnly: true });
  assert.equal(auto.adapter.type, 'wired');
  assert.equal(await f.current.open(profile, {}, { mode: 'wireless', records }, { trustedOnly: true }), null);
  f.driver.wireConnected = false;
  const wifi = await f.current.open(profile, {}, { mode: 'wireless', records }, { trustedOnly: true });
  assert.equal(wifi.adapter.type, 'wireless');
  f.driver.wireConnected = true;
  f.driver.route = async () => hotspot;
  assert.equal(await f.current.open(profile, {}, { mode: 'auto', records }, { trustedOnly: true }), null);
  await assert.rejects(auto.request(portal, { method: 'POST' }, 1000), { code: 'NETWORK_ROUTE_UNAVAILABLE' });
  await assert.rejects(auto.request(otherPortal, { method: 'POST' }, 1000), { code: 'NETWORK_PORTAL_CHANGED' });
  assert.equal(f.sent.length, 0);
});

test('scope invalidation during retry backoff or manual guard pause prevents a later login', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setFailures(1);
  service.networkWait = async () => service.setGuardPaused(true);
  await service.initialize();
  assert.deepEqual(f.calls.map(call => call.action), ['status']);
  assert.equal(service.snapshot().connection.reconnectPaused, true);
  assert.equal(f.timers.size, 0);
});

test('a non-campus response stays paused without repeat checks', async t => {
  const f = fixture(t, { stored: false });
  f.driver.wireConnected = false;
  f.driver.rows = [hotspot];
  const service = f.create();
  let reads = 0;
  service.operation = async () => { reads++; throw new CampusError('公共网络页面', 'UNKNOWN_RESPONSE'); };
  await service.initialize();
  await service.onNetworkChanged({ routeOnly: true });
  await service.onNetworkChanged();
  await service.monitorTick();
  assert.equal(reads, 1);
  assert.equal(service.snapshot().network.state, 'paused');
  assert.equal(service.snapshot().connection.refreshing, false);
  assert.equal(f.timers.size, 0);
});

test('Wi-Fi roaming with the same Windows network identity keeps the record', async t => {
  const f = fixture(t);
  f.driver.wireConnected = false;
  f.driver.rows = [wireless];
  f.setOnline(true);
  const service = f.create();
  service.networkPreferences.records = [{ ...record, networkId: wireless.networkId, type: 'wireless' }];
  await service.initialize();
  f.driver.rows = [{ ...wireless, addresses: ['192.0.2.19'] }];
  await service.onNetworkChanged();
  assert.equal(service.snapshot().network.state, 'remembered');
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'status']);
});

test('a cable awaiting DHCP blocks the recorded Wi-Fi route before any portal request', async t => {
  const f = fixture(t);
  f.driver.rows = [wireless];
  const service = f.create();
  service.networkPreferences.records.push({ ...record, id: wireless.networkId, networkId: wireless.networkId, type: 'wireless' });
  await service.initialize();
  await service.refreshStatus();
  await service.monitorTick();
  await assert.rejects(service.checkStatus(), { code: 'NETWORK_ROUTE_UNAVAILABLE' });
  await assert.rejects(service.connect({}), { code: 'NETWORK_ROUTE_UNAVAILABLE' });
  assert.equal(f.calls.length, 0);
  assert.equal(service.snapshot().network.state, 'wired-route');
  assert.equal(f.sent.length, 0);

  f.driver.rows = [wireless, campus];
  await service.onNetworkChanged();
  assert.equal(f.calls.length, 0, 'A Wi-Fi system route keeps a ready Ethernet blocked');
  assert.equal(service.snapshot().network.state, 'wired-route');
  f.driver.route = async () => null;
  await service.onNetworkChanged({ routeOnly: true });
  assert.equal(f.calls.length, 0, 'A VPN route has no eligible adapter');
  await service.disconnect();
  assert.equal(f.calls.length, 0, 'Logout uses the same route gate');
  assert.equal(service.snapshot().connection.message, '等待有线认证路由。');
});

test('ready unremembered Ethernet directly reports old status without starting automatic authentication', async t => {
  const f = fixture(t, { stored: false });
  const service = f.create();
  f.setOnline(true);
  await service.initialize();
  await service.onNetworkChanged({ routeOnly: true });
  f.driver.rows = [];
  await service.onNetworkChanged();
  f.driver.rows = [campus];
  await service.onNetworkChanged();
  assert.deepEqual(f.calls, [{ action: 'status', username: '', password: undefined }]);
  assert.equal(service.snapshot().network.state, 'wired');
  assert.equal(service.snapshot().network.canRemember, false);
  assert.equal(f.timers.size, 0);
  await service.checkStatus();
  assert.equal(service.snapshot().connection.status, 'connected');
  assert.equal(service.snapshot().network.canRemember, true);

  f.driver.wireConnected = false;
  f.driver.rows = [];
  await service.onNetworkChanged();
  f.driver.wireConnected = true;
  f.driver.rows = [campus];
  f.setOnline(false);
  await service.onNetworkChanged();
  assert.equal(f.calls.length, 3, 'Replugging on the same IP allows one new status read');
  assert.equal(service.snapshot().connection.status, 'idle');
  assert.ok(f.calls.every(call => call.action === 'status' && !call.password));
  await service.connect({});
  assert.equal(f.calls.at(-1).action, 'login', 'Manual login uses the wired profile without a record');
});

test('a Wi-Fi association change leaves an in-use wired scope and timer intact', async t => {
  const f = fixture(t, { startup: false });
  f.driver.rows = [campus, wireless];
  f.setOnline(true);
  const service = f.create();
  await service.initialize();
  const scope = f.current.current;
  const timer = [...f.timers][0];
  f.driver.rows = [campus, hotspot];
  await service.onNetworkChanged();
  await service.onNetworkChanged({ routeOnly: true });
  assert.equal(f.current.current, scope);
  assert.equal(scope.signal.aborted, false);
  assert.deepEqual([...f.timers], [timer]);
  assert.equal(service.snapshot().connection.status, 'connected');
  assert.equal(f.calls.length, 1);
});

test('inserting a cable cancels a Wi-Fi portal read before DHCP and waits for Ethernet', async t => {
  const f = fixture(t, { stored: false });
  const service = f.create();
  f.driver.wireConnected = false;
  f.driver.rows = [wireless];
  let began;
  const started = new Promise(resolve => { began = resolve; });
  const requests = [];
  f.current.request = async (url, options) => {
    requests.push(options);
    if (options.localAddress === wireless.addresses[0]) {
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new CampusError('changed', 'NETWORK_CHANGED')), { once: true });
        began();
      });
    }
    return '';
  };
  service.operation = async (_profile, action, context) => {
    assert.equal(action, 'status');
    await context.networkRequester(portal, {}, 2000);
    return { online: true, portalUrl: portal };
  };
  const startup = service.initialize();
  await started;
  f.driver.wireConnected = true;
  await service.onNetworkChanged();
  await startup;
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(service.snapshot().network.state, 'wired-route');
  assert.equal(service.snapshot().connection.status, 'idle');
  f.driver.rows = [campus, wireless];
  await service.onNetworkChanged();
  await service.onNetworkChanged({ routeOnly: true });
  assert.deepEqual(requests.map(request => request.localAddress), [wireless.addresses[0], campus.addresses[0]]);
  assert.equal(service.snapshot().connection.status, 'connected');
});

test('unplugging during retry aborts wired backoff and resumes wireless discovery', async t => {
  const f = fixture(t);
  const service = f.create();
  f.setFailures(1);
  let began;
  const waiting = new Promise(resolve => { began = resolve; });
  service.networkWait = (milliseconds, _value, { signal }) => new Promise((resolve, reject) => {
    f.delays.push(milliseconds);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    began();
  });
  const startup = service.initialize();
  await waiting;
  f.driver.wireConnected = false;
  f.driver.rows = [wireless];
  await service.onNetworkChanged();
  await startup;
  for (let attempts = 0; attempts < 10 && f.calls.length < 2; attempts++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.delays, [1000]);
  assert.deepEqual(f.calls.map(call => call.action), ['status', 'status']);
  assert.equal(f.calls[1].username, '');
  assert.equal(service.snapshot().network.state, 'candidate');
});

test('explicit modes and unknown observer state fail closed and recover on a valid link', async t => {
  const f = fixture(t, { stored: false });
  const service = f.create();
  f.driver.wireConnected = null;
  await service.initialize();
  assert.equal(service.snapshot().network.state, 'unavailable');
  await assert.rejects(service.checkStatus(), /等待 Windows/);
  await assert.rejects(service.connect({}), /等待 Windows/);
  assert.equal(f.calls.length, 0);
  f.driver.wireConnected = true;
  f.driver.rows = [campus, wireless];
  service.setNetworkMode('wireless');
  assert.equal(service.snapshot().network.state, 'wireless-blocked');
  await assert.rejects(service.checkStatus(), /请拔下网线/);
  f.driver.wireConnected = false;
  f.driver.rows = [wireless];
  service.setNetworkMode('wired');
  assert.equal(service.snapshot().network.state, 'wired-required');
  assert.equal(f.calls.length, 0);
  service.setNetworkMode('auto');
  for (let attempts = 0; attempts < 10 && f.calls.length === 0; attempts++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.snapshot().network.state, 'candidate');
  assert.deepEqual(f.calls.map(call => call.action), ['status']);
});

test('a bound portal request uses the pinned address and can be canceled in flight', async t => {
  let notify;
  const seen = new Promise(resolve => { notify = resolve; });
  const server = http.createServer(req => notify(req.socket.remoteAddress));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const scope = new AbortController();
  const request = portalRequest('http://campus-fixture.invalid:' + server.address().port, {
    localAddress: '127.0.0.1', destination: '127.0.0.1', signal: scope.signal,
  }, 1000);
  assert.equal(await seen, '127.0.0.1');
  scope.abort();
  await assert.rejects(request, { code: 'NETWORK_CHANGED' });
});
