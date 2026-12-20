import { useEffect, useState } from 'react';
import { X, Shield, UserPlus, RefreshCw, Check } from 'lucide-react';
import type { AdminRoleRecord, AdminSession } from '../types/trip';
import { loadAdminRoles, saveAdminRole } from '../lib/firestoreAdmin';

interface RolesDrawerProps {
  open: boolean;
  session: AdminSession;
  onClose: () => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function RolesDrawer({ open, session, onClose, onNotify }: RolesDrawerProps) {
  const [roles, setRoles] = useState<AdminRoleRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [newUid, setNewUid] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'editor' | 'owner'>('editor');
  const [saving, setSaving] = useState(false);

  const isOwner = session.role === 'owner' && session.mode === 'cloud';

  const fetchRoles = async () => {
    if (session.mode !== 'cloud') return;
    setLoading(true);
    try {
      const list = await loadAdminRoles();
      setRoles(list);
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

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUid.trim()) return;
    setSaving(true);
    try {
      await saveAdminRole({
        uid: newUid.trim(),
        name: newName.trim() || 'Admin',
        role: newRole,
        active: true,
      });
      setNewUid('');
      setNewName('');
      onNotify('管理者を登録しました。', 'success');
      await fetchRoles();
    } catch (err) {
      onNotify(`登録できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: AdminRoleRecord) => {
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
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/15 backdrop-blur-[2px]">
      <div className="glass-panel-strong flex h-full w-full max-w-[420px] flex-col p-6 animate-drawer-in">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#6e7be2] text-white">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold">管理者設定</h2>
              <p className="text-xs text-slate-500">admins コレクションの権限管理</p>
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
          <div className="rounded-2xl bg-slate-50 p-4 text-xs ring-1 ring-slate-200/70">
            <div className="font-semibold text-slate-700">現在のセッション</div>
            <div className="mt-1 text-sm font-bold text-slate-900">{session.name}</div>
            <div className="mt-0.5 text-slate-500">
              {session.mode === 'local' ? 'オフライン・ローカル編集モード' : `${session.email} (${session.role})`}
            </div>
          </div>

          {session.mode === 'local' ? (
            <p className="rounded-2xl bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200/70">
              オフラインモード中はクラウドの管理者権限を変更できません。Googleアカウントでログインすると権限管理が使えます。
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
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {item.name || '名前未設定'}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {item.role}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">{item.uid}</div>
                    </div>
                    {isOwner && item.uid !== session.uid && (
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(item)}
                        className={`shrink-0 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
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

              {isOwner && (
                <form onSubmit={handleAdd} className="space-y-3 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <UserPlus className="h-3.5 w-3.5" />
                    管理者を追加・更新
                  </div>
                  <input
                    type="text"
                    value={newUid}
                    onChange={(e) => setNewUid(e.target.value)}
                    placeholder="Firebase Auth UID"
                    className="w-full rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
                    required
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="表示名"
                      className="flex-1 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
                    />
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as 'editor' | 'owner')}
                      className="rounded-xl bg-white px-3 py-2 text-xs font-medium ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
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
                    {saving ? '保存中…' : '保存する'}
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
