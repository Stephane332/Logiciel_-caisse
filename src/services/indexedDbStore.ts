// C4 — Stockage transactionnel IndexedDB (via idb).
// Écrit chaque vente / mouvement / dépense / commission individuellement dans une transaction
// atomique sans jamais réécrire toute la base localStorage à chaque opération.

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AppDatabase,
  AppNotification,
  AuditLogEntry,
  BackupSnapshot,
  Category,
  CommissionSettlement,
  CustomerCredit,
  DailySession,
  ErrorLogEntry,
  Expense,
  HeldOrder,
  Order,
  OutboxOperation,
  Product,
  RestaurantConfig,
  StaffUser,
  StockMovement,
} from '../core/types';

const IDB_NAME = 'innova_group_pos_db';
const IDB_VERSION = 2;

interface PosIdbSchema extends DBSchema {
  meta: {
    key: string;
    value: {
      key: string;
      value: unknown;
    };
  };
  users: { key: string; value: StaffUser };
  categories: { key: string; value: Category };
  products: { key: string; value: Product };
  stockMovements: { key: string; value: StockMovement };
  orders: { key: string; value: Order };
  heldOrders: { key: string; value: HeldOrder };
  expenses: { key: string; value: Expense };
  sessions: { key: string; value: DailySession };
  credits: { key: string; value: CustomerCredit };
  commissions: { key: string; value: CommissionSettlement };
  notifications: { key: string; value: AppNotification };
  auditLogs: { key: string; value: AuditLogEntry };
  errorLogs: { key: string; value: ErrorLogEntry };
  outbox: { key: string; value: OutboxOperation };
  backups: { key: string; value: BackupSnapshot };
}

let dbPromise: Promise<IDBPDatabase<PosIdbSchema> | null> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function getPosIdb(): Promise<IDBPDatabase<PosIdbSchema> | null> {
  if (!isIndexedDbSupported()) return null;
  if (!dbPromise) {
    dbPromise = openDB<PosIdbSchema>(IDB_NAME, IDB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('users')) db.createObjectStore('users', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('products')) db.createObjectStore('products', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('stockMovements')) db.createObjectStore('stockMovements', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('orders')) db.createObjectStore('orders', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('heldOrders')) db.createObjectStore('heldOrders', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('expenses')) db.createObjectStore('expenses', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('credits')) db.createObjectStore('credits', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('commissions')) db.createObjectStore('commissions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('notifications')) db.createObjectStore('notifications', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('auditLogs')) db.createObjectStore('auditLogs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('errorLogs')) db.createObjectStore('errorLogs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups', { keyPath: 'id' });
      },
    }).catch(() => null);
  }
  return dbPromise;
}

/**
 * Écrit de façon atomique uniquement les enregistrements modifiés (diff par référence/id)
 * pour garantir zéro corruption même en cas de coupure de courant en pleine vente.
 */
export async function syncDatabaseDeltaToIdb(prev: AppDatabase | null, next: AppDatabase): Promise<void> {
  const idb = await getPosIdb();
  if (!idb) return;

  const storeNames = [
    'meta',
    'users',
    'categories',
    'products',
    'stockMovements',
    'orders',
    'heldOrders',
    'expenses',
    'sessions',
    'credits',
    'commissions',
    'notifications',
    'auditLogs',
    'errorLogs',
    'outbox',
    'backups',
  ] as const;

  const tx = idb.transaction(storeNames, 'readwrite');

  if (
    !prev ||
    prev.schemaVersion !== next.schemaVersion ||
    prev.lastAppVersion !== next.lastAppVersion ||
    prev.restaurant !== next.restaurant ||
    prev.counters !== next.counters ||
    prev.lastServerTimeIso !== next.lastServerTimeIso ||
    prev.lastWhatsappSummaryDayKey !== next.lastWhatsappSummaryDayKey ||
    prev.lastCommissionReminderDayKey !== next.lastCommissionReminderDayKey
  ) {
    const meta = tx.objectStore('meta');
    await meta.put({ key: 'schemaVersion', value: next.schemaVersion });
    if (next.lastAppVersion) {
      await meta.put({ key: 'lastAppVersion', value: next.lastAppVersion });
    }
    await meta.put({ key: 'restaurant', value: next.restaurant });
    await meta.put({ key: 'counters', value: next.counters });
    await meta.put({ key: 'lastServerTimeIso', value: next.lastServerTimeIso });
    if (next.lastWhatsappSummaryDayKey) {
      await meta.put({ key: 'lastWhatsappSummaryDayKey', value: next.lastWhatsappSummaryDayKey });
    }
    if (next.lastCommissionReminderDayKey) {
      await meta.put({
        key: 'lastCommissionReminderDayKey',
        value: next.lastCommissionReminderDayKey,
      });
    }
  }

  const syncCollection = async <T extends { id: string }>(
    name: Exclude<(typeof storeNames)[number], 'meta'>,
    prevArr: T[] | undefined,
    nextArr: T[]
  ) => {
    if (prevArr === nextArr) return;
    const store = tx.objectStore(name);
    if (!prevArr) {
      await store.clear();
      for (const item of nextArr) {
        await store.put(item as never);
      }
      return;
    }
    const prevMap = new Map(prevArr.map((x) => [x.id, x]));
    const nextIds = new Set<string>();
    for (const item of nextArr) {
      nextIds.add(item.id);
      if (prevMap.get(item.id) !== item) {
        await store.put(item as never);
      }
    }
    for (const old of prevArr) {
      if (!nextIds.has(old.id)) {
        await store.delete(old.id);
      }
    }
  };

  await syncCollection('users', prev?.users, next.users);
  await syncCollection('categories', prev?.categories, next.categories);
  await syncCollection('products', prev?.products, next.products);
  await syncCollection('stockMovements', prev?.stockMovements, next.stockMovements);
  await syncCollection('orders', prev?.orders, next.orders);
  await syncCollection('heldOrders', prev?.heldOrders, next.heldOrders);
  await syncCollection('expenses', prev?.expenses, next.expenses);
  await syncCollection('sessions', prev?.sessions, next.sessions);
  await syncCollection('credits', prev?.credits, next.credits);
  await syncCollection('commissions', prev?.commissions, next.commissions || []);
  await syncCollection('notifications', prev?.notifications, next.notifications);
  await syncCollection('auditLogs', prev?.auditLogs, next.auditLogs);
  await syncCollection('errorLogs', prev?.errorLogs, next.errorLogs);
  await syncCollection('outbox', prev?.outbox, next.outbox);
  await syncCollection('backups', prev?.backups, next.backups);

  await tx.done;
}

export async function loadDatabaseFromIdb(): Promise<AppDatabase | null> {
  const idb = await getPosIdb();
  if (!idb) return null;
  const restaurantRow = await idb.get('meta', 'restaurant');
  if (!restaurantRow?.value) return null;

  const schemaRow = await idb.get('meta', 'schemaVersion');
  const appVerRow = await idb.get('meta', 'lastAppVersion');
  const countersRow = await idb.get('meta', 'counters');
  const lastServerRow = await idb.get('meta', 'lastServerTimeIso');
  const lastWaRow = await idb.get('meta', 'lastWhatsappSummaryDayKey');
  const lastCommRow = await idb.get('meta', 'lastCommissionReminderDayKey');

  const [
    users,
    categories,
    products,
    stockMovements,
    orders,
    heldOrders,
    expenses,
    sessions,
    credits,
    commissions,
    notifications,
    auditLogs,
    errorLogs,
    outbox,
    backups,
  ] = await Promise.all([
    idb.getAll('users'),
    idb.getAll('categories'),
    idb.getAll('products'),
    idb.getAll('stockMovements'),
    idb.getAll('orders'),
    idb.getAll('heldOrders'),
    idb.getAll('expenses'),
    idb.getAll('sessions'),
    idb.getAll('credits'),
    idb.objectStoreNames.contains('commissions') ? idb.getAll('commissions') : Promise.resolve([]),
    idb.getAll('notifications'),
    idb.getAll('auditLogs'),
    idb.getAll('errorLogs'),
    idb.getAll('outbox'),
    idb.getAll('backups'),
  ]);

  return {
    schemaVersion: typeof schemaRow?.value === 'number' ? schemaRow.value : 2,
    lastAppVersion: typeof appVerRow?.value === 'string' ? appVerRow.value : undefined,
    restaurant: restaurantRow.value as RestaurantConfig,
    users,
    categories,
    products,
    stockMovements,
    orders,
    heldOrders,
    expenses,
    sessions,
    credits,
    commissions,
    notifications,
    auditLogs,
    errorLogs,
    outbox,
    counters: (countersRow?.value as AppDatabase['counters']) || { PC: 0, TEL: 0, APP: 0 },
    backups,
    lastWhatsappSummaryDayKey:
      typeof lastWaRow?.value === 'string' ? lastWaRow.value : undefined,
    lastCommissionReminderDayKey:
      typeof lastCommRow?.value === 'string' ? lastCommRow.value : undefined,
    lastServerTimeIso:
      typeof lastServerRow?.value === 'string'
        ? lastServerRow.value
        : new Date().toISOString(),
  };
}

export async function clearPosIdb(): Promise<void> {
  const idb = await getPosIdb();
  if (!idb) return;
  const stores = Array.from(idb.objectStoreNames);
  const tx = idb.transaction(stores, 'readwrite');
  for (const s of stores) {
    await tx.objectStore(s).clear();
  }
  await tx.done;
}

/**
 * C4 — Déclenche un téléchargement automatique de sauvegarde JSON (utilisé à chaque clôture).
 */
export function triggerJsonBackupDownload(snapshot: BackupSnapshot): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  try {
    const blob = new Blob([snapshot.dataJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeLabel = snapshot.label.replace(/[^a-zA-Z0-9_-]+/g, '_');
    a.download = `innova-backup-${safeLabel}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // ignore in headless/restricted contexts
  }
}
