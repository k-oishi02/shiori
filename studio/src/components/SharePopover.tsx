import { useEffect, useRef, useState } from 'react';
import {
  Share2,
  Rocket,
  Copy,
  Check,
  ExternalLink,
  History,
  Send,
  Plus,
  Download,
  Cloud,
  Save,
  RotateCcw,
  Users,
  Mail,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdminSession,
  DistributionRecord,
  KnownMember,
  MemberGroup,
  Planning,
  PublishHistoryEntry,
  Trip,
} from '../types/trip';
import {
  createDistributionRoom,
  formatAccessId,
  isValidEmail,
  loadMemberGroups,
  loadPublishHistory,
  normalizeEmail,
  participantAppUrl,
  participantJoinUrl,
  pushDistributionToEmails,
  pushDistributionToMembers,
  saveMemberGroups,
} from '../lib/firestoreAdmin';
import { validateTripDraft } from '../lib/tripSchema';

interface SharePopoverProps {
  session: AdminSession;
  trip: Trip;
  planning: Planning;
  published: boolean;
  dirty: boolean;
  saving: boolean;
  distributions: DistributionRecord[];
  knownMembers: KnownMember[];
  onSaveDraft: () => void;
  onPublish: () => void;
  onRestoreHistory: (entry: PublishHistoryEntry) => void;
  onExportParticipantJson: () => void;
  onExportAdminBackup: () => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

function parseEmailList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;、]+/)
        .map((s) => normalizeEmail(s))
        .filter((s) => isValidEmail(s))
    )
  );
}

export function SharePopover({
  session,
  trip,
  planning,
  published,
  dirty,
  saving,
  distributions,
  knownMembers,
  onSaveDraft,
  onPublish,
  onRestoreHistory,
  onExportParticipantJson,
  onExportAdminBackup,
  onNotify,
}: SharePopoverProps) {
  const [open, setOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [roomLabel, setRoomLabel] = useState('');
  const [roomCap, setRoomCap] = useState(10);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [pushing, setPushing] = useState(false);

  // Option 2: Gmail direct sharing & reusable groups
  const [emailInput, setEmailInput] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [groups, setGroups] = useState<MemberGroup[]>([]);
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupEmails, setNewGroupEmails] = useState('');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<PublishHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const tripDists = distributions.filter((d) => d.tripId === trip.tripId && d.status === 'active');
  const validationErrors = validateTripDraft(trip, planning);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    if (open) {
      document.addEventListener('mousedown', onOutside);
      document.addEventListener('keydown', onKey);
      if (session.mode === 'cloud') {
        void loadMemberGroups().then(setGroups);
      }
    }
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, session.mode]);

  const ensureActiveRoom = async (): Promise<DistributionRecord> => {
    if (tripDists.length > 0) return tripDists[0];
    return createDistributionRoom({
      trip,
      label: 'メンバー共有',
      capacity: 15,
      adminUid: session.uid,
    });
  };

  const handleLoadHistory = async () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && session.mode === 'cloud' && !history.length) {
      setLoadingHistory(true);
      try {
        setHistory(await loadPublishHistory(trip.tripId));
      } catch (err) {
        onNotify(`履歴を取得できませんでした: ${(err as Error).message}`, 'error');
      } finally {
        setLoadingHistory(false);
      }
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
      onNotify('クリップボードにコピーしました。', 'success');
    } catch {
      onNotify('コピーできませんでした。', 'error');
    }
  };

  const handleSendEmails = async (emails: Array<{ email: string; nickname?: string }>) => {
    if (!emails.length) {
      onNotify('有効なGmailアドレスを入力してください。', 'info');
      return;
    }
    setEmailSending(true);
    try {
      const dist = await ensureActiveRoom();
      const count = await pushDistributionToEmails({
        distribution: dist,
        recipients: emails,
        adminUid: session.uid,
      });
      setEmailInput('');
      onNotify(
        `${count}件のGoogleアカウントへ直接共有しました！相手がGoogleログインするとしおり棚へ自動で並びます。`,
        'success'
      );
    } catch (err) {
      onNotify(`メール配信できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setEmailSending(false);
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = parseEmailList(newGroupEmails);
    if (!newGroupName.trim() || !emails.length) {
      onNotify('グループ名と有効なメールアドレスを入力してください。', 'info');
      return;
    }
    const next: MemberGroup[] = [
      ...groups,
      {
        id: `grp-${Date.now().toString(36)}`,
        name: newGroupName.trim().slice(0, 30),
        members: emails.map((email) => ({ email, nickname: email.split('@')[0] })),
      },
    ];
    try {
      await saveMemberGroups(next, session.uid);
      setGroups(next);
      setNewGroupName('');
      setNewGroupEmails('');
      setGroupFormOpen(false);
      onNotify(`グループ「${newGroupName.trim()}」を保存しました。`, 'success');
    } catch (err) {
      onNotify(`保存できませんでした: ${(err as Error).message}`, 'error');
    }
  };

  const handleDeleteGroup = async (id: string) => {
    const next = groups.filter((g) => g.id !== id);
    try {
      await saveMemberGroups(next, session.uid);
      setGroups(next);
    } catch (err) {
      onNotify(`削除できませんでした: ${(err as Error).message}`, 'error');
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (session.mode !== 'cloud' || !published) return;
    setCreatingRoom(true);
    try {
      const targets = knownMembers.filter((m) => selectedUids.has(m.uid));
      const dist = await createDistributionRoom({
        trip,
        label: roomLabel.trim() || 'メンバー共有',
        capacity: roomCap,
        adminUid: session.uid,
        selectedMembers: targets,
      });
      setRoomLabel('');
      setSelectedUids(new Set());
      onNotify(
        `共有ルーム「${dist.label}」を作成しました${targets.length ? `（${targets.length}名へ配信済）` : ''}。`,
        'success'
      );
    } catch (err) {
      onNotify(`作成できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setCreatingRoom(false);
    }
  };

  const handlePushToRoom = async (dist: DistributionRecord) => {
    const targets = knownMembers.filter((m) => selectedUids.has(m.uid));
    if (!targets.length) {
      onNotify('配信するメンバーをチェックしてください。', 'info');
      return;
    }
    setPushing(true);
    try {
      const count = await pushDistributionToMembers({
        distribution: dist,
        members: targets,
        adminUid: session.uid,
      });
      setSelectedUids(new Set());
      onNotify(`${count}名のしおり棚へ直接配信しました！`, 'success');
    } catch (err) {
      onNotify(`直接配信できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setPushing(false);
    }
  };

  const toggleUid = (uid: string) => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const sharedEmailsList = Array.from(
    new Set(tripDists.flatMap((d) => Object.keys(d.sharedEmails || {})))
  );

  return (
    <div ref={rootRef} className="fixed top-4 right-4 z-40 flex items-center gap-2">
      {/* Status + Save Pill */}
      <div className="glass-pill hidden h-11 items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-slate-600 sm:flex">
        <span
          className={`h-2 w-2 rounded-full ${
            saving
              ? 'animate-pulse bg-sky-500'
              : dirty
                ? 'bg-amber-500'
                : session.mode === 'cloud'
                  ? 'bg-emerald-500'
                  : 'bg-slate-400'
          }`}
        />
        <span>
          {saving
            ? '保存中…'
            : dirty
              ? '未保存の変更'
              : session.mode === 'cloud'
                ? '保存済み'
                : 'ローカル保存'}
        </span>
        {dirty && !saving && (
          <button
            type="button"
            onClick={onSaveDraft}
            className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#6e7be2] px-2.5 py-1 text-[10px] font-bold text-white transition hover:bg-[#5c6ad8]"
          >
            <Save className="h-3 w-3" />
            保存
          </button>
        )}
      </div>

      {/* Primary Share/Publish Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 items-center gap-2 rounded-full bg-[#6e7be2] px-5 text-sm font-semibold text-white shadow-[0_10px_26px_rgba(110,123,226,0.32)] transition hover:bg-[#5c6ad8]"
      >
        <Share2 className="h-4 w-4" />
        <span>共有・公開</span>
      </button>

      {/* Popover Panel */}
      {open && (
        <div className="glass-panel-strong fixed top-[68px] right-4 max-h-[calc(100vh-92px)] w-[calc(100vw-2rem)] max-w-[396px] overflow-y-auto thin-scroll rounded-[24px] p-5 animate-popover-in">
          <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-800">共有・公開</h2>
              <p className="text-[11px] text-slate-500">
                {session.mode === 'cloud' ? '参加者PWAへの自動反映・Gmail直接共有' : 'オフライン編集モード'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="閉じる"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {validationErrors.length > 0 && (
            <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-800">
              <div className="font-bold">公開前に修正が必要な項目があります</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                {validationErrors.slice(0, 4).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {session.mode === 'local' ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-2xl bg-amber-50/90 p-3.5 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200/70">
                現在はローカル／JSON編集モードです。変更はブラウザ内に自動保存されます。クラウド公開やGmail共有を使うには Google アカウントでログインしてください。
              </div>
              <button
                type="button"
                onClick={onExportParticipantJson}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#6e7be2] text-xs font-bold text-white hover:bg-[#5c6ad8]"
              >
                <Download className="h-4 w-4" />
                参加者用 JSON をダウンロード
              </button>
              <button
                type="button"
                onClick={onExportAdminBackup}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-white text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" />
                管理者バックアップ JSON（候補込）
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {/* Section 1: Publish + Option 1 Creator Auto-Sync */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                    <Cloud className="h-4 w-4 text-emerald-600" />
                    公開ステータス
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      published
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                        : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                    }`}
                  >
                    {published ? '公開中' : '未公開（下書きのみ）'}
                  </span>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving || validationErrors.length > 0}
                    onClick={onPublish}
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#6e7be2] text-xs font-bold text-white transition hover:bg-[#5c6ad8] disabled:opacity-50"
                  >
                    <Rocket className="h-4 w-4" />
                    {saving ? '反映中…' : published ? '最新内容を再公開' : '参加者へ公開'}
                  </button>
                  <a
                    href={participantAppUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-10 items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                    title="参加者画面を開く"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
                <p className="text-[10.5px] leading-relaxed text-slate-400">
                  公開すると、ご自身のスマホ（{session.email}）のしおり棚にも自動同期されます。
                </p>
              </div>

              {/* Section 2: Option 2 Gmail Direct Share + Reusable Member Groups */}
              <div className="space-y-2.5 border-t border-slate-200/70 pt-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <Mail className="h-3.5 w-3.5 text-[#6e7be2]" />
                    Gmailアドレスで直接共有
                  </span>
                  <span className="rounded-full bg-[#f2f0fb] px-2 py-0.5 text-[9.5px] font-bold text-[#555078]">
                    コード不要
                  </span>
                </div>

                {published ? (
                  <>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const emails = parseEmailList(emailInput).map((email) => ({ email }));
                        void handleSendEmails(emails);
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="example@gmail.com（カンマ区切り可）"
                        className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={emailSending || !emailInput.trim()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#6e7be2] px-3 py-2 text-xs font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        配信
                      </button>
                    </form>

                    {sharedEmailsList.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {sharedEmailsList.map((em) => (
                          <span
                            key={em}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80"
                          >
                            <Check className="h-2.5 w-2.5" />
                            {em}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Member Groups */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          メンバーグループ（1クリック配信）
                        </span>
                        <button
                          type="button"
                          onClick={() => setGroupFormOpen((v) => !v)}
                          className="text-[#6e7be2] hover:underline"
                        >
                          {groupFormOpen ? '閉じる' : '＋ グループ作成'}
                        </button>
                      </div>

                      {groups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {groups.map((grp) => (
                            <div
                              key={grp.id}
                              className="inline-flex items-center gap-1 rounded-full bg-[#f4f2ff] pl-2.5 pr-1 py-1 text-[11px] font-semibold text-[#473c76] ring-1 ring-[#ded8fb]"
                            >
                              <button
                                type="button"
                                disabled={emailSending}
                                onClick={() => void handleSendEmails(grp.members)}
                                className="hover:underline"
                                title={grp.members.map((m) => m.email).join(', ')}
                              >
                                {grp.name} ({grp.members.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteGroup(grp.id)}
                                className="rounded-full p-0.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                                aria-label="グループ削除"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {groupFormOpen && (
                        <form
                          onSubmit={handleSaveGroup}
                          className="space-y-1.5 rounded-2xl bg-slate-50 p-2.5 ring-1 ring-slate-200/80"
                        >
                          <input
                            type="text"
                            value={newGroupName}
                            onChange={(e) => setNewGroupName(e.target.value)}
                            placeholder="グループ名（例: 家族・大学サークル）"
                            className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
                          />
                          <input
                            type="text"
                            value={newGroupEmails}
                            onChange={(e) => setNewGroupEmails(e.target.value)}
                            placeholder="a@gmail.com, b@gmail.com"
                            className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="w-full rounded-lg bg-[#6e7be2] py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8]"
                          >
                            グループを保存
                          </button>
                        </form>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    先に「参加者へ公開」を押すとGmail直接共有が使えます。
                  </p>
                )}
              </div>

              {/* Section 3: Distributions & Invite URL */}
              <div className="space-y-2.5 border-t border-slate-200/70 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">共有ルーム & 招待リンク</span>
                  <span className="text-[10px] text-slate-400">{tripDists.length}件</span>
                </div>

                {tripDists.map((dist) => {
                  const joinUrl = participantJoinUrl(dist.accessId);
                  return (
                    <div
                      key={dist.id}
                      className="space-y-2 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200/80"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-slate-800">{dist.label}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">
                          上限 {dist.capacity}台
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <code className="flex-1 rounded-lg bg-white px-2.5 py-1.5 font-mono text-[11px] font-bold text-slate-800 ring-1 ring-slate-200">
                          {formatAccessId(dist.accessId)}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy(dist.id, joinUrl)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#6e7be2] px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-[#5c6ad8]"
                        >
                          {copiedId === dist.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          {copiedId === dist.id ? '済' : '招待URL'}
                        </button>
                      </div>
                      {knownMembers.length > 0 && selectedUids.size > 0 && (
                        <button
                          type="button"
                          disabled={pushing}
                          onClick={() => void handlePushToRoom(dist)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 py-1.5 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-50"
                        >
                          <Send className="h-3 w-3" />
                          選択中の {selectedUids.size} 名へ直接配信
                        </button>
                      )}
                    </div>
                  );
                })}

                {knownMembers.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center gap-1 text-[10px] font-bold text-slate-500">
                      <Users className="h-3 w-3" />
                      過去の同行メンバー（端末UIDで配信）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {knownMembers.slice(0, 12).map((m) => {
                        const checked = selectedUids.has(m.uid);
                        return (
                          <button
                            key={m.uid}
                            type="button"
                            onClick={() => toggleUid(m.uid)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              checked
                                ? 'bg-[#6e7be2] text-white'
                                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-[#f2f0fb]'
                            }`}
                          >
                            {m.nickname}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {published && (
                  <form onSubmit={handleCreateRoom} className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={roomLabel}
                      onChange={(e) => setRoomLabel(e.target.value)}
                      placeholder="新しいルーム名…"
                      maxLength={40}
                      className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
                    />
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={roomCap}
                      onChange={(e) => setRoomCap(Number(e.target.value))}
                      className="w-12 rounded-xl bg-white px-1.5 py-1.5 text-center text-xs ring-1 ring-slate-200 focus:outline-none"
                      title="端末上限"
                    />
                    <button
                      type="submit"
                      disabled={creatingRoom}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#6e7be2] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      作成
                    </button>
                  </form>
                )}
              </div>

              {/* Section 4: Publish History */}
              <div className="border-t border-slate-200/70 pt-3">
                <button
                  type="button"
                  onClick={() => void handleLoadHistory()}
                  className="flex w-full items-center justify-between text-xs font-bold text-slate-600 hover:text-slate-900"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    公開履歴から復元
                  </span>
                  <span className="text-[10px] text-slate-400">{historyOpen ? '閉じる' : '表示'}</span>
                </button>
                {historyOpen && (
                  <div className="mt-2.5 space-y-1.5">
                    {loadingHistory && <p className="text-[11px] text-slate-400">読み込み中…</p>}
                    {!loadingHistory && !history.length && (
                      <p className="text-[11px] text-slate-400">まだ公開履歴がありません。</p>
                    )}
                    {history.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-800">{entry.title}</div>
                          <div className="tabular-time text-[10px] text-slate-400">
                            {entry.publishedAt ? entry.publishedAt.toLocaleString('ja-JP') : '日時不明'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRestoreHistory(entry)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                        >
                          <RotateCcw className="h-3 w-3" />
                          復元
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section 5: Export JSON */}
              <div className="flex gap-2 border-t border-slate-200/70 pt-3">
                <button
                  type="button"
                  onClick={onExportParticipantJson}
                  className="flex-1 rounded-xl bg-slate-100 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                >
                  参加者JSON出力
                </button>
                <button
                  type="button"
                  onClick={onExportAdminBackup}
                  className="flex-1 rounded-xl bg-slate-100 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                >
                  バックアップ出力
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
