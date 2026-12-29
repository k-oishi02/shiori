import { useEffect, useRef, useState } from 'react';
import {
  X,
  Crosshair,
  Lock,
  Unlock,
  Copy,
  Trash2,
  Sparkles,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import type { CardConstraints, CardReservation, CardTransit, GeoPoint, ReservationStatus, TripCard } from '../types/trip';
import {
  isValidHttpsUrl,
  resolveReservationStatus,
  shiftTimeRange,
  shiftTimeRangeToStart,
} from '../lib/tripSchema';
import { BookingStatusBadge, TransitEditorForm, TransitTicketCard } from './TransitLegConnector';
import {
  applySmartExtractToCard,
  extractWithGemini,
  GEMINI_API_KEY_STORAGE,
  parseSmartCardInput,
} from '../lib/smartExtract';

interface SpotDrawerProps {
  card: TripCard;
  index: number;
  isFirstCard?: boolean;
  previousCardTitle?: string;
  geoPoint?: GeoPoint;
  geocoding: boolean;
  onUpdate: (nextCard: TripCard) => void;
  onPatchCard?: (cardId: string, updater: (latest: TripCard) => TripCard) => void;
  onReGeocode: () => void;
  onFocusMap: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const QUICK_BADGES = ['SPOT', 'GOURMET', 'CAFE', 'TRAIN', 'AIRPLANE', 'BUS', 'FERRY', 'DRIVE', 'HOTEL', 'EVENT'];

export function SpotDrawer({
  card,
  index,
  isFirstCard,
  previousCardTitle,
  geoPoint,
  geocoding,
  onUpdate,
  onPatchCard,
  onReGeocode,
  onFocusMap,
  onDuplicate,
  onDelete,
  onClose,
  onNotify,
}: SpotDrawerProps) {
  const [openRes, setOpenRes] = useState(Boolean(card.reservation && Object.keys(card.reservation).length));
  const [openConst, setOpenConst] = useState(Boolean(card.constraints && Object.keys(card.constraints).length));
  const [openTransit, setOpenTransit] = useState(Boolean(card.transit));
  const [editingTransit, setEditingTransit] = useState(false);
  const [openSmart, setOpenSmart] = useState(false);
  const [smartText, setSmartText] = useState('');
  const [smartBusy, setSmartBusy] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!editingTransit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setEditingTransit(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingTransit]);
  const [geminiKey, setGeminiKey] = useState(() => {
    try {
      return localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
    } catch {
      return '';
    }
  });

  const patch = (partial: Partial<TripCard>) => {
    onUpdate({ ...card, ...partial });
  };

  const patchReservation = (partial: Partial<CardReservation>) => {
    const prevRes = card.reservation || {};
    const nextRes: CardReservation = { ...prevRes, ...partial };
    // Auto-promote to 'booked' when entering a reservation number or confirmation URL.
    if (
      partial.status === undefined &&
      ((partial.number && !prevRes.number) || (partial.url && !prevRes.url)) &&
      resolveReservationStatus(prevRes) !== 'booked'
    ) {
      nextRes.status = 'booked';
    }
    if (nextRes.status === 'none') {
      const hasOther = Boolean(
        nextRes.number || nextRes.name || nextRes.phone || nextRes.deadline || nextRes.url || nextRes.note
      );
      if (!hasOther) delete nextRes.status;
    }
    Object.keys(nextRes).forEach((k) => {
      const key = k as keyof CardReservation;
      if (!nextRes[key]) delete nextRes[key];
    });
    patch({ reservation: Object.keys(nextRes).length ? nextRes : undefined });
  };

  const patchConstraints = (partial: Partial<CardConstraints>) => {
    const nextC: CardConstraints = { ...(card.constraints || {}), ...partial };
    Object.keys(nextC).forEach((k) => {
      const key = k as keyof CardConstraints;
      if (nextC[key] === '' || nextC[key] == null) delete nextC[key];
    });
    patch({ constraints: Object.keys(nextC).length ? nextC : undefined });
  };

  const handleSmartExtract = async () => {
    if (!smartText.trim()) return;
    const targetCardId = card.cardId;
    const inputText = smartText;
    const keySnapshot = geminiKey.trim();
    setSmartBusy(true);
    try {
      const extracted = keySnapshot
        ? await extractWithGemini(inputText, keySnapshot)
        : parseSmartCardInput(inputText);
      if (!isMountedRef.current) return;
      if (onPatchCard) {
        onPatchCard(targetCardId, (latest) => applySmartExtractToCard(latest, extracted));
      } else {
        onUpdate(applySmartExtractToCard(card, extracted));
      }
      if (extracted.reservation && Object.keys(extracted.reservation).length) {
        setOpenRes(true);
      }
      setSmartText('');
      setOpenSmart(false);
      onNotify(
        keySnapshot ? 'Geminiで情報を抽出して反映しました。' : 'テキストから情報を抽出して反映しました。',
        'success'
      );
    } catch (err) {
      if (!isMountedRef.current) return;
      const fallback = parseSmartCardInput(inputText);
      if (onPatchCard) {
        onPatchCard(targetCardId, (latest) => applySmartExtractToCard(latest, fallback));
      } else {
        onUpdate(applySmartExtractToCard(card, fallback));
      }
      onNotify(`Gemini抽出に失敗したためローカル抽出を適用しました: ${(err as Error).message}`, 'info');
    } finally {
      if (isMountedRef.current) setSmartBusy(false);
    }
  };

  const descLen = (card.desc || '').length;

  return (
    <aside className="glass-panel-strong fixed top-[74px] right-4 bottom-4 z-30 flex w-[calc(100vw-2rem)] md:max-w-[340px] lg:max-w-[392px] flex-col overflow-hidden rounded-[24px] animate-drawer-in">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200/75 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="tabular-time inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#6e7be2] px-2.5 text-[11px] font-bold text-white shadow-sm">
            NO. {String(index + 1).padStart(2, '0')}
          </span>
          <span className="tabular-time text-xs font-medium text-slate-500">
            {geoPoint ? `${geoPoint.lat.toFixed(4)}, ${geoPoint.lng.toFixed(4)}` : '位置未取得'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!geoPoint}
            onClick={onFocusMap}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
            title="地図でフォーカス"
            aria-label="地図でフォーカス"
          >
            <Crosshair className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="thin-scroll flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {/* Title & Badge */}
        <section className="space-y-2.5">
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">スポット名</label>
            <input
              type="text"
              value={card.title || ''}
              onChange={(e) => patch({ title: e.target.value })}
              placeholder="例: 横浜赤レンガ倉庫"
              className="w-full rounded-xl bg-white px-3 py-2 text-sm font-bold text-slate-800 ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">カテゴリバッジ</label>
            <div className="flex flex-wrap gap-1">
              {QUICK_BADGES.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => patch({ badge: b })}
                  className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${
                    card.badge === b
                      ? 'bg-[#6e7be2] text-white shadow-sm'
                      : 'bg-[#f2f0fb] text-[#555078] hover:bg-[#e7e3f7]'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={card.badge || ''}
              onChange={(e) => patch({ badge: e.target.value })}
              placeholder="自由入力も可"
              className="mt-1.5 w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900/20 focus:outline-none"
            />
          </div>
        </section>

        {/* Time & Pacing */}
        <section className="rounded-2xl bg-slate-50/90 p-3 ring-1 ring-slate-200/70 space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold text-slate-600">時刻（HH:MM - HH:MM）</label>
            <button
              type="button"
              onClick={() => patch({ timeLocked: !card.timeLocked })}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                card.timeLocked
                  ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'
                  : 'bg-white text-slate-500 ring-1 ring-slate-200 hover:text-slate-800'
              }`}
            >
              {card.timeLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
              {card.timeLocked ? '時刻固定中' : '時刻固定'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => patch({ time: shiftTimeRange(card.time, -15) })}
              className="rounded-lg bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
            >
              -15分
            </button>
            <input
              type="text"
              value={card.time || ''}
              onChange={(e) => patch({ time: e.target.value })}
              placeholder="10:00 - 11:30"
              className="min-w-0 flex-1 rounded-lg bg-white px-2.5 py-1.5 text-center tabular-time text-xs font-semibold text-slate-800 ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => patch({ time: shiftTimeRange(card.time, 15) })}
              className="rounded-lg bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
            >
              +15分
            </button>
          </div>
        </section>

        {/* Description */}
        <section>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-[11px] font-bold text-slate-500">ひとこと説明</label>
            <span className={`text-[10px] font-semibold ${descLen > 75 ? 'text-amber-600' : 'text-slate-400'}`}>
              {descLen} / 75文字推奨
            </span>
          </div>
          <textarea
            value={card.desc || ''}
            onChange={(e) => patch({ desc: e.target.value })}
            rows={3}
            maxLength={240}
            placeholder="集合場所や見どころを簡潔に…"
            className="w-full resize-none rounded-xl bg-white px-3 py-2 text-xs leading-relaxed text-slate-800 ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </section>

        {/* Map & Access */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold text-slate-500">地図・アクセス</label>
            <button
              type="button"
              onClick={onReGeocode}
              disabled={geocoding}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold text-sky-700 hover:bg-sky-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${geocoding ? 'animate-spin' : ''}`} />
              ピン位置を再検索
            </button>
          </div>
          <input
            type="text"
            value={card.mapQuery || ''}
            onChange={(e) => patch({ mapQuery: e.target.value })}
            placeholder="地図検索クエリ（住所・施設名）"
            className="w-full rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
          <input
            type="url"
            value={card.mapUrl || ''}
            onChange={(e) => patch({ mapUrl: e.target.value })}
            placeholder="GoogleマップURL (https://...)"
            className="w-full rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
          {card.mapUrl && !isValidHttpsUrl(card.mapUrl) && (
            <p className="text-[10px] font-semibold text-rose-600">https:// で始まる正しいURLを入力してください</p>
          )}
          <input
            type="text"
            value={card.routeHint || ''}
            onChange={(e) => patch({ routeHint: e.target.value })}
            placeholder="移動ヒント（例: みなとみらい駅4番出口から徒歩5分）"
            className="w-full rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </section>

        {/* External Links */}
        <section className="space-y-2">
          <label className="block text-[11px] font-bold text-slate-500">外部リンク（https://）</label>
          <div className="grid grid-cols-1 gap-1.5">
            {(
              [
                ['official', '公式サイト URL'],
                ['tabelog', '食べログ URL'],
                ['jalan', 'じゃらん URL'],
                ['asoview', 'アソビュー URL'],
              ] as const
            ).map(([key, placeholder]) => (
              <div key={key} className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    value={card[key] || ''}
                    onChange={(e) => patch({ [key]: e.target.value })}
                    placeholder={placeholder}
                    className="min-w-0 flex-1 rounded-xl bg-white px-3 py-1.5 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
                  />
                  {card[key] && isValidHttpsUrl(card[key] || '') && (
                    <a
                      href={card[key]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200"
                      title="開く"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
                {card[key] && !isValidHttpsUrl(card[key] || '') && (
                  <p className="text-[10px] font-semibold text-rose-600">https:// で始まる正しいURLを入力してください</p>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Incoming Transit / Service Accordion */}
        {(!isFirstCard || Boolean(card.transit)) && (
          <section className="rounded-2xl border border-indigo-200/80 bg-indigo-50/45 overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenTransit((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-indigo-950"
            >
              <span className="inline-flex items-center gap-1.5">
                <Ticket className="h-3.5 w-3.5 text-[#6e7be2]" />
                前のスポットからの便・移動情報
              </span>
              {openTransit ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {openTransit && (
              <div className="space-y-2 border-t border-indigo-200/60 p-3">
                {card.transit && !editingTransit && (
                  <TransitTicketCard
                    compact
                    transit={card.transit}
                    onEdit={() => setEditingTransit(true)}
                    onDelete={() => {
                      patch({ transit: undefined });
                      setEditingTransit(false);
                    }}
                  />
                )}
                {!card.transit && !editingTransit && (
                  <button
                    type="button"
                    onClick={() => setEditingTransit(true)}
                    className="w-full rounded-xl border border-dashed border-indigo-300/90 bg-white/80 py-2 text-xs font-bold text-[#5452a3] transition hover:bg-white"
                  >
                    + 電車・飛行機・バス・船の便を登録
                  </button>
                )}
                {editingTransit && (
                  <div data-transit-editor="">
                    <TransitEditorForm
                      initialTransit={card.transit}
                      hasExistingTravelMinutes={Boolean(card.travelMinutesFromPrevious)}
                      previousCardTitle={previousCardTitle}
                      currentCardTitle={card.title}
                      onSave={(transit: CardTransit, syncedMinutes?: number, syncedArrivalTime?: string) => {
                        const nextTime = syncedArrivalTime
                          ? shiftTimeRangeToStart(card.time, syncedArrivalTime)
                          : undefined;
                        patch({
                          transit,
                          ...(syncedMinutes != null ? { travelMinutesFromPrevious: syncedMinutes } : {}),
                          ...(nextTime ? { time: nextTime } : {}),
                        });
                        setEditingTransit(false);
                      }}
                      onCancel={() => setEditingTransit(false)}
                      onDelete={() => {
                        patch({ transit: undefined });
                        setEditingTransit(false);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Smart Paste Accordion */}
        <section className="rounded-2xl border border-sky-200/80 bg-sky-50/60 overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenSmart((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-sky-900"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-sky-600" />
              スマート貼付で自動入力
            </span>
            {openSmart ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {openSmart && (
            <div className="space-y-2 border-t border-sky-200/70 p-3">
              <textarea
                value={smartText}
                onChange={(e) => setSmartText(e.target.value)}
                rows={4}
                placeholder="予約メールやWebページのテキスト・URLをそのまま貼り付け…"
                className="w-full resize-none rounded-xl bg-white p-2.5 text-xs ring-1 ring-sky-200 focus:ring-2 focus:ring-sky-500 focus:outline-none"
              />
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => {
                  setGeminiKey(e.target.value);
                  try {
                    if (e.target.value.trim()) localStorage.setItem(GEMINI_API_KEY_STORAGE, e.target.value.trim());
                    else localStorage.removeItem(GEMINI_API_KEY_STORAGE);
                  } catch {
                    // ignore
                  }
                }}
                placeholder="（任意）Gemini APIキー：ブラウザ保存のみ"
                className="w-full rounded-lg bg-white px-2.5 py-1.5 text-[11px] ring-1 ring-sky-200/80 focus:outline-none"
              />
              <button
                type="button"
                disabled={smartBusy || !smartText.trim()}
                onClick={() => void handleSmartExtract()}
                className="w-full rounded-xl bg-sky-600 py-2 text-xs font-bold text-white transition hover:bg-sky-700 disabled:opacity-50"
              >
                {smartBusy ? '抽出中…' : '抽出してこのスポットに反映'}
              </button>
            </div>
          )}
        </section>

        {/* Reservation Accordion */}
        <section className="rounded-2xl border border-slate-200/80 bg-white/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenRes((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-slate-700"
          >
            <span className="inline-flex items-center gap-2">
              <span>予約情報</span>
              <BookingStatusBadge status={resolveReservationStatus(card.reservation)} />
            </span>
            {openRes ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {openRes && (
            <div className="space-y-2 border-t border-slate-200/70 p-3">
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { value: 'none', label: '予約不要', active: 'bg-slate-600 text-white ring-slate-600' },
                    { value: 'required', label: '要予約', active: 'bg-amber-500 text-white ring-amber-500' },
                    { value: 'booked', label: '予約済', active: 'bg-emerald-600 text-white ring-emerald-600' },
                  ] as Array<{ value: ReservationStatus; label: string; active: string }>
                ).map((opt) => {
                  const isActive = resolveReservationStatus(card.reservation) === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchReservation({ status: opt.value })}
                      className={`rounded-xl px-2 py-1 text-[10px] font-bold ring-1 transition ${
                        isActive
                          ? opt.active
                          : 'bg-slate-50 text-slate-600 ring-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={card.reservation?.number || ''}
                onChange={(e) => patchReservation({ number: e.target.value })}
                placeholder="予約番号"
                className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={card.reservation?.name || ''}
                  onChange={(e) => patchReservation({ name: e.target.value })}
                  placeholder="予約名義"
                  className="rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
                />
                <input
                  type="text"
                  value={card.reservation?.phone || ''}
                  onChange={(e) => patchReservation({ phone: e.target.value })}
                  placeholder="電話番号"
                  className="rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
                />
              </div>
              <input
                type="text"
                value={card.reservation?.deadline || ''}
                onChange={(e) => patchReservation({ deadline: e.target.value })}
                placeholder="キャンセル期限"
                className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
              />
              <input
                type="url"
                value={card.reservation?.url || ''}
                onChange={(e) => patchReservation({ url: e.target.value })}
                placeholder="予約確認URL (https://...)"
                className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
              />
              {card.reservation?.url && !isValidHttpsUrl(card.reservation.url) && (
                <p className="text-[10px] font-semibold text-rose-600">https:// で始まる正しいURLを入力してください</p>
              )}
              <textarea
                value={card.reservation?.note || ''}
                onChange={(e) => patchReservation({ note: e.target.value })}
                rows={2}
                placeholder="受付・集合メモ"
                className="w-full resize-none rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-slate-200 focus:outline-none"
              />
            </div>
          )}
        </section>

        {/* Constraints Accordion */}
        <section className="rounded-2xl border border-slate-200/80 bg-white/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenConst((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-slate-700"
          >
            <span>営業時間・制約</span>
            {openConst ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {openConst && (
            <div className="grid grid-cols-2 gap-2 border-t border-slate-200/70 p-3">
              {(
                [
                  ['opensAt', '開店 / 開始'],
                  ['closesAt', '閉店 / 終了'],
                  ['lastEntryAt', '最終受付'],
                  ['departureBy', '出発期限'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="space-y-1 text-[10px] font-bold text-slate-500">
                  <span>{lbl}</span>
                  <input
                    type="time"
                    value={card.constraints?.[k] || ''}
                    onChange={(e) => patchConstraints({ [k]: e.target.value })}
                    className="w-full rounded-lg bg-white px-2 py-1 text-xs font-normal text-slate-800 ring-1 ring-slate-200 focus:outline-none"
                  />
                </label>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200/75 bg-white/65 px-4 py-3">
        <button
          type="button"
          onClick={onDuplicate}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-200"
        >
          <Copy className="h-3.5 w-3.5" />
          複製
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
          削除
        </button>
      </div>
    </aside>
  );
}
