'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Module = require('node:module');
const { scanDevices } = require('../electron/device-list.cjs');
const { entryFromPortal } = require('../electron/device-window.cjs');

const origin = 'http://10.26.30.254:8080';
const pathname = '/selfservice/module/webcontent/web/portal_onlinedevice_list.jsf';
const self = ['192.0.2.10', '020000000010'];
const phone = ['192.0.2.12', '020000000012'];
const tablet = ['192.0.2.14', '020000000014'];
const idOf = ([ip, mac]) => ip + '/' + mac;

function fixture(devices) {
  const body = {};
  const clicked = [];
  const actions = devices.map(([ip, mac], index) => {
    const row = { parentElement: body, textContent: '我的设备 上线时间： 12-09 09:30' + (mac ? 'MAC : ' + mac : '') + 'IP : ' + ip };
    const action = {
      value: '下线', parentElement: row, getClientRects: () => [1], getAttribute: () => null,
      click: () => { clicked.push(index); },
    };
    row.contains = other => other === action;
    return action;
  });
  const document = { body, querySelectorAll: () => actions };
  const inspect = (options = {}) => {
    const args = { origin, pathname, address: self[0], mac: self[1], ...options };
    const sandbox = { location: new URL(origin + pathname), document, args };
    const result = vm.runInNewContext('(' + scanDevices + ')(args)', sandbox);
    return result && JSON.parse(JSON.stringify(result));
  };
  return { inspect, clicked };
}

test('a device must match both Windows IPv4 and MAC regardless of ordering or name', () => {
  const f = fixture([phone, self, tablet]);
  assert.deepEqual(f.inspect(), { self: idOf(self), others: [idOf(phone), idOf(tablet)] });
  assert.equal(f.inspect({ target: idOf(self), expected: [idOf(phone), idOf(tablet)] }), null);
  assert.deepEqual(f.inspect({ target: idOf(tablet), expected: [idOf(phone), idOf(tablet)] }), { clicked: true });
  assert.deepEqual(f.clicked, [2]);
});

test('an ambiguous, incomplete or changed list cannot lower another device', () => {
  for (const rows of [[self, [self[0], phone[1]]], [self, [phone[0], self[1]]], [phone, tablet], [self, [phone[0], '']]]) {
    const f = fixture(rows);
    assert.equal(f.inspect({ target: idOf(phone), expected: [idOf(phone)] }), null);
    assert.deepEqual(f.clicked, []);
  }
  const f = fixture([self, phone, tablet]);
  assert.equal(f.inspect({ target: idOf(phone), expected: [idOf(phone)] }), null);
  assert.equal(f.inspect({ origin: 'http://192.0.2.253', target: idOf(phone), expected: [idOf(phone), idOf(tablet)] }), null);
  assert.deepEqual(f.clicked, []);
});

function managerFixture({ decide, ignore = null }) {
  const filename = require.resolve('../electron/device-window.cjs');
  const compiled = new Module(filename, module);
  compiled.filename = filename;
  const modules = Module.createRequire(filename);
  const clicked = [];
  const state = { self: idOf(self), others: [idOf(phone), idOf(tablet)] };
  compiled.require = name => {
    if (name === 'electron') return { dialog: { showMessageBox: () => decide(state) } };
    if (name === 'node:timers/promises') return { setTimeout: async (_delay, result) => result };
    return modules(name);
  };
  compiled._compile(fs.readFileSync(filename, 'utf8'), filename);
  const manager = new compiled.exports.CampusDeviceWindow({}, () => null);
  const read = () => ({ self: state.self, others: [...state.others] });
  manager.open = async () => ({ window: {}, address: self[0], scope: { signal: new AbortController().signal } });
  manager.deviceFrame = () => ({});
  manager.reread = async () => read();
  manager.inspect = async (_manager, target, expected) => {
    if (!target) return read();
    assert.deepEqual(expected, [...state.others].sort(), 'Each requested write is scoped to the approved list');
    assert.notEqual(target, state.self);
    clicked.push(target);
    if (target !== ignore) state.others = state.others.filter(key => key !== target);
    return { clicked: true };
  };
  return { manager, clicked };
}

test('bulk logout confirms scope once, checks each result and retains the matched computer', async () => {
  let confirmations = 0;
  const f = managerFixture({ decide: () => { confirmations++; return { response: 1 }; } });
  const result = await f.manager.show(1, true);
  assert.equal(confirmations, 1);
  assert.deepEqual(f.clicked, [idOf(phone), idOf(tablet)]);
  assert.equal(result.refresh, true);
  assert.match(result.message, /已下线 2 台/);
});

test('cancelled confirmation, changed lists and unverified writes do not send follow-on operations', async () => {
  const cancelled = managerFixture({ decide: () => ({ response: 0 }) });
  await cancelled.manager.show(1, true);
  assert.deepEqual(cancelled.clicked, []);
  const changed = managerFixture({ decide: state => { state.others.push('new-device'); return { response: 1 }; } });
  await changed.manager.show(1, true);
  assert.deepEqual(changed.clicked, []);
  const failed = managerFixture({ decide: () => ({ response: 1 }), ignore: idOf(phone) });
  const result = await failed.manager.show(1, true);
  assert.deepEqual(failed.clicked, [idOf(phone)]);
  assert.match(result.message, /0\/2/);
});

test('official device launch only accepts a fresh link of the expected origin, scope and shape', () => {
  const good = origin + '/selfservice/module/userself/web/portal_business_detail.jsf?channel=sample&name=sample&password=sample&ip=10.26.30.253&callBack=portal_business_detail&index=3';
  assert.equal(entryFromPortal(good.replaceAll('&', '&amp;')), good);
  for (const value of [
    good.replace('10.26.30.254', '192.0.2.254'),
    good.replace('index=3', 'index=1'), good.replace('index=3', 'index=3&index=1'),
    good.replace('ip=10.26.30.253', 'ip=192.0.2.253'), good + '&other=x', good + '#x',
  ]) assert.equal(entryFromPortal(value), null);
});
