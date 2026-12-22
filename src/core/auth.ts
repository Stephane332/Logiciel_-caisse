// Authentification par PIN 4 chiffres haché et matrice de droits RBAC.

import type { Role, StaffUser } from './types';

export const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

// Hachage léger synchrone déterministe (salé par restaurant_id) pour que la logique
// tourne à l'identique dans le navigateur hors ligne et dans les tests Node.
// Note : en production Supabase, utiliser Argon2/bcrypt côté serveur.
export function hashPin(pin: string, salt = 'fasocaisse-v1'): string {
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
