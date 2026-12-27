// Service de persistance locale-first avec synchronisation temps réel inter-onglets,
// file d'attente hors ligne (outbox), sauvegardes automatiques et vérification d'intégrité.

import { hashPin } from '../core/auth';
import { computeOrderTotal, computeSubtotal, generateUuid } from '../core/money';
import {
  applyLateDelay,
  computeCustomerCreditBalance,
  formatTicketNumber,
  getTodayDayKey,
} from '../core/orders';
import { buildEmptyDatabase } from '../core/seed';
import { APP_VERSION, DB_SCHEMA_VERSION } from '../core/version';
import { getServerNowIso } from './clock';
import {
  clearPosIdb,
  loadDatabaseFromIdb,
  syncDatabaseDeltaToIdb,
} from './indexedDbStore';
import type {
  AppDatabase,
  AppNotification,
  BackupSnapshot,
  Category,
  CommissionSettlement,
  CustomerProfile,
  DailySession,
  Expense,
  ExpenseCategory,
  ExpenseSource,
  Order,
  OrderLineSnapshot,
  OrderSource,
  OrderType,
  PaymentEntry,
  Product,
  RestaurantConfig,
  Role,
  StaffUser,
  StockMovementType,
} from '../core/types';

export { DB_SCHEMA_VERSION, getServerNowIso };
export const STORAGE_DB_KEY = 'fasocaisse_db_v2';
export const STORAGE_POS_DRAFT_KEY = 'fasocaisse_pos_draft_v2';
export const STORAGE_CLIENT_PROFILE_KEY = 'fasocaisse_client_profile_v2';
export const STORAGE_CLIENT_CART_KEY = 'fasocaisse_client_cart_v2';
export const STORAGE_CLIENT_DEVICE_ID_KEY = 'fasocaisse_client_device_id_v1';

const CHANNEL_NAME = 'fasocaisse_sync_channel';
const MAX_BACKUPS_KEPT = 10;
let lastPersistedDb: AppDatabase | null = null;

/**
 * H5 — Migrations numérotées sans perte de données lors des mises à jour.
 * Crée automatiquement une sauvegarde « pre_update » avant tout changement de schéma
 * ou de version applicative, et ne supprime jamais les ventes, produits ou comptes.
 */
export function migrateDatabase(candidate: AppDatabase): AppDatabase {
  const originalSchema = candidate.schemaVersion || 1;
  const originalAppVersion = candidate.lastAppVersion;
  const needsMigration =
    originalSchema < DB_SCHEMA_VERSION ||
    (originalAppVersion !== undefined && originalAppVersion !== APP_VERSION) ||
    !originalAppVersion;

  if (!needsMigration) {
    return candidate;
  }

  const nowIso = new Date().toISOString();
  const existingBackups = Array.isArray(candidate.backups) ? candidate.backups : [];

  // Sauvegarde automatique légère (sans imbriquer d'anciennes sauvegardes)
  const snapshotPayload = { ...candidate, backups: [] };
  const preUpdateBackup: BackupSnapshot | null =
    originalSchema < DB_SCHEMA_VERSION ||
    (originalAppVersion && originalAppVersion !== APP_VERSION)
      ? {
          id: `bkp-pre-${generateUuid().slice(0, 8)}`,
          label: `Auto avant v${APP_VERSION} (schéma v${originalSchema})`,
          kind: 'pre_update',
          createdAt: nowIso,
          dataJson: JSON.stringify(snapshotPayload),
        }
      : null;

  let next: AppDatabase = {
    ...candidate,
    restaurant: {
      ...candidate.restaurant,
      name: candidate.restaurant.name?.trim() || 'Innova Group',
      logoText: candidate.restaurant.logoText?.trim() || 'IG',
      openingHoursLabel:
        typeof candidate.restaurant.openingHoursLabel === 'string'
          ? candidate.restaurant.openingHoursLabel
          : '',
      whatsappAutomatedEnabled: Boolean(candidate.restaurant.whatsappAutomatedEnabled),
      commissionEnabled:
        typeof candidate.restaurant.commissionEnabled === 'boolean'
          ? candidate.restaurant.commissionEnabled
          : true,
      commissionRatePercent:
        typeof candidate.restaurant.commissionRatePercent === 'number' &&
        Number.isFinite(candidate.restaurant.commissionRatePercent)
          ? candidate.restaurant.commissionRatePercent
          : 5,
      commissionCutoffTime:
        typeof candidate.restaurant.commissionCutoffTime === 'string' &&
        candidate.restaurant.commissionCutoffTime.trim()
          ? candidate.restaurant.commissionCutoffTime.trim()
          : '22:00',
      commissionRecipientName:
        typeof candidate.restaurant.commissionRecipientName === 'string' &&
        candidate.restaurant.commissionRecipientName.trim()
          ? candidate.restaurant.commissionRecipientName.trim()
          : 'Innova Group',
      commissionRecipientPhone:
        typeof candidate.restaurant.commissionRecipientPhone === 'string'
          ? candidate.restaurant.commissionRecipientPhone
          : '',
      businessDayCutoffEnabled:
        typeof candidate.restaurant.businessDayCutoffEnabled === 'boolean'
          ? candidate.restaurant.businessDayCutoffEnabled
          : true,
    },
    users: Array.isArray(candidate.users) ? candidate.users : [],
    categories: Array.isArray(candidate.categories) ? candidate.categories : [],
    products: Array.isArray(candidate.products) ? candidate.products : [],
    stockMovements: Array.isArray(candidate.stockMovements) ? candidate.stockMovements : [],
    orders: Array.isArray(candidate.orders) ? candidate.orders : [],
    heldOrders: Array.isArray(candidate.heldOrders) ? candidate.heldOrders : [],
    expenses: Array.isArray(candidate.expenses) ? candidate.expenses : [],
    sessions: Array.isArray(candidate.sessions) ? candidate.sessions : [],
    credits: Array.isArray(candidate.credits) ? candidate.credits : [],
    commissions: Array.isArray(candidate.commissions) ? candidate.commissions : [],
    notifications: Array.isArray(candidate.notifications) ? candidate.notifications : [],
    auditLogs: Array.isArray(candidate.auditLogs) ? candidate.auditLogs : [],
    errorLogs: Array.isArray(candidate.errorLogs) ? candidate.errorLogs : [],
    outbox: Array.isArray(candidate.outbox) ? candidate.outbox : [],
    backups: preUpdateBackup
      ? [preUpdateBackup, ...existingBackups].slice(0, MAX_BACKUPS_KEPT)
      : existingBackups.slice(0, MAX_BACKUPS_KEPT),
  };

  if (originalSchema < 2) {
    next = {
      ...next,
      schemaVersion: 2,
    };
  }

  if (next.schemaVersion < 3) {
    next = {
      ...next,
      schemaVersion: 3,
      orders: next.orders.map((o) => ({
        ...o,
        paymentReconfirmCount:
          typeof o.paymentReconfirmCount === 'number' ? o.paymentReconfirmCount : 0,
      })),
    };
  }

  if (next.schemaVersion < 4) {
    next = {
      ...next,
      schemaVersion: 4,
      commissions: Array.isArray(next.commissions) ? next.commissions : [],
    };
  }

  next = {
    ...next,
    schemaVersion: DB_SCHEMA_VERSION,
    lastAppVersion: APP_VERSION,
    auditLogs: preUpdateBackup
      ? [
          {
            id: `aud-mig-${generateUuid().slice(0, 8)}`,
            restaurant_id: next.restaurant.restaurant_id,
            action: 'Mise à jour automatique',
            details: `Passage sans perte vers v${APP_VERSION} (schéma v${originalSchema} → v${DB_SCHEMA_VERSION}).`,
            createdAt: nowIso,
          },
          ...next.auditLogs,
        ].slice(0, 200)
      : next.auditLogs,
  };

  return next;
}

export function getOrCreateClientDeviceId(): string {
  try {
    let id = localStorage.getItem(STORAGE_CLIENT_DEVICE_ID_KEY);
    if (!id) {
      id = `dev-${generateUuid().slice(0, 12)}`;
      localStorage.setItem(STORAGE_CLIENT_DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'dev-local-fallback';
  }
}

export function loadClientProfile(): CustomerProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_CLIENT_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as CustomerProfile) : null;
  } catch {
    return null;
  }
}

export function saveClientProfile(profile: CustomerProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(STORAGE_CLIENT_PROFILE_KEY);
    } else {
      localStorage.setItem(STORAGE_CLIENT_PROFILE_KEY, JSON.stringify(profile));
    }
  } catch {
    // ignore storage quota errors
  }
}

export interface PosDraftCart {
  type: OrderType;
  lines: OrderLineSnapshot[];
  updatedAt: string;
}

export function loadPosDraft(): PosDraftCart | null {
  try {
    const raw = localStorage.getItem(STORAGE_POS_DRAFT_KEY);
    return raw ? (JSON.parse(raw) as PosDraftCart) : null;
  } catch {
    return null;
  }
}

export function savePosDraft(draft: PosDraftCart | null): void {
  try {
    if (!draft || draft.lines.length === 0) {
      localStorage.removeItem(STORAGE_POS_DRAFT_KEY);
    } else {
      localStorage.setItem(STORAGE_POS_DRAFT_KEY, JSON.stringify(draft));
    }
  } catch {
    // ignore
  }
}

export function loadClientCart(): OrderLineSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_CLIENT_CART_KEY);
    return raw ? (JSON.parse(raw) as OrderLineSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function saveClientCart(lines: OrderLineSnapshot[]): void {
  try {
    if (lines.length === 0) {
      localStorage.removeItem(STORAGE_CLIENT_CART_KEY);
    } else {
      localStorage.setItem(STORAGE_CLIENT_CART_KEY, JSON.stringify(lines));
    }
  } catch {
    // ignore
  }
}

export function validateDatabaseIntegrity(candidate: unknown): candidate is AppDatabase {
  if (!candidate || typeof candidate !== 'object') return false;
  const db = candidate as Partial<AppDatabase>;
  return (
    typeof db.schemaVersion === 'number' &&
    Boolean(db.restaurant?.restaurant_id) &&
    Array.isArray(db.users) &&
    Array.isArray(db.categories) &&
    Array.isArray(db.products) &&
    Array.isArray(db.stockMovements) &&
    Array.isArray(db.orders) &&
    Array.isArray(db.expenses) &&
    Array.isArray(db.sessions) &&
    Boolean(db.counters)
  );
}

export function loadDatabaseWithIntegrityCheck(): {
  db: AppDatabase;
  corrupted: boolean;
} {
  try {
    const raw = localStorage.getItem(STORAGE_DB_KEY);
    if (!raw) {
      // Nettoyage discret des anciens brouillons démo v1 pour démarrer réellement à zéro
      localStorage.removeItem('fasocaisse_pos_draft_v1');
      localStorage.removeItem('fasocaisse_client_cart_v1');
      const emptyDb = buildEmptyDatabase();
      localStorage.setItem(STORAGE_DB_KEY, JSON.stringify(emptyDb));
      return { db: emptyDb, corrupted: false };
    }
    const parsed = JSON.parse(raw);
    if (!validateDatabaseIntegrity(parsed)) {
      return { db: buildEmptyDatabase(), corrupted: true };
    }
    const migrated = migrateDatabase(parsed);
    if (migrated !== parsed) {
      persistDatabase(migrated, false);
    } else {
      lastPersistedDb = migrated;
    }
    return { db: migrated, corrupted: false };
  } catch {
    return { db: buildEmptyDatabase(), corrupted: true };
  }
}

export async function hydrateDatabaseFromIdb(): Promise<AppDatabase | null> {
  try {
    const idbDb = await loadDatabaseFromIdb();
    if (!idbDb || !validateDatabaseIntegrity(idbDb)) return null;
    const migrated = migrateDatabase(idbDb);
    lastPersistedDb = migrated;
    return migrated;
  } catch {
    return null;
  }
}

export function resetToEmptyDatabase(): AppDatabase {
  const emptyDb = buildEmptyDatabase();
  try {
    localStorage.removeItem(STORAGE_POS_DRAFT_KEY);
    localStorage.removeItem(STORAGE_CLIENT_CART_KEY);
    localStorage.removeItem(STORAGE_CLIENT_PROFILE_KEY);
    lastPersistedDb = null;
    void clearPosIdb();
    persistDatabase(emptyDb, true);
  } catch {
    // ignore
  }
  return emptyDb;
}

export function persistDatabase(db: AppDatabase, broadcast = true): void {
  // C4 — Écriture atomique incrémentale dans IndexedDB (évite la réécriture monolithique)
  const prev = lastPersistedDb;
  lastPersistedDb = db;
  void syncDatabaseDeltaToIdb(prev, db).catch(() => {
    // fallback silencieux vers localStorage ci-dessous
  });

  try {
    localStorage.setItem(STORAGE_DB_KEY, JSON.stringify(db));
    if (broadcast && typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage({ type: 'DB_UPDATED', updatedAt: new Date().toISOString() });
      ch.close();
    }
  } catch {
    // ignore quota error when DB grows beyond 5-10MB — IndexedDB remains authoritative
  }
}

export function subscribeDatabaseSync(onUpdate: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(CHANNEL_NAME);
  ch.onmessage = (evt) => {
    if (evt.data?.type === 'DB_UPDATED') {
      onUpdate();
    }
  };
  return () => ch.close();
}

export function createBackupSnapshot(
  db: AppDatabase,
  label: string,
  kind: BackupSnapshot['kind']
): BackupSnapshot {
  const clone: AppDatabase = { ...db, backups: [] }; // évite la récursion de taille
  return {
    id: `bak-${generateUuid().slice(0, 8)}`,
    label,
    kind,
    createdAt: new Date().toISOString(),
    dataJson: JSON.stringify(clone),
  };
}

export function appendAudit(
  db: AppDatabase,
  action: string,
  details: string,
  user?: { id: string; name: string }
): AppDatabase {
  return {
    ...db,
    auditLogs: [
      {
        id: `aud-${generateUuid().slice(0, 8)}`,
        restaurant_id: db.restaurant.restaurant_id,
        action,
        details,
        userId: user?.id,
        userName: user?.name,
        createdAt: new Date().toISOString(),
      },
      ...db.auditLogs,
    ].slice(0, 300),
  };
}

export function appendErrorLog(db: AppDatabase, context: string, message: string): AppDatabase {
  return {
    ...db,
    errorLogs: [
      {
        id: `err-${generateUuid().slice(0, 8)}`,
        restaurant_id: db.restaurant.restaurant_id,
        context,
        message,
        createdAt: new Date().toISOString(),
      },
      ...db.errorLogs,
    ].slice(0, 150),
  };
}

export function appendNotification(
  db: AppDatabase,
  payload: Omit<AppNotification, 'id' | 'restaurant_id' | 'read' | 'createdAt'>
): AppDatabase {
  const notif: AppNotification = {
    id: `ntf-${generateUuid().slice(0, 8)}`,
    restaurant_id: db.restaurant.restaurant_id,
    read: false,
    createdAt: new Date().toISOString(),
    ...payload,
  };
  return {
    ...db,
    notifications: [notif, ...db.notifications].slice(0, 200),
  };
}

function queueOperation(
  db: AppDatabase,
  type: AppDatabase['outbox'][number]['type'],
  payloadSummary: string,
  isOffline: boolean
): AppDatabase {
  if (!isOffline) return db;
  return {
    ...db,
    outbox: [
      ...db.outbox,
      {
        id: generateUuid(),
        type,
        payloadSummary,
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

// Mutations métier centralisées (garantissant atomicité des écritures)

export interface CreatePosSaleInput {
  source: Exclude<OrderSource, 'APP'>;
  type: OrderType;
  lines: OrderLineSnapshot[];
  payments: {
    method: PaymentEntry['method'];
    amount: number;
    receivedAmount?: number;
    changeAmount?: number;
    reference?: string;
  }[];
  cashier: StaffUser;
  isOffline: boolean;
  customerName?: string;
  customerPhone?: string;
}

export function recordPosSale(
  db: AppDatabase,
  input: CreatePosSaleInput
): { db: AppDatabase; order: Order } {
  const nowIso = getServerNowIso();
  const dayKey = getTodayDayKey(nowIso, db.restaurant);
  const nextSeq = db.counters[input.source] + 1;
  const ticketNumber = formatTicketNumber(input.source, nextSeq);
  const orderId = generateUuid();
  const subtotal = computeSubtotal(input.lines);
  const deliveryFee = input.type === 'livraison' ? db.restaurant.deliveryFee : 0;
  const total = computeOrderTotal(subtotal, deliveryFee, 0);

  const payments: PaymentEntry[] = input.payments.map((p) => ({
    id: generateUuid(),
    restaurant_id: db.restaurant.restaurant_id,
    orderId,
    method: p.method,
    amount: Math.round(p.amount),
    receivedAmount: p.receivedAmount != null ? Math.round(p.receivedAmount) : undefined,
    changeAmount: p.changeAmount != null ? Math.round(p.changeAmount) : undefined,
    reference: p.reference?.trim() || undefined,
    confirmed: true,
    confirmedBy: input.cashier.name,
    confirmedAt: nowIso,
    createdAt: nowIso,
  }));

  const order: Order = {
    id: orderId,
    restaurant_id: db.restaurant.restaurant_id,
    ticketNumber,
    source: input.source,
    type: input.type,
    status: 'remise',
    lines: input.lines.map((l) => ({ ...l })),
    subtotal,
    deliveryFee,
    creditApplied: 0,
    total,
    payments,
    cashierId: input.cashier.id,
    cashierName: input.cashier.name,
    dayKey,
    customerName: input.customerName?.trim() || undefined,
    customerPhone: input.customerPhone?.trim() || undefined,
    requiresPrepayment: false,
    requiredAmount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    syncStatus: input.isOffline ? 'queued' : 'synced',
  };

  // Mouvements de stock négatifs pour chaque ligne suivie
  const newMovements = input.lines
    .filter((line) => {
      const p = db.products.find((prod) => prod.id === line.productId);
      return p?.trackStock;
    })
    .map((line) => ({
      id: generateUuid(),
      restaurant_id: db.restaurant.restaurant_id,
      productId: line.productId,
      type: 'sale' as const,
      quantityDelta: -line.quantity,
      note: `Vente ${ticketNumber}`,
      orderId,
      userId: input.cashier.id,
      createdAt: nowIso,
    }));

  let next: AppDatabase = {
    ...db,
    counters: {
      ...db.counters,
      [input.source]: nextSeq,
    },
    orders: [order, ...db.orders],
    stockMovements: [...newMovements, ...db.stockMovements],
    lastServerTimeIso: nowIso,
  };

  next = queueOperation(next, 'CREATE_ORDER', `Vente ${ticketNumber} (${total} FCFA)`, input.isOffline);
  return { db: next, order };
}

export interface CreateClientOrderInput {
  type: OrderType;
  lines: OrderLineSnapshot[];
  customer: CustomerProfile;
  pickupTimeIso?: string;
  deliveryDescription?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  applyCredit: boolean;
  requiresPrepayment: boolean;
  requiredAmount: number;
  payViaOrangeMoney: boolean;
}

export function recordClientOrder(
  db: AppDatabase,
  input: CreateClientOrderInput
): { db: AppDatabase; order: Order } {
  const nowIso = getServerNowIso();
  const dayKey = getTodayDayKey(nowIso, db.restaurant);
  const nextSeq = db.counters.APP + 1;
  const orderId = generateUuid();
  // Suffixe court unique pour éviter que deux téléphones génèrent le même ticket APP-0001
  const shortTag = orderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase();
  const ticketNumber = `${formatTicketNumber('APP', nextSeq)}-${shortTag}`;
  const subtotal = computeSubtotal(input.lines);
  const deliveryFee = input.type === 'livraison' ? db.restaurant.deliveryFee : 0;
  const availableCredit = computeCustomerCreditBalance(db.credits, input.customer.deviceId);
  const creditApplied = input.applyCredit ? Math.min(availableCredit, subtotal + deliveryFee) : 0;
  const total = computeOrderTotal(subtotal, deliveryFee, creditApplied);

  const payments: PaymentEntry[] = [];
  if (creditApplied > 0) {
    payments.push({
      id: generateUuid(),
      restaurant_id: db.restaurant.restaurant_id,
      orderId,
      method: 'avoir',
      amount: creditApplied,
      confirmed: true,
      confirmedBy: 'Avoir client',
      confirmedAt: nowIso,
      createdAt: nowIso,
    });
  }

  const needsOmConfirm = input.payViaOrangeMoney && total > 0;
  if (needsOmConfirm) {
    payments.push({
      id: generateUuid(),
      restaurant_id: db.restaurant.restaurant_id,
      orderId,
      method: 'orange_money',
      amount: input.requiresPrepayment ? Math.min(input.requiredAmount, total) : total,
      confirmed: false, // La caissière confirme à la réception du SMS Orange Money
      createdAt: nowIso,
    });
  }

  const order: Order = {
    id: orderId,
    restaurant_id: db.restaurant.restaurant_id,
    ticketNumber,
    source: 'APP',
    type: input.type,
    status: needsOmConfirm ? 'en_attente_paiement' : 'en_attente',
    lines: input.lines.map((l) => ({ ...l })),
    subtotal,
    deliveryFee,
    creditApplied,
    total,
    payments,
    dayKey,
    customerDeviceId: input.customer.deviceId,
    customerName: input.customer.name,
    customerPhone: input.customer.phone,
    pickupTimeIso: input.pickupTimeIso,
    deliveryDescription: input.deliveryDescription?.trim() || undefined,
    deliveryLat: input.deliveryLat,
    deliveryLng: input.deliveryLng,
    requiresPrepayment: input.requiresPrepayment,
    requiredAmount: input.requiredAmount,
    paymentRequestedAt: needsOmConfirm ? nowIso : undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
    syncStatus: 'queued',
  };

  let next: AppDatabase = {
    ...db,
    counters: { ...db.counters, APP: nextSeq },
    orders: [order, ...db.orders],
    credits:
      creditApplied > 0
        ? [
            {
              id: generateUuid(),
              restaurant_id: db.restaurant.restaurant_id,
              customerDeviceId: input.customer.deviceId,
              customerPhone: input.customer.phone,
              amountDelta: -creditApplied,
              reason: `Utilisé sur la commande ${ticketNumber}`,
              orderId,
              createdAt: nowIso,
            },
            ...db.credits,
          ]
        : db.credits,
    lastServerTimeIso: nowIso,
  };

  next = appendNotification(next, {
    target: 'caisse',
    orderId,
    title: `Nouvelle commande ${ticketNumber}`,
    body: `${input.customer.name} · ${input.lines.reduce((s, l) => s + l.quantity, 0)} article(s) · ${total} FCFA`,
    severity: needsOmConfirm ? 'warning' : 'info',
  });

  next = appendNotification(next, {
    target: 'client',
    customerDeviceId: input.customer.deviceId,
    orderId,
    title: `Commande ${ticketNumber} envoyée`,
    body: needsOmConfirm
      ? 'En attente de confirmation de votre paiement Orange Money par le restaurant.'
      : 'Votre commande a bien été transmise au restaurant.',
    severity: 'info',
  });

  return { db: next, order };
}

export function cancelOrderWithReason(
  db: AppDatabase,
  orderId: string,
  reason: string,
  user: StaffUser,
  isOffline: boolean
): AppDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order || order.status === 'annulee') return db;

  const nowIso = new Date().toISOString();
  const confirmedPaidCashOrOm = order.payments
    .filter((p) => p.confirmed && p.method !== 'avoir')
    .reduce((s, p) => s + p.amount, 0);

  const updatedOrders = db.orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status: 'annulee' as const,
          cancelledAt: nowIso,
          cancelledBy: user.name,
          cancelReason: reason.trim(),
          updatedAt: nowIso,
        }
      : o
  );

  // Restitution du stock par mouvement d'annulation si la vente avait sorti du stock
  const soldMovements = db.stockMovements.filter(
    (m) => m.orderId === orderId && m.type === 'sale'
  );
  const restockMovements = soldMovements.map((m) => ({
    id: generateUuid(),
    restaurant_id: db.restaurant.restaurant_id,
    productId: m.productId,
    type: 'cancellation' as const,
    quantityDelta: Math.abs(m.quantityDelta),
    note: `Annulation ${order.ticketNumber} : ${reason.trim()}`,
    orderId,
    userId: user.id,
    createdAt: nowIso,
  }));

  let next: AppDatabase = {
    ...db,
    orders: updatedOrders,
    stockMovements: [...restockMovements, ...db.stockMovements],
  };

  // Si commande APP déjà payée et annulée -> création automatique d'un avoir client (pas de remboursement)
  if (order.source === 'APP' && order.customerDeviceId && confirmedPaidCashOrOm > 0) {
    next = {
      ...next,
      credits: [
        {
          id: generateUuid(),
          restaurant_id: db.restaurant.restaurant_id,
          customerDeviceId: order.customerDeviceId,
          customerPhone: order.customerPhone || '',
          amountDelta: confirmedPaidCashOrOm,
          reason: `Avoir suite à annulation de ${order.ticketNumber}`,
          orderId,
          createdAt: nowIso,
        },
        ...next.credits,
      ],
    };
  }

  if (order.source === 'APP' && order.customerDeviceId) {
    next = appendNotification(next, {
      target: 'client',
      customerDeviceId: order.customerDeviceId,
      orderId,
      title: `Commande ${order.ticketNumber} annulée`,
      body:
        confirmedPaidCashOrOm > 0
          ? `${reason.trim()} Un avoir de ${confirmedPaidCashOrOm} FCFA a été ajouté à votre compte.`
          : reason.trim(),
      severity: 'error',
      smsFallback: true,
    });
  }

  next = appendAudit(
    next,
    'Annulation de vente',
    `${order.ticketNumber} (${order.total} FCFA) — Motif : ${reason.trim()}`,
    user
  );
  next = queueOperation(next, 'UPDATE_ORDER', `Annulation ${order.ticketNumber}`, isOffline);
  return next;
}

export function sellOrderToCounterCustomer(
  db: AppDatabase,
  orderId: string,
  user: StaffUser,
  isOffline: boolean
): AppDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order || order.status === 'annulee' || order.status === 'remise') return db;

  const nowIso = new Date().toISOString();
  const reason = 'Délai de retrait dépassé — revendue au comptoir';
  const confirmedPaidCashOrOm = order.payments
    .filter((p) => p.confirmed && p.method !== 'avoir')
    .reduce((s, p) => s + p.amount, 0);

  let next: AppDatabase = {
    ...db,
    orders: db.orders.map((o) =>
      o.id === orderId
        ? {
            ...o,
            status: 'annulee' as const,
            soldToCounterCustomer: true,
            cancelledAt: nowIso,
            cancelledBy: user.name,
            cancelReason: reason,
            updatedAt: nowIso,
          }
        : o
    ),
  };

  if (order.source === 'APP' && order.customerDeviceId && confirmedPaidCashOrOm > 0) {
    next = {
      ...next,
      credits: [
        {
          id: generateUuid(),
          restaurant_id: db.restaurant.restaurant_id,
          customerDeviceId: order.customerDeviceId,
          customerPhone: order.customerPhone || '',
          amountDelta: confirmedPaidCashOrOm,
          reason: `Avoir suite à revente au comptoir de ${order.ticketNumber}`,
          orderId,
          createdAt: nowIso,
        },
        ...next.credits,
      ],
    };
  }

  if (order.source === 'APP' && order.customerDeviceId) {
    next = appendNotification(next, {
      target: 'client',
      customerDeviceId: order.customerDeviceId,
      orderId,
      title: `Commande ${order.ticketNumber} revendue`,
      body:
        confirmedPaidCashOrOm > 0
          ? `Le délai de retrait étant dépassé, votre plat a été vendu au comptoir. Un avoir de ${confirmedPaidCashOrOm} FCFA a été ajouté à votre compte.`
          : 'Le délai de retrait étant dépassé, votre article a été vendu à un client présent au comptoir.',
      severity: 'error',
      smsFallback: true,
    });
  }

  next = appendAudit(
    next,
    'Revente au comptoir',
    `${order.ticketNumber} (${order.total} FCFA)${confirmedPaidCashOrOm > 0 ? ` — Avoir créé : ${confirmedPaidCashOrOm} FCFA` : ''}`,
    user
  );
  next = queueOperation(next, 'UPDATE_ORDER', `Revente ${order.ticketNumber}`, isOffline);
  return next;
}

export function confirmOrangeMoneyPayment(
  db: AppDatabase,
  orderId: string,
  reference: string,
  user: StaffUser
): AppDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return db;
  const nowIso = new Date().toISOString();

  const updatedPayments = order.payments.map((p) =>
    p.method === 'orange_money' && !p.confirmed
      ? {
          ...p,
          confirmed: true,
          reference: reference.trim(),
          confirmedBy: user.name,
          confirmedAt: nowIso,
        }
      : p
  );

  const updatedOrders = db.orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status: o.status === 'en_attente_paiement' ? ('acceptee' as const) : o.status,
          payments: updatedPayments,
          updatedAt: nowIso,
        }
      : o
  );

  let next: AppDatabase = { ...db, orders: updatedOrders };
  if (order.customerDeviceId) {
    const pickupStr = order.pickupTimeIso
      ? new Date(order.pickupTimeIso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      : '';
    next = appendNotification(next, {
      target: 'client',
      customerDeviceId: order.customerDeviceId,
      orderId,
      title: `Paiement confirmé · ${order.ticketNumber}`,
      body: pickupStr
        ? `Votre paiement Orange Money est confirmé. Retrait prévu à ${pickupStr}.`
        : 'Votre paiement Orange Money est confirmé. La préparation démarre.',
      severity: 'success',
    });
  }
  next = appendAudit(
    next,
    'Confirmation Orange Money',
    `${order.ticketNumber} — Réf : ${reference.trim()}`,
    user
  );
  return next;
}

export function updateClientOrderStatus(
  db: AppDatabase,
  orderId: string,
  status: Order['status'],
  user: StaffUser,
  options?: { soldToCounterCustomer?: boolean }
): AppDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return db;
  const nowIso = new Date().toISOString();

  const nextOrders = db.orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status,
          soldToCounterCustomer: options?.soldToCounterCustomer ?? o.soldToCounterCustomer,
          updatedAt: nowIso,
        }
      : o
  );

  let newMovements = db.stockMovements;
  // Quand une commande APP est remise, le stock passe en mouvement de vente définitif
  if (status === 'remise' && order.source === 'APP') {
    const alreadySold = db.stockMovements.some((m) => m.orderId === orderId && m.type === 'sale');
    if (!alreadySold) {
      const additions = order.lines
        .filter((l) => db.products.find((p) => p.id === l.productId)?.trackStock)
        .map((l) => ({
          id: generateUuid(),
          restaurant_id: db.restaurant.restaurant_id,
          productId: l.productId,
          type: 'sale' as const,
          quantityDelta: -l.quantity,
          note: `Remise ${order.ticketNumber}`,
          orderId,
          userId: user.id,
          createdAt: nowIso,
        }));
      newMovements = [...additions, ...newMovements];
    }
  }

  let next: AppDatabase = { ...db, orders: nextOrders, stockMovements: newMovements };

  if (order.customerDeviceId) {
    if (options?.soldToCounterCustomer) {
      next = appendNotification(next, {
        target: 'client',
        customerDeviceId: order.customerDeviceId,
        orderId,
        title: `Commande ${order.ticketNumber} revendue`,
        body: 'Le délai de retrait étant dépassé, votre article a été vendu à un client présent au comptoir.',
        severity: 'error',
        smsFallback: true,
      });
    } else if (status === 'acceptee') {
      next = appendNotification(next, {
        target: 'client',
        customerDeviceId: order.customerDeviceId,
        orderId,
        title: `Commande ${order.ticketNumber} acceptée`,
        body: 'Notre équipe prépare votre commande.',
        severity: 'info',
      });
    } else if (status === 'prete') {
      next = appendNotification(next, {
        target: 'client',
        customerDeviceId: order.customerDeviceId,
        orderId,
        title: `Commande ${order.ticketNumber} prête`,
        body:
          order.type === 'livraison'
            ? 'Votre commande est prête pour le départ en livraison.'
            : 'Votre commande est prête au comptoir. Présentez votre code.',
        severity: 'success',
        smsFallback: true,
      });
    }
  }
  return next;
}

export function reportClientRunningLate(db: AppDatabase, orderId: string): AppDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return db;
  const result = applyLateDelay(order);
  if (!result.ok) return db;

  let next: AppDatabase = {
    ...db,
    orders: db.orders.map((o) =>
      o.id === orderId
        ? {
            ...o,
            lateReported: true,
            pickupTimeIso: result.newPickupTimeIso,
            updatedAt: new Date().toISOString(),
          }
        : o
    ),
  };

  next = appendNotification(next, {
    target: 'caisse',
    orderId,
    title: `Retard signalé · ${order.ticketNumber}`,
    body: `${order.customerName || 'Client'} ajoute 10 minutes à son heure de retrait.`,
    severity: 'warning',
  });
  return next;
}

export function reconfirmClientPayment(
  db: AppDatabase,
  orderId: string,
  referenceNote?: string
): { db: AppDatabase; ok: boolean; count: number; reconfirmedAt: string; reference: string } {
  const order = db.orders.find((o) => o.id === orderId);
  const nowIso = new Date().toISOString();
  if (!order || order.status !== 'en_attente_paiement') {
    return { db, ok: false, count: order?.paymentReconfirmCount ?? 0, reconfirmedAt: nowIso, reference: '' };
  }
  const currentCount = order.paymentReconfirmCount ?? 0;
  if (currentCount >= 10) {
    return { db, ok: false, count: currentCount, reconfirmedAt: nowIso, reference: order.paymentReferenceNote || '' };
  }

  const nextCount = currentCount + 1;
  const cleanRef = (referenceNote || '').trim().slice(0, 48);
  const effectiveRef = cleanRef || order.paymentReferenceNote || '';

  let next: AppDatabase = {
    ...db,
    orders: db.orders.map((o) => {
      if (o.id !== orderId) return o;
      const updatedPayments = effectiveRef
        ? o.payments.map((p) =>
            p.method === 'orange_money' && !p.confirmed
              ? { ...p, reference: p.reference || effectiveRef }
              : p
          )
        : o.payments;
      return {
        ...o,
        payments: updatedPayments,
        paymentRequestedAt: nowIso,
        paymentReconfirmedAt: nowIso,
        paymentReconfirmCount: nextCount,
        ...(effectiveRef ? { paymentReferenceNote: effectiveRef } : {}),
        updatedAt: nowIso,
      };
    }),
  };

  next = appendNotification(next, {
    target: 'caisse',
    orderId,
    title: `Paiement reconfirmé · ${order.ticketNumber}`,
    body: `${order.customerName || 'Le client'} confirme avoir payé${effectiveRef ? ` (réf. ${effectiveRef})` : ''}. Vérifiez la réception Orange Money.`,
    severity: 'warning',
    smsFallback: true,
  });

  return { db: next, ok: true, count: nextCount, reconfirmedAt: nowIso, reference: effectiveRef };
}

export function addStockMovement(
  db: AppDatabase,
  productId: string,
  type: StockMovementType,
  quantityDelta: number,
  note: string,
  user: StaffUser,
  isOffline: boolean
): AppDatabase {
  const product = db.products.find((p) => p.id === productId);
  if (!product) return db;
  const nowIso = new Date().toISOString();

  let next: AppDatabase = {
    ...db,
    stockMovements: [
      {
        id: generateUuid(),
        restaurant_id: db.restaurant.restaurant_id,
        productId,
        type,
        quantityDelta: Math.round(quantityDelta),
        note: note.trim() || type,
        userId: user.id,
        createdAt: nowIso,
      },
      ...db.stockMovements,
    ],
    // Réapprovisionnement réactive automatiquement le produit s'il était épuisé manuellement
    products:
      type === 'restock' && quantityDelta > 0
        ? db.products.map((p) => (p.id === productId ? { ...p, manualSoldOut: false } : p))
        : db.products,
  };

  next = appendAudit(
    next,
    'Mouvement de stock',
    `${product.name} (${quantityDelta >= 0 ? '+' : ''}${quantityDelta}) — ${note}`,
    user
  );
  next = queueOperation(next, 'STOCK_MOVEMENT', `${product.name} ${quantityDelta}`, isOffline);
  return next;
}

export function addExpense(
  db: AppDatabase,
  payload: {
    amount: number;
    label: string;
    category: ExpenseCategory;
    source: ExpenseSource;
  },
  user: StaffUser,
  isOffline: boolean
): AppDatabase {
  const nowIso = getServerNowIso();
  const expense: Expense = {
    id: generateUuid(),
    restaurant_id: db.restaurant.restaurant_id,
    dayKey: getTodayDayKey(nowIso, db.restaurant),
    amount: Math.round(payload.amount),
    label: payload.label.trim(),
    category: payload.category,
    source: payload.source,
    userId: user.id,
    userName: user.name,
    createdAt: nowIso,
  };

  let next: AppDatabase = {
    ...db,
    expenses: [expense, ...db.expenses],
  };
  next = queueOperation(next, 'CREATE_EXPENSE', `${expense.label} (${expense.amount} FCFA)`, isOffline);
  return next;
}

export function recordCommissionSettlement(
  db: AppDatabase,
  payload: {
    dayKey: string;
    salesBaseAmount: number;
    ratePercent: number;
    commissionAmount: number;
    orderCount: number;
    paymentMethod: 'orange_money' | 'especes';
    reference?: string;
  },
  user: StaffUser,
  isOffline: boolean
): { db: AppDatabase; settlement: CommissionSettlement } {
  const nowIso = getServerNowIso();
  const settlement: CommissionSettlement = {
    id: `comm-${payload.dayKey}-${generateUuid().slice(0, 8)}`,
    restaurant_id: db.restaurant.restaurant_id,
    dayKey: payload.dayKey,
    salesBaseAmount: Math.max(0, Math.round(payload.salesBaseAmount)),
    ratePercent: Math.max(0, Math.min(50, payload.ratePercent)),
    commissionAmount: Math.max(0, Math.round(payload.commissionAmount)),
    orderCount: Math.max(0, Math.round(payload.orderCount)),
    status: 'paid',
    paymentMethod: payload.paymentMethod,
    recipientName: db.restaurant.commissionRecipientName || 'Innova Group',
    recipientPhone: db.restaurant.commissionRecipientPhone?.trim() || undefined,
    reference: payload.reference?.trim() || undefined,
    paidBy: user.name,
    paidAt: nowIso,
  };

  let next: AppDatabase = {
    ...db,
    commissions: [settlement, ...(db.commissions || [])],
    lastCommissionReminderDayKey: payload.dayKey,
  };
  next = appendAudit(
    next,
    'Versement commission',
    `${payload.dayKey} — ${settlement.commissionAmount} FCFA (${settlement.ratePercent}% sur ${settlement.salesBaseAmount} FCFA) via ${settlement.paymentMethod}${settlement.reference ? ` · Réf ${settlement.reference}` : ''}`,
    user
  );
  next = queueOperation(
    next,
    'PAY_COMMISSION',
    `Commission ${payload.dayKey} (${settlement.commissionAmount} FCFA)`,
    isOffline
  );
  return { db: next, settlement };
}

export function openDailySession(
  db: AppDatabase,
  dayKey: string,
  openingFloat: number,
  user: StaffUser
): AppDatabase {
  const nowIso = new Date().toISOString();
  const session: DailySession = {
    id: `sess-${dayKey}-${generateUuid().slice(0, 4)}`,
    restaurant_id: db.restaurant.restaurant_id,
    dayKey,
    openingFloat: Math.round(openingFloat),
    openedBy: user.name,
    openedAt: nowIso,
    status: 'open',
    corrections: [],
  };
  let next: AppDatabase = {
    ...db,
    sessions: [session, ...db.sessions],
  };
  next = appendAudit(
    next,
    'Ouverture journée',
    `Journée ${dayKey} ouverte avec un fond de caisse de ${openingFloat} FCFA`,
    user
  );
  return next;
}

export function closeDailySession(
  db: AppDatabase,
  dayKey: string,
  countedCash: number,
  expectedCash: number,
  gapReason: string,
  user: StaffUser
): AppDatabase {
  const nowIso = new Date().toISOString();
  const gap = Math.round(countedCash) - Math.round(expectedCash);
  const nextSessions = db.sessions.map((s) =>
    s.dayKey === dayKey && s.status === 'open'
      ? {
          ...s,
          status: 'closed' as const,
          countedCash: Math.round(countedCash),
          expectedCash: Math.round(expectedCash),
          cashGap: gap,
          gapReason: gapReason.trim() || undefined,
          closedBy: user.name,
          closedAt: nowIso,
          whatsappStatus: 'pending' as const,
        }
      : s
  );
  let next: AppDatabase = { ...db, sessions: nextSessions };
  // Sauvegarde automatique locale à chaque clôture (conservation 30 journalières / 12 mensuelles)
  const snapshot = createBackupSnapshot(next, `Clôture ${dayKey}`, 'daily');
  const dailyBackups = [snapshot, ...next.backups.filter((b) => b.kind === 'daily')].slice(0, 30);
  const otherBackups = next.backups.filter((b) => b.kind !== 'daily').slice(0, 12);
  next = { ...next, backups: [...dailyBackups, ...otherBackups] };
  next = appendAudit(
    next,
    'Clôture de journée',
    `${dayKey} — Compté: ${countedCash} FCFA · Attendu: ${expectedCash} FCFA · Écart: ${gap} FCFA${gapReason ? ` (${gapReason})` : ''}`,
    user
  );
  return next;
}

export function reopenDailySession(
  db: AppDatabase,
  sessionId: string,
  reason: string,
  user: StaffUser
): AppDatabase {
  const cleanReason = reason.trim();
  if (!cleanReason) return db;
  if (user.role !== 'gerant' && user.role !== 'proprietaire' && user.role !== 'admin') {
    return db;
  }
  const target = db.sessions.find((s) => s.id === sessionId);
  if (!target || target.status !== 'closed') return db;

  const nowIso = new Date().toISOString();
  const nextSessions = db.sessions.map((s) =>
    s.id === sessionId
      ? {
          ...s,
          status: 'open' as const,
          closedAt: undefined,
          closedBy: undefined,
          corrections: [
            {
              id: generateUuid(),
              note: `Journée rouverte — Motif : ${cleanReason}`,
              by: user.name,
              at: nowIso,
            },
            ...s.corrections,
          ],
        }
      : s
  );

  let next: AppDatabase = { ...db, sessions: nextSessions };
  next = appendAudit(
    next,
    'Réouverture de journée',
    `${target.dayKey} — Motif : ${cleanReason}`,
    user
  );
  return next;
}

export function updateRestaurantConfig(
  db: AppDatabase,
  patch: Partial<RestaurantConfig>,
  user?: StaffUser
): AppDatabase {
  let next: AppDatabase = {
    ...db,
    restaurant: { ...db.restaurant, ...patch },
  };
  if (user) {
    next = appendAudit(next, 'Réglages modifiés', Object.keys(patch).join(', '), user);
  }
  return next;
}

export function upsertProduct(
  db: AppDatabase,
  product: Product,
  user: StaffUser
): AppDatabase {
  const existing = db.products.find((p) => p.id === product.id);
  const products = existing
    ? db.products.map((p) => (p.id === product.id ? product : p))
    : [...db.products, product];

  let next: AppDatabase = { ...db, products };
  if (existing && existing.price !== product.price) {
    next = appendAudit(
      next,
      'Changement de prix',
      `${product.name} : ${existing.price} FCFA → ${product.price} FCFA`,
      user
    );
  } else if (!existing) {
    next = appendAudit(next, 'Produit ajouté', `${product.name} (${product.price} FCFA)`, user);
  }
  return next;
}

export function deleteProduct(
  db: AppDatabase,
  productId: string,
  user: StaffUser
): { db: AppDatabase; mode: 'deleted' | 'archived' } {
  const target = db.products.find((p) => p.id === productId);
  if (!target) return { db, mode: 'deleted' };

  const usedInOrders = db.orders.some((o) =>
    o.lines.some((l) => l.productId === productId)
  );
  const usedInMovements = db.stockMovements.some((m) => m.productId === productId);
  const preserveForHistory = usedInOrders || usedInMovements;

  const products = preserveForHistory
    ? db.products.map((p) =>
        p.id === productId ? { ...p, active: false, deleted: true, manualSoldOut: true } : p
      )
    : db.products.filter((p) => p.id !== productId);

  const heldOrders = db.heldOrders
    .map((h) => ({ ...h, lines: h.lines.filter((l) => l.productId !== productId) }))
    .filter((h) => h.lines.length > 0);

  let next: AppDatabase = { ...db, products, heldOrders };
  next = appendAudit(
    next,
    preserveForHistory ? 'Plat archivé (supprimé de la carte)' : 'Plat supprimé',
    `${target.name} (${target.price} FCFA)`,
    user
  );
  return { db: next, mode: preserveForHistory ? 'archived' : 'deleted' };
}

export function upsertCategory(
  db: AppDatabase,
  name: string,
  user?: StaffUser
): { db: AppDatabase; category: Category } {
  const cleanName = name.trim();
  const existing = db.categories.find(
    (c) => c.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (existing) {
    if (!existing.active) {
      const reactivated = { ...existing, active: true };
      return {
        db: {
          ...db,
          categories: db.categories.map((c) => (c.id === existing.id ? reactivated : c)),
        },
        category: reactivated,
      };
    }
    return { db, category: existing };
  }
  const category: Category = {
    id: `cat-${generateUuid().slice(0, 8)}`,
    restaurant_id: db.restaurant.restaurant_id,
    name: cleanName,
    sortOrder: db.categories.length + 1,
    active: true,
  };
  let next: AppDatabase = { ...db, categories: [...db.categories, category] };
  if (user) {
    next = appendAudit(next, 'Catégorie ajoutée', cleanName, user);
  }
  return { db: next, category };
}

export function addOrUpdateStaffUser(
  db: AppDatabase,
  payload: { id?: string; name: string; role: Exclude<Role, 'client'>; pin?: string; active: boolean },
  actor: StaffUser
): AppDatabase {
  const restaurantId = db.restaurant.restaurant_id;
  if (payload.id) {
    const users = db.users.map((u) =>
      u.id === payload.id
        ? {
            ...u,
            name: payload.name.trim(),
            role: payload.role,
            active: payload.active,
            pinHash: payload.pin ? hashPin(payload.pin, restaurantId) : u.pinHash,
          }
        : u
    );
    return appendAudit({ ...db, users }, 'Utilisateur modifié', payload.name, actor);
  }
  const newUser: StaffUser = {
    id: `user-${generateUuid().slice(0, 8)}`,
    restaurant_id: restaurantId,
    name: payload.name.trim(),
    role: payload.role,
    pinHash: hashPin(payload.pin || '1111', restaurantId),
    active: payload.active,
    createdAt: new Date().toISOString(),
  };
  return appendAudit({ ...db, users: [...db.users, newUser] }, 'Utilisateur ajouté', payload.name, actor);
}

export function replayOutboxQueue(db: AppDatabase): { db: AppDatabase; replayedCount: number } {
  const pending = db.outbox.filter((op) => !op.replayedAt);
  if (pending.length === 0) return { db, replayedCount: 0 };

  const nowIso = new Date().toISOString();
  const next: AppDatabase = {
    ...db,
    orders: db.orders.map((o) => (o.syncStatus === 'queued' ? { ...o, syncStatus: 'synced' } : o)),
    outbox: [],
    lastServerTimeIso: nowIso,
  };
  return { db: next, replayedCount: pending.length };
}
