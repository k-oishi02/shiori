import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bus,
  Car,
  Check,
  Clock,
  Footprints,
  Pencil,
  Plane,
  Plus,
  Route,
  Ship,
  Ticket,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import {
  TRANSIT_MODE_LIST,
  TRANSIT_MODE_META,
  type CardTransit,
  type ReservationStatus,
  type TransitMode,
  type TripCard,
} from '../types/trip';
import {
  formatRouteDistance,
  formatRouteDuration,
  type RouteLegResult,
} from '../lib/googleRoutes';
import {
  cleanTransit,
  computeTransitDurationMinutes,
  resolveTransitBookingStatus,
  suggestContextualTransit,
} from '../lib/tripSchema';

const BOOKING_STATUS_OPTIONS: Array<{ value: ReservationStatus; label: string; activeClass: string }> = [
  { value: 'none', label: '予約不要', activeClass: 'bg-slate-600 text-white ring-slate-600' },
  { value: 'required', label: '要予約', activeClass: 'bg-amber-500 text-white ring-amber-500' },
  { value: 'booked', label: '予約済', activeClass: 'bg-emerald-600 text-white ring-emerald-600' },
];

export function BookingStatusBadge({
  status,
  className = '',
}: {
  status: ReservationStatus;
  className?: string;
}) {
  if (status === 'none') return null;
  if (status === 'required') {
    return (
      <span
        className={`inline-flex shrink-0 items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 ring-1 ring-amber-200/80 ${className}`}
      >
        要予約
      </span>
    );
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800 ring-1 ring-emerald-200/80 ${className}`}
    >
      予約済
    </span>
  );
}

export function TransitModeIcon({
  mode,
  className = 'h-3.5 w-3.5',
}: {
  mode: TransitMode;
  className?: string;
}) {
  switch (mode) {
    case 'TRAIN':
      return <TrainFront className={className} />;
    case 'AIRPLANE':
      return <Plane className={className} />;
    case 'BUS':
      return <Bus className={className} />;
    case 'FERRY':
      return <Ship className={className} />;
    case 'DRIVE':
      return <Car className={className} />;
    case 'WALK':
      return <Footprints className={className} />;
  }
}

export function TransitTicketCard({
  transit,
  onEdit,
  onDelete,
  compact = false,
}: {
  transit: CardTransit;
  onEdit: () => void;
  onDelete: () => void;
  compact?: boolean;
}) {
  const meta = TRANSIT_MODE_META[transit.mode];
  const bookingStatus = resolveTransitBookingStatus(transit);
  const hasRoute = Boolean(
    transit.departure || transit.arrival || transit.departureTime || transit.arrivalTime
  );
  const details = [
    transit.gate ? `${meta.gateLabel}: ${transit.gate}` : '',
    transit.seat ? `${meta.seatLabel}: ${transit.seat}` : '',
    transit.bookingRef ? `予約番号: ${transit.bookingRef}` : '',
  ].filter(Boolean);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onEdit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onEdit();
        }
      }}
      className={`group relative rounded-2xl border px-3 py-2 text-left shadow-sm transition hover:shadow ${meta.cardClass} ${
        compact ? 'text-[11px]' : 'text-xs'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-bold tracking-wide uppercase ${meta.badgeClass}`}
          >
            <TransitModeIcon mode={transit.mode} className="h-3 w-3" />
            {meta.enBadge}
          </span>
          <BookingStatusBadge status={bookingStatus} />
          {(transit.carrier || transit.serviceName) && (
            <span className="truncate text-[11px] font-bold text-slate-800">
              {[transit.carrier, transit.serviceName].filter(Boolean).join(' ')}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className="rounded-lg p-1 text-slate-500 transition hover:bg-white/70 hover:text-slate-900"
            title="便情報を編集"
            aria-label="便情報を編集"
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-100/80 hover:text-rose-700"
            title="便情報を削除"
            aria-label="便情報を削除"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Route Strip */}
      {hasRoute && (
        <div className="mt-2 flex items-center gap-2 border-t border-dashed border-slate-300/70 pt-2">
          <div className="min-w-0 flex-1">
            {transit.departureTime && (
              <div className="tabular-time text-[12px] font-extrabold leading-tight text-slate-900">
                {transit.departureTime}
              </div>
            )}
            <div className="truncate text-[10px] font-medium text-slate-600">
              {transit.departure || '出発'}
            </div>
          </div>
          <div className={`flex shrink-0 items-center gap-1 ${meta.iconClass}`}>
            <span className="h-px w-3 border-t border-dashed border-current opacity-60" />
            <TransitModeIcon mode={transit.mode} className="h-3.5 w-3.5" />
            <ArrowRight className="h-3 w-3" />
          </div>
          <div className="min-w-0 flex-1 text-right">
            {transit.arrivalTime && (
              <div className="tabular-time text-[12px] font-extrabold leading-tight text-slate-900">
                {transit.arrivalTime}
              </div>
            )}
            <div className="truncate text-[10px] font-medium text-slate-600">
              {transit.arrival || '到着'}
            </div>
          </div>
        </div>
      )}

      {/* Meta Chips */}
      {(details.length > 0 || transit.note) && (
        <div className="mt-1.5 space-y-1 border-t border-dashed border-slate-300/60 pt-1.5">
          {details.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {details.map((chip) => (
                <span
                  key={chip}
                  className="rounded-md bg-white/75 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200/70"
                >
                  {chip}
                </span>
              ))}
            </div>
          )}
          {transit.note && (
            <p className="line-clamp-2 text-[10px] leading-relaxed text-slate-600">
              {transit.note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function TransitEditorForm({
  initialTransit,
  seedTransit,
  isExisting = false,
  hasExistingTravelMinutes,
  previousCardTitle,
  currentCardTitle,
  onSave,
  onCancel,
  onDelete,
}: {
  initialTransit?: CardTransit;
  seedTransit?: CardTransit;
  isExisting?: boolean;
  hasExistingTravelMinutes: boolean;
  previousCardTitle?: string;
  currentCardTitle?: string;
  onSave: (
    transit: CardTransit,
    syncedTravelMinutes?: number,
    syncedArrivalTime?: string
  ) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const resolveInit = (): CardTransit => {
    if (initialTransit) return { ...initialTransit };
    if (seedTransit) return { ...seedTransit };
    return { mode: 'TRAIN', bookingStatus: 'none' };
  };

  const [draft, setDraft] = useState<CardTransit>(resolveInit);
  const [syncDuration, setSyncDuration] = useState(!hasExistingTravelMinutes);
  const [syncArrival, setSyncArrival] = useState(false);

  useEffect(() => {
    setDraft(resolveInit());
    setSyncDuration(!hasExistingTravelMinutes);
    setSyncArrival(false);
  }, [initialTransit, seedTransit, hasExistingTravelMinutes]);

  const meta = TRANSIT_MODE_META[draft.mode];
  const computedDuration = computeTransitDurationMinutes(
    draft.departureTime,
    draft.arrivalTime
  );
  const currentBookingStatus = resolveTransitBookingStatus(draft);
  const hasValidArrivalTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.arrivalTime || '');

  const patch = <K extends keyof CardTransit>(key: K, value: CardTransit[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleBookingRefChange = (value: string) => {
    setDraft((prev) => {
      const next: CardTransit = { ...prev, bookingRef: value };
      if (!prev.bookingRef?.trim() && value.trim() && resolveTransitBookingStatus(prev) !== 'booked') {
        next.bookingStatus = 'booked';
      }
      return next;
    });
  };

  const handleSave = () => {
    const cleaned = cleanTransit(draft);
    if (!cleaned) return;
    onSave(
      cleaned,
      syncDuration && computedDuration != null ? computedDuration : undefined,
      syncArrival && hasValidArrivalTime ? draft.arrivalTime : undefined
    );
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="space-y-2.5 rounded-2xl border border-slate-200/90 bg-white/95 p-3 shadow-md"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
          <Ticket className="h-3.5 w-3.5 text-[#6e7be2]" />
          便・移動チケット
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="閉じる"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Mode Selector */}
      <div className="grid grid-cols-3 gap-1">
        {TRANSIT_MODE_LIST.map((item) => {
          const active = draft.mode === item.mode;
          return (
            <button
              key={item.mode}
              type="button"
              onClick={() => patch('mode', item.mode)}
              className={`inline-flex items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 text-[10px] font-bold ring-1 transition ${
                active
                  ? 'bg-[#6e7be2] text-white ring-[#6e7be2] shadow-sm'
                  : 'bg-slate-50 text-slate-600 ring-slate-200/80 hover:bg-[#f2f0fb]'
              }`}
            >
              <TransitModeIcon mode={item.mode} className="h-3 w-3" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* 3-State Booking Status */}
      <div className="space-y-1">
        <span className="block text-[10px] font-bold text-slate-500">予約ステータス</span>
        <div className="grid grid-cols-3 gap-1">
          {BOOKING_STATUS_OPTIONS.map((opt) => {
            const active = currentBookingStatus === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => patch('bookingStatus', opt.value)}
                className={`rounded-xl px-2 py-1 text-[10px] font-bold ring-1 transition ${
                  active
                    ? opt.activeClass
                    : 'bg-slate-50 text-slate-600 ring-slate-200/80 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Service & Carrier */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>便名・列車名</span>
          <input
            type="text"
            value={draft.serviceName || ''}
            maxLength={100}
            onChange={(e) => patch('serviceName', e.target.value)}
            placeholder={meta.servicePlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>運行会社 / 航空</span>
          <input
            type="text"
            value={draft.carrier || ''}
            maxLength={60}
            onChange={(e) => patch('carrier', e.target.value)}
            placeholder={meta.carrierPlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      {/* Departure / Arrival */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>出発地</span>
          <input
            type="text"
            value={draft.departure || ''}
            maxLength={80}
            onChange={(e) => patch('departure', e.target.value)}
            placeholder={previousCardTitle || meta.departurePlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>到着地</span>
          <input
            type="text"
            value={draft.arrival || ''}
            maxLength={80}
            onChange={(e) => patch('arrival', e.target.value)}
            placeholder={currentCardTitle || meta.arrivalPlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      {/* Times */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>発時刻</span>
          <input
            type="time"
            value={draft.departureTime || ''}
            onChange={(e) => patch('departureTime', e.target.value)}
            className="tabular-time w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-semibold text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>着時刻</span>
          <input
            type="time"
            value={draft.arrivalTime || ''}
            onChange={(e) => patch('arrivalTime', e.target.value)}
            className="tabular-time w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-semibold text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      {computedDuration != null && (
        <label className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#f2f0fb] px-2.5 py-1.5 text-[10px] font-bold text-[#4a4894]">
          <input
            type="checkbox"
            checked={syncDuration}
            onChange={(e) => setSyncDuration(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#6e7be2]"
          />
          <span>移動時間に自動反映（約{formatRouteDuration(computedDuration)}）</span>
        </label>
      )}

      {hasValidArrivalTime && (
        <label className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-50 px-2.5 py-1.5 text-[10px] font-bold text-sky-900">
          <input
            type="checkbox"
            checked={syncArrival}
            onChange={(e) => setSyncArrival(e.target.checked)}
            className="h-3.5 w-3.5 accent-sky-600"
          />
          <span>
            到着時刻（{draft.arrivalTime}）を「{currentCardTitle || '次のスポット'}」の開始時刻に合わせる
          </span>
        </label>
      )}

      {/* Gate / Seat */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>{meta.gateLabel}</span>
          <input
            type="text"
            value={draft.gate || ''}
            maxLength={80}
            onChange={(e) => patch('gate', e.target.value)}
            placeholder={meta.gatePlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>{meta.seatLabel}</span>
          <input
            type="text"
            value={draft.seat || ''}
            maxLength={80}
            onChange={(e) => patch('seat', e.target.value)}
            placeholder={meta.seatPlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      {/* Booking ref & note */}
      <label className="block space-y-0.5 text-[10px] font-bold text-slate-500">
        <span>予約番号 / 確認コード（入力すると自動で予約済）</span>
        <input
          type="text"
          value={draft.bookingRef || ''}
          maxLength={80}
          onChange={(e) => handleBookingRefChange(e.target.value)}
          placeholder="例: ABC123 / EX予約番号"
          className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
        />
      </label>

      <label className="block space-y-0.5 text-[10px] font-bold text-slate-500">
        <span>乗換・搭乗メモ</span>
        <textarea
          rows={2}
          value={draft.note || ''}
          maxLength={200}
          onChange={(e) => patch('note', e.target.value)}
          placeholder="例: 保安検査は20分前通過、2階北口で合流"
          className="w-full resize-none rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
        />
      </label>

      {/* Actions */}
      <div className="flex items-center justify-between gap-1.5 pt-1">
        {(isExisting || Boolean(initialTransit)) && onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-2.5 py-1.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100"
          >
            <Trash2 className="h-3 w-3" />
            便を削除
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold text-slate-600 hover:bg-slate-200"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1 rounded-xl bg-[#6e7be2] px-3 py-1.5 text-[10px] font-bold text-white shadow-sm hover:bg-[#5c6ad8]"
          >
            <Check className="h-3 w-3" />
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

export function TransitLegConnector({
  index,
  card,
  previousCard,
  computedLeg,
  onChangeTravel,
  onChangeTransit,
}: {
  index: number;
  card: TripCard;
  previousCard?: TripCard;
  computedLeg?: RouteLegResult;
  onChangeTravel: (minutes: number | undefined) => void;
  onChangeTransit: (
    transit: CardTransit | undefined,
    syncedTravelMinutes?: number,
    syncedArrivalTime?: string
  ) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [seedTransit, setSeedTransit] = useState<CardTransit | undefined>(undefined);

  if (index === 0 && !card.transit && !editing) {
    return null;
  }

  const meta = card.transit ? TRANSIT_MODE_META[card.transit.mode] : null;
  const suggestedTransit = !card.transit ? suggestContextualTransit(previousCard, card) : undefined;
  const suggestedMeta = suggestedTransit ? TRANSIT_MODE_META[suggestedTransit.mode] : null;

  return (
    <div className="my-1.5 ml-[22px] space-y-1.5 border-l-2 border-dashed border-slate-200 pl-3 py-0.5">
      {/* Compact travel bar (shown between spots) */}
      {index > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Clock className="h-3 w-3 shrink-0 text-slate-300" />
          <label className="inline-flex items-center gap-1 rounded-full bg-slate-100/90 px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200/70">
            <span>移動</span>
            <input
              type="number"
              min={0}
              max={1440}
              value={card.travelMinutesFromPrevious ?? ''}
              placeholder="—"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const raw = e.target.value;
                onChangeTravel(raw === '' ? undefined : Math.max(0, Math.min(1440, Number(raw))));
              }}
              className="w-9 bg-transparent text-center font-semibold text-slate-700 focus:outline-none"
            />
            <span>分</span>
          </label>
          {computedLeg && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChangeTravel(computedLeg.durationMinutes);
              }}
              className="tabular-time inline-flex items-center gap-1 rounded-full bg-[#edeafd] px-2 py-0.5 text-[10px] font-bold text-[#5452a3] transition hover:bg-[#e1dcfa]"
              title="クリックして実測時間を反映"
            >
              <Route className="h-2.5 w-2.5" />
              {formatRouteDuration(computedLeg.durationMinutes)}
              {computedLeg.distanceMeters > 0 ? ` · ${formatRouteDistance(computedLeg.distanceMeters)}` : ''}
            </button>
          )}
          {suggestedTransit && suggestedMeta ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSeedTransit(suggestedTransit);
                setEditing(true);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 transition ${suggestedMeta.chipClass}`}
              title={`${previousCard?.title || '前スポット'} → ${card.title || '次スポット'} の${suggestedMeta.label}便を登録`}
            >
              <TransitModeIcon mode={suggestedTransit.mode} className="h-2.5 w-2.5" />
              <span>{suggestedMeta.label}便を追加</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSeedTransit(undefined);
                setEditing((v) => !v);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 transition ${
                card.transit && meta
                  ? meta.chipClass
                  : 'bg-white/90 text-slate-500 ring-slate-200/80 hover:bg-[#f2f0fb] hover:text-[#5452a3]'
              }`}
            >
              {card.transit && meta ? (
                <>
                  <TransitModeIcon mode={card.transit.mode} className="h-2.5 w-2.5" />
                  <span>{meta.label}便</span>
                </>
              ) : (
                <>
                  <Plus className="h-2.5 w-2.5" />
                  <span>便</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Existing ticket card */}
      {card.transit && !editing && (
        <TransitTicketCard
          transit={card.transit}
          onEdit={() => {
            setSeedTransit(undefined);
            setEditing(true);
          }}
          onDelete={() => onChangeTransit(undefined)}
        />
      )}

      {/* Inline editor */}
      {editing && (
        <TransitEditorForm
          initialTransit={card.transit}
          seedTransit={seedTransit}
          isExisting={Boolean(card.transit)}
          hasExistingTravelMinutes={Boolean(card.travelMinutesFromPrevious)}
          previousCardTitle={previousCard?.title}
          currentCardTitle={card.title}
          onSave={(transit, syncedMinutes, syncedArrivalTime) => {
            onChangeTransit(transit, syncedMinutes, syncedArrivalTime);
            setSeedTransit(undefined);
            setEditing(false);
          }}
          onCancel={() => {
            setSeedTransit(undefined);
            setEditing(false);
          }}
          onDelete={() => {
            onChangeTransit(undefined);
            setSeedTransit(undefined);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}
