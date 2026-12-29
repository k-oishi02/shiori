import { useEffect, useState } from 'react';
import { X, Shield, UserPlus, RefreshCw, Check, Mail, Trash2 } from 'lucide-react';
import type { AdminRoleRecord, AdminSession, PendingAdminInvite } from '../types/trip';
import {
  inviteAdminByEmail,
  loadAdminRoles,
  loadPendingAdminInvites,
  revokeAdminInvite,
  saveAdminRole,
} from '../lib/firestoreAdmin';

interface RolesDrawerProps {
  open: boolean;
  session: AdminSession;
  onClose: () => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function RolesDrawer({ open, session, onClose, onNotify }: RolesDrawerProps) {
  const [roles, setRoles] = useState<AdminRoleRecord[]>([]);
  const [invites, setInvites] = useState<PendingAdminInvite[]>([]);
  const [loading, setLoading] = useState(false);

  const [addMode, setAddMode] = useState<'email' | 'uid'>('email');
  const [newEmail, setNewEmail] = useState('');
  const [newUid, setNewUid] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'editor' | 'owner'>('editor');
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const isOwner = session.role === 'owner' && session.mode === 'cloud';

  const fetchRoles = async () => {
    if (session.mode !== 'cloud') return;
    setLoading(true);
    try {
      const [list, inv] = await Promise.all([loadAdminRoles(), loadPendingAdminInvites()]);
      setRoles(list);
      setInvites(inv.filter((x) => x.status === 'pending'));
    } catch (err) {
      onNotify(`管理者一覧を読み込めませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && session.mode === 'cloud') {
      void fetchRoles();
    }
  }, [open, session.mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (addMode === 'email') {
        if (!newEmail.trim()) return;
        const created = await inviteAdminByEmail({
          email: newEmail.trim(),
          name: newName.trim(),
          role: newRole,
          invitedBy: session.uid,
        });
        setNewEmail('');
        setNewName('');
        onNotify(
          `${created.email} を共同編集者として招待しました！相手がGoogleログインすると承認リンクが案内されます。`,
          'success'
        );
      } else {
        if (!newUid.trim()) return;
        await saveAdminRole({
          uid: newUid.trim(),
          name: newName.trim() || 'Admin',
          role: newRole,
          active: true,
        });
        setNewUid('');
        setNewName('');
        onNotify('管理者を登録しました。', 'success');
      }
      await fetchRoles();
    } catch (err) {
      onNotify(`登録できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeInvite = async (emailHash: string) => {
    if (busyKey) return;
    setBusyKey(`inv:${emailHash}`);
    try {
      await revokeAdminInvite(emailHash);
      onNotify('招待を取り消しました。', 'info');
      await fetchRoles();
    } catch (err) {
      onNotify(`取り消しできませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleActive = async (item: AdminRoleRecord) => {
    if (busyKey) return;
    setBusyKey(`role:${item.uid}`);
    try {
      await saveAdminRole({
        uid: item.uid,
        name: item.name,
        role: item.role,
        active: !item.active,
      });
      onNotify(item.active ? '無効化しました。' : '有効化しました。', 'success');
      await fetchRoles();
    } catch (err) {
      onNotify(`更新できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/15 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-panel-strong flex h-full w-full max-w-[420px] flex-col p-6 animate-drawer-in">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#6e7be2] text-white">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold">管理者・共同編集者</h2>
              <p className="text-xs text-slate-500">Gmail招待・権限・アカウント管理</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="thin-scroll mt-5 flex-1 space-y-5 overflow-y-auto pr-1">
          <div className="rounded-2xl bg-[#f4f2ff] p-4 text-xs ring-1 ring-[#ded8fb]">
            <div className="font-semibold text-[#584b86]">現在のセッション</div>
            <div className="mt-1 text-sm font-bold text-[#3f326b]">{session.name}</div>
            <div className="mt-0.5 text-[#665b8f]">
              {session.mode === 'local'
                ? 'オフライン・ローカル編集モード'
                : `${session.email} (${session.role})`}
            </div>
          </div>

          {session.mode === 'local' ? (
            <p className="rounded-2xl bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200/70">
              オフラインモード中はクラウドの管理者権限を変更できません。Googleアカウントでログインすると権限管理やメール招待が使えます。
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">登録済み管理者</h3>
                <button
                  type="button"
                  onClick={() => void fetchRoles()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  更新
                </button>
              </div>

              <div className="space-y-2">
                {roles.map((item) => (
                  <div
                    key={item.uid}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-slate-200/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-800">
                          {item.name || '名前未設定'}
                        </span>
                        <span className="rounded-full bg-[#f2f0fb] px-2 py-0.5 text-[10px] font-bold text-[#555078]">
                          {item.role}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">{item.uid}</div>
                    </div>
                    {isOwner && item.uid !== session.uid && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleToggleActive(item)}
                        className={`shrink-0 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                          item.active
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:ring-rose-200'
                            : 'bg-slate-100 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700'
                        }`}
                      >
                        {item.active ? '有効' : '停止中'}
                      </button>
                    )}
                    {!isOwner && item.active && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        <Check className="h-3 w-3" /> 有効
                      </span>
                    )}
                  </div>
                ))}
                {!roles.length && !loading && (
                  <p className="py-6 text-center text-xs text-slate-400">表示できる管理者レコードがありません。</p>
                )}
              </div>

              {invites.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">招待中（承認待ち）</h3>
                  {invites.map((inv) => (
                    <div
                      key={inv.emailHash}
                      className="flex items-center justify-between gap-2 rounded-2xl bg-amber-50/70 p-3 ring-1 ring-amber-200/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Mail className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span className="truncate text-xs font-bold text-amber-950">{inv.name}</span>
                          <span className="rounded-full bg-white px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                            {inv.role}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-amber-800">{inv.email}</div>
                      </div>
                      {isOwner && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleRevokeInvite(inv.emailHash)}
                          className="rounded-lg p-1.5 text-amber-700 hover:bg-rose-100 hover:text-rose-700 disabled:opacity-50"
                          title="招待を取り消し"
                          aria-label="招待を取り消し"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {isOwner && (
                <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <UserPlus className="h-3.5 w-3.5 text-[#6e7be2]" />
                      {addMode === 'email' ? 'Gmailで共同編集者を招待' : 'UIDで直接登録'}
                    </div>
                    <button
                      type="button"
                      onClick={() => setAddMode((m) => (m === 'email' ? 'uid' : 'email'))}
                      className="text-[10.5px] font-semibold text-[#6e7be2] hover:underline"
                    >
                      {addMode === 'email' ? 'UID指定に切替' : 'メール招待に切替'}
                    </button>
                  </div>

                  {addMode === 'email' ? (
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="friend@gmail.com"
                      className="w-full rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                      required
                    />
                  ) : (
                    <input
                      type="text"
                      value={newUid}
                      onChange={(e) => setNewUid(e.target.value)}
                      placeholder="Firebase Auth UID"
                      className="w-full rounded-xl bg-white px-3 py-2 font-mono text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                      required
                    />
                  )}

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="表示名"
                      className="flex-1 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                    />
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as 'editor' | 'owner')}
                      className="rounded-xl bg-white px-3 py-2 text-xs font-medium ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                    >
                      <option value="editor">editor</option>
                      <option value="owner">owner</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full rounded-xl bg-[#6e7be2] py-2 text-xs font-semibold text-white transition hover:bg-[#5c6ad8] disabled:opacity-50"
                  >
                    {saving ? '処理中…' : addMode === 'email' ? '招待を送信する' : '保存する'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
