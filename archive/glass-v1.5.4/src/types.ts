export type ConnectionState = 'idle' | 'checking' | 'connecting' | 'connected' | 'disconnecting' | 'error';
export interface ProfileField { key: string; label: string; default?: string; placeholder?: string; options?: { label: string; value: string }[] }
export interface Profile { id: string; name: string; description: string; version: string; author: string; homepage: string; builtin: boolean; protocol: string; fields?: ProfileField[]; portalDiscovery?: { url: string }; archived?: boolean }
export type AccountVisibility = 'masked' | 'full';
export interface Settings { profileId: string; username: string; rememberPassword: boolean; autoLaunch: boolean; autoConnect: boolean; autoReconnect: boolean; reconnectIntervalSeconds: number; minimizeToTray: boolean; efficiencyMode: boolean; appearance: 'classic' | 'liquid'; accountVisibility: AccountVisibility; parameters: Record<string, string> }
export interface CredentialStatus { storage: 'encrypted' | 'session' | 'none'; available: boolean; needsRetry: boolean; message: string }
export interface CredentialInput { username: string; password: string; rememberPassword?: boolean }
export type OnboardingInput = ({ skip: true } | CredentialInput) & { reconnectIntervalSeconds?: number; networkMode?: NetworkMode; appearance?: Settings['appearance'] };
export type PortalOverview = ({ status: 'ready'; name: string | null; deviceCount: number | null } | { status: 'unavailable' }) & { localAddress?: string };
export interface RequestDiagnostic { method: string; url: string; status?: number; statusText?: string; contentType?: string; durationMs: number; responseBody: string; truncated: boolean }
export interface LogEntry { id: string; time: string; level: 'info' | 'success' | 'warning' | 'error'; message: string; details?: { code: string; requests: RequestDiagnostic[] } }
export type NetworkMode = 'auto' | 'wired' | 'wireless';
export type WifiBehavior = 'authenticate' | 'join';
export interface CampusNetworkView {
  mode: NetworkMode;
  wifiBehavior: WifiBehavior;
  wireConnected: boolean | null;
  state: 'unavailable' | 'remembered' | 'candidate' | 'paused' | 'wired' | 'wired-route' | 'wired-required' | 'wireless-blocked';
  label: string;
  canRemember: boolean;
  records: { id: string; label: string; type: 'wired' | 'wireless'; profileId: string }[];
}
export interface SavedCampusAccount { username: string; startup: boolean; encrypted: boolean }
export interface Snapshot { savedAccounts?: SavedCampusAccount[]; selectedAccount?: { username: string; credentialStatus: CredentialStatus } | null; sessionUsername?: string; portalSessionId?: number; network?: CampusNetworkView; settings: Settings; hasPassword: boolean; credentialStatus: CredentialStatus; profiles: Profile[]; connection: { status: ConnectionState; message: string; monitoring: boolean; recoveryPhase?: 'checking' | 'reconnecting'; awaitingConfirmation?: boolean; reconnectPaused?: boolean; portalUrl?: string; ip?: string; since?: string; checkedAt?: string; refreshing?: boolean; canDisconnect?: boolean }; logs: LogEntry[]; app: { version: string; platform: string; packaged: boolean; windowGlass: boolean; firstRun: boolean; secureStorage: boolean } }
export interface ConnectInput { profileId: string; username: string; password: string; rememberPassword: boolean; parameters: Record<string, string> }
export type AccountConnectInput = Pick<ConnectInput, 'profileId' | 'username'> & Partial<Omit<ConnectInput, 'profileId' | 'username'>> & { replace?: boolean; acceptExisting?: boolean };
export interface UpdateState { status: 'idle' | 'checking' | 'up-to-date' | 'available' | 'error'; currentVersion: string; latestVersion?: string; releaseUrl?: string; notes?: string; publishedAt?: string; checkedAt?: string; message?: string }
export interface OnlineSettings {
  configured: boolean;
  participating: boolean;
  reportStatus: 'inactive' | 'waiting' | 'reported' | 'retrying';
  lastReportedAt: string | null;
}
export type OnlinePresence = { status: 'ready'; count: number } | { status: 'disabled' } | { status: 'unavailable' };
export type FeedbackCategory = 'connection' | 'bug' | 'suggestion' | 'other';
export interface FeedbackDraft { requestId: string; category: FeedbackCategory; text: string }
export type FeedbackResult = { status: 'sent'; id: string; canView: boolean } | { status: 'closed' } | { status: 'deleted' };
export interface MyFeedback {
  id: string;
  category: FeedbackCategory;
  text: string;
  createdAt: number;
  reply: string | null;
  repliedAt: number | null;
  resolvedAt: number | null;
}
export interface CampusAnnouncement {
  id: string;
  title: string;
  text: string;
  audience: 'all' | 'yibin';
  network: 'all' | 'wired' | 'wireless';
  startsAt: number;
  endsAt: number;
  revision: number;
}
export interface AnnouncementState {
  notices: CampusAnnouncement[];
  pending: CampusAnnouncement | null;
  requested: CampusAnnouncement | null;
}
export interface CampusAPI {
  copyText(text: string): Promise<void>;
  getSnapshot(): Promise<Snapshot>;
  getPortalOverview(sessionId: number, refresh: boolean): Promise<PortalOverview | null>;
  openOnlineDevices(sessionId: number): Promise<void>;
  saveSettings(patch: Partial<Settings>): Promise<Snapshot>;
  setAppearance(value: 'classic' | 'liquid'): Promise<Snapshot>;
  setAccountVisibility(value: AccountVisibility): Promise<Snapshot>;
  saveCredentials(input: CredentialInput): Promise<Snapshot>;
  completeOnboarding(input: OnboardingInput): Promise<Snapshot>;
  retryCredentials(): Promise<Snapshot>;
  connect(input: ConnectInput): Promise<Snapshot>;
  connectAccount(input: AccountConnectInput): Promise<Snapshot>;
  setStartupAccount(username: string): Promise<Snapshot>;
  retryAccountSave(): Promise<Snapshot>;
  disconnect(): Promise<Snapshot>;
  checkStatus(): Promise<Snapshot>;
  setNetworkMode(mode: NetworkMode): Promise<Snapshot>;
  setWifiBehavior(behavior: WifiBehavior): Promise<Snapshot>;
  rememberNetwork(): Promise<Snapshot>;
  forgetNetwork(id: string): Promise<Snapshot>;
  importProfile(): Promise<{ canceled: boolean; snapshot: Snapshot }>;
  removeProfile(id: string): Promise<Snapshot>;
  exportExample(kind?: 'http' | 'ruijie'): Promise<{ canceled: boolean; path?: string }>;
  exportDiagnostics(): Promise<{ canceled: boolean; path?: string }>;
  exportProfile(id: string): Promise<{ canceled: boolean; path?: string }>;
  getUpdateState(): Promise<UpdateState>;
  getOnlineSettings(): Promise<OnlineSettings>;
  setOnlineParticipation(enabled: boolean): Promise<OnlineSettings>;
  getOnlinePresence(): Promise<OnlinePresence | null>;
  onOnlineForeground(callback: (foreground: boolean) => void): () => void;
  sendOnlineFeedback(draft: FeedbackDraft): Promise<FeedbackResult>;
  getFeedbackStatus(): Promise<boolean>;
  getMyFeedback(page: number): Promise<{ items: MyFeedback[]; more: boolean }>;
  getAnnouncementState(legacy: unknown): Promise<AnnouncementState | null>;
  refreshAnnouncements(): Promise<void>;
  acknowledgeAnnouncement(id: string, revision: number): Promise<void>;
  onAnnouncements(callback: (state: AnnouncementState) => void): () => void;
  checkForUpdates(): Promise<UpdateState>;
  openRelease(): Promise<void>;
  onUpdate(callback: (state: UpdateState) => void): () => void;
  openPortal(profileId: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  clearCredentials(): Promise<Snapshot>;
  enterEfficiencyMode(): Promise<Snapshot | null>;
  setWindowReleaseBlocked(blocked: boolean): void;
  windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>;
  onSnapshot(callback: (snapshot: Snapshot) => void): () => void;
}
