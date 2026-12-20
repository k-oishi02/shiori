/// <reference types="vite/client" />

export const GOOGLE_MAPS_API_KEY_STORAGE = 'shiori_google_maps_api_key_v1';

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

export const SHIORI_PALE_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#f5f7fa' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#475569' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#ffffff' }, { weight: 3 }] },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#1e293b' }],
  },
  {
    featureType: 'poi',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#64748b' }],
  },
  {
    featureType: 'poi.business',
    stylers: [{ visibility: 'on' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#e6f4ea' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#4b7a5e' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#ffffff' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#e2e8f0' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#e2e8f0' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#cbd5e1' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#334155' }],
  },
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#e2e8f0' }],
  },
  {
    featureType: 'transit.station',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#334155' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#dbeafe' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#64748b' }],
  },
];

export function getStoredGoogleMapsApiKey(): string {
  try {
    const stored = localStorage.getItem(GOOGLE_MAPS_API_KEY_STORAGE)?.trim();
    if (stored) return stored;
  } catch {
    // Ignore storage access errors
  }
  const envKey = (import.meta.env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  return envKey || '';
}

export function saveGoogleMapsApiKey(key: string): void {
  const cleaned = key.trim();
  try {
    if (cleaned) localStorage.setItem(GOOGLE_MAPS_API_KEY_STORAGE, cleaned);
    else localStorage.removeItem(GOOGLE_MAPS_API_KEY_STORAGE);
  } catch {
    // Ignore storage errors
  }
}

export function clearGoogleMapsApiKey(): void {
  try {
    localStorage.removeItem(GOOGLE_MAPS_API_KEY_STORAGE);
  } catch {
    // Ignore storage errors
  }
}

export function inferBadgeFromGoogleTypes(types: string[] = []): string {
  const set = new Set(types.map((t) => t.toLowerCase()));
  if (set.has('cafe') || set.has('bakery') || set.has('coffee_shop')) return 'CAFE';
  if (
    set.has('restaurant') ||
    set.has('food') ||
    set.has('meal_takeaway') ||
    set.has('meal_delivery') ||
    set.has('bar') ||
    set.has('ramen_restaurant') ||
    set.has('sushi_restaurant')
  ) {
    return 'GOURMET';
  }
  if (set.has('lodging') || set.has('hotel') || set.has('resort_hotel')) return 'HOTEL';
  if (
    set.has('train_station') ||
    set.has('subway_station') ||
    set.has('transit_station') ||
    set.has('bus_station') ||
    set.has('airport') ||
    set.has('ferry_terminal')
  ) {
    return 'TRAIN';
  }
  if (set.has('parking') || set.has('gas_station') || set.has('car_rental')) return 'DRIVE';
  return 'SPOT';
}

let loadedKey = '';
let loadPromise: Promise<typeof google> | null = null;
const authFailureListeners = new Set<() => void>();

export function onGoogleMapsAuthFailure(listener: () => void): () => void {
  authFailureListeners.add(listener);
  return () => {
    authFailureListeners.delete(listener);
  };
}

export function isGoogleMapsLoaded(): boolean {
  return Boolean(typeof window !== 'undefined' && window.google?.maps?.Map);
}

export function loadGoogleMapsApi(apiKey: string): Promise<typeof google> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return Promise.reject(new Error('Google Maps API キーが設定されていません。'));
  }

  window.gm_authFailure = () => {
    authFailureListeners.forEach((fn) => fn());
  };

  if (loadPromise && loadedKey === cleanKey && isGoogleMapsLoaded()) {
    return loadPromise;
  }

  if (loadPromise && loadedKey === cleanKey) {
    return loadPromise;
  }

  // Remove old script tag if switching keys
  const existing = document.getElementById('shiori-google-maps-sdk');
  if (existing && loadedKey !== cleanKey) {
    existing.remove();
    (window as unknown as { google?: typeof google }).google = undefined;
    loadPromise = null;
  }

  loadedKey = cleanKey;
  loadPromise = new Promise<typeof google>((resolve, reject) => {
    if (isGoogleMapsLoaded() && window.google) {
      resolve(window.google);
      return;
    }
    const script = document.createElement('script');
    script.id = 'shiori-google-maps-sdk';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(cleanKey)}&libraries=places&language=ja&region=JP&v=weekly`;
    script.onload = () => {
      if (window.google?.maps) {
        resolve(window.google);
      } else {
        loadPromise = null;
        reject(new Error('Google Maps SDK の初期化に失敗しました。'));
      }
    };
    script.onerror = () => {
      loadPromise = null;
      script.remove();
      reject(new Error('Google Maps SDK を読み込めませんでした。ネットワークまたはAPIキー設定を確認してください。'));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}
