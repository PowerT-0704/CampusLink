const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');
const root = path.resolve(__dirname, '..');
const devPort = 5273;
if (process.platform === 'win32') require('./build-network-observer.cjs').buildNetworkObserver(root);

// Vite treats '#' in a development module path as a URL fragment.
const temporaryRoot = process.platform === 'win32' && root.includes('#')
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'campuslink-dev-'))
  : null;
const viteRoot = temporaryRoot ? path.join(temporaryRoot, 'workspace') : root;
if (temporaryRoot) {
  try { fs.symlinkSync(root, viteRoot, 'junction'); }
  catch (error) { fs.rmdirSync(temporaryRoot); throw error; }
}
const viteArgs = temporaryRoot
  ? ['--preserve-symlinks', '--preserve-symlinks-main', path.join(viteRoot, 'scripts/dev-vite.cjs'), String(devPort)]
  : [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(devPort), '--strictPort'];
const vite = spawn(process.execPath, viteArgs, { cwd: viteRoot, stdio: 'inherit', windowsHide: true });
let desktop;
let ending = false;

function cleanup() {
  if (!temporaryRoot) return;
  try {
    fs.unlinkSync(viteRoot);
    const resolved = fs.realpathSync(temporaryRoot);
    if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) && path.basename(resolved).startsWith('campuslink-dev-')) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  } catch (error) { console.error(error.message); }
}

function stop(code = 0) {
  if (ending) return;
  ending = true;
  process.exitCode = code;
  desktop?.kill();
  if (vite.pid && vite.exitCode === null && vite.signalCode === null) {
    vite.once('close', cleanup);
    vite.kill();
  } else {
    cleanup();
  }
}

process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
vite.on('exit', code => stop(code || 0));
vite.on('error', error => { console.error(error.message); stop(1); });
(async () => {
  for (let attempt = 0; attempt < 80 && !ending; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${devPort}`);
      if (ending) return;
      if (response.ok) {
        const env = { ...process.env, VITE_DEV_SERVER_URL: `http://127.0.0.1:${devPort}` };
        if (!env.CAMPUS_LINK_DATA_DIR) env.CAMPUS_LINK_DATA_DIR = path.join(root, 'dev-data');
        delete env.ELECTRON_RUN_AS_NODE;
        desktop = spawn(electron, ['.'], { cwd: root, stdio: 'inherit', env, windowsHide: true });
        desktop.on('exit', code => stop(code || 0));
        desktop.on('error', error => { console.error(error.message); stop(1); });
        return;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!ending) {
    console.error('开发服务器未能启动。');
    stop(1);
  }
})();
