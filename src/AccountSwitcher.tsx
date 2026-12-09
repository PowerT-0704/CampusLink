import { useState } from 'react';
import { ArrowLeft, KeyRound, Plus, ShieldCheck, Wifi } from 'lucide-react';
import { maskAccount } from './SavedAccountCard';
import type { AccountConnectInput, Snapshot } from './types';

type Draft = Omit<AccountConnectInput, 'profileId' | 'replace'>;

interface AccountSwitcherProps {
  snapshot: Snapshot;
  busy: boolean;
  onClose: () => void;
  onConnect: (draft: Draft, replace: boolean) => Promise<Snapshot | undefined>;
  onSetStartup: (username: string) => Promise<void>;
  onRetrySave: () => Promise<Snapshot | undefined>;
}

export function AccountSwitcher({ snapshot, busy, onClose, onConnect, onSetStartup, onRetrySave }: AccountSwitcherProps) {
  const [adding, setAdding] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(snapshot.app.secureStorage);
  const [confirmation, setConfirmation] = useState<Draft | null>(null);
  const [retrySave, setRetrySave] = useState(false);
  const accounts = snapshot.savedAccounts ?? [];
  const hasSession = Boolean(snapshot.connection.canDisconnect || snapshot.connection.status === 'connected');
  const visibleName = (name: string) => snapshot.settings.accountVisibility === 'full' ? name : maskAccount(name);

  async function connect(draft: Draft, replace = false) {
    if (hasSession && !replace) { setConfirmation(draft); return; }
    const result = await onConnect(draft, replace);
    setConfirmation(null);
    if (!result || result.connection.status !== 'connected' || result.sessionUsername !== draft.username) return;
    setPassword('');
    if (result.selectedAccount?.credentialStatus.needsRetry) setRetrySave(true);
    else onClose();
  }

  if (retrySave) return <div className="account-switch-content">
    <p role="status">已登录校园网。{snapshot.selectedAccount?.credentialStatus.message}</p>
    <div className="modal-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={onClose}>暂不保存</button>
      <button type="button" className="button primary" disabled={busy} onClick={async () => { if (await onRetrySave()) onClose(); }}><KeyRound size={15} />重试加密保存</button>
    </div>
  </div>;

  if (confirmation) return <div className="account-switch-content">
    <p>切换到 <strong>{visibleName(confirmation.username)}</strong> 前，需要先注销本机的校园网连接</p>
    <div className="modal-actions">
      <button type="button" autoFocus className="button secondary" disabled={busy} onClick={() => setConfirmation(null)}>返回</button>
      <button type="button" className="button primary" disabled={busy} onClick={() => void connect(confirmation, hasSession)}>注销本机并登录</button>
    </div>
  </div>;

  if (adding) return <form className="account-switch-content account-switch-form" onSubmit={event => {
    event.preventDefault();
    if (username.trim() && password) void connect({ username: username.trim(), password, rememberPassword: remember });
  }}>
    <div><label className="field-label" htmlFor="switch-username">校园网账号</label>
      <input id="switch-username" autoFocus name="username" autoComplete="username" maxLength={200} value={username} onChange={event => setUsername(event.target.value)} disabled={busy} required />
    </div>
    <div><label className="field-label" htmlFor="switch-password">登录密码</label>
      <input id="switch-password" name="password" type="password" autoComplete="current-password" maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required />
    </div>
    <label className="checkbox-label"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={busy || !snapshot.app.secureStorage} />认证成功后加密保存</label>
    <div className="modal-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => { setAdding(false); setUsername(''); setPassword(''); }}><ArrowLeft size={15} />返回账号</button>
      <button type="submit" className="button primary" disabled={busy || !username.trim() || !password}><Wifi size={16} />登录此账号</button>
    </div>
  </form>;

  return <div className="account-switch-content">
    {accounts.length > 0 ? <ul className="account-switch-list" aria-label="此方案的账号">
      {accounts.map(account => {
        const online = hasSession && snapshot.sessionUsername === account.username;
        return <li key={account.username}>
          <div className="account-switch-identity"><strong dir="auto">{visibleName(account.username)}</strong>
            <span>{account.startup ? '开机账号' : account.encrypted ? '系统加密' : '未保存密码'}</span>
          </div>
          <div className="account-switch-actions">
            {!account.startup && account.encrypted && <button type="button" className="text-button" disabled={busy} onClick={() => void onSetStartup(account.username)}><ShieldCheck size={14} />设为开机账号</button>}
            <button type="button" className="button secondary small" disabled={busy || online} onClick={() => {
              if (account.encrypted) void connect({ username: account.username });
              else { setUsername(account.username); setAdding(true); }
            }}>{online ? '当前已登录' : '使用此账号'}</button>
          </div>
        </li>;
      })}
    </ul> : <p>此方案还没有保存其他账号</p>}
    <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>关闭</button>
      <button type="button" className="button primary" disabled={busy} onClick={() => setAdding(true)}><Plus size={16} />添加账号</button>
    </div>
  </div>;
}
