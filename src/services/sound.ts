// Sons et alertes persistantes générés localement via Web Audio API + vibration + Wake Lock.

let audioCtx: AudioContext | null = null;
let audioUnlockInstalled = false;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Déverrouille l'audio Web Audio dès la première interaction (indispensable sur Android/iOS).
 */
export function installAudioUnlock(): void {
  if (typeof window === 'undefined' || audioUnlockInstalled) return;
  audioUnlockInstalled = true;
  const unlock = () => {
    const ctx = getContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function triggerVibration(pattern: number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Non supporté (ex. iOS Safari ou PC sans vibreur)
  }
}

export function stopVibration(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {
    // ignore
  }
}

export function playSaleSuccessSound(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660, now);
  osc.frequency.setValueAtTime(880, now + 0.08);
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.24);
}

export function playIncomingOrderAlert(): void {
  const ctx = getContext();
  if (ctx) {
    const now = ctx.currentTime;
    // Double sonnerie claire et forte type cloche de cuisine / téléphone
    [0, 0.26, 0.62, 0.88].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'square';
      const f1 = idx % 2 === 0 ? 880 : 1046.5;
      const f2 = idx % 2 === 0 ? 1174.66 : 1318.5;
      osc.frequency.setValueAtTime(f1, now + offset);
      osc.frequency.setValueAtTime(f2, now + offset + 0.1);
      gain.gain.setValueAtTime(idx % 2 === 0 ? 0.22 : 0.1, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.23);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.24);
    });
  }
  triggerVibration([500, 200, 500, 200, 500]);
}

export function playWarningSound(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(340, now);
  osc.frequency.setValueAtTime(280, now + 0.14);
  gain.gain.setValueAtTime(0.14, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.36);
  triggerVibration([400, 150, 400]);
}

// Carillon doux pour notifier le client (panier, confirmation, préparation).
export function playClientNotificationChime(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [523.25, 659.25]; // Do5 -> Mi5
  notes.forEach((freq, idx) => {
    const start = now + idx * 0.085;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.32);
  });
}

// Accord chaleureux et bien audible quand la commande passe à "Prête".
export function playReadyCelebrationSound(): void {
  const ctx = getContext();
  if (ctx) {
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.44);
    });
  }
  triggerVibration([500, 180, 500, 180, 800]);
}

// --- Sonnerie persistante en boucle + clignotement du titre d'onglet ---
export type PersistentAlertKind = 'pos_order' | 'pos_warning' | 'client_ready' | 'client_urgent';

let ringIntervalId: number | null = null;
let titleBlinkIntervalId: number | null = null;
let originalDocTitle: string | null = null;
let activeRingKind: PersistentAlertKind | null = null;

function playOnceForKind(kind: PersistentAlertKind): void {
  if (kind === 'pos_order') {
    playIncomingOrderAlert();
  } else if (kind === 'pos_warning' || kind === 'client_urgent') {
    playWarningSound();
  } else {
    playReadyCelebrationSound();
  }
}

export function startPersistentAlertRing(kind: PersistentAlertKind, flashTitle?: string): void {
  if (typeof window === 'undefined') return;
  // Si déjà en train de sonner sur la même priorité, éviter de dupliquer les timers
  if (ringIntervalId !== null && activeRingKind === kind) return;
  stopPersistentAlertRing();
  activeRingKind = kind;

  playOnceForKind(kind);
  const periodMs = kind === 'pos_order' ? 3500 : 4200;
  ringIntervalId = window.setInterval(() => {
    playOnceForKind(kind);
  }, periodMs);

  if (flashTitle && typeof document !== 'undefined') {
    originalDocTitle = document.title;
    let showAlert = true;
    document.title = flashTitle;
    titleBlinkIntervalId = window.setInterval(() => {
      showAlert = !showAlert;
      document.title = showAlert ? flashTitle : originalDocTitle || 'Innova Group';
    }, 900);
  }
}

export function stopPersistentAlertRing(): void {
  if (typeof window === 'undefined') return;
  if (ringIntervalId !== null) {
    window.clearInterval(ringIntervalId);
    ringIntervalId = null;
  }
  if (titleBlinkIntervalId !== null) {
    window.clearInterval(titleBlinkIntervalId);
    titleBlinkIntervalId = null;
  }
  if (originalDocTitle !== null && typeof document !== 'undefined') {
    document.title = originalDocTitle;
    originalDocTitle = null;
  }
  activeRingKind = null;
  stopVibration();
}

export function isPersistentAlertRinging(): boolean {
  return ringIntervalId !== null;
}

// --- Screen Wake Lock API : garde l'écran allumé sur téléphone / caisse ---
interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
}

let wakeLockSentinel: WakeLockSentinelLike | null = null;
let wakeLockDesired = false;
let wakeLockVisBound = false;

async function acquireWakeLockInternal(): Promise<boolean> {
  if (!wakeLockDesired || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return false;
  if (wakeLockSentinel && !wakeLockSentinel.released) return true;
  try {
    const sentinel = await nav.wakeLock.request('screen');
    wakeLockSentinel = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
      }
    });
    return true;
  } catch {
    return false;
  }
}

export function enableScreenWakeLock(): void {
  wakeLockDesired = true;
  void acquireWakeLockInternal();
  if (!wakeLockVisBound && typeof document !== 'undefined') {
    wakeLockVisBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && wakeLockDesired) {
        void acquireWakeLockInternal();
      }
    });
  }
}

export function disableScreenWakeLock(): void {
  wakeLockDesired = false;
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    void wakeLockSentinel.release().catch(() => {});
  }
  wakeLockSentinel = null;
}

export function isWakeLockSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return 'wakeLock' in navigator;
}


