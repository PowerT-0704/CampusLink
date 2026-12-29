'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCampusWifiJoin } = require('./campus-wifi.cjs');

test('Wi-Fi joining requires the exact visible campus SSID and rechecks opt-in before connecting', async () => {
  const calls = [];
  let allowed = false, associated = false, listed = 'CDUTYB-WEB-other', cancelDuringScan = false;
  const join = createCampusWifiJoin(() => allowed, async (...args) => {
    calls.push(args);
    if (args[1] === 'interfaces') return associated ? '    SSID : CDUTYB-WEB\r\n' : '    SSID : Other\r\n';
    if (args[1] === 'networks') {
      if (cancelDuringScan) allowed = false;
      return 'SSID 1 : ' + listed;
    }
    return '';
  });
  assert.equal(await join(), false);
  assert.equal(calls.length, 0);
  allowed = true;
  assert.equal(await join(), false);
  listed = 'CDUTYB-WEB';
  cancelDuringScan = true;
  assert.equal(await join(), false);
  cancelDuringScan = false;
  allowed = true;
  assert.equal(await join(), true);
  associated = true;
  assert.equal(await join(), false);
  assert.deepEqual(calls.filter(([command]) => command === 'connect'), [['connect', 'name=CDUTYB-WEB', 'ssid=CDUTYB-WEB']]);
});
