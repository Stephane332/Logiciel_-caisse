// Authentification par PIN 4 chiffres sécurisé (PBKDF2 salé via Web Crypto)
// avec limitation des tentatives (5 échecs -> blocage 5 minutes), migration
// transparente des anciens hachages, et matrice de droits RBAC.
// Architecture cible : Firebase Firestore + PBKDF2-SHA256 côté client hors ligne.

import type { Role, StaffUser } from './types';

export const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
export const PIN_PBKDF2_ITERATIONS = 120_000;
export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export interface PinLockoutState {
  failedAttempts: number;
  lockedUntilMs: number | null;
}

export function createEmptyPinLockout(): PinLockoutState {
  return { failedAttempts: 0, lockedUntilMs: null };
}

export function isPinLockedOut(state: PinLockoutState, nowMs = Date.now()): {
  locked: boolean;
  remainingMs: number;
} {
  if (!state.lockedUntilMs || state.lockedUntilMs <= nowMs) {
    return { locked: false, remainingMs: 0 };
  }
  return { locked: true, remainingMs: state.lockedUntilMs - nowMs };
}

export function registerFailedPinAttempt(
  state: PinLockoutState,
  nowMs = Date.now()
): PinLockoutState {
  const activeLock = isPinLockedOut(state, nowMs);
  if (activeLock.locked) return state;
  const baseFailures = state.lockedUntilMs && state.lockedUntilMs <= nowMs ? 0 : state.failedAttempts;
  const nextFailures = baseFailures + 1;
  if (nextFailures >= PIN_MAX_FAILED_ATTEMPTS) {
    return {
      failedAttempts: nextFailures,
      lockedUntilMs: nowMs + PIN_LOCKOUT_DURATION_MS,
    };
  }
  return {
    failedAttempts: nextFailures,
    lockedUntilMs: null,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getSubtleCrypto(): SubtleCrypto {
  const g = globalThis as { crypto?: Crypto };
  if (!g.crypto?.subtle) {
    throw new Error('Web Crypto API indisponible dans cet environnement.');
  }
  return g.crypto.subtle;
}

export function isPbkdf2Hash(storedHash: string): boolean {
  return storedHash.startsWith('pbkdf2$');
}

/**
 * C2 — Dérivation lente PBKDF2-SHA256 avec sel aléatoire par utilisateur (Web Crypto).
 * Format stocké : pbkdf2$<iterations>$<saltHex>$<hashHex>
 */
export async function hashPinSecure(
  pin: string,
  saltHex?: string,
  iterations = PIN_PBKDF2_ITERATIONS
): Promise<string> {
  const subtle = getSubtleCrypto();
  const saltBytes = saltHex
    ? hexToBytes(saltHex)
    : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const resolvedSaltHex = saltHex || bytesToHex(saltBytes);
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const derived = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hashHex = bytesToHex(new Uint8Array(derived));
  return `pbkdf2$${iterations}$${resolvedSaltHex}$${hashHex}`;
}

export async function matchesStoredPinHash(
  pin: string,
  storedHash: string,
  legacyRestaurantSalt: string
): Promise<boolean> {
  if (isPbkdf2Hash(storedHash)) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    if (!Number.isFinite(iterations) || iterations < 1000 || !saltHex) return false;
    const candidate = await hashPinSecure(pin, saltHex, iterations);
    return timingSafeEqualStr(candidate, storedHash);
  }
  // Rétrocompatibilité pour migration transparente des anciens comptes pin_...
  return timingSafeEqualStr(hashPin(pin, legacyRestaurantSalt), storedHash);
}

/**
 * Hachage synchrone hérité conservé uniquement pour la migration des anciens comptes
 * et l'initialisation déterministe de la base de tests.
 * Pour tout nouveau PIN enregistré en production, utiliser hashPinSecure().
 */
export function hashPin(pin: string, salt = 'innova-group-v1'): string {
  const input = `${salt}::${pin}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `pin_${part1}${part2}`;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export type VerifyPinResult =
  | {
      ok: true;
      user: StaffUser;
      migratedPinHash?: string;
      nextLockout: PinLockoutState;
    }
  | {
      ok: false;
      reason: 'invalid_format' | 'wrong_pin' | 'inactive' | 'locked_out';
      remainingMs?: number;
      nextLockout: PinLockoutState;
    };

/**
 * C2 — Vérification sécurisée avec blocage après 5 échecs (5 min)
 * et migration automatique vers PBKDF2 au premier login réussi.
 */
export async function verifyStaffPinSecure(
  users: StaffUser[],
  pin: string,
  restaurantId: string,
  lockoutState: PinLockoutState = createEmptyPinLockout(),
  nowMs = Date.now()
): Promise<VerifyPinResult> {
  const lock = isPinLockedOut(lockoutState, nowMs);
  if (lock.locked) {
    return {
      ok: false,
      reason: 'locked_out',
      remainingMs: lock.remainingMs,
      nextLockout: lockoutState,
    };
  }
  if (!isValidPinFormat(pin)) {
    return { ok: false, reason: 'invalid_format', nextLockout: lockoutState };
  }

  for (const user of users) {
    const matched = await matchesStoredPinHash(pin, user.pinHash, restaurantId);
    if (!matched) continue;
    if (!user.active) {
      return { ok: false, reason: 'inactive', nextLockout: createEmptyPinLockout() };
    }
    const migratedPinHash = isPbkdf2Hash(user.pinHash)
      ? undefined
      : await hashPinSecure(pin);
    return {
      ok: true,
      user,
      migratedPinHash,
      nextLockout: createEmptyPinLockout(),
    };
  }

  const nextLockout = registerFailedPinAttempt(lockoutState, nowMs);
  return {
    ok: false,
    reason: nextLockout.lockedUntilMs ? 'locked_out' : 'wrong_pin',
    remainingMs: nextLockout.lockedUntilMs ? nextLockout.lockedUntilMs - nowMs : undefined,
    nextLockout,
  };
}

export function verifyStaffPin(
  users: StaffUser[],
  pin: string,
  restaurantId: string
): { ok: true; user: StaffUser } | { ok: false; reason: 'invalid_format' | 'wrong_pin' | 'inactive' } {
  if (!isValidPinFormat(pin)) {
    return { ok: false, reason: 'invalid_format' };
  }
  const candidate = hashPin(pin, restaurantId);
  const matched = users.find((u) => u.pinHash === candidate);
  if (!matched) {
    return { ok: false, reason: 'wrong_pin' };
  }
  if (!matched.active) {
    return { ok: false, reason: 'inactive' };
  }
  return { ok: true, user: matched };
}

export type Permission =
  | 'sell'
  | 'collect_payment'
  | 'add_expense'
  | 'confirm_orange_money'
  | 'close_day'
  | 'toggle_manual_sold_out'
  | 'view_own_dashboard'
  | 'view_global_dashboard'
  | 'edit_menu_prices'
  | 'manage_stock'
  | 'manage_settings'
  | 'manage_users'
  | 'cancel_sale'
  | 'view_backups_logs'
  | 'customer_order';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  caissier: [
    'sell',
    'collect_payment',
    'add_expense',
    'confirm_orange_money',
    'close_day',
    'toggle_manual_sold_out',
    'view_own_dashboard',
  ],
  gerant: [
    'sell',
    'collect_payment',
    'add_expense',
    'confirm_orange_money',
    'close_day',
    'toggle_manual_sold_out',
    'view_own_dashboard',
    'view_global_dashboard',
    'edit_menu_prices',
    'manage_stock',
    'manage_settings',
    'manage_users',
    'cancel_sale',
  ],
  proprietaire: ['view_global_dashboard'],
  admin: ['view_backups_logs', 'manage_settings'],
  client: ['customer_order'],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function roleLabel(role: Role): string {
  switch (role) {
    case 'caissier':
      return 'Caissier';
    case 'gerant':
      return 'Gérant';
    case 'proprietaire':
      return 'Propriétaire';
    case 'admin':
      return 'Admin technique';
    case 'client':
      return 'Client';
  }
}
