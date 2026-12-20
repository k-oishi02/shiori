import { useEffect, useRef } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap, type Marker } from 'maplibre-gl';
import { Plus, Minus, Maximize2, MapPinPlus, Layers } from 'lucide-react';
import type { AtmosphereMeta, GeoPoint, TripCard } from '../types/trip';

interface MapLibreCanvasProps {
  cards: TripCard[];
  geoByCardId: Record<string, GeoPoint>;
  selectedCardId: string | null;
  atmosphere: AtmosphereMeta;
  rightDrawerOpen: boolean;
  addMode: boolean;
  onToggleAddMode: () => void;
  onSelectCard: (cardId: string) => void;
  onMapClickAdd: (lat: number, lng: number) => void;
  focusTrigger: number;
}

const GSI_PALE_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'gsi-pale': {
      type: 'raster',
      tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 18,
      attribution: '国土地理院',
    },
  },
  layers: [
    {
      id: 'gsi-pale-layer',
      type: 'raster',
      source: 'gsi-pale',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

const ROUTE_SOURCE_ID = 'shiori-route-source';
const ROUTE_CASING_LAYER_ID = 'shiori-route-casing';
const ROUTE_LINE_LAYER_ID = 'shiori-route-line';

export function MapLibreCanvas({
  cards,
  geoByCardId,
  selectedCardId,
  atmosphere,
  rightDrawerOpen,
  addMode,
  onToggleAddMode,
  onSelectCard,
  onMapClickAdd,
  focusTrigger,
}: MapLibreCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const mapReadyRef = useRef(false);
  const addModeRef = useRef(addMode);
  const onMapClickAddRef = useRef(onMapClickAdd);
  const onSelectCardRef = useRef(onSelectCard);

  addModeRef.current = addMode;
  onMapClickAddRef.current = onMapClickAdd;
  onSelectCardRef.current = onSelectCard;

  const computePadding = () => ({
    top: 86,
    bottom: 64,
    left: window.innerWidth >= 768 ? 410 : 32,
    right: rightDrawerOpen && window.innerWidth >= 1024 ? 420 : 48,
  });

  const fitAllPoints = (points: GeoPoint[], animated = true) => {
    const map = mapRef.current;
    if (!map || !points.length) return;
    if (points.length === 1) {
      map.easeTo({
        center: [points[0].lng, points[0].lat],
        zoom: 14,
        padding: computePadding(),
        duration: animated ? 500 : 0,
      });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    points.forEach((p) => bounds.extend([p.lng, p.lat]));
    map.fitBounds(bounds, {
      padding: computePadding(),
      maxZoom: 15,
      duration: animated ? 600 : 0,
    });
  };

  // Initialize map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: GSI_PALE_STYLE,
      center: [139.6368, 35.4581], // Default Yokohama / Kanto
      zoom: 12,
      attributionControl: { compact: true },
    });

    map.on('load', () => {
      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: [] },
        },
      });
      map.addLayer({
        id: ROUTE_CASING_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 7,
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: ROUTE_LINE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': atmosphere.routeColor,
          'line-width': 3.5,
          'line-dasharray': [2, 1.5],
          'line-opacity': 0.95,
        },
      });
      mapReadyRef.current = true;
      map.resize();
    });

    map.on('click', (e) => {
      if (addModeRef.current) {
        onMapClickAddRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    const handleResize = () => map.resize();
    window.addEventListener('resize', handleResize);
    mapRef.current = map;

    return () => {
      window.removeEventListener('resize', handleResize);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  // Update route color when atmosphere changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    if (map.getLayer(ROUTE_LINE_LAYER_ID)) {
      map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-color', atmosphere.routeColor);
    }
  }, [atmosphere.routeColor]);

  // Update markers and route line when cards / geocodes / selection change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const orderedPoints: GeoPoint[] = [];

    cards.forEach((card, index) => {
      const pt = geoByCardId[card.cardId];
      if (!pt) return;
      orderedPoints.push(pt);
      const isActive = card.cardId === selectedCardId;

      const el = document.createElement('div');
      el.className = `shiori-pin${isActive ? ' shiori-pin--active' : ''}`;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `${index + 1}. ${card.title || 'スポット'}`);

      if (isActive) {
        const pulse = document.createElement('div');
        pulse.className = 'pin-pulse';
        pulse.style.background = atmosphere.pinColor;
        el.appendChild(pulse);
      }

      const bubble = document.createElement('div');
      bubble.className = 'shiori-pin-bubble';
      bubble.style.background = isActive ? '#0f172a' : atmosphere.pinColor;
      bubble.textContent = String(index + 1).padStart(2, '0');
      el.appendChild(bubble);

      const dot = document.createElement('div');
      dot.className = 'shiori-pin-dot';
      dot.style.background = isActive ? '#0f172a' : atmosphere.pinColor;
      el.appendChild(dot);

      const label = document.createElement('div');
      label.className = 'shiori-pin-label';
      label.textContent = card.title || 'スポット';
      el.appendChild(label);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectCardRef.current(card.cardId);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([pt.lng, pt.lat])
        .addTo(map);
      markersRef.current.push(marker);
    });

    const updateRoute = () => {
      const src = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
      if (!src) return;
      src.setData({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: orderedPoints.map((p) => [p.lng, p.lat]),
        },
      });
    };

    if (mapReadyRef.current) {
      updateRoute();
    } else {
      map.once('load', updateRoute);
    }
  }, [cards, geoByCardId, selectedCardId, atmosphere.pinColor]);

  // Fit bounds when focusTrigger increments (day switch or explicit Fit click)
  useEffect(() => {
    const pts = cards.map((c) => geoByCardId[c.cardId]).filter(Boolean);
    if (pts.length > 0) {
      fitAllPoints(pts, true);
    }
  }, [focusTrigger]);

  // Fly smoothly to selected spot
  useEffect(() => {
    if (!selectedCardId) return;
    const pt = geoByCardId[selectedCardId];
    const map = mapRef.current;
    if (!pt || !map) return;
    map.easeTo({
      center: [pt.lng, pt.lat],
      zoom: Math.max(map.getZoom(), 13.5),
      padding: computePadding(),
      duration: 500,
    });
  }, [selectedCardId]);

  const mappedPoints = cards.map((c) => geoByCardId[c.cardId]).filter(Boolean);

  return (
    <div className={`fixed inset-0 h-screen w-screen overflow-hidden map-grid-bg ${addMode ? 'map-cursor-add' : ''}`}>
      <div ref={containerRef} className="h-full w-full" />

      {/* Add-mode banner */}
      {addMode && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-30 -translate-x-1/2">
          <div className="glass-panel-strong flex items-center gap-2 rounded-full bg-slate-900/90 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/20">
            <MapPinPlus className="h-4 w-4 text-sky-300" />
            地図上の好きな場所をクリックするとスポットを追加できます
          </div>
        </div>
      )}

      {/* Floating bottom-right map controls */}
      <div
        className={`fixed bottom-7 z-20 flex flex-col items-end gap-2 transition-all duration-200 ${
          rightDrawerOpen ? 'right-[416px]' : 'right-5'
        }`}
      >
        <button
          type="button"
          onClick={onToggleAddMode}
          className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold shadow-lg transition ${
            addMode
              ? 'bg-slate-900 text-white ring-2 ring-sky-300'
              : 'glass-pill text-slate-800 hover:bg-white'
          }`}
          title="地図をクリックしてスポットを追加"
        >
          <MapPinPlus className="h-4 w-4" />
          <span>{addMode ? '追加モード中' : '地図クリックで追加'}</span>
        </button>

        <div className="glass-pill flex flex-col overflow-hidden rounded-2xl">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
            aria-label="拡大"
            title="拡大"
          >
            <Plus className="h-4 w-4" />
          </button>
          <div className="h-px bg-slate-200/80" />
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
            aria-label="縮小"
            title="縮小"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="h-px bg-slate-200/80" />
          <button
            type="button"
            onClick={() => fitAllPoints(mappedPoints, true)}
            className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
            aria-label="全体を表示"
            title="全体を表示"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="hidden items-center gap-1 rounded-full bg-white/75 px-2.5 py-1 text-[10px] font-medium text-slate-500 backdrop-blur sm:inline-flex">
          <Layers className="h-3 w-3" />
          <span>淡色地図（国土地理院）</span>
        </div>
      </div>
    </div>
  );
}
