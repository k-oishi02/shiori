import { useCallback, useEffect, useState } from 'react';
import type {
  AdminSession,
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
} from './lib/firebase';
import {
  loadBundledSampleTrips,
  loadKnownMembers,
  saveLocalTripsMap,
  subscribeAdminTrips,
  subscribeDistributions,
  subscribePublishedTrips,
} from './lib/firestoreAdmin';
import { parseTripImport } from './lib/tripSchema';
import { AuthScreen } from './components/AuthScreen';
import { MagazineHome } from './components/MagazineHome';
import { StudioWorkspace } from './components/StudioWorkspace';
import { RolesDrawer } from './components/RolesDrawer';
import { ToastStack, type ToastItem } from './components/ToastStack';

export function App() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState('管理者アカウントを確認しています…');
  const [authError, setAuthError] = useState<string | null>(null);
  const [unauthorizedUid, setUnauthorizedUid] = useState<string | null>(null);

  const [records, setRecords] = useState<Map<string, TripRecord>>(new Map());
  const [publishedIds, setPublishedIds] = useState<Set<string>>(new Set());
  const [distributions, setDistributions] = useState<DistributionRecord[]>([]);
  const [knownMembers, setKnownMembers] = useState<KnownMember[]>([]);

  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = subscribeAuthState(async (user) => {
      if (!user) {
        setSession((prev) => (prev?.mode === 'local' ? prev : null));
        setAuthStatus('Googleアカウントでログインしてください。');
        setUnauthorizedUid(null);
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      setAuthStatus('管理者権限を確認中…');
      setAuthError(null);
      try {
        const access = await checkAdminAccess(user);
        if (!access.authorized) {
          setSession(null);
          setUnauthorizedUid(access.uid);
          setAuthStatus('管理者登録が確認できませんでした。');
        } else {
          setUnauthorizedUid(null);
          setSession({
            mode: 'cloud',
            uid: access.uid,
            email: access.email,
            name: access.name,
            role: access.role,
          });
        }
      } catch (err) {
        setAuthError((err as Error).message);
        setAuthStatus('認証チェックに失敗しました。');
      } finally {
        setAuthLoading(false);
      }
    });
    return unsub;
  }, []);

  // Cloud Firestore subscriptions
  useEffect(() => {
    if (!session || session.mode !== 'cloud') return;
    const unsubTrips = subscribeAdminTrips(
      (next) => setRecords(next),
      (err) => notify(`しおり一覧を取得できませんでした: ${err.message}`, 'error')
    );
    const unsubPub = subscribePublishedTrips(
      (ids) => setPublishedIds(ids),
      (err) => notify(`公開状況を取得できませんでした: ${err.message}`, 'error')
    );
    const unsubDist = subscribeDistributions(
      (items) => {
        setDistributions(items);
        void loadKnownMembers(items).then(setKnownMembers);
      },
      (err) => notify(`共有ルーム情報を取得できませんでした: ${err.message}`, 'error')
    );
    return () => {
      unsubTrips();
      unsubPub();
      unsubDist();
    };
  }, [session, notify]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError((err as Error).message);
      setAuthLoading(false);
    }
  };

  const handleEnterLocalMode = async () => {
    setAuthLoading(true);
    const sampleMap = await loadBundledSampleTrips();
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

  const handleSignOut = async () => {
    if (session?.mode === 'cloud') {
      await signOutAdmin();
    }
    setSession(null);
    setActiveTripId(null);
    setRecords(new Map());
    setPublishedIds(new Set());
  };

  const handleRecordUpdated = useCallback(
    (updated: TripRecord) => {
      setRecords((prev) => {
        const next = new Map(prev);
        next.set(updated.trip.tripId, updated);
        if (updated.source === 'local') {
          saveLocalTripsMap(next);
        }
        return next;
      });
      if (updated.published) {
        setPublishedIds((prev) => {
          const next = new Set(prev);
          next.add(updated.trip.tripId);
          return next;
        });
      }
    },
    []
  );

  const handleCreateTrip = (rec: TripRecord) => {
    handleRecordUpdated(rec);
    setActiveTripId(rec.trip.tripId);
    notify(`「${rec.trip.title}」を作成しました。`, 'success');
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseTripImport(text);
      const rec: TripRecord = {
        trip: parsed.trip,
        planning: parsed.planning || {
          schemaVersion: 3,
          candidates: [],
          notes: '',
          lastSavedAt: new Date().toISOString(),
        },
        version: '',
        source: session?.mode || 'local',
        published: publishedIds.has(parsed.trip.tripId),
        updatedAt: new Date(),
      };
      handleRecordUpdated(rec);
      setActiveTripId(rec.trip.tripId);
      notify(`「${rec.trip.title}」を読み込みました。`, 'success');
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
    handleRecordUpdated({
      trip: copyTrip,
      planning: JSON.parse(JSON.stringify(src.planning)),
      version: '',
      source: session?.mode || 'local',
      published: false,
      updatedAt: new Date(),
    });
    notify('しおりを複製しました。', 'success');
  };

  const handleToggleArchive = (tripId: string) => {
    const src = records.get(tripId);
    if (!src) return;
    const nextTrip = { ...src.trip, archived: !src.trip.archived };
    handleRecordUpdated({ ...src, trip: nextTrip });
    notify(nextTrip.archived ? 'アーカイブしました。' : 'アーカイブを解除しました。', 'info');
  };

  const activeRecord = activeTripId ? records.get(activeTripId) : undefined;

  return (
    <>
      {!session ? (
        <AuthScreen
          statusText={authStatus}
          loading={authLoading}
          unauthorizedUid={unauthorizedUid}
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
          onNotify={notify}
        />
      ) : (
        <MagazineHome
          session={session}
          records={records}
          publishedIds={publishedIds}
          distributions={distributions}
          onOpenTrip={(id) => setActiveTripId(id)}
          onCreateTrip={handleCreateTrip}
          onImportJsonFile={(file) => void handleImportJsonFile(file)}
          onDuplicateTrip={handleDuplicateTrip}
          onToggleArchive={handleToggleArchive}
          onOpenRoles={() => setRolesOpen(true)}
          onSignOut={() => void handleSignOut()}
        />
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
