import type { AnnouncementState, CampusAPI, Snapshot } from './types';

// Read-only browser archive. No Electron bridge, credentials or network requests.
export const isPreview = true;
const announcements: AnnouncementState = {
  notices: [{
    id: 'demo', title: '欢迎回到岚连', text: '这是一条示例公告。你可以在首页查看公告，也可以打开留言窗口，看看当时的回复界面。',
    audience: 'all', network: 'all', startsAt: Date.UTC(2026, 11, 10), endsAt: Date.UTC(2026, 11, 31), revision: 1,
  }],
  pending: null,
  requested: null,
};
const preview: Snapshot = {
  settings: { profileId: 'demo', username: '', rememberPassword: false, autoLaunch: false, autoConnect: false, autoReconnect: true, reconnectIntervalSeconds: 10, minimizeToTray: true, efficiencyMode: false, appearance: 'liquid', accountVisibility: 'masked', parameters: {} },
  hasPassword: false,
  credentialStatus: { storage: 'none', available: false, needsRetry: false, message: '' },
  profiles: [{
    id: 'demo', name: '成都理工大学（宜宾校区）· 锐捷 ePortal', description: '历史界面展示，使用本地示例数据。',
    version: '1.0.0', author: '岚连 · CDUTYB 专版', homepage: 'https://campus.example.invalid/', builtin: true, protocol: 'ruijie', fields: [],
  }],
  connection: { status: 'idle', message: '离线预览', monitoring: false, reconnectPaused: false },
  logs: [{ id: 'preview', time: '2026-12-10T06:00:00Z', level: 'info', message: '界面预览已就绪。' }],
  app: { version: '1.5.4', platform: 'browser', packaged: false, windowGlass: false, firstRun: false, secureStorage: false },
};
const desktopOnly = async (): Promise<never> => { throw new Error('这是离线界面存档，该操作需要桌面客户端。'); };
export const api: CampusAPI = {
  copyText: text => navigator.clipboard.writeText(text),
  getSnapshot: async () => structuredClone(preview),
  saveSettings: desktopOnly,
  getPortalOverview: async () => null,
  openOnlineDevices: desktopOnly,
  setAppearance: async value => { preview.settings.appearance = value; return structuredClone(preview); },
  setAccountVisibility: async value => { preview.settings.accountVisibility = value; return structuredClone(preview); },
  saveCredentials: desktopOnly,
  completeOnboarding: desktopOnly,
  retryCredentials: desktopOnly,
  connect: desktopOnly,
  connectAccount: desktopOnly,
  setStartupAccount: desktopOnly,
  retryAccountSave: desktopOnly,
  disconnect: desktopOnly,
  checkStatus: desktopOnly,
  setNetworkMode: desktopOnly,
  setWifiBehavior: desktopOnly,
  rememberNetwork: desktopOnly,
  forgetNetwork: desktopOnly,
  importProfile: desktopOnly,
  removeProfile: desktopOnly,
  exportExample: desktopOnly,
  exportDiagnostics: desktopOnly,
  exportProfile: desktopOnly,
  getUpdateState: async () => ({ status: 'idle', currentVersion: preview.app.version }),
  getOnlineSettings: async () => ({ configured: true, participating: false, reportStatus: 'inactive', lastReportedAt: null }),
  setOnlineParticipation: desktopOnly,
  getOnlinePresence: async () => ({ status: 'ready', count: 128 }),
  onOnlineForeground: () => () => {},
  sendOnlineFeedback: desktopOnly,
  getFeedbackStatus: async () => false,
  getMyFeedback: async () => ({
    more: false,
    items: [{ id: 'demo', category: 'suggestion', text: '切换网络时，能在首页看到当前使用的连接方式吗？', createdAt: Date.UTC(2026, 11, 10, 6), reply: '谢谢建议！可以在应用设置里查看网络守护选项。', repliedAt: Date.UTC(2026, 11, 10, 7), resolvedAt: null }],
  }),
  getAnnouncementState: async () => structuredClone(announcements),
  refreshAnnouncements: async () => {},
  acknowledgeAnnouncement: async () => {},
  onAnnouncements: () => () => {},
  checkForUpdates: desktopOnly,
  openRelease: desktopOnly,
  onUpdate: () => () => {},
  openPortal: desktopOnly,
  openUrl: async url => {
    const target = new URL(url);
    if (target.origin !== 'https://github.com') return desktopOnly();
    window.open(target.href, '_blank', 'noopener,noreferrer');
  },
  clearCredentials: desktopOnly,
  enterEfficiencyMode: desktopOnly,
  windowAction: async () => {},
  setWindowReleaseBlocked: () => {},
  onSnapshot: () => () => {},
};
