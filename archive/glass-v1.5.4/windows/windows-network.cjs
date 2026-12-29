'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { isIPv4 } = require('node:net');
const { createInterface } = require('node:readline');

const isNetworkId = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const types = ['wired', 'wireless'];
const wiredLink = value => value === '1' ? true : value === '0' ? false : null;

function parseRow(value = '') {
  const [networkId, index, type, label, addresses] = value.split(',');
  if (!isNetworkId(networkId) || !/^\d+$/.test(index) || !types.includes(type) || !addresses) return null;
  const ipv4 = addresses.split(' ').filter(isIPv4);
  if (!ipv4.length) return null;
  return { networkId: networkId.toLowerCase(), index: Number(index), type, label: Buffer.from(label || '', 'base64').toString('utf8').slice(0, 100), addresses: ipv4 };
}

class WindowsNetworkObserver extends EventEmitter {
  constructor(executable) {
    super();
    this.executable = executable;
    this.rows = [];
    this.wireConnected = null;
    this.ready = false;
    this.nextRequest = 0;
    this.pending = new Map();
  }

  start() {
    const child = spawn(this.executable, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: false });
    this.child = child;
    child.stdin.on('error', () => {});
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      const [kind, first, data] = line.split('\t');
      if (kind === 'W') this.nativeEvents = Number(first) === 3 && data === '1';
      if ((!this.nativeEvents || kind === 'E') && !this.fallback) {
        this.fallback = setInterval(() => this.refresh(), 3000);
        this.fallback.unref();
      }
      if (kind === 'E' && (this.ready || this.wireConnected !== null)) {
        this.rows = [];
        this.ready = false;
        this.wireConnected = null;
        this.emit('change');
      }
      if (kind === 'L') {
        const connected = wiredLink(first);
        if (connected !== this.wireConnected) {
          this.wireConnected = connected;
          this.emit('change');
        }
      }
      if (kind === 'D' && this.rows.some(row => row.index === Number(first))) {
        this.rows = this.rows.filter(row => row.index !== Number(first));
        this.emit('change');
      }
      if (kind === 'S') {
        const rows = (first || '').split(';').map(parseRow).filter(Boolean).sort((left, right) => left.index - right.index);
        const connected = wiredLink(data);
        const changed = !this.ready || connected !== this.wireConnected || JSON.stringify(rows) !== JSON.stringify(this.rows);
        this.ready = true;
        this.rows = rows;
        this.wireConnected = connected;
        if (this.nativeEvents && this.fallback) {
          clearInterval(this.fallback);
          this.fallback = null;
        }
        if (changed) this.emit('change');
        else this.emit('route');
      }
      if (kind === 'R') this.pending.get(first)?.(parseRow(data));
    });
    const unavailable = () => {
      if (this.child !== child) return;
      this.ready = false;
      this.rows = [];
      this.wireConnected = null;
      clearInterval(this.fallback);
      this.fallback = null;
      for (const finish of this.pending.values()) finish(null);
      this.emit('change');
    };
    child.once('error', unavailable);
    child.once('exit', unavailable);
  }

  refresh() {
    if (this.child?.stdin.writable) this.child.stdin.write('S\n');
  }

  route(address, interfaceIndex) {
    if (!this.ready || !isIPv4(address) || !this.child?.stdin.writable || this.pending.size >= 8 ||
        (interfaceIndex !== undefined && (!Number.isInteger(interfaceIndex) || interfaceIndex <= 0))) return Promise.resolve(null);
    const id = String(++this.nextRequest);
    return new Promise(resolve => {
      const finish = result => { clearTimeout(timer); this.pending.delete(id); resolve(result); };
      const timer = setTimeout(() => finish(null), 450);
      this.pending.set(id, finish);
      this.child.stdin.write(['R', id, address, ...(interfaceIndex === undefined ? [] : [interfaceIndex])].join('\t') + '\n');
    });
  }

  stop() {
    clearInterval(this.fallback);
    this.child?.stdin.end();
    this.child = null;
    this.ready = false;
    this.wireConnected = null;
    for (const finish of this.pending.values()) finish(null);
  }
}

module.exports = { WindowsNetworkObserver, isNetworkId, types };
