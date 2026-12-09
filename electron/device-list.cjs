'use strict';

// Runs only inside the official online-device frame. Read the labels used by
// the portal rather than user-editable device names or the ordering of rows.
function scanDevices({ origin, pathname, address, mac, target, expected, markSelf }) {
  if (location.origin !== origin || location.pathname !== pathname || location.search || location.hash) return null;
  const controls = [...document.querySelectorAll('button, a, input[type=button], input[type=submit]')]
    .filter(element => (element.value || element.textContent || '').trim() === '下线' &&
      element.getClientRects().length && !element.disabled && element.getAttribute('aria-disabled') !== 'true');
  if (!controls.length || controls.length > 64) return null;

  const rows = [];
  for (const control of controls) {
    let item;
    for (let row = control.parentElement; row && row !== document.body; row = row.parentElement) {
      if (controls.some(other => other !== control && row.contains(other))) break;
      const timeParts = (row.textContent || '').split(/上线时间\s*[:：]/);
      if (timeParts.length !== 2) continue;
      const text = timeParts[1];
      const addresses = [...text.matchAll(/IP(?:\s*地址)?\s*[:：]\s*((?:\d{1,3}\.){3}\d{1,3})(?![\d.])/gi)].map(match => match[1]);
      const macs = [...text.matchAll(/MAC(?:\s*地址)?\s*[:：]\s*([0-9a-f]{12}|[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})(?![0-9a-f])/gi)]
        .map(match => match[1].replace(/[:-]/g, '').toLowerCase());
      if (addresses.length !== 1 || macs.length !== 1 || !addresses[0].split('.').every(part => String(Number(part)) === part && Number(part) <= 255)) continue;
      item = { address: addresses[0], mac: macs[0], key: addresses[0] + '/' + macs[0], control };
      break;
    }
    if (!item || rows.some(row => row.key === item.key)) return null;
    rows.push(item);
  }

  const candidates = rows.filter(row => row.address === address || row.mac === mac);
  if (candidates.length !== 1 || candidates[0].address !== address || candidates[0].mac !== mac) return null;
  const self = candidates[0];
  if (markSelf && !target && !document.querySelector('[data-campuslink-local-device]')) {
    const label = document.createElement('span');
    label.setAttribute('data-campuslink-local-device', '');
    label.textContent = '本机';
    label.style.cssText = 'margin-inline-end:8px;color:#28745a;font-size:12px';
    self.control.before(label);
  }
  const others = rows.filter(row => row !== self);
  if (target) {
    const keys = others.map(row => row.key).sort();
    if (!Array.isArray(expected) || keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) return null;
    const match = others.find(row => row.key === target);
    if (!match) return null;
    match.control.click();
    return { clicked: true };
  }
  return { self: self.key, others: others.map(row => row.key) };
}

module.exports = { scanDevices };
