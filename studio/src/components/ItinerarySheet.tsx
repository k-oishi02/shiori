import { useEffect, useState } from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft,
  GripVertical,
  Lock,
  Plus,
  Download,
  Undo2,
  Redo2,
  Palette,
  ArrowRight,
  Trash2,
  Check,
  MapPin,
  Route,
  Lightbulb,
  Heart,
} from 'lucide-react';
import {
  ATMOSPHERE_LIST,
  resolveAtmosphere,
  type AtmosphereId,
  type Candidate,
  type CardTransit,
  type GeoPoint,
  type Planning,
  type RoomSuggestion,
  type Trip,
  type TripCard,
} from '../types/trip';
import type { RouteLegResult, RoutePreviewPayload } from '../lib/googleRoutes';
import { resolveReservationStatus } from '../lib/tripSchema';
import { BookingStatusBadge, TransitLegConnector } from './TransitLegConnector';

interface ItinerarySheetProps {
  trip: Trip;
  planning: Planning;
  activeDayKey: string;
  selectedCardId: string | null;
  geoByCardId: Record<string, GeoPoint>;
  googleReady: boolean;
  routeLegsByToCardId: Record<string, RouteLegResult>;
  openRoutePickerCardId: string | null;
  onChangeOpenRoutePickerCardId: (cardId: string | null) => void;
  onPreviewRoute?: (preview: RoutePreviewPayload | null) => void;
  suggestions: RoomSuggestion[];
  published: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onBackHome: () => void;
  onSelectDay: (dayKey: string) => void;
  onAddDay: () => void;
  onUpdateTripMeta: (patch: Partial<Pick<Trip, 'title' | 'subtitle' | 'startDate' | 'endDate'>>) => void;
  onUpdateDayLabel: (dayKey: string, label: string) => void;
  onUpdateDayDeparture: (dayKey: string, departureTime: string) => void;
  onChangeAtmosphere: (atmosphere: AtmosphereId) => void;
  onSelectCard: (cardId: string) => void;
  onReorderCards: (dayKey: string, nextCards: TripCard[]) => void;
  onUpdateTravelMinutes: (dayKey: string, cardId: string, minutes: number | undefined) => void;
  onUpdateCardTransit: (
    dayKey: string,
    cardId: string,
    transit: CardTransit | undefined,
    syncedTravelMinutes?: number,
    syncedArrivalTime?: string
  ) => void;
  onApplyComputedTravelTimes: () => void;
  onAdoptSuggestion: (s: RoomSuggestion, target: 'day' | 'candidate') => void;
  onDeclineSuggestion: (s: RoomSuggestion) => void;
  onAddSpot: () => void;
  onAddCandidate: (title: string) => void;
  onPromoteCandidate: (candidate: Candidate) => void;
  onDeleteCandidate: (candidateId: string) => void;
  onToggleChecklist: (index: number) => void;
  onAddChecklist: (label: string) => void;
  onDeleteChecklist: (index: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExportJson: () => void;
  mobileView?: 'list' | 'map';
}

type SheetTab = 'timeline' | 'candidates' | 'checklist';

function SortableSpotCard({
  card,
  previousCard,
  originPoint,
  destinationPoint,
  activeDayDate,
  googleReady,
  index,
  selected,
  geocoded,
  pinColor,
  softBorder,
  tintBg,
  computedLeg,
  pickerOpen,
  onTogglePicker,
  onPreviewRoute,
  onSelect,
  onChangeTravel,
  onChangeTransit,
}: {
  card: TripCard;
  previousCard?: TripCard;
  originPoint?: GeoPoint;
  destinationPoint?: GeoPoint;
  activeDayDate?: string;
  googleReady: boolean;
  index: number;
  selected: boolean;
  geocoded: boolean;
  pinColor: string;
  softBorder: string;
  tintBg: string;
  computedLeg?: RouteLegResult;
  pickerOpen: boolean;
  onTogglePicker: (open: boolean) => void;
  onPreviewRoute?: (preview: RoutePreviewPayload | null) => void;
  onSelect: () => void;
  onChangeTravel: (minutes: number | undefined) => void;
  onChangeTransit: (
    transit: CardTransit | undefined,
    syncedTravelMinutes?: number,
    syncedArrivalTime?: string
  ) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.cardId,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.65 : 1,
  };
  const reservationStatus = resolveReservationStatus(card.reservation);

  return (
    <div ref={setNodeRef} style={style}>
      <TransitLegConnector
        index={index}
        card={card}
        previousCard={previousCard}
        originPoint={originPoint}
        destinationPoint={destinationPoint}
        activeDayDate={activeDayDate}
        googleReady={googleReady}
        computedLeg={computedLeg}
        pickerOpen={pickerOpen}
        onTogglePicker={onTogglePicker}
        onPreviewRoute={onPreviewRoute}
        onChangeTravel={onChangeTravel}
        onChangeTransit={onChangeTransit}
      />

      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        style={
          selected
            ? { borderColor: softBorder, background: '#ffffff', boxShadow: `0 8px 24px ${tintBg}` }
            : undefined
        }
        className={`group relative flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 transition ${
          selected
            ? 'ring-2 ring-[#6e7be2]/20'
            : 'border-slate-200/60 bg-white/75 hover:border-[#d5d0f0] hover:bg-white'
        }`}
      >
        <button
          type="button"
          {...attributes}
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          className="mt-1 cursor-grab rounded p-0.5 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600 active:cursor-grabbing"
          aria-label="ドラッグして並び替え"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className="tabular-time inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
                style={{ background: selected ? '#6e7be2' : pinColor }}
              >
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="tabular-time text-[11px] font-semibold text-slate-600">
                {card.time || '時刻未定'}
              </span>
              {card.timeLocked && (
                <Lock className="h-3 w-3 text-amber-600" aria-label="時刻固定" />
              )}
            </div>
            <div className="flex items-center gap-1">
              <BookingStatusBadge status={reservationStatus} />
              {card.badge && (
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-slate-600 uppercase">
                  {card.badge}
                </span>
              )}
              <span
                className={`h-2 w-2 rounded-full ${geocoded ? 'bg-emerald-500' : 'bg-slate-300'}`}
                title={geocoded ? '地図にピン表示中' : '位置未特定'}
              />
            </div>
          </div>

          <div className="mt-1 truncate text-sm font-bold text-slate-900">
            {card.title || '無題のスポット'}
          </div>
          {card.desc && (
            <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{card.desc}</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function ItinerarySheet({
  trip,
  planning,
  activeDayKey,
  selectedCardId,
  geoByCardId,
  googleReady,
  routeLegsByToCardId,
  openRoutePickerCardId,
  onChangeOpenRoutePickerCardId,
  onPreviewRoute,
  suggestions,
  published,
  canUndo,
  canRedo,
  onBackHome,
  onSelectDay,
  onAddDay,
  onUpdateTripMeta,
  onUpdateDayLabel,
  onUpdateDayDeparture,
  onChangeAtmosphere,
  onSelectCard,
  onReorderCards,
  onUpdateTravelMinutes,
  onUpdateCardTransit,
  onApplyComputedTravelTimes,
  onAdoptSuggestion,
  onDeclineSuggestion,
  onAddSpot,
  onAddCandidate,
  onPromoteCandidate,
  onDeleteCandidate,
  onToggleChecklist,
  onAddChecklist,
  onDeleteChecklist,
  onUndo,
  onRedo,
  onExportJson,
  mobileView = 'list',
}: ItinerarySheetProps) {
  const [tab, setTab] = useState<SheetTab>('timeline');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newCandidateTitle, setNewCandidateTitle] = useState('');
  const [newChecklistLabel, setNewChecklistLabel] = useState('');

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const atmosphere = resolveAtmosphere(trip.theme);
  const dayKeys = Object.keys(trip.days || {}).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
  const activeDayDate = (() => {
    const m = String(trip.startDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return undefined;
    const idx = Math.max(0, dayKeys.indexOf(activeDayKey));
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + idx);
    if (Number.isNaN(d.getTime())) return undefined;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const activeCards = trip.days[activeDayKey] || [];
  useEffect(() => {
    if (!openRoutePickerCardId) return;
    if (tab !== 'timeline' || !activeCards.some((c) => c.cardId === openRoutePickerCardId)) {
      onChangeOpenRoutePickerCardId(null);
      onPreviewRoute?.(null);
    }
  }, [tab, activeDayKey, activeCards, openRoutePickerCardId, onChangeOpenRoutePickerCardId, onPreviewRoute]);
  const draftCandidates = (planning.candidates || []).filter((c) => c.status !== 'assigned');
  const openSuggestions = suggestions.filter((s) => s.status === 'open');
  const hasComputedLegs = Object.keys(routeLegsByToCardId).length > 0;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = activeCards.findIndex((c) => c.cardId === active.id);
    const newIndex = activeCards.findIndex((c) => c.cardId === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onReorderCards(activeDayKey, arrayMove(activeCards, oldIndex, newIndex));
  };

  return (
    <aside
      className={`glass-panel fixed top-[72px] bottom-4 left-4 z-20 w-[calc(100vw-2rem)] max-w-[372px] flex-col overflow-hidden rounded-[24px] md:top-4 md:w-[340px] lg:w-[372px] ${
        mobileView === 'map' ? 'hidden md:flex' : 'flex'
      }`}
    >
      {/* Soft Pastel Cover Header */}
      <div
        className="relative shrink-0 p-4 border-b"
        style={{ background: atmosphere.coverGradient, borderColor: atmosphere.softBorder }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold backdrop-blur-md transition hover:brightness-95"
            style={{ background: atmosphere.coverBadgeBg, color: atmosphere.coverInk }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            一覧へ
          </button>

          <div className="flex items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold backdrop-blur-md"
              style={{ background: atmosphere.coverBadgeBg, color: atmosphere.coverInk }}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${published ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              {published ? '公開中' : '下書き'}
            </span>
            <button
              type="button"
              onClick={() => setPaletteOpen((v) => !v)}
              className="flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition hover:brightness-95"
              style={{ background: atmosphere.coverBadgeBg, color: atmosphere.coverInk }}
              title="表紙テーマを変更"
              aria-label="表紙テーマを変更"
            >
              <Palette className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {paletteOpen && (
          <div className="mt-2.5 flex items-center justify-between gap-1.5 rounded-2xl bg-white/75 p-2 backdrop-blur-md ring-1 ring-white/80">
            {ATMOSPHERE_LIST.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeAtmosphere(item.id);
                  setPaletteOpen(false);
                }}
                className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-1 text-[9px] font-semibold transition ${
                  atmosphere.id === item.id ? 'bg-white shadow-sm ring-2 ring-[#6e7be2]/40' : 'hover:bg-white/60'
                }`}
                style={{ color: item.coverInk }}
              >
                <span
                  className="h-4 w-4 rounded-full ring-1 ring-white"
                  style={{ background: item.coverGradient }}
                />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 space-y-1">
          <input
            type="text"
            value={trip.title}
            onChange={(e) => onUpdateTripMeta({ title: e.target.value })}
            placeholder="旅行タイトル"
            className="w-full bg-transparent text-[19px] font-bold leading-snug tracking-tight focus:outline-none focus:ring-2 focus:ring-white/70 rounded-lg px-1 -mx-1"
            style={{ color: atmosphere.coverInk }}
          />
          <input
            type="text"
            value={trip.subtitle}
            onChange={(e) => onUpdateTripMeta({ subtitle: e.target.value })}
            placeholder="サブタイトルを入力…"
            className="w-full bg-transparent text-xs focus:outline-none focus:ring-2 focus:ring-white/60 rounded px-1 -mx-1"
            style={{ color: atmosphere.coverSubInk }}
          />
          <div className="flex items-center gap-1.5 pt-1 text-[11px] font-medium" style={{ color: atmosphere.coverSubInk }}>
            <input
              type="date"
              value={trip.startDate}
              onChange={(e) => onUpdateTripMeta({ startDate: e.target.value })}
              className="tabular-time rounded-lg bg-white/72 px-2 py-0.5 text-[11px] focus:outline-none [color-scheme:light]"
              style={{ color: atmosphere.coverInk }}
            />
            <span>〜</span>
            <input
              type="date"
              value={trip.endDate}
              onChange={(e) => onUpdateTripMeta({ endDate: e.target.value })}
              className="tabular-time rounded-lg bg-white/72 px-2 py-0.5 text-[11px] focus:outline-none [color-scheme:light]"
              style={{ color: atmosphere.coverInk }}
            />
          </div>
        </div>
      </div>

      {/* Sub Navigation */}
      <div className="shrink-0 border-b border-slate-200/70 bg-white/50 px-3 py-2.5">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900/5 p-1">
          {(
            [
              { id: 'timeline', label: '日程' },
              {
              id: 'candidates',
              label: `候補 (${draftCandidates.length + openSuggestions.length})`,
            },
              { id: 'checklist', label: `持ち物 (${trip.checklist.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                tab === item.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'timeline' && (
          <div className="mt-2.5 space-y-2">
            <div className="thin-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {dayKeys.map((dk, i) => (
                <button
                  key={dk}
                  type="button"
                  onClick={() => onSelectDay(dk)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    activeDayKey === dk
                      ? 'bg-[#6e7be2] text-white shadow-sm'
                      : 'bg-white/85 text-slate-600 ring-1 ring-slate-200/80 hover:bg-[#f2f0fb]'
                  }`}
                >
                  DAY {i + 1}
                </button>
              ))}
              <button
                type="button"
                onClick={onAddDay}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200"
                title="日を追加"
              >
                <Plus className="h-3 w-3" />
                日を追加
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={trip.dayLabels[activeDayKey] || ''}
                onChange={(e) => onUpdateDayLabel(activeDayKey, e.target.value)}
                placeholder="この日の見出し（例: 横浜・赤レンガ）"
                className="min-w-0 flex-1 rounded-lg bg-white/80 px-2.5 py-1 text-xs font-medium text-slate-800 ring-1 ring-slate-200/70 focus:ring-2 focus:ring-slate-900/20 focus:outline-none"
              />
              <input
                type="time"
                value={trip.daySettings[activeDayKey]?.departureTime || ''}
                onChange={(e) => onUpdateDayDeparture(activeDayKey, e.target.value)}
                className="w-[82px] shrink-0 rounded-lg bg-white/80 px-2 py-1 text-[11px] text-slate-700 ring-1 ring-slate-200/70 focus:outline-none"
                title="出発時刻目安"
              />
            </div>
            {hasComputedLegs && (
              <button
                type="button"
                onClick={onApplyComputedTravelTimes}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#edeafd] py-1.5 text-[10.5px] font-bold text-[#5452a3] transition hover:bg-[#e1dcfa]"
              >
                <Route className="h-3 w-3" />
                実ルートの移動時間をすべて反映する
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="thin-scroll flex-1 overflow-y-auto px-3 py-3">
        {tab === 'timeline' && (
          <>
            {activeCards.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/50 px-4 py-12 text-center">
                <MapPin className="mb-2 h-6 w-6 text-slate-300" />
                <p className="text-xs font-semibold text-slate-600">まだスポットがありません</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  上部の検索バー・地図クリック、または下のボタンから追加できます。
                </p>
              </div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext
                  items={activeCards.map((c) => c.cardId)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-1.5">
                    {activeCards.map((card, index) => (
                      <SortableSpotCard
                        key={card.cardId}
                        card={card}
                        previousCard={index > 0 ? activeCards[index - 1] : undefined}
                        originPoint={index > 0 ? geoByCardId[activeCards[index - 1].cardId] : undefined}
                        destinationPoint={geoByCardId[card.cardId]}
                        activeDayDate={activeDayDate}
                        googleReady={googleReady}
                        index={index}
                        selected={card.cardId === selectedCardId}
                        geocoded={Boolean(geoByCardId[card.cardId])}
                        pinColor={atmosphere.pinColor}
                        softBorder={atmosphere.softBorder}
                        tintBg={atmosphere.tintBg}
                        computedLeg={routeLegsByToCardId[card.cardId]}
                        pickerOpen={openRoutePickerCardId === card.cardId}
                        onTogglePicker={(open) =>
                          onChangeOpenRoutePickerCardId(open ? card.cardId : null)
                        }
                        onPreviewRoute={onPreviewRoute}
                        onSelect={() => onSelectCard(card.cardId)}
                        onChangeTravel={(mins) => onUpdateTravelMinutes(activeDayKey, card.cardId, mins)}
                        onChangeTransit={(transit, syncedMins, syncedArrivalTime) =>
                          onUpdateCardTransit(activeDayKey, card.cardId, transit, syncedMins, syncedArrivalTime)
                        }
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </>
        )}

        {tab === 'candidates' && (
          <div className="space-y-3">
            {openSuggestions.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-2.5">
                <div className="flex items-center justify-between px-1 text-[11px] font-bold text-amber-900">
                  <span className="inline-flex items-center gap-1">
                    <Lightbulb className="h-3.5 w-3.5 text-amber-600" />
                    みんなからの提案 ({openSuggestions.length})
                  </span>
                </div>
                {openSuggestions.map((s) => (
                  <div
                    key={`${s.roomId}-${s.id}`}
                    className="space-y-1.5 rounded-xl bg-white/95 p-2.5 ring-1 ring-amber-200/60"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-800">{s.title}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-amber-800">
                          <span>{s.creatorName}</span>
                          <span className="inline-flex items-center gap-0.5 tabular-time">
                            <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                            {s.likesCount}
                          </span>
                        </div>
                      </div>
                    </div>
                    {s.comment && <p className="text-[11px] leading-snug text-slate-600">{s.comment}</p>}
                    <div className="flex items-center gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onAdoptSuggestion(s, 'day')}
                        className="flex-1 rounded-lg bg-[#6e7be2] py-1 text-[10px] font-bold text-white hover:bg-[#5c6ad8]"
                      >
                        日程へ
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdoptSuggestion(s, 'candidate')}
                        className="flex-1 rounded-lg bg-amber-100 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-200"
                      >
                        候補へ
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeclineSuggestion(s)}
                        className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500 hover:bg-slate-200"
                      >
                        見送り
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCandidateTitle.trim()) return;
                onAddCandidate(newCandidateTitle.trim());
                setNewCandidateTitle('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={newCandidateTitle}
                onChange={(e) => setNewCandidateTitle(e.target.value)}
                placeholder="行きたい候補スポットを追加…"
                className="flex-1 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900/20 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-[#6e7be2] px-3 py-2 text-xs font-semibold text-white hover:bg-[#5c6ad8]"
              >
                追加
              </button>
            </form>

            {draftCandidates.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                非公開の候補メモはありません。上部の検索バーから「候補」で保存することもできます。
              </p>
            ) : (
              draftCandidates.map((cand) => (
                <div
                  key={cand.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/85 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-600 uppercase">
                        {cand.category}
                      </span>
                      <span className="text-[10px] text-slate-400">{cand.durationMinutes}分</span>
                    </div>
                    <div className="mt-1 truncate text-xs font-bold text-slate-900">{cand.title}</div>
                    {cand.notes && (
                      <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">{cand.notes}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onPromoteCandidate(cand)}
                      className="inline-flex items-center gap-0.5 rounded-lg bg-[#6e7be2] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#5c6ad8]"
                      title="現在の日程に追加"
                    >
                      日程へ
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCandidate(cand.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="候補を削除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'checklist' && (
          <div className="space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newChecklistLabel.trim()) return;
                onAddChecklist(newChecklistLabel.trim());
                setNewChecklistLabel('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={newChecklistLabel}
                onChange={(e) => setNewChecklistLabel(e.target.value)}
                placeholder="持ち物を追加…"
                className="flex-1 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900/20 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-[#6e7be2] px-3 py-2 text-xs font-semibold text-white hover:bg-[#5c6ad8]"
              >
                追加
              </button>
            </form>

            {trip.checklist.map((item, idx) => {
              const label = String(item.label || item.text || '');
              const checked = item.checked === true;
              return (
                <div
                  key={item.id || `${idx}-${label}`}
                  className="flex items-center gap-2.5 rounded-xl bg-white/85 px-3 py-2 ring-1 ring-slate-200/70"
                >
                  <button
                    type="button"
                    aria-label={`${checked ? '未完了に戻す' : '完了にする'}: ${label}`}
                    onClick={() => onToggleChecklist(idx)}
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                      checked
                        ? 'border-[#6e7be2] bg-[#6e7be2] text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5" />}
                  </button>
                  <span
                    className={`flex-1 truncate text-xs font-medium ${
                      checked ? 'text-slate-400 line-through' : 'text-slate-800'
                    }`}
                  >
                    {label}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteChecklist(idx)}
                    className="rounded p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-500"
                    aria-label="削除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            {!trip.checklist.length && (
              <p className="py-10 text-center text-xs text-slate-400">持ち物リストは空です。</p>
            )}
          </div>
        )}
      </div>

      {/* Footer Toolbar */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-t border-slate-200/70 bg-white/65 px-3 py-2.5">
        <button
          type="button"
          onClick={onAddSpot}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#6e7be2] px-3.5 text-xs font-semibold text-white shadow-[0_6px_18px_rgba(110,123,226,0.26)] transition hover:bg-[#5c6ad8]"
        >
          <Plus className="h-3.5 w-3.5" />
          スポット追加
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-900/6 disabled:opacity-30"
            title="元に戻す (Ctrl+Z)"
            aria-label="元に戻す"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-900/6 disabled:opacity-30"
            title="やり直す (Ctrl+Shift+Z)"
            aria-label="やり直す"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-900/6"
            title="JSON書き出し"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </button>
        </div>
      </div>
    </aside>
  );
}
