'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { builtinProfiles, defaultProfile, publicProfile, validateProfile, parseProfile, profileParameters, keys } = require('./profiles.cjs');
const { runOperation } = require('./adapters.cjs');
const { CampusError } = require('./transport.cjs');
const { setTimeout: wait } = require('node:timers/promises');
const { emptyPreferences, modes, readNetworkPreferences } = require('./campus-network.cjs');
const { min: minInterval, max: maxInterval, defaultSeconds } = require('./guard-interval.json');
const { readRuijieOverview } = require('./ruijie.cjs');

const transientStatusErrors = new Set(['TIMEOUT', 'NETWORK_ERROR', 'HTTP_ERROR', 'PORTAL_REDIRECT']);
const sameNetworkAdapter = (left, right) => left.networkId === right.networkId && left.index === right.index && left.type === right.type;

const defaults = () => ({ profileId: defaultProfile.id, username: '', rememberPassword: false, autoLaunch: false, autoConnect: false, autoReconnect: true, reconnectIntervalSeconds: defaultSeconds, minimizeToTray: true, efficiencyMode: false, appearance: 'liquid', accountVisibility: 'masked', parameters: profileParameters(defaultProfile) });
const IDLE = (selected = false) => ({ status: 'idle', message: selected ? '准备就绪，连接校园网络后即可认证。' : '请先前往「连接方案」选择适合学校的连接方案。' });

class CampusService extends EventEmitter {
  constructor({ directory, safeStorage, version = '1.0.0', platform = process.platform, packaged = false, autoLaunch = () => false, readAutoLaunch, operation = runOperation, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, firstRun, network, networkWait = wait }) {
    super();
    this.directory = directory;
    this.file = path.join(directory, 'settings.json');
    this.firstRun = firstRun ?? !fs.existsSync(this.file);
    this.network = network;
    this.networkWait = networkWait;
    this.networkPreferences = emptyPreferences();
    this.networkRunning = false;
    this.networkPending = null;
    this.foregroundPending = null;
    this.foregroundWaiting = null;
    this.lastStatusScope = null;
    this.recoveryPhase = null;
    this.networkStartup = true;
    this.blockedPortalRecords = new Set();
    this.portalOverview = null;
    this.portalRevision = 0;
    this.lastStatusError = '';
    this.safeStorage = safeStorage;
    this.autoLaunch = autoLaunch;
    this.readAutoLaunch = readAutoLaunch;
    this.operation = operation;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.settings = defaults();
    this.externalProfiles = [];
    this.credential = null;
    this.memoryCredential = null;
    this.savedAccounts = [];
    this.selectedAccount = null;
    this.credentialMessage = '';
    this.credentialPendingSave = false;
    this.credentialRevision = 0;
    this.onboardingComplete = !this.firstRun;
    this.session = null;
    this.reconnectContext = null;
    this.reconnectPaused = false;
    this.guardResumePending = false;
    this.monitorArmed = false;
    this.monitorRunning = false;
    this.monitorTimer = null;
    this.monitorGeneration = 0;
    this.timerVersion = 0;
    this.reconnectWarning = false;
    this.disposed = false;
    this.busy = false;
    this.lastStatusCheck = 0;
    this.refreshing = false;
    this.connection = IDLE();
    this.logs = [];
    this.appInfo = { version, platform, packaged, windowGlass: false, firstRun: this.firstRun, secureStorage: this.storageAvailable() };
    this.load();
    this.network?.observationChanged(this.networkPreferences.mode);
    this.connection = IDLE(Boolean(this.settings.profileId));
    this.log('info', '岚连 · CDUTYB 专版已就绪，首次连接按启动偏好执行；确认在线后可按设置检测并自动重连。', false);
  }
  storageAvailable() {
    try { return Boolean(this.safeStorage?.isEncryptionAvailable()) && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'; } catch { return false; }
  }
  monitoring() {
    return !this.disposed && Boolean(this.settings.profileId) && this.settings.autoReconnect && this.monitorArmed && !this.reconnectPaused;
  }
  cancelMonitorTimer() {
    this.timerVersion++;
    if (this.monitorTimer !== null) this.clearTimer(this.monitorTimer);
    this.monitorTimer = null;
  }
  stopMonitoring() {
    this.monitorGeneration++;
    this.monitorArmed = false;
    this.guardResumePending = false;
    this.cancelMonitorTimer();
  }
  armMonitoring() {
    if (this.disposed || !this.settings.profileId || !this.settings.autoReconnect || this.reconnectPaused) return;
    this.monitorArmed = true;
    if (this.session?.password && this.sameReconnectIdentity(this.session)) this.reconnectContext = { ...this.session };
    this.scheduleMonitor();
  }
  scheduleMonitor() {
    const scope = this.network?.current;
    if (!this.monitoring() && !(scope && this.networkStartup && this.startupCredentials())) return;
    if (this.monitorRunning || this.monitorTimer !== null) return;
    if (this.network && (this.networkRunning || !scope?.record || !this.network.usable(scope) || this.portalChanged(scope))) return;
    const version = ++this.timerVersion;
    this.monitorTimer = this.setTimer(() => {
      if (version !== this.timerVersion) return;
      this.monitorTimer = null;
      return this.monitorTick();
    }, this.settings.reconnectIntervalSeconds * 1000);
    this.monitorTimer?.unref?.();
  }
  currentAccount() {
    return this.selectedAccount?.profileId === this.settings.profileId ? this.selectedAccount : this.settings;
  }
  sameReconnectIdentity(context) {
    const active = this.currentAccount();
    return context?.profileId === active.profileId && context.username === active.username && JSON.stringify(context.parameters) === JSON.stringify(active.parameters);
  }
  reconnectCredentials() {
    if (this.sameReconnectIdentity(this.reconnectContext) && this.reconnectContext.password) return { ...this.reconnectContext };
    if (this.selectedAccount) {
      const { profileId, username, password, parameters } = this.selectedAccount;
      return profileId === this.settings.profileId && password ? { profileId, username, password, parameters } : null;
    }
    if (!this.settings.rememberPassword || this.credential?.profileId !== this.settings.profileId || this.credential?.username !== this.settings.username) return null;
    try {
      const password = this.decryptPassword();
      return password ? { profileId: this.settings.profileId, username: this.settings.username, password, parameters: this.settings.parameters } : null;
    } catch { return null; }
  }
  startupCredentials() {
    if (!this.settings.autoConnect || !this.settings.rememberPassword || !this.credential || this.reconnectPaused) return null;
    const password = this.decryptPassword();
    return password ? { profileId: this.settings.profileId, username: this.settings.username, password, parameters: this.settings.parameters } : null;
  }
  portalChanged(scope) {
    return Boolean(scope?.record && this.blockedPortalRecords.has(scope.record.id));
  }
  blockPortal(scope) {
    if (!scope?.record) return;
    this.blockedPortalRecords.add(scope.record.id);
    this.network.proof = null;
    this.cancelMonitorTimer();
  }
  async monitorTick() {
    if (this.network) return this.runNetworkCheck();
    if (!this.monitoring() || this.monitorRunning) return;
    if (this.busy) { this.scheduleMonitor(); return; }
    const generation = this.monitorGeneration;
    this.monitorRunning = true;
    try {
      // A timeout or unknown response remains unknown: only a positively
      // confirmed offline result permits submitting the remembered identity.
      await this.checkStatus({ silent: true });
      if (!this.monitoring() || generation !== this.monitorGeneration || this.busy || this.connection.status !== 'idle') return;
      const context = this.reconnectCredentials();
      if (!context?.username || !context.password) {
        if (!this.reconnectWarning) {
          this.reconnectWarning = true;
          this.log('warning', '检测到校园网已断开，但没有可用密码；将继续检测，请手动连接一次或保存密码以便自动重连。');
        }
        return;
      }
      this.reconnectWarning = false;
      this.log('info', '检测到校园网认证已断开，正在自动重连。', false);
      await this.connect(context, { automatic: true, account: Boolean(this.selectedAccount) });
    } catch (error) {
      if (this.monitoring()) this.log('warning', this.networkError(error), true, this.errorDetails(error));
    } finally {
      this.monitorRunning = false;
      this.scheduleMonitor();
    }
  }
  dispose() {
    this.disposed = true;
    this.portalOverview = null;
    this.network?.invalidate();
    this.stopMonitoring();
    this.reconnectContext = null;
    this.memoryCredential = null;
    this.selectedAccount = null;
    if (this.session) delete this.session.password;
  }
  profile(id = this.settings.profileId) {
    if (!id) throw new Error('请先前往「连接方案」选择连接方案。');
    const value = [...builtinProfiles, ...this.externalProfiles].find(p => p.id === id);
    if (!value) throw new Error('找不到连接方案，请重新选择。');
    return value;
  }
  load() {
    try {
      if (!fs.existsSync(this.file)) return;
      if (fs.statSync(this.file).size > 1024 * 1024) throw new Error('oversized');
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.version !== 1 || !Array.isArray(saved.profiles) || saved.profiles.length > 30) throw new Error('version');
      this.externalProfiles = saved.profiles.map(p => validateProfile(p));
      if (new Set(this.externalProfiles.map(p => p.id)).size !== this.externalProfiles.length) throw new Error('duplicate');
      const settings = { ...defaults(), ...saved.settings, efficiencyMode: saved.efficiencyMode === true };
      if (settings.reconnectIntervalSeconds === 5 && (saved.shortReconnectIntervalSeconds === 3 || saved.shortReconnectIntervalSeconds === 4)) settings.reconnectIntervalSeconds = saved.shortReconnectIntervalSeconds;
      if (settings.accountVisibility !== 'full') settings.accountVisibility = 'masked';
      if (typeof settings.profileId === 'string' && ![...builtinProfiles, ...this.externalProfiles].some(profile => profile.id === settings.profileId)) {
        settings.profileId = defaultProfile.id; settings.parameters = profileParameters(defaultProfile); settings.autoConnect = false;
      }
      this.settings = this.validatedSettings(settings);
      this.networkPreferences = readNetworkPreferences(saved.networkPreferences,
        id => [...builtinProfiles, ...this.externalProfiles].some(profile => profile.id === id));
      const knownProfiles = new Set([...builtinProfiles, ...this.externalProfiles].map(profile => profile.id));
      for (const record of Array.isArray(saved.savedAccounts) ? saved.savedAccounts : []) {
        if (!record || !knownProfiles.has(record.profileId) || typeof record.username !== 'string' || !record.username ||
            record.username !== record.username.trim() || record.username.length > 200 || /[\r\n\u0000]/.test(record.username) ||
            typeof record.encrypted !== 'string' || !record.encrypted || record.encrypted.length >= 20000 ||
            this.savedAccounts.some(item => item.profileId === record.profileId && item.username === record.username)) continue;
        const { profileId, username, encrypted } = record;
        this.savedAccounts.push({ profileId, username, encrypted, ...(record.startup === true ? { startup: true, autoConnect: record.autoConnect === true } : {}) });
      }
      this.onboardingComplete = saved.onboardingComplete !== false;
      this.appInfo.firstRun = !this.onboardingComplete;
      const cred = saved.credential;
      if (this.settings.rememberPassword && cred && cred.profileId === this.settings.profileId && cred.username === this.settings.username) {
        if (typeof cred.encrypted === 'string' && cred.encrypted.length > 0 && cred.encrypted.length < 20000) {
          this.credential = { profileId: cred.profileId, username: cred.username, encrypted: cred.encrypted };
          this.restoreCredentials();
        } else if (typeof cred.password === 'string' && cred.password.length > 0 && cred.password.length <= 1024 && !/[\r\n\u0000]/.test(cred.password)) {
          // Migrate only through the application's normal data path. Never copy
          // plaintext into the new persisted credential shape or a backup.
          this.memoryCredential = { profileId: cred.profileId, username: cred.username, password: cred.password };
          try {
            const prepared = this.prepareCredential(cred.profileId, cred.username, cred.password, true);
            this.commit({ credential: prepared.credential, memoryCredential: prepared.memoryCredential, settings: { ...this.settings, rememberPassword: prepared.rememberPassword, autoConnect: prepared.rememberPassword && this.settings.autoConnect } });
            if (!prepared.rememberPassword) { this.credentialPendingSave = true; this.credentialMessage = '系统加密暂不可用，旧明文已移除；密码仅在本次运行中使用，可重试加密保存。'; }
          } catch {
            this.settings = { ...this.settings, rememberPassword: false, autoConnect: false };
            this.credentialPendingSave = true;
            this.credentialMessage = '旧密码迁移未完成，原文件可能仍含明文。密码在本次运行中可用，请在密码管理中重试保存。';
          }
        }
      }
      // A locked OS vault must not erase ciphertext or the startup preference.
      // initialize() separately checks that credentials are usable.
      if (!this.credential) this.settings.autoConnect = false;
      if (this.credentialMessage) this.log('warning', this.credentialMessage, false);
      if (!this.appInfo.packaged) this.settings.autoLaunch = false;
    } catch {
      this.settings = defaults(); this.networkPreferences = emptyPreferences(); this.externalProfiles = []; this.credential = null; this.memoryCredential = null; this.savedAccounts = [];
      this.log('warning', '本地配置无法读取，已使用默认设置。原文件将保留至下次保存。', false);
    }
  }
  persist({ settings, profiles, credential, onboardingComplete, networkPreferences, savedAccounts }) {
    const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    const stored = settings.rememberPassword && credential ? { profileId: credential.profileId, username: credential.username, encrypted: credential.encrypted } : null;
    if (stored && (typeof stored.encrypted !== 'string' || !stored.encrypted)) throw new Error('密码尚未加密，未保存本地配置。');
    // Older releases validate settings keys strictly, so keep the optional preference alongside them.
    const { efficiencyMode, ...persistedSettings } = settings;
    const shortInterval = settings.reconnectIntervalSeconds < 5;
    if (shortInterval) persistedSettings.reconnectIntervalSeconds = 5;
    const content = JSON.stringify({ version: 1, settings: persistedSettings, profiles, credential: stored, onboardingComplete, ...(savedAccounts.length ? { savedAccounts } : {}), ...(efficiencyMode ? { efficiencyMode } : {}), ...(shortInterval ? { shortReconnectIntervalSeconds: settings.reconnectIntervalSeconds } : {}), ...(networkPreferences.mode !== 'auto' || networkPreferences.records.length ? { networkPreferences } : {}) }, null, 2);
    if (Buffer.byteLength(content, 'utf8') > 1024 * 1024) throw new Error('本地配置已达容量上限，请移除不用的方案或账号后重试。');
    try { fs.mkdirSync(this.directory, { recursive: true }); fs.writeFileSync(temp, content, { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, this.file); }
    catch { try { fs.unlinkSync(temp); } catch {} throw new Error('无法保存本地配置，请检查文件夹权限。'); }
  }
  commit({ settings = this.settings, profiles = this.externalProfiles, credential = this.credential, memoryCredential = this.memoryCredential, onboardingComplete = this.onboardingComplete, networkPreferences = this.networkPreferences, savedAccounts = this.savedAccounts, preservePreviousAccount = false } = {}) {
    const previous = this.credential;
    const profileChanged = settings.profileId !== this.settings.profileId;
    if (previous && (profileChanged || preservePreviousAccount)) {
      const archived = { ...previous, ...(profileChanged ? { startup: true, autoConnect: this.settings.autoConnect } : {}) };
      savedAccounts = [...savedAccounts.filter(item => item.profileId !== archived.profileId || item.username !== archived.username), archived];
    }
    const knownProfiles = new Set([...builtinProfiles, ...profiles].map(profile => profile.id));
    savedAccounts = savedAccounts.filter(item => knownProfiles.has(item.profileId) && (!credential || item.profileId !== credential.profileId || item.username !== credential.username));
    this.persist({ settings, profiles, credential, onboardingComplete, networkPreferences, savedAccounts });
    this.savedAccounts = savedAccounts;
    this.networkPreferences = networkPreferences;
    this.settings = settings; this.externalProfiles = profiles; this.credential = credential; this.memoryCredential = memoryCredential;
    this.onboardingComplete = onboardingComplete; this.appInfo.firstRun = !onboardingComplete;
    this.credentialRevision++;
  }
  prepareCredential(profileId, username, password, rememberPassword) {
    const memoryCredential = { profileId, username, password };
    if (!rememberPassword) return { credential: null, memoryCredential, rememberPassword: false };
    if (this.credential?.profileId === profileId && this.credential.username === username && this.memoryCredential?.profileId === profileId && this.memoryCredential.username === username && this.memoryCredential.password === password) return { credential: this.credential, memoryCredential, rememberPassword: true };
    if (!this.storageAvailable()) {
      if (this.credential) throw new Error('系统加密暂不可用，原有已保存密码未更改。请稍后重试保存。');
      return { credential: null, memoryCredential, rememberPassword: false };
    }
    try {
      const encrypted = this.safeStorage.encryptString(password);
      if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > 14000 || this.safeStorage.decryptString(encrypted) !== password) throw new Error('verification');
      return { credential: { profileId, username, encrypted: encrypted.toString('base64') }, memoryCredential, rememberPassword: true };
    } catch { throw new Error('系统加密保存未完成，原有密码未更改。请重试，或取消记住密码后仅在本次运行中使用。'); }
  }
  readStoredPassword(credential) {
    if (!credential || !this.storageAvailable()) return '';
    try {
      const password = this.safeStorage.decryptString(Buffer.from(credential.encrypted, 'base64'));
      return typeof password === 'string' && password && password.length <= 1024 && !/[\r\n\u0000]/.test(password) ? password : '';
    } catch { return ''; }
  }
  restoreCredentials() {
    if (!this.credential) return false;
    try {
      const password = this.readStoredPassword(this.credential);
      if (!password) throw new Error('unavailable');
      this.memoryCredential = { profileId: this.credential.profileId, username: this.credential.username, password };
      this.credentialMessage = '';
      return true;
    } catch {
      this.credentialMessage = '系统暂时无法读取已保存密码，原密文已保留。请重试读取；无需立即重新输入密码。';
      return false;
    }
  }
  retryCredentials() {
    if (!this.credential) {
      if (!this.decryptPassword()) throw new Error('没有可重试的已保存或本次运行密码。');
      if (!this.storageAvailable()) throw new Error('系统加密仍暂不可用，本次密码已保留，请稍后重试。');
      return this.setCredentials({ username: this.settings.username, password: this.decryptPassword(), rememberPassword: true });
    }
    if (!this.restoreCredentials()) { this.publish(); throw new Error(this.credentialMessage); }
    return this.publish();
  }
  completeOnboarding(input) {
    keys(input, ['skip', 'username', 'password', 'rememberPassword', 'reconnectIntervalSeconds', 'networkMode', 'appearance'], '首次引导');
    const appearance = input.appearance === undefined ? this.settings.appearance : input.appearance;
    if (appearance !== 'classic' && appearance !== 'liquid') throw new Error('界面外观设置无效。');
    const modeChanged = input.networkMode !== undefined && input.networkMode !== this.networkPreferences.mode;
    if (input.networkMode !== undefined && (!this.network || !modes.includes(input.networkMode))) throw new Error('接入模式无效。');
    const networkPreferences = modeChanged ? { ...this.networkPreferences, mode: input.networkMode } : this.networkPreferences;
    const reconnectIntervalSeconds = input.reconnectIntervalSeconds === undefined ? this.settings.reconnectIntervalSeconds : input.reconnectIntervalSeconds;
    const intervalChanged = reconnectIntervalSeconds !== this.settings.reconnectIntervalSeconds;
    if (input.skip === true) {
      keys(input, ['skip', 'networkMode', 'reconnectIntervalSeconds', 'appearance'], '跳过引导');
      const settings = this.validatedSettings({ ...this.settings, reconnectIntervalSeconds, appearance });
      this.commit({ settings, onboardingComplete: true, networkPreferences });
    } else {
      if (input.skip !== undefined) throw new Error('首次引导选项无效。');
      this.setCredentials({ username: input.username, password: input.password, rememberPassword: input.rememberPassword }, { onboardingComplete: true, reconnectIntervalSeconds, networkPreferences, appearance, notify: false });
    }
    if (intervalChanged) this.cancelMonitorTimer();
    if (modeChanged) void this.onNetworkChanged().catch(() => {});
    if (intervalChanged) this.scheduleMonitor();
    return this.publish();
  }
  log(level, message, publish = true, details) {
    this.logs.unshift({ id: randomUUID(), time: new Date().toISOString(), level, message, ...(details ? { details } : {}) });
    this.logs = this.logs.slice(0, 100);
    if (publish) this.publish();
  }
  snapshot() {
    const available = Boolean(this.decryptPassword());
    const credentialStatus = { storage: this.credential ? 'encrypted' : available ? 'session' : 'none', available, needsRetry: Boolean((this.credential && !available) || (this.credentialPendingSave && available)), message: this.credentialMessage };
    const portalSessionId = this.currentPortalOverview()?.id;
    const savedAccounts = this.savedAccounts.filter(item => item.profileId === this.settings.profileId && item.username !== this.settings.username)
      .map(({ username }) => ({ username, startup: false, encrypted: true }));
    if (this.settings.username) savedAccounts.unshift({ username: this.settings.username, startup: Boolean(this.credential), encrypted: Boolean(this.credential) });
    const selected = this.selectedAccount;
    const selectedAccount = selected && {
      username: selected.username,
      credentialStatus: { storage: selected.saved ? 'encrypted' : selected.password ? 'session' : 'none', available: Boolean(selected.password), needsRetry: Boolean(selected.saveError), message: selected.saveError || '' },
    };
    return structuredClone({ settings: this.settings, portalSessionId, savedAccounts, selectedAccount, sessionUsername: this.session?.username, hasPassword: Boolean(this.credential && available), credentialStatus, ...(this.network ? { network: this.network.view(this.networkPreferences, this.settings.profileId) } : {}), profiles: [...builtinProfiles.map(p => publicProfile(p, true)), ...this.externalProfiles.map(p => publicProfile(p))], connection: { ...this.connection, ...(this.recoveryPhase ? { recoveryPhase: this.recoveryPhase } : {}), refreshing: this.refreshing, canDisconnect: Boolean(this.session || this.connection.status === 'connected'), monitoring: this.monitoring() && (!this.network || Boolean(this.network.current?.record && this.network.usable(this.network.current) && !this.portalChanged(this.network.current))), reconnectPaused: this.reconnectPaused }, logs: this.logs, app: { ...this.appInfo, secureStorage: this.storageAvailable() } });
  }
  currentPortalOverview() {
    const scope = this.network?.current;
    const connected = this.connection.status === 'connected';
    const checking = this.connection.status === 'checking' && this.session;
    if (this.disposed || this.appInfo.platform !== 'win32' || this.settings.profileId !== defaultProfile.id ||
        scope?.profileId !== defaultProfile.id || !this.network.usable(scope) || (!connected && !checking)) {
      this.portalOverview = null;
      return null;
    }
    const cached = this.portalOverview;
    const username = this.session?.username || this.currentAccount().username;
    if (cached?.signal === scope.signal && cached.username === username) return cached;
    if (!connected) return null;
    this.portalOverview = { id: ++this.portalRevision, signal: scope.signal, username };
    return this.portalOverview;
  }
  async getPortalOverview(id, refresh) {
    const entry = this.currentPortalOverview();
    if (!entry || entry.id !== id || typeof refresh !== 'boolean') return null;
    if (!entry.pending && (refresh || entry.value === undefined) && this.connection.status === 'connected') {
      let localAddress;
      const request = this.network.requester(this.network.current, defaultProfile, 5000, address => { localAddress = address; });
      entry.pending = readRuijieOverview(defaultProfile, request).catch(() => ({ status: 'unavailable' })).then(value => {
        entry.pending = null;
        if (this.currentPortalOverview() !== entry) return null;
        entry.value = { ...value, ...(localAddress ? { localAddress } : {}) };
        return entry.value;
      });
    }
    return entry.pending ? await entry.pending : entry.value ?? null;
  }
  publish() { const value = this.snapshot(); this.emit('snapshot', value); return value; }
  assertIdle() { if (this.busy) throw new Error('正在处理网络请求，请稍候。'); }
  validatedSettings(input) {
    keys(input, ['profileId', 'username', 'rememberPassword', 'autoLaunch', 'autoConnect', 'autoReconnect', 'reconnectIntervalSeconds', 'minimizeToTray', 'efficiencyMode', 'appearance', 'accountVisibility', 'parameters'], '设置');
    if (typeof input.profileId !== 'string') throw new Error('连接方案无效。');
    const profile = input.profileId ? this.profile(input.profileId) : null;
    if (typeof input.username !== 'string' || input.username.length > 200 || /[\r\n\u0000]/.test(input.username)) throw new Error('账号格式无效。');
    for (const key of ['rememberPassword', 'autoLaunch', 'autoConnect', 'autoReconnect', 'minimizeToTray', 'efficiencyMode']) if (typeof input[key] !== 'boolean') throw new Error('设置值无效。');
    if (!Number.isInteger(input.reconnectIntervalSeconds) || input.reconnectIntervalSeconds < minInterval || input.reconnectIntervalSeconds > maxInterval) throw new Error(`检测间隔必须是 ${minInterval} 至 ${maxInterval} 秒的整数。`);
    if (input.appearance !== 'classic' && input.appearance !== 'liquid') throw new Error('界面外观设置无效。');
    if (!profile) keys(input.parameters, [], '未选择方案时的连接参数');
    return { ...input, username: input.username.trim(), parameters: profile ? profileParameters(profile, input.parameters) : {} };
  }
  saveSettings(patch) {
    this.assertIdle();
    keys(patch, ['profileId', 'username', 'rememberPassword', 'autoLaunch', 'autoConnect', 'autoReconnect', 'reconnectIntervalSeconds', 'minimizeToTray', 'efficiencyMode', 'parameters'], '设置');
    const previousSettings = this.settings;
    const changedProfile = patch.profileId !== undefined && patch.profileId !== this.settings.profileId;
    if (changedProfile && (this.session || this.connection.status === 'connected')) throw new Error('请先断开当前认证，再切换连接方案。');
    const archived = changedProfile ? this.savedAccounts.find(item => item.profileId === patch.profileId && item.startup) : null;
    const next = this.validatedSettings({ ...this.settings, ...(changedProfile ? { username: archived?.username ?? '', rememberPassword: Boolean(archived), autoConnect: archived?.autoConnect ?? false } : {}), ...patch, parameters: changedProfile ? (patch.parameters || {}) : (patch.parameters || this.settings.parameters) });
    const changedIdentity = next.profileId !== this.settings.profileId || next.username !== this.settings.username;
    if (changedIdentity && (this.session || this.connection.status === 'connected')) throw new Error('请先断开当前认证，再更改账号或连接方案。');
    const credential = next.rememberPassword ? (changedIdentity ? (archived?.username === next.username ? archived : null) : this.credential) : null;
    const archivedPassword = archived && credential === archived ? this.readStoredPassword(archived) : '';
    const memoryCredential = changedIdentity ? (archivedPassword ? { profileId: next.profileId, username: next.username, password: archivedPassword } : null) : this.memoryCredential;
    if (!this.storageAvailable() && !credential) next.rememberPassword = false;
    if (patch.autoConnect === true && !next.profileId) throw new Error('请先前往「连接方案」选择连接方案，再启用自动连接。');
    if (patch.autoConnect === true && (!next.rememberPassword || !credential || !this.decryptPassword())) throw new Error('请先在「应用设置 → 密码管理」保存账号密码，再启用自动连接。');
    if (!next.rememberPassword || (changedIdentity && !credential)) next.autoConnect = false;
    if (next.autoConnect && !credential) throw new Error('请先在「应用设置 → 密码管理」保存账号密码，再启用自动连接。');
    if (next.autoConnect && this.profile(next.profileId).protocol === 'http' && !this.profile(next.profileId).operations.status) throw new Error('启用自动连接需要方案提供只读状态查询。');
    const changedAutoLaunch = next.autoLaunch !== previousSettings.autoLaunch;
    if (changedAutoLaunch) {
      try { next.autoLaunch = this.autoLaunch(next.autoLaunch); }
      catch (error) { this.refreshAutoLaunch(previousSettings); this.publish(); throw error; }
    }
    try { this.commit({ settings: next, credential, memoryCredential }); }
    catch (error) {
      if (changedAutoLaunch) {
        try {
          const restored = this.autoLaunch(previousSettings.autoLaunch);
          if (restored !== previousSettings.autoLaunch) throw new Error('rollback');
        } catch {
          this.refreshAutoLaunch({ ...previousSettings, autoLaunch: next.autoLaunch });
          this.publish();
          throw new Error('本地配置保存失败，系统自启动设置也未能恢复，请在系统启动应用中核对实际状态。');
        }
      }
      throw error;
    }
    if (changedIdentity || !next.rememberPassword) { this.credentialMessage = ''; this.credentialPendingSave = false; }
    const changedContext = changedIdentity || JSON.stringify(next.parameters) !== JSON.stringify(previousSettings.parameters);
    if (changedContext) {
      this.network?.invalidate();
      this.stopMonitoring(); this.reconnectContext = null; this.reconnectWarning = false;
    }
    if (!next.autoReconnect) this.stopMonitoring();
    if (!previousSettings.autoReconnect && next.autoReconnect && this.connection.status === 'connected' && !changedContext) {
      this.reconnectPaused = false;
      this.armMonitoring();
    }
    if (next.reconnectIntervalSeconds !== previousSettings.reconnectIntervalSeconds) { this.cancelMonitorTimer(); this.scheduleMonitor(); }
    if (changedProfile) { this.selectedAccount = null; this.connection = IDLE(Boolean(next.profileId)); }
    return this.publish();
  }
  setAppearance(value) {
    // 界面外观切换与网络状态无关：不受连接忙碌限制，仅持久化并广播快照。
    if (value !== 'classic' && value !== 'liquid') throw new Error('界面外观设置无效。');
    if (value === this.settings.appearance) return this.snapshot();
    this.commit({ settings: { ...this.settings, appearance: value } });
    return this.publish();
  }
  setAccountVisibility(value) {
    if (value !== 'masked' && value !== 'full') throw new Error('账号显示方式无效。');
    if (value === this.settings.accountVisibility) return this.snapshot();
    this.commit({ settings: { ...this.settings, accountVisibility: value } });
    return this.publish();
  }
  enableEfficiencyMode() {
    this.commit({ settings: { ...this.settings, minimizeToTray: true, efficiencyMode: true } });
    return this.publish();
  }
  refreshAutoLaunch(fallback) {
    let actual = fallback.autoLaunch;
    try { const value = this.readAutoLaunch?.(); if (typeof value === 'boolean') actual = value; }
    catch { /* Report the failed operation even when a system state read fails. */ }
    this.settings = { ...fallback, autoLaunch: actual };
  }
  setCredentials(input, { onboardingComplete = this.onboardingComplete, reconnectIntervalSeconds = this.settings.reconnectIntervalSeconds, networkPreferences = this.networkPreferences, appearance = this.settings.appearance, notify = true } = {}) {
    // Saving credentials remains available while a read-only startup check runs.
    // Commit before changing any active session or reconnect context.
    keys(input, ['username', 'password', 'rememberPassword'], '账号密码');
    const username = typeof input.username === 'string' ? input.username.trim() : '';
    if (!username || username.length > 200 || /[\r\n\u0000]/.test(username)) throw new Error('账号格式无效。');
    if (typeof input.password !== 'string' || !input.password || input.password.length > 1024 || /[\r\n\u0000]/.test(input.password)) throw new Error('密码格式无效。');
    if (input.rememberPassword !== undefined && typeof input.rememberPassword !== 'boolean') throw new Error('记住密码设置无效。');
    const changedIdentity = username !== this.settings.username;
    const prepared = this.prepareCredential(this.settings.profileId, username, input.password, input.rememberPassword ?? true);
    const settings = this.validatedSettings({ ...this.settings, username, rememberPassword: prepared.rememberPassword, reconnectIntervalSeconds, appearance, ...((changedIdentity || !prepared.rememberPassword) ? { autoConnect: false } : {}) });
    this.commit({ settings, credential: prepared.credential, memoryCredential: prepared.memoryCredential, onboardingComplete, networkPreferences });
    this.credentialPendingSave = Boolean((input.rememberPassword ?? true) && !prepared.rememberPassword);
    this.credentialMessage = !prepared.rememberPassword && (input.rememberPassword ?? true) ? '系统加密暂不可用，密码仅在本次运行中使用；启动自动连接已关闭。' : '';
    if (changedIdentity) { this.stopMonitoring(); this.reconnectContext = null; this.reconnectWarning = false; }
    // 会话与离线上下文也同步新密码，避免后续静默检查沿用旧凭据。
    for (const context of [this.session, this.reconnectContext]) {
      if (context?.profileId === this.settings.profileId && context.username === username) context.password = input.password;
    }
    if (this.sameReconnectIdentity(this.session)) this.reconnectContext = { ...this.session };
    // 已登录时身份变化：保留当前会话，并按守护设置重新布防（手动暂停状态不受影响）。
    if (changedIdentity && this.connection.status === 'connected') this.armMonitoring();
    if (notify) return this.publish();
  }
  decryptPassword() {
    // Decrypt once at startup or explicit retry, never for every UI snapshot.
    return this.memoryCredential?.profileId === this.settings.profileId && this.memoryCredential.username === this.settings.username ? this.memoryCredential.password : '';
  }
  accountRecord(username) {
    if (this.credential?.username === username) return this.credential;
    return this.savedAccounts.find(item => item.profileId === this.settings.profileId && item.username === username);
  }
  saveConnectedAccount(context) {
    const { profileId, username, password } = context;
    const prepared = this.prepareCredential(profileId, username, password, true);
    if (!prepared.credential) throw new Error('系统加密暂不可用，密码仅在本次运行中使用。');
    if (!this.settings.username || username === this.settings.username) {
      this.commit({ settings: { ...this.settings, username, rememberPassword: true, parameters: context.parameters }, credential: prepared.credential, memoryCredential: prepared.memoryCredential });
      this.credentialPendingSave = false;
      this.credentialMessage = '';
    } else {
      this.commit({ settings: { ...this.settings, parameters: context.parameters }, savedAccounts: [...this.savedAccounts.filter(item => item.profileId !== profileId || item.username !== username), prepared.credential] });
    }
  }
  retryAccountSave() {
    this.assertIdle();
    const active = this.selectedAccount;
    if (!active?.password || active.profileId !== this.settings.profileId) throw new Error('没有可保存的本次账号密码。');
    this.saveConnectedAccount(active);
    active.saved = true;
    active.saveError = '';
    return this.publish();
  }
  setStartupAccount(username) {
    this.assertIdle();
    const record = this.accountRecord(username);
    const password = this.readStoredPassword(record);
    if (!password) throw new Error('请先保存并确认能读取该账号的密码。');
    if (this.credential === record) return this.snapshot();
    const active = this.selectedAccount || (this.session && {
      ...this.session, password: this.session.password || (this.session.username === this.settings.username ? this.decryptPassword() : ''),
      saved: Boolean(this.accountRecord(this.session.username)),
    });
    this.commit({ settings: { ...this.settings, username: record.username, rememberPassword: true }, credential: record,
      memoryCredential: { profileId: record.profileId, username: record.username, password }, preservePreviousAccount: true });
    this.credentialMessage = '';
    this.credentialPendingSave = false;
    this.selectedAccount = active || null;
    return this.publish();
  }
  async connectAccount(input) {
    this.assertIdle();
    keys(input, ['profileId', 'username', 'password', 'rememberPassword', 'parameters', 'replace', 'acceptExisting'], '账号连接请求');
    if (input.profileId !== this.settings.profileId) throw new Error('连接方案已变化，请重新选择账号。');
    if (input.replace !== undefined && typeof input.replace !== 'boolean') throw new Error('账号切换选项无效。');
    if (input.acceptExisting !== undefined && typeof input.acceptExisting !== 'boolean') throw new Error('账号连接选项无效。');
    const { profileId, replace, acceptExisting, ...fields } = input;
    const next = this.validatedSettings({ ...this.settings, username: fields.username, rememberPassword: fields.rememberPassword ?? false, parameters: fields.parameters ?? this.settings.parameters });
    if (!next.username) throw new Error('请输入校园网账号。');
    const recognizeOnline = acceptExisting === true && !replace && next.username === this.currentAccount().username;
    if (recognizeOnline && this.connection.status === 'connected') return this.snapshot();
    if (fields.password !== undefined && (typeof fields.password !== 'string' || fields.password.length > 1024 || /[\r\n\u0000]/.test(fields.password))) throw new Error('密码格式无效。');
    const record = this.accountRecord(next.username);
    const selected = this.selectedAccount;
    const stored = next.username === this.settings.username ? this.decryptPassword() || this.readStoredPassword(record) : this.readStoredPassword(record);
    const password = fields.password || (selected?.username === next.username && selected.password) || stored;
    if (!password) {
      if (recognizeOnline) {
        const status = await this.checkStatus({ observeOnly: true });
        if (status.connection.status === 'connected') return status;
      }
      throw new Error(record ? '无法读取已保存密码，请重新输入密码。' : '请输入校园网密码。');
    }
    let previousScope;
    if (this.session || this.connection.status === 'connected') {
      if (!replace) throw new Error('当前设备已认证，请先确认注销后再切换账号。');
      previousScope = this.network?.current;
      if (this.network && !this.network.usable(previousScope)) throw new Error('网络已变化，请先检测当前连接。');
      const result = await this.disconnect({ expectedScope: previousScope });
      if (result.connection.status !== 'idle' || result.connection.canDisconnect) return result;
    }
    const usingStoredPassword = Boolean(record && (stored === password || selected?.username === next.username && selected.saved && selected.password === password));
    return this.connect({ profileId, username: next.username, password, parameters: next.parameters, rememberPassword: fields.rememberPassword ?? false },
      { account: true, saveAccount: Boolean(fields.password && fields.rememberPassword), usingStoredPassword, previousScope, recognizeOnline });
  }
  connectCurrent() {
    const active = this.selectedAccount;
    return active ? this.connectAccount({ profileId: active.profileId, username: active.username, parameters: active.parameters, acceptExisting: true }) : this.connect({});
  }
  async connect(input, { automatic = false, networkScope, account = false, saveAccount = false, usingStoredPassword = false, previousScope, recognizeOnline = false } = {}) {
    if (this.disposed) throw new Error('应用已停止，无法继续连接。');
    this.assertIdle();
    keys(input, ['profileId', 'username', 'password', 'rememberPassword', 'parameters'], '连接请求');
    if (input.password !== undefined && (typeof input.password !== 'string' || input.password.length > 1024 || /[\r\n\u0000]/.test(input.password))) throw new Error('密码格式无效。');
    const next = this.validatedSettings({ ...this.settings, profileId: input.profileId ?? this.settings.profileId, username: input.username ?? this.settings.username, rememberPassword: input.rememberPassword ?? this.settings.rememberPassword, parameters: input.parameters ?? this.settings.parameters });
    const chosenProfile = this.profile(next.profileId);
    if (this.network) {
      networkScope ??= await this.network.open(chosenProfile, next.parameters, this.networkPreferences, { trustedOnly: automatic, manual: !automatic });
      this.assertIdle();
      if (automatic && (!networkScope?.record || !this.network.usable(networkScope) || this.reconnectPaused)) return this.snapshot();
      if (!this.network.usable(networkScope)) throw this.network.waitError(this.networkPreferences.mode);
      if (previousScope && !sameNetworkAdapter(networkScope.adapter, previousScope.adapter)) throw new Error('网络已变化，请重新确认账号切换。');
      next.accountVisibility = this.settings.accountVisibility;
      next.minimizeToTray = this.settings.minimizeToTray;
      next.efficiencyMode = this.settings.efficiencyMode;
    }
    if (account && next.profileId !== this.settings.profileId) throw new Error('连接方案已变化，请重新选择账号。');
    if (!next.username) throw new Error('请输入校园网账号。');
    if (this.session || this.connection.status === 'connected') throw new Error('当前已有认证会话，请先检查状态或断开后重试。');
    const sameIdentity = next.profileId === this.settings.profileId && next.username === this.settings.username;
    const changedContext = !sameIdentity || JSON.stringify(next.parameters) !== JSON.stringify(this.settings.parameters);
    const password = input.password || (sameIdentity ? this.decryptPassword() : '');
    if (!password) throw new Error(this.credential ? '已保存密码暂不可读取，请先重试读取已保存密码。' : '请输入校园网密码。');
    let credential = automatic ? this.credential : null;
    if (automatic && !this.sameReconnectIdentity(next)) throw new Error('认证身份已变化，请手动连接。');
    if (automatic && this.portalChanged(networkScope)) return this.snapshot();
    if (!automatic && !account) {
      const prepared = this.prepareCredential(next.profileId, next.username, password, next.rememberPassword);
      next.rememberPassword = prepared.rememberPassword;
      if (!next.rememberPassword) next.autoConnect = false;
      this.commit({ settings: next, credential: prepared.credential, memoryCredential: prepared.memoryCredential });
      credential = prepared.credential;
      this.credentialPendingSave = Boolean(input.rememberPassword && !prepared.rememberPassword);
      this.credentialMessage = input.rememberPassword && !prepared.rememberPassword ? '系统加密暂不可用，密码仅在本次运行中使用；启动自动连接已关闭。' : '';
    }
    if (changedContext) { this.stopMonitoring(); this.reconnectContext = null; this.reconnectWarning = false; }
    if (networkScope) this.network.current = networkScope;
    this.networkStartup = false;
    if (!account) {
      this.credential = credential;
      this.settings = next;
      if (!automatic) this.selectedAccount = null;
    }
    const credentialRevision = this.credentialRevision;
    const initialAccountRecord = saveAccount ? this.accountRecord(next.username) : null;
    const sessionContext = () => ({ profileId: next.profileId, username: next.username, parameters: next.parameters, ...(account || credentialRevision === this.credentialRevision ? { password } : this.settings.profileId === next.profileId && this.settings.username === next.username && this.decryptPassword() ? { password: this.decryptPassword() } : {}) });
    const profile = this.profile();
    const generation = this.monitorGeneration;
    // A new login attempt starts a fresh interval after it finishes. An older
    // pending timer must not query or retry immediately after that attempt.
    this.cancelMonitorTimer();
    this.busy = true;
    this.connection = { status: 'connecting', message: '正在向校园网认证服务器提交认证…' };
    this.log('info', '正在连接校园网。');
    try {
      const result = await this.perform(profile, 'login', { username: next.username, password, parameters: next.parameters, ...(account && !automatic ? { requireNewLogin: true } : {}) }, networkScope);
      if (this.disposed || (networkScope && !this.network.usable(networkScope))) return this.snapshot();
      if (account && !automatic && result.alreadyOnline) {
        if (!recognizeOnline) throw new CampusError('当前设备已有认证会话，请确认注销后再切换账号。', 'SESSION_EXISTS');
        this.connection = { status: 'connected', message: result.message, ip: result.ip, portalUrl: result.portalUrl, checkedAt: new Date().toISOString() };
        if (!networkScope || networkScope.record) this.armMonitoring();
        this.log('success', '状态查询：当前已通过校园网认证。', false);
        return this.publish();
      }
      if (networkScope && !automatic && result.online) {
        let verified = result;
        if (profile.protocol === 'http') {
          try { verified = await this.perform(profile, 'status', { username: '', parameters: next.parameters }, networkScope); }
          catch { verified = null; }
        }
        if (verified?.online) await this.network.confirmOnline(networkScope, verified.portalUrl);
      }
      if (networkScope && !this.network.usable(networkScope)) return this.snapshot();
      if (account && !automatic && result.online !== true) throw new CampusError('暂未确认登录成功，请先检测网络。', 'VERIFY_FAILED');
      this.session = sessionContext();
      if (account && !automatic) {
        const previous = this.selectedAccount;
        this.selectedAccount = { ...this.session, saved: usingStoredPassword, saveError: previous?.username === next.username && previous.password === password ? previous.saveError : '' };
        if (saveAccount) {
          try {
            if (this.accountRecord(next.username) !== initialAccountRecord) throw new Error('该账号的保存信息刚被修改，请核对后再保存。');
            this.saveConnectedAccount(this.session);
            this.selectedAccount.saved = true;
            this.selectedAccount.saveError = '';
          } catch (error) { this.selectedAccount.saveError = error.message; }
        } else if (!this.settings.username || JSON.stringify(next.parameters) !== JSON.stringify(this.settings.parameters)) {
          try {
            const firstAccount = !this.settings.username;
            this.commit({ settings: { ...this.settings, parameters: next.parameters, ...(firstAccount ? { username: next.username, rememberPassword: false } : {}) },
              ...(firstAccount ? { memoryCredential: this.session } : {}) });
          } catch (error) { this.log('warning', error.message, false); }
        }
      }
      this.connection = { status: 'connected', message: result.message, ip: result.ip, portalUrl: result.portalUrl, since: new Date().toISOString() };
      if (generation === this.monitorGeneration && !this.disposed) {
        if (!automatic) this.reconnectPaused = false;
        this.reconnectContext = { ...this.session };
        this.reconnectWarning = false;
        this.armMonitoring();
      }
      this.log('success', '校园网认证成功。', false);
    } catch (error) {
      if (networkScope && !this.network.usable(networkScope)) return this.snapshot();
      if (!this.disposed && error instanceof CampusError && error.code === 'VERIFY_FAILED') {
        this.session = sessionContext();
        if (account && !automatic) delete this.session.password;
      }
      if (error instanceof CampusError && error.code === 'CAPTCHA_REQUIRED') { this.stopMonitoring(); this.reconnectContext = null; }
      const sessionExists = error instanceof CampusError && error.code === 'SESSION_EXISTS';
      const changed = networkScope?.record && error instanceof CampusError && error.code === 'NETWORK_PORTAL_CHANGED';
      if (changed) this.blockPortal(networkScope);
      this.connection = { status: sessionExists ? 'connected' : 'error', message: changed ? '校园网认证门户已变化，请手动检查后重新记住。' : this.networkError(error) };
      this.log(sessionExists ? 'info' : 'error', this.connection.message, false, this.errorDetails(error));
    }
    finally { this.busy = false; this.lastStatusCheck = this.now(); this.scheduleMonitor(); this.resumeNetworkCheck(); }
    return this.publish();
  }
  networkError(error) { return error instanceof CampusError ? error.message : '操作未完成，请检查校园网络或打开认证页重试。'; }
  errorDetails(error) { return { code: error instanceof CampusError ? error.code : 'REQUEST_FAILED', requests: error instanceof CampusError && Array.isArray(error.diagnostics) ? error.diagnostics : [] }; }
  async disconnect({ expectedScope } = {}) {
    // The user's intent to log out cancels reconnection immediately, even if
    // another request is busy or the logout request itself later fails.
    this.reconnectPaused = true;
    this.recoveryPhase = null;
    this.networkStartup = false;
    this.stopMonitoring();
    this.network?.invalidate();
    this.reconnectContext = null;
    this.publish();
    this.assertIdle();
    this.profile();
    const context = this.session || this.currentAccount();
    this.busy = true;
    this.connection = { ...this.connection, status: 'disconnecting', message: '正在退出校园网认证…' }; this.publish();
    let scope;
    try {
      const profile = this.profile(context.profileId);
      if (this.network) {
        scope = await this.network.open(profile, context.parameters, this.networkPreferences, { manual: true });
        if (!this.network.usable(scope)) throw this.network.waitError(this.networkPreferences.mode);
        if (expectedScope && !sameNetworkAdapter(scope.adapter, expectedScope.adapter)) throw new CampusError('网络已变化，未执行注销，请重新确认账号切换。', 'NETWORK_CHANGED');
      }
      await this.perform(profile, 'logout', context, scope);
      if (scope && !this.network.usable(scope)) return this.snapshot();
      this.session = null;
      this.connection = { status: 'idle', message: '已退出校园网认证。' };
      this.log('info', '已退出校园网认证。', false);
    } catch (error) {
      if (scope && !this.network.usable(scope)) return this.snapshot();
      this.connection = { status: 'error', message: this.networkError(error) };
      this.log('error', this.connection.message, false, this.errorDetails(error));
    }
    finally { this.busy = false; this.resumeNetworkCheck(); }
    return this.publish();
  }
  perform(profile, action, context, scope) {
    return this.operation(profile, action, scope ? {
      ...context, networkRequester: scope.request, approvedPortal: scope.manual ? undefined : scope.record?.portal,
    } : context);
  }
  async checkStatus({ silent = false, networkScope, candidateOnly = false, allowWaiting = false, observeOnly = false, foregroundCheck, onOffline } = {}) {
    if (this.disposed || !this.settings.profileId) return this.snapshot();
    this.assertIdle();
    const active = this.session || this.currentAccount();
    if (this.network) {
      networkScope ??= await this.network.open(this.profile(), active.parameters, this.networkPreferences, { trustedOnly: silent, manual: !silent });
      this.assertIdle();
      if (!this.network.usable(networkScope)) {
        if (silent || allowWaiting) return this.publish();
        throw this.network.waitError(this.networkPreferences.mode);
      }
      this.network.current = networkScope;
    }
    const previous = this.connection;
    this.lastStatusError = '';
    this.busy = true;
    this.lastStatusCheck = this.now();
    this.lastStatusScope = networkScope ?? null;
    this.refreshing = true;
    if (!silent) this.connection = { ...previous, status: 'checking', message: '正在查询校园网认证状态…' };
    if (!candidateOnly) this.publish();
    try {
      const username = silent && networkScope && !networkScope.record ? '' : active.username;
      const result = await this.perform(this.profile(), 'status', { username, parameters: active.parameters }, networkScope);
      if (networkScope && !this.network.usable(networkScope)) return this.snapshot();
      if (candidateOnly) { if (result.portalUrl) this.network.markCandidate(networkScope); return this.snapshot(); }
      if (foregroundCheck && networkScope?.record) {
        try { await this.network.sourceRoute(networkScope, networkScope.record.portal); }
        catch {
          if (this.network.usable(networkScope)) {
            this.network.invalidate();
            this.resetNetworkConnection();
            this.foregroundWaiting = foregroundCheck;
            this.publish();
          }
          return this.snapshot();
        }
      }
      if (networkScope && !silent && result.online) {
        await this.network.confirmOnline(networkScope, result.portalUrl);
        const proof = this.network.proof;
        if (networkScope.record && proof?.scope === networkScope && proof.portal === networkScope.record.portal) this.blockedPortalRecords.delete(networkScope.record.id);
      }
      if (networkScope && !this.network.usable(networkScope)) return this.snapshot();
      this.connection = { status: result.online ? 'connected' : 'idle', message: result.message, ip: result.ip, portalUrl: result.portalUrl, checkedAt: new Date().toISOString(), ...(result.online && previous.since ? { since: previous.since } : {}) };
      if (!result.online) { this.session = null; onOffline?.(); }
      else if (!this.session && !observeOnly) this.session = { profileId: active.profileId, username: active.username, parameters: active.parameters };
      if (result.online && (!networkScope || networkScope.record || !silent)) this.armMonitoring();
      if (!silent || previous.status !== this.connection.status) this.log(result.online ? 'success' : 'info', result.online ? '状态查询：当前已通过校园网认证。' : '状态查询：当前尚未认证。', false);
    } catch (error) {
      if (networkScope && !this.network.usable(networkScope)) return this.snapshot();
      this.lastStatusError = error.code || 'REQUEST_FAILED';
      if (candidateOnly) return this.snapshot();
      const changed = networkScope?.record && this.lastStatusError === 'NETWORK_PORTAL_CHANGED';
      if (changed) this.blockPortal(networkScope);
      const message = changed ? '校园网认证门户已变化，请手动检查后重新记住。' : this.networkError(error);
      this.connection = { status: 'error', message, checkedAt: previous.checkedAt, ...(networkScope?.record ? { awaitingConfirmation: true } : {}) };
      if (!silent || previous.status !== 'error' || previous.message !== this.connection.message) this.log('warning', this.connection.message, false, this.errorDetails(error));
    }
    finally {
      this.busy = false; this.refreshing = false;
      if (candidateOnly || (networkScope && !this.network.usable(networkScope))) this.publish();
      if (this.network) this.scheduleMonitor();
      this.resumeNetworkCheck();
    }
    return this.publish();
  }
  async refreshStatus() {
    // Background reads must never race an explicit authentication action or spam logs.
    if (this.disposed || !this.settings.profileId || !this.settings.autoReconnect || this.reconnectPaused || this.busy || this.now() - this.lastStatusCheck < 5000) return this.snapshot();
    return this.network ? this.runNetworkCheck() : this.checkStatus({ silent: true });
  }
  async refreshForegroundStatus(isForeground = () => true) {
    if (!isForeground() || this.disposed || !this.settings.profileId) return this.snapshot();
    if (!this.network) return this.refreshStatus();
    if (this.busy || this.networkRunning) {
      this.foregroundPending = isForeground;
      return this.snapshot();
    }

    const profile = this.profile();
    const preferences = this.networkPreferences;
    this.foregroundWaiting = null;
    this.networkRunning = true;
    try {
      const scope = await this.network.open(profile, this.currentAccount().parameters, preferences, { trustedOnly: true, budget: 2200 });
      if (!isForeground() || this.disposed || this.busy || profile.id !== this.settings.profileId || preferences !== this.networkPreferences) return this.snapshot();
      if (!scope?.record || !this.network.usable(scope)) {
        if (preferences.records.some(record => record.profileId === profile.id)) this.foregroundWaiting = isForeground;
        if (this.network.current?.record?.profileId === profile.id && this.connection.status === 'connected') {
          this.network.invalidate();
          this.cancelMonitorTimer();
          this.resetNetworkConnection();
          return this.publish();
        }
        return this.snapshot();
      }
      if (this.portalChanged(scope)) return this.snapshot();
      const last = this.lastStatusScope;
      if (last?.signal === scope.signal && sameNetworkAdapter(last.adapter, scope.adapter) &&
          last.record?.id === scope.record.id && this.now() - this.lastStatusCheck < 5000) return this.snapshot();

      if (this.connection.status !== 'connected') this.recoveryPhase = 'checking';
      await this.checkStatus({ silent: true, networkScope: scope, observeOnly: true, foregroundCheck: isForeground });
    } finally { this.finishNetworkCheck(); }
    return this.snapshot();
  }
  finishNetworkCheck() {
    const hadRecovery = this.recoveryPhase !== null;
    this.recoveryPhase = null;
    this.networkRunning = false;
    this.scheduleMonitor();
    this.resumeNetworkCheck();
    if (hadRecovery) this.publish();
  }
  resetNetworkConnection() {
    const restoring = this.connection.status === 'connected' || this.connection.awaitingConfirmation || this.monitoring() || this.recoveryPhase;
    this.session = null;
    this.connection = IDLE(Boolean(this.settings.profileId));
    if (!restoring || !this.networkPreferences.records.some(record => record.profileId === this.settings.profileId) ||
        this.network.onUnrememberedNetwork(this.settings.profileId, this.networkPreferences)) return;
    this.connection.awaitingConfirmation = true;
    this.connection.message = '校园网链路已变化，等待确认认证状态。';
    if (!this.reconnectPaused && (this.settings.autoReconnect || this.settings.autoConnect)) this.recoveryPhase = 'checking';
  }
  async onNetworkChanged({ routeOnly = false } = {}) {
    if (this.network) {
      if (!routeOnly) {
        if (!this.network.observationChanged(this.networkPreferences.mode)) return this.snapshot();
        this.network.invalidate();
        this.cancelMonitorTimer();
        this.resetNetworkConnection();
        this.publish();
      }
      const snapshot = await this.runNetworkCheck({ recovery: true, routeOnly });
      const waiting = this.foregroundWaiting;
      if (waiting && !this.networkRunning) {
        this.foregroundWaiting = null;
        return this.refreshForegroundStatus(waiting);
      }
      return snapshot;
    }
    // Called by the interface watcher when the active network changed, for
    // example because campus Wi-Fi was just joined. Unlike a focus refresh
    // this follows a real state change, so it may bypass the five second read
    // throttle; the busy guard still serializes it with explicit user actions.
    if (this.disposed || !this.settings.profileId || this.busy) return this.snapshot();
    if (this.monitoring()) return this.monitorTick();
    if (!this.settings.autoReconnect || this.reconnectPaused) return this.snapshot();
    return this.checkStatus({ silent: true });
  }
  resumeNetworkCheck() {
    if (this.busy || this.networkRunning || this.disposed) return;
    if (this.networkPending) {
      const routeOnly = this.networkPending === 'route';
      this.networkPending = null;
      queueMicrotask(() => {
        void this.runNetworkCheck({ recovery: true, routeOnly }).catch(() => {}).finally(() => this.resumeNetworkCheck());
      });
    } else if (this.foregroundPending) {
      const pending = this.foregroundPending;
      this.foregroundPending = null;
      queueMicrotask(() => { void this.refreshForegroundStatus(pending).catch(() => {}); });
    }
  }

  async runNetworkCheck({ recovery = false, routeOnly = false } = {}) {
    if (this.disposed || !this.settings.profileId || this.reconnectPaused || (!this.settings.autoReconnect && !this.settings.autoConnect)) return this.snapshot();
    if (this.busy || this.networkRunning) {
      if (recovery && (!routeOnly || !this.networkPending)) this.networkPending = routeOnly ? 'route' : 'change';
      return this.snapshot();
    }
    const generation = this.monitorGeneration;
    const profile = this.profile();
    const parameters = this.currentAccount().parameters;
    const canContinue = () => !this.disposed && !this.reconnectPaused && generation === this.monitorGeneration && profile.id === this.settings.profileId;
    const previous = this.network.current;
    this.networkRunning = true;
    try {
      let scope = await this.network.open(profile, parameters, this.networkPreferences, { budget: recovery ? 2200 : 0 });
      if (!canContinue() || this.busy) return this.snapshot();
      if (routeOnly) {
        const sameRoute = previous && scope && sameNetworkAdapter(previous.adapter, scope.adapter) && previous.record?.id === scope.record?.id;
        if (sameRoute && (!this.networkStartup || this.portalChanged(scope))) return this.snapshot();
        if (!previous && !scope) return this.snapshot();
        if (previous && !sameRoute) {
          this.network.invalidate();
          this.resetNetworkConnection();
          scope = await this.network.open(profile, parameters, this.networkPreferences, { budget: 2200 });
          if (!canContinue() || this.busy) return this.snapshot();
        }
      }
      this.network.current = scope;
      if (!scope?.record) {
        this.cancelMonitorTimer();
        if (!scope) return this.publish();
        if (this.connection.awaitingConfirmation) this.connection = IDLE(true);
        if (!this.network.canProbe(scope)) return this.publish();
        return await this.checkStatus({ silent: true, networkScope: scope, candidateOnly: scope.adapter.type === 'wireless' });
      }
      if (this.portalChanged(scope) || (!recovery && !this.networkStartup && !this.monitoring())) return this.publish();
      const starting = this.networkStartup;
      const startup = starting && this.startupCredentials();
      if (this.connection.status !== 'connected') this.recoveryPhase = 'checking';
      const verify = networkScope => this.checkStatus({
        silent: true, networkScope,
        onOffline: () => {
          const credentials = startup ? this.startupCredentials() : this.monitoring() && this.reconnectCredentials();
          this.recoveryPhase = credentials ? 'reconnecting' : null;
        },
      });
      await verify(scope);
      for (const delay of recovery ? [1000, 3000] : []) {
        if (!canContinue() || !this.network.usable(scope) || !transientStatusErrors.has(this.lastStatusError)) break;
        try { await this.networkWait(delay, undefined, { signal: scope.signal }); } catch { break; }
        if (!canContinue() || this.busy || !this.network.usable(scope)) break;
        const retry = await this.network.open(profile, parameters, this.networkPreferences, { trustedOnly: true, budget: 2200 });
        if (!this.network.usable(retry) || !canContinue() || this.busy || retry.record.id !== scope.record.id) break;
        scope = retry;
        await verify(scope);
      }
      if (!canContinue() || this.busy || !this.network.usable(scope) || this.portalChanged(scope)) return this.snapshot();
      if (this.connection.status === 'connected' || (starting && !startup)) this.networkStartup = false;
      if (this.connection.status !== 'idle' || (!startup && !this.monitoring())) return this.snapshot();
      const credentials = startup ? this.startupCredentials() : this.reconnectCredentials();
      if (!credentials) {
        if (!this.reconnectWarning) this.log('warning', '校园网已断开，当前没有可用密码，请手动连接。', false);
        this.reconnectWarning = true;
        return this.publish();
      }
      return await this.connect(credentials, { automatic: true, account: !startup && Boolean(this.selectedAccount), networkScope: { ...scope, request: this.network.requester(scope, profile, 0) } });
    } finally { this.finishNetworkCheck(); }
  }

  setNetworkMode(mode) {
    this.assertIdle();
    if (!this.network || !modes.includes(mode)) throw new Error('接入模式无效。');
    this.commit({ networkPreferences: { ...this.networkPreferences, mode } });
    void this.onNetworkChanged().catch(() => {});
    return this.snapshot();
  }

  async rememberNetwork() {
    this.assertIdle();
    if (!this.network) throw new Error('当前系统不支持记录校园网。');
    const proof = this.network.proof;
    if (proof) {
      this.network.proof = null;
      await this.network.confirmOnline(proof.scope, proof.portal);
    }
    this.assertIdle();
    const { record, records } = this.network.remember(this.settings.profileId, this.networkPreferences.records);
    this.commit({ networkPreferences: { ...this.networkPreferences, records } });
    this.blockedPortalRecords.delete(record.id);
    this.network.current = { ...this.network.proof.scope, record, manual: false };
    this.armMonitoring();
    return this.publish();
  }

  forgetNetwork(id) {
    this.assertIdle();
    if (!this.network || typeof id !== 'string' || !this.networkPreferences.records.some(record => record.id === id)) throw new Error('找不到该校园网记录。');
    const records = this.networkPreferences.records.filter(record => record.id !== id);
    this.commit({ networkPreferences: { ...this.networkPreferences, records } });
    this.blockedPortalRecords.delete(id);
    if (this.network.current?.record?.id === id) {
      this.network.canProbe(this.network.current);
      this.network.invalidate();
      this.cancelMonitorTimer();
    }
    return this.publish();
  }

  setGuardPaused(paused) {
    // 托盘快捷开关：暂停只停止定时检测与自动重连，不注销当前会话。
    if (this.disposed) return this.snapshot();
    if (typeof paused !== 'boolean') throw new Error('守护状态无效。');
    if (paused === this.reconnectPaused) return this.snapshot();
    this.reconnectPaused = paused;
    if (paused) {
      this.recoveryPhase = null;
      this.network?.invalidate();
      const wasArmed = this.monitorArmed;
      this.stopMonitoring();
      this.guardResumePending = wasArmed;
    } else {
      const resume = this.guardResumePending;
      this.guardResumePending = false;
      if (this.settings.autoReconnect && (resume || this.connection.status === 'connected')) this.armMonitoring();
      if (this.network) void this.runNetworkCheck({ recovery: true }).catch(() => {});
    }
    return this.publish();
  }
  importProfile(text) {
    this.assertIdle();
    const profile = parseProfile(text);
    if (this.externalProfiles.some(p => p.id === profile.id)) throw new Error('此方案 ID 已存在，请先移除旧方案或更改 ID。');
    if (this.externalProfiles.length >= 30) throw new Error('最多导入 30 个外部方案。');
    this.commit({ profiles: [...this.externalProfiles, profile] }); this.log('success', '外部连接方案已导入。'); return this.snapshot();
  }
  removeProfile(id) {
    this.assertIdle();
    if (builtinProfiles.some(p => p.id === id)) throw new Error('内置方案不能移除。');
    this.profile(id);
    if (this.session?.profileId === id || (this.connection.status === 'connected' && this.settings.profileId === id)) throw new Error('请先断开当前认证，再移除方案。');
    const selected = this.settings.profileId === id;
    this.commit({ profiles: this.externalProfiles.filter(p => p.id !== id),
      networkPreferences: { ...this.networkPreferences, records: this.networkPreferences.records.filter(record => record.profileId !== id) }, ...(selected ? { settings: { ...this.settings, profileId: defaultProfile.id, parameters: profileParameters(defaultProfile), rememberPassword: false, autoConnect: false }, credential: null, memoryCredential: null } : {}) });
    if (selected) { this.selectedAccount = null; this.stopMonitoring(); this.reconnectContext = null; this.credentialMessage = ''; this.credentialPendingSave = false; this.connection = IDLE(); }
    this.log('info', '外部连接方案已移除。'); return this.snapshot();
  }
  clearCredentials() {
    this.assertIdle();
    this.commit({ credential: null, memoryCredential: null, settings: { ...this.settings, rememberPassword: false, autoConnect: false } });
    this.credentialMessage = '';
    this.credentialPendingSave = false;
    if (this.selectedAccount?.username === this.settings.username) this.selectedAccount = null;
    if (this.session?.username === this.settings.username) delete this.session.password;
    if (this.reconnectContext?.username === this.settings.username) this.reconnectContext = null;
    this.reconnectWarning = false;
    this.log('info', '已清除保存的密码，并关闭自动连接。'); return this.snapshot();
  }
  async initialize() {
    if (this.disposed || !this.settings.profileId) return this.snapshot();
    if (this.network) {
      if (this.network.observationChanged(this.networkPreferences.mode)) this.network.invalidate();
      this.networkStartup = true;
      return this.runNetworkCheck({ recovery: true });
    }
    const generation = this.monitorGeneration;
    this.log('info', '正在检查启动后的校园网认证状态。');
    const snapshot = await this.checkStatus();
    // The initial read must not authorize a later login after shutdown or a
    // manual pause canceled this startup operation while it was in flight.
    if (this.disposed || this.reconnectPaused || generation !== this.monitorGeneration) return this.snapshot();
    if (snapshot.connection.status === 'connected') return this.snapshot();
    if (snapshot.connection.status !== 'idle' || !this.settings.autoConnect || !this.settings.rememberPassword || !this.credential || !this.decryptPassword()) return this.snapshot();
    this.log('info', '当前未认证，已按设置开始自动连接。');
    return this.connect({});
  }
  async autoConnectIfEnabled() {
    if (this.selectedAccount || !this.settings.profileId || !this.settings.autoConnect || !this.settings.rememberPassword || !this.credential) return this.snapshot();
    return this.initialize();
  }
}

module.exports = { CampusService, defaults };
