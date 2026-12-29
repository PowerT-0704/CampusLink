import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, Check, CheckCheck, ChevronDown, ChevronRight, CircleHelp, Clock3, Copy, EthernetPort, ExternalLink, Eye, EyeOff, FileJson2, GraduationCap, LoaderCircle, LockKeyhole, Megaphone, MessageSquareText, Minus, Monitor, MoreHorizontal, Network, Power, Puzzle, Radio, RefreshCw, ShieldCheck, Sparkles, Square, Terminal, Trash2, Upload, Wifi, X, FileText, KeyRound, Search, Palette } from 'lucide-react';
import type { ReactNode } from 'react';
import { api, isPreview } from './api';
import { SavedAccountCard, maskAccount } from './SavedAccountCard';
import { AccountSwitcher } from './AccountSwitcher';
import { OverviewSchemeCard } from './OverviewSchemeCard';
import { NetworkModePicker, intervalText, parseGuardInterval } from './NetworkModePicker';
import { usePortalOverview, portalGreeting } from './PortalOverview';
import { useAnnouncements } from './Announcements';
import guardInterval from '../../../electron/guard-interval.json';
import { GlassTopbar, Sidebar, tabs } from './Sidebar';
import type { Tab } from './Sidebar';
import type { AccountConnectInput, FeedbackCategory, FeedbackDraft, LogEntry, MyFeedback, NetworkMode, OnlinePresence, OnlineSettings, Profile, Settings, Snapshot, UpdateState } from './types';
import { journalEntries, maintainer, projectIntro, upstreamRepo, upstreamSite, forkRepo } from './journal';
import { Glass } from '@samasante/liquid-glass';
import type { GlassOptics } from '@samasante/liquid-glass';

const statusLabels = { idle: '等待连接', checking: '正在检测', connecting: '正在连接', connected: '已登录校园网', disconnecting: '正在注销', error: '连接需要处理' };
const levelLabels = { info: '信息', success: '成功', warning: '提醒', error: '错误' };
const protocolLabels: Record<string, string> = { drcom: 'Dr.COM 认证', http: 'HTTP 认证', ruijie: '锐捷 ePortal 认证', 'drcom-eportal': 'Dr.COM ePortal 认证', 'drcom-auto': 'Dr.COM 自动识别', 'drcom-config': 'Dr.COM 学校方案', srun: '深澜 Srun 认证', sangfor: '深信服 Portal 认证' };
const protocolLabel = (protocol?: string) => protocolLabels[protocol ?? ''] ?? protocol ?? '未知协议';
const portalOrigin = (value?: string) => {
  try { const url = new URL(value ?? ''); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.origin : ''; }
  catch { return ''; }
};
const shortText = (value: string) => value.trimEnd().replace(/。$/, '');
const timeLabel = (value: string) => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
const dateTimeLabel = (value?: string) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
const errorMessage = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error);
const updateLabels = { idle: '尚未检查', checking: '正在检查', 'up-to-date': '已是最新版本', available: '发现新版本', error: '检查未完成' };
const onlineReportLabels = { inactive: '当前未上报', waiting: '等待首次上报', reported: '', retrying: '上报暂未成功，正在重试' };
const PRESENCE_REFRESH_INTERVAL = 20_000;
const SWITCH_OPTICS: Partial<GlassOptics> = { strength: 0.6, depth: 0.3, curvature: 0.9, dispersion: 0.25, bend: 0.5, bendWidth: 0.16, sheen: 0.9, sheenAngle: 120, frost: 2 };

function AppearanceSlider({ value, disabled, onChange }: { value: 'classic' | 'liquid'; disabled?: boolean; onChange: (value: 'classic' | 'liquid') => void }) {
  const liquid = value === 'liquid';
  return <button type="button" role="switch" aria-checked={liquid} aria-label="界面外观：液态玻璃" className={`lg-switch ${liquid ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(liquid ? 'classic' : 'liquid')} onKeyDown={event => {
    if (event.key === 'ArrowLeft' && liquid) { event.preventDefault(); onChange('classic'); }
    else if (event.key === 'ArrowRight' && !liquid) { event.preventDefault(); onChange('liquid'); }
  }}><span className="lg-switch-label">经典</span><span className="lg-switch-label lg-switch-label-liquid">液态玻璃</span><Glass className="lg-switch-thumb" optics={SWITCH_OPTICS}><span /></Glass></button>;
}

function WelcomeAppearancePicker({ value, disabled, onChange }: { value: Settings['appearance']; disabled: boolean; onChange: (value: Settings['appearance']) => void }) {
  return <fieldset className="welcome-appearance">
    <legend className="field-label">窗口外观</legend>
    <div className="welcome-appearance-options">
      {(['liquid', 'classic'] as const).map(appearance => <label className="welcome-appearance-option" key={appearance}>
        <input type="radio" name="welcome-appearance" value={appearance} checked={value === appearance} disabled={disabled} onChange={() => onChange(appearance)} />
        <span className="welcome-theme-preview" data-theme={appearance} aria-hidden="true"><span /><span><i /><i /></span></span>
        <span className="welcome-theme-name">{appearance === 'liquid' ? '液态玻璃' : '经典'}{value === appearance && <Check size={14} aria-hidden="true" />}</span>
      </label>)}
    </div>
  </fieldset>;
}

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label: string }) {
  return <button className={`toggle ${checked ? 'on' : ''}`} type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

function Modal({ titleId, children, onClose, small = false, busy = false, error, className = '' }: { titleId: string; children: ReactNode; onClose: () => void; small?: boolean; busy?: boolean; error?: string; className?: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => { dialog?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  return <dialog ref={dialogRef} className={`modal${small ? ' small-modal' : ''}${className ? ` ${className}` : ''}`} aria-modal="true" aria-labelledby={titleId} aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onClick={event => {
    if (busy || event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  }}>{children}{error && <p className="modal-feedback" role="alert">{error}</p>}</dialog>;
}

const feedbackCategories: Record<FeedbackCategory, string> = { connection: '连接问题', bug: '软件问题', suggestion: '功能建议', other: '其他留言' };
const communityTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' });

function FeedbackDialog({ open, onClose, onDraftChange }: { open: boolean; onClose: () => void; onDraftChange: (hasDraft: boolean) => void }) {
  const [category, setCategory] = useState<FeedbackCategory>('connection');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const [sending, setSending] = useState(false);
  const [view, setView] = useState<'write' | 'mine'>('write');
  const [accepting, setAccepting] = useState<boolean | null>(null);
  const [page, setPage] = useState(1);
  const [messages, setMessages] = useState<{ items: MyFeedback[]; more: boolean } | null>(null);
  const [listError, setListError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const lastAttempt = useRef<FeedbackDraft | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    const update = () => { void api.getFeedbackStatus().then(value => { if (current) setAccepting(value); }).catch(() => {}); };
    update();
    const timer = window.setInterval(update, 30_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [open]);

  useEffect(() => {
    if (!open || view !== 'mine') return;
    let current = true;
    setMessages(null);
    setListError('');
    void api.getMyFeedback(page).then(value => {
      if (!current) return;
      if (!value.items.length && page > 1) setPage(page - 1);
      else setMessages(value);
    }).catch(failure => { if (current) setListError(shortText(errorMessage(failure))); });
    return () => { current = false; };
  }, [open, view, page, refresh]);

  function editText(value: string) {
    setText(value);
    onDraftChange(Boolean(value));
    setError('');
  }

  async function submit() {
    const message = text.trim();
    if (!message || sending || accepting === false) return;
    const previous = lastAttempt.current;
    const draft = previous?.category === category && previous.text === message ? previous : { requestId: crypto.randomUUID(), category, text: message };
    lastAttempt.current = draft;
    setSending(true);
    setError('');
    try {
      const response = await api.sendOnlineFeedback(draft);
      if (response.status === 'closed') { setAccepting(false); return; }
      if (response.status === 'deleted') {
        lastAttempt.current = null;
        setError('这条留言已被删除，草稿已保留');
        return;
      }
      lastAttempt.current = null;
      editText('');
      setReceipt(response.id);
      if (response.canView) {
        setPage(1);
        setView('mine');
      }
    } catch (failure) {
      setError(shortText(errorMessage(failure)));
    } finally { setSending(false); }
  }

  function close() {
    setReceipt('');
    setView('write');
    setPage(1);
    setAccepting(null);
    onClose();
  }

  if (!open) return null;
  return <Modal titleId="online-feedback-title" className="online-feedback-dialog" onClose={close} busy={sending} error={view === 'mine' ? listError : error}>
    <h2 id="online-feedback-title">给开发者留言</h2>
    <div className="community-tabs" role="group" aria-label="留言操作">
      <button type="button" aria-pressed={view === 'write'} disabled={sending} onClick={() => setView('write')}>写留言</button>
      <button type="button" aria-pressed={view === 'mine'} disabled={sending} onClick={() => setView('mine')}>我的留言</button>
    </div>
    {receipt && <p className="community-delivered" role="status"><Check size={15} /><span>留言已送达</span><strong>{receipt}</strong></p>}
    {view === 'write' ? <form className="online-feedback-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p className="community-note">此处只展示留言界面。切换到「我的留言」可查看示例回复。</p>
      {accepting === false && <p className="community-note" role="status">离线预览已关闭发送。</p>}
      <label className="community-field"><span className="field-label">类别</span><select value={category} disabled={sending} onChange={event => { setCategory(event.target.value as FeedbackCategory); setError(''); }}>
        {Object.entries(feedbackCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="community-field"><span className="community-field-heading"><span className="field-label">正文</span><span aria-hidden="true">{text.length} / 1000</span></span>
        <textarea rows={5} required maxLength={1000} value={text} readOnly onChange={event => editText(event.target.value)} /></label>
      <div className="community-footer">
        {text && <button type="button" className="text-button" disabled={sending} onClick={() => { editText(''); lastAttempt.current = null; }}>清空草稿</button>}
        <div className="community-footer-actions"><button type="button" className="button secondary" disabled={sending} onClick={close}>关闭</button>
          <button type="submit" className="button primary" disabled>{sending ? '发送中…' : '发送留言'}</button></div>
      </div>
    </form> : <>
      <button type="button" className="text-button community-refresh" onClick={() => setRefresh(value => value + 1)}><RefreshCw size={13} />刷新留言</button>
      <div className="community-mailbox">
      {!messages && !listError && <p role="status">正在读取留言…</p>}
      {messages?.items.length === 0 && <p className="community-note">本机暂无留言</p>}
      {messages?.items.map(message => <article key={message.id}>
        <div className="community-message-meta"><strong>{feedbackCategories[message.category]}</strong><time dateTime={new Date(message.createdAt).toISOString()}>{communityTime.format(message.createdAt)}</time>
          <span className="badge">{message.resolvedAt !== null ? '已解决' : message.reply ? '已回复' : '待处理'}</span></div>
        <p className="community-text">{message.text}</p>
        <p className="community-receipt">{message.id}</p>
        {message.reply && <div className="community-reply"><strong>开发者回复</strong>{message.repliedAt !== null && <time dateTime={new Date(message.repliedAt).toISOString()}>{communityTime.format(message.repliedAt)}</time>}
          <p className="community-text">{message.reply}</p></div>}
      </article>)}
      </div>
      <div className="community-footer community-footer-actions">
        {page > 1 && <button type="button" className="button secondary small" onClick={() => setPage(page - 1)}>上一页</button>}
        {messages?.more && <button type="button" className="button secondary small" onClick={() => setPage(page + 1)}>下一页</button>}
        <button type="button" className="button secondary small" onClick={close}>关闭</button>
      </div>
    </>}
  </Modal>;
}

function SignalArtwork({ connected }: { connected: boolean }) {
  return <div className={`signal-art ${connected ? 'online' : ''}`} aria-hidden="true">
    <div className="signal-orbit orbit-one" /><div className="signal-orbit orbit-two" /><div className="signal-orbit orbit-three" />
    <div className="signal-core"><Wifi size={52} strokeWidth={1.7} /></div>
    <div className="signal-bubble bubble-one"><Monitor size={19} /></div>
    <div className="signal-bubble bubble-two"><ShieldCheck size={19} /></div>
    <span className="orbit-dot dot-one" /><span className="orbit-dot dot-two" />
  </div>;
}

function LogRow({ entry, onInspect }: { entry: LogEntry; onInspect: (entry: LogEntry) => void }) {
  return <div className="log-row"><span className={`log-dot ${entry.level}`} /><time>{timeLabel(entry.time)}</time><span className="log-message">{entry.message}</span><span className="log-actions"><span className={`log-level ${entry.level}`}>{levelLabels[entry.level]}</span>{(entry.details || entry.level === 'error') && <button type="button" className="text-button log-response-button" onClick={() => onInspect(entry)}>{entry.details ? '查看响应' : '查看详情'}<ChevronRight size={12} /></button>}</span></div>;
}

function ResponseDialog({ entry, onClose }: { entry: LogEntry; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => { dialog?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  async function copyDetails() {
    const requests = entry.details?.requests.map((request, index) => [
      `请求 ${index + 1}: ${request.method} ${request.url}`,
      `HTTP 状态: ${request.status === undefined ? '未收到 HTTP 响应' : `${request.status} ${request.statusText ?? ''}`.trim()}`,
      `响应类型: ${request.contentType || '未提供'}`,
      `耗时: ${request.durationMs} ms`,
      '响应正文（已脱敏）:', request.responseBody || '（服务器未返回响应正文）',
      ...(request.truncated ? ['（响应较长，仅保留部分内容）'] : []),
    ].join('\n')) ?? [];
    try {
      await api.copyText([`[${entry.time}] [${levelLabels[entry.level]}] ${entry.message}`, ...(entry.details ? [`错误代码: ${entry.details.code}`] : []), '请求地址和响应中的敏感信息已脱敏。', ...requests].join('\n\n'));
      setCopyStatus('详情已复制。');
    } catch { setCopyStatus('复制失败，请选择响应文本手动复制。'); }
  }

  return <dialog ref={dialogRef} className="response-dialog" aria-modal="true" aria-labelledby="response-title" aria-describedby="response-summary" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  }}>
    <header className="response-heading"><div><span className="eyebrow">CONNECTION DIAGNOSTICS</span><h2 id="response-title">{entry.details ? '服务器响应' : '错误详情'}</h2></div><button type="button" autoFocus className="icon-button" aria-label="关闭响应详情" onClick={onClose}><X size={20} /></button></header>
    <div className="response-summary"><p id="response-summary">{entry.message}</p><div><time>{new Date(entry.time).toLocaleString('zh-CN', { hour12: false })}</time>{entry.details && <span>错误代码 <code>{entry.details.code}</code></span>}</div></div>
    <p className="response-privacy"><ShieldCheck size={14} />请求地址和响应中的敏感信息已脱敏，正文以纯文本显示</p>
    <div className="response-requests">{entry.details?.requests.length ? entry.details.requests.map((request, index) => <section className="response-request" key={index} aria-label={`请求 ${index + 1}`}>
      <div className="response-request-heading"><h3>请求 {index + 1}</h3><span className="response-method">{request.method}</span><span className={`response-http-status ${request.status !== undefined && request.status >= 400 ? 'failed' : ''}`}>{request.status === undefined ? '未收到 HTTP 响应' : `HTTP ${request.status}${request.statusText ? ` ${request.statusText}` : ''}`}</span></div>
      <dl className="response-metadata"><div><dt>请求地址</dt><dd>{request.url}</dd></div><div><dt>响应类型</dt><dd>{request.contentType || '未提供'}</dd></div><div><dt>请求耗时</dt><dd>{request.durationMs} ms</dd></div></dl>
      <h4>响应正文</h4><pre className="response-body" tabIndex={0} aria-label={`请求 ${index + 1} 响应正文`}>{request.responseBody || '（服务器未返回响应正文）'}</pre>
      {request.truncated && <p className="response-truncated">响应较长，仅保留部分内容</p>}
    </section>) : <div className="response-empty"><CircleHelp size={22} /><p>此记录没有服务器响应正文。请求可能尚未发出，或未收到响应</p></div>}</div>
    <footer className="response-footer"><span role="status">{copyStatus}</span><button type="button" className="button secondary small" onClick={() => void copyDetails()}><Copy size={14} />复制详情</button><button type="button" className="button primary small" onClick={onClose}>关闭</button></footer>
  </dialog>;
}

function UpdateDialog({ release, onClose }: { release: UpdateState; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const publishedAt = dateTimeLabel(release.publishedAt);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => { dialog?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  async function download() {
    if (opening) return;
    setOpening(true); setOpenError('');
    try { await api.openRelease(); }
    catch (error) { setOpenError(errorMessage(error)); }
    finally { setOpening(false); }
  }

  return <dialog ref={dialogRef} className="response-dialog update-dialog" aria-modal="true" aria-labelledby="update-dialog-title" aria-describedby="update-dialog-summary" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="response-heading"><div><span className="eyebrow">CAMPUS LINK UPDATE</span><h2 id="update-dialog-title">岚连有新版本了</h2></div><button type="button" autoFocus className="icon-button" aria-label="关闭更新内容" onClick={onClose}><X size={20} /></button></header>
    <div className="update-release-summary"><p id="update-dialog-summary">v{release.currentVersion}<ArrowRight size={17} aria-label="更新至" /><strong>v{release.latestVersion}</strong></p>{publishedAt && <time dateTime={release.publishedAt}>发布于 {publishedAt}</time>}<p>前往 GitHub Releases 下载新版本，安装后即可使用</p></div>
    <section className="update-release-content" aria-labelledby="update-notes-title"><h3 id="update-notes-title">更新内容</h3><pre className="update-notes" tabIndex={0}>{release.notes?.trim() || '此版本未提供更新说明，可前往 Releases 查看版本信息。'}</pre></section>
    <footer className="response-footer update-dialog-footer">{openError && <p className="update-open-error" role="alert">{openError}</p>}<button type="button" className="button secondary small" onClick={onClose}>稍后再说</button><button type="button" className="button primary small" disabled={opening} onClick={() => void download()}>{opening ? <LoaderCircle size={15} className="spin" /> : <ArrowDownToLine size={15} />}前往 Releases 下载<ExternalLink size={13} /></button></footer>
  </dialog>;
}

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selectedTab, setTab] = useState<Tab>('overview');
  const tab = useDeferredValue(selectedTab);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [profileId, setProfileId] = useState('');
  const [parameters, setParameters] = useState<Record<string, string>>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const [help, setHelp] = useState(false);
  const openHelp = useCallback(() => setHelp(true), []);
  const [logFilter, setLogFilter] = useState('all');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [inspectedLog, setInspectedLog] = useState<LogEntry | null>(null);
  const [reconnectInterval, setReconnectInterval] = useState('10');
  const [intervalError, setIntervalError] = useState('');
  const [profileSearch, setProfileSearch] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [accountSwitchOpen, setAccountSwitchOpen] = useState(false);
  const [manageUsername, setManageUsername] = useState('');
  const [manageEditingUsername, setManageEditingUsername] = useState(false);
  const [managePassword, setManagePassword] = useState('');
  const [manageShowPassword, setManageShowPassword] = useState(false);
  const [manageRemember, setManageRemember] = useState(true);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [welcomeUsername, setWelcomeUsername] = useState('');
  const [welcomePassword, setWelcomePassword] = useState('');
  const [welcomeShowPassword, setWelcomeShowPassword] = useState(false);
  const [welcomeRemember, setWelcomeRemember] = useState(false);
  const [welcomeInterval, setWelcomeInterval] = useState(String(guardInterval.defaultSeconds));
  const [welcomeMode, setWelcomeMode] = useState<NetworkMode>('auto');
  const [welcomeAppearance, setWelcomeAppearance] = useState<Settings['appearance']>('liquid');
  const [efficiencyPending, setEfficiencyPending] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [onlineSettings, setOnlineSettings] = useState<OnlineSettings | null>(null);
  const [onlinePresence, setOnlinePresence] = useState<OnlinePresence | null>(null);
  const [onlineForeground, setOnlineForeground] = useState<boolean | null>(null);
  const [savingParticipation, setSavingParticipation] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackHasDraft, setFeedbackHasDraft] = useState(false);
  const [announcementListOpen, setAnnouncementListOpen] = useState(false);
  const [releaseDialog, setReleaseDialog] = useState<UpdateState | null>(null);
  const announcedVersions = useRef(new Set<string>());
  const checkUpdatePending = useRef(false);
  const exportPending = useRef(false);
  const [switchFx, setSwitchFx] = useState('');
  const switchFxTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let active = true;
    api.getSnapshot().then(value => {
      if (!active) return;
      setSnapshot(value); setUsername(value.settings.username); setRemember(value.settings.rememberPassword);
      setProfileId(value.settings.profileId); setParameters(value.settings.parameters);
      if (value.app.firstRun) {
        setWelcomeInterval(String(value.settings.reconnectIntervalSeconds));
        setWelcomeMode(value.network?.mode ?? 'auto');
        setWelcomeAppearance(value.settings.appearance);
        setWelcomeOpen(true);
      }
      if (!value.profiles.some(item => item.id === value.settings.profileId)) setTab('profiles');
    }).catch(error => setToast({ message: String(error.message), error: true }));
    const unsubscribe = api.onSnapshot(value => { if (active) setSnapshot(value); });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(null), 6500); return () => clearTimeout(timer); } }, [toast]);
  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const unsubscribe = api.onUpdate(value => { receivedEvent = true; if (active) setUpdateState(value); });
    api.getUpdateState().then(value => { if (active && !receivedEvent) setUpdateState(value); }).catch(error => {
      if (active && !receivedEvent) setUpdateState({ status: 'error', currentVersion: '', message: errorMessage(error) });
    });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!snapshot || welcomeOpen || manageOpen || accountSwitchOpen || inspectedLog || help || removeId || releaseDialog || updateState?.status !== 'available' || !updateState.latestVersion || announcedVersions.current.has(updateState.latestVersion)) return;
    announcedVersions.current.add(updateState.latestVersion);
    setReleaseDialog(updateState);
  }, [snapshot, updateState, inspectedLog, help, removeId, releaseDialog, welcomeOpen, manageOpen, accountSwitchOpen]);
  useEffect(() => {
    if (snapshot) { setReconnectInterval(String(snapshot.settings.reconnectIntervalSeconds)); setIntervalError(''); }
  }, [snapshot?.settings.reconnectIntervalSeconds]);
  useEffect(() => {
    document.documentElement.dataset.appearance = snapshot?.settings.appearance ?? 'classic';
  }, [snapshot?.settings.appearance]);
  useEffect(() => {
    if (snapshot) setUsername(snapshot.settings.username);
  }, [snapshot?.settings.username]);
  useEffect(() => () => { if (switchFxTimer.current) window.clearTimeout(switchFxTimer.current); }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = api.onOnlineForeground(setOnlineForeground);
    void api.getOnlineSettings().then(value => { if (active) setOnlineSettings(value); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!onlineSettings?.configured || tab !== 'overview' || onlineForeground === false) return;
    let active = true;
    let timer: number | undefined;
    const queueRefresh = () => { timer = window.setTimeout(refresh, PRESENCE_REFRESH_INTERVAL + Math.floor(Math.random() * 2_000)); };
    const refresh = () => {
      void api.getOnlinePresence().then(value => {
        if (!active || value === null) return;
        setOnlinePresence(value);
        queueRefresh();
      }).catch(() => {
        if (!active) return;
        setOnlinePresence({ status: 'unavailable' });
        queueRefresh();
      });
    };
    refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [onlineSettings?.configured, tab, onlineForeground]);

  useEffect(() => {
    if (!onlineSettings?.configured || tab !== 'settings' || savingParticipation) return;
    let active = true;
    const refreshDiagnostics = () => {
      if (document.hidden) return;
      void api.getOnlineSettings().then(({ reportStatus, lastReportedAt }) => {
        if (active) setOnlineSettings(previous => previous && (previous.reportStatus !== reportStatus || previous.lastReportedAt !== lastReportedAt)
          ? { ...previous, reportStatus, lastReportedAt }
          : previous);
      }).catch(() => {});
    };
    refreshDiagnostics();
    const timer = window.setInterval(refreshDiagnostics, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onlineSettings?.configured, tab, savingParticipation]);

  async function setParticipation(enabled: boolean) {
    setSavingParticipation(true);
    try { setOnlineSettings(await api.setOnlineParticipation(enabled)); }
    catch (failure) { setToast({ message: errorMessage(failure), error: true }); }
    finally { setSavingParticipation(false); }
  }

  const portalSession = selectedTab === 'overview' && tab === 'overview' && !welcomeOpen && snapshot?.connection.status === 'connected' ? snapshot.portalSessionId : undefined;
  const { overview: portalOverview, refreshing: portalRefreshing, refresh: refreshPortal } = usePortalOverview(portalSession);
  const windowsDesktop = !isPreview && snapshot?.app.platform === 'win32';
  const { notices, pending, requested, acknowledge } = useAnnouncements(Boolean(onlineSettings?.configured), tab === 'overview');
  useEffect(() => { if (requested) setAnnouncementListOpen(false); }, [requested]);
  const noticeDialog = busy || manageOpen || accountSwitchOpen || welcomeOpen || feedbackOpen || announcementListOpen || help || removeId || inspectedLog || releaseDialog
    ? null : requested ?? pending;
  const windowReleaseBlocked = !snapshot || busy || checkingUpdate || manageOpen || accountSwitchOpen || welcomeOpen || feedbackOpen || feedbackHasDraft ||
    Boolean(help || removeId || inspectedLog || releaseDialog || password) ||
    username !== snapshot.settings.username || remember !== snapshot.settings.rememberPassword ||
    reconnectInterval !== String(snapshot.settings.reconnectIntervalSeconds) ||
    Object.entries(parameters).some(([key, value]) => value !== snapshot.settings.parameters[key]);
  useLayoutEffect(() => {
    if (windowsDesktop) api.setWindowReleaseBlocked(windowReleaseBlocked);
  }, [windowsDesktop, windowReleaseBlocked]);

  async function action<T>(work: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(true);
    try { const result = await work(); if (success) setToast({ message: success, error: false }); return result; }
    catch (error) { setToast({ message: errorMessage(error), error: true }); }
    finally { setBusy(false); }
  }
  async function updateSettings(patch: Partial<Settings>) {
    const result = await action(() => api.saveSettings(patch));
    if (result) { setSnapshot(result); setRemember(result.settings.rememberPassword); }
    else if (patch.rememberPassword !== undefined && snapshot) setRemember(snapshot.settings.rememberPassword);
  }
  async function changeAppearance(value: 'classic' | 'liquid') {
    const result = await action(() => api.setAppearance(value));
    if (result) { setSnapshot(result); playAppearanceFx(value); }
  }
  function playAppearanceFx(next: 'classic' | 'liquid') {
    setSwitchFx(`appearance-enter-${next}`);
    if (switchFxTimer.current) window.clearTimeout(switchFxTimer.current);
    switchFxTimer.current = window.setTimeout(() => setSwitchFx(''), 320);
  }
  function openManager() {
    if (!snapshot?.profiles.some(item => item.id === profileId)) { setTab('profiles'); return; }
    setManageUsername(snapshot?.settings.username ?? '');
    setManageEditingUsername(!snapshot?.settings.username);
    setManagePassword('');
    setManageShowPassword(false);
    setManageRemember(Boolean(snapshot?.settings.rememberPassword || snapshot?.app.secureStorage));
    setToast(null);
    setManageOpen(true);
  }
  function closeManager() {
    if (busy) return;
    setManageOpen(false); setManageUsername(''); setManageEditingUsername(false); setManagePassword(''); setManageShowPassword(false);
  }
  async function toggleAccountVisibility() {
    if (busy || !snapshot) return;
    setToast(null);
    const next = snapshot.settings.accountVisibility === 'full' ? 'masked' : 'full';
    const result = await action(() => api.setAccountVisibility(next));
    if (result) setSnapshot(result);
  }
  async function closeWelcome() {
    if (busy) return;
    const result = await action(() => api.completeOnboarding({ skip: true }));
    if (result) { setSnapshot(result); setWelcomeOpen(false); setWelcomePassword(''); setWelcomeShowPassword(false); }
  }
  async function retrySavedCredentials() {
    const result = await action(() => api.retryCredentials(), '密码已恢复可用，可继续自动连接。');
    if (result) { setSnapshot(result); setRemember(result.settings.rememberPassword); }
  }
  async function saveManagedCredentials() {
    if (!snapshot?.profiles.some(item => item.id === profileId)) { setTab('profiles'); closeManager(); return; }
    if (!manageUsername.trim()) { setToast({ message: '请填写校园网账号。', error: true }); return; }
    if (!managePassword) { setToast({ message: '请填写校园网密码。', error: true }); return; }
    const result = await action(() => api.saveCredentials({ username: manageUsername.trim(), password: managePassword, rememberPassword: manageRemember }));
    if (result) {
      setSnapshot(result); setUsername(result.settings.username); setRemember(result.settings.rememberPassword); setPassword(''); closeManager();
      setToast({ message: result.credentialStatus.storage === 'encrypted' ? '密码已由系统加密保存，重启后仍可使用。' : '密码仅在本次运行中使用。', error: false });
    }
  }
  async function saveWelcome(skipCredentials = false) {
    const seconds = parseGuardInterval(welcomeInterval);
    if (seconds === null) { setToast({ message: intervalText, error: true }); return; }
    if (!skipCredentials && !welcomeUsername.trim()) { setToast({ message: '请填写校园网账号', error: true }); return; }
    if (!skipCredentials && !welcomePassword) { setToast({ message: '请填写校园网密码', error: true }); return; }
    const preferences = { appearance: welcomeAppearance, reconnectIntervalSeconds: seconds, ...(snapshot?.network ? { networkMode: welcomeMode } : {}) };
    const result = await action(() => api.completeOnboarding(skipCredentials ? { ...preferences, skip: true } :
      { ...preferences, username: welcomeUsername.trim(), password: welcomePassword, rememberPassword: welcomeRemember }), '设置已保存，欢迎使用岚连');
    if (result) { setSnapshot(result); setUsername(result.settings.username); setRemember(result.settings.rememberPassword); setWelcomeOpen(false); setWelcomePassword(''); setWelcomeShowPassword(false); }
  }

  async function saveReconnectInterval() {
    const seconds = parseGuardInterval(reconnectInterval);
    if (seconds === null) {
      setIntervalError(intervalText);
      return;
    }
    setIntervalError('');
    const result = await action(() => api.saveSettings({ reconnectIntervalSeconds: seconds }), `检测间隔已保存为 ${seconds} 秒。`);
    if (result) { setSnapshot(result); setReconnectInterval(String(result.settings.reconnectIntervalSeconds)); }
  }
  async function selectProfile(id: string) {
    const selected = snapshot?.profiles.find(item => item.id === id);
    if (!selected) return;
    const values = Object.fromEntries((selected.fields ?? []).map(field => [field.key, field.default ?? field.options?.[0]?.value ?? '']));
    if (isPreview) { setProfileId(id); setParameters(values); return; }
    const result = await action(() => api.saveSettings({ profileId: id, parameters: values }));
    if (result) { setSnapshot(result); setProfileId(id); setParameters(result.settings.parameters); setPassword(''); setUsername(result.settings.username); setRemember(result.settings.rememberPassword); }
  }
  function openAccountSwitcher() {
    setToast(null);
    setAccountSwitchOpen(true);
  }
  async function submitAccount(input: AccountConnectInput) {
    setToast(null);
    return action(async () => {
      const result = await api.connectAccount(input);
      setSnapshot(result);
      if (result.connection.status !== 'connected' || (!input.acceptExisting && result.sessionUsername !== input.username)) {
        throw new Error(shortText(result.connection.message));
      }
      setRemember(result.settings.rememberPassword);
      setParameters(result.settings.parameters);
      setPassword('');
      return result;
    });
  }
  async function retryAccountSave() {
    setToast(null);
    const result = await action(() => api.retryAccountSave(), '密码已由系统加密保存');
    if (result) { setSnapshot(result); setRemember(result.settings.rememberPassword); }
    return result;
  }
  async function connect() {
    if (busy || !snapshot || snapshot.connection.canDisconnect || ['checking', 'connecting', 'connected', 'disconnecting'].includes(snapshot.connection.status)) return;
    if (!snapshot.profiles.some(item => item.id === profileId)) { setTab('profiles'); setToast({ message: '请先选择适合学校的连接方案', error: true }); return; }
    const name = hasHomeAccount ? homeAccount.username : username.trim();
    if (!name) { setToast({ message: '请先填写校园网账号', error: true }); return; }
    if (!password && !homeAccount.credentialStatus.available) {
      setToast({ message: homeAccount.credentialStatus.needsRetry ? '请先重试读取已保存密码' : '请填写校园网密码', error: true });
      return;
    }
    if (isPreview) { await action(() => api.connect({ profileId, username: name, password, rememberPassword: remember, parameters })); return; }
    await submitAccount({ profileId, username: name, parameters, ...(hasHomeAccount ? { acceptExisting: true } : { password, rememberPassword: remember }) });
  }
  async function importProfile() {
    const result = await action(() => api.importProfile());
    if (result && !result.canceled) { setSnapshot(result.snapshot); setToast({ message: '连接方案已导入，可在列表中选择使用。', error: false }); }
  }
  async function exportExample(kind: 'http' | 'ruijie' = 'http') {
    const result = await action(() => api.exportExample(kind));
    if (result && !result.canceled) setToast({ message: `示例已保存${result.path ? `：${result.path}` : ''}`, error: false });
  }
  async function exportProfile(id: string) {
    if (exportPending.current || busy) return;
    exportPending.current = true;
    try {
      const result = await action(() => api.exportProfile(id));
      if (result && !result.canceled) setToast({ message: `连接方案已保存${result.path ? `：${result.path}` : '。'}`, error: false });
    } finally { exportPending.current = false; }
  }
  async function checkForUpdates() {
    if (checkUpdatePending.current || updateState?.status === 'checking') return;
    checkUpdatePending.current = true; setCheckingUpdate(true);
    try { setUpdateState(await api.checkForUpdates()); }
    catch (error) { setUpdateState({ status: 'error', currentVersion: snapshot?.app.version ?? '', message: errorMessage(error) }); }
    finally { checkUpdatePending.current = false; setCheckingUpdate(false); }
  }

  if (!snapshot) return <div className="loading-screen"><div className="brand-icon"><Wifi /></div><h2>岚连 · CDUTYB 专版</h2><p>{toast?.message ?? '正在准备你的校园连接…'}</p>{!toast && <LoaderCircle className="spin" />}</div>;
  const profile = snapshot.profiles.find(item => item.id === profileId);
  const searchQuery = profileSearch.trim().toLocaleLowerCase();
  const visibleProfiles = tab === 'profiles' ? snapshot.profiles.filter(item => (!item.archived || Boolean(searchQuery)) && (!searchQuery || [item.name, item.description, item.author, item.protocol, protocolLabel(item.protocol)].some(value => value.toLocaleLowerCase().includes(searchQuery)))) : [];
  const archivedProfiles = tab === 'profiles' ? snapshot.profiles.filter(item => item.archived) : [];
  const renderProfileCard = (item: Profile) => (<article className={`card profile-card ${item.id === profileId ? 'selected' : ''}`} key={item.id}><div className="profile-card-header"><span className="profile-emblem"><GraduationCap size={26} /></span><span className={`badge ${item.builtin ? 'subtle' : 'neutral'}`}>{item.builtin ? '应用内置' : '外部导入'}</span></div><h2>{item.name}</h2><p className="profile-description">{shortText(item.description)}</p><dl className="profile-details"><div><dt>认证协议</dt><dd>{protocolLabel(item.protocol)}</dd></div><div><dt>方案版本</dt><dd>v{item.version}</dd></div><div><dt>认证入口</dt><dd title={item.portalDiscovery?.url ?? item.homepage}>{item.portalDiscovery ? '自动发现' : item.homepage}</dd></div>{item.portalDiscovery && <><div><dt>发现地址</dt><dd title={item.portalDiscovery.url}>{item.portalDiscovery.url}</dd></div><div><dt>备用认证页</dt><dd title={item.homepage}>{item.homepage}</dd></div></>}</dl><div className="profile-actions"><button className={`button small ${item.id === profileId ? 'selected-button' : 'secondary'}`} disabled={inProgress || canDisconnect || item.id === profileId} onClick={() => void selectProfile(item.id)}>{item.id === profileId ? <><CheckCheck size={16} />当前使用</> : '使用此方案'}</button><div className="profile-tools"><button type="button" className="button secondary small profile-export" title={`导出${item.name}方案 JSON`} aria-label={`导出${item.name}方案 JSON`} disabled={busy} onClick={() => void exportProfile(item.id)}><ArrowDownToLine size={14} />导出 JSON</button><button className="icon-button" title="打开认证页" aria-label={`打开${item.name}认证页`} disabled={inProgress || !profile} onClick={() => void action(() => api.openPortal(item.id))}><ExternalLink size={17} /></button>{!item.builtin && <button className="icon-button danger-icon" disabled={inProgress || canDisconnect} title="删除方案" aria-label={`删除${item.name}方案`} onClick={() => setRemoveId(item.id)}><Trash2 size={17} /></button>}</div></div></article>);
  const credentialSummary = snapshot.credentialStatus.message || (snapshot.credentialStatus.storage === 'encrypted' ? '密码已由系统加密保存，重启后可继续使用。' : snapshot.credentialStatus.storage === 'session' ? '密码仅在本次运行中使用；勾选记住密码后可在重启后继续使用。' : '尚未保存密码。选择记住密码后，由系统加密保存。');
  const accountCardProps = {
    username: snapshot.settings.username,
    profileName: snapshot.profiles.find(item => item.id === snapshot.settings.profileId)?.name,
    credential: snapshot.credentialStatus,
    visibility: snapshot.settings.accountVisibility,
    onToggleVisibility: () => void toggleAccountVisibility(),
    disabled: busy,
  };
  const homeAccount = snapshot.selectedAccount ?? { username: snapshot.settings.username, credentialStatus: snapshot.credentialStatus };
  const hasHomeAccount = !isPreview && Boolean(homeAccount.username) && homeAccount.credentialStatus.storage !== 'none';
  const currentUsername = snapshot.sessionUsername;
  const activeSaveError = snapshot.selectedAccount?.credentialStatus.needsRetry ? snapshot.selectedAccount.credentialStatus.message : '';
  const state = snapshot.connection.status;
  const connected = state === 'connected';
  const detectedPortalOrigin = portalOrigin(snapshot.connection.portalUrl);
  const canDisconnect = connected || Boolean(snapshot.connection.canDisconnect);
  const recovery = connected ? undefined : snapshot.connection.recoveryPhase;
  const recoveryTitle = recovery === 'reconnecting' ? '正在恢复连接' : '正在确认校园网';
  const awaitingConfirmation = !canDisconnect && Boolean(snapshot.connection.awaitingConfirmation);
  const inProgress = busy || Boolean(snapshot.connection.refreshing || recovery) || ['checking', 'connecting', 'disconnecting'].includes(state);
  async function updateHomeEfficiency(enabled: boolean) {
    if (efficiencyPending) return;
    if (!enabled) { await updateSettings({ efficiencyMode: false }); return; }
    setEfficiencyPending(true);
    setToast(null);
    try {
      const result = await api.enterEfficiencyMode();
      if (result) setSnapshot(result);
    } catch (error) { setToast({ message: errorMessage(error), error: true }); }
    finally { setEfficiencyPending(false); }
  }
  async function checkNetwork() {
    await action(async () => {
      const supportsManualPortal = profile?.protocol === 'drcom-auto' || profile?.protocol === 'sangfor';
      const savedParameters = snapshot?.settings.parameters;
      if (!isPreview && !canDisconnect && supportsManualPortal && Object.entries(parameters).some(([key, value]) => value !== savedParameters?.[key])) {
        const saved = await api.saveSettings({ parameters });
        setSnapshot(saved);
        setParameters(saved.settings.parameters);
      }
      setSnapshot(await api.checkStatus());
    });
  }
  const activeTab = tabs.find(item => item.id === tab)!;
  const filteredLogs = tab === 'logs' ? snapshot.logs.filter(entry => logFilter === 'all' || entry.level === logFilter) : [];
  const recentLogs = snapshot.logs.slice(0, 3);
  const isMac = snapshot.app.platform === 'darwin';
  const platformName = isMac ? 'macOS' : snapshot.app.platform === 'win32' ? 'Windows' : '桌面';
  const autoLaunchDescription = isMac ? '登录系统时启动岚连' : snapshot.app.platform === 'win32' ? '进入 Windows 时启动岚连' : '登录系统时启动岚连';
  const network = snapshot.network;
  const linkLabel = network?.wireConnected ? '有线网络已接入' : '';
  const localIpv4 = portalOverview?.localAddress;
  const connectionMedium = [linkLabel, localIpv4 ?? snapshot.connection.ip].filter(Boolean).join(' · ') || 'Wi-Fi / 有线网络';
  const networkStateLabels = {
    candidate: '疑似校园网',
    remembered: '已记住校园网',
    unavailable: '等待 Windows 确认网线接入状态',
    paused: '等待已记住的校园网',
    wired: '当前使用有线网络',
    'wired-route': '等待有线认证路由',
    'wired-required': '等待接入有线网络',
    'wireless-blocked': '请拔下网线后使用仅无线模式',
  };
  const networkStateLabel = network ? networkStateLabels[network.state] : '';
  const guardActive = !isPreview && snapshot.settings.autoReconnect && snapshot.connection.monitoring && !snapshot.connection.reconnectPaused && (!network || network.state === 'remembered');
  const rememberNetwork = () => void action(async () => setSnapshot(await api.rememberNetwork()), '已记住此校园网。');
  const guardPaused = !isPreview && snapshot.settings.autoReconnect && snapshot.connection.reconnectPaused;
  const guardLabel = isPreview ? '界面预览' : !snapshot.settings.autoReconnect ? '已关闭' : guardPaused ? '已暂停' : guardActive ? '守护中' : network && network.state !== 'remembered' ? networkStateLabel : '等待认证';
  const guardSummary = network && snapshot.settings.autoReconnect && !guardPaused && network.state !== 'remembered'
    ? network.canRemember ? '当前网络已认证，可点击下方按钮加入守护。'
      : network.state === 'candidate' ? '检测到疑似校园网。登录或检测确认已认证后，自动开始守护。'
      : network.state === 'wired' ? '可通过有线检测或连接。确认认证成功后，自动开始守护。'
      : network.state === 'paused' ? '当前网络未加入守护。回到已记住的校园网后会恢复检测。'
      : networkStateLabel
    : !profile ? '请先前往连接方案选择学校，完成配置后即可连接和检测。' : isPreview ? '浏览器仅预览设置，网络守护请使用桌面客户端。' : !snapshot.settings.autoReconnect ? '自动重连已关闭，可随时手动检测或连接。' : guardPaused ? '守护已暂停（手动注销或托盘暂停）；再次连接成功或恢复守护后继续。' : guardActive ? `每 ${snapshot.settings.reconnectIntervalSeconds} 秒检查，确认断线时尝试重连；无可用凭据时提示手动连接。` : connected ? '当前已在线，等待网络守护开始；无可用凭据时需手动连接。' : `自动重连已开启，等待首次成功认证；检测间隔 ${snapshot.settings.reconnectIntervalSeconds} 秒。`;

  const liquidGlass = snapshot.settings.appearance === 'liquid';
  const glassHint = liquidGlass ? (snapshot.app.windowGlass ? '，并透视到桌面' : snapshot.app.platform === 'win32' ? '；当前系统不支持桌面透视，已使用应用内玻璃' : '') : '';
  const settingsAppearanceCard = <section className="card settings-card" aria-labelledby="appearance-title">
    <div className="card-heading"><div className="section-title"><span className="icon-tile"><Palette size={20} /></span><div><h2 id="appearance-title">界面外观</h2><p>经典保持熟悉，液态玻璃带来全新质感</p></div></div><span className={`badge ${liquidGlass ? 'subtle' : 'neutral'}`}>{liquidGlass ? '液态玻璃' : '经典'}</span></div>
    <div className="settings-row"><div><strong>界面风格</strong><p>默认经典界面；切换到液态玻璃后，侧边栏变为可折射的玻璃面板{glassHint}</p></div><AppearanceSlider value={snapshot.settings.appearance} disabled={busy} onChange={value => void changeAppearance(value)} /></div>
  </section>;
  return <div className={`app-shell${switchFx ? ` ${switchFx}` : ''}`} data-acrylic={snapshot.app.windowGlass || undefined}>
    <Sidebar tab={selectedTab} liquid={liquidGlass} acrylic={snapshot.app.windowGlass} profileCount={snapshot.profiles.length} version={snapshot.app.version}
      onSelect={setTab} onHelp={openHelp} />

    <div className="main-shell">
      {liquidGlass && <GlassTopbar acrylic={snapshot.app.windowGlass} />}
      <header className="titlebar"><div className="breadcrumb"><span>工作空间</span><ChevronRight size={13} /><strong>{activeTab.label}</strong></div><div className="titlebar-right"><span className={`system-status ${connected ? 'is-online' : ''}`}><span />{isPreview ? '浏览器预览' : `${platformName} 客户端`}</span><span className="titlebar-separator" /><div className="window-controls"><button title="最小化" aria-label="最小化" onClick={() => void api.windowAction('minimize')}><Minus size={15} /></button><button title="最大化或还原" aria-label="最大化或还原" onClick={() => void api.windowAction('maximize')}><Square size={12} /></button><button className="window-close" title="关闭窗口" aria-label="关闭窗口" onClick={() => void api.windowAction('close')}><X size={16} /></button></div></div></header>
      <main>
        <div className={tab === 'overview' ? 'page-heading overview-heading' : 'page-heading'}>
          <div><div className="eyebrow">{tab === 'overview' ? 'STAY CONNECTED. STAY INSPIRED.' : tab === 'profiles' ? 'A CONNECTION FOR EVERY CAMPUS.' : tab === 'logs' ? 'EVERY CONNECTION, IN SIGHT.' : tab === 'journal' ? 'THE JOURNEY SO FAR.' : 'MAKE YOURSELF AT HOME.'}</div>
            <h1>{tab === 'overview' ? '校园生活，即刻在线' : activeTab.label}<span className="heading-dot">.</span></h1>
            <p>{shortText(tab === 'overview' ? '让连接更轻松，把时间留给热爱的事' : tab === 'profiles' ? '一份轻巧的配置，连接更多校园。' : tab === 'logs' ? '查看认证与应用事件，快速定位连接问题。' : tab === 'journal' ? '版本记录、项目介绍与开发署名。' : '按你的习惯，安排每一次连接')}</p></div>
          {tab === 'overview' && onlineSettings?.configured && <div className="overview-community">
            {notices.length > 0 && <button type="button" aria-label="校园网公告" className="overview-entry announcement-heading" onClick={() => setAnnouncementListOpen(true)}>
              <span className="overview-entry-icon"><Megaphone size={17} /></span>
              <span className="announcement-heading-copy">
                <strong><span className="overview-entry-full">校园网公告</span><span className="overview-entry-short">公告</span></strong>
                <span>{notices[0].title}</span>
              </span>
              <ChevronRight size={15} className="overview-entry-arrow" />
            </button>}
            <button type="button" aria-label="给开发者留言" className="overview-entry feedback-heading" onClick={() => setFeedbackOpen(true)}>
              <span className="overview-entry-icon"><MessageSquareText size={17} /></span>
              <strong className="feedback-heading-label"><span className="overview-entry-full">给开发者留言</span><span className="overview-entry-short">留言</span></strong>
              <ChevronRight size={15} className="overview-entry-arrow" />
            </button>
          </div>}
          <div className="heading-actions">{tab === 'overview' ? <button className="button secondary small" disabled={inProgress || !profile} onClick={() => void checkNetwork()}><RefreshCw size={15} className={state === 'checking' || snapshot.connection.refreshing ? 'spin' : ''} />检测网络</button> : tab === 'profiles' ? <button className="button primary small" disabled={inProgress} onClick={() => void importProfile()}><Upload size={16} />导入连接方案</button> : <span className="heading-symbol"><activeTab.icon size={25} strokeWidth={1.5} /></span>}</div>
        </div>

        {isPreview && <div className="preview-notice"><Monitor size={15} /><span>v1.5.4 离线预览 · 公告、人数和留言均为示例。登录和发送已关闭。</span></div>}

        {!profile && <section className="profile-setup-notice" aria-labelledby="profile-setup-title"><span className="icon-tile"><GraduationCap size={23} /></span><div><h2 id="profile-setup-title">先选择你的校园连接方案</h2><p>首次使用不会预选学校。请在连接方案中搜索学校并选择匹配的方案，再填写账号密码</p></div>{tab !== 'profiles' && <button className="button primary small" onClick={() => setTab('profiles')}>前往配置<ArrowRight size={14} /></button>}</section>}

        {updateState?.status === 'available' && <div className="update-notice" role="status"><Sparkles size={17} /><span>新版本 <strong>v{updateState.latestVersion}</strong> 已发布</span><button type="button" className="text-button" onClick={() => setReleaseDialog(updateState)}>查看更新内容<ArrowRight size={14} /></button></div>}

        {tab === 'overview' && <>
          {onlineSettings?.configured && <p className="presence-summary" role="status"><Radio size={15} />
            {onlinePresence?.status === 'ready' ? `正在守护${onlinePresence.count.toLocaleString('zh-CN')}个恐龙宝宝的校园网` : onlinePresence?.status === 'disabled' ? '在线统计暂未开放' : onlinePresence ? '在线统计暂不可用' : '正在查询守护设备数…'}
          </p>}
          <section className={`connection-banner ${connected ? 'connected' : ''}`} aria-label="网络状态">
            <div className="banner-content">
              <div className="banner-statuses">
                <div className="badge status-badge"><span className={`status-dot ${inProgress ? 'pulse' : ''}`} />{recovery ? recoveryTitle : statusLabels[state]}</div>
                {(onlinePresence?.status === 'ready' || onlinePresence?.status === 'disabled') && <div className="badge status-badge" role="status"><span className="status-dot" />示例数据</div>}
              </div>
              <h2>{recovery ? recoveryTitle : connected ? (portalOverview?.status === 'ready' && portalOverview.name ? portalGreeting(portalOverview.name) : '已就绪，探索更大的世界') : state === 'error' ? '别着急，再检查一下连接' : state === 'checking' ? '正在检查校园网登录状态' : state === 'disconnecting' ? '正在注销校园网' : state === 'connecting' ? '正在为你建立连接' : '下一站，畅快的校园生活'}</h2><p>{recovery ? (recovery === 'reconnecting' ? '已确认认证中断，正在尝试恢复' : '正在复核当前校园网的认证状态') : shortText(snapshot.connection.message || '连接校园网络后，使用你的账号完成认证')}</p><div className="banner-meta"><span><ShieldCheck size={14} />本地管理 · 安心连接</span><i /><span><EthernetPort size={14} />{connectionMedium}</span></div>
            </div><SignalArtwork connected={connected} />
          </section>

          <div className="overview-grid">
            <section className={`card account-card ${canDisconnect ? 'session-card' : ''}`} aria-label={canDisconnect ? '校园网会话' : '校园网认证'}>
              {!profile ? <div className="profile-unselected"><Puzzle size={35} strokeWidth={1.4} /><h2>尚未选择连接方案</h2><p>前往配置页，选择适合学校的认证方案</p><button type="button" className="button primary" onClick={() => setTab('profiles')}>前往配置<ArrowRight size={16} /></button></div> : recovery ? <div className="auth-checking" role="status">
                <span className="auth-checking-icon"><LoaderCircle size={28} className="spin" /></span>
                <h2>{recoveryTitle}</h2>
                <p>{recovery === 'reconnecting' ? '认证恢复后会自动回到在线状态' : '正在查询当前设备是否已通过认证'}</p>
                <span>{profile.name}</span>
              </div> : canDisconnect ? <>
                <div className="card-heading"><div className="section-title"><span className={`icon-tile ${connected ? 'session-icon' : ''}`}><ShieldCheck size={20} /></span><div><h2>{connected ? '已登录校园网' : state === 'disconnecting' ? '正在注销校园网' : state === 'checking' ? '正在确认登录状态' : '登录状态待确认'}</h2><p>{connected ? '当前设备已通过认证' : '请刷新状态，或注销当前连接'}</p></div></div><span className="step-label">CAMPUS SESSION</span></div>
                <div className={`session-notice ${connected ? 'verified' : 'unconfirmed'}`} role="status">{connected ? <CheckCheck size={23} /> : inProgress ? <LoaderCircle size={23} className="spin" /> : <CircleHelp size={23} />}<p>{connected ? '当前设备已通过校园网认证' : shortText(snapshot.connection.message)}</p></div>
                <dl className="session-details">{portalSession && <div><dt>在线设备</dt><dd className="portal-device-status">
                  <span>{portalOverview?.status === 'ready' && portalOverview.deviceCount !== null ? `${portalOverview.deviceCount} 台` : (portalRefreshing || !portalOverview ? '正在读取' : '暂无法读取')}</span>
                  <button type="button" className="text-button" onClick={refreshPortal} disabled={portalRefreshing}>刷新设备</button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => void action(() => api.openOnlineDevices(portalSession))}>查看在线设备<ExternalLink size={13} /></button>
                </dd></div>}<div><dt>所属校园</dt><dd>{profile?.name}</dd></div><div><dt>认证状态</dt><dd className={connected ? 'session-status' : ''}>{connected ? <><span />已登录</> : state === 'disconnecting' ? '正在注销' : state === 'checking' ? '正在检查' : '待确认'}</dd></div><div><dt>当前账号</dt><dd>{currentUsername ? (snapshot.settings.accountVisibility === 'full' ? currentUsername : maskAccount(currentUsername)) : '未确认'}</dd></div>{detectedPortalOrigin && <div><dt>认证入口</dt><dd title={detectedPortalOrigin}>{detectedPortalOrigin}</dd></div>}{(localIpv4 || snapshot.connection.ip) && <div><dt>{localIpv4 ? '本机 IPv4' : '设备 IP'}</dt><dd>{localIpv4 ?? snapshot.connection.ip}</dd></div>}{snapshot.connection.checkedAt && <div><dt>上次检查</dt><dd>{timeLabel(snapshot.connection.checkedAt)}</dd></div>}</dl>
                <div className="session-actions"><button type="button" className="button secondary" disabled={inProgress || !profile} onClick={() => void action(async () => setSnapshot(await api.checkStatus()))}><RefreshCw size={16} className={state === 'checking' || snapshot.connection.refreshing ? 'spin' : ''} />刷新状态</button><button type="button" className="button disconnect-button" disabled={inProgress} onClick={() => void action(async () => setSnapshot(await api.disconnect()))}>{state === 'disconnecting' ? <LoaderCircle size={16} className="spin" /> : <Power size={16} />}{state === 'disconnecting' ? '正在注销…' : '注销校园网'}</button></div>
                {!isPreview && <div className="account-session-tools">
                  <button type="button" className="text-button" disabled={inProgress} onClick={openAccountSwitcher}>登录其他账号<ChevronRight size={14} /></button>
                  {activeSaveError && <button type="button" className="text-button" disabled={inProgress} onClick={() => void retryAccountSave()}>重试加密保存<KeyRound size={14} /></button>}
                </div>}
                {activeSaveError && <p className="account-save-error" role="status">{shortText(activeSaveError)}</p>}
                <p className="session-footnote">手动注销或托盘暂停会停止自动重连；再次连接成功或“恢复守护”后继续</p>
              </> : state === 'checking' ? <div className="auth-checking" role="status"><span className="auth-checking-icon"><LoaderCircle size={28} className="spin" /></span><h2>正在检查登录状态</h2><p>正在向校园网确认当前设备是否已认证。<br />已登录时会自动显示在线状态</p><span>{profile?.name}</span></div> : awaitingConfirmation ? <div className="auth-checking auth-unconfirmed" role="status">
              <span className="auth-checking-icon"><CircleHelp size={27} /></span><h2>校园网状态待确认</h2>
              <p>{shortText(snapshot.connection.message)}</p>
              <button type="button" className="button secondary small" disabled={inProgress} onClick={() => void checkNetwork()}><RefreshCw size={15} />重新检测</button>
              </div> : <>
              <div className="card-heading"><div className="section-title"><span className="icon-tile"><GraduationCap size={20} /></span><div><h2>连接校园网</h2><p>{hasHomeAccount ? '使用卡片上的账号完成认证' : '选择学校，输入你的认证信息'}</p></div></div><span className="step-label">01 / CONNECT</span></div>
              <form onSubmit={event => { event.preventDefault(); void connect(); }}>
                <label className="field-label" htmlFor="profile">连接方案</label><div className="select-wrapper school-select"><GraduationCap size={18} /><select id="profile" value={profileId} disabled={inProgress || canDisconnect} onChange={event => void selectProfile(event.target.value)}><option value="" disabled>请先选择连接方案</option>{snapshot.profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><ChevronDown size={16} /></div>
                {hasHomeAccount ? <div className="home-saved-account"><SavedAccountCard key={homeAccount.username} {...accountCardProps} username={homeAccount.username} credential={homeAccount.credentialStatus} /></div> : <>
                <div className="input-row"><div><label className="field-label" htmlFor="username">校园网账号</label><input id="username" name="username" autoComplete="off" value={username} disabled onChange={event => setUsername(event.target.value)} placeholder="预览不接受账号" maxLength={200} /></div><div><label className="field-label" htmlFor="password">登录密码</label><div className="password-input"><input id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="off" value={password} disabled onChange={event => setPassword(event.target.value)} placeholder={snapshot.credentialStatus.needsRetry && !snapshot.credentialStatus.available ? '已保存，等待重新读取' : snapshot.credentialStatus.available && username === snapshot.settings.username ? '密码可用，留空使用' : '预览不接受密码'} maxLength={1024} /><button type="button" aria-label={showPassword ? '隐藏密码' : '显示密码'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></div></div>
                </>}
                {(profile?.fields ?? []).length > 0 && <div className="profile-fields">{profile?.fields?.map(field => <div key={field.key}><label className="field-label" htmlFor={`param-${field.key}`}>{field.label}</label>{field.options ? <div className="select-wrapper"><select id={`param-${field.key}`} value={parameters[field.key] ?? field.default ?? ''} disabled={inProgress || canDisconnect} onChange={event => setParameters({ ...parameters, [field.key]: event.target.value })}>{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={15} /></div> : <input id={`param-${field.key}`} value={parameters[field.key] ?? field.default ?? ''} disabled={inProgress || canDisconnect} onChange={event => setParameters({ ...parameters, [field.key]: event.target.value })} placeholder={field.placeholder} maxLength={field.key === 'portalUrl' ? 500 : 200} />}</div>)}</div>}
                <div className="form-options">
                  {!hasHomeAccount && <label className="checkbox-label"><input type="checkbox" checked={remember} disabled={inProgress || canDisconnect} onChange={event => setRemember(event.target.checked)} />记住密码<LockKeyhole size={12} /></label>}
                  {(hasHomeAccount || snapshot.savedAccounts?.some(item => item.encrypted)) && <button type="button" className="text-button" disabled={inProgress} onClick={openAccountSwitcher}>登录其他账号<ChevronRight size={14} /></button>}
                  <button type="button" className="text-button" disabled={inProgress || !profile} onClick={() => void action(() => api.openPortal(profileId))}>打开认证页<ExternalLink size={12} /></button>
                </div>
                <button type="submit" className="button primary connect-button" disabled>{inProgress ? <LoaderCircle size={18} className="spin" /> : <Wifi size={19} />}{state === 'connecting' ? '正在连接…' : '连接校园网'}<ArrowRight size={17} /></button>
                {(!hasHomeAccount || homeAccount.credentialStatus.message) && <div className="form-footnote"><ShieldCheck size={13} />{shortText(isPreview ? '桌面客户端支持本地保存账号密码' : hasHomeAccount ? homeAccount.credentialStatus.message : credentialSummary)}</div>}
                {homeAccount.credentialStatus.needsRetry && <button type="button" className="button secondary small credential-retry" disabled={busy} onClick={() => void (snapshot.selectedAccount ? retryAccountSave() : retrySavedCredentials())}><RefreshCw size={14} />{homeAccount.credentialStatus.storage === 'encrypted' ? '重试读取已保存密码' : '加密保存本次密码'}</button>}
              </form>
              </>}
            </section>

            <aside className="overview-side">
              <section className="card quick-card"><div className="compact-heading"><h2><Sparkles size={17} />连接偏好</h2><button title="更多设置" aria-label="更多设置" className="icon-button" onClick={() => setTab('settings')}><MoreHorizontal size={18} /></button></div><div className="quick-setting"><div><strong>开机自启动</strong><p>{autoLaunchDescription}</p></div><Toggle label="开机自启动" checked={snapshot.settings.autoLaunch} onChange={value => void updateSettings({ autoLaunch: value })} disabled={inProgress} /></div><div className="quick-setting"><div><strong>启动后自动连接</strong><p>使用已保存的账号认证</p></div><Toggle label="启动后自动连接" checked={snapshot.settings.autoConnect} onChange={value => void updateSettings({ autoConnect: value })} disabled={inProgress || !profile} /></div><div className="quick-setting"><div><strong>断线自动重连</strong><p>成功连接后定期检测，确认断线时尝试恢复</p></div><Toggle label="断线自动重连" checked={snapshot.settings.autoReconnect} onChange={value => void updateSettings({ autoReconnect: value })} disabled={inProgress} /></div>
              {windowsDesktop && <div className="quick-setting quick-efficiency">
                <div><strong>效率模式</strong><p>进入托盘，继续守护校园网</p></div>
                <Toggle label="效率模式" checked={snapshot.settings.efficiencyMode} disabled={efficiencyPending || (snapshot.settings.efficiencyMode && inProgress)} onChange={value => void updateHomeEfficiency(value)} />
              </div>}
              <div className={`preference-tip guard-tip ${guardActive ? 'active' : guardPaused ? 'paused' : ''}`}><span /><p>{shortText(guardSummary)}</p></div>{network?.canRemember && <button type="button" className="button secondary small" disabled={inProgress} onClick={rememberNetwork}>记住此校园网</button>}</section>
              <OverviewSchemeCard name={profile?.name} protocol={profile && protocolLabel(profile.protocol)} version={profile?.version}
                portal={detectedPortalOrigin || (!profile?.portalDiscovery && profile?.homepage) || undefined} showAuthor={canDisconnect && !recovery}
                onOpenAuthor={url => void action(() => api.openUrl(url))}
                onCopyAuthorProfile={url => void action(() => api.copyText(url), '主页地址已复制')}
                onManage={() => setTab('profiles')} />
            </aside>
          </div>

          <section className="card activity-card"><div className="compact-heading"><h2><Clock3 size={17} />最近活动</h2><button className="text-button muted" onClick={() => setTab('logs')}>查看全部<ChevronRight size={14} /></button></div><div className="log-list">{recentLogs.length ? recentLogs.map(entry => <LogRow entry={entry} key={entry.id} onInspect={setInspectedLog} />) : <div className="empty-inline">还没有连接记录，从第一次连接开始。</div>}</div></section>
        </>}

        {tab === 'profiles' && <>
          <div className="info-strip"><ShieldCheck size={20} /><div><strong>可扩展，也保持轻巧</strong><p>导入 JSON 配置即可添加认证方式。导入前会展示请求地址，请确认来自可信来源</p></div><span className="badge subtle">{visibleProfiles.length} 个方案</span></div>
          <div className="profile-search"><label className="field-label" htmlFor="profile-search">搜索连接方案</label><div className="profile-search-input"><Search size={18} aria-hidden="true" /><input id="profile-search" type="search" value={profileSearch} onChange={event => setProfileSearch(event.target.value)} placeholder="搜索学校、方案名称、描述、作者或认证协议" aria-describedby="profile-search-results" />{profileSearch && <button type="button" className="icon-button" aria-label="清除方案搜索" onClick={() => setProfileSearch('')}><X size={17} /></button>}</div><p id="profile-search-results" role="status">{searchQuery ? `找到 ${visibleProfiles.length} 个匹配方案，共 ${snapshot.profiles.length} 个` : `共 ${snapshot.profiles.length} 个连接方案`}</p></div>
          {searchQuery && !visibleProfiles.length && <div className="card profile-search-empty"><Search size={30} strokeWidth={1.4} /><h2>没有找到匹配的连接方案</h2><p>试试其他学校名称或认证协议，也可以导入学校提供的方案</p><button type="button" className="button secondary small" onClick={() => setProfileSearch('')}>清除搜索</button></div>}
          <div className="profile-grid">{visibleProfiles.map(renderProfileCard)}{!searchQuery && <button className="import-card" disabled={inProgress} onClick={() => void importProfile()}><span><Upload size={26} /></span><strong>添加你的校园</strong><p>导入 .json 连接方案</p><span className="import-card-link">选择配置文件<ArrowRight size={15} /></span></button>}</div>
          {!searchQuery && archivedProfiles.length > 0 && <div className="archived-profiles"><button className="text-button archived-toggle" onClick={() => setShowArchived(value => !value)}><ChevronRight size={14} className={showArchived ? 'expanded' : ''} />{showArchived ? '收起更多内置方案' : `展开更多内置方案（${archivedProfiles.length}）`}</button>{showArchived && <div className="profile-grid">{archivedProfiles.map(renderProfileCard)}</div>}</div>}
          <section className="developer-card"><div className="developer-icon"><FileJson2 size={30} strokeWidth={1.5} /></div><div><span className="eyebrow">BUILT TO BE EXTENDED</span><h2>让更多校园，一键相连</h2><p>选择 HTTP 或锐捷示例，按学校认证页填写地址、服务与协议参数</p></div><div style={{ display: 'flex', flexDirection: 'column', gap: 8, flexShrink: 0, marginLeft: 'auto' }}><button className="button secondary" title="导出 HTTP 方案示例" disabled={busy} onClick={() => void exportExample('http')}><ArrowDownToLine size={16} />导出方案示例</button><button className="button secondary" disabled={busy} onClick={() => void exportExample('ruijie')}><ArrowDownToLine size={16} />导出锐捷示例</button></div></section>
        </>}

        {tab === 'logs' && <section className="card full-log-card"><div className="compact-heading"><h2><Terminal size={18} />运行记录<span className="count-label">{snapshot.logs.length}</span></h2><div className="log-toolbar"><select aria-label="筛选日志" value={logFilter} onChange={event => setLogFilter(event.target.value)}><option value="all">全部类型</option><option value="info">信息</option><option value="success">成功</option><option value="warning">提醒</option><option value="error">错误</option></select><button className="button secondary small" onClick={() => void action(async () => { await api.copyText(filteredLogs.map(entry => `[${entry.time}] [${levelLabels[entry.level]}] ${entry.message}`).join('\n')); }, '日志已复制。')}><Copy size={14} />复制日志</button></div></div><div className="log-list">{filteredLogs.length ? filteredLogs.map(entry => <LogRow entry={entry} key={entry.id} onInspect={setInspectedLog} />) : <div className="empty-state"><Terminal size={36} strokeWidth={1.3} /><h3>这里还很安静</h3><p>符合筛选条件的活动会显示在这里</p></div>}</div><div className="log-footer"><ShieldCheck size={14} />日志不记录密码，记录保留在当前会话中。</div></section>}

        {tab === 'journal' && <div className="settings-layout">
          <section className="card settings-card">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><FileText size={20} /></span><div><h2>关于上游项目</h2><p>本应用的原点</p></div></div><span className="badge subtle">经授权衍生</span></div>
            <div className="settings-row"><div><strong>岚连 Campus Link</strong><p>{projectIntro}</p><p className="about-detail">上游仓库：{upstreamRepo} · 官网：{upstreamSite}</p></div><div className="journal-actions"><button className="button secondary small" onClick={() => void action(() => api.openUrl(upstreamRepo), '已在浏览器中打开上游仓库。')}><ExternalLink size={14} />打开上游仓库</button></div></div>
            <div className="settings-row"><div><strong>本分支项目 · 岚连 CDUTYB 专版</strong><p>本项目仓库：{forkRepo}</p><p className="about-detail">液态玻璃版与 CDUTYB 专版的源码、Issue 与 Release 均在此仓库发布</p></div><div className="journal-actions"><button className="button secondary small" onClick={() => void action(() => api.openUrl(forkRepo), '已在浏览器中打开本项目仓库。')}><ExternalLink size={14} />打开本项目仓库</button></div></div>
          </section>
          <section className="card settings-card">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><ShieldCheck size={20} /></span><div><h2>授权与署名</h2><p>授权说明与维护者</p></div></div></div>
            <div className="settings-row"><div><strong>原作者</strong><p>NingMeng123 · 岚连 · Campus Link；2026-10-16 经确认获得完整修改与分发授权</p></div></div>
            <div className="settings-row"><div><strong>本专版开发与适配</strong><p>{maintainer.name}</p></div><button className="button secondary small" onClick={() => void action(() => api.copyText(forkRepo), '仓库地址已复制。')}><Copy size={14} />复制仓库地址</button></div>
            <div className="settings-row"><div><strong>许可</strong><p>本仓库以 MIT 许可发布；上游与第三方许可（scu_net_auto_login 等）按原文保留</p></div></div>
          </section>
          <section className="card settings-card">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><Clock3 size={20} /></span><div><h2>版本记录</h2><p>最近几次更新（新 → 旧）</p></div></div></div>
            <div className="journal-list">{journalEntries.map(entry => <div className="journal-entry" key={entry.scope + entry.version}><div className="journal-entry-head"><span className={entry.scope === 'derived' ? 'badge subtle' : 'badge neutral'}>v{entry.version}</span><strong>{entry.title}</strong><span className="journal-date">{entry.date}{entry.scope === 'upstream' ? ' · 上游' : ''}</span></div><ul>{entry.items.map(item => <li key={item}>{item}</li>)}</ul></div>)}</div>
          </section>
        </div>}
        {tab === 'settings' && <div className="settings-layout">{settingsAppearanceCard}<section className="card settings-card"><div className="card-heading"><div className="section-title"><span className="icon-tile"><Monitor size={20} /></span><div><h2>启动与窗口</h2><p>让岚连 · CDUTYB 专版配合你的使用习惯</p></div></div></div>{[
          { key: 'autoLaunch' as const, title: '开机自启动', description: isMac ? '登录 macOS 后自动启动应用。安装版可用。' : '登录系统后自动启动应用。安装版可用。' },
          { key: 'autoConnect' as const, title: '启动后自动连接', description: '需先成功保存账号密码；启动时先检测认证状态。' },
          { key: 'minimizeToTray' as const, title: '关闭时最小化到托盘', description: '点击关闭按钮后在后台保留，可从系统托盘退出。' },
        ].map(item => <div className="settings-row" key={item.key}><div><strong>{item.title}</strong><p>{shortText(item.description)}</p></div><Toggle label={item.title} checked={snapshot.settings[item.key]} disabled={inProgress || (item.key === 'autoConnect' && !profile)} onChange={value => void updateSettings({ [item.key]: value })} /></div>)}
          {windowsDesktop && <div className="settings-row"><div><strong>效率模式</strong><p>{snapshot.settings.minimizeToTray ? '关闭到托盘时释放界面内存，断线守护继续运行。重新打开时重新加载界面。' : '开启「关闭时最小化到托盘」后可使用。'}</p></div><Toggle label="效率模式" checked={snapshot.settings.efficiencyMode} disabled={inProgress || !snapshot.settings.minimizeToTray} onChange={value => void updateSettings({ efficiencyMode: value })} /></div>}
        </section>
          <section className="card settings-card" aria-labelledby="diagnostics-title">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><ArrowDownToLine size={20} /></span><div><h2 id="diagnostics-title">诊断与帮助</h2><p>远程排障用的脱敏信息</p></div></div></div>
            <div className="settings-row"><div><strong>导出诊断包</strong><p>包含应用信息、网络概况与本次运行的脱敏日志，不含密码，可放心发给协助排查的人</p></div><button className="button secondary small" disabled={inProgress} onClick={() => void action(async () => { const result = await api.exportDiagnostics(); if (!result.canceled) setToast({ message: '诊断包已导出。', error: false }); })}><ArrowDownToLine size={14} />导出诊断包</button></div>
          </section>
          <section className="card settings-card guard-card" aria-labelledby="guard-title">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><Radio size={20} /></span><div><h2 id="guard-title">网络守护</h2><p>成功连接后定期检查，确认断线时尝试恢复</p></div></div><span className={`badge ${guardActive ? 'subtle' : 'neutral'}`}>{guardLabel}</span></div>
            <div className="settings-row"><div><strong>断线自动重连</strong><p>使用本次连接的认证信息或已保存密码；无可用凭据时提示手动连接</p></div><Toggle label="断线自动重连" checked={snapshot.settings.autoReconnect} disabled={inProgress} onChange={value => void updateSettings({ autoReconnect: value })} /></div>
            <form className="settings-row interval-settings" noValidate onSubmit={event => { event.preventDefault(); void saveReconnectInterval(); }}>
              <div><label className="settings-field-label" htmlFor="reconnect-interval">检测间隔（秒）</label><p id="reconnect-interval-help">{guardInterval.min}–{guardInterval.max} 秒，默认 {guardInterval.defaultSeconds} 秒。保存后应用新间隔</p></div>
              <div className="interval-editor"><div className="interval-controls"><input id="reconnect-interval" type="number" inputMode="numeric" min={guardInterval.min} max={guardInterval.max} step={1} value={reconnectInterval} disabled={inProgress} aria-invalid={Boolean(intervalError)} aria-describedby={intervalError ? 'reconnect-interval-help reconnect-interval-error' : 'reconnect-interval-help'} onChange={event => { setReconnectInterval(event.target.value); setIntervalError(''); }} /><button className="button secondary small" type="submit" disabled={inProgress || reconnectInterval === String(snapshot.settings.reconnectIntervalSeconds)}>保存间隔</button></div>{intervalError && <p className="field-error" id="reconnect-interval-error" role="alert">{intervalError}</p>}</div>
            </form>
            {network && <>
              <div className="settings-row">
                <div><span className="settings-field-label" id="network-mode-title">校园网接入模式</span><p>{networkStateLabel}{network.label ? ` · ${network.label}` : ''}</p></div>
                <NetworkModePicker labelledBy="network-mode-title" value={network.mode} disabled={inProgress} onChange={mode => {
                  void action(async () => setSnapshot(await api.setNetworkMode(mode)));
                }} />
              </div>
              {profile?.id === 'builtin-cdut-yibin-ruijie' && <div className="settings-row">
                <div><label className="settings-field-label" htmlFor="campus-wifi-mode">校园 Wi-Fi 自动连接</label><p>自动认证需开启「启动后自动连接」并保存账号密码</p></div>
                <select id="campus-wifi-mode" className="settings-select" value={network.wifiBehavior} disabled={inProgress || network.mode === 'wired'} onChange={event => {
                  const behavior = event.target.value === 'join' ? 'join' : 'authenticate';
                  void action(async () => setSnapshot(await api.setWifiBehavior(behavior)));
                }}>
                  <option value="authenticate">连上校园 Wi-Fi 后认证</option>
                  <option value="join">发现已保存的校园 Wi-Fi 就连接并认证</option>
                </select>
              </div>}
              {network.canRemember && <div className="settings-row"><div><strong>当前网络已确认在线</strong><p>记住后可在此校园网自动检查和恢复连接</p></div><button type="button" className="button secondary small" disabled={inProgress} onClick={rememberNetwork}>记住此校园网</button></div>}
              {network.records.map(record => <div key={record.id} className="settings-row">
                <div><strong>{record.label}</strong><p>{record.type === 'wired' ? '有线' : '无线'} · {snapshot.profiles.find(item => item.id === record.profileId)?.name ?? '连接方案'}</p></div>
                <button type="button" className="button secondary small" disabled={inProgress} aria-label={'移除校园网记录 ' + record.label} onClick={() => void action(async () => setSnapshot(await api.forgetNetwork(record.id)), '已移除校园网记录。')}>移除</button>
              </div>)}
            </>}
            <div className={`guard-status ${guardActive ? 'active' : guardPaused ? 'paused' : ''}`}><ShieldCheck size={16} /><p>{shortText(guardSummary)}<span>手动注销或托盘暂停都会停止守护；再次连接成功或“恢复守护”后继续。服务器暂不可达时不会把状态未知当作断线。</span></p></div>
          </section><section className="card settings-card account-settings" aria-labelledby="account-settings-title">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><LockKeyhole size={20} /></span><h2 id="account-settings-title">账号与隐私</h2></div></div>
            <div className="account-settings-body">
              <SavedAccountCard {...accountCardProps} />
              <div>
                <p className="account-settings-summary">{credentialSummary}</p>
                <div className="account-settings-actions">
                  {(snapshot.credentialStatus.needsRetry || (snapshot.credentialStatus.storage === 'session' && snapshot.app.secureStorage)) && <button type="button" className="button secondary small" disabled={busy} onClick={() => void retrySavedCredentials()}><RefreshCw size={14} />{snapshot.credentialStatus.storage === 'encrypted' ? '重试读取已保存密码' : '加密保存本次密码'}</button>}
                  <button type="button" className="button primary small" disabled onClick={openManager}><KeyRound size={14} />管理账号密码</button>
                  {!isPreview && profile && <button type="button" className="button secondary small" disabled={inProgress} onClick={openAccountSwitcher}>切换账号<ChevronRight size={14} /></button>}
                  <button type="button" className="button secondary small" disabled={inProgress || (!snapshot.credentialStatus.available && !snapshot.credentialStatus.needsRetry)} onClick={() => void action(async () => { const value = await api.clearCredentials(); setSnapshot(value); setPassword(''); setRemember(false); }, '本地密码已清除，自动连接已关闭。')}><Trash2 size={14} />清除密码</button>
                </div>
              </div>
            </div>
            {onlineSettings?.configured && <div className="settings-row"><div>
              <strong>参与在线统计</strong>
              <p>守护中约每 2 分钟发送随机安装标识，用于设备去重。关闭后停止上报，已有在线记录在 5 分钟内过期。</p>
              <p role="status">{onlineReportLabels[onlineSettings.reportStatus]}{onlineSettings.lastReportedAt && <>
                {onlineSettings.reportStatus !== 'reported' && ' · '}最近成功上报 <time dateTime={onlineSettings.lastReportedAt}>{dateTimeLabel(onlineSettings.lastReportedAt)}</time>
              </>}</p>
            </div><Toggle label="参与在线统计" checked={onlineSettings.participating} disabled={savingParticipation} onChange={value => void setParticipation(value)} /></div>}
          </section>
          <section className="card settings-card update-card" aria-labelledby="update-card-title">
            <div className="card-heading"><div className="section-title"><span className="icon-tile"><ArrowDownToLine size={20} /></span><div><h2 id="update-card-title">软件更新</h2><p>获取新功能与修复，保持岚连常新</p></div></div><span className={`badge ${updateState?.status === 'available' ? 'subtle' : 'neutral'}`} role="status">{checkingUpdate ? '正在检查' : updateLabels[updateState?.status ?? 'idle']}</span></div>
            <div className="settings-row update-check-row"><div><strong>当前版本 v{snapshot.app.version}</strong><p>{isPreview ? '更新检查请使用桌面客户端。' : '应用启动时自动检查正式版本，也可以手动检查。'}</p>{updateState?.checkedAt && dateTimeLabel(updateState.checkedAt) && <p className="update-checked-at">上次检查：<time dateTime={updateState.checkedAt}>{dateTimeLabel(updateState.checkedAt)}</time></p>}</div><button type="button" className="button secondary small" disabled={checkingUpdate || updateState?.status === 'checking'} onClick={() => void checkForUpdates()}><RefreshCw size={14} className={checkingUpdate || updateState?.status === 'checking' ? 'spin' : ''} />{checkingUpdate || updateState?.status === 'checking' ? '正在检查…' : '检查更新'}</button></div>
            {updateState?.status === 'error' && <p className="update-error" role="status"><CircleHelp size={15} />{updateState.message || '暂时无法检查更新，请稍后重试。'}</p>}
            {updateState?.status === 'up-to-date' && <p className="update-current" role="status"><CheckCheck size={15} />当前已是最新正式版本</p>}
            {updateState?.status === 'available' && <div className="update-available"><div><strong>新版本 v{updateState.latestVersion} 已就绪</strong><p>查看更新内容后，前往 Releases 下载对应系统的安装包</p></div><div className="update-actions"><button type="button" className="button secondary small" onClick={() => setReleaseDialog(updateState)}>查看更新内容</button><button type="button" className="button primary small" disabled={busy} onClick={() => void action(() => api.openRelease())}>前往 Releases 下载<ExternalLink size={13} /></button></div></div>}
          </section><section className="about-card"><div className="brand-icon"><Wifi size={28} /></div><div><h2>岚连 · CDUTYB 专版</h2><p>面向成都理工大学（宜宾校区）的校园网连接工具 · v{snapshot.app.version}</p><p className="about-detail">{snapshot.app.packaged ? `${platformName} 安装版` : isPreview ? '浏览器预览' : '开发模式'} · 基于 NingMeng123 的 Campus Link 构建 · 独立辅助工具</p></div><button className="text-button" onClick={() => setHelp(true)}>使用帮助<ArrowRight size={15} /></button></section></div>}

        <footer className="page-footer"><span><span className="footer-mark">⌁</span> 简单连接，自在校园。</span><span>MADE FOR YOUR CAMPUS <span className="footer-dot">✦</span></span></footer>
      </main>
    </div>

    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role="alert">{toast.error ? <CircleHelp size={19} /> : <Check size={19} />}<span>{shortText(toast.message)}</span><button aria-label="关闭提示" onClick={() => setToast(null)}><X size={16} /></button></div>}
    {releaseDialog && <UpdateDialog release={releaseDialog} onClose={() => setReleaseDialog(null)} />}
    <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} onDraftChange={setFeedbackHasDraft} />
    {announcementListOpen && <Modal titleId="announcement-list-title" onClose={() => setAnnouncementListOpen(false)} className="announcement-dialog">
      <h2 id="announcement-list-title">校园网公告</h2>
      <div className="announcement-list">
        {notices.length === 0 && <p className="community-note">暂无有效公告</p>}
        {notices.map(notice => <details key={notice.id}>
          <summary>{notice.title}</summary>
          <p className="community-text">{notice.text}</p>
          <p className="community-receipt">有效至 <time dateTime={new Date(notice.endsAt).toISOString()}>{communityTime.format(notice.endsAt)}</time></p>
        </details>)}
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setAnnouncementListOpen(false)}>关闭</button></div>
    </Modal>}
    {noticeDialog && <Modal key={noticeDialog.id + ':' + noticeDialog.revision} titleId="announcement-dialog-title" onClose={() => {}} className="announcement-dialog">
      <h2 id="announcement-dialog-title">校园网公告</h2>
      <h3>{noticeDialog.title}</h3>
      <p className="community-text">{noticeDialog.text}</p>
      <div className="modal-actions"><button type="button" className="button primary" onClick={() => acknowledge(noticeDialog)}>确认</button></div>
    </Modal>}
    {inspectedLog && <ResponseDialog entry={inspectedLog} onClose={() => setInspectedLog(null)} />}
    {help && <Modal titleId="help-title" onClose={() => setHelp(false)} busy={busy}><button className="modal-close icon-button" aria-label="关闭帮助" onClick={() => setHelp(false)}><X size={19} /></button><span className="icon-tile large"><Wifi size={27} /></span><h2 id="help-title">三步，回到校园在线生活</h2><div className="help-step"><b>1</b><div><strong>接入学校网络</strong><p>先在系统中连接校园 Wi-Fi 或插入校园网网线。本工具负责校园网认证</p></div></div><div className="help-step"><b>2</b><div><strong>选择方案并填写账号</strong><p>首次启动先前往连接方案选择学校，再填写认证账号密码。已配置方案后，启动时会检查校园网登录状态</p></div></div><div className="help-step"><b>3</b><div><strong>连接，或按需自动连接</strong><p>点击连接完成认证。勾选记住密码后可开启启动自动连接；开机自启动需要安装桌面版本</p></div></div><div className="help-note"><Network size={18} /><p>连接失败时查看活动日志。账号欠费、设备限制等问题请通过学校认证页或校园网服务渠道处理</p></div><button className="button primary" onClick={() => setHelp(false)}>开始使用<ArrowRight size={16} /></button></Modal>}
    {removeId && <Modal titleId="remove-title" onClose={() => setRemoveId(null)} small busy={busy} error={toast?.error ? toast.message : undefined}><h2 id="remove-title">移除这个连接方案？</h2><p>配置将从本机移除，之后可以重新导入</p><div className="modal-actions"><button className="button secondary" onClick={() => setRemoveId(null)}>取消</button><button className="button danger" disabled={busy} onClick={() => void action(async () => { const value = await api.removeProfile(removeId); setSnapshot(value); setProfileId(value.settings.profileId); setParameters(value.settings.parameters); setUsername(value.settings.username); setRemember(value.settings.rememberPassword); setPassword(''); setRemoveId(null); }, '连接方案已移除。')}>确认移除</button></div></Modal>}
    {welcomeOpen && <Modal titleId="welcome-title" className="welcome-dialog" onClose={() => void closeWelcome()} busy={busy} error={toast?.error ? toast.message : undefined}>
      <h2 id="welcome-title">欢迎使用 · 岚连</h2>
      <div className="welcome-options">
        <WelcomeAppearancePicker value={welcomeAppearance} disabled={busy} onChange={setWelcomeAppearance} />
        <div className="welcome-network-options">
          {snapshot.network && <div><span className="field-label" id="welcome-network-mode-title">校园网接入模式</span><NetworkModePicker labelledBy="welcome-network-mode-title" value={welcomeMode} disabled={busy} onChange={setWelcomeMode} /></div>}
          <div><label className="field-label" htmlFor="welcome-interval">断连检测间隔（秒）</label><input id="welcome-interval" name="welcome-interval" type="number" inputMode="numeric" min={guardInterval.min} max={guardInterval.max} step={1} value={welcomeInterval} onChange={event => setWelcomeInterval(event.target.value)} placeholder={`默认 ${guardInterval.defaultSeconds} 秒`} /></div>
        </div>
        <div className="welcome-credentials">
          <div><label className="field-label" htmlFor="welcome-username">校园网账号</label><input id="welcome-username" name="welcome-username" autoComplete="username" value={welcomeUsername} onChange={event => setWelcomeUsername(event.target.value)} placeholder="请输入学号 / 认证账号" maxLength={200} /></div>
          <div><label className="field-label" htmlFor="welcome-password">登录密码</label><div className="password-input"><input id="welcome-password" name="welcome-password" type={welcomeShowPassword ? 'text' : 'password'} autoComplete="off" value={welcomePassword} onChange={event => setWelcomePassword(event.target.value)} placeholder="请输入校园网密码" maxLength={1024} /><button type="button" aria-label={welcomeShowPassword ? '隐藏密码' : '显示密码'} onClick={() => setWelcomeShowPassword(!welcomeShowPassword)}>{welcomeShowPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></div>
          <label className="checkbox-label credential-choice"><input type="checkbox" checked={welcomeRemember} disabled={busy || !snapshot.app.secureStorage} onChange={event => setWelcomeRemember(event.target.checked)} />记住密码（系统加密，重启后可用）</label>
          {!snapshot.app.secureStorage && <p className="credential-note">系统加密暂不可用，本次可正常连接</p>}
        </div>
      </div>
      <div className="modal-actions"><button className="button secondary" disabled={busy} onClick={() => void saveWelcome(true)}>稍后填写账号</button><button className="button primary" disabled={busy} onClick={() => void saveWelcome()}><Check size={15} />保存并开始</button></div>
    </Modal>}
    {accountSwitchOpen && <Modal titleId="account-switch-title" className="account-switch-modal" onClose={() => setAccountSwitchOpen(false)} busy={busy} error={toast?.error ? toast.message : undefined}>
      <h2 id="account-switch-title">登录其他账号</h2>
      <p>{profile?.name}</p>
      <AccountSwitcher snapshot={snapshot} busy={busy} onClose={() => setAccountSwitchOpen(false)}
        onConnect={(input, replace) => submitAccount({ profileId, parameters, ...input, replace })}
        onSetStartup={async username => { setToast(null); const result = await action(() => api.setStartupAccount(username)); if (result) { setSnapshot(result); setRemember(result.settings.rememberPassword); } }}
        onRetrySave={retryAccountSave} />
    </Modal>}
    {manageOpen && <Modal titleId="manage-title" className="account-manager" onClose={closeManager} small busy={busy} error={toast?.error ? toast.message : undefined}>
      <button type="button" className="modal-close icon-button" aria-label="关闭密码管理" disabled={busy} onClick={closeManager}><X size={19} /></button>
      <h2 id="manage-title">管理账号与密码</h2>
      <p>{credentialSummary}</p>
      {snapshot.settings.username && <SavedAccountCard {...accountCardProps} compact />}
      <div className="account-manager-grid">
        {manageEditingUsername ? <div><label className="field-label" htmlFor="manage-username">校园网账号</label><input id="manage-username" name="manage-username" autoComplete="username" autoFocus={Boolean(snapshot.settings.username)} value={manageUsername} onChange={event => setManageUsername(event.target.value)} placeholder="请输入学号 / 认证账号" maxLength={200} /></div> :
          <button type="button" className="text-button account-manager-edit" disabled={busy} onClick={() => setManageEditingUsername(true)}>修改账号<ChevronRight size={13} /></button>}
        <div><label className="field-label" htmlFor="manage-password">登录密码</label><div className="password-input"><input id="manage-password" name="manage-password" type={manageShowPassword ? 'text' : 'password'} autoComplete="off" value={managePassword} onChange={event => setManagePassword(event.target.value)} placeholder={snapshot.credentialStatus.storage === 'encrypted' ? '已有保存，输入新密码将覆盖' : '请输入校园网密码'} maxLength={1024} /><button type="button" aria-label={manageShowPassword ? '隐藏密码' : '显示密码'} onClick={() => setManageShowPassword(!manageShowPassword)}>{manageShowPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></div>
        <label className="checkbox-label credential-choice"><input type="checkbox" checked={manageRemember} disabled={busy || !snapshot.app.secureStorage} onChange={event => setManageRemember(event.target.checked)} />记住密码（系统加密，重启后可用）</label>
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={closeManager}>取消</button><button type="button" className="button primary" disabled={busy} onClick={() => void saveManagedCredentials()}><KeyRound size={15} />保存账号密码</button></div>
    </Modal>}
  </div>;
}
