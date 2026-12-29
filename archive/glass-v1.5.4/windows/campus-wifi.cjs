'use strict';

const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { campusSsid } = require('./campus-network.cjs');

const execute = promisify(execFile);
async function runWlan(...args) {
  const netsh = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'netsh.exe');
  const { stdout } = await execute(netsh, ['wlan', ...args], { windowsHide: true, timeout: 4000, maxBuffer: 128 * 1024 });
  return stdout;
}

function createCampusWifiJoin(canJoin, run = runWlan) {
  let running = false;
  return async () => {
    if (running || !canJoin()) return false;
    running = true;
    try {
      const interfaces = await run('show', 'interfaces');
      if (interfaces.split(/\r?\n/).some(line => /^\s*SSID\s*:\s*(.*?)\s*$/.exec(line)?.[1] === campusSsid)) return false;
      const networks = await run('show', 'networks', 'mode=ssid');
      const visible = networks.split(/\r?\n/).some(line => /^\s*SSID\s+\d+\s*:\s*(.*?)\s*$/.exec(line)?.[1] === campusSsid);
      if (!visible || !canJoin()) return false;
      // Windows connects only through an existing saved profile of this name.
      await run('connect', 'name=' + campusSsid, 'ssid=' + campusSsid);
      return true;
    } catch {
      return false; // Wi-Fi scan permissions and missing profiles are handled by Windows.
    } finally {
      running = false;
    }
  };
}

module.exports = { createCampusWifiJoin };
