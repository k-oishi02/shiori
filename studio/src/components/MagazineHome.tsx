import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Upload,
  Search,
  Settings,
  LogOut,
  MapPin,
  Calendar,
  Share2,
  Copy,
  Archive,
  Sparkles,
  ExternalLink,
  X,
} from 'lucide-react';
import {
  ATMOSPHERE_LIST,
  resolveAtmosphere,
  type AdminSession,
  type AtmosphereId,
  type DistributionRecord,
  type TripRecord,
} from '../types/trip';
import { createBlankTrip } from '../lib/tripSchema';

interface MagazineHomeProps {
  session: AdminSession;
  records: Map<string, TripRecord>;
  publishedIds: Set<string>;
  distributions: DistributionRecord[];
  onOpenTrip: (tripId: string) => void;
  onCreateTrip: (record: TripRecord) => void;
  onImportJsonFile: (file: File) => void;
  onDuplicateTrip: (tripId: string) => void;
  onToggleArchive: (tripId: string) => void;
  onOpenRoles: () => void;
  onSignOut: () => void;
}

type StatusFilter = 'all' | 'published' | 'draft' | 'archived';

function todayLocalDateStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function MagazineHome({
  session,
  records,
  publishedIds,
  distributions,
  onOpenTrip,
  onCreateTrip,
  onImportJsonFile,
  onDuplicateTrip,
  onToggleArchive,
  onOpenRoles,
  onSignOut,
}: MagazineHomeProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStart, setNewStart] = useState(todayLocalDateStr);
  const [newEnd, setNewEnd] = useState(todayLocalDateStr);
  const [newAtmosphere, setNewAtmosphere] = useState<AtmosphereId>('ocean');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!newSheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setNewSheetOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [newSheetOpen]);

  const distCountByTrip = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of distributions) {
      if (d.status === 'active') {
        map.set(d.tripId, (map.get(d.tripId) || 0) + 1);
      }
    }
    return map;
  }, [distributions]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Array.from(records.values())
      .filter((rec) => {
        const isPub = publishedIds.has(rec.trip.tripId) || rec.published;
        if (filter === 'archived') return rec.trip.archived;
        if (rec.trip.archived && filter !== 'all') return false;
        if (filter === 'published' && !isPub) return false;
        if (filter === 'draft' && isPub) return false;
        if (!q) return true;
        return (
          rec.trip.title.toLowerCase().includes(q) ||
          rec.trip.subtitle.toLowerCase().includes(q) ||
          rec.trip.tripId.toLowerCase().includes(q) ||
          rec.trip.startDate.includes(q)
        );
      })
      .sort((a, b) => (b.trip.startDate || '').localeCompare(a.trip.startDate || ''));
  }, [records, publishedIds, filter, query]);

  const counts = useMemo(() => {
    let pub = 0;
    let draft = 0;
    let archived = 0;
    records.forEach((r) => {
      if (r.trip.archived) archived++;
      else if (publishedIds.has(r.trip.tripId) || r.published) pub++;
      else draft++;
    });
    return { all: records.size, published: pub, draft, archived };
  }, [records, publishedIds]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trip = createBlankTrip({
      title: newTitle.trim() || '新しい旅のしおり',
      startDate: newStart,
      endDate: newEnd >= newStart ? newEnd : newStart,
      atmosphere: newAtmosphere,
    });
    onCreateTrip({
      trip,
      planning: {
        schemaVersion: 3,
        candidates: [],
        notes: '',
        lastSavedAt: new Date().toISOString(),
      },
      version: '',
      source: session.mode,
      published: false,
      updatedAt: new Date(),
    });
    setNewTitle('');
    setNewSheetOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#f7f6fb] text-slate-800">
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImportJsonFile(file);
          e.target.value = '';
        }}
      />

      {/* Sticky Editorial Glass Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/82 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#6e7be2] text-white shadow-[0_6px_18px_rgba(110,123,226,0.28)] sm:h-10 sm:w-10">
              <Sparkles className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="truncate text-sm font-extrabold tracking-tight text-slate-900 sm:text-base">SHIORI Studio</h1>
                <span
                  className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide sm:inline-block ${
                    session.mode === 'cloud'
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                  }`}
                >
                  {session.mode === 'cloud' ? 'CLOUD SYNC' : 'LOCAL / JSON'}
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-500 sm:text-xs">旅のしおりマガジンラック</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2.5">
            <div className="relative hidden w-52 lg:block xl:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="タイトル・日程で検索…"
                className="h-10 w-full rounded-full bg-slate-100/90 pr-3.5 pl-9 text-sm text-slate-900 placeholder:text-slate-400 ring-1 ring-slate-200/70 transition focus:bg-white focus:ring-2 focus:ring-slate-900 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-medium text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50"
            >
              <Upload className="h-4 w-4 text-slate-500" />
              <span className="hidden md:inline">JSON読込</span>
            </button>

            <button
              type="button"
              onClick={() => setNewSheetOpen(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#6e7be2] px-4 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(110,123,226,0.26)] transition hover:bg-[#5c6ad8]"
            >
              <Plus className="h-4 w-4" />
              <span>新しい旅</span>
            </button>

            <button
              type="button"
              onClick={onOpenRoles}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 hover:text-slate-900"
              aria-label="管理者設定"
              title="管理者設定"
            >
              <Settings className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onSignOut}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-600 ring-1 ring-slate-200 transition hover:bg-rose-50 hover:text-rose-600"
              aria-label="ログアウト / 戻る"
              title="ログアウト / 戻る"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Gallery */}
      <main className="mx-auto max-w-7xl px-6 py-8">
        <div className="relative mb-4 lg:hidden">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="タイトル・日程で検索…"
            className="h-10 w-full rounded-full bg-white pr-3.5 pl-9 text-sm text-slate-900 placeholder:text-slate-400 ring-1 ring-slate-200/80 transition focus:ring-2 focus:ring-slate-900 focus:outline-none"
          />
        </div>
        <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: `すべて`, count: counts.all },
                { id: 'published', label: `公開中`, count: counts.published },
                { id: 'draft', label: `下書き`, count: counts.draft },
                { id: 'archived', label: `アーカイブ`, count: counts.archived },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  filter === tab.id
                    ? 'bg-[#6e7be2] text-white shadow-sm'
                    : 'bg-white text-slate-600 ring-1 ring-slate-200/80 hover:bg-[#f2f0fb]'
                }`}
              >
                {tab.label}
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    filter === tab.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>{session.name}</span>
            <span className="text-slate-300">|</span>
            <a
              href="../"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
            >
              参加者画面
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="glass-panel flex flex-col items-center justify-center rounded-[28px] px-8 py-20 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <MapPin className="h-7 w-7" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">しおりが見つかりませんでした</h2>
            <p className="mt-1.5 max-w-sm text-sm text-slate-500">
              新しい旅を作成するか、手元の JSON ファイルを読み込んでマップ編集をはじめましょう。
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-5 text-sm font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                <Upload className="h-4 w-4" />
                JSON読込
              </button>
              <button
                type="button"
                onClick={() => setNewSheetOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#6e7be2] px-5 text-sm font-semibold text-white hover:bg-[#5c6ad8]"
              >
                <Plus className="h-4 w-4" />
                新しい旅を作る
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((rec) => {
              const { trip } = rec;
              const meta = resolveAtmosphere(trip.theme);
              const isPub = publishedIds.has(trip.tripId) || rec.published;
              const dayKeys = Object.keys(trip.days || {});
              const spotCount = dayKeys.reduce((sum, dk) => sum + (trip.days[dk]?.length || 0), 0);
              const sharedCount = distCountByTrip.get(trip.tripId) || 0;

              return (
                <article
                  key={trip.tripId}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenTrip(trip.tripId)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenTrip(trip.tripId);
                    }
                  }}
                  className="group flex cursor-pointer flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_8px_28px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/6 transition duration-200 hover:-translate-y-1 hover:shadow-[0_18px_42px_rgba(15,23,42,0.12)] focus-visible:ring-2 focus-visible:ring-[#6e7be2] focus-visible:outline-none"
                >
                  {/* Soft Pastel Magazine Cover */}
                  <div
                    className="relative flex aspect-[16/10] flex-col justify-between overflow-hidden border-b p-5"
                    style={{ background: meta.coverGradient, borderColor: meta.softBorder }}
                  >
                    <div
                      className="pointer-events-none absolute -top-12 -right-12 h-40 w-40 rounded-full opacity-55 blur-2xl"
                      style={{ background: '#ffffff' }}
                    />
                    <div className="relative flex items-center justify-between gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md"
                        style={{ background: meta.coverBadgeBg, color: meta.coverInk }}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${isPub ? 'bg-emerald-400' : 'bg-amber-400'}`}
                        />
                        {trip.archived ? 'アーカイブ' : isPub ? '公開中' : '下書き'}
                      </span>
                      <span
                        className="rounded-full px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase backdrop-blur-md"
                        style={{ background: meta.coverBadgeBg, color: meta.coverSubInk }}
                      >
                        {meta.en}
                      </span>
                    </div>

                    <div className="relative">
                      {trip.startDate && (
                        <div
                          className="tabular-time mb-1 inline-flex items-center gap-1 text-[11px] font-semibold"
                          style={{ color: meta.coverSubInk }}
                        >
                          <Calendar className="h-3 w-3" />
                          <span>
                            {trip.startDate}
                            {trip.endDate && trip.endDate !== trip.startDate ? ` 〜 ${trip.endDate}` : ''}
                          </span>
                        </div>
                      )}
                      <h2
                        className="line-clamp-2 text-[20px] font-bold leading-snug tracking-tight"
                        style={{ color: meta.coverInk }}
                      >
                        {trip.title}
                      </h2>
                      {trip.subtitle && (
                        <p className="mt-1 line-clamp-1 text-xs" style={{ color: meta.coverSubInk }}>
                          {trip.subtitle}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="flex items-center justify-between gap-3 px-5 py-4">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1">
                        {dayKeys.length}日間
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1">
                        <MapPin className="h-3 w-3 text-slate-400" />
                        {spotCount}スポット
                      </span>
                      {sharedCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-sky-700">
                          <Share2 className="h-3 w-3" />
                          {sharedCount}
                        </span>
                      )}
                    </div>

                    <div
                      className="flex items-center gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onDuplicateTrip(trip.tripId)}
                        className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        title="複製"
                        aria-label="複製"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleArchive(trip.tripId)}
                        className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        title={trip.archived ? 'アーカイブ解除' : 'アーカイブ'}
                        aria-label={trip.archived ? 'アーカイブ解除' : 'アーカイブ'}
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Non-blocking Slide-Over New Trip Drawer */}
      {newSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/18 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewSheetOpen(false);
          }}
        >
          <form
            onSubmit={handleCreateSubmit}
            className="glass-panel-strong flex h-full w-full max-w-[400px] flex-col p-6 animate-drawer-in"
          >
            <div className="min-h-0 flex-1 overflow-y-auto thin-scroll pr-1 space-y-6">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">新しい旅をつくる</h2>
                  <p className="text-xs text-slate-500">表紙テーマを選んでマップ編集へ進みます</p>
                </div>
                <button
                  type="button"
                  onClick={() => setNewSheetOpen(false)}
                  className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
                  aria-label="閉じる"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Live Pastel Cover Preview */}
              {(() => {
                const previewMeta = resolveAtmosphere({ atmosphere: newAtmosphere });
                return (
                  <div
                    className="flex aspect-[16/9] flex-col justify-end rounded-2xl border p-4 shadow-inner"
                    style={{ background: previewMeta.coverGradient, borderColor: previewMeta.softBorder }}
                  >
                    <span className="tabular-time text-[11px] font-semibold" style={{ color: previewMeta.coverSubInk }}>
                      {newStart}
                      {newEnd && newEnd !== newStart ? ` 〜 ${newEnd}` : ''}
                    </span>
                    <div className="text-[19px] font-bold leading-tight tracking-tight" style={{ color: previewMeta.coverInk }}>
                      {newTitle.trim() || '新しい旅のしおり'}
                    </div>
                  </div>
                );
              })()}

              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">旅のタイトル</label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="例: 横浜・みなとみらい冬散歩"
                    autoFocus
                    required
                    className="w-full rounded-2xl bg-white px-4 py-2.5 text-sm ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700">開始日</label>
                    <input
                      type="date"
                      value={newStart}
                      onChange={(e) => {
                        setNewStart(e.target.value);
                        if (newEnd < e.target.value) setNewEnd(e.target.value);
                      }}
                      className="w-full rounded-2xl bg-white px-3 py-2 text-sm ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700">終了日</label>
                    <input
                      type="date"
                      value={newEnd}
                      min={newStart}
                      onChange={(e) => setNewEnd(e.target.value)}
                      className="w-full rounded-2xl bg-white px-3 py-2 text-sm ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-bold text-slate-700">表紙テーマ（Atmosphere）</label>
                  <div className="grid grid-cols-5 gap-2">
                    {ATMOSPHERE_LIST.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setNewAtmosphere(item.id)}
                        className={`flex flex-col items-center gap-1.5 rounded-2xl p-2 text-[10px] font-semibold transition ${
                          newAtmosphere === item.id
                            ? 'bg-[#f2f0fb] ring-2 ring-[#6e7be2]'
                            : 'hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className="h-8 w-8 rounded-full shadow-sm"
                          style={{ background: item.coverGradient }}
                        />
                        <span className="truncate text-slate-700">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 gap-2.5 border-t border-slate-200/80 pt-4">
              <button
                type="button"
                onClick={() => setNewSheetOpen(false)}
                className="flex-1 rounded-2xl bg-slate-100 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="flex-1 rounded-2xl bg-[#6e7be2] py-2.5 text-sm font-semibold text-white hover:bg-[#5c6ad8]"
              >
                マップで編集 →
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
