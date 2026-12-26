// C3 — Horloge de référence serveur.
// Calcule et mémorise le décalage entre l'horloge du serveur et l'horloge locale
// pour éviter qu'un téléphone avancé ou retardé ne fausse les heures de retrait.

const STORAGE_CLOCK_OFFSET_KEY = 'innova_server_clock_offset_ms_v1';

let memoryOffsetMs = 0;
let initialized = false;

function readPersistedOffset(): number {
  try {
    const raw = localStorage.getItem(STORAGE_CLOCK_OFFSET_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export function getServerClockOffsetMs(): number {
  if (!initialized) {
    memoryOffsetMs = readPersistedOffset();
    initialized = true;
  }
  return memoryOffsetMs;
}

export function applyServerClockSample(serverNowMs: number, localNowMs = Date.now()): number {
  if (!Number.isFinite(serverNowMs) || !Number.isFinite(localNowMs)) {
    return getServerClockOffsetMs();
  }
  const offset = Math.round(serverNowMs - localNowMs);
  memoryOffsetMs = offset;
  initialized = true;
  try {
    localStorage.setItem(STORAGE_CLOCK_OFFSET_KEY, String(offset));
  } catch {
    // ignore storage errors
  }
  return offset;
}

export function getServerNowMs(localNowMs = Date.now()): number {
  return localNowMs + getServerClockOffsetMs();
}

export function getServerNowIso(localNowMs = Date.now()): string {
  return new Date(getServerNowMs(localNowMs)).toISOString();
}

export function resetClockOffsetForTest(): void {
  memoryOffsetMs = 0;
  initialized = true;
}

/**
 * Synchronise l'horloge locale avec l'horloge serveur réelle (/api/server-time),
 * accessible à tous les appareils (client comme caisse) sans connexion requise.
 */
export async function syncClockWithServerApi(): Promise<number | null> {
  if (typeof window === 'undefined' || !navigator.onLine) return null;
  try {
    const t0 = Date.now();
    const res = await fetch('/api/server-time', { cache: 'no-store' });
    if (!res.ok) return null;
    const t1 = Date.now();
    const data = (await res.json()) as { serverNowMs?: number };
    if (typeof data.serverNowMs !== 'number' || !Number.isFinite(data.serverNowMs)) {
      return null;
    }
    const localMid = Math.round((t0 + t1) / 2);
    return applyServerClockSample(data.serverNowMs, localMid);
  } catch {
    return null;
  }
}
