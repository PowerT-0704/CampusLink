'use strict';

const { BrowserWindow, dialog, session } = require('electron');
const { randomUUID } = require('node:crypto');
const { networkInterfaces } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const { defaultProfile } = require('./profiles.cjs');
const { readRuijieOverview } = require('./ruijie.cjs');
const { scanDevices } = require('./device-list.cjs');

const SELF_SERVICE = 'http://10.26.30.254:8080';
const DEVICE_ENTRY = '/selfservice/module/userself/web/portal_business_detail.jsf';
const DEVICE_LIST = '/selfservice/module/webcontent/web/portal_onlinedevice_list.jsf';
const portalOrigin = new URL(defaultProfile.homepage).origin;

function isSelfService(value, path) {
  try {
    const url = new URL(value);
    return url.origin === SELF_SERVICE && !url.username && !url.password &&
      (path ? url.pathname === path && !url.search && !url.hash : url.pathname.startsWith('/selfservice/'));
  } catch { return false; }
}

function entryFromPortal(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.replaceAll('&amp;', '&'), defaultProfile.homepage);
    if (!isSelfService(url) || url.pathname !== DEVICE_ENTRY || url.hash) return null;
    const parameters = url.searchParams;
    const allowed = ['channel', 'name', 'password', 'ip', 'callBack', 'index'];
    if (parameters.size !== allowed.length || allowed.some(field => parameters.getAll(field).length !== 1 || !parameters.get(field))) return null;
    if (parameters.get('index') !== '3' || parameters.get('callBack') !== 'portal_business_detail' ||
        parameters.get('ip') !== new URL(defaultProfile.homepage).hostname) return null;
    return url.href;
  } catch { return null; }
}

function physicalMac(address) {
  const matches = Object.values(networkInterfaces()).flat().filter(row => row && !row.internal && row.address === address);
  if (matches.length !== 1) return null;
  const value = matches[0].mac.replace(/[:-]/g, '').toLowerCase();
  return /^[0-9a-f]{12}$/.test(value) && value !== '000000000000' ? value : null;
}

class CampusDeviceWindow {
  constructor(service, parentWindow) {
    this.service = service;
    this.parentWindow = parentWindow;
    this.current = null;
    this.pending = false;
  }

  closeIfChanged(id) {
    const current = this.current;
    if (current && current.id !== id && !current.window.isDestroyed()) current.window.destroy();
  }

  async routeFor(id, scope) {
    const service = this.service;
    if (service.currentPortalOverview()?.id !== id || service.connection.status !== 'connected' || service.network.current?.signal !== scope.signal) {
      throw new Error('校园网会话已变化，请返回连接概览重新打开设备管理。');
    }
    const [portal, selfService] = await Promise.all([
      service.network.sourceRoute(scope, portalOrigin),
      service.network.sourceRoute(scope, SELF_SERVICE),
    ]);
    if (portal.localAddress !== selfService.localAddress || service.currentPortalOverview()?.id !== id) {
      throw new Error('认证门户与设备管理的有线或无线出口不一致，请检测网络后重试。');
    }
    return portal.localAddress;
  }

  async open(id) {
    const current = this.current;
    if (current?.id === id && !current.window.isDestroyed()) {
      await this.verify(current);
      current.window.show();
      current.window.focus();
      return current;
    }
    this.closeIfChanged(id);
    const scope = this.service.network?.current;
    if (!scope) throw new Error('请先连接并检测校园网。');
    const address = await this.routeFor(id, scope);
    let deviceEntry;
    const requester = this.service.network.requester(scope, defaultProfile, 4200);
    try {
      await readRuijieOverview(defaultProfile, requester, value => { deviceEntry = entryFromPortal(value); });
    } catch { /* The official entry can also be opened with its normal sign-in page. */ }
    if (address !== await this.routeFor(id, scope)) throw new Error('本机认证地址已变化，请重新打开设备管理。');

    const partition = session.fromPartition('campus-devices-' + randomUUID());
    const window = new BrowserWindow({
      title: '校园网设备管理',
      width: 900, height: 624, minWidth: 660, minHeight: 470,
      parent: this.parentWindow(), show: false, autoHideMenuBar: true,
      webPreferences: { session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
    });
    const manager = { id, window, scope, address };
    this.current = manager;

    const web = window.webContents;
    let routeCheck;
    web.setWindowOpenHandler(() => ({ action: 'deny' }));
    const blockNavigation = (event, url) => { if (!isSelfService(event.url ?? url)) event.preventDefault(); };
    web.on('will-frame-navigate', blockNavigation);
    web.on('will-redirect', blockNavigation);
    web.on('did-frame-finish-load', (_event, _isMainFrame, processId, routingId) => {
      const frame = this.deviceFrame(manager);
      if (frame?.processId === processId && frame.routingId === routingId) void this.inspect(manager).catch(() => {});
    });
    window.on('page-title-updated', event => event.preventDefault());
    partition.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
    partition.setPermissionCheckHandler(() => false);
    partition.on('will-download', event => event.preventDefault());
    partition.webRequest.onBeforeRequest((request, callback) => {
      if (!isSelfService(request.url)) { callback({ cancel: true }); return; }
      routeCheck ??= this.verify(manager).finally(() => { routeCheck = undefined; });
      void routeCheck.then(() => callback({}), () => callback({ cancel: true }));
    });
    const closeOnSwitch = () => { if (!window.isDestroyed()) window.destroy(); };
    scope.signal.addEventListener('abort', closeOnSwitch, { once: true });
    window.on('closed', () => {
      if (this.current === manager) this.current = null;
      scope.signal.removeEventListener('abort', closeOnSwitch);
      partition.webRequest.onBeforeRequest(null);
      void partition.clearStorageData().catch(() => {});
    });
    window.show();
    try {
      await partition.setProxy({ mode: 'direct' });
      await web.loadURL(deviceEntry ?? SELF_SERVICE + '/selfservice/');
    } catch (error) {
      // The self-service page may navigate itself to its sign-in page before
      // the initial load finishes. Keep the allowed navigation in this window.
      if (error.code === 'ERR_ABORTED' && !window.isDestroyed() && isSelfService(web.getURL())) return manager;
      if (!window.isDestroyed()) window.destroy();
      const code = typeof error.code === 'string' && /^ERR_[A-Z0-9_]+$/.test(error.code) ? '（' + error.code + '）' : '';
      throw new Error('无法打开校方设备管理页' + code + '，请检测校园网后重试。');
    }
    return manager;
  }

  async verify(manager) {
    if (this.current !== manager || manager.window.isDestroyed() || manager.address !== await this.routeFor(manager.id, manager.scope)) {
      throw new Error('本机认证地址或会话已变化，请重新打开设备管理。');
    }
  }

  deviceFrame(manager) {
    if (manager.window.isDestroyed()) return null;
    return manager.window.webContents.mainFrame.framesInSubtree.find(frame => !frame.detached && isSelfService(frame.url, DEVICE_LIST));
  }

  async inspect(manager, target = null, expected) {
    await this.verify(manager);
    const mac = physicalMac(manager.address);
    const frame = this.deviceFrame(manager);
    if (!frame || !mac) return null;
    const args = { origin: SELF_SERVICE, pathname: DEVICE_LIST, address: manager.address, mac, target, expected, markSelf: !target };
    return frame.executeJavaScript('(' + scanDevices.toString() + ')(' + JSON.stringify(args) + ')', Boolean(target));
  }

  async reread(manager) {
    await this.verify(manager);
    const frame = this.deviceFrame(manager);
    if (!frame) return null;
    const web = manager.window.webContents;
    const loaded = await new Promise(resolve => {
      const finish = result => {
        clearTimeout(timer);
        web.removeListener('did-frame-finish-load', onLoad);
        manager.scope.signal.removeEventListener('abort', abort);
        resolve(result);
      };
      const abort = () => finish(false);
      const onLoad = (_event, _isMainFrame, processId, routingId) => {
        const current = this.deviceFrame(manager);
        if (current?.processId === processId && current.routingId === routingId) finish(true);
      };
      const timer = setTimeout(abort, 5000);
      web.on('did-frame-finish-load', onLoad);
      manager.scope.signal.addEventListener('abort', abort, { once: true });
      if (!frame.reload()) abort();
    });
    return loaded ? this.inspect(manager).catch(() => null) : null;
  }

  async show(id, removeOthers = false) {
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof removeOthers !== 'boolean') throw new Error('设备管理请求无效。');
    if (this.pending) return { message: '设备管理正在处理上一次操作' };
    this.pending = true;
    try {
      const manager = await this.open(id);
      if (!removeOthers) return {};
      if (!this.deviceFrame(manager)) return { message: '请在设备管理窗口登录并打开在线设备列表，再点「下线其他设备」' };
      const visible = await this.inspect(manager).catch(() => null);
      if (!visible?.self) return { message: '请展开每台设备的上线时间，确认本机 IPv4 和 MAC 都能唯一匹配' };
      if (!visible.others.length) return { message: '当前只有本机在线' };
      const { response } = await dialog.showMessageBox(manager.window, {
        type: 'warning', buttons: ['取消', '下线其他设备'], defaultId: 0, cancelId: 0, noLink: true,
        title: '下线其他设备', message: '将尝试下线当前校园网账号的另外 ' + visible.others.length + ' 台设备',
        detail: '已核对本机 IPv4 ' + manager.address + ' 与网卡 MAC。本机会保留。校方页面如弹出确认，请核对并按提示操作。',
      });
      if (response !== 1) return {};

      const signature = list => [...list].sort().join('|');
      let expected = [...visible.others];
      let latest = await this.reread(manager).catch(() => null);
      let removed = 0;
      for (const target of visible.others) {
        if (latest?.self !== visible.self || signature(latest.others) !== signature(expected)) break;
        const clicked = await this.inspect(manager, target, [...expected].sort()).catch(() => null);
        if (!clicked?.clicked) break;
        const active = await wait(1000, true, { signal: manager.scope.signal }).catch(() => false);
        if (!active) break;
        latest = await this.reread(manager).catch(() => null);
        if (latest?.self !== visible.self || latest.others.includes(target)) break;
        removed++;
        expected = expected.filter(key => key !== target);
      }
      const total = visible.others.length;
      const message = removed === total ? '已下线 ' + removed + ' 台设备，本机仍在线' :
        '已确认下线 ' + removed + '/' + total + ' 台。因设备列表变化或操作未确认，已停止后续操作';
      return { refresh: true, message };
    } finally { this.pending = false; }
  }
}

module.exports = { CampusDeviceWindow, entryFromPortal };
