'use strict';

// Capture the current renderer with an in-memory, offline desktop bridge.
// No Electron process, settings files, credentials, or campus requests are used.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');
const { builtinProfiles, publicProfile } = require('../../electron/profiles.cjs');
const { defaults } = require('../../electron/service.cjs');
const { version } = require('../../package.json');
const root = path.resolve(__dirname, '../..');

(async () => {
  const { build } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuslink-site-capture-'));
  // Vite cannot resolve a source root containing '#'. Stage only public UI sources.
  const stage = path.join(cacheDir, 'renderer');
  fs.mkdirSync(stage);
  fs.cpSync(path.join(root, 'src'), path.join(stage, 'src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(stage, 'package.json'));
  fs.mkdirSync(path.join(stage, 'electron'));
  for (const file of ['upstream-profiles.json', 'guard-interval.json']) fs.copyFileSync(path.join(root, 'electron', file), path.join(stage, 'electron', file));
  fs.mkdirSync(path.join(stage, 'assets'));
  fs.copyFileSync(path.join(root, 'assets/icon.svg'), path.join(stage, 'assets/icon.svg'));
  fs.mkdirSync(path.join(stage, 'public'));
  fs.copyFileSync(path.join(root, 'public/maintainer-w3f7.jpg'), path.join(stage, 'public/maintainer-w3f7.jpg'));
  const modulesLink = path.join(stage, 'node_modules');
  fs.symlinkSync(path.join(root, 'node_modules'), modulesLink, 'junction');
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]+>/i, '');
  fs.writeFileSync(path.join(stage, 'index.html'), source);
  const output = path.join(cacheDir, 'output');
  await build({ root: stage, configFile: false, base: './', plugins: [react()], resolve: { preserveSymlinks: true }, cacheDir: path.join(cacheDir, 'cache'), logLevel: 'warn', build: { outDir: output, emptyOutDir: false } });
  const server = require('../preview.cjs').createServer(output);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 1360, height: 880 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const snapshot = {
      settings: defaults(),
      hasPassword: false, credentialStatus: { storage: 'none', available: false, needsRetry: false, message: '' }, profiles: builtinProfiles.map(profile => publicProfile(profile, true)),
      portalSessionId: 1, sessionUsername: 'demo-153@campus',
      connection: { status: 'connected', message: '当前设备已通过校园网认证', monitoring: true, reconnectPaused: false, portalUrl: 'http://192.0.2.1/', checkedAt: '2026-12-09T09:35:00+08:00' },
      logs: [], app: { version, platform: 'win32', packaged: false, windowGlass: false, firstRun: false, secureStorage: false },
    };
    await context.addInitScript(value => {
      let state = value;
      const listeners = new Set();
      const emit = () => { listeners.forEach(listener => listener(structuredClone(state))); return structuredClone(state); };
      const offline = async () => { throw new Error('离线展示不执行认证或文件操作'); };
      window.campus = {
        getSnapshot: async () => structuredClone(state),
        getPortalOverview: async () => ({ status: 'ready', deviceCount: 3, localAddress: '192.0.2.10' }),
        setWindowReleaseBlocked: () => {},
        onSnapshot: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        setAppearance: async appearance => { state.settings.appearance = appearance; return emit(); },
        getUpdateState: async () => ({ status: 'idle', currentVersion: state.app.version }), onUpdate: () => () => {},
        saveSettings: offline, saveCredentials: offline, completeOnboarding: offline, retryCredentials: offline, connect: offline, disconnect: offline, checkStatus: offline,
        importProfile: offline, removeProfile: offline, exportExample: offline, exportDiagnostics: offline, exportProfile: offline,
        checkForUpdates: offline, openRelease: offline, openPortal: offline, openUrl: offline, clearCredentials: offline,
        windowAction: offline, copyText: offline,
      };
    }, snapshot);
    const page = await context.newPage();
    page.on('pageerror', error => console.error('Renderer:', error.message));
    page.on('console', message => { if (message.type() === 'error') console.error('Console:', message.text()); });
    page.on('response', response => { if (response.status() >= 400) console.error('HTTP:', response.status(), response.url()); });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: '已登录校园网', exact: true }).waitFor();
    await page.getByRole('group', { name: '专版维护者' }).waitFor();
    await page.locator('.portal-device-status').getByText('3 台', { exact: true }).waitFor();
    // A neutral wallpaper behind transparent material, only in this capture context.
    await page.addStyleTag({ content: ':root[data-appearance="liquid"] body { background: radial-gradient(ellipse at 0 15%, #c5d8cf, transparent 55%), linear-gradient(125deg, #e0e9e1, #becfc7); }' });
    await page.waitForTimeout(700);
    for (const appearance of ['liquid', 'classic']) {
      await page.evaluate(async value => window.campus.setAppearance(value), appearance);
      await page.waitForTimeout(650);
      if (!await page.getByText('v' + version, { exact: true }).first().isVisible()) throw new Error('Expected v' + version + ' in screenshot');
      const png = await page.screenshot();
      const webp = await page.evaluate(async data => {
        const image = new Image(); image.src = data; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0); return canvas.toDataURL('image/webp', .9).split(',')[1];
      }, `data:image/png;base64,${png.toString('base64')}`);
      const file = path.join(root, `site/assets/campuslink-${appearance}.webp`);
      fs.writeFileSync(file, Buffer.from(webp, 'base64'));
      console.log(`${path.basename(file)}: ${fs.statSync(file).size} bytes`);
    }
    console.log('Current source renderer captured offline; no campus authentication performed.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (fs.existsSync(modulesLink)) fs.unlinkSync(modulesLink);
    // Only remove the verified, task-created cache directory.
    if (path.resolve(cacheDir).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(cacheDir).startsWith('campuslink-site-capture-')) fs.rmSync(cacheDir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
