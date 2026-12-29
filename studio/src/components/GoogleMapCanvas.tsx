import { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Minus,
  Maximize2,
  MapPinPlus,
  KeyRound,
  Layers,
  X,
  Check,
  BookmarkPlus,
  MapPin,
  Loader2,
  AlertCircle,
  ExternalLink,
  Route,
  Lightbulb,
  Heart,
} from 'lucide-react';
import type {
  AdminSession,
  AdminStudioPrefs,
  AtmosphereMeta,
  GeoPoint,
  MapViewport,
  RoomSuggestion,
  TripCard,
} from '../types/trip';
import {
  clearGoogleMapsApiKey,
  getStoredGoogleMapsApiKey,
  loadGoogleMapsApi,
  onGoogleMapsAuthFailure,
  saveGoogleMapsApiKey,
  SHIORI_PALE_MAP_STYLES,
} from '../lib/googleMaps';
import { saveAdminStudioPrefs } from '../lib/firestoreAdmin';
import type {
  RoutePreviewPayload,
  RouteSegmentDisplay,
  TravelMode,
} from '../lib/googleRoutes';
import {
  fetchGooglePlaceDetails,
  formatDistanceLabel,
  type GooglePlaceDetail,
} from '../lib/googlePlaces';
import { computePinLayout } from '../lib/pinLayout';

export interface SearchPinItem extends GooglePlaceDetail {
  letter: string;
}

interface GoogleMapCanvasProps {
  session: AdminSession;
  cards: TripCard[];
  geoByCardId: Record<string, GeoPoint>;
  selectedCardId: string | null;
  atmosphere: AtmosphereMeta;
  rightDrawerOpen: boolean;
  addMode: boolean;
  searchPins: SearchPinItem[];
  hoveredSearchPinId: string | null;
  suggestionPins: Array<{ suggestion: RoomSuggestion; point: GeoPoint }>;
  travelMode: TravelMode;
  routePath: Array<{ lat: number; lng: number }>;
  routeSegments?: RouteSegmentDisplay[];
  routeLoading: boolean;
  routeError: string | null;
  previewRoute?: RoutePreviewPayload | null;
  onChangeTravelMode: (mode: TravelMode) => void;
  onDismissRouteError: () => void;
  onAdoptSuggestion: (s: RoomSuggestion, target: 'day' | 'candidate') => void;
  onDeclineSuggestion: (s: RoomSuggestion) => void;
  onHoverSearchPin: (id: string | null) => void;
  onToggleAddMode: () => void;
  onSelectCard: (cardId: string) => void;
  onMapClickAdd: (lat: number, lng: number) => void;
  onAddPoiSpot: (detail: GooglePlaceDetail) => void;
  onAddPoiCandidate: (detail: GooglePlaceDetail) => void;
  poiAdding?: boolean;
  onGoogleReadyChange: (ready: boolean) => void;
  onViewportChange?: (viewport: MapViewport) => void;
  onUpdateStudioPrefs?: (patch: Partial<AdminStudioPrefs>) => void;
  focusTrigger: number;
  dirty?: boolean;
  mobileView?: 'list' | 'map';
}

type MapStyleMode = 'pale' | 'roadmap' | 'hybrid';

interface PinOverlayHandle {
  setMap: (map: google.maps.Map | null) => void;
  setOffset: (dx: number, dy: number) => void;
  getScreenPoint: () => { x: number; y: number } | null;
}

function createNumberedPinOverlay(
  googleSdk: typeof google,
  position: { lat: number; lng: number },
  content: HTMLElement,
  zIndex: number
): PinOverlayHandle {
  class NumberedPinOverlay extends googleSdk.maps.OverlayView {
    private div: HTMLElement;
    private latLng: google.maps.LatLng;
    private z: number;
    private offsetX = 0;
    private offsetY = 0;

    constructor(pos: { lat: number; lng: number }, el: HTMLElement, idx: number) {
      super();
      this.latLng = new googleSdk.maps.LatLng(pos.lat, pos.lng);
      this.div = el;
      this.z = idx;
      this.div.style.position = 'absolute';
      this.div.style.transform = 'translate(-50%, -100%)';
      this.div.style.zIndex = String(idx);
    }

    onAdd() {
      const panes = this.getPanes();
      panes?.overlayMouseTarget.appendChild(this.div);
    }

    draw() {
      const projection = this.getProjection();
      if (!projection) return;
      const point = projection.fromLatLngToDivPixel(this.latLng);
      if (!point) return;
      this.div.style.left = `${point.x + this.offsetX}px`;
      this.div.style.top = `${point.y + this.offsetY}px`;
      this.div.style.zIndex = String(this.z);
    }

    setOffset(dx: number, dy: number) {
      if (this.offsetX === dx && this.offsetY === dy) return;
      this.offsetX = dx;
      this.offsetY = dy;
      this.draw();
    }

    getScreenPoint(): { x: number; y: number } | null {
      const projection = this.getProjection();
      if (!projection) return null;
      const point = projection.fromLatLngToDivPixel(this.latLng);
      if (!point) return null;
      return { x: point.x, y: point.y };
    }

    onRemove() {
      if (this.div.parentNode) {
        this.div.parentNode.removeChild(this.div);
      }
    }
  }

  return new NumberedPinOverlay(position, content, zIndex);
}

export function GoogleMapCanvas({
  session,
  cards,
  geoByCardId,
  selectedCardId,
  atmosphere,
  rightDrawerOpen,
  addMode,
  searchPins,
  hoveredSearchPinId,
  suggestionPins,
  travelMode,
  routePath,
  routeSegments,
  routeLoading,
  routeError,
  previewRoute,
  onChangeTravelMode,
  onDismissRouteError,
  onAdoptSuggestion,
  onDeclineSuggestion,
  onHoverSearchPin,
  onToggleAddMode,
  onSelectCard,
  onMapClickAdd,
  onAddPoiSpot,
  onAddPoiCandidate,
  poiAdding = false,
  onGoogleReadyChange,
  onViewportChange,
  onUpdateStudioPrefs,
  focusTrigger,
  dirty = false,
  mobileView = 'list',
}: GoogleMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const sdkRef = useRef<typeof google | null>(null);
  const overlaysRef = useRef<PinOverlayHandle[]>([]);
  const spotPinsRef = useRef<
    Array<{ id: string; title: string; overlay: PinOverlayHandle; el: HTMLElement }>
  >([]);
  const selectedCardIdRef = useRef<string | null>(selectedCardId);
  selectedCardIdRef.current = selectedCardId;
  const searchOverlaysRef = useRef<PinOverlayHandle[]>([]);
  const searchPinElsRef = useRef<Map<string, { el: HTMLElement; overlay: PinOverlayHandle; index: number }>>(new Map());
  const poiReqIdRef = useRef(0);
  const suggestionOverlaysRef = useRef<PinOverlayHandle[]>([]);
  const routeCasingRef = useRef<google.maps.Polyline | null>(null);
  const routeLineRef = useRef<google.maps.Polyline | null>(null);
  const segmentPolylinesRef = useRef<google.maps.Polyline[]>([]);
  const previewCasingRef = useRef<google.maps.Polyline | null>(null);
  const previewLineRef = useRef<google.maps.Polyline | null>(null);
  const previewStopsRef = useRef<PinOverlayHandle[]>([]);
  const previewFocusIdsRef = useRef<Set<string> | null>(null);
  const lastFocusKeyRef = useRef<string>('');
  const geoByCardIdRef = useRef<Record<string, GeoPoint>>(geoByCardId);
  geoByCardIdRef.current = geoByCardId;
  const [selectedSuggestion, setSelectedSuggestion] = useState<RoomSuggestion | null>(null);

  const [apiKey, setApiKey] = useState<string>(() => getStoredGoogleMapsApiKey());
  const [draftKey, setDraftKey] = useState<string>(() => getStoredGoogleMapsApiKey());
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [promptDismissed, setPromptDismissed] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyleMode>(
    () => session.studioPrefs?.mapStyle || 'pale'
  );
  const [syncedWithCloud, setSyncedWithCloud] = useState<boolean>(
    Boolean(session.mode === 'cloud' && session.studioPrefs?.googleMapsApiKey)
  );

  // Sync cloud-saved Google Maps API key & map style when session prefs arrive
  useEffect(() => {
    if (session.mode !== 'cloud' || !session.studioPrefs) return;
    const cloudKey = session.studioPrefs.googleMapsApiKey?.trim();
    if (cloudKey && !apiKey) {
      saveGoogleMapsApiKey(cloudKey);
      setApiKey(cloudKey);
      setDraftKey(cloudKey);
      setSyncedWithCloud(true);
    }
    if (session.studioPrefs.mapStyle) {
      setMapStyle(session.studioPrefs.mapStyle);
    }
  }, [session.mode, session.studioPrefs?.googleMapsApiKey, session.studioPrefs?.mapStyle]);

  // Native Google Maps POI click preview
  const [poiDetail, setPoiDetail] = useState<GooglePlaceDetail | null>(null);
  const [poiLoading, setPoiLoading] = useState(false);

  const addModeRef = useRef(addMode);
  const onMapClickAddRef = useRef(onMapClickAdd);
  const onAddPoiSpotRef = useRef(onAddPoiSpot);
  const onSelectCardRef = useRef(onSelectCard);
  const onViewportChangeRef = useRef(onViewportChange);
  const onHoverSearchPinRef = useRef(onHoverSearchPin);
  const applyPinLayoutRef = useRef<() => void>(() => {
    const entries = spotPinsRef.current;
    if (entries.length === 0) return;
    const focusSet = previewFocusIdsRef.current;
    const visibleEntries = focusSet
      ? entries.filter((entry) => focusSet.has(entry.id))
      : entries;
    for (const entry of entries) {
      entry.el.style.display = focusSet && !focusSet.has(entry.id) ? 'none' : '';
    }
    if (visibleEntries.length === 0) return;
    const inputs: Array<{ id: string; x: number; y: number; labelWidth: number }> = [];
    for (const entry of visibleEntries) {
      const pt = entry.overlay.getScreenPoint();
      if (!pt) continue;
      inputs.push({
        id: entry.id,
        x: pt.x,
        y: pt.y,
        labelWidth: Math.min(132, Math.max(48, entry.title.length * 10.5 + 18)),
      });
    }
    if (inputs.length === 0) return;
    const layout = computePinLayout(inputs, selectedCardIdRef.current);
    for (const entry of visibleEntries) {
      const res = layout[entry.id];
      if (!res) continue;
      entry.overlay.setOffset(res.offsetX, res.offsetY);
      entry.el.classList.toggle('shiori-pin--label-hidden', focusSet ? false : !res.showLabel);
    }
  });
  addModeRef.current = addMode;
  onMapClickAddRef.current = onMapClickAdd;
  onAddPoiSpotRef.current = onAddPoiSpot;
  onSelectCardRef.current = onSelectCard;
  onViewportChangeRef.current = onViewportChange;
  onHoverSearchPinRef.current = onHoverSearchPin;

  const computePadding = (): google.maps.Padding => ({
    top: 86,
    bottom: 72,
    left: window.innerWidth >= 768 ? 410 : 32,
    right: rightDrawerOpen && window.innerWidth >= 1024 ? 420 : 48,
  });

  const fitAllPoints = (points: GeoPoint[]) => {
    const map = mapRef.current;
    const sdk = sdkRef.current;
    if (!map || !sdk || !points.length) return;
    if (points.length === 1) {
      map.panTo({ lat: points[0].lat, lng: points[0].lng });
      map.setZoom(14);
      const padLeft = window.innerWidth >= 1024 ? 404 : window.innerWidth >= 768 ? 364 : 0;
      const padRight = rightDrawerOpen && window.innerWidth >= 768 ? (window.innerWidth >= 1024 ? 416 : 364) : 0;
      const offsetX = Math.round((padRight - padLeft) / 2);
      if (offsetX !== 0) map.panBy(offsetX, 0);
      return;
    }
    const bounds = new sdk.maps.LatLngBounds();
    points.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    map.fitBounds(bounds, computePadding());
  };

  // Subscribe to Google Maps auth failures
  useEffect(() => {
    return onGoogleMapsAuthFailure(() => {
      setErrorText(
        'Google Maps API キーの認証に失敗しました。請求先設定・有効なAPI（Maps JavaScript API / Places API）・HTTPリファラー制限を確認してください。'
      );
      setReady(false);
      onGoogleReadyChange(false);
    });
  }, [onGoogleReadyChange]);

  useEffect(() => {
    if (errorText) {
      setPromptDismissed(false);
    }
  }, [errorText]);

  // Load Google Maps SDK & initialize map
  useEffect(() => {
    let cancelled = false;
    if (!apiKey) {
      setReady(false);
      onGoogleReadyChange(false);
      return;
    }

    setLoading(true);
    setErrorText(null);

    const listeners: google.maps.MapsEventListener[] = [];

    loadGoogleMapsApi(apiKey)
      .then((sdk) => {
        if (cancelled || !containerRef.current) return;
        sdkRef.current = sdk;

        const map = new sdk.maps.Map(containerRef.current, {
          center: { lat: 35.4581, lng: 139.6368 },
          zoom: 12,
          styles: SHIORI_PALE_MAP_STYLES,
          mapTypeId: 'roadmap',
          disableDefaultUI: true,
          clickableIcons: true,
          gestureHandling: 'greedy',
        });

        routeCasingRef.current = new sdk.maps.Polyline({
          map,
          geodesic: true,
          strokeColor: '#ffffff',
          strokeOpacity: 0.92,
          strokeWeight: 7,
          zIndex: 1,
        });

        routeLineRef.current = new sdk.maps.Polyline({
          map,
          geodesic: true,
          strokeColor: atmosphere.routeColor,
          strokeOpacity: 0,
          strokeWeight: 3.5,
          icons: [
            {
              icon: {
                path: 'M 0,-1 0,1',
                strokeOpacity: 0.95,
                scale: 3,
                strokeColor: atmosphere.routeColor,
              },
              offset: '0',
              repeat: '14px',
            },
          ],
          zIndex: 2,
        });

        const idleListener = map.addListener('idle', () => {
          applyPinLayoutRef.current();
          const c = map.getCenter();
          if (c && onViewportChangeRef.current) {
            const b = map.getBounds();
            const bounds = b
              ? {
                  south: b.getSouthWest().lat(),
                  west: b.getSouthWest().lng(),
                  north: b.getNorthEast().lat(),
                  east: b.getNorthEast().lng(),
                }
              : undefined;
            onViewportChangeRef.current({
              center: { lat: c.lat(), lng: c.lng() },
              bounds,
            });
          }
        });
        let zoomRafId = 0;
        const zoomListener = map.addListener('zoom_changed', () => {
          cancelAnimationFrame(zoomRafId);
          zoomRafId = requestAnimationFrame(() => applyPinLayoutRef.current());
        });
        const clickListener = map.addListener('click', (e: google.maps.MapMouseEvent & { placeId?: string }) => {
          setSelectedSuggestion(null);
          if (e.placeId) {
            e.stop?.();
            const reqId = ++poiReqIdRef.current;
            setPoiLoading(true);
            setPoiDetail(null);
            void fetchGooglePlaceDetails(e.placeId, map)
              .then((detail) => {
                if (cancelled || poiReqIdRef.current !== reqId || !detail) return;
                if (addModeRef.current) {
                  onAddPoiSpotRef.current(detail);
                } else {
                  setPoiDetail(detail);
                }
              })
              .finally(() => {
                if (!cancelled && poiReqIdRef.current === reqId) setPoiLoading(false);
              });
            return;
          }

          poiReqIdRef.current += 1;
          setPoiLoading(false);
          setPoiDetail(null);
          if (addModeRef.current && e.latLng) {
            onMapClickAddRef.current(e.latLng.lat(), e.latLng.lng());
          }
        });
        listeners.push(idleListener, zoomListener, clickListener);
        listeners.push({
          remove: () => cancelAnimationFrame(zoomRafId),
        } as google.maps.MapsEventListener);

        mapRef.current = map;
        setReady(true);
        setLoading(false);
        onGoogleReadyChange(true);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setLoading(false);
        setReady(false);
        setErrorText(err.message);
        onGoogleReadyChange(false);
      });

    return () => {
      cancelled = true;
      listeners.forEach((l) => l.remove());
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = [];
      spotPinsRef.current = [];
      searchOverlaysRef.current.forEach((o) => o.setMap(null));
      searchOverlaysRef.current = [];
      suggestionOverlaysRef.current.forEach((o) => o.setMap(null));
      suggestionOverlaysRef.current = [];
      routeCasingRef.current?.setMap(null);
      routeLineRef.current?.setMap(null);
      segmentPolylinesRef.current.forEach((p) => p.setMap(null));
      segmentPolylinesRef.current = [];
      previewCasingRef.current?.setMap(null);
      previewCasingRef.current = null;
      previewLineRef.current?.setMap(null);
      previewLineRef.current = null;
      previewStopsRef.current.forEach((o) => o.setMap(null));
      previewStopsRef.current = [];
      mapRef.current = null;
    };
  }, [apiKey]);

  // Apply map style mode (pale / roadmap / hybrid)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (mapStyle === 'pale') {
      map.setMapTypeId('roadmap');
      map.setOptions({ styles: SHIORI_PALE_MAP_STYLES });
    } else if (mapStyle === 'roadmap') {
      map.setMapTypeId('roadmap');
      map.setOptions({ styles: [] });
    } else {
      map.setMapTypeId('hybrid');
      map.setOptions({ styles: [] });
    }
  }, [mapStyle, ready]);

  // Update route polyline style (solid for real Google Routes, dashed for straight line)
  useEffect(() => {
    const line = routeLineRef.current;
    if (!line || !ready) return;
    if (travelMode === 'STRAIGHT') {
      line.setOptions({
        strokeColor: atmosphere.routeColor,
        strokeOpacity: 0,
        strokeWeight: 3.5,
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 0.95,
              scale: 3,
              strokeColor: atmosphere.routeColor,
            },
            offset: '0',
            repeat: '14px',
          },
        ],
      });
    } else {
      line.setOptions({
        strokeColor: atmosphere.routeColor,
        strokeOpacity: 0.92,
        strokeWeight: 4.5,
        icons: [],
      });
    }
  }, [atmosphere.routeColor, travelMode, ready]);

  // Apply real routePath or straight-line path
  useEffect(() => {
    if (!ready) return;
    const fallbackPath = cards
      .map((c) => geoByCardId[c.cardId])
      .filter(Boolean)
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    const activePath = routePath.length >= 2 ? routePath : fallbackPath;
    routeCasingRef.current?.setPath(activePath);
    routeLineRef.current?.setPath(activePath);
  }, [routePath, cards, geoByCardId, ready]);

  // Render per-leg multi-modal polylines in AUTO mode (railroad ties, road, walk, ferry curve, flight arc)
  useEffect(() => {
    const map = mapRef.current;
    const sdk = sdkRef.current;

    segmentPolylinesRef.current.forEach((p) => p.setMap(null));
    segmentPolylinesRef.current = [];

    if (!map || !sdk || !ready) return;

    const hasFocus = Boolean(previewFocusIdsRef.current && previewFocusIdsRef.current.size > 0);
    const useSegments = travelMode === 'AUTO' && Boolean(routeSegments && routeSegments.length > 0);

    if (!useSegments) {
      routeCasingRef.current?.setVisible(!hasFocus);
      routeLineRef.current?.setVisible(!hasFocus);
      return;
    }

    routeCasingRef.current?.setVisible(false);
    routeLineRef.current?.setVisible(false);

    const visible = !hasFocus;
    for (const seg of routeSegments || []) {
      if (seg.path.length < 2) continue;
      if (seg.transitMode === 'TRAIN') {
        // Dark indigo rail bed + inner white railroad-tie dashes
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#4f46e5',
            strokeOpacity: 0.92,
            strokeWeight: 7,
            zIndex: 5,
            clickable: false,
            visible,
          }),
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#ffffff',
            strokeOpacity: 0,
            strokeWeight: 3,
            zIndex: 6,
            clickable: false,
            visible,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.96,
                  scale: 2.2,
                  strokeColor: '#ffffff',
                },
                offset: '0',
                repeat: '12px',
              },
            ],
          })
        );
      } else if (seg.transitMode === 'DRIVE') {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#ffffff',
            strokeOpacity: 0.9,
            strokeWeight: 8,
            zIndex: 4,
            clickable: false,
            visible,
          }),
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#10b981',
            strokeOpacity: 0.94,
            strokeWeight: 4.5,
            zIndex: 5,
            clickable: false,
            visible,
          })
        );
      } else if (seg.transitMode === 'BUS') {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#ffffff',
            strokeOpacity: 0.9,
            strokeWeight: 8,
            zIndex: 4,
            clickable: false,
            visible,
          }),
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#f59e0b',
            strokeOpacity: 0.94,
            strokeWeight: 4.5,
            zIndex: 5,
            clickable: false,
            visible,
          })
        );
      } else if (seg.transitMode === 'WALK') {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#64748b',
            strokeOpacity: 0,
            strokeWeight: 3,
            zIndex: 5,
            clickable: false,
            visible,
            icons: [
              {
                icon: {
                  path: sdk.maps.SymbolPath.CIRCLE,
                  fillColor: '#64748b',
                  fillOpacity: 0.95,
                  strokeColor: '#ffffff',
                  strokeWeight: 1,
                  scale: 2.2,
                },
                offset: '0',
                repeat: '9px',
              },
            ],
          })
        );
      } else if (seg.transitMode === 'FERRY') {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#ffffff',
            strokeOpacity: 0.88,
            strokeWeight: 7,
            zIndex: 4,
            clickable: false,
            visible,
          }),
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#06b6d4',
            strokeOpacity: 0,
            strokeWeight: 3.5,
            zIndex: 5,
            clickable: false,
            visible,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.96,
                  scale: 3,
                  strokeColor: '#06b6d4',
                },
                offset: '0',
                repeat: '14px',
              },
            ],
          })
        );
      } else if (seg.transitMode === 'AIRPLANE') {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#ffffff',
            strokeOpacity: 0.82,
            strokeWeight: 7,
            zIndex: 3,
            clickable: false,
            visible,
          }),
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: '#0284c7',
            strokeOpacity: 0,
            strokeWeight: 3.5,
            zIndex: 4,
            clickable: false,
            visible,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.95,
                  scale: 3.2,
                  strokeColor: '#0284c7',
                },
                offset: '0',
                repeat: '18px',
              },
            ],
          })
        );
      } else {
        segmentPolylinesRef.current.push(
          new sdk.maps.Polyline({
            map,
            path: seg.path,
            strokeColor: atmosphere.routeColor,
            strokeOpacity: 0,
            strokeWeight: 3.5,
            zIndex: 3,
            clickable: false,
            visible,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.9,
                  scale: 2.8,
                  strokeColor: atmosphere.routeColor,
                },
                offset: '0',
                repeat: '14px',
              },
            ],
          })
        );
      }
    }

    return () => {
      segmentPolylinesRef.current.forEach((p) => p.setMap(null));
      segmentPolylinesRef.current = [];
    };
  }, [routeSegments, travelMode, atmosphere.routeColor, ready]);

  // Render hovered/focused route candidate preview polyline, via-stop markers & focus mode
  useEffect(() => {
    const map = mapRef.current;
    const sdk = sdkRef.current;

    previewCasingRef.current?.setMap(null);
    previewCasingRef.current = null;
    previewLineRef.current?.setMap(null);
    previewLineRef.current = null;
    previewStopsRef.current.forEach((o) => o.setMap(null));
    previewStopsRef.current = [];

    const focusIds = previewRoute?.focusCardIds?.filter(Boolean) || [];
    const hasFocus = focusIds.length > 0;
    previewFocusIdsRef.current = hasFocus ? new Set(focusIds) : null;
    const usingAutoSegments = segmentPolylinesRef.current.length > 0;
    routeCasingRef.current?.setVisible(!hasFocus && !usingAutoSegments);
    routeLineRef.current?.setVisible(!hasFocus && !usingAutoSegments);
    segmentPolylinesRef.current.forEach((p) => p.setVisible(!hasFocus));
    applyPinLayoutRef.current();

    if (!map || !sdk || !ready || !previewRoute) {
      lastFocusKeyRef.current = '';
      return;
    }

    const focusKey = focusIds.join('|');
    if (focusKey && focusKey !== lastFocusKeyRef.current) {
      const focusPoints: GeoPoint[] = focusIds
        .map((id) => geoByCardIdRef.current[id])
        .filter((p): p is GeoPoint => Boolean(p));
      if (focusPoints.length === 0 && previewRoute.path.length >= 2) {
        focusPoints.push(
          { lat: previewRoute.path[0].lat, lng: previewRoute.path[0].lng, source: 'manual' },
          {
            lat: previewRoute.path[previewRoute.path.length - 1].lat,
            lng: previewRoute.path[previewRoute.path.length - 1].lng,
            source: 'manual',
          }
        );
      }
      if (focusPoints.length > 0) {
        fitAllPoints(focusPoints);
      }
      lastFocusKeyRef.current = focusKey;
    } else if (!focusKey) {
      lastFocusKeyRef.current = '';
    }

    if (previewRoute.path.length < 2) {
      return;
    }

    const casing = new sdk.maps.Polyline({
      map,
      path: previewRoute.path,
      strokeColor: '#ffffff',
      strokeOpacity: 0.95,
      strokeWeight: 9,
      zIndex: 45,
      clickable: false,
    });
    const line = new sdk.maps.Polyline({
      map,
      path: previewRoute.path,
      strokeColor: previewRoute.color,
      strokeOpacity: previewRoute.dashed ? 0 : 0.96,
      strokeWeight: previewRoute.dashed ? 4 : 5,
      zIndex: 46,
      clickable: false,
      ...(previewRoute.dashed
        ? {
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.98,
                  scale: 3.5,
                  strokeColor: previewRoute.color,
                },
                offset: '0',
                repeat: '16px',
              },
            ],
          }
        : {}),
    });
    previewCasingRef.current = casing;
    previewLineRef.current = line;

    (previewRoute.stops || []).forEach((stop) => {
      const el = document.createElement('div');
      el.style.display = 'inline-flex';
      el.style.alignItems = 'center';
      el.style.gap = '4px';
      el.style.padding = '2px 8px';
      el.style.borderRadius = '9999px';
      el.style.background = '#ffffff';
      el.style.border = `2px solid ${previewRoute.color}`;
      el.style.boxShadow = '0 4px 12px rgba(15, 23, 42, 0.18)';
      el.style.color = '#1e293b';
      el.style.fontSize = '10px';
      el.style.fontWeight = '700';
      el.style.whiteSpace = 'nowrap';
      el.style.pointerEvents = 'none';
      el.textContent = `経由: ${stop.name}`;

      const overlay = createNumberedPinOverlay(sdk, { lat: stop.lat, lng: stop.lng }, el, 48);
      overlay.setMap(map);
      previewStopsRef.current.push(overlay);
    });

    return () => {
      previewCasingRef.current?.setMap(null);
      previewCasingRef.current = null;
      previewLineRef.current?.setMap(null);
      previewLineRef.current = null;
      previewStopsRef.current.forEach((o) => o.setMap(null));
      previewStopsRef.current = [];
    };
  }, [previewRoute, ready]);

  // Render numbered HTML pins & polyline
  useEffect(() => {
    const map = mapRef.current;
    const sdk = sdkRef.current;
    if (!map || !sdk || !ready) return;

    overlaysRef.current.forEach((o) => o.setMap(null));
    overlaysRef.current = [];
    spotPinsRef.current = [];

    const orderedPoints: GeoPoint[] = [];

    cards.forEach((card, index) => {
      const pt = geoByCardId[card.cardId];
      if (!pt) return;
      orderedPoints.push(pt);
      const isActive = card.cardId === selectedCardId;

      const el = document.createElement('div');
      el.className = `shiori-pin${isActive ? ' shiori-pin--active' : ''}`;
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${index + 1}. ${card.title || 'スポット'}`);

      if (isActive) {
        const pulse = document.createElement('div');
        pulse.className = 'pin-pulse';
        pulse.style.background = atmosphere.pinColor;
        el.appendChild(pulse);
      }

      const bubble = document.createElement('div');
      bubble.className = 'shiori-pin-bubble';
      bubble.style.background = isActive ? '#6e7be2' : atmosphere.pinColor;
      bubble.textContent = String(index + 1).padStart(2, '0');
      el.appendChild(bubble);

      const dot = document.createElement('div');
      dot.className = 'shiori-pin-dot';
      dot.style.background = isActive ? '#6e7be2' : atmosphere.pinColor;
      el.appendChild(dot);

      const label = document.createElement('div');
      label.className = 'shiori-pin-label';
      label.textContent = card.title || 'スポット';
      el.appendChild(label);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectCardRef.current(card.cardId);
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          onSelectCardRef.current(card.cardId);
        }
      });

      const overlay = createNumberedPinOverlay(sdk, { lat: pt.lat, lng: pt.lng }, el, isActive ? 50 : 10 + index);
      overlay.setMap(map);
      overlaysRef.current.push(overlay);
      spotPinsRef.current.push({
        id: card.cardId,
        title: card.title || 'スポット',
        overlay,
        el,
      });
    });

    const rafId = requestAnimationFrame(() => applyPinLayoutRef.current());
    return () => {
      cancelAnimationFrame(rafId);
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = [];
      spotPinsRef.current = [];
    };
  }, [cards, geoByCardId, selectedCardId, atmosphere.pinColor, ready]);

  // Reconcile selectedSuggestion if suggestion disappears or is adopted/declined remotely
  useEffect(() => {
    if (!selectedSuggestion) return;
    const stillPresent = suggestionPins.some(
      (p) => p.suggestion.roomId === selectedSuggestion.roomId && p.suggestion.id === selectedSuggestion.id
    );
    if (!stillPresent) setSelectedSuggestion(null);
  }, [suggestionPins, selectedSuggestion]);

  // Render participant suggestion pins (amber lightbulb)
  useEffect(() => {
    const map = mapRef.current;
    const sdk = sdkRef.current;
    if (!map || !sdk || !ready) return;

    suggestionOverlaysRef.current.forEach((o) => o.setMap(null));
    suggestionOverlaysRef.current = [];

    suggestionPins.forEach(({ suggestion, point }, idx) => {
      const el = document.createElement('div');
      el.className = 'shiori-suggestion-pin';
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', `提案: ${suggestion.title}`);

      const bubble = document.createElement('div');
      bubble.className = 'shiori-suggestion-pin-bubble';
      bubble.textContent = '💡';
      el.appendChild(bubble);

      const label = document.createElement('div');
      label.className = 'shiori-suggestion-pin-label';
      label.textContent = suggestion.title;
      el.appendChild(label);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setPoiDetail(null);
        setSelectedSuggestion(suggestion);
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          setPoiDetail(null);
          setSelectedSuggestion(suggestion);
        }
      });

      const overlay = createNumberedPinOverlay(
        sdk,
        { lat: point.lat, lng: point.lng },
        el,
        25 + idx
      );
      overlay.setMap(map);
      suggestionOverlaysRef.current.push(overlay);
    });
    return () => {
      suggestionOverlaysRef.current.forEach((o) => o.setMap(null));
      suggestionOverlaysRef.current = [];
    };
  }, [suggestionPins, ready]);

  // Render temporary rose-pink comparison pins for chain-store area search
  useEffect(() => {
    const map = mapRef.current;
    const sdk = sdkRef.current;
    if (!map || !sdk || !ready) return;

    searchOverlaysRef.current.forEach((o) => o.setMap(null));
    searchOverlaysRef.current = [];
    searchPinElsRef.current.clear();

    searchPins.forEach((pin, index) => {
      const el = document.createElement('div');
      el.className = 'shiori-search-pin';
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${pin.letter}. ${pin.name}`);

      const bubble = document.createElement('div');
      bubble.className = 'shiori-search-pin-bubble';
      bubble.textContent = pin.letter;
      el.appendChild(bubble);

      const label = document.createElement('div');
      label.className = 'shiori-search-pin-label';
      label.textContent = pin.name;
      el.appendChild(label);

      el.addEventListener('mouseenter', () => onHoverSearchPinRef.current(pin.id));
      el.addEventListener('mouseleave', () => onHoverSearchPinRef.current(null));
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setSelectedSuggestion(null);
        setPoiDetail(pin);
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          setSelectedSuggestion(null);
          setPoiDetail(pin);
        }
      });

      const overlay = createNumberedPinOverlay(
        sdk,
        { lat: pin.lat, lng: pin.lng },
        el,
        30 + index
      );
      overlay.setMap(map);
      searchOverlaysRef.current.push(overlay);
      searchPinElsRef.current.set(pin.id, { el, overlay, index });
    });
    return () => {
      searchOverlaysRef.current.forEach((o) => o.setMap(null));
      searchOverlaysRef.current = [];
      searchPinElsRef.current.clear();
    };
  }, [searchPins, ready]);

  // Update hovered state on existing search pin overlays without rebuilding DOM
  useEffect(() => {
    searchPinElsRef.current.forEach(({ el, index }, id) => {
      const active = id === hoveredSearchPinId;
      el.classList.toggle('shiori-search-pin--active', active);
      el.style.zIndex = String(active ? 80 : 30 + index);
    });
  }, [hoveredSearchPinId, searchPins]);

  // Fit bounds on day change or explicit focus trigger
  useEffect(() => {
    if (!ready) return;
    const pts = cards.map((c) => geoByCardId[c.cardId]).filter(Boolean);
    if (pts.length > 0) fitAllPoints(pts);
  }, [focusTrigger, ready]);

  // Pan to selected card smoothly
  useEffect(() => {
    if (!selectedCardId || !ready) return;
    const pt = geoByCardId[selectedCardId];
    const map = mapRef.current;
    if (!pt || !map) return;
    map.panTo({ lat: pt.lat, lng: pt.lng });
    if ((map.getZoom() || 0) < 14) map.setZoom(14);
    const padLeft = window.innerWidth >= 1024 ? 404 : window.innerWidth >= 768 ? 364 : 0;
    const padRight = rightDrawerOpen && window.innerWidth >= 768 ? (window.innerWidth >= 1024 ? 416 : 364) : 0;
    const offsetX = Math.round((padRight - padLeft) / 2);
    if (offsetX !== 0) map.panBy(offsetX, 0);
  }, [selectedCardId, ready]);

  // Capture-phase Escape ONLY for the modal API key dialog
  useEffect(() => {
    if (!keyModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setKeyModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [keyModalOpen]);

  // Bubble-phase Escape for non-modal map preview pills (after popovers & transit editors)
  useEffect(() => {
    if (!poiDetail && !selectedSuggestion) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-studio-modal]') || document.querySelector('[data-transit-editor]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (poiDetail) setPoiDetail(null);
      else if (selectedSuggestion) setSelectedSuggestion(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [poiDetail, selectedSuggestion]);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingKey) return;
    const cleaned = draftKey.trim();
    const shouldReload = Boolean(cleaned && apiKey && cleaned !== apiKey);
    if (
      shouldReload &&
      dirty &&
      typeof window !== 'undefined' &&
      !window.confirm('未保存の変更があります。APIキーを切り替えてページを再読み込みしますか？')
    ) {
      return;
    }
    setSavingKey(true);
    try {
      saveGoogleMapsApiKey(cleaned);
      onUpdateStudioPrefs?.({ googleMapsApiKey: cleaned });
      if (session.mode === 'cloud') {
        const ok = await saveAdminStudioPrefs(session.uid, { googleMapsApiKey: cleaned });
        setSyncedWithCloud(ok && Boolean(cleaned));
      }
      setApiKey(cleaned);
      setKeyModalOpen(false);
      if (!cleaned) {
        setReady(false);
        onGoogleReadyChange(false);
      } else if (shouldReload) {
        // Reload only after cloud preferences have finished persisting
        window.location.reload();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearKey = () => {
    clearGoogleMapsApiKey();
    setDraftKey('');
    setApiKey('');
    setReady(false);
    setErrorText(null);
    setPromptDismissed(false);
    setKeyModalOpen(false);
    setSyncedWithCloud(false);
    onUpdateStudioPrefs?.({ googleMapsApiKey: '' });
    if (session.mode === 'cloud') {
      void saveAdminStudioPrefs(session.uid, { googleMapsApiKey: '' });
    }
    onGoogleReadyChange(false);
  };

  const handleChangeMapStyle = (mode: MapStyleMode) => {
    setMapStyle(mode);
    onUpdateStudioPrefs?.({ mapStyle: mode });
    if (session.mode === 'cloud') {
      void saveAdminStudioPrefs(session.uid, { mapStyle: mode });
    }
  };

  const mappedPoints = cards.map((c) => geoByCardId[c.cardId]).filter(Boolean);

  return (
    <div className={`fixed inset-0 h-screen w-screen overflow-hidden map-grid-bg ${addMode ? 'map-cursor-add' : ''}`}>
      <div ref={containerRef} className="h-full w-full" />

      {/* API Key Setup Overlay when no key or auth failure */}
      {(!apiKey || errorText) && !promptDismissed && (
        <div
          className={`fixed inset-0 z-30 items-center justify-center bg-slate-900/15 p-4 backdrop-blur-[2px] md:pointer-events-none md:z-10 md:flex md:bg-transparent md:p-6 md:pl-[372px] md:backdrop-blur-none lg:pl-[404px] ${
            mobileView === 'map' ? 'flex' : 'hidden md:flex'
          } ${rightDrawerOpen ? 'md:hidden xl:flex xl:pr-[424px]' : ''}`}
        >
          <form
            onSubmit={handleSaveKey}
            className="glass-panel-strong pointer-events-auto w-full max-w-[440px] rounded-[28px] p-7 text-slate-900 animate-popover-in"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#6e7be2] text-white shadow-sm">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold">Google Maps API キーを設定</h2>
                  <p className="text-xs text-slate-500">キーはブラウザ内にのみ安全に保存されます</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPromptDismissed(true)}
                className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="あとで設定する"
                title="あとで設定する（右下のAPIキーからいつでも開けます）"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {errorText && (
              <div className="mb-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50/95 p-3 text-xs leading-relaxed text-rose-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorText}</span>
              </div>
            )}

            <input
              type="password"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              placeholder="AIzaSy...（Google Maps API キー）"
              className="w-full rounded-2xl bg-white px-4 py-3 font-mono text-xs text-slate-900 ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none"
              autoFocus
            />

            <button
              type="submit"
              disabled={!draftKey.trim() || savingKey}
              className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#6e7be2] text-sm font-semibold text-white transition hover:bg-[#5c6ad8] disabled:opacity-45"
            >
              <Check className="h-4 w-4" />
              {savingKey ? '保存中…' : '保存して Google マップを表示'}
            </button>

            <details className="mt-5 rounded-2xl bg-slate-50/90 p-3.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-200/70">
              <summary className="cursor-pointer font-bold text-slate-700">
                実質 0円で使うための 3ステップ設定ガイド
              </summary>
              <ol className="mt-2.5 list-decimal space-y-1.5 pl-4">
                <li>
                  <a
                    href="https://console.cloud.google.com/apis/library"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 font-semibold text-sky-700 hover:underline"
                  >
                    Google Cloud Console
                    <ExternalLink className="h-3 w-3" />
                  </a>{' '}
                  で <code>Maps JavaScript API</code>・<code>Places API (New)</code>・<code>Geocoding API</code>・<code>Routes API</code>（実ルート表示用）を有効化。
                </li>
                <li>
                  認証情報で API キーを作成し、HTTP リファラー制限に <code>http://localhost:4173/*</code> と{' '}
                  <code>https://k-oishi02.github.io/*</code> を登録。
                </li>
                <li>
                  各 API の1日クォータ上限を <strong>200</strong> に設定すれば、月間無料枠（10,000回）を超えないため課金 0円に固定できます。
                </li>
              </ol>
            </details>
          </form>
        </div>
      )}

      {/* Loading Indicator */}
      {loading && apiKey && !errorText && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-20 -translate-x-1/2">
          <div className="glass-pill flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-slate-700">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
            Google マップを読み込み中…
          </div>
        </div>
      )}

      {/* Unified Map Status & Preview Overlay Stack (zero mutual occlusion or drawer overlap) */}
      {(poiLoading || poiDetail || selectedSuggestion || (routeError && travelMode !== 'STRAIGHT') || (addMode && ready) || (ready && previewRoute)) && (
        <div
          className={`pointer-events-none fixed top-[72px] left-4 right-4 z-[25] mx-auto max-w-[480px] flex-col items-center gap-2 ${
            rightDrawerOpen
              ? mobileView === 'list'
                ? 'hidden xl:flex'
                : 'flex md:hidden xl:flex'
              : mobileView === 'list'
                ? 'hidden md:flex'
                : 'flex'
          } ${
            rightDrawerOpen
              ? 'xl:left-[404px] xl:right-[420px]'
              : 'md:left-[372px] md:right-4 lg:left-[404px] lg:right-4'
          }`}
        >
          {/* Native Google Maps POI Click Preview Pill */}
          {(poiLoading || poiDetail) && (
            <div className="pointer-events-auto w-full animate-popover-in">
              <div className="glass-panel-strong flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-2.5 text-slate-900">
                {poiLoading ? (
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                    スポット情報を取得中…
                  </div>
                ) : poiDetail ? (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                        <MapPin className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-900">{poiDetail.name}</div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                          {poiDetail.distanceKm != null && (
                            <span className="shrink-0 rounded-full bg-rose-50 px-1.5 py-0.5 font-bold text-rose-600 tabular-time">
                              {formatDistanceLabel(poiDetail.distanceKm)}
                            </span>
                          )}
                          <span className="truncate">{poiDetail.address}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={poiAdding}
                        onClick={() => {
                          if (poiAdding) return;
                          onAddPoiSpot(poiDetail);
                          setPoiDetail(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#6e7be2] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8] disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        日程へ
                      </button>
                      <button
                        type="button"
                        disabled={poiAdding}
                        onClick={() => {
                          if (poiAdding) return;
                          onAddPoiCandidate(poiDetail);
                          setPoiDetail(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        候補
                      </button>
                      <button
                        type="button"
                        onClick={() => setPoiDetail(null)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        aria-label="閉じる"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          )}

          {/* Participant Suggestion Pin Preview Pill */}
          {selectedSuggestion && (
            <div className="pointer-events-auto w-full animate-popover-in">
              <div className="glass-panel-strong flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-200 px-4 py-2.5 text-slate-900">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                    <Lightbulb className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-800">{selectedSuggestion.title}</div>
                    <div className="flex items-center gap-1.5 text-[10px] text-amber-800">
                      <span>{selectedSuggestion.creatorName}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                        {selectedSuggestion.likesCount}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onAdoptSuggestion(selectedSuggestion, 'day');
                      setSelectedSuggestion(null);
                    }}
                    className="rounded-xl bg-[#6e7be2] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8]"
                  >
                    日程へ採用
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAdoptSuggestion(selectedSuggestion, 'candidate');
                      setSelectedSuggestion(null);
                    }}
                    className="rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
                  >
                    候補へ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeclineSuggestion(selectedSuggestion);
                      setSelectedSuggestion(null);
                    }}
                    className="rounded-xl bg-slate-100 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                  >
                    見送り
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedSuggestion(null)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                    aria-label="閉じる"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Routes API error banner */}
          {routeError && travelMode !== 'STRAIGHT' && (
            <div className="pointer-events-auto w-full max-w-[460px] animate-popover-in">
              <div className="glass-panel-strong flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/95 px-4 py-2.5 text-[11px] leading-relaxed font-medium text-amber-950 shadow-lg">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span className="flex-1 break-words">{routeError}</span>
                <button
                  type="button"
                  onClick={onDismissRouteError}
                  className="shrink-0 rounded-lg p-1 text-amber-700 transition hover:bg-amber-100 hover:text-amber-950"
                  aria-label="ルートエラーを閉じる"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Add-mode banner */}
          {addMode && ready && (
            <div className="pointer-events-none flex w-full max-w-[460px] justify-center">
              <div className="glass-panel-strong flex items-center gap-2 rounded-full bg-[#6e7be2]/95 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/30">
                <MapPinPlus className="h-4 w-4 shrink-0 text-sky-300" />
                <span className="truncate">地図上の場所をクリックしてスポット追加</span>
              </div>
            </div>
          )}

          {/* Floating Route Preview Badge */}
          {ready && previewRoute && (
            <div className="pointer-events-none flex w-full max-w-[460px] justify-center animate-popover-in">
              <div className="glass-panel-strong flex max-w-full items-center gap-2 rounded-full border border-white/90 px-3.5 py-2 text-[11px] font-bold text-slate-800 shadow-lg">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white"
                  style={{ backgroundColor: previewRoute.color }}
                />
                <span className="truncate">プレビュー中: {previewRoute.label}</span>
                {previewRoute.meta && (
                  <span className="tabular-time shrink-0 text-[10px] font-semibold text-slate-500">
                    {previewRoute.meta}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Floating Bottom-Right Controls */}
      <div
        className={`fixed bottom-7 z-20 flex-col items-end gap-2 transition-all duration-200 ${
          mobileView === 'map' ? 'flex' : 'hidden md:flex'
        } ${rightDrawerOpen ? 'md:hidden lg:flex lg:right-[416px] right-5' : 'right-5'}`}
      >
        {ready && (
          <>
            <button
              type="button"
              onClick={onToggleAddMode}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold shadow-lg transition ${
                addMode
                  ? 'bg-[#6e7be2] text-white ring-2 ring-[#c7ccf6]'
                  : 'glass-pill text-slate-700 hover:bg-white'
              }`}
            >
              <MapPinPlus className="h-4 w-4" />
              <span>{addMode ? '追加モード中' : '地図クリックで追加'}</span>
            </button>

            {/* Route Mode Switcher (Google Routes API Essentials) */}
            <div className="glass-pill flex items-center gap-0.5 rounded-full p-1 text-[10px] font-bold">
              {routeLoading ? (
                <Loader2 className="ml-1.5 mr-1 h-3 w-3 animate-spin text-[#6e7be2]" />
              ) : (
                <Route className="ml-1.5 mr-1 h-3 w-3 text-slate-400" />
              )}
              {(
                [
                  { id: 'AUTO', label: '自動' },
                  { id: 'STRAIGHT', label: '直線' },
                  { id: 'DRIVE', label: '車' },
                  { id: 'WALK', label: '徒歩' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeTravelMode(m.id)}
                  className={`rounded-full px-2 py-1 transition ${
                    travelMode === m.id
                      ? 'bg-[#6e7be2] text-white'
                      : 'text-slate-600 hover:bg-[#f2f0fb]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="glass-pill flex items-center gap-0.5 rounded-full p-1 text-[10px] font-bold">
              <Layers className="ml-1.5 mr-1 h-3 w-3 text-slate-400" />
              {(
                [
                  { id: 'pale', label: '淡色' },
                  { id: 'roadmap', label: '標準' },
                  { id: 'hybrid', label: '航空' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleChangeMapStyle(m.id)}
                  className={`rounded-full px-2 py-1 transition ${
                    mapStyle === m.id ? 'bg-[#6e7be2] text-white' : 'text-slate-600 hover:bg-[#f2f0fb]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="glass-pill flex flex-col overflow-hidden rounded-2xl">
              <button
                type="button"
                onClick={() => mapRef.current?.setZoom((mapRef.current.getZoom() || 12) + 1)}
                className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
                aria-label="拡大"
              >
                <Plus className="h-4 w-4" />
              </button>
              <div className="h-px bg-slate-200/80" />
              <button
                type="button"
                onClick={() => mapRef.current?.setZoom((mapRef.current.getZoom() || 12) - 1)}
                className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
                aria-label="縮小"
              >
                <Minus className="h-4 w-4" />
              </button>
              <div className="h-px bg-slate-200/80" />
              <button
                type="button"
                onClick={() => fitAllPoints(mappedPoints)}
                className="flex h-9 w-9 items-center justify-center text-slate-700 transition hover:bg-slate-900/6"
                aria-label="全体を表示"
                title="全体を表示"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={() => {
            setDraftKey(apiKey);
            setKeyModalOpen((v) => !v);
          }}
          className="glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-slate-600 transition hover:bg-white hover:text-slate-900"
          title="Google Maps APIキー設定"
        >
          <KeyRound className="h-3 w-3" />
          <span>APIキー</span>
        </button>
      </div>

      {/* Centered API Key Modal (never clipped by sidebars on narrow desktops/tablets) */}
      {keyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setKeyModalOpen(false);
          }}
        >
          <form
            data-studio-modal=""
            onSubmit={handleSaveKey}
            className="glass-panel-strong w-full max-w-sm rounded-2xl p-5 space-y-3 animate-popover-in"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-800">Google Maps APIキー</span>
                {session.mode === 'cloud' && syncedWithCloud && (
                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">
                    同期中
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setKeyModalOpen(false)}
                className="rounded p-0.5 text-slate-400 hover:text-slate-700"
                aria-label="閉じる"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <input
              type="password"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              placeholder="AIzaSy..."
              className="w-full rounded-xl bg-white px-3 py-2 font-mono text-[11px] ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={handleClearKey}
                className="flex-1 rounded-xl bg-rose-50 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
              >
                削除
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-[#6e7be2] py-1.5 text-[11px] font-bold text-white hover:bg-[#5c6ad8]"
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
