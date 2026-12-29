'use strict';

const { lookup } = require('node:dns/promises');
const { isIPv4 } = require('node:net');
const { randomUUID } = require('node:crypto');
const { CampusError } = require('../../../electron/transport.cjs');
const { portalRequest } = require('../../../electron/portal-transport.cjs');
const { defaultProfile, safeUrl } = require('../../../electron/profiles.cjs');
const { isNetworkId, types } = require('./windows-network.cjs');

const modes = ['auto', ...types];
const wifiBehaviors = ['authenticate', 'join'];
const campusSsid = 'CDUTYB-WEB';
const isCampusWifi = (profile, row) => profile === defaultProfile && row?.type === 'wireless' && row.label === campusSsid;
const labels = { wired: '有线', wireless: '无线' };
const MAX_RECORDS = 32;
const waitMessages = {
  unavailable: '等待 Windows 确认网线接入状态。',
  'wired-route': '等待有线认证路由。',
  'wired-required': '等待接入有线网络。',
  'wireless-blocked': '请拔下网线后使用仅无线模式。',
  paused: '未找到能到达认证门户的无线网口。',
};
const emptyPreferences = () => ({ mode: 'auto', wifiBehavior: 'authenticate', records: [] });
const keyOf = item => item.networkId + ':' + item.type;
const sameAdapter = (left, right) => Boolean(left && right && keyOf(left) === keyOf(right) && left.index === right.index);
const changed = () => new CampusError('网络已变化，请重新检测校园网。', 'NETWORK_CHANGED');

function origin(value) {
  try { return safeUrl(value).origin; } catch { return ''; }
}

function readNetworkPreferences(value, profileExists) {
  if (!value || !Array.isArray(value.records)) return emptyPreferences();
  const records = value.records.slice(0, MAX_RECORDS).flatMap(item => {
    if (!item || !isNetworkId(item.id) || !isNetworkId(item.networkId) || !types.includes(item.type) ||
        typeof item.profileId !== 'string' || !profileExists(item.profileId) || typeof item.label !== 'string') return [];
    const portal = origin(item.portal);
    if (!portal) return [];
    return [{ id: item.id, networkId: item.networkId, type: item.type, profileId: item.profileId, label: item.label.slice(0, 100), portal }];
  });
  const ids = new Set();
  return {
    mode: modes.includes(value.mode) ? value.mode : 'auto',
    wifiBehavior: wifiBehaviors.includes(value.wifiBehavior) ? value.wifiBehavior : 'authenticate',
    records: records.filter(record => !ids.has(record.id) && ids.add(record.id)),
  };
}

class CampusNetwork {
  constructor(observer, { resolve = lookup, request = portalRequest } = {}) {
    this.observer = observer;
    this.resolve = resolve;
    this.request = request;
    this.controller = new AbortController();
    this.probed = new Map();
    this.proof = null;
    this.current = null;
    this.observation = null;
  }

  medium(mode) {
    if (!this.observer.ready) return null;
    const connected = this.observer.wireConnected;
    if (connected === true && mode !== 'wireless') return 'wired';
    if (connected === false && mode !== 'wired') return 'wireless';
    return null;
  }

  onUnrememberedNetwork(profileId, preferences) {
    const medium = this.medium(preferences.mode);
    const rows = this.observer.rows.filter(row => row.type === medium);
    return rows.length > 0 && !preferences.records.some(record => record.profileId === profileId && rows.some(row => keyOf(row) === keyOf(record)));
  }

  waitingState(mode) {
    if (!this.observer.ready || this.observer.wireConnected == null) return 'unavailable';
    if (this.observer.wireConnected) return mode === 'wireless' ? 'wireless-blocked' : 'wired-route';
    return mode === 'wired' ? 'wired-required' : 'paused';
  }

  waitError(mode) {
    return new CampusError(waitMessages[this.waitingState(mode)], 'NETWORK_ROUTE_UNAVAILABLE');
  }

  observationChanged(mode) {
    this.pruneProbes();
    const medium = this.medium(mode);
    const rows = this.observer.rows.filter(row => row.type === medium);
    const observation = JSON.stringify([mode, this.waitingState(mode), rows]);
    if (observation === this.observation) return false;
    this.observation = observation;
    return true;
  }

  invalidate() {
    this.controller.abort();
    this.controller = new AbortController();
    this.proof = null;
    this.current = null;
    this.pruneProbes();
  }

  pruneProbes() {
    if (!this.observer.ready) return;
    const attached = new Set(this.observer.rows.map(keyOf));
    for (const key of this.probed.keys()) {
      // DHCP and Windows profile attribution can disappear before the cable is unplugged.
      if (key.endsWith(':wired') ? this.observer.wireConnected === false : !attached.has(key)) this.probed.delete(key);
    }
  }

  usable(scope) {
    return Boolean(scope && !scope.signal.aborted && scope.adapter.type === this.medium(scope.mode) &&
      this.observer.rows.some(row => sameAdapter(row, scope.adapter)));
  }

  async addressFor(url) {
    const host = url.hostname;
    return isIPv4(host) ? host : (await this.resolve(host, { family: 4 })).address;
  }

  async open(profile, parameters, preferences, { trustedOnly = false, manual = false, campusWifiStatus = false, budget = 0 } = {}) {
    const signal = this.controller.signal;
    const mode = preferences.mode;
    const medium = this.medium(mode);
    const rows = this.observer.rows.filter(row => row.type === medium);
    if (signal.aborted || !rows.length) return null;
    const records = preferences.records.filter(record => record.profileId === profile.id && rows.some(row => keyOf(row) === keyOf(record)));
    const campusRows = rows.filter(row => isCampusWifi(profile, row));
    const targets = records.map(record => ({ url: record.portal, record, wifi: campusRows.find(row => keyOf(row) === keyOf(record)) }));
    if ((!trustedOnly || campusWifiStatus) && campusRows.length === 1 && !targets.some(target => target.wifi)) {
      targets.push({ url: profile.homepage, wifi: campusRows[0] });
    }
    if (!trustedOnly) for (const url of [parameters?.portalUrl, profile.homepage, profile.portalDiscovery?.url].filter(Boolean)) targets.push({ url });
    for (const { url, record, wifi } of targets) {
      let adapter;
      try { adapter = await this.observer.route(await this.addressFor(safeUrl(wifi ? profile.homepage : url)), wifi?.index); } catch { continue; }
      if (signal.aborted || medium !== this.medium(mode)) return null;
      if (!rows.some(row => sameAdapter(row, adapter)) || (record && keyOf(record) !== keyOf(adapter))) continue;
      if (wifi ? !sameAdapter(wifi, adapter) : isCampusWifi(profile, adapter)) continue;
      const scope = { adapter, record, signal, manual, mode, profileId: profile.id, campusWifi: Boolean(wifi) };
      scope.request = this.requester(scope, profile, budget);
      return scope;
    }
    return null;
  }

  async sourceRoute(scope, value) {
    if (!this.usable(scope)) throw changed();
    const destination = await this.addressFor(new URL(value));
    if (!this.usable(scope) || !isIPv4(destination)) throw changed();
    const route = await this.observer.route(destination, scope.campusWifi ? scope.adapter.index : undefined);
    if (!this.usable(scope)) throw changed();
    if (!sameAdapter(route, scope.adapter)) throw this.waitError(scope.mode);
    const localAddress = route.addresses.find(address => scope.adapter.addresses.includes(address));
    if (!localAddress) throw changed();
    return { destination, localAddress };
  }
  requester(scope, profile, budget, onSourceAddress) {
    const approved = !scope.manual && scope.record && new URL(scope.record.portal);
    const campusOrigin = scope.campusWifi ? new URL(profile.homepage).origin : null;
    const discovery = profile.portalDiscovery?.url;
    const deadline = budget ? performance.now() + budget : Infinity;
    return async (value, options, timeout) => {
      if (!this.usable(scope)) throw changed();
      const url = new URL(value);
      if (campusOrigin && url.origin !== campusOrigin) throw new CampusError('校园网认证门户已变化，请手动确认校园网。', 'NETWORK_PORTAL_CHANGED');
      const isDiscovery = url.href === discovery && String(options?.method || 'GET').toUpperCase() === 'GET';
      const sameGateway = approved && url.protocol === approved.protocol && url.hostname === approved.hostname;
      const port = profile.drcomEportal?.apiPort ?? profile.drcomConfig?.apiPort;
      const configuredPort = sameGateway && ((port && url.port === String(port)) ||
        (profile.protocol === 'drcom-auto' && /^\/eportal\/portal\/(?:page\/loadConfig|login|logout)$/i.test(url.pathname)));
      const discoveryHop = String(options?.method || 'GET').toUpperCase() === 'GET' && profile.ruijie?.redirectOrigins?.includes(url.origin);
      if (approved && url.origin !== approved.origin && !configuredPort && !isDiscovery && !discoveryHop) {
        throw new CampusError('认证门户已改变，请手动确认校园网。', 'NETWORK_PORTAL_CHANGED');
      }

      const { destination, localAddress } = await this.sourceRoute(scope, url);
      const remaining = Math.min(timeout || 10000, deadline - performance.now());
      if (remaining < 1) throw new CampusError('校园网状态检查超时。', 'TIMEOUT');
      onSourceAddress?.(localAddress);
      const body = await this.request(url, { ...options, localAddress, destination, signal: scope.signal }, remaining);
      if (!this.usable(scope)) throw changed();
      return body;
    };
  }

  canProbe(scope) {
    const key = keyOf(scope.adapter);
    if (this.probed.has(key)) return false;
    this.probed.set(key, '');
    return true;
  }

  markCandidate(scope) {
    if (this.usable(scope)) this.probed.set(keyOf(scope.adapter), scope.profileId);
  }

  async confirmOnline(scope, value) {
    const portal = origin(value);
    if (!portal || !this.usable(scope)) return;
    try {
      const row = await this.observer.route(await this.addressFor(new URL(portal)), scope.campusWifi ? scope.adapter.index : undefined);
      if (this.usable(scope) && sameAdapter(row, scope.adapter)) this.proof = { scope, portal };
    } catch { /* No evidence means the current network cannot be enrolled. */ }
  }

  remember(profileId, records, { newOnly = false } = {}) {
    const proof = this.proof;
    if (!proof || proof.scope.profileId !== profileId || !this.usable(proof.scope)) throw new Error('请先在当前网络手动检测已认证状态，或成功连接校园网。');
    const { adapter } = proof.scope;
    const existing = records.find(record => keyOf(record) === keyOf(adapter) && record.profileId === profileId);
    if (existing && newOnly) return null;
    if (!existing && records.length >= MAX_RECORDS) throw new Error('已记住的校园网达到上限，请先移除一条记录。');
    const record = { id: existing?.id ?? randomUUID(), networkId: adapter.networkId, type: adapter.type, profileId, label: adapter.label, portal: proof.portal };
    return { record, records: [...records.filter(item => item.id !== record.id), record] };
  }

  view(preferences, profileId) {
    const scope = this.current;
    const record = scope?.record;
    const medium = this.medium(preferences.mode);
    const scoped = this.usable(scope) && scope.profileId === profileId && scope.mode === preferences.mode;
    const remembered = scoped && Boolean(record);
    const proof = this.proof;
    const canRemember = Boolean(proof && this.usable(proof.scope) && proof.scope.profileId === profileId &&
      !preferences.records.some(item => keyOf(item) === keyOf(proof.scope.adapter) && item.profileId === profileId && item.portal === proof.portal));
    const candidate = scoped && this.probed.get(keyOf(scope.adapter)) === profileId;
    let state = this.waitingState(preferences.mode);
    if (canRemember) state = medium === 'wired' ? 'wired' : 'candidate';
    else if (remembered) state = 'remembered';
    else if (scoped && medium === 'wired') state = 'wired';
    else if (candidate) state = 'candidate';
    return {
      mode: preferences.mode,
      wifiBehavior: preferences.wifiBehavior,
      wireConnected: this.observer.wireConnected,
      state,
      label: scoped ? scope.adapter.label : '',
      canRemember,
      records: preferences.records.map(({ id, label, type, profileId: idOfProfile }) => ({ id, label: label || labels[type], type, profileId: idOfProfile })),
    };
  }
}

module.exports = { CampusNetwork, campusSsid, isCampusWifi, emptyPreferences, modes, wifiBehaviors, readNetworkPreferences };
