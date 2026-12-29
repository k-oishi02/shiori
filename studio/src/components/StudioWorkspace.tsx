import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapIcon, List as ListIcon, Search as SearchIcon } from 'lucide-react';
import {
  resolveAtmosphere,
  TRANSIT_MODE_META,
  type AdminSession,
  type AdminStudioPrefs,
  type AtmosphereId,
  type Candidate,
  type CardTransit,
  type DistributionRecord,
  type GeoPoint,
  type KnownMember,
  type MapViewport,
  type PlaceSearchResult,
  type Planning,
  type PublishHistoryEntry,
  type RoomSuggestion,
  type Trip,
  type TripCard,
  type TripRecord,
} from '../types/trip';
import {
  buildAdminBackup,
  buildTripExport,
  cleanCandidate,
  cleanPlanning,
  createBlankCard,
  inferHubTransit,
  migrateTripToV2,
  shiftTimeRangeToStart,
  suggestNextCardTime,
} from '../lib/tripSchema';
import {
  buildCanonicalGoogleMapsUrl,
  geocodeCard,
  reverseGeocode,
  saveManualGeoPoint,
} from '../lib/geocoder';
import {
  fetchGooglePlaceDetails,
  haversineDistanceKm,
  type GooglePlaceDetail,
} from '../lib/googlePlaces';
import {
  saveOrPublishTrip,
  subscribeTripSuggestions,
  updateSuggestionStatus,
} from '../lib/firestoreAdmin';
import { getStoredGoogleMapsApiKey } from '../lib/googleMaps';
import {
  computeAutoMultiModalRoutes,
  computeDayRoutes,
  type RouteLegResult,
  type RoutePreviewPayload,
  type RouteSegmentDisplay,
  type TravelMode,
} from '../lib/googleRoutes';
import { GoogleMapCanvas, type SearchPinItem } from './GoogleMapCanvas';
import { MapSearchBar } from './MapSearchBar';
import { ItinerarySheet } from './ItinerarySheet';
import { SpotDrawer } from './SpotDrawer';
import { SharePopover } from './SharePopover';

interface StudioWorkspaceProps {
  session: AdminSession;
  initialRecord: TripRecord;
  published: boolean;
  distributions: DistributionRecord[];
  knownMembers: KnownMember[];
  onBackHome: () => void;
  onRecordUpdated: (record: TripRecord) => void;
  onUpdateStudioPrefs?: (patch: Partial<AdminStudioPrefs>) => void;
  onNotify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

interface SnapshotState {
  trip: Trip;
  planning: Planning;
}

function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StudioWorkspace({
  session,
  initialRecord,
  published,
  distributions,
  knownMembers,
  onBackHome,
  onRecordUpdated,
  onUpdateStudioPrefs,
  onNotify,
}: StudioWorkspaceProps) {
  const [trip, setTrip] = useState<Trip>(initialRecord.trip);
  const [planning, setPlanning] = useState<Planning>(initialRecord.planning);
  const [version, setVersion] = useState(initialRecord.version);
  const [dirty, setDirty] = useState(() => session.mode === 'cloud' && !initialRecord.version);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const tripRef = useRef(trip);
  tripRef.current = trip;
  const planningRef = useRef(planning);
  planningRef.current = planning;
  const editSeqRef = useRef(0);

  const dayKeys = useMemo(
    () => Object.keys(trip.days || {}).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3))),
    [trip.days]
  );
  const [activeDayKey, setActiveDayKey] = useState(dayKeys[0] || 'day1');
  const activeDayKeyRef = useRef(activeDayKey);
  activeDayKeyRef.current = activeDayKey;
  useEffect(() => {
    if (!(activeDayKey in trip.days)) {
      setActiveDayKey(dayKeys[0] || 'day1');
      setSelectedCardId(null);
    }
  }, [activeDayKey, dayKeys, trip.days]);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [addMode, setAddMode] = useState(false);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [googleReady, setGoogleReady] = useState(false);
  const [viewport, setViewport] = useState<MapViewport>({
    center: { lat: 35.4581, lng: 139.6368 },
  });
  const [searchPins, setSearchPins] = useState<SearchPinItem[]>([]);
  const [hoveredSearchPinId, setHoveredSearchPinId] = useState<string | null>(null);
  const [activeAreaQuery, setActiveAreaQuery] = useState('');
  const [expandedBeyondView, setExpandedBeyondView] = useState(false);
  const [lastSearchCenter, setLastSearchCenter] = useState<{ lat: number; lng: number } | null>(null);

  // Google Routes (Maps JavaScript API Routes library) & multi-modal AUTO mode state
  const [travelMode, setTravelMode] = useState<TravelMode>('AUTO');
  const [routePath, setRoutePath] = useState<Array<{ lat: number; lng: number }>>([]);
  const [routeSegments, setRouteSegments] = useState<RouteSegmentDisplay[]>([]);
  const [routeLegsByToCardId, setRouteLegsByToCardId] = useState<Record<string, RouteLegResult>>({});
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [previewRoute, setPreviewRoute] = useState<RoutePreviewPayload | null>(null);
  const [openRoutePickerCardId, setOpenRoutePickerCardId] = useState<string | null>(null);

  useEffect(() => {
    setPreviewRoute(null);
    setOpenRoutePickerCardId(null);
    setRoutePath([]);
    setRouteSegments([]);
    setRouteLegsByToCardId({});
    setRouteError(null);
  }, [activeDayKey]);

  // Participant suggestions state (synced from rooms/{roomId}/suggestions)
  const [suggestions, setSuggestions] = useState<RoomSuggestion[]>([]);
  const [suggestionGeo, setSuggestionGeo] = useState<Record<string, GeoPoint>>({});

  const needsAreaRefresh = Boolean(
    activeAreaQuery &&
      lastSearchCenter &&
      haversineDistanceKm(viewport.center, lastSearchCenter) > 0.4
  );

  const handleClearSearchPins = useCallback(() => {
    setSearchPins([]);
    setHoveredSearchPinId(null);
    setActiveAreaQuery('');
    setExpandedBeyondView(false);
    setLastSearchCenter(null);
  }, []);

  const handleAreaSearchResults = useCallback(
    (query: string, results: GooglePlaceDetail[], expanded: boolean) => {
      const letters = 'ABCDEFGHIJKL';
      const pins: SearchPinItem[] = results.slice(0, 12).map((item, idx) => ({
        ...item,
        letter: letters[idx] || String(idx + 1),
      }));
      setSearchPins(pins);
      setHoveredSearchPinId(null);
      setActiveAreaQuery(query);
      setExpandedBeyondView(expanded);
      setLastSearchCenter(viewport.center);
      if (pins.length === 0) {
        onNotify(`「${query}」の店舗が周辺で見つかりませんでした。`, 'info');
      } else {
        onNotify(
          expanded
            ? `表示範囲内に無かったため、周辺も含め ${pins.length}件 を表示しました。`
            : `「${query}」の店舗を ${pins.length}件 地図上に表示しました。`,
          'success'
        );
      }
    },
    [viewport.center, onNotify]
  );

  const [geoByCardId, setGeoByCardId] = useState<Record<string, GeoPoint>>({});
  const [geocodingCardId, setGeocodingCardId] = useState<string | null>(null);
  const lastGeocodedSigRef = useRef<Record<string, { sig: string; googleReady: boolean }>>({});
  const fittedDaysRef = useRef<Set<string>>(new Set());

  // Undo/Redo stacks (ref-based for pure updates with same-mutation-type coalescing)
  const undoStackRef = useRef<SnapshotState[]>([]);
  const redoStackRef = useRef<SnapshotState[]>([]);
  const lastUndoPushAtRef = useRef(0);
  const lastUndoTagRef = useRef('');
  const poiBusyRef = useRef(false);
  const [poiAdding, setPoiAdding] = useState(false);
  const adoptedSuggestionKeysRef = useRef<Set<string>>(new Set());
  const adoptedSuggestionTargetsRef = useRef<Map<string, { cardId?: string; roomId: string; suggestionId: string }>>(new Map());
  const localPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLocalRecordRef = useRef<TripRecord | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const flushLocalPersist = useCallback(
    (clearDirty = true) => {
      if (localPersistTimerRef.current) {
        clearTimeout(localPersistTimerRef.current);
        localPersistTimerRef.current = null;
      }
      if (pendingLocalRecordRef.current) {
        const rec = pendingLocalRecordRef.current;
        pendingLocalRecordRef.current = null;
        onRecordUpdated(rec);
        if (clearDirty && session.mode === 'local' && isMountedRef.current) {
          setDirty(false);
        }
      }
    },
    [onRecordUpdated, session.mode]
  );

  useEffect(() => {
    return () => {
      flushLocalPersist(false);
    };
  }, [flushLocalPersist]);

  const atmosphere = resolveAtmosphere(trip.theme);
  const activeCards = trip.days[activeDayKey] || [];
  const selectedIndex = selectedCardId ? activeCards.findIndex((c) => c.cardId === selectedCardId) : -1;
  const selectedCard = selectedIndex >= 0 ? activeCards[selectedIndex] : null;

  const commitChange = useCallback(
    (
      nextTrip: Trip,
      nextPlanning: Planning = planningRef.current,
      pushUndo = true,
      undoTag = ''
    ) => {
      const prevTrip = tripRef.current;
      const prevPlanning = planningRef.current;
      if (pushUndo) {
        const now = Date.now();
        const shouldCoalesce =
          undoStackRef.current.length > 0 &&
          undoTag !== '' &&
          undoTag === lastUndoTagRef.current &&
          now - lastUndoPushAtRef.current <= 600;
        if (!shouldCoalesce) {
          undoStackRef.current = [...undoStackRef.current.slice(-29), { trip: prevTrip, planning: prevPlanning }];
        }
        lastUndoPushAtRef.current = now;
        lastUndoTagRef.current = undoTag;
        redoStackRef.current = [];
        setUndoCount(undoStackRef.current.length);
        setRedoCount(0);
      }
      editSeqRef.current += 1;
      tripRef.current = nextTrip;
      planningRef.current = nextPlanning;
      setTrip(nextTrip);
      setPlanning(nextPlanning);
      setDirty(true);
      if (session.mode === 'local') {
        pendingLocalRecordRef.current = {
          trip: nextTrip,
          planning: nextPlanning,
          version: 'local',
          source: 'local',
          published,
          updatedAt: new Date(),
        };
        if (localPersistTimerRef.current) clearTimeout(localPersistTimerRef.current);
        localPersistTimerRef.current = setTimeout(() => flushLocalPersist(true), 300);
      }
    },
    [session.mode, published, flushLocalPersist]
  );

  const patchCardById = useCallback(
    (
      dayKey: string,
      cardId: string,
      updater: (latest: TripCard) => TripCard,
      pushUndo = true,
      undoTag = `card:${cardId}`
    ) => {
      const latestTrip = tripRef.current;
      const dayCards = latestTrip.days[dayKey] || [];
      if (!dayCards.some((c) => c.cardId === cardId)) return;
      commitChange(
        {
          ...latestTrip,
          days: {
            ...latestTrip.days,
            [dayKey]: dayCards.map((c) => (c.cardId === cardId ? updater(c) : c)),
          },
        },
        planningRef.current,
        pushUndo,
        undoTag
      );
    },
    [commitChange]
  );

  // Auto-geocode cards on active day (debounced to avoid keystroke storms; clears pin when query+url removed)
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      const run = async () => {
        const updates: Record<string, GeoPoint> = {};
        for (const card of activeCards) {
          const hasQueryOrUrl = Boolean(card.mapQuery?.trim() || card.mapUrl?.trim());
          const sig = `${card.mapQuery || ''}|${card.mapUrl || ''}`;
          if (!hasQueryOrUrl) {
            lastGeocodedSigRef.current[card.cardId] = { sig, googleReady };
            if (geoByCardId[card.cardId]) {
              setGeoByCardId((prevMap) => {
                if (!(card.cardId in prevMap)) return prevMap;
                const copy = { ...prevMap };
                delete copy[card.cardId];
                return copy;
              });
            }
            continue;
          }
          const existing = geoByCardId[card.cardId];
          const prev = lastGeocodedSigRef.current[card.cardId];
          const skip =
            prev &&
            prev.sig === sig &&
            (prev.googleReady || !googleReady) &&
            !(googleReady && existing?.source === 'seed');
          if (skip) continue;
          const pt = await geocodeCard(card);
          if (cancelled) return;
          lastGeocodedSigRef.current[card.cardId] = { sig, googleReady };
          if (pt) {
            updates[card.cardId] = pt;
            setGeoByCardId((prevMap) => ({ ...prevMap, [card.cardId]: pt }));
          } else {
            setGeoByCardId((prevMap) => {
              if (!(card.cardId in prevMap)) return prevMap;
              const copy = { ...prevMap };
              delete copy[card.cardId];
              return copy;
            });
          }
        }
        if (!cancelled && Object.keys(updates).length > 0 && !fittedDaysRef.current.has(activeDayKey)) {
          fittedDaysRef.current.add(activeDayKey);
          setFocusTrigger((v) => v + 1);
        }
      };
      void run();
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeDayKey, googleReady, activeCards.map((c) => `${c.cardId}:${c.mapQuery || ''}:${c.mapUrl || ''}`).join('|')]);

  // Compute real routes & multi-modal per-leg paths
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (travelMode === 'STRAIGHT') {
        setRouteLegsByToCardId({});
        setRoutePath([]);
        setRouteSegments([]);
        setRouteError(null);
        setRouteLoading(false);
        return;
      }
      if (!googleReady) {
        setRouteLegsByToCardId({});
        setRoutePath([]);
        setRouteSegments([]);
        setRouteError(null);
        setRouteLoading(false);
        return;
      }
      if (travelMode === 'AUTO') {
        const hasEnoughPoints = activeCards.filter((c) => Boolean(geoByCardId[c.cardId])).length >= 2;
        if (!hasEnoughPoints) {
          setRouteLegsByToCardId({});
          setRoutePath([]);
          setRouteSegments([]);
          setRouteError(null);
          setRouteLoading(false);
          return;
        }
        setRouteLoading(true);
        try {
          const res = await computeAutoMultiModalRoutes({
            cards: activeCards,
            geoByCardId,
          });
          if (cancelled) return;
          const byTo: Record<string, RouteLegResult> = {};
          res.legs.forEach((leg) => {
            byTo[leg.toCardId] = leg;
          });
          setRouteLegsByToCardId(byTo);
          setRouteSegments(res.segments);
          setRoutePath([]);
          setRouteError(res.routeError);
        } finally {
          if (!cancelled) setRouteLoading(false);
        }
        return;
      }
      setRouteLoading(true);
      setRouteSegments([]);
      try {
        const res = await computeDayRoutes({
          cards: activeCards,
          geoByCardId,
          mode: travelMode,
          apiKey: getStoredGoogleMapsApiKey(),
        });
        if (cancelled) return;
        const byTo: Record<string, RouteLegResult> = {};
        res.legs.forEach((leg) => {
          byTo[leg.toCardId] = leg;
        });
        setRouteLegsByToCardId(byTo);
        setRoutePath(res.fullPath);
        setRouteError(res.routeError);
      } finally {
        if (!cancelled) setRouteLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    travelMode,
    googleReady,
    activeDayKey,
    activeCards
      .map((c) => {
        const stepsSig = (c.transit?.routeSteps || [])
          .map(
            (s) =>
              `${s.mode}:${s.fromName || ''}>${s.toName || ''}:${s.fromLat ?? ''},${s.fromLng ?? ''}:${s.toLat ?? ''},${s.toLng ?? ''}`
          )
          .join(';');
        return `${c.cardId}:${c.transit?.mode || ''}:${c.transit?.departure || ''}>${c.transit?.arrival || ''}:${stepsSig}:${geoByCardId[c.cardId]?.lat ?? ''},${geoByCardId[c.cardId]?.lng ?? ''}`;
      })
      .join('|'),
  ]);

  // Subscribe to participant suggestions across active rooms of this trip
  useEffect(() => {
    if (session.mode !== 'cloud') {
      setSuggestions([]);
      return;
    }
    return subscribeTripSuggestions(distributions, trip.tripId, setSuggestions);
  }, [session.mode, distributions, trip.tripId]);

  // Geocode open participant suggestions so they appear on the map
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      for (const s of suggestions) {
        if (s.status !== 'open') continue;
        const key = `${s.roomId}:${s.id}`;
        if (suggestionGeo[key]) continue;
        const pt = await geocodeCard({
          cardId: key,
          title: s.title,
          mapQuery: s.mapQuery,
          mapUrl: s.mapUrl,
        });
        if (cancelled) return;
        if (pt) {
          setSuggestionGeo((prev) => ({ ...prev, [key]: pt }));
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [suggestions, googleReady]);

  const suggestionPins = useMemo(
    () =>
      suggestions
        .filter((s) => s.status === 'open')
        .map((s) => ({ suggestion: s, point: suggestionGeo[`${s.roomId}:${s.id}`] }))
        .filter((item): item is { suggestion: RoomSuggestion; point: GeoPoint } => Boolean(item.point)),
    [suggestions, suggestionGeo]
  );

  const handleApplyComputedTravelTimes = () => {
    const legKeys = Object.keys(routeLegsByToCardId);
    if (!legKeys.length) return;
    const nextCards = activeCards.map((card) => {
      const leg = routeLegsByToCardId[card.cardId];
      return leg ? { ...card, travelMinutesFromPrevious: leg.durationMinutes } : card;
    });
    updateActiveDayCards(nextCards);
    onNotify(`${legKeys.length}区間の実測移動時間を日程に反映しました！`, 'success');
  };

  const buildAddedCard = (overrides: Partial<TripCard> = {}, dayKeyOverride?: string) => {
    const latestTrip = tripRef.current;
    const targetDayKey = dayKeyOverride || activeDayKeyRef.current;
    const dayCards = latestTrip.days[targetDayKey] || [];
    const prevCard = dayCards[dayCards.length - 1];
    const defaultTime =
      overrides.time ??
      suggestNextCardTime(prevCard, {
        dayDepartureTime: latestTrip.daySettings[targetDayKey]?.departureTime,
      });
    const draft = createBlankCard(targetDayKey, dayCards.length, {
      ...overrides,
      time: defaultTime,
    });
    const inferredTransit = !overrides.transit ? inferHubTransit(prevCard, draft) : undefined;
    if (inferredTransit) {
      draft.transit = inferredTransit;
    }
    return { card: draft, inferredTransit };
  };

  const handleAdoptSuggestion = (s: RoomSuggestion, target: 'day' | 'candidate') => {
    const sugKey = `${s.roomId}:${s.id}`;
    if (s.status !== 'open' || adoptedSuggestionKeysRef.current.has(sugKey)) {
      onNotify(`提案「${s.title}」はすでに処理済みです。`, 'info');
      return;
    }
    const pt = suggestionGeo[sugKey];
    const mapUrl = s.mapUrl || (pt ? buildCanonicalGoogleMapsUrl(pt.lat, pt.lng) : undefined);
    if (target === 'day') {
      adoptedSuggestionKeysRef.current.add(sugKey);
      const targetDayKey = activeDayKeyRef.current;
      const latestTrip = tripRef.current;
      const latestCards = latestTrip.days[targetDayKey] || [];
      const { card, inferredTransit } = buildAddedCard(
        {
          title: s.title,
          desc: s.comment ? s.comment.slice(0, 75) : '',
          mapQuery: s.mapQuery || s.title,
          mapUrl,
        },
        targetDayKey
      );
      if (pt) setGeoByCardId((prev) => ({ ...prev, [card.cardId]: pt }));
      adoptedSuggestionTargetsRef.current.set(sugKey, { cardId: card.cardId, roomId: s.roomId, suggestionId: s.id });
      commitChange({
        ...latestTrip,
        days: { ...latestTrip.days, [targetDayKey]: [...latestCards, card] },
      });
      setSelectedCardId(card.cardId);
      onNotify(
        inferredTransit
          ? `提案「${s.title}」を採用し、${TRANSIT_MODE_META[inferredTransit.mode].label}便を自動連動しました！`
          : `提案「${s.title}」を日程に採用しました！`,
        'success'
      );
    } else {
      const alreadyAdopted = planningRef.current.candidates.some(
        (c) => c.sourceSuggestion?.roomId === s.roomId && c.sourceSuggestion?.suggestionId === s.id
      );
      adoptedSuggestionKeysRef.current.add(sugKey);
      adoptedSuggestionTargetsRef.current.set(sugKey, { roomId: s.roomId, suggestionId: s.id });
      if (alreadyAdopted) {
        onNotify(`提案「${s.title}」はすでに候補メモへ採用済みです。`, 'info');
      } else {
        const cand = cleanCandidate({
          title: s.title,
          category: 'sightseeing',
          priority: 'high',
          durationMinutes: 60,
          status: 'draft',
          mapQuery: s.mapQuery || s.title,
          mapUrl,
          notes: s.comment ? `${s.creatorName}さんの提案: ${s.comment}` : `${s.creatorName}さんの提案`,
        });
        if (cand) {
          const nextPlanning = cleanPlanning({
            ...planningRef.current,
            candidates: [
              ...planningRef.current.candidates,
              { ...cand, sourceSuggestion: { roomId: s.roomId, suggestionId: s.id, adoptedAt: new Date().toISOString() } },
            ],
            lastSavedAt: new Date().toISOString(),
          });
          commitChange(tripRef.current, nextPlanning);
          onNotify(`提案「${s.title}」を候補メモへ採用しました。`, 'success');
        }
      }
    }
    if (session.mode === 'cloud') {
      void updateSuggestionStatus(s.roomId, s.id, 'adopted').catch((err) => {
        onNotify(`提案ステータスの更新に失敗しました: ${(err as Error).message}`, 'error');
      });
    }
  };

  const handleDeclineSuggestion = (s: RoomSuggestion) => {
    if (session.mode === 'cloud') {
      void updateSuggestionStatus(s.roomId, s.id, 'declined')
        .then(() => onNotify(`提案「${s.title}」を見送りにしました。`, 'info'))
        .catch((err) => onNotify(`更新できませんでした: ${(err as Error).message}`, 'error'));
    }
  };

  const handleSave = useCallback(
    async (publish: boolean) => {
      if (session.mode === 'local') {
        if (localPersistTimerRef.current) {
          clearTimeout(localPersistTimerRef.current);
          localPersistTimerRef.current = null;
        }
        pendingLocalRecordRef.current = null;
        onRecordUpdated({
          trip: tripRef.current,
          planning: planningRef.current,
          version: 'local',
          source: 'local',
          published,
          updatedAt: new Date(),
        });
        setDirty(false);
        onNotify(publish ? 'ローカルモードではJSON書き出しをご利用ください。' : 'ブラウザに保存しました。', 'success');
        return;
      }
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      const seqAtStart = editSeqRef.current;
      const tripSnapshot = tripRef.current;
      const planningSnapshot = planningRef.current;
      try {
        const res = await saveOrPublishTrip({
          trip: tripSnapshot,
          planning: planningSnapshot,
          expectedVersion: version,
          alreadyPublished: published,
          publish,
          adminUid: session.uid,
          adminEmail: session.email,
          adminName: session.name,
        });
        if (!isMountedRef.current) return;
        setVersion(res.version);
        if (editSeqRef.current === seqAtStart) {
          tripRef.current = res.trip;
          planningRef.current = res.planning;
          setTrip(res.trip);
          setPlanning(res.planning);
          setDirty(false);
        }
        onRecordUpdated({
          trip: res.trip,
          planning: res.planning,
          version: res.version,
          source: 'cloud',
          published: published || publish,
          updatedAt: new Date(),
          revision: res.version,
        });
        onNotify(
          publish
            ? res.autoSyncedCreator
              ? '参加者画面へ公開し、あなたのスマホにも自動同期しました！'
              : '参加者画面へ公開しました！'
            : '下書きを保存しました。',
          'success'
        );
      } catch (err) {
        if (isMountedRef.current) {
          onNotify(`${publish ? '公開' : '保存'}できませんでした: ${(err as Error).message}`, 'error');
        }
      } finally {
        savingRef.current = false;
        if (isMountedRef.current) setSaving(false);
      }
    },
    [session, version, published, onRecordUpdated, onNotify]
  );

  const handleUndo = useCallback(() => {
    if (!undoStackRef.current.length) return;
    if (localPersistTimerRef.current) {
      clearTimeout(localPersistTimerRef.current);
      localPersistTimerRef.current = null;
    }
    pendingLocalRecordRef.current = null;
    lastUndoPushAtRef.current = 0;
    lastUndoTagRef.current = '';
    const last = undoStackRef.current[undoStackRef.current.length - 1];
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, { trip: tripRef.current, planning: planningRef.current }];
    tripRef.current = last.trip;
    planningRef.current = last.planning;
    editSeqRef.current += 1;
    setTrip(last.trip);
    setPlanning(last.planning);
    for (const [sugKey, target] of Array.from(adoptedSuggestionTargetsRef.current.entries())) {
      const stillPresent = target.cardId
        ? Object.values(last.trip.days).some((list) => list.some((c) => c.cardId === target.cardId))
        : last.planning.candidates.some(
            (c) => c.sourceSuggestion?.roomId === target.roomId && c.sourceSuggestion?.suggestionId === target.suggestionId
          );
      if (!stillPresent) adoptedSuggestionKeysRef.current.delete(sugKey);
      else adoptedSuggestionKeysRef.current.add(sugKey);
    }
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setDirty(session.mode !== 'local');
    if (session.mode === 'local') {
      onRecordUpdated({
        trip: last.trip,
        planning: last.planning,
        version: 'local',
        source: 'local',
        published,
        updatedAt: new Date(),
      });
    }
  }, [session.mode, published, onRecordUpdated]);

  const handleRedo = useCallback(() => {
    if (!redoStackRef.current.length) return;
    if (localPersistTimerRef.current) {
      clearTimeout(localPersistTimerRef.current);
      localPersistTimerRef.current = null;
    }
    pendingLocalRecordRef.current = null;
    lastUndoPushAtRef.current = 0;
    lastUndoTagRef.current = '';
    const last = redoStackRef.current[redoStackRef.current.length - 1];
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, { trip: tripRef.current, planning: planningRef.current }];
    tripRef.current = last.trip;
    planningRef.current = last.planning;
    editSeqRef.current += 1;
    setTrip(last.trip);
    setPlanning(last.planning);
    for (const [sugKey, target] of Array.from(adoptedSuggestionTargetsRef.current.entries())) {
      const stillPresent = target.cardId
        ? Object.values(last.trip.days).some((list) => list.some((c) => c.cardId === target.cardId))
        : last.planning.candidates.some(
            (c) => c.sourceSuggestion?.roomId === target.roomId && c.sourceSuggestion?.suggestionId === target.suggestionId
          );
      if (!stillPresent) adoptedSuggestionKeysRef.current.delete(sugKey);
      else adoptedSuggestionKeysRef.current.add(sugKey);
    }
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setDirty(session.mode !== 'local');
    if (session.mode === 'local') {
      onRecordUpdated({
        trip: last.trip,
        planning: last.planning,
        version: 'local',
        source: 'local',
        published,
        updatedAt: new Date(),
      });
    }
  }, [session.mode, published, onRecordUpdated]);

  // Keyboard shortcuts
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')
      ) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        if (
          e.defaultPrevented ||
          document.querySelector('[data-transit-editor]') ||
          document.querySelector('[data-studio-modal]') ||
          document.querySelector('[data-map-preview-pill]')
        ) {
          return;
        }
        if (mobileSearchOpen) {
          e.preventDefault();
          setMobileSearchOpen(false);
        } else if (openRoutePickerCardId || previewRoute) {
          e.preventDefault();
          setOpenRoutePickerCardId(null);
          setPreviewRoute(null);
        } else if (searchPins.length > 0) {
          e.preventDefault();
          handleClearSearchPins();
        } else if (addMode) {
          e.preventDefault();
          setAddMode(false);
        } else if (selectedCardId) {
          e.preventDefault();
          setSelectedCardId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleClearSearchPins,
    mobileSearchOpen,
    openRoutePickerCardId,
    previewRoute,
    searchPins.length,
    addMode,
    selectedCardId,
  ]);

  const updateActiveDayCards = (nextCards: TripCard[], pushUndo = true) => {
    commitChange(
      {
        ...trip,
        days: { ...trip.days, [activeDayKey]: nextCards },
      },
      planning,
      pushUndo
    );
  };

  const handleAddSpotFromPlace = (place: PlaceSearchResult | GooglePlaceDetail) => {
    const rich = place as GooglePlaceDetail;
    const targetDayKey = activeDayKeyRef.current;
    const hasCoords = !place.coordsPending;
    const { card, inferredTransit } = buildAddedCard(
      {
        title: place.name,
        badge: rich.badge || 'SPOT',
        mapQuery: place.address || place.name,
        ...(hasCoords
          ? { mapUrl: buildCanonicalGoogleMapsUrl(place.lat, place.lng, rich.placeId) }
          : {}),
        ...(rich.website ? { official: rich.website } : {}),
        ...(rich.phone ? { reservation: { phone: rich.phone } } : {}),
      },
      targetDayKey
    );
    if (hasCoords) {
      const pt: GeoPoint = {
        lat: place.lat,
        lng: place.lng,
        displayName: place.address,
        source: place.source,
      };
      saveManualGeoPoint(card.mapQuery || card.title || '', pt);
      lastGeocodedSigRef.current[card.cardId] = { sig: `${card.mapQuery || ''}|${card.mapUrl || ''}`, googleReady: true };
      setGeoByCardId((prev) => ({ ...prev, [card.cardId]: pt }));
    }
    const latestTrip = tripRef.current;
    commitChange({
      ...latestTrip,
      days: { ...latestTrip.days, [targetDayKey]: [...(latestTrip.days[targetDayKey] || []), card] },
    });
    setSelectedCardId(card.cardId);
    onNotify(
      inferredTransit
        ? `「${place.name}」を追加し、${TRANSIT_MODE_META[inferredTransit.mode].label}便を自動連動しました！`
        : `「${place.name}」を追加しました。`,
      'success'
    );
  };

  const handleAddCandidateFromPlace = (place: PlaceSearchResult | GooglePlaceDetail) => {
    const rich = place as GooglePlaceDetail;
    const hasCoords = !place.coordsPending;
    const cand = cleanCandidate({
      title: place.name,
      category:
        rich.badge === 'GOURMET' || rich.badge === 'CAFE'
          ? 'gourmet'
          : rich.badge === 'HOTEL'
            ? 'hotel'
            : rich.badge === 'TRAIN' ||
                rich.badge === 'AIRPLANE' ||
                rich.badge === 'BUS' ||
                rich.badge === 'FERRY' ||
                rich.badge === 'DRIVE'
              ? 'transport'
              : 'sightseeing',
      priority: 'normal',
      durationMinutes: 60,
      status: 'draft',
      mapQuery: place.address || place.name,
      ...(hasCoords
        ? { mapUrl: buildCanonicalGoogleMapsUrl(place.lat, place.lng, rich.placeId) }
        : {}),
      ...(rich.website ? { official: rich.website } : {}),
    });
    if (!cand) return;
    const latestTrip = tripRef.current;
    const latestPlanning = planningRef.current;
    const nextPlanning = cleanPlanning({
      ...latestPlanning,
      candidates: [...latestPlanning.candidates, cand],
      lastSavedAt: new Date().toISOString(),
    });
    commitChange(latestTrip, nextPlanning);
    onNotify(`候補メモに「${place.name}」を保存しました。`, 'success');
  };

  const handleMapClickAdd = async (lat: number, lng: number) => {
    const targetDayKey = activeDayKeyRef.current;
    setAddMode(false);
    const info = await reverseGeocode(lat, lng);
    if (!isMountedRef.current) return;
    const { card, inferredTransit } = buildAddedCard(
      {
        title: info.name,
        mapQuery: info.address || info.name,
        mapUrl: buildCanonicalGoogleMapsUrl(lat, lng),
      },
      targetDayKey
    );
    const pt: GeoPoint = { lat, lng, displayName: info.address, source: 'manual' };
    setGeoByCardId((prev) => ({ ...prev, [card.cardId]: pt }));
    const latestTrip = tripRef.current;
    commitChange({
      ...latestTrip,
      days: { ...latestTrip.days, [targetDayKey]: [...(latestTrip.days[targetDayKey] || []), card] },
    });
    setSelectedCardId(card.cardId);
    onNotify(
      inferredTransit
        ? `地図上の「${info.name}」を追加し、${TRANSIT_MODE_META[inferredTransit.mode].label}便を自動連動しました！`
        : `地図上の「${info.name}」を追加しました。`,
      'success'
    );
  };

  const handleAddDay = () => {
    const maxNum = dayKeys.reduce((m, dk) => Math.max(m, Number(dk.slice(3)) || 0), 0);
    const nextKey = `day${maxNum + 1}`;
    commitChange({
      ...trip,
      days: { ...trip.days, [nextKey]: [] },
      dayLabels: { ...trip.dayLabels, [nextKey]: `DAY ${maxNum + 1}` },
    });
    setActiveDayKey(nextKey);
    setSelectedCardId(null);
  };

  const handleReGeocodeCard = async (card: TripCard) => {
    const targetDayKey = activeDayKeyRef.current;
    setGeocodingCardId(card.cardId);
    try {
      const pt = await geocodeCard({ ...card, mapUrl: card.mapUrl }, { forceRefresh: true });
      if (!isMountedRef.current) return;
      if (pt) {
        const canonicalUrl = buildCanonicalGoogleMapsUrl(pt.lat, pt.lng);
        lastGeocodedSigRef.current[card.cardId] = { sig: `${card.mapQuery || ''}|${canonicalUrl}`, googleReady: true };
        setGeoByCardId((prev) => ({ ...prev, [card.cardId]: pt }));
        patchCardById(targetDayKey, card.cardId, (latest) => ({ ...latest, mapUrl: canonicalUrl }), true, `regeo:${card.cardId}`);
        onNotify(`ピン位置を更新して固定しました (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`, 'success');
      } else {
        onNotify('位置を特定できませんでした。住所や施設名を入力してください。', 'info');
      }
    } finally {
      if (isMountedRef.current) setGeocodingCardId(null);
    }
  };

  const handleRestoreHistory = (entry: PublishHistoryEntry) => {
    try {
      const restoredTrip = migrateTripToV2(JSON.parse(entry.payloadJson), trip.tripId);
      fittedDaysRef.current.clear();
      commitChange(restoredTrip, planning);
      setSelectedCardId(null);
      setFocusTrigger((v) => v + 1);
      onNotify(`公開履歴「${entry.title}」を下書きへ復元しました。`, 'success');
    } catch (err) {
      onNotify(`復元できませんでした: ${(err as Error).message}`, 'error');
    }
  };

  const handleExportParticipantJson = () => {
    try {
      const data = buildTripExport(trip);
      downloadJson(data, `${trip.tripId}.json`);
      onNotify('参加者用JSONを書き出しました。', 'success');
    } catch (err) {
      onNotify(`書き出しエラー: ${(err as Error).message}`, 'error');
    }
  };

  const handleExportAdminBackup = () => {
    try {
      const data = buildAdminBackup(trip, planning);
      downloadJson(data, `${trip.tripId}.admin-backup.json`);
      onNotify('管理者バックアップJSONを書き出しました。', 'success');
    } catch (err) {
      onNotify(`書き出しエラー: ${(err as Error).message}`, 'error');
    }
  };

  const handlePromoteCandidate = (cand: Candidate) => {
    const { card, inferredTransit } = buildAddedCard({
      title: cand.title,
      badge:
        cand.category === 'gourmet'
          ? 'GOURMET'
          : cand.category === 'hotel'
            ? 'HOTEL'
            : cand.category === 'transport'
              ? 'TRAIN'
              : 'SPOT',
      mapQuery: cand.mapQuery,
      mapUrl: cand.mapUrl,
      official: cand.official,
      officialLabel: cand.officialLabel,
      routeHint: cand.routeHint,
      waypoints: cand.waypoints,
      tabelog: cand.tabelog,
      jalan: cand.jalan,
      asoview: cand.asoview,
      desc: cand.notes ? cand.notes.slice(0, 75) : '',
    });
    const nextPlanning = cleanPlanning({
      ...planning,
      candidates: planning.candidates.map((c) =>
        c.id === cand.id ? { ...c, status: 'assigned', assignedDay: activeDayKey, assignedCardId: card.cardId } : c
      ),
      lastSavedAt: new Date().toISOString(),
    });
    commitChange(
      { ...trip, days: { ...trip.days, [activeDayKey]: [...activeCards, card] } },
      nextPlanning
    );
    setSelectedCardId(card.cardId);
    onNotify(
      inferredTransit
        ? `候補「${cand.title}」を配置し、${TRANSIT_MODE_META[inferredTransit.mode].label}便を自動連動しました！`
        : `候補「${cand.title}」を日程へ配置しました。`,
      'success'
    );
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      {/* 100% Full-Bleed Google Maps Canvas */}
      <GoogleMapCanvas
        session={session}
        cards={activeCards}
        geoByCardId={geoByCardId}
        selectedCardId={selectedCardId}
        atmosphere={atmosphere}
        rightDrawerOpen={Boolean(selectedCard)}
        addMode={addMode}
        searchPins={searchPins}
        hoveredSearchPinId={hoveredSearchPinId}
        suggestionPins={suggestionPins}
        travelMode={travelMode}
        routePath={routePath}
        routeSegments={routeSegments}
        routeLoading={routeLoading}
        routeError={routeError}
        previewRoute={previewRoute}
        onChangeTravelMode={setTravelMode}
        onDismissRouteError={() => setRouteError(null)}
        onAdoptSuggestion={handleAdoptSuggestion}
        onDeclineSuggestion={handleDeclineSuggestion}
        onHoverSearchPin={setHoveredSearchPinId}
        onToggleAddMode={() => setAddMode((v) => !v)}
        onSelectCard={(id) => setSelectedCardId(id)}
        onMapClickAdd={(lat, lng) => void handleMapClickAdd(lat, lng)}
        onAddPoiSpot={(detail) => {
          if (poiBusyRef.current) return;
          poiBusyRef.current = true;
          setPoiAdding(true);
          setAddMode(false);
          void (async () => {
            try {
              const enriched =
                !detail.website && !detail.phone && detail.placeId
                  ? (await fetchGooglePlaceDetails(detail.placeId)) || detail
                  : detail;
              if (!isMountedRef.current) return;
              handleAddSpotFromPlace(enriched);
              handleClearSearchPins();
            } finally {
              poiBusyRef.current = false;
              if (isMountedRef.current) setPoiAdding(false);
            }
          })();
        }}
        onAddPoiCandidate={(detail) => {
          if (poiBusyRef.current) return;
          poiBusyRef.current = true;
          setPoiAdding(true);
          void (async () => {
            try {
              const enriched =
                !detail.website && !detail.phone && detail.placeId
                  ? (await fetchGooglePlaceDetails(detail.placeId)) || detail
                  : detail;
              if (!isMountedRef.current) return;
              handleAddCandidateFromPlace(enriched);
            } finally {
              poiBusyRef.current = false;
              if (isMountedRef.current) setPoiAdding(false);
            }
          })();
        }}
        poiAdding={poiAdding}
        onGoogleReadyChange={setGoogleReady}
        onViewportChange={setViewport}
        onUpdateStudioPrefs={onUpdateStudioPrefs}
        focusTrigger={focusTrigger}
        dirty={dirty}
        mobileView={mobileView}
      />

      {/* Mobile Map/List Toggle & Compact Search Trigger */}
      <div className="fixed top-4 left-4 z-40 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setMobileView((v) => (v === 'list' ? 'map' : 'list'))}
          className="glass-pill inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold text-slate-700 transition hover:bg-white md:hidden"
        >
          {mobileView === 'list' ? <MapIcon className="h-4 w-4 text-[#6e7be2]" /> : <ListIcon className="h-4 w-4 text-[#6e7be2]" />}
          <span>{mobileView === 'list' ? '地図を見る' : 'リストに戻る'}</span>
        </button>
        <button
          type="button"
          data-mobile-search-toggle=""
          onClick={() => setMobileSearchOpen((v) => !v)}
          className={`glass-pill flex h-11 w-11 items-center justify-center rounded-full text-slate-700 transition hover:bg-white ${
            selectedCard ? 'xl:hidden md:ml-[356px] lg:ml-[388px]' : 'lg:hidden md:ml-[356px]'
          }`}
          aria-label="スポット検索"
          title="スポット検索"
        >
          <SearchIcon className="h-4 w-4 text-[#6e7be2]" />
        </button>
      </div>

      {/* Floating Left Frosted-Glass Magazine Sheet */}
      <ItinerarySheet
        trip={trip}
        planning={planning}
        activeDayKey={activeDayKey}
        selectedCardId={selectedCardId}
        geoByCardId={geoByCardId}
        googleReady={googleReady}
        routeLegsByToCardId={routeLegsByToCardId}
        openRoutePickerCardId={openRoutePickerCardId}
        onChangeOpenRoutePickerCardId={setOpenRoutePickerCardId}
        onPreviewRoute={setPreviewRoute}
        suggestions={suggestions}
        published={published}
        canUndo={undoCount > 0}
        canRedo={redoCount > 0}
        onBackHome={() => {
          flushLocalPersist();
          if (dirty && session.mode === 'cloud') {
            if (!window.confirm('未保存の変更があります。一覧へ戻りますか？')) return;
          }
          onBackHome();
        }}
        onSelectDay={(dk) => {
          setActiveDayKey(dk);
          setSelectedCardId(null);
          setFocusTrigger((v) => v + 1);
        }}
        onAddDay={handleAddDay}
        onUpdateTripMeta={(patch) => commitChange({ ...trip, ...patch })}
        onUpdateDayLabel={(dk, label) =>
          commitChange({ ...trip, dayLabels: { ...trip.dayLabels, [dk]: label } })
        }
        onUpdateDayDeparture={(dk, departureTime) =>
          commitChange({
            ...trip,
            daySettings: {
              ...trip.daySettings,
              [dk]: { ...(trip.daySettings[dk] || {}), departureTime },
            },
          })
        }
        onChangeAtmosphere={(atm: AtmosphereId) =>
          commitChange({
            ...trip,
            theme: {
              ...trip.theme,
              atmosphere: atm,
              accent: resolveAtmosphere({ atmosphere: atm }).accent,
            },
          })
        }
        onSelectCard={(id) => setSelectedCardId(id)}
        onReorderCards={(dk, nextCards) =>
          commitChange({ ...trip, days: { ...trip.days, [dk]: nextCards } })
        }
        onUpdateTravelMinutes={(dk, cardId, mins) =>
          commitChange({
            ...trip,
            days: {
              ...trip.days,
              [dk]: (trip.days[dk] || []).map((c) =>
                c.cardId === cardId ? { ...c, travelMinutesFromPrevious: mins } : c
              ),
            },
          })
        }
        onUpdateCardTransit={(
          dk,
          cardId,
          transit: CardTransit | undefined,
          syncedTravelMinutes?: number,
          syncedArrivalTime?: string
        ) =>
          commitChange({
            ...trip,
            days: {
              ...trip.days,
              [dk]: (trip.days[dk] || []).map((c) => {
                if (c.cardId !== cardId) return c;
                const nextCard = { ...c };
                if (transit) nextCard.transit = transit;
                else delete nextCard.transit;
                if (syncedTravelMinutes != null) nextCard.travelMinutesFromPrevious = syncedTravelMinutes;
                if (syncedArrivalTime) {
                  const nextTime = shiftTimeRangeToStart(c.time, syncedArrivalTime);
                  if (nextTime) nextCard.time = nextTime;
                }
                return nextCard;
              }),
            },
          })
        }
        onApplyComputedTravelTimes={handleApplyComputedTravelTimes}
        onAdoptSuggestion={handleAdoptSuggestion}
        onDeclineSuggestion={handleDeclineSuggestion}
        onAddSpot={() => {
          const { card } = buildAddedCard();
          updateActiveDayCards([...activeCards, card]);
          setSelectedCardId(card.cardId);
        }}
        onAddCandidate={(title) => {
          const cand = cleanCandidate({
            title,
            category: 'sightseeing',
            priority: 'normal',
            durationMinutes: 60,
            status: 'draft',
          });
          if (!cand) return;
          commitChange(
            trip,
            cleanPlanning({
              ...planning,
              candidates: [...planning.candidates, cand],
              lastSavedAt: new Date().toISOString(),
            })
          );
        }}
        onPromoteCandidate={handlePromoteCandidate}
        onDeleteCandidate={(cid) =>
          commitChange(
            trip,
            cleanPlanning({
              ...planning,
              candidates: planning.candidates.filter((c) => c.id !== cid),
            })
          )
        }
        onToggleChecklist={(idx) =>
          commitChange({
            ...trip,
            checklist: trip.checklist.map((item, i) =>
              i === idx ? { ...item, checked: !item.checked } : item
            ),
          })
        }
        onAddChecklist={(label) =>
          commitChange({
            ...trip,
            checklist: [
              ...trip.checklist,
              { id: `chk-${Date.now().toString(36)}`, label, checked: false },
            ],
          })
        }
        onDeleteChecklist={(idx) =>
          commitChange({
            ...trip,
            checklist: trip.checklist.filter((_, i) => i !== idx),
          })
        }
        onUndo={handleUndo}
        onRedo={handleRedo}
        onExportJson={handleExportParticipantJson}
        mobileView={mobileView}
      />

      {/* Floating Top-Center Place Search */}
      <MapSearchBar
        rightOffset={Boolean(selectedCard)}
        mobileOpen={mobileSearchOpen}
        onCloseMobile={() => setMobileSearchOpen(false)}
        googleReady={googleReady}
        viewport={viewport}
        searchPins={searchPins}
        hoveredSearchPinId={hoveredSearchPinId}
        activeAreaQuery={activeAreaQuery}
        expandedBeyondView={expandedBeyondView}
        needsAreaRefresh={needsAreaRefresh}
        onAreaSearchResults={handleAreaSearchResults}
        onClearSearchPins={handleClearSearchPins}
        onHoverSearchPin={setHoveredSearchPinId}
        onAddSpot={handleAddSpotFromPlace}
        onAddCandidate={handleAddCandidateFromPlace}
      />

      {/* Floating Top-Right Save & Share/Publish Popover */}
      <SharePopover
        session={session}
        trip={trip}
        planning={planning}
        published={published}
        dirty={dirty}
        saving={saving}
        distributions={distributions}
        knownMembers={knownMembers}
        onSaveDraft={() => void handleSave(false)}
        onPublish={() => void handleSave(true)}
        onRestoreHistory={handleRestoreHistory}
        onExportParticipantJson={handleExportParticipantJson}
        onExportAdminBackup={handleExportAdminBackup}
        onNotify={onNotify}
      />

      {/* Floating Right Slide-In Spot Detail Drawer (Zero Modal Hell) */}
      {selectedCard && (
        <SpotDrawer
          key={selectedCard.cardId}
          card={selectedCard}
          index={selectedIndex}
          isFirstCard={selectedIndex === 0}
          previousCardTitle={selectedIndex > 0 ? activeCards[selectedIndex - 1]?.title : undefined}
          geoPoint={geoByCardId[selectedCard.cardId]}
          geocoding={geocodingCardId === selectedCard.cardId}
          onUpdate={(nextCard) => {
            patchCardById(activeDayKeyRef.current, nextCard.cardId, () => nextCard);
          }}
          onPatchCard={(cardId, updater) => {
            patchCardById(activeDayKeyRef.current, cardId, updater);
          }}
          onReGeocode={() => void handleReGeocodeCard(selectedCard)}
          onFocusMap={() => setFocusTrigger((v) => v + 1)}
          onDuplicate={() => {
            const { cardId: _omit, ...rest } = selectedCard;
            void _omit;
            const copy = createBlankCard(activeDayKey, activeCards.length, {
              ...rest,
              title: `${selectedCard.title || 'スポット'}（コピー）`,
            });
            const next = [...activeCards];
            next.splice(selectedIndex + 1, 0, copy);
            if (geoByCardId[selectedCard.cardId]) {
              setGeoByCardId((prev) => ({ ...prev, [copy.cardId]: prev[selectedCard.cardId] }));
            }
            updateActiveDayCards(next);
            setSelectedCardId(copy.cardId);
          }}
          onDelete={() => {
            const deletedId = selectedCard.cardId;
            const nextTrip = {
              ...trip,
              days: {
                ...trip.days,
                [activeDayKey]: activeCards.filter((c) => c.cardId !== deletedId),
              },
            };
            const hadAssignedCand = planning.candidates.some((c) => c.assignedCardId === deletedId);
            const nextPlanning = hadAssignedCand
              ? cleanPlanning({
                  ...planning,
                  candidates: planning.candidates.map((c) =>
                    c.assignedCardId === deletedId
                      ? { ...c, status: 'draft' as const, assignedDay: undefined, assignedCardId: undefined }
                      : c
                  ),
                  lastSavedAt: new Date().toISOString(),
                })
              : planning;
            commitChange(nextTrip, nextPlanning);
            setSelectedCardId(null);
            onNotify(
              hadAssignedCand
                ? 'スポットを削除し、元の候補を未配置へ戻しました。'
                : 'スポットを削除しました。',
              'info'
            );
          }}
          onClose={() => setSelectedCardId(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
