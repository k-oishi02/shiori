import { useEffect, useRef, useState } from 'react';
import {
  Search,
  MapPin,
  Plus,
  Loader2,
  BookmarkPlus,
  X,
  RefreshCw,
  Compass,
} from 'lucide-react';
import { searchPlaces } from '../lib/geocoder';
import {
  fetchGooglePlaceDetails,
  formatDistanceLabel,
  searchGooglePlaces,
  searchGooglePlacesInArea,
  type GooglePlaceDetail,
} from '../lib/googlePlaces';
import type { MapViewport, PlaceSearchResult } from '../types/trip';
import type { SearchPinItem } from './GoogleMapCanvas';

interface MapSearchBarProps {
  rightOffset?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  googleReady?: boolean;
  viewport?: MapViewport;
  searchPins: SearchPinItem[];
  hoveredSearchPinId: string | null;
  activeAreaQuery: string;
  expandedBeyondView: boolean;
  needsAreaRefresh: boolean;
  onAreaSearchResults: (
    query: string,
    results: GooglePlaceDetail[],
    expandedBeyondView: boolean
  ) => void;
  onClearSearchPins: () => void;
  onHoverSearchPin: (id: string | null) => void;
  onAddSpot: (place: PlaceSearchResult | GooglePlaceDetail) => void;
  onAddCandidate: (place: PlaceSearchResult | GooglePlaceDetail) => void;
}

export function MapSearchBar({
  rightOffset = false,
  mobileOpen = false,
  onCloseMobile,
  googleReady = false,
  viewport,
  searchPins,
  hoveredSearchPinId,
  activeAreaQuery,
  expandedBeyondView,
  needsAreaRefresh,
  onAreaSearchResults,
  onClearSearchPins,
  onHoverSearchPin,
  onAddSpot,
  onAddCandidate,
}: MapSearchBarProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [areaLoading, setAreaLoading] = useState(false);
  const [pickingId, setPickingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [strictArea, setStrictArea] = useState(true);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const areaReqIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      areaReqIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('[data-mobile-search-toggle]')) return;
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        onCloseMobile?.();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && (open || mobileOpen)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        areaReqIdRef.current += 1;
        setAreaLoading(false);
        setOpen(false);
        onCloseMobile?.();
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, mobileOpen, onCloseMobile]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        let list: PlaceSearchResult[] = [];
        const currentViewport = viewportRef.current;
        if (googleReady) {
          list = await searchGooglePlaces(trimmed, {
            mapCenter: currentViewport?.center,
            mapBounds: currentViewport?.bounds,
            strictArea,
          });
        }
        if (controller.signal.aborted) return;
        if (list.length === 0) {
          list = await searchPlaces(trimmed, controller.signal);
        }
        if (controller.signal.aborted) return;
        setResults(list);
        if (document.activeElement === inputRef.current) {
          setOpen(true);
        }
      } catch (err) {
        if (!controller.signal.aborted && (err as Error)?.name !== 'AbortError') {
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, googleReady, strictArea]);

  const runAreaCompareSearch = async (targetQuery: string) => {
    const trimmed = targetQuery.trim();
    if (!trimmed || !googleReady) return;
    const reqId = ++areaReqIdRef.current;
    const currentViewport = viewportRef.current;
    setAreaLoading(true);
    try {
      const res = await searchGooglePlacesInArea(trimmed, {
        mapCenter: currentViewport?.center,
        mapBounds: currentViewport?.bounds,
        strictArea,
      });
      if (areaReqIdRef.current !== reqId) return;
      onAreaSearchResults(trimmed, res.results, res.expandedBeyondView);
      setOpen(true);
    } catch {
      if (areaReqIdRef.current !== reqId) return;
      onAreaSearchResults(trimmed, [], false);
    } finally {
      if (areaReqIdRef.current === reqId) {
        setAreaLoading(false);
      }
    }
  };

  const resolvePlace = async (
    place: PlaceSearchResult | GooglePlaceDetail
  ): Promise<PlaceSearchResult | GooglePlaceDetail> => {
    const rich = place as GooglePlaceDetail;
    if (rich.website || rich.phone) return rich;
    const pid = place.placeId || (place.id.startsWith('gplace:') ? place.id.slice('gplace:'.length) : '');
    if (pid) {
      const detail = await fetchGooglePlaceDetails(pid);
      if (detail) {
        return { ...detail, distanceKm: place.distanceKm ?? detail.distanceKm, coordsPending: false };
      }
    }
    return place.coordsPending ? { ...place, coordsPending: true } : place;
  };

  const handleSelectSpot = async (place: PlaceSearchResult | GooglePlaceDetail) => {
    if (pickingId !== null) return;
    areaReqIdRef.current += 1;
    setAreaLoading(false);
    setPickingId(place.id);
    try {
      const resolved = await resolvePlace(place);
      if (!isMountedRef.current) return;
      onAddSpot(resolved);
      setQuery('');
      setResults([]);
      setOpen(false);
      onCloseMobile?.();
      onClearSearchPins();
    } finally {
      if (isMountedRef.current) setPickingId(null);
    }
  };

  const handleSelectCandidate = async (place: PlaceSearchResult | GooglePlaceDetail) => {
    if (pickingId !== null) return;
    areaReqIdRef.current += 1;
    setAreaLoading(false);
    setPickingId(place.id);
    try {
      const resolved = await resolvePlace(place);
      if (!isMountedRef.current) return;
      onAddCandidate(resolved);
      setQuery('');
      setResults([]);
      setOpen(false);
      onCloseMobile?.();
    } finally {
      if (isMountedRef.current) setPickingId(null);
    }
  };

  const showComparisonList =
    searchPins.length > 0 && (!query.trim() || query.trim() === activeAreaQuery);

  return (
    <div
      ref={wrapperRef}
      className={`pointer-events-auto fixed mx-auto max-w-[500px] transition-all duration-200 ${
        mobileOpen
          ? `z-50 block top-[68px] left-4 right-4 ${
              rightOffset ? 'xl:z-30 xl:top-4 xl:left-[404px] xl:right-[420px]' : 'lg:z-30 lg:top-4 lg:left-[404px] lg:right-[364px]'
            }`
          : rightOffset
            ? 'z-30 hidden xl:block top-4 left-[404px] right-[420px]'
            : 'z-30 hidden lg:block top-4 left-[404px] right-[364px]'
      }`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) {
            void runAreaCompareSearch(query);
          }
        }}
        className="glass-pill relative flex h-12 items-center gap-1 rounded-full pl-4 pr-2 transition focus-within:ring-2 focus-within:ring-[#6e7be2]/30"
      >
        {loading || areaLoading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#6e7be2]" />
        ) : (
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => {
            if (results.length > 0 || searchPins.length > 0) setOpen(true);
          }}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            googleReady
              ? '店舗名・スポット検索（Enterで表示エリアを比較）'
              : '地図からスポットを検索して追加…'
          }
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none"
        />

        {query && (
          <button
            type="button"
            onClick={() => {
              areaReqIdRef.current += 1;
              setAreaLoading(false);
              setQuery('');
              setResults([]);
              setOpen(false);
            }}
            className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="クリア"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        {googleReady && (
          <button
            type="button"
            onClick={() => setStrictArea((v) => !v)}
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[10.5px] font-bold transition ${
              strictArea
                ? 'bg-[#edeafd] text-[#5452a3] ring-1 ring-[#d6cffb]'
                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
            }`}
            title={
              strictArea
                ? '現在表示しているエリア内を優先検索中（クリックで全国検索）'
                : '全国から検索中（クリックで表示エリア優先）'
            }
          >
            <Compass className="h-3 w-3" />
            {strictArea ? 'エリア優先' : '全国'}
          </button>
        )}
      </form>

      {/* Floating "Search This Area" pill after user pans/zooms */}
      {googleReady && activeAreaQuery && needsAreaRefresh && !open && (
        <div className="mt-2 flex justify-center animate-popover-in">
          <button
            type="button"
            disabled={areaLoading}
            onClick={() => void runAreaCompareSearch(activeAreaQuery)}
            className="glass-pill inline-flex items-center gap-1.5 rounded-full bg-white/95 px-4 py-1.5 text-xs font-bold text-[#df5a90] ring-1 ring-[#f3bfd4] transition hover:bg-[#fff4f8]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${areaLoading ? 'animate-spin' : ''}`} />
            このエリアで「{activeAreaQuery}」を再検索
          </button>
        </div>
      )}

      {/* Multi-Branch Comparison List (A, B, C...) */}
      {showComparisonList && searchPins.length > 0 && open && (
        <div className="glass-panel-strong mt-2 overflow-hidden rounded-2xl p-1.5 animate-popover-in">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-[11px]">
            <div className="min-w-0">
              <span className="font-bold text-[#8f2d56]">
                「{activeAreaQuery}」の店舗を {searchPins.length}件 地図で比較中
              </span>
              {expandedBeyondView && (
                <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700">
                  表示範囲外も含む
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                areaReqIdRef.current += 1;
                setAreaLoading(false);
                onClearSearchPins();
                setOpen(false);
              }}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-200"
            >
              <X className="h-3 w-3" />
              ピンを消す
            </button>
          </div>
          <div className="thin-scroll max-h-72 overflow-y-auto pt-1">
            {searchPins.map((pin) => {
              const hovered = pin.id === hoveredSearchPinId;
              return (
                <div
                  key={pin.id}
                  onMouseEnter={() => onHoverSearchPin(pin.id)}
                  onMouseLeave={() => onHoverSearchPin(null)}
                  className={`flex items-center gap-2 rounded-xl px-2.5 py-2 transition ${
                    hovered ? 'bg-[#fff0f6] ring-1 ring-[#f2c0d6]' : 'hover:bg-[#fdf6f9]'
                  }`}
                >
                  <button
                    type="button"
                    disabled={pickingId !== null}
                    onClick={() => void handleSelectSpot(pin)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white shadow-sm transition ${
                        hovered ? 'bg-[#df5a90] scale-110' : 'bg-[#eb85b0]'
                      }`}
                    >
                      {pin.letter}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-slate-800">{pin.name}</span>
                        {pin.distanceKm != null && (
                          <span className="tabular-time shrink-0 rounded-full bg-[#fff0f6] px-1.5 py-0.5 text-[10px] font-bold text-[#c24176]">
                            {formatDistanceLabel(pin.distanceKm)}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10.5px] text-slate-500">{pin.address}</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={pickingId !== null}
                    onClick={() => void handleSelectCandidate(pin)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#f2f0fb] px-2 py-1 text-[10.5px] font-semibold text-[#555078] transition hover:bg-[#e7e3f7]"
                    title="候補メモへ追加"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    候補
                  </button>
                  <button
                    type="button"
                    disabled={pickingId !== null}
                    onClick={() => void handleSelectSpot(pin)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#6e7be2] px-2.5 py-1 text-[10.5px] font-semibold text-white transition hover:bg-[#5c6ad8]"
                    title="日程へ追加"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    追加
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Autocomplete Suggestions Dropdown */}
      {open && !showComparisonList && results.length > 0 && (
        <div className="glass-panel-strong mt-2 overflow-hidden rounded-2xl p-1.5 animate-popover-in">
          {googleReady && query.trim() && (
            <button
              type="button"
              disabled={areaLoading}
              onClick={() => void runAreaCompareSearch(query)}
              className="mb-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#fff0f6] px-3 py-2 text-xs font-bold text-[#b83d70] ring-1 ring-[#f4c7da] transition hover:bg-[#ffe3ef]"
            >
              <MapPin className="h-3.5 w-3.5" />
              「{query.trim()}」を表示エリアの地図にピン並べて比較（Enter）
            </button>
          )}
          <div className="thin-scroll max-h-64 overflow-y-auto">
            {results.map((place) => (
              <div
                key={place.id}
                className="flex items-center gap-2 rounded-xl px-2.5 py-2 transition hover:bg-slate-900/5"
              >
                <button
                  type="button"
                  disabled={pickingId !== null}
                  onClick={() => void handleSelectSpot(place)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    {pickingId === place.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <MapPin className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-800">{place.name}</span>
                      {place.distanceKm != null && (
                        <span className="tabular-time shrink-0 rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">
                          {formatDistanceLabel(place.distanceKm)}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-slate-500">{place.address}</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={pickingId !== null}
                  onClick={() => void handleSelectCandidate(place)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#f2f0fb] px-2 py-1 text-[11px] font-semibold text-[#555078] transition hover:bg-[#e7e3f7] disabled:opacity-50"
                  title="候補メモへ追加"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  候補
                </button>
                <button
                  type="button"
                  disabled={pickingId !== null}
                  onClick={() => void handleSelectSpot(place)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#6e7be2] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#5c6ad8] disabled:opacity-50"
                  title="日程へ追加"
                >
                  <Plus className="h-3.5 w-3.5" />
                  追加
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {open && !showComparisonList && !loading && !areaLoading && query.trim().length >= 2 && results.length === 0 && (
        <div className="glass-panel-strong mt-2 rounded-2xl px-4 py-3 text-center text-xs text-slate-500 animate-popover-in">
          一致するスポットが見つかりませんでした。Enterキーでエリア一括検索も試せます。
        </div>
      )}
    </div>
  );
}
