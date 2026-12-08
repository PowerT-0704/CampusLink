'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

function buildNetworkObserver(root = path.resolve(__dirname, '..')) {
  const compiler = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const output = path.join(root, 'dist', 'CampusLink.NetworkObserver.exe');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  execFileSync(compiler, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', '/out:' + output,
    path.join(root, 'electron', 'windows-network-observer.cs')], { stdio: 'inherit', windowsHide: true });
  return output;
}

if (require.main === module) buildNetworkObserver();
module.exports = { buildNetworkObserver };
