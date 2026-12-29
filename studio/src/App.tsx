import { useCallback, useEffect, useRef, useState } from 'react';
import { UserCheck, X } from 'lucide-react';
import type {
  AdminSession,
  AdminStudioPrefs,
  DistributionRecord,
  KnownMember,
  Trip,
  TripRecord,
} from './types/trip';
import {
  checkAdminAccess,
  signInWithGoogle,
  signOutAdmin,
  subscribeAuthState,
  type PendingInviteHint,
} from './lib/firebase';
import {
  loadBundledSampleTrips,
  loadKnownMembers,
  markAdminInviteAccepted,
  saveAdminRole,
  saveLocalTripsMap,
  saveOrPublishTrip,
  subscribeAdminTrips,
  subscribeDistributions,
  subscribePublishedTrips,
} from './lib/firestoreAdmin';
import { saveGoogleMapsApiKey } from './lib/googleMaps';
import { parseTripImport } from './lib/tripSchema';
import { AuthScreen } from './components/AuthScreen';
import { MagazineHome } from './components/MagazineHome';
import { StudioWorkspace } from './components/StudioWorkspace';
import { RolesDrawer } from './components/RolesDrawer';
import { ToastStack, type ToastItem } from './components/ToastStack';

interface ApprovalRequest {
  uid: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
}

function readApprovalRequestFromUrl(): ApprovalRequest | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const uid = params.get('approveUid')?.trim() || '';
    const email = params.get('approveEmail')?.trim() || '';
    const name = params.get('approveName')?.trim() || email.split('@')[0] || '共同編集者';
    const role: 'owner' | 'editor' = params.get('approveRole') === 'owner' ? 'owner' : 'editor';
    if (!uid || !email) return null;
    return { uid, email, name, role };
  } catch {
    return null;
  }
}

export function App() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState('管理者アカウントを確認しています…');
  const [authError, setAuthError] = useState<string | null>(null);
  const [unauthorizedUid, setUnauthorizedUid] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<PendingInviteHint | null>(null);
  const [approvalRequest, setApprovalRequest] = useState<ApprovalRequest | null>(() =>
    readApprovalRequestFromUrl()
  );

  const [records, setRecords] = useState<Map<string, TripRecord>>(new Map());
  const [publishedIds, setPublishedIds] = useState<Set<string>>(new Set());
  const [distributions, setDistributions] = useState<DistributionRecord[]>([]);
  const [knownMembers, setKnownMembers] = useState<KnownMember[]>([]);

  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const activeTripIdRef = useRef<string | null>(null);
  activeTripIdRef.current = activeTripId;
  const sessionRef = useRef<AdminSession | null>(null);
  sessionRef.current = session;
  const authSeqRef = useRef(0);
  const membersSeqRef = useRef(0);
  const archivingIdsRef = useRef<Set<string>>(new Set());
  const [approving, setApproving] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const verifyAdminUser = useCallback(
    async (user: Parameters<typeof checkAdminAccess>[0] | null, fromSignIn = false) => {
      const seq = ++authSeqRef.current;
      if (!fromSignIn && sessionRef.current?.mode === 'local') {
        setAuthLoading(false);
        return;
      }
      if (!user) {
        if (sessionRef.current?.mode === 'cloud') {
          membersSeqRef.current += 1;
          setActiveTripId(null);
          setRecords(new Map());
          setPublishedIds(new Set());
          setDistributions([]);
          setKnownMembers([]);
          setRolesOpen(false);
        }
        setSession((prev) => (prev?.mode === 'local' ? prev : null));
        setAuthStatus('Googleアカウントでログインしてください。');
        setUnauthorizedUid(null);
        setPendingInvite(null);
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      setAuthStatus('管理者権限を確認中…');
      setAuthError(null);
      try {
        const access = await checkAdminAccess(user);
        if (authSeqRef.current !== seq) return;
        if (!fromSignIn && sessionRef.current?.mode === 'local') return;
        if (!access.authorized) {
          membersSeqRef.current += 1;
          setSession(null);
          setActiveTripId(null);
          setRecords(new Map());
          setPublishedIds(new Set());
          setDistributions([]);
          setKnownMembers([]);
          setRolesOpen(false);
          setUnauthorizedUid(access.uid);
          setPendingInvite(access.pendingInvite || null);
          setAuthStatus(
            access.pendingInvite
              ? '招待が見つかりました。オーナー承認待ちです。'
              : '管理者登録が確認できませんでした。'
          );
        } else {
          setUnauthorizedUid(null);
          setPendingInvite(null);
          // Option 3: Hydrate Google Maps API key from cloud account prefs automatically
          if (access.studioPrefs?.googleMapsApiKey) {
            saveGoogleMapsApiKey(access.studioPrefs.googleMapsApiKey);
          }
          setSession({
            mode: 'cloud',
            uid: access.uid,
            email: access.email,
            name: access.name,
            role: access.role,
            studioPrefs: access.studioPrefs || null,
          });
        }
      } catch (err) {
        if (authSeqRef.current !== seq) return;
        setAuthError((err as Error).message);
        setAuthStatus('認証チェックに失敗しました。');
      } finally {
        if (authSeqRef.current === seq) {
          setAuthLoading(false);
        }
      }
    },
    []
  );

  // Auth listener
  useEffect(() => {
    const unsub = subscribeAuthState((user) => {
      void verifyAdminUser(user);
    });
    return unsub;
  }, [verifyAdminUser]);

  // Cloud Firestore subscriptions
  useEffect(() => {
    if (!session || session.mode !== 'cloud') return;
    const unsubTrips = subscribeAdminTrips(
      (next) =>
        setRecords((prev) => {
          const openId = activeTripIdRef.current;
          if (openId && !next.has(openId) && prev.has(openId)) {
            const merged = new Map(next);
            merged.set(openId, prev.get(openId)!);
            return merged;
          }
          return next;
        }),
      (err) => notify(`しおり一覧を取得できませんでした: ${err.message}`, 'error')
    );
    const unsubPub = subscribePublishedTrips(
      (ids) => setPublishedIds(ids),
      (err) => notify(`公開状況を取得できませんでした: ${err.message}`, 'error')
    );
    const unsubDist = subscribeDistributions(
      (items) => {
        setDistributions(items);
        const mSeq = ++membersSeqRef.current;
        void loadKnownMembers(items).then((members) => {
          if (membersSeqRef.current === mSeq) setKnownMembers(members);
        });
      },
      (err) => notify(`共有ルーム情報を取得できませんでした: ${err.message}`, 'error')
    );
    return () => {
      membersSeqRef.current += 1;
      unsubTrips();
      unsubPub();
      unsubDist();
    };
  }, [session, notify]);

  const clearApprovalQuery = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('approveUid');
    url.searchParams.delete('approveEmail');
    url.searchParams.delete('approveName');
    url.searchParams.delete('approveRole');
    window.history.replaceState({}, '', url.toString());
    setApprovalRequest(null);
  };

  const handleApproveCollaborator = async () => {
    if (!approvalRequest || approving) return;
    setApproving(true);
    try {
      await saveAdminRole({
        uid: approvalRequest.uid,
        name: approvalRequest.name,
        email: approvalRequest.email,
        role: approvalRequest.role,
        active: true,
      });
      await markAdminInviteAccepted(approvalRequest.email);
      notify(`${approvalRequest.name}（${approvalRequest.email}）を承認して有効化しました！`, 'success');
      clearApprovalQuery();
    } catch (err) {
      notify(`承認できませんでした: ${(err as Error).message}`, 'error');
    } finally {
      setApproving(false);
    }
  };

  const handleGoogleSignIn = async () => {
    const seq = ++authSeqRef.current;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const user = await signInWithGoogle();
      if (authSeqRef.current !== seq) return;
      await verifyAdminUser(user, true);
    } catch (err) {
      if (authSeqRef.current !== seq) return;
      setAuthError((err as Error).message);
      setAuthLoading(false);
    }
  };

  const handleEnterLocalMode = async () => {
    const seq = ++authSeqRef.current;
    membersSeqRef.current += 1;
    setAuthLoading(true);
    const sampleMap = await loadBundledSampleTrips();
    if (authSeqRef.current !== seq) return;
    setRecords(sampleMap);
    setPublishedIds(new Set());
    setDistributions([]);
    setKnownMembers([]);
    setSession({
      mode: 'local',
      uid: 'local-editor',
      email: 'offline@local',
      name: 'オフライン編集',
      role: 'owner',
    });
    setAuthLoading(false);
    notify(
      sampleMap.size > 0
        ? `サンプルしおり ${sampleMap.size} 件を読み込みました。`
        : 'オフラインモードで起動しました。「新しい旅」または「JSON読込」から開始できます。',
      'info'
    );
  };

  const handleUpdateStudioPrefs = useCallback((patch: Partial<AdminStudioPrefs>) => {
    setSession((prev) =>
      prev
        ? {
            ...prev,
            studioPrefs: {
              ...(prev.studioPrefs || {}),
              ...patch,
            },
          }
        : prev
    );
  }, []);

  const handleSignOut = async () => {
    authSeqRef.current += 1;
    membersSeqRef.current += 1;
    if (session?.mode === 'cloud') {
      await signOutAdmin();
    }
    setSession(null);
    setActiveTripId(null);
    setRecords(new Map());
    setPublishedIds(new Set());
    setDistributions([]);
    setKnownMembers([]);
    setRolesOpen(false);
  };

  const recordsRef = useRef(records);
  recordsRef.current = records;

  const handleRecordUpdated = useCallback((updated: TripRecord) => {
    const next = new Map(recordsRef.current);
    next.set(updated.trip.tripId, updated);
    recordsRef.current = next;
    setRecords(next);
    if (updated.source === 'local') {
      saveLocalTripsMap(next);
    }
    if (updated.published) {
      setPublishedIds((prev) => {
        const nextIds = new Set(prev);
        nextIds.add(updated.trip.tripId);
        return nextIds;
      });
    }
  }, []);

  const persistCloudDraft = useCallback(
    async (rec: TripRecord, label: string): Promise<TripRecord | null> => {
      if (!session || session.mode !== 'cloud') return rec;
      try {
        const res = await saveOrPublishTrip({
          trip: rec.trip,
          planning: rec.planning,
          expectedVersion: rec.version,
          alreadyPublished: rec.published || publishedIds.has(rec.trip.tripId),
          publish: false,
          adminUid: session.uid,
          adminEmail: session.email,
          adminName: session.name,
        });
        const saved: TripRecord = {
          ...rec,
          trip: res.trip,
          planning: res.planning,
          version: res.version,
          source: 'cloud',
          updatedAt: new Date(),
        };
        if (sessionRef.current?.mode !== 'cloud' || sessionRef.current.uid !== session.uid) {
          return null;
        }
        handleRecordUpdated(saved);
        return saved;
      } catch (err) {
        if (sessionRef.current?.mode === 'cloud' && sessionRef.current.uid === session.uid) {
          notify(`${label}の保存に失敗しました: ${(err as Error).message}`, 'error');
        }
        return null;
      }
    },
    [session, publishedIds, handleRecordUpdated, notify]
  );

  const handleCreateTrip = async (rec: TripRecord) => {
    const prevActive = activeTripIdRef.current;
    if (session?.mode === 'cloud') {
      const activeUid = session.uid;
      const saved = await persistCloudDraft(rec, '新規しおり');
      if (sessionRef.current?.mode !== 'cloud' || sessionRef.current.uid !== activeUid) return;
      if (!saved) return;
      if (activeTripIdRef.current === prevActive) setActiveTripId(saved.trip.tripId);
      notify(`「${saved.trip.title}」を作成しました。`, 'success');
    } else {
      handleRecordUpdated(rec);
      if (activeTripIdRef.current === prevActive) setActiveTripId(rec.trip.tripId);
      notify(`「${rec.trip.title}」を作成しました。`, 'success');
    }
  };

  const handleImportJsonFile = async (file: File) => {
    const sessionSnapshot = sessionRef.current;
    const prevActive = activeTripIdRef.current;
    try {
      const text = await file.text();
      if (
        sessionRef.current?.mode !== sessionSnapshot?.mode ||
        sessionRef.current?.uid !== sessionSnapshot?.uid
      ) {
        return;
      }
      const parsed = parseTripImport(text);
      const existing = recordsRef.current.get(parsed.trip.tripId);
      if (sessionSnapshot?.mode === 'cloud' && existing) {
        const ok = window.confirm(`同じID「${parsed.trip.tripId}」のしおりがすでに存在します。インポート内容で上書きしますか？`);
        if (!ok) return;
      }
      const rec: TripRecord = {
        trip: parsed.trip,
        planning: parsed.planning || {
          schemaVersion: 3,
          candidates: [],
          notes: '',
          lastSavedAt: new Date().toISOString(),
        },
        version: sessionSnapshot?.mode === 'cloud' ? (existing?.version || '') : '',
        source: sessionSnapshot?.mode || 'local',
        published: publishedIds.has(parsed.trip.tripId),
        updatedAt: new Date(),
      };
      if (sessionSnapshot?.mode === 'cloud') {
        const activeUid = sessionSnapshot.uid;
        const saved = await persistCloudDraft(rec, 'インポートしおり');
        if (sessionRef.current?.mode !== 'cloud' || sessionRef.current.uid !== activeUid) return;
        if (!saved) return;
        if (activeTripIdRef.current === prevActive) setActiveTripId(saved.trip.tripId);
        notify(`「${saved.trip.title}」を読み込みました。`, 'success');
      } else {
        handleRecordUpdated(rec);
        if (activeTripIdRef.current === prevActive) setActiveTripId(rec.trip.tripId);
        notify(`「${rec.trip.title}」を読み込みました。`, 'success');
      }
    } catch (err) {
      notify(`JSONを読み込めませんでした: ${(err as Error).message}`, 'error');
    }
  };

  const handleDuplicateTrip = (tripId: string) => {
    const src = records.get(tripId);
    if (!src) return;
    const copyId = `${src.trip.tripId.slice(0, 30)}-copy-${Math.random().toString(36).slice(2, 5)}`;
    const copyTrip: Trip = {
      ...JSON.parse(JSON.stringify(src.trip)),
      tripId: copyId,
      title: `${src.trip.title}（コピー）`,
      archived: false,
    };
    const copyRec: TripRecord = {
      trip: copyTrip,
      planning: JSON.parse(JSON.stringify(src.planning)),
      version: '',
      source: session?.mode || 'local',
      published: false,
      updatedAt: new Date(),
    };
    if (session?.mode === 'cloud') {
      const activeUid = session.uid;
      void persistCloudDraft(copyRec, '複製しおり').then((saved) => {
        if (sessionRef.current?.mode !== 'cloud' || sessionRef.current.uid !== activeUid) return;
        if (saved) {
          notify('しおりを複製して保存しました。', 'success');
        }
      });
    } else {
      handleRecordUpdated(copyRec);
      notify('しおりを複製しました。', 'success');
    }
  };

  const handleToggleArchive = (tripId: string) => {
    if (archivingIdsRef.current.has(tripId)) return;
    const src = recordsRef.current.get(tripId);
    if (!src) return;
    const nextTrip = { ...src.trip, archived: !src.trip.archived };
    const nextRec: TripRecord = { ...src, trip: nextTrip };
    handleRecordUpdated(nextRec);
    if (session?.mode === 'cloud') {
      const activeUid = session.uid;
      archivingIdsRef.current.add(tripId);
      void persistCloudDraft(nextRec, 'アーカイブ変更')
        .then((saved) => {
          if (sessionRef.current?.mode !== 'cloud' || sessionRef.current.uid !== activeUid) return;
          if (!saved) {
            if (recordsRef.current.get(tripId)?.trip === nextTrip) {
              handleRecordUpdated(src);
            }
          } else {
            notify(nextTrip.archived ? 'アーカイブしました。' : 'アーカイブを解除しました。', 'info');
          }
        })
        .finally(() => {
          archivingIdsRef.current.delete(tripId);
        });
    } else {
      notify(nextTrip.archived ? 'アーカイブしました。' : 'アーカイブを解除しました。', 'info');
    }
  };

  const activeRecord = activeTripId ? records.get(activeTripId) : undefined;

  return (
    <>
      {!session ? (
        <AuthScreen
          statusText={authStatus}
          loading={authLoading}
          unauthorizedUid={unauthorizedUid}
          pendingInvite={pendingInvite}
          errorText={authError}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onEnterLocalMode={() => void handleEnterLocalMode()}
        />
      ) : activeRecord ? (
        <StudioWorkspace
          key={activeRecord.trip.tripId}
          session={session}
          initialRecord={activeRecord}
          published={publishedIds.has(activeRecord.trip.tripId) || activeRecord.published}
          distributions={distributions}
          knownMembers={knownMembers}
          onBackHome={() => setActiveTripId(null)}
          onRecordUpdated={handleRecordUpdated}
          onUpdateStudioPrefs={handleUpdateStudioPrefs}
          onNotify={notify}
        />
      ) : (
        <MagazineHome
          session={session}
          records={records}
          publishedIds={publishedIds}
          distributions={distributions}
          onOpenTrip={(id) => setActiveTripId(id)}
          onCreateTrip={(rec) => void handleCreateTrip(rec)}
          onImportJsonFile={(file) => void handleImportJsonFile(file)}
          onDuplicateTrip={handleDuplicateTrip}
          onToggleArchive={handleToggleArchive}
          onOpenRoles={() => setRolesOpen(true)}
          onSignOut={() => void handleSignOut()}
        />
      )}

      {/* Owner 1-click collaborator approval banner */}
      {session?.mode === 'cloud' && session.role === 'owner' && approvalRequest && (
        <div className="fixed top-4 left-1/2 z-[90] w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 animate-popover-in">
          <div className="glass-panel-strong flex flex-wrap items-center gap-3 rounded-2xl border border-[#d6cffb] px-4 py-3 text-xs text-[#3f326b]">
            <UserCheck className="h-4 w-4 text-[#6e7be2]" />
            <span>
              <strong>{approvalRequest.name}</strong>（{approvalRequest.email} / {approvalRequest.role}）を共同編集者として承認しますか？
            </span>
            <button
              type="button"
              disabled={approving}
              onClick={() => void handleApproveCollaborator()}
              className="rounded-xl bg-[#6e7be2] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
            >
              {approving ? '承認中…' : '承認して有効化'}
            </button>
            <button
              type="button"
              onClick={clearApprovalQuery}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="閉じる"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {session && (
        <RolesDrawer
          open={rolesOpen}
          session={session}
          onClose={() => setRolesOpen(false)}
          onNotify={notify}
        />
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
export default App;
