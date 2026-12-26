// Utilitaires géographiques purs (Haversine, azimut, cap relatif, liens cartes)
// Aucune dépendance externe : fonctionne hors ligne à 100 %.

export interface GeoCoords {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function isValidCoords(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    // Évite (0, 0) si laissé à zéro par erreur
    !(lat === 0 && lng === 0)
  );
}

export function roundCoord(val: number, decimals = 6): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

/**
 * Permet de coller directement une paire "13.5718, -2.4216" dans un champ latitude.
 */
export function parseLatLngPair(raw: string): GeoCoords | null {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const match = cleaned.match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1].replace(',', '.'));
  const lng = Number(match[2].replace(',', '.'));
  if (!isValidCoords(lat, lng)) return null;
  return { latitude: roundCoord(lat), longitude: roundCoord(lng) };
}

/**
 * Distance orthodromique (Haversine) en mètres entre deux coordonnées GPS.
 */
export function computeDistanceMeters(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const phi1 = toRad(fromLat);
  const phi2 = toRad(toLat);
  const deltaPhi = toRad(toLat - fromLat);
  const deltaLambda = toRad(toLng - fromLng);

  const sinDPhi = Math.sin(deltaPhi / 2);
  const sinDLambda = Math.sin(deltaLambda / 2);
  const a =
    sinDPhi * sinDPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinDLambda * sinDLambda;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_METERS * c;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  const formatted = km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km).toString();
  return `${formatted} km`;
}

/**
 * Azimut initial (cap vrai depuis le Nord géographique, 0..360°) de A vers B.
 */
export function computeBearingDegrees(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const phi1 = toRad(fromLat);
  const phi2 = toRad(toLat);
  const deltaLambda = toRad(toLng - fromLng);

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  return ((toDeg(Math.atan2(y, x)) % 360) + 360) % 360;
}

/**
 * Angle relatif de rotation (0..360°) pour qu'une flèche affichée sur l'écran
 * reste toujours pointée vers la destination, quel que soit le cap de l'appareil.
 */
export function computeRelativeHeadingDegrees(
  bearingDeg: number,
  deviceHeadingDeg: number | null
): number {
  if (deviceHeadingDeg === null || !Number.isFinite(deviceHeadingDeg)) {
    return ((bearingDeg % 360) + 360) % 360;
  }
  return (((bearingDeg - deviceHeadingDeg) % 360) + 360) % 360;
}

export function cardinalDirectionFr(bearingDeg: number): string {
  const dirs = [
    'Nord',
    'Nord-Est',
    'Est',
    'Sud-Est',
    'Sud',
    'Sud-Ouest',
    'Ouest',
    'Nord-Ouest',
  ] as const;
  const normalized = ((bearingDeg % 360) + 360) % 360;
  const idx = Math.round(normalized / 45) % 8;
  return dirs[idx];
}

export function estimateTravelMinutes(meters: number): {
  walkMinutes: number;
  driveMinutes: number;
} {
  // Moyennes urbaines réalistes : marche ~4.5 km/h (75 m/min), moto/voiture ~24 km/h (400 m/min)
  const walkMinutes = Math.max(1, Math.round(meters / 75));
  const driveMinutes = Math.max(1, Math.round(meters / 400));
  return { walkMinutes, driveMinutes };
}

export function buildDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${roundCoord(lat)},${roundCoord(lng)}`;
}

export function buildMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${roundCoord(lat)},${roundCoord(lng)}`;
}

export function buildOsmEmbedUrl(lat: number, lng: number, delta = 0.0045): string {
  const rLat = roundCoord(lat);
  const rLng = roundCoord(lng);
  const minLng = roundCoord(rLng - delta);
  const minLat = roundCoord(rLat - delta * 0.72);
  const maxLng = roundCoord(rLng + delta);
  const maxLat = roundCoord(rLat + delta * 0.72);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLng}%2C${minLat}%2C${maxLng}%2C${maxLat}&layer=mapnik&marker=${rLat}%2C${rLng}`;
}
