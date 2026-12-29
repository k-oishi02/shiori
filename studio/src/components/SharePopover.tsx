import { useEffect, useMemo, useRef, useState } from 'react';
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
  Lock,
  RefreshCw,
  MessageSquare,
  Link2,
  UserPlus,
} from 'lucide-react';
import type {
  AdminSession,
  DistributionRecord,
  GoogleContact,
  KnownMember,
  MemberGroup,
  Planning,
  PublishHistoryEntry,
  Trip,
} from '../types/trip';
import {
  buildContactPasscodeMessage,
  buildGmailComposeUrl,
  buildGuestInviteMessage,
  buildLineShareUrl,
  createDistributionRoom,
  generateRandomPasscode,
  isValidEmail,
  isValidPasscode,
  loadDiscoveredGoogleContacts,
  loadGoogleContacts,
  loadMemberGroups,
  loadPublishHistory,
  mergeGoogleContacts,
  normalizeEmail,
  normalizePasscode,
  participantAppUrl,
  participantJoinUrl,
  pushDistributionToEmails,
  saveGoogleContacts,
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
  knownMembers?: KnownMember[];
  onSaveDraft: () => void;
  onPublish: () => void;
  onRestoreHistory: (entry: PublishHistoryEntry) => void;
  onExportParticipantJson: () => void;
  onExportAdminBackup: () => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type ShareTab = 'contacts' | 'guest';

const CONTACT_SOURCE_LABELS: Record<NonNullable<GoogleContact['source']>, string> = {
  saved: '連絡先帳',
  member: 'Google参加者',
  history: '過去の共有',
  group: 'グループ',
  admin: '共同編集者',
};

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
  onSaveDraft,
  onPublish,
  onRestoreHistory,
  onExportParticipantJson,
  onExportAdminBackup,
  onNotify,
}: SharePopoverProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ShareTab>('contacts');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Tab 1: Google Contacts & Member Groups
  const [contacts, setContacts] = useState<GoogleContact[]>([]);
  const [discoveredContacts, setDiscoveredContacts] = useState<GoogleContact[]>([]);
  const [selectedEmails, setSelectedEmails] = useState<Set<string>>(new Set());
  const [contactFormOpen, setContactFormOpen] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [savingContact, setSavingContact] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [groups, setGroups] = useState<MemberGroup[]>([]);
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupEmails, setNewGroupEmails] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [directoryLoaded, setDirectoryLoaded] = useState(session.mode !== 'cloud');

  // Tab 2: Guest Invite Links (passcode-protected)
  const [guestLabel, setGuestLabel] = useState('');
  const [guestPasscode, setGuestPasscode] = useState(() => generateRandomPasscode(4));
  const [guestCap, setGuestCap] = useState(15);
  const [creatingRoom, setCreatingRoom] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<PublishHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fetchSeqRef = useRef(0);
  const ensureRoomPromiseRef = useRef<Promise<DistributionRecord> | null>(null);
  const distributionsRef = useRef(distributions);
  distributionsRef.current = distributions;

  const tripDists = useMemo(
    () => distributions.filter((d) => d.tripId === trip.tripId && d.status === 'active'),
    [distributions, trip.tripId]
  );
  const primaryDist = tripDists[0] || null;
  const validationErrors = validateTripDraft(trip, planning);

  const sharedEmailsMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const dist of tripDists) {
      const entries = dist.sharedEmails || {};
      for (const [rawEmail, meta] of Object.entries(entries)) {
        const email = normalizeEmail(rawEmail);
        if (!isValidEmail(email)) continue;
        const nickname = String(meta?.nickname || email.split('@')[0]).trim() || email.split('@')[0];
        if (!map.has(email)) map.set(email, nickname);
      }
    }
    return map;
  }, [tripDists]);

  const savedEmailSet = useMemo(() => new Set(contacts.map((c) => c.email)), [contacts]);

  // Deduplicated contact book merged across all trips, groups, admins, and Google participants
  const mergedContacts = useMemo<GoogleContact[]>(() => {
    const liveHistory: GoogleContact[] = [];
    for (const dist of distributions) {
      const entries = dist.sharedEmails || {};
      for (const [rawEmail, meta] of Object.entries(entries)) {
        const email = normalizeEmail(rawEmail);
        if (!isValidEmail(email)) continue;
        liveHistory.push({
          email,
          nickname: String(meta?.nickname || email.split('@')[0]).trim() || email.split('@')[0],
          source: 'history',
        });
      }
    }
    const liveGroups: GoogleContact[] = [];
    for (const grp of groups) {
      for (const m of grp.members || []) {
        const email = normalizeEmail(m?.email || '');
        if (!isValidEmail(email)) continue;
        liveGroups.push({
          email,
          nickname: String(m?.nickname || email.split('@')[0]).trim() || email.split('@')[0],
          source: 'group',
        });
      }
    }
    return mergeGoogleContacts(
      {
        saved: contacts,
        admins: discoveredContacts.filter((c) => c.source === 'admin'),
        members: discoveredContacts.filter((c) => c.source === 'member'),
        history: [...liveHistory, ...discoveredContacts.filter((c) => c.source === 'history')],
        groups: [...liveGroups, ...discoveredContacts.filter((c) => c.source === 'group')],
      },
      session.email
    );
  }, [contacts, discoveredContacts, distributions, groups, session.email]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    const seq = ++fetchSeqRef.current;
    let cancelled = false;
    if (open) {
      document.addEventListener('mousedown', onOutside);
      document.addEventListener('keydown', onKey);
      if (session.mode === 'cloud') {
        setDirectoryLoaded(false);
        void (async () => {
          try {
            const [loadedGroups, loadedContacts] = await Promise.all([
              loadMemberGroups(),
              loadGoogleContacts(),
            ]);
            if (fetchSeqRef.current === seq) {
              setGroups(loadedGroups);
              setContacts(loadedContacts);
              setDirectoryLoaded(true);
            }
            if (cancelled) return;
            const discovered = await loadDiscoveredGoogleContacts(
              distributionsRef.current,
              loadedGroups,
              session.email
            );
            if (cancelled) return;
            setDiscoveredContacts(discovered);
          } catch (err) {
            if (!cancelled) {
              console.error(err);
              onNotify(`連絡先情報の取得に失敗しました: ${(err as Error).message}`, 'error');
            }
          }
        })();
      }
    }
    return () => {
      cancelled = true;
      fetchSeqRef.current += 1;
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, session.mode, session.email]);

  const ensureActiveRoom = async (): Promise<DistributionRecord> => {
    const existing = distributionsRef.current.find(
      (d) => d.tripId === trip.tripId && d.status === 'active'
    );
    if (existing) return existing;
    if (ensureRoomPromiseRef.current) return ensureRoomPromiseRef.current;
    const promise = createDistributionRoom({
      trip,
      label: 'メンバー共有',
      capacity: 15,
      adminUid: session.uid,
      passcode: generateRandomPasscode(4),
    }).finally(() => {
      ensureRoomPromiseRef.current = null;
    });
    ensureRoomPromiseRef.current = promise;
    return promise;
  };

  const handleLoadHistory = async () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && session.mode === 'cloud') {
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

  const handleCopy = async (key: string, text: string, label = 'クリップボードにコピーしました。') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
      onNotify(label, 'success');
    } catch {
      onNotify('コピーできませんでした。', 'error');
    }
  };

  const handleSendEmails = async (
    emails: Array<{ email: string; nickname?: string }>,
    clearSelection = true
  ) => {
    if (emailSending || session.mode !== 'cloud' || !published) return;
    if (validationErrors.length > 0) {
      onNotify('公開前の検証エラーを解消してから共有してください。', 'error');
      return;
    }
    if (!emails.length) {
      onNotify('有効なGmailアドレスを入力または選択してください。', 'info');
      return;
    }
    setEmailSending(true);
    try {
      const dist = await ensureActiveRoom();
      const count = await pushDistributionToEmails({
        distribution: dist,
        recipients: emails,
        adminUid: session.uid,
        includePasscode: false,
        tripTitle: trip.title,
      });
      setEmailInput('');
      if (clearSelection) setSelectedEmails(new Set());
      onNotify(
        dist.passcode
          ? `${count}名へ共有しました（🔒 相手の初回閲覧時にパスコード「${dist.passcode}」が必要です）。`
          : `${count}件のGoogleアカウントへ共有しました。`,
        'success'
      );
    } catch (err) {
      onNotify(`共有できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setEmailSending(false);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingContact || (session.mode === 'cloud' && !directoryLoaded)) return;
    const email = normalizeEmail(newContactEmail);
    const nickname = newContactName.trim().slice(0, 40);
    if (!isValidEmail(email)) {
      onNotify('有効なGoogleアカウント（メールアドレス）を入力してください。', 'info');
      return;
    }
    setSavingContact(true);
    try {
      const nextMap = new Map(contacts.map((c) => [normalizeEmail(c.email), c]));
      nextMap.set(email, { email, nickname: nickname || email.split('@')[0] });
      const next = Array.from(nextMap.values()).sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'));
      await saveGoogleContacts(next, session.uid);
      fetchSeqRef.current += 1;
      setContacts(next);
      setNewContactName('');
      setNewContactEmail('');
      setContactFormOpen(false);
      onNotify(`連絡先に「${nickname || email.split('@')[0]}」を登録しました。`, 'success');
    } catch (err) {
      onNotify(`連絡先を保存できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSavingContact(false);
    }
  };

  const handleDeleteContact = async (email: string) => {
    if (savingContact || (session.mode === 'cloud' && !directoryLoaded)) return;
    const clean = normalizeEmail(email);
    const next = contacts.filter((c) => normalizeEmail(c.email) !== clean);
    setSavingContact(true);
    try {
      await saveGoogleContacts(next, session.uid);
      fetchSeqRef.current += 1;
      setContacts(next);
      setSelectedEmails((prev) => {
        const copy = new Set(prev);
        copy.delete(clean);
        return copy;
      });
      onNotify('連絡先から削除しました。', 'info');
    } catch (err) {
      onNotify(`削除できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSavingContact(false);
    }
  };

  const toggleEmail = (email: string) => {
    setSelectedEmails((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGroup || (session.mode === 'cloud' && !directoryLoaded)) return;
    const emails = parseEmailList(newGroupEmails);
    if (!newGroupName.trim() || !emails.length) {
      onNotify('グループ名と有効なメールアドレスを入力してください。', 'info');
      return;
    }
    const contactNames = new Map(mergedContacts.map((c) => [c.email, c.nickname]));
    const next: MemberGroup[] = [
      ...groups,
      {
        id: `grp-${Date.now().toString(36)}`,
        name: newGroupName.trim().slice(0, 30),
        members: emails.map((email) => ({
          email,
          nickname: contactNames.get(email) || email.split('@')[0],
        })),
      },
    ];
    setSavingGroup(true);
    try {
      await saveMemberGroups(next, session.uid);
      fetchSeqRef.current += 1;
      setGroups(next);
      setNewGroupName('');
      setNewGroupEmails('');
      setGroupFormOpen(false);
      onNotify(`グループ「${newGroupName.trim()}」を保存しました。`, 'success');
    } catch (err) {
      onNotify(`保存できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = async (id: string) => {
    if (savingGroup || (session.mode === 'cloud' && !directoryLoaded)) return;
    const next = groups.filter((g) => g.id !== id);
    setSavingGroup(true);
    try {
      await saveMemberGroups(next, session.uid);
      fetchSeqRef.current += 1;
      setGroups(next);
    } catch (err) {
      onNotify(`削除できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleCreateGuestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingRoom || session.mode !== 'cloud' || !published) return;
    if (validationErrors.length > 0) {
      onNotify('公開前の検証エラーを解消してから招待リンクを作成してください。', 'error');
      return;
    }
    const cleanPin = normalizePasscode(guestPasscode);
    if (!isValidPasscode(cleanPin)) {
      onNotify('パスコードは4〜16文字（コロン・空白除く）で入力してください。', 'info');
      return;
    }
    setCreatingRoom(true);
    try {
      const dist = await createDistributionRoom({
        trip,
        label: guestLabel.trim() || 'ゲスト招待',
        capacity: guestCap,
        adminUid: session.uid,
        passcode: cleanPin,
      });
      setGuestLabel('');
      setGuestPasscode(generateRandomPasscode(4));
      onNotify(`パスコード保護の招待リンク「${dist.label}」を作成しました。`, 'success');
    } catch (err) {
      onNotify(`作成できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setCreatingRoom(false);
    }
  };

  const sharedEmailsList = Array.from(sharedEmailsMap.keys());
  const selectedTargets = mergedContacts.filter((c) => selectedEmails.has(c.email));
  const ownEmail = normalizeEmail(session.email);
  const gmailRecipients =
    selectedTargets.length > 0
      ? selectedTargets.map((c) => c.email)
      : sharedEmailsList.filter((em) => normalizeEmail(em) !== ownEmail);
  const contactGuideMessage = buildContactPasscodeMessage(
    trip.title,
    participantAppUrl(),
    primaryDist?.passcode
  );
  const gmailComposeUrl = buildGmailComposeUrl({
    to: gmailRecipients,
    subject: `【SHIORI】「${trip.title}」の旅のしおり共有`,
    body: contactGuideMessage,
  });

  return (
    <div ref={rootRef} className="fixed top-4 right-4 z-40 flex items-center gap-2">
      {/* Status + Save Pill */}
      <div className="glass-pill hidden h-11 items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-slate-600 lg:flex">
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
        <div className="glass-panel-strong fixed top-[68px] right-4 max-h-[calc(100vh-92px)] w-[calc(100vw-2rem)] max-w-[404px] overflow-y-auto thin-scroll rounded-[24px] p-5 animate-popover-in">
          <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-800">共有・公開</h2>
              <p className="text-[11px] text-slate-500">
                {session.mode === 'cloud' ? 'Google連絡先・パスコード付きゲスト招待' : 'オフライン編集モード'}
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

          {dirty && (
            <button
              type="button"
              disabled={saving}
              onClick={onSaveDraft}
              className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl bg-amber-50 text-xs font-bold text-amber-900 ring-1 ring-amber-200 transition hover:bg-amber-100 disabled:opacity-50 lg:hidden"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中…' : '下書きを保存'}
            </button>
          )}

          {session.mode === 'local' ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-2xl bg-amber-50/90 p-3.5 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200/70">
                現在はローカル／JSON編集モードです。変更はブラウザ内に自動保存されます。クラウド公開や共有を使うには Google アカウントでログインしてください。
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
            <div className="mt-4 space-y-4">
              {/* Section 1: Publish + Creator Auto-Sync */}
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

              {/* Section 2: 2-Mode Share Switcher (Google連絡先 / ゲスト招待) */}
              <div className="space-y-3 border-t border-slate-200/70 pt-3.5">
                <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100/90 p-1" role="tablist" aria-label="共有方式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'contacts'}
                    onClick={() => setActiveTab('contacts')}
                    className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                      activeTab === 'contacts'
                        ? 'bg-white text-[#4f5cc8] shadow-sm ring-1 ring-slate-200/70'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Google連絡先
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'guest'}
                    onClick={() => setActiveTab('guest')}
                    className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                      activeTab === 'guest'
                        ? 'bg-white text-[#4f5cc8] shadow-sm ring-1 ring-slate-200/70'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    ゲスト招待
                  </button>
                </div>

                {!published ? (
                  <p className="rounded-2xl bg-slate-50 px-3 py-3 text-center text-[11px] text-slate-500 ring-1 ring-slate-200/70">
                    先に「参加者へ公開」を押すと、Google連絡先への共有やゲスト招待リンクが使えるようになります。
                  </p>
                ) : activeTab === 'contacts' ? (
                  <div className="space-y-3">
                    {/* Active room passcode & Gmail/LINE guide card */}
                    <div className="space-y-2 rounded-2xl bg-[#f3f1fd] p-3 text-[11px] text-[#453d73] ring-1 ring-[#dbd4fb]">
                      {primaryDist?.passcode ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold">
                            <Lock className="h-3.5 w-3.5 shrink-0 text-[#6e7be2]" />
                            初回閲覧時にパスコード「<span className="font-mono font-bold tracking-wider">{primaryDist.passcode}</span>」が必要です
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopy('primary-pin', primaryDist.passcode || '', 'パスコードをコピーしました。')}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-bold text-[#554ba0] ring-1 ring-[#dbd4fb] hover:bg-[#faf9ff]"
                          >
                            {copiedId === 'primary-pin' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedId === 'primary-pin' ? '済' : 'コピー'}
                          </button>
                        </div>
                      ) : (
                        <p className="text-[10.5px] text-amber-800">
                          ※ パスコード未設定です（「ゲスト招待」タブでパスコード保護リンクを作成できます）。
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-1.5">
                        <a
                          href={gmailComposeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#ea4335] py-2 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#d33426]"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {gmailRecipients.length > 0 ? `Gmailで送る (${gmailRecipients.length})` : 'Gmailで案内を送る'}
                        </a>
                        <a
                          href={buildLineShareUrl(contactGuideMessage)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#06C755] py-2 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#05b34c]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          LINEで送る
                        </a>
                      </div>
                    </div>

                    {/* Contact Book (deduplicated by email) */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5 text-[#6e7be2]" />
                          登録済みのGoogle連絡先（{mergedContacts.length}名）
                        </span>
                        <button
                          type="button"
                          onClick={() => setContactFormOpen((v) => !v)}
                          className="inline-flex items-center gap-1 text-[#6e7be2] hover:underline"
                        >
                          <UserPlus className="h-3 w-3" />
                          {contactFormOpen ? '閉じる' : '連絡先を登録'}
                        </button>
                      </div>

                      {contactFormOpen && (
                        <form
                          onSubmit={handleAddContact}
                          className="space-y-1.5 rounded-2xl bg-slate-50 p-2.5 ring-1 ring-slate-200/80"
                        >
                          <input
                            type="text"
                            value={newContactName}
                            onChange={(e) => setNewContactName(e.target.value)}
                            placeholder="表示名（例: きむら）"
                            maxLength={40}
                            className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                          />
                          <input
                            type="email"
                            value={newContactEmail}
                            onChange={(e) => setNewContactEmail(e.target.value)}
                            placeholder="example@gmail.com"
                            className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={savingContact || (session.mode === 'cloud' && !directoryLoaded) || !newContactEmail.trim()}
                            className="w-full rounded-lg bg-[#6e7be2] py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                          >
                            {savingContact ? '保存中…' : !directoryLoaded && session.mode === 'cloud' ? '読込中…' : '連絡先に追加'}
                          </button>
                        </form>
                      )}

                      {mergedContacts.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {mergedContacts.map((c) => {
                            const selected = selectedEmails.has(c.email);
                            const isSaved = savedEmailSet.has(c.email);
                            return (
                              <div
                                key={c.email}
                                className={`inline-flex items-center gap-0.5 rounded-full py-1 pl-2.5 text-[11px] font-semibold transition ${
                                  isSaved ? 'pr-1' : 'pr-2.5'
                                } ${
                                  selected
                                    ? 'bg-[#6e7be2] text-white shadow-sm'
                                    : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-[#f2f0fb]'
                                }`}
                                title={c.source ? `${c.email}（${CONTACT_SOURCE_LABELS[c.source]}）` : c.email}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleEmail(c.email)}
                                  className="inline-flex items-center gap-1"
                                >
                                  {selected && <Check className="h-3 w-3" />}
                                  <span>{c.nickname}</span>
                                </button>
                                {isSaved && (
                                  <button
                                    type="button"
                                    disabled={savingContact || (session.mode === 'cloud' && !directoryLoaded)}
                                    onClick={() => void handleDeleteContact(c.email)}
                                    className={`ml-0.5 rounded-full p-0.5 transition disabled:opacity-40 ${
                                      selected
                                        ? 'text-white/80 hover:bg-white/20 hover:text-white'
                                        : 'text-slate-400 hover:bg-rose-100 hover:text-rose-600'
                                    }`}
                                    aria-label={`${c.nickname}を連絡先から削除`}
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400">
                          よく旅行する相手を「＋ 連絡先を登録」しておくと、次回から選ぶだけで共有できます。
                        </p>
                      )}

                      {selectedTargets.length > 0 && (
                        <button
                          type="button"
                          disabled={emailSending || validationErrors.length > 0}
                          onClick={() => void handleSendEmails(selectedTargets)}
                          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#6e7be2] text-xs font-bold text-white transition hover:bg-[#5c6ad8] disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          選択した {selectedTargets.length}名へ共有
                        </button>
                      )}
                    </div>

                    {/* Direct Gmail input */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const emails = parseEmailList(emailInput).map((email) => ({ email }));
                        void handleSendEmails(emails, false);
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="Gmailを直接入力（カンマ区切り可）"
                        className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={emailSending || !emailInput.trim() || validationErrors.length > 0}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        共有
                      </button>
                    </form>

                    {sharedEmailsList.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold text-slate-400">共有済み（{sharedEmailsList.length}件）</div>
                        <div className="flex flex-wrap gap-1">
                          {sharedEmailsList.map((em) => (
                            <span
                              key={em}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80"
                            >
                              <Check className="h-2.5 w-2.5" />
                              {sharedEmailsMap.get(em) || em}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Member Groups */}
                    <div className="space-y-1.5 border-t border-slate-100 pt-2">
                      <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          メンバーグループ（1クリック共有）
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
                              className="inline-flex items-center gap-1 rounded-full bg-[#f4f2ff] py-1 pr-1 pl-2.5 text-[11px] font-semibold text-[#473c76] ring-1 ring-[#ded8fb]"
                            >
                              <button
                                type="button"
                                disabled={emailSending || validationErrors.length > 0}
                                onClick={() => void handleSendEmails(grp.members)}
                                className="hover:underline"
                                title={grp.members.map((m) => m.email).join(', ')}
                              >
                                {grp.name} ({grp.members.length})
                              </button>
                              <button
                                type="button"
                                disabled={savingGroup || (session.mode === 'cloud' && !directoryLoaded)}
                                onClick={() => void handleDeleteGroup(grp.id)}
                                className="rounded-full p-0.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600 disabled:opacity-40"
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
                            disabled={savingGroup || (session.mode === 'cloud' && !directoryLoaded)}
                            className="w-full rounded-lg bg-[#6e7be2] py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                          >
                            {savingGroup ? '保存中…' : !directoryLoaded && session.mode === 'cloud' ? '読込中…' : 'グループを保存'}
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Active Guest Invite Cards */}
                    <div className="space-y-2">
                      {tripDists.length === 0 ? (
                        <p className="rounded-2xl bg-slate-50 p-3 text-center text-[11px] text-slate-400 ring-1 ring-slate-200/70">
                          まだ招待リンクがありません。下のフォームから作成してください。
                        </p>
                      ) : (
                        tripDists.map((dist) => {
                          const hasPin = Boolean(dist.passcode);
                          const joinUrl = participantJoinUrl(dist.accessId, hasPin);
                          const inviteText = buildGuestInviteMessage(trip.title, joinUrl, dist.passcode);
                          return (
                            <div
                              key={dist.id}
                              className="space-y-2.5 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200/80"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-bold text-slate-800">{dist.label}</span>
                                <div className="flex shrink-0 items-center gap-1">
                                  {hasPin && (
                                    <span className="inline-flex items-center gap-0.5 rounded-full bg-[#efecfc] px-2 py-0.5 text-[10px] font-bold text-[#554ba0]">
                                      <Lock className="h-2.5 w-2.5" />
                                      パスコード保護
                                    </span>
                                  )}
                                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">
                                    上限 {dist.capacity}台
                                  </span>
                                </div>
                              </div>

                              {hasPin && (
                                <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 ring-1 ring-slate-200/90">
                                  <span className="text-[11px] text-slate-500">
                                    パスコード：<strong className="font-mono text-xs tracking-wider text-slate-800">{dist.passcode}</strong>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(`pin-${dist.id}`, dist.passcode || '', 'パスコードをコピーしました。')}
                                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-200"
                                  >
                                    {copiedId === `pin-${dist.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                    {copiedId === `pin-${dist.id}` ? '済' : 'コピー'}
                                  </button>
                                </div>
                              )}

                              <a
                                href={buildLineShareUrl(inviteText)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#06C755] py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#05b34c]"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                LINEで共有
                              </a>

                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(`url-${dist.id}`, joinUrl, '招待URLをコピーしました（URLにパスコードは含まれません）。')}
                                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-white py-2 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                                >
                                  {copiedId === `url-${dist.id}` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5 text-[#6e7be2]" />}
                                  {copiedId === `url-${dist.id}` ? 'コピー済' : '招待URLをコピー'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(`msg-${dist.id}`, inviteText, 'LINE/Slack用の案内文をコピーしました。')}
                                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#6e7be2] py-2 text-[11px] font-bold text-white hover:bg-[#5c6ad8]"
                                >
                                  {copiedId === `msg-${dist.id}` ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                  {copiedId === `msg-${dist.id}` ? 'コピー済' : '案内文をコピー'}
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* New Passcode-Protected Guest Invite Form */}
                    <form
                      onSubmit={handleCreateGuestLink}
                      className="space-y-2 rounded-2xl border border-dashed border-[#c7c0f3] bg-[#f8f7fe] p-3"
                    >
                      <div className="text-[11px] font-bold text-[#4a4280]">
                        新規ゲスト招待リンクを作成
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={guestLabel}
                          onChange={(e) => setGuestLabel(e.target.value)}
                          placeholder="ラベル（例: 友人ゲスト用）"
                          maxLength={40}
                          className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                        />
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={guestCap}
                          onChange={(e) => setGuestCap(Number(e.target.value))}
                          className="w-14 rounded-xl bg-white px-2 py-1.5 text-center text-xs ring-1 ring-slate-200 focus:outline-none"
                          title="最大参加台数"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="relative min-w-0 flex-1">
                          <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={guestPasscode}
                            onChange={(e) => setGuestPasscode(e.target.value)}
                            placeholder="パスコード（4〜16文字）"
                            maxLength={16}
                            className="w-full rounded-xl bg-white py-1.5 pr-2.5 pl-8 font-mono text-xs tracking-wider ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setGuestPasscode(generateRandomPasscode(4))}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                          title="パスコードを再生成"
                          aria-label="パスコードを再生成"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={creatingRoom || validationErrors.length > 0}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#6e7be2] text-xs font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {creatingRoom ? '作成中…' : 'パスコード付きリンクを作成'}
                      </button>
                      {validationErrors.length > 0 && (
                        <p className="text-[10px] font-semibold text-rose-600">
                          ※ 公開前の検証エラーがあるためリンクを作成できません。
                        </p>
                      )}
                      <p className="text-[10px] leading-relaxed text-slate-500">
                        URLにパスコードは含まれません。リンクとは別にパスコードを相手へ伝えてください。
                      </p>
                    </form>
                  </div>
                )}
              </div>

              {/* Section 3: Publish History */}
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

              {/* Section 4: Export JSON */}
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
