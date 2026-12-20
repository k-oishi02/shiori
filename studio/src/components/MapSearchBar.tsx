import { useEffect, useRef, useState } from 'react';
import { Search, MapPin, Plus, Loader2, BookmarkPlus, X } from 'lucide-react';
import { searchPlaces } from '../lib/geocoder';
import type { PlaceSearchResult } from '../types/trip';

interface MapSearchBarProps {
  rightOffset?: boolean;
  onAddSpot: (place: PlaceSearchResult) => void;
  onAddCandidate: (place: PlaceSearchResult) => void;
}

export function MapSearchBar({ rightOffset = false, onAddSpot, onAddCandidate }: MapSearchBarProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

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
        const list = await searchPlaces(trimmed, controller.signal);
        setResults(list);
        setOpen(true);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setResults([]);
        }
      } finally {
        setLoading(false);
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handleSelectSpot = (place: PlaceSearchResult) => {
    onAddSpot(place);
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  const handleSelectCandidate = (place: PlaceSearchResult) => {
    onAddCandidate(place);
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  return (
    <div
      ref={wrapperRef}
      className={`pointer-events-auto fixed top-4 z-30 hidden transition-all duration-200 md:block ${
        rightOffset ? 'left-[404px] right-[420px]' : 'left-[404px] right-[320px]'
      } mx-auto max-w-[460px]`}
    >
      <div className="glass-pill relative flex h-12 items-center rounded-full px-4 transition focus-within:ring-2 focus-within:ring-slate-900/20">
        {loading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-600" />
        ) : (
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
        )}
        <input
          type="text"
          value={query}
          onFocus={() => results.length > 0 && setOpen(true)}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="地図からスポットを検索して追加…（例: 横浜赤レンガ）"
          className="h-full flex-1 bg-transparent px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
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
      </div>

      {open && results.length > 0 && (
        <div className="glass-panel-strong mt-2 overflow-hidden rounded-2xl p-1.5 animate-popover-in">
          <div className="thin-scroll max-h-72 overflow-y-auto">
            {results.map((place) => (
              <div
                key={place.id}
                className="flex items-center gap-2 rounded-xl px-2.5 py-2 transition hover:bg-slate-900/5"
              >
                <button
                  type="button"
                  onClick={() => handleSelectSpot(place)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    <MapPin className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900">{place.name}</div>
                    <div className="truncate text-[11px] text-slate-500">{place.address}</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectCandidate(place)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200"
                  title="候補メモへ追加"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  候補
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSpot(place)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800"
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

      {open && !loading && query.trim().length >= 2 && results.length === 0 && (
        <div className="glass-panel-strong mt-2 rounded-2xl px-4 py-3 text-center text-xs text-slate-500 animate-popover-in">
          一致するスポットが見つかりませんでした。地名や駅名で検索してみてください。
        </div>
      )}
    </div>
  );
}
