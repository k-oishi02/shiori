import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bus,
  Car,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Footprints,
  Loader2,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Route,
  Search,
  Ship,
  Sparkles,
  Ticket,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import {
  TRANSIT_MODE_LIST,
  TRANSIT_MODE_META,
  type CardTransit,
  type GeoPoint,
  type ReservationStatus,
  type TransitMode,
  type TripCard,
} from '../types/trip';
import {
  buildGoogleMapsTransitUrl,
  formatRouteDistance,
  formatRouteDuration,
  searchLegRoutes,
  searchTransitWithGemini,
  type LegRouteCandidate,
  type RouteLegResult,
  type RoutePreviewPayload,
} from '../lib/googleRoutes';
import {
  cleanTransit,
  computeTransitDurationMinutes,
  formatMinute,
  parseTimeRange,
  resolveTransitBookingStatus,
  suggestContextualTransit,
} from '../lib/tripSchema';
import {
  buildFlightLookupUrl,
  formatMatchedAirlineLabel,
  resolveCarrierAppLink,
  suggestAirportTerminals,
} from '../lib/airportTerminals';
import { GEMINI_API_KEY_STORAGE, parseTransitPasteText } from '../lib/smartExtract';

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
  const carrierApp = resolveCarrierAppLink(transit);
  const [copiedRef, setCopiedRef] = useState(false);
  const hasRoute = Boolean(
    transit.departure || transit.arrival || transit.departureTime || transit.arrivalTime
  );
  const details = [
    transit.gate ? `${meta.gateLabel}: ${transit.gate}` : '',
    transit.arrivalGate ? `${meta.arrivalGateLabel}: ${transit.arrivalGate}` : '',
    transit.seat ? `${meta.seatLabel}: ${transit.seat}` : '',
    transit.bookingRef ? `予約番号: ${transit.bookingRef}` : '',
  ].filter(Boolean);

  const handleCopyRef = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!transit.bookingRef) return;
    navigator.clipboard?.writeText(transit.bookingRef).then(() => {
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1600);
    }).catch(() => {});
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onEdit();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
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
          {transit.mode === 'AIRPLANE' && transit.serviceName && (
            <a
              href={buildFlightLookupUrl(transit.serviceName, transit.carrier)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="rounded-lg p-1 text-sky-600 transition hover:bg-white/70 hover:text-sky-800"
              title="Googleで便名・運航状況を確認"
              aria-label="Googleで便名・運航状況を確認"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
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

      {/* Action Pills: Copy Ref / Direct Booking URL / Carrier App */}
      {(transit.bookingRef || transit.bookingUrl || carrierApp) && (
        <div className="mt-1.5 flex flex-wrap gap-1 border-t border-dashed border-slate-300/60 pt-1.5">
          {transit.bookingRef && (
            <button
              type="button"
              onClick={handleCopyRef}
              className="inline-flex items-center gap-1 rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-white"
              title="予約番号をコピー"
            >
              {copiedRef ? <Check className="h-2.5 w-2.5 text-emerald-600" /> : <Copy className="h-2.5 w-2.5" />}
              <span>{copiedRef ? 'コピー済' : '番号コピー'}</span>
            </button>
          )}
          {transit.bookingUrl && (
            <a
              href={transit.bookingUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 transition ${meta.chipClass}`}
            >
              <span>チケット</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          )}
          {carrierApp && (
            <a
              href={carrierApp.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 transition ${
                transit.bookingUrl
                  ? 'bg-white/85 text-slate-700 ring-slate-200/80 hover:bg-white'
                  : meta.chipClass
              }`}
            >
              <span>{carrierApp.label}</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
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
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  useEffect(() => {
    setDraft(resolveInit());
    setSyncArrival(false);
    setPasteOpen(false);
    setPasteText('');
  }, [initialTransit, seedTransit]);

  useEffect(() => {
    setSyncDuration(!hasExistingTravelMinutes);
  }, [hasExistingTravelMinutes]);

  const meta = TRANSIT_MODE_META[draft.mode];
  const computedDuration = computeTransitDurationMinutes(
    draft.departureTime,
    draft.arrivalTime
  );
  const currentBookingStatus = resolveTransitBookingStatus(draft);
  const hasValidArrivalTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.arrivalTime || '');

  const terminalHint =
    draft.mode === 'AIRPLANE'
      ? suggestAirportTerminals({
          departure: draft.departure || previousCardTitle,
          arrival: draft.arrival || currentCardTitle,
          carrier: draft.carrier,
          serviceName: draft.serviceName,
        })
      : null;

  const patch = <K extends keyof CardTransit>(key: K, value: CardTransit[K]) => {
    setDraft((prev) => {
      const next: CardTransit = { ...prev, [key]: value };
      if ((key === 'mode' || key === 'departure' || key === 'arrival') && prev[key] !== value) {
        next.routeSteps = undefined;
      }
      return next;
    });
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

  const handleApplyTerminalHint = () => {
    if (!terminalHint) return;
    setDraft((prev) => ({
      ...prev,
      ...(!prev.carrier?.trim() && terminalHint.carrierLabel ? { carrier: terminalHint.carrierLabel } : {}),
      ...(!prev.departure?.trim() && (terminalHint.departureLabel || previousCardTitle)
        ? { departure: terminalHint.departureLabel || previousCardTitle }
        : {}),
      ...(!prev.arrival?.trim() && (terminalHint.arrivalLabel || currentCardTitle)
        ? { arrival: terminalHint.arrivalLabel || currentCardTitle }
        : {}),
      ...(terminalHint.departureTerminal ? { gate: terminalHint.departureTerminal } : {}),
      ...(terminalHint.arrivalTerminal ? { arrivalGate: terminalHint.arrivalTerminal } : {}),
      ...(!prev.note?.trim() && terminalHint.note ? { note: terminalHint.note } : {}),
    }));
  };

  const handleApplyPaste = () => {
    if (!pasteText.trim()) return;
    const parsed = parseTransitPasteText(pasteText);
    setDraft((prev) => ({
      ...prev,
      ...(parsed.mode ? { mode: parsed.mode } : {}),
      ...(parsed.serviceName ? { serviceName: parsed.serviceName } : {}),
      ...(parsed.carrier ? { carrier: parsed.carrier } : {}),
      ...(parsed.departure ? { departure: parsed.departure } : {}),
      ...(parsed.arrival ? { arrival: parsed.arrival } : {}),
      ...(parsed.departureTime ? { departureTime: parsed.departureTime } : {}),
      ...(parsed.arrivalTime ? { arrivalTime: parsed.arrivalTime } : {}),
      ...(parsed.gate ? { gate: parsed.gate } : {}),
      ...(parsed.arrivalGate ? { arrivalGate: parsed.arrivalGate } : {}),
      ...(parsed.seat ? { seat: parsed.seat } : {}),
      ...(parsed.bookingRef ? { bookingRef: parsed.bookingRef } : {}),
      ...(parsed.bookingUrl ? { bookingUrl: parsed.bookingUrl } : {}),
      ...(parsed.bookingStatus ? { bookingStatus: parsed.bookingStatus } : {}),
      ...(!prev.note?.trim() && parsed.note ? { note: parsed.note } : {}),
      routeSteps: undefined,
    }));
    setPasteText('');
    setPasteOpen(false);
  };

  const flightLookupUrl =
    draft.mode === 'AIRPLANE' && draft.serviceName?.trim()
      ? buildFlightLookupUrl(draft.serviceName, draft.carrier)
      : '';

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

      {/* Smart Paste Toggle */}
      <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/45 overflow-hidden">
        <button
          type="button"
          onClick={() => setPasteOpen((v) => !v)}
          className="flex w-full items-center justify-between px-2.5 py-1.5 text-[10px] font-bold text-[#4a4894] hover:bg-indigo-50/80"
        >
          <span className="inline-flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-[#6e7be2]" />
            予約メール・テキストから自動入力
          </span>
          <span className="text-[9.5px] text-slate-400">{pasteOpen ? '閉じる' : '開く'}</span>
        </button>
        {pasteOpen && (
          <div className="space-y-1.5 border-t border-indigo-200/60 p-2">
            <textarea
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="JAL/ANA/Jetstar/新幹線/バスの予約メールをそのまま貼付…"
              className="w-full resize-none rounded-lg bg-white p-2 text-[10.5px] text-slate-800 ring-1 ring-indigo-200/80 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
            />
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handleApplyPaste}
              className="w-full rounded-lg bg-[#6e7be2] py-1.5 text-[10px] font-bold text-white transition hover:bg-[#5c6ad8] disabled:opacity-45"
            >
              テキストから自動入力
            </button>
          </div>
        )}
      </div>

      {/* Service & Carrier */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span className="flex items-center justify-between gap-1">
            <span>便名・列車名</span>
            {flightLookupUrl && (
              <a
                href={flightLookupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-semibold text-sky-600 hover:underline"
                title="Googleで運航状況・時刻を検索"
              >
                Google確認
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </span>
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

      {/* Airport Terminal Auto-Fill Helper */}
      {terminalHint && (
        <div className="space-y-1.5 rounded-xl border border-sky-200/90 bg-sky-50/85 p-2.5 text-[10px] text-sky-950">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5 leading-relaxed">
              <div className="font-bold text-sky-800">
                <Sparkles className="mr-1 inline h-3 w-3 text-sky-600" />
                ターミナル候補
                {terminalHint.matchedAirline
                  ? `（${formatMatchedAirlineLabel(terminalHint.matchedAirline)}）`
                  : ''}
              </div>
              {terminalHint.departureTerminal && (
                <div>出発: <strong>{terminalHint.departureTerminal}</strong></div>
              )}
              {terminalHint.arrivalTerminal && (
                <div>到着: <strong>{terminalHint.arrivalTerminal}</strong></div>
              )}
              {terminalHint.note && (
                <div className="text-[9.5px] text-sky-800/90">{terminalHint.note}</div>
              )}
            </div>
            <button
              type="button"
              onClick={handleApplyTerminalHint}
              className="shrink-0 rounded-lg bg-sky-600 px-2 py-1 text-[10px] font-bold text-white shadow-sm transition hover:bg-sky-700"
            >
              便情報をまとめて自動補完
            </button>
          </div>
        </div>
      )}

      {/* Departure / Arrival Gates & Terminals */}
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
          <span>{meta.arrivalGateLabel}</span>
          <input
            type="text"
            value={draft.arrivalGate || ''}
            maxLength={80}
            onChange={(e) => patch('arrivalGate', e.target.value)}
            placeholder={meta.arrivalGatePlaceholder}
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      {/* Seat / Booking ref */}
      <div className="grid grid-cols-2 gap-1.5">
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
        <label className="space-y-0.5 text-[10px] font-bold text-slate-500">
          <span>予約番号（入力で自動予約済）</span>
          <input
            type="text"
            value={draft.bookingRef || ''}
            maxLength={80}
            onChange={(e) => handleBookingRefChange(e.target.value)}
            placeholder="例: ABC123"
            className="w-full rounded-lg bg-slate-50/70 px-2 py-1.5 text-[11px] font-medium text-slate-800 ring-1 ring-slate-200 focus:bg-white focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
          />
        </label>
      </div>

      <label className="block space-y-0.5 text-[10px] font-bold text-slate-500">
        <span>予約確認 / eチケット URL（https://）</span>
        <input
          type="url"
          value={draft.bookingUrl || ''}
          maxLength={2000}
          onChange={(e) => {
            const val = e.target.value;
            setDraft((prev) => {
              const next: CardTransit = { ...prev, bookingUrl: val };
              if (!prev.bookingUrl?.trim() && /^https:\/\//.test(val.trim()) && resolveTransitBookingStatus(prev) !== 'booked') {
                next.bookingStatus = 'booked';
              }
              return next;
            });
          }}
          placeholder="https://...（アプリ・マイページ・eチケット直リンク）"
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
  originPoint,
  destinationPoint,
  activeDayDate,
  googleReady,
  computedLeg,
  pickerOpen,
  onTogglePicker,
  onPreviewRoute,
  onChangeTravel,
  onChangeTransit,
}: {
  index: number;
  card: TripCard;
  previousCard?: TripCard;
  originPoint?: GeoPoint;
  destinationPoint?: GeoPoint;
  activeDayDate?: string;
  googleReady?: boolean;
  computedLeg?: RouteLegResult;
  pickerOpen: boolean;
  onTogglePicker: (open: boolean) => void;
  onPreviewRoute?: (preview: RoutePreviewPayload | null) => void;
  onChangeTravel: (minutes: number | undefined) => void;
  onChangeTransit: (
    transit: CardTransit | undefined,
    syncedTravelMinutes?: number,
    syncedArrivalTime?: string
  ) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [seedTransit, setSeedTransit] = useState<CardTransit | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<LegRouteCandidate[]>([]);
  const [aiCandidates, setAiCandidates] = useState<LegRouteCandidate[]>([]);
  const [aiSearching, setAiSearching] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [previewedCandId, setPreviewedCandId] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const aiSearchSeqRef = useRef(0);
  const pickerOpenRef = useRef(pickerOpen);
  pickerOpenRef.current = pickerOpen;
  const legKey = `${previousCard?.cardId || ''}|${card.cardId}`;
  const prevLegKeyRef = useRef(legKey);
  const [geminiKeyOpen, setGeminiKeyOpen] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState(() => {
    try {
      return localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
    } catch {
      return '';
    }
  });

  const focusCardIds = [previousCard?.cardId, card.cardId].filter(
    (id): id is string => Boolean(id)
  );
  const allCandidates = [...aiCandidates, ...candidates];

  const getFareLabel = (cand: LegRouteCandidate): string => {
    if (cand.fareText) return cand.fareText;
    if (typeof cand.fareYen === 'number') {
      return cand.fareYen === 0 ? '無料' : `約${cand.fareYen.toLocaleString('ja-JP')}円`;
    }
    return '運賃目安なし';
  };

  const getTransferLabel = (cand: LegRouteCandidate): string | null => {
    if (cand.transferCount === 0) return '直通';
    if (typeof cand.transferCount === 'number' && cand.transferCount > 0) {
      return `乗換${cand.transferCount}回`;
    }
    return null;
  };

  const buildLegFocusOnlyPreview = (): RoutePreviewPayload | null => {
    if (focusCardIds.length < 2) return null;
    return {
      path: [],
      color: '#6e7be2',
      dashed: true,
      label: `${previousCard?.title || '出発'} → ${card.title || '到着'}`,
      meta: '経路を検索中…',
      focusCardIds,
    };
  };

  const buildCandidatePreview = (cand: LegRouteCandidate): RoutePreviewPayload | null => {
    const modeColorMap: Record<TransitMode, string> = {
      TRAIN: '#6e7be2',
      AIRPLANE: '#6e7be2',
      BUS: '#f59e0b',
      FERRY: '#0ea5e9',
      DRIVE: '#10b981',
      WALK: '#64748b',
    };
    const fallbackPath =
      originPoint && destinationPoint
        ? [
            { lat: originPoint.lat, lng: originPoint.lng },
            { lat: destinationPoint.lat, lng: destinationPoint.lng },
          ]
        : [];
    const path = cand.path && cand.path.length >= 2 ? cand.path : fallbackPath;
    if (path.length < 2) return null;
    const stops = (cand.viaStops || []).filter(
      (s): s is { name: string; lat: number; lng: number } => s.lat != null && s.lng != null
    );
    const metaParts: string[] = [`約${formatRouteDuration(cand.durationMinutes)}`];
    if (cand.distanceMeters > 0) metaParts.push(formatRouteDistance(cand.distanceMeters));
    if (cand.fareText || cand.fareYen !== undefined) metaParts.push(getFareLabel(cand));
    const trLabel = getTransferLabel(cand);
    if (trLabel) metaParts.push(trLabel);

    return {
      path,
      color: modeColorMap[cand.mode],
      dashed: Boolean(cand.isAiEstimate || cand.mode === 'WALK'),
      label: cand.label,
      meta: metaParts.join(' · '),
      ...(stops.length > 0 ? { stops } : {}),
      ...(focusCardIds.length > 0 ? { focusCardIds } : {}),
    };
  };

  const triggerPreview = (cand: LegRouteCandidate) => {
    const preview = buildCandidatePreview(cand);
    setPreviewedCandId(preview ? cand.id : null);
    onPreviewRoute?.(preview ?? buildLegFocusOnlyPreview());
  };

  const clearPreview = () => {
    setPreviewedCandId(null);
    onPreviewRoute?.(null);
  };

  useEffect(() => {
    if (prevLegKeyRef.current !== legKey) {
      prevLegKeyRef.current = legKey;
      searchSeqRef.current += 1;
      aiSearchSeqRef.current += 1;
      setCandidates([]);
      setAiCandidates([]);
      setSearchError(null);
      setAiError(null);
      setPreviewedCandId(null);
      setSearching(false);
      setAiSearching(false);
      if (pickerOpen) {
        clearPreview();
        onTogglePicker(false);
      }
    }
    if ((index === 0 || !previousCard) && pickerOpen) {
      clearPreview();
      onTogglePicker(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legKey, index, previousCard, pickerOpen, onTogglePicker]);

  useEffect(() => {
    if (pickerOpen) {
      onPreviewRoute?.(buildLegFocusOnlyPreview());
    } else {
      setPreviewedCandId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, onPreviewRoute]);

  useEffect(() => {
    if (pickerOpen && allCandidates.length > 0 && !previewedCandId) {
      triggerPreview(allCandidates[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, allCandidates.length, previewedCandId]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setEditing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  useEffect(() => {
    return () => {
      if (pickerOpenRef.current) {
        onPreviewRoute?.(null);
      }
    };
  }, [onPreviewRoute]);

  if (index === 0 && !card.transit && !editing) {
    return null;
  }

  const meta = card.transit ? TRANSIT_MODE_META[card.transit.mode] : null;
  const suggestedTransit = !card.transit ? suggestContextualTransit(previousCard, card) : undefined;
  const suggestedMeta = suggestedTransit ? TRANSIT_MODE_META[suggestedTransit.mode] : null;
  const canSearchRoutes = Boolean(index > 0 && googleReady && originPoint && destinationPoint);
  const fastestMinutes =
    allCandidates.length >= 2
      ? Math.min(...allCandidates.map((c) => c.durationMinutes))
      : null;
  const paidFares = allCandidates
    .map((c) => c.fareYen)
    .filter((f): f is number => typeof f === 'number' && f > 0);
  const cheapestTransitFare = paidFares.length >= 2 ? Math.min(...paidFares) : null;
  const hasAnyPublicTransit = allCandidates.some(
    (c) => c.mode === 'TRAIN' || c.mode === 'BUS' || c.mode === 'FERRY'
  );
  const mapsTransitUrl = buildGoogleMapsTransitUrl({
    origin: originPoint,
    destination: destinationPoint,
    originName: previousCard?.title,
    destinationName: card.title,
  });

  const runGeminiTransitSearch = async (apiKey: string) => {
    const cleanKey = apiKey.trim();
    if (!cleanKey) return;
    const seq = ++aiSearchSeqRef.current;
    setAiSearching(true);
    setAiError(null);
    try {
      const res = await searchTransitWithGemini({
        originName: previousCard?.title || '',
        destinationName: card.title || '',
        apiKey: cleanKey,
        origin: originPoint,
        destination: destinationPoint,
      });
      if (aiSearchSeqRef.current !== seq || !pickerOpenRef.current) return;
      setAiCandidates(res.candidates);
      setAiError(res.error);
    } finally {
      if (aiSearchSeqRef.current === seq) {
        setAiSearching(false);
      }
    }
  };

  const handleToggleSearch = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pickerOpen) {
      searchSeqRef.current += 1;
      aiSearchSeqRef.current += 1;
      setSearching(false);
      setAiSearching(false);
      clearPreview();
      onTogglePicker(false);
      return;
    }
    if (!originPoint || !destinationPoint) return;
    const seq = ++searchSeqRef.current;
    aiSearchSeqRef.current += 1;
    setEditing(false);
    setAiSearching(false);
    setCandidates([]);
    setAiCandidates([]);
    setAiError(null);
    setPreviewedCandId(null);
    onTogglePicker(true);
    setSearching(true);
    setSearchError(null);
    const prevRange = previousCard?.time ? parseTimeRange(previousCard.time) : null;
    const departureTimeHHMM = prevRange ? formatMinute(prevRange.end) : undefined;
    try {
      const res = await searchLegRoutes({
        origin: originPoint,
        destination: destinationPoint,
        originName: previousCard?.title,
        destinationName: card.title,
        tripDate: activeDayDate,
        departureTimeHHMM,
      });
      if (searchSeqRef.current !== seq || !pickerOpenRef.current) return;
      setCandidates(res.candidates);
      setSearchError(res.error);
      const hasGoogleTransit = res.candidates.some(
        (c) => c.mode === 'TRAIN' || c.mode === 'BUS' || c.mode === 'FERRY'
      );
      if (!hasGoogleTransit) {
        let savedKey = '';
        try {
          savedKey = localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
        } catch {
          savedKey = '';
        }
        if (savedKey.trim()) {
          setGeminiKeyInput(savedKey.trim());
          void runGeminiTransitSearch(savedKey);
        }
      }
    } finally {
      if (searchSeqRef.current === seq) {
        setSearching(false);
      }
    }
  };

  return (
    <div className="my-1.5 ml-[22px] space-y-1.5 border-l-2 border-dashed border-slate-200 pl-3 py-0.5">
      {/* Compact travel bar (shown between spots) */}
      {index > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Clock className="h-3 w-3 shrink-0 text-slate-300" />
          <label className="inline-flex items-center gap-0.5 rounded-full bg-slate-100/90 px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200/70">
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
              className="tabular-time w-7 bg-transparent text-center font-semibold text-slate-700 [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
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
          {canSearchRoutes && (
            <button
              type="button"
              onClick={(e) => void handleToggleSearch(e)}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 transition ${
                pickerOpen
                  ? 'bg-[#6e7be2] text-white ring-[#6e7be2]'
                  : 'bg-[#f2f0fb] text-[#5452a3] ring-[#d8d3f6] hover:bg-[#e7e3f9]'
              }`}
              title="Google Routes APIで電車・バス・車・徒歩ルートを検索"
            >
              <Search className="h-2.5 w-2.5" />
              <span>ルート検索</span>
            </button>
          )}
          {suggestedTransit && suggestedMeta ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                clearPreview();
                onTogglePicker(false);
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
                clearPreview();
                onTogglePicker(false);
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

      {/* Route Candidates Picker */}
      {pickerOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="space-y-1.5 rounded-2xl border border-[#d8d3f6] bg-white/95 p-2.5 shadow-md"
        >
          <div className="flex items-center justify-between px-0.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#4a4894]">
              <Search className="h-3 w-3" />
              経路候補（ホバーで地図表示・クリックで反映）
            </span>
            <button
              type="button"
              onClick={() => {
                searchSeqRef.current += 1;
                aiSearchSeqRef.current += 1;
                setSearching(false);
                setAiSearching(false);
                clearPreview();
                onTogglePicker(false);
              }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="閉じる"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {searching ? (
            <div className="flex items-center gap-2 py-3 text-[11px] font-medium text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6e7be2]" />
              Google Routes API で経路を検索中…
            </div>
          ) : searchError && allCandidates.length === 0 && !aiSearching ? (
            <div className="rounded-xl bg-amber-50 px-2.5 py-2 text-[10px] font-medium text-amber-900 ring-1 ring-amber-200/80">
              {searchError}
            </div>
          ) : (
            <div className="space-y-1.5">
              {aiSearching && (
                <div className="flex items-center gap-2 rounded-xl bg-indigo-50/70 px-2.5 py-2 text-[10.5px] font-medium text-[#4a4894] ring-1 ring-indigo-200/70">
                  <Loader2 className="h-3 w-3 animate-spin text-[#6e7be2]" />
                  ✨ 電車・バス候補をAI検索中…
                </div>
              )}

              <div className="space-y-1.5">
              {allCandidates.map((cand) => {
                const cMeta = TRANSIT_MODE_META[cand.mode];
                const isFastest =
                  fastestMinutes !== null && cand.durationMinutes === fastestMinutes;
                const isCheapest =
                  cheapestTransitFare !== null &&
                  typeof cand.fareYen === 'number' &&
                  cand.fareYen > 0 &&
                  cand.fareYen === cheapestTransitFare;
                const fareLabel = getFareLabel(cand);
                const transferLabel = getTransferLabel(cand);
                const isPreviewed = previewedCandId === cand.id;
                const hasFare = Boolean(cand.fareText || cand.fareYen !== undefined);

                return (
                  <button
                    key={cand.id}
                    type="button"
                    onMouseEnter={() => triggerPreview(cand)}
                    onFocus={() => triggerPreview(cand)}
                    onClick={() => {
                      onChangeTransit(cand.transit, cand.durationMinutes);
                      clearPreview();
                      onTogglePicker(false);
                    }}
                    className={`flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition hover:brightness-97 ${cMeta.cardClass} ${
                      isPreviewed ? 'ring-2 ring-[#6e7be2]/60 shadow-sm' : ''
                    }`}
                  >
                    <span className={`mt-0.5 inline-flex shrink-0 rounded-full p-1 ${cMeta.badgeClass}`}>
                      <TransitModeIcon mode={cand.mode} className="h-3 w-3" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-[11px] font-bold text-slate-800">
                          <span className="truncate">{cand.label}</span>
                          {isFastest && (
                            <span className="shrink-0 rounded-full bg-sky-100 px-1.5 py-0.5 text-[8.5px] font-bold text-sky-700 ring-1 ring-sky-200/80">
                              最速
                            </span>
                          )}
                          {isCheapest && (
                            <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[8.5px] font-bold text-emerald-700 ring-1 ring-emerald-200/80">
                              最安
                            </span>
                          )}
                          {cand.highlight && (
                            <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-0.5 text-[8.5px] font-bold text-violet-700 ring-1 ring-violet-200/80">
                              {cand.highlight}
                            </span>
                          )}
                          {cand.isAiEstimate && (
                            <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[8.5px] font-bold text-[#4a4894]">
                              AI目安
                            </span>
                          )}
                        </span>
                        {isPreviewed && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#eef0fc] px-1.5 py-0.5 text-[8.5px] font-bold text-[#4a4894]">
                            <MapPin className="h-2.5 w-2.5" />
                            地図表示中
                          </span>
                        )}
                      </div>

                      {/* Structured 3-chip comparison row */}
                      <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
                        <span className="tabular-time inline-flex items-center gap-0.5 rounded-md bg-white/80 px-1.5 py-0.5 font-bold text-slate-700 ring-1 ring-slate-200/70">
                          約{formatRouteDuration(cand.durationMinutes)}
                          {cand.distanceMeters > 0 && (
                            <span className="font-medium text-slate-500">
                              ・{formatRouteDistance(cand.distanceMeters)}
                            </span>
                          )}
                        </span>
                        <span
                          className={`tabular-time inline-flex items-center rounded-md px-1.5 py-0.5 font-bold ring-1 ${
                            hasFare
                              ? 'bg-emerald-50/90 text-emerald-800 ring-emerald-200/70'
                              : 'bg-white/70 font-medium text-slate-400 ring-slate-200/70'
                          }`}
                        >
                          {fareLabel}
                        </span>
                        {transferLabel && (
                          <span className="inline-flex items-center rounded-md bg-white/80 px-1.5 py-0.5 font-bold text-slate-700 ring-1 ring-slate-200/70">
                            {transferLabel}
                          </span>
                        )}
                        {cand.departureTime && cand.arrivalTime && (
                          <span className="tabular-time inline-flex items-center rounded-md bg-white/80 px-1.5 py-0.5 font-medium text-slate-600 ring-1 ring-slate-200/70">
                            {cand.departureTime}→{cand.arrivalTime}
                          </span>
                        )}
                      </div>

                      {cand.viaStops && cand.viaStops.length > 0 && (
                        <div className="truncate text-[9.5px] font-medium text-slate-600">
                          経由: {cand.viaStops.map((s) => s.name).join(' → ')}
                        </div>
                      )}
                      {(cand.departure || cand.arrival) && (
                        <div className="truncate text-[9.5px] text-slate-500">
                          {cand.departure || '出発'} → {cand.arrival || '到着'}
                        </div>
                      )}
                      {cand.note && (
                        <div className="line-clamp-1 text-[9.5px] text-slate-500">
                          {cand.note}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
              </div>

              {!aiSearching && !hasAnyPublicTransit && (
                <div className="space-y-1.5 rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200/80">
                  {aiError && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[10px] text-amber-900 ring-1 ring-amber-200/70">
                      <span className="min-w-0 flex-1">{aiError}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        {geminiKeyInput.trim() && (
                          <button
                            type="button"
                            onClick={() => void runGeminiTransitSearch(geminiKeyInput)}
                            className="rounded bg-white px-1.5 py-0.5 font-bold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100"
                          >
                            再試行
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setGeminiKeyOpen(true)}
                          className="rounded bg-white px-1.5 py-0.5 font-bold text-[#4a4894] ring-1 ring-[#c9c3f0] hover:bg-[#f2f0fb]"
                        >
                          キーを変更
                        </button>
                      </div>
                    </div>
                  )}
                  {!geminiKeyInput.trim() ? (
                    <button
                      type="button"
                      onClick={() => setGeminiKeyOpen((v) => !v)}
                      className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#f2f0fb] py-1.5 text-[10px] font-bold text-[#4a4894] ring-1 ring-[#d8d3f6] hover:bg-[#e7e3f9]"
                    >
                      <Sparkles className="h-3 w-3" />
                      AIで電車・バス候補を表示（Gemini APIキー設定）
                    </button>
                  ) : (
                    !aiError && (
                      <button
                        type="button"
                        onClick={() => void runGeminiTransitSearch(geminiKeyInput)}
                        className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#f2f0fb] py-1.5 text-[10px] font-bold text-[#4a4894] ring-1 ring-[#d8d3f6] hover:bg-[#e7e3f9]"
                      >
                        <Sparkles className="h-3 w-3" />
                        AIで電車・バス候補を調べる
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          )}

          {/* Always-accessible inline Gemini API key editor / clearer */}
          {geminiKeyOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = geminiKeyInput.trim();
                if (!trimmed) return;
                try {
                  localStorage.setItem(GEMINI_API_KEY_STORAGE, trimmed);
                } catch {
                  // ignore storage quota errors
                }
                setGeminiKeyOpen(false);
                void runGeminiTransitSearch(trimmed);
              }}
              className="flex flex-wrap items-center gap-1 rounded-xl bg-[#f5f3fd] p-2 ring-1 ring-[#d8d3f6]"
            >
              <input
                type="password"
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder="AIza... / AQ...."
                autoComplete="off"
                className="min-w-[120px] flex-1 rounded-lg bg-white px-2 py-1 text-[10.5px] ring-1 ring-slate-200 focus:ring-2 focus:ring-[#6e7be2]/40 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!geminiKeyInput.trim()}
                className="shrink-0 rounded-lg bg-[#6e7be2] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
              >
                保存して検索
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem(GEMINI_API_KEY_STORAGE);
                  } catch {
                    // ignore storage errors
                  }
                  aiSearchSeqRef.current += 1;
                  setAiSearching(false);
                  setGeminiKeyInput('');
                  setAiCandidates([]);
                  setAiError(null);
                  setGeminiKeyOpen(false);
                }}
                className="shrink-0 rounded-lg bg-white px-2 py-1 text-[10px] font-bold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50"
              >
                削除
              </button>
            </form>
          )}

          {/* Footer: Google Maps public transit link & explanation */}
          <div className="space-y-1 border-t border-slate-100 pt-1.5">
            <a
              href={mapsTransitUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1 rounded-xl bg-slate-100 py-1.5 text-[10px] font-bold text-slate-700 transition hover:bg-slate-200"
            >
              <ExternalLink className="h-3 w-3 text-[#6e7be2]" />
              Googleマップで公共交通・時刻表を見る ↗
            </a>
            <div className="flex items-center justify-between gap-2 px-0.5 text-[9.5px] leading-snug text-slate-400">
              <span>※国内の電車・バスはGoogle API非対応のためAI目安またはGoogleマップで確認できます</span>
              <button
                type="button"
                onClick={() => setGeminiKeyOpen((v) => !v)}
                className="shrink-0 font-semibold text-[#5a58b0] hover:underline"
              >
                {geminiKeyInput.trim() ? 'キー変更' : 'Geminiキー設定'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing ticket card */}
      {card.transit && !editing && (
        <TransitTicketCard
          transit={card.transit}
          onEdit={() => {
            clearPreview();
            onTogglePicker(false);
            setSeedTransit(undefined);
            setEditing(true);
          }}
          onDelete={() => onChangeTransit(undefined)}
        />
      )}

      {/* Inline editor */}
      {editing && (
        <div data-transit-editor="">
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
        </div>
      )}
    </div>
  );
}
