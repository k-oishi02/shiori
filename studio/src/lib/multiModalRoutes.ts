export interface LatLngPoint {
  lat: number;
  lng: number;
}

function buildQuadraticCurve(
  origin: LatLngPoint,
  destination: LatLngPoint,
  ctrl: LatLngPoint,
  segments: number
): LatLngPoint[] {
  const count = Math.max(2, Math.round(segments));
  const path: LatLngPoint[] = [];
  for (let i = 0; i <= count; i += 1) {
    if (i === 0) {
      path.push({ lat: origin.lat, lng: origin.lng });
      continue;
    }
    if (i === count) {
      path.push({ lat: destination.lat, lng: destination.lng });
      continue;
    }
    const t = i / count;
    const inv = 1 - t;
    const lat = inv * inv * origin.lat + 2 * inv * t * ctrl.lat + t * t * destination.lat;
    const lng = inv * inv * origin.lng + 2 * inv * t * ctrl.lng + t * t * destination.lng;
    path.push({ lat, lng });
  }
  return path;
}

export function buildFlightArcPath(
  origin: LatLngPoint,
  destination: LatLngPoint,
  segments = 32
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const chordLen = Math.hypot(dLat, dLng);
  if (chordLen < 1e-6) {
    return [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ];
  }
  // Pick perpendicular favoring northward (positive lat) arc
  let pLat = dLng;
  let pLng = -dLat;
  if (pLat < 0 || (Math.abs(pLat) < 1e-6 && pLng < 0)) {
    pLat = -pLat;
    pLng = -pLng;
  }
  const norm = Math.hypot(pLat, pLng) || 1;
  const offset = chordLen * 0.12;
  const ctrl = {
    lat: (origin.lat + destination.lat) / 2 + (pLat / norm) * offset,
    lng: (origin.lng + destination.lng) / 2 + (pLng / norm) * offset,
  };
  return buildQuadraticCurve(origin, destination, ctrl, segments);
}

export function buildFerryCurvePath(
  origin: LatLngPoint,
  destination: LatLngPoint,
  segments = 24
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const chordLen = Math.hypot(dLat, dLng);
  if (chordLen < 1e-6) {
    return [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ];
  }
  // Favor open-water side (+lng / -lat) for Tokyo Bay & Pacific crossings
  let pLat = -dLng;
  let pLng = dLat;
  const score1 = pLng - pLat * 0.5;
  const score2 = -pLng + pLat * 0.5;
  if (score2 > score1) {
    pLat = -pLat;
    pLng = -pLng;
  }
  const norm = Math.hypot(pLat, pLng) || 1;
  const offset = chordLen * 0.16;
  const ctrl = {
    lat: (origin.lat + destination.lat) / 2 + (pLat / norm) * offset,
    lng: (origin.lng + destination.lng) / 2 + (pLng / norm) * offset,
  };
  return buildQuadraticCurve(origin, destination, ctrl, segments);
}
