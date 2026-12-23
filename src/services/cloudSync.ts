// Synchronisation hybride Firebase Firestore (Offline-First) entre la caisse PC et la PWA client.
// Respecte strictement le schéma firebase-blueprint.json et les règles firestore.rules.

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type {
  AppDatabase,
  Category,
  Order,
  OrderLineSnapshot,
  OrderStatus,
  PaymentEntry,
  Product,
  RestaurantConfig,
} from '../core/types';
import {
  OperationType,
  auth,
  db as fsDb,
  handleFirestoreError,
  testConnection,
} from './firebase';
import { applyServerClockSample } from './clock';
import { getProductAvailability } from '../core/stock';

const MAX_LEN = {
  id: 128,
  name: 80,
  tagline: 160,
  logoText: 3,
  phone: 30,
  address: 160,
  url: 512,
  hours: 60,
  ussd: 80,
  desc: 240,
  deliveryDesc: 280,
  cancelReason: 200,
  catName: 60,
  ticket: 24,
} as const;

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const SAFE_COLOR_RE = /^#[0-9a-fA-F]{3,6}$/;

function clip(value: string | undefined | null, max: number): string {
  return (value ?? '').toString().trim().slice(0, max);
}

function safeId(value: string): string {
  const cleaned = (value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, MAX_LEN.id);
  return SAFE_ID_RE.test(cleaned) ? cleaned : 'default-id';
}

function safeCloudImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  // Ne jamais pousser de lourds blobs base64 dans Firestore (limite 1 Mo & quotas).
  if (url.startsWith('data:')) return undefined;
  if (url.length > MAX_LEN.url) return undefined;
  return url;
}

function safeColor(color?: string): string {
  return color && SAFE_COLOR_RE.test(color) ? color : '#E8590C';
}

function tsToIso(value: unknown): string {
  if (value && typeof value === 'object' && 'toDate' in value) {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function buildPublicClientUrl(restaurantId: string, customBaseUrl?: string): string {
  const base =
    customBaseUrl && customBaseUrl.trim().startsWith('http')
      ? customBaseUrl.trim().replace(/\/+$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';
  return `${base}/?view=client&r=${encodeURIComponent(safeId(restaurantId))}`;
}

export function getRequestedRestaurantIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('r') || params.get('restaurant');
  if (!raw) return null;
  const cleaned = raw.trim();
  return SAFE_ID_RE.test(cleaned) && cleaned.length <= MAX_LEN.id ? cleaned : null;
}

export interface CloudRestaurantSnapshot {
  restaurant: Partial<RestaurantConfig> & { restaurant_id: string; ownerUid?: string };
  categories: Category[];
  products: Product[];
}

export async function initCloudConnection(): Promise<boolean> {
  return testConnection();
}

const STORAGE_POS_DEVICE_ID_KEY = 'innova_pos_device_id_v1';

export function getOrCreatePosDeviceId(): string {
  try {
    let id = localStorage.getItem(STORAGE_POS_DEVICE_ID_KEY);
    if (!id) {
      id = `pos-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
      localStorage.setItem(STORAGE_POS_DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'pos-default-device';
  }
}

/**
 * C3 — Mesure le décalage exact entre l'horloge serveur Firestore et l'horloge locale.
 */
export async function syncServerClockOffset(restaurantIdRaw: string): Promise<number> {
  const restaurantId = safeId(restaurantIdRaw);
  try {
    // Utilise le document vitrine / serveur pour obtenir le timestamp serveur Firestore
    const clockRef = doc(fsDb, 'restaurants', restaurantId, 'meta', 'serverClock');
    if (auth.currentUser?.emailVerified) {
      await setDoc(clockRef, { updatedAt: serverTimestamp() }, { merge: true });
    }
    const snap = await getDoc(clockRef);
    const ts = snap.exists() ? snap.data().updatedAt : undefined;
    if (ts && typeof ts === 'object' && 'toMillis' in ts) {
      return applyServerClockSample((ts as Timestamp).toMillis(), Date.now());
    }
  } catch {
    // Fallback silencieux si hors ligne ou droits insuffisants
  }
  return 0;
}

export interface ActiveWriterLockState {
  deviceId: string;
  label: 'PC' | 'TEL';
  lastHeartbeatIso: string;
}

/**
 * H3 — Verrou d'appareil actif dans Firestore : un seul poste vend à la fois.
 */
export async function acquireActiveWriterLock(
  restaurantIdRaw: string,
  deviceId: string,
  label: 'PC' | 'TEL'
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  try {
    const lockRef = doc(fsDb, 'restaurants', restaurantId, 'meta', 'activeWriter');
    await setDoc(
      lockRef,
      {
        deviceId: clip(deviceId, MAX_LEN.id),
        label,
        lastHeartbeatIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return true;
  } catch {
    return false;
  }
}

export function subscribeActiveWriterLock(
  restaurantIdRaw: string,
  onLock: (state: ActiveWriterLockState | null) => void
): () => void {
  const restaurantId = safeId(restaurantIdRaw);
  return onSnapshot(
    doc(fsDb, 'restaurants', restaurantId, 'meta', 'activeWriter'),
    (snap) => {
      if (!snap.exists()) {
        onLock(null);
        return;
      }
      const d = snap.data();
      onLock({
        deviceId: String(d.deviceId || ''),
        label: d.label === 'TEL' ? 'TEL' : 'PC',
        lastHeartbeatIso:
          typeof d.lastHeartbeatIso === 'string'
            ? d.lastHeartbeatIso
            : tsToIso(d.updatedAt),
      });
    },
    () => {
      onLock(null);
    }
  );
}

/**
 * Publie ou met à jour la vitrine publique du restaurant et son catalogue (gérant vérifié).
 */
export async function syncRestaurantToCloud(
  appDb: AppDatabase,
  ownerUid: string
): Promise<{ ok: boolean; reason?: string }> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { ok: false, reason: 'Connexion Google vérifiée requise.' };
  }
  const restaurantId = safeId(appDb.restaurant.restaurant_id);
  const restPath = `restaurants/${restaurantId}`;

  try {
    const restRef = doc(fsDb, 'restaurants', restaurantId);
    const existingSnap = await getDoc(restRef);

    const basePayload: Record<string, unknown> = {
      restaurantId,
      ownerUid: existingSnap.exists()
        ? (existingSnap.data().ownerUid as string) || ownerUid
        : ownerUid,
      name: clip(appDb.restaurant.name, MAX_LEN.name) || 'Innova Group',
      tagline: clip(appDb.restaurant.tagline, MAX_LEN.tagline),
      logoText: clip(appDb.restaurant.logoText, MAX_LEN.logoText).toUpperCase() || 'IG',
      primaryColor: safeColor(appDb.restaurant.primaryColor),
      phone: clip(appDb.restaurant.phone, MAX_LEN.phone),
      address: clip(appDb.restaurant.address, MAX_LEN.address),
      openingHoursLabel: clip(appDb.restaurant.openingHoursLabel, MAX_LEN.hours) || '11h00 – 23h00',
      isOpen: Boolean(appDb.restaurant.isOpen),
      deliveryFee: Math.max(0, Math.min(100000, Math.round(appDb.restaurant.deliveryFee || 0))),
      deliveryEstimatedMinutes: Math.max(
        5,
        Math.min(300, Math.round(appDb.restaurant.deliveryEstimatedMinutes || 35))
      ),
      cancelDelayMinutes: Math.max(
        5,
        Math.min(1440, Math.round(appDb.restaurant.cancelDelayMinutes || 60))
      ),
      firmReservationGraceMinutes: Math.max(
        0,
        Math.min(120, Math.round(appDb.restaurant.firmReservationGraceMinutes || 10))
      ),
      surgeMode: Boolean(appDb.restaurant.surgeMode),
      surgeExtraMinutes: Math.max(
        0,
        Math.min(120, Math.round(appDb.restaurant.surgeExtraMinutes || 10))
      ),
      orangeMoneyNumber: clip(appDb.restaurant.orangeMoneyNumber, MAX_LEN.phone),
      orangeMoneyMerchantCode: clip(appDb.restaurant.orangeMoneyMerchantCode, MAX_LEN.phone),
      ussdTemplate: clip(appDb.restaurant.ussdTemplate, MAX_LEN.ussd) || '*144*10*NUMERO*MONTANT#',
      prepaymentMode: appDb.restaurant.prepaymentMode === 'totalite' ? 'totalite' : 'acompte',
      depositPercent: Math.max(0, Math.min(100, Math.round(appDb.restaurant.depositPercent || 50))),
      heartbeatAt: clip(new Date().toISOString(), 40),
      updatedAt: serverTimestamp(),
    };

    const heroUrl = safeCloudImageUrl(appDb.restaurant.heroImageUrl);
    if (heroUrl) basePayload.heroImageUrl = heroUrl;

    if (!existingSnap.exists()) {
      await setDoc(restRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(restRef, basePayload);
    }

    // Synchroniser les catégories & produits actifs par lot (max 400 opérations)
    const batch = writeBatch(fsDb);
    const cats = appDb.categories.slice(0, 60);
    for (const c of cats) {
      const catId = safeId(c.id);
      const catRef = doc(fsDb, 'restaurants', restaurantId, 'categories', catId);
      const catSnap = await getDoc(catRef);
      if (!catSnap.exists()) {
        batch.set(catRef, {
          id: catId,
          restaurantId,
          name: clip(c.name, MAX_LEN.catName) || 'Catégorie',
          sortOrder: Math.max(0, Math.min(1000, Math.round(c.sortOrder || 0))),
          active: Boolean(c.active),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(catRef, {
          name: clip(c.name, MAX_LEN.catName) || 'Catégorie',
          sortOrder: Math.max(0, Math.min(1000, Math.round(c.sortOrder || 0))),
          active: Boolean(c.active),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const prods = appDb.products.slice(0, 120);
    for (const p of prods) {
      const prodId = safeId(p.id);
      const prodRef = doc(fsDb, 'restaurants', restaurantId, 'menu', prodId);
      const prodSnap = await getDoc(prodRef);
      const imgUrl = safeCloudImageUrl(p.imageUrl);
      const avail = getProductAvailability(p, appDb.stockMovements, appDb.orders);
      const isEffectivelyActive = Boolean(p.active && !p.deleted);
      const isEffectivelySoldOut = Boolean(p.manualSoldOut || !avail.isAvailable);
      const prodData: Record<string, unknown> = {
        categoryId: safeId(p.categoryId),
        name: clip(p.name, MAX_LEN.name) || 'Plat',
        description: clip(p.description, MAX_LEN.desc),
        price: Math.max(0, Math.min(5000000, Math.round(p.price || 0))),
        prepMinutes: Math.max(0, Math.min(240, Math.round(p.prepMinutes || 10))),
        resellable: Boolean(p.resellable),
        trackStock: Boolean(p.trackStock),
        lowStockThreshold: Math.max(0, Math.min(10000, Math.round(p.lowStockThreshold || 0))),
        manualSoldOut: isEffectivelySoldOut,
        active: isEffectivelyActive,
        accentTone: p.accentTone || 'orange',
        iconKey: p.iconKey || 'burger',
        updatedAt: serverTimestamp(),
      };
      if (imgUrl) prodData.imageUrl = imgUrl;

      if (!prodSnap.exists()) {
        if (isEffectivelyActive) {
          batch.set(prodRef, {
            id: prodId,
            restaurantId,
            ...prodData,
            createdAt: serverTimestamp(),
          });
        }
      } else {
        batch.update(prodRef, prodData);
      }
    }

    await batch.commit();
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, restPath);
  }
}

/**
 * Désactive immédiatement un plat supprimé côté caisse dans le catalogue public Firestore.
 */
export async function deactivateCloudMenuItem(
  restaurantIdRaw: string,
  productIdRaw: string
): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  const restaurantId = safeId(restaurantIdRaw);
  const prodId = safeId(productIdRaw);
  try {
    const prodRef = doc(fsDb, 'restaurants', restaurantId, 'menu', prodId);
    const snap = await getDoc(prodRef);
    if (!snap.exists()) return;
    await updateDoc(prodRef, {
      active: false,
      manualSoldOut: true,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non bloquant si hors ligne : la prochaine synchro mettra à jour le catalogue
  }
}

/**
 * Envoie un signal léger heartbeat de la caisse PC vers Firestore.
 */
export async function sendCloudHeartbeat(restaurantIdRaw: string): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  const restaurantId = safeId(restaurantIdRaw);
  const path = `restaurants/${restaurantId}`;
  try {
    await updateDoc(doc(fsDb, 'restaurants', restaurantId), {
      heartbeatAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    // Ne bloque jamais la vente locale en cas d'échec réseau temporaire
    console.warn('Heartbeat cloud différé :', path, error);
  }
}

/**
 * Recherche le restaurant possédé par le gérant connecté (utile sur un nouveau PC).
 */
export async function fetchMyOwnedRestaurants(ownerUid: string): Promise<string[]> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return [];
  const path = 'restaurants';
  try {
    const q = query(
      collection(fsDb, path),
      where('ownerUid', '==', ownerUid),
      limit(10)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Charge la vitrine publique et le menu d'un restaurant (accessible sans mot de passe client).
 */
export async function fetchPublicRestaurantStorefront(
  restaurantIdRaw: string
): Promise<CloudRestaurantSnapshot | null> {
  const restaurantId = safeId(restaurantIdRaw);
  const restPath = `restaurants/${restaurantId}`;
  try {
    const restSnap = await getDoc(doc(fsDb, 'restaurants', restaurantId));
    if (!restSnap.exists()) return null;
    const d = restSnap.data();

    const catsSnap = await getDocs(
      query(
        collection(fsDb, 'restaurants', restaurantId, 'categories'),
        where('restaurantId', '==', restaurantId),
        limit(60)
      )
    );
    const categories: Category[] = catsSnap.docs.map((cd) => {
      const x = cd.data();
      return {
        id: String(x.id || cd.id),
        restaurant_id: restaurantId,
        name: String(x.name || ''),
        sortOrder: Number(x.sortOrder || 0),
        active: Boolean(x.active),
      };
    });

    const menuSnap = await getDocs(
      query(
        collection(fsDb, 'restaurants', restaurantId, 'menu'),
        where('restaurantId', '==', restaurantId),
        limit(120)
      )
    );
    const products: Product[] = menuSnap.docs.map((pd) => {
      const x = pd.data();
      return {
        id: String(x.id || pd.id),
        restaurant_id: restaurantId,
        categoryId: String(x.categoryId || ''),
        name: String(x.name || ''),
        description: String(x.description || ''),
        price: Math.round(Number(x.price || 0)),
        prepMinutes: Math.round(Number(x.prepMinutes || 10)),
        resellable: Boolean(x.resellable),
        trackStock: Boolean(x.trackStock),
        lowStockThreshold: Math.round(Number(x.lowStockThreshold || 0)),
        manualSoldOut: Boolean(x.manualSoldOut),
        active: Boolean(x.active),
        accentTone: (x.accentTone || 'orange') as Product['accentTone'],
        iconKey: (x.iconKey || 'burger') as Product['iconKey'],
        imageUrl: typeof x.imageUrl === 'string' ? x.imageUrl : undefined,
      };
    });

    return {
      restaurant: {
        id: restaurantId,
        restaurant_id: restaurantId,
        name: String(d.name || 'Innova Group'),
        tagline: String(d.tagline || ''),
        logoText: String(d.logoText || 'IG'),
        primaryColor: String(d.primaryColor || '#E8590C'),
        phone: String(d.phone || ''),
        address: String(d.address || ''),
        heroImageUrl: typeof d.heroImageUrl === 'string' ? d.heroImageUrl : undefined,
        openingHoursLabel: String(d.openingHoursLabel || '11h00 – 23h00'),
        isOpen: Boolean(d.isOpen),
        deliveryFee: Math.round(Number(d.deliveryFee || 0)),
        deliveryEstimatedMinutes: Math.round(Number(d.deliveryEstimatedMinutes || 35)),
        cancelDelayMinutes: Math.round(Number(d.cancelDelayMinutes || 60)),
        firmReservationGraceMinutes: Math.round(Number(d.firmReservationGraceMinutes || 10)),
        surgeMode: Boolean(d.surgeMode),
        surgeExtraMinutes: Math.round(Number(d.surgeExtraMinutes || 10)),
        orangeMoneyNumber: String(d.orangeMoneyNumber || ''),
        orangeMoneyMerchantCode: String(d.orangeMoneyMerchantCode || ''),
        ussdTemplate: String(d.ussdTemplate || '*144*10*NUMERO*MONTANT#'),
        prepaymentMode: d.prepaymentMode === 'totalite' ? 'totalite' : 'acompte',
        depositPercent: Math.round(Number(d.depositPercent || 50)),
        heartbeatAt: typeof d.heartbeatAt === 'string' ? d.heartbeatAt : new Date().toISOString(),
        onboardingCompleted: true,
        ownerUid: typeof d.ownerUid === 'string' ? d.ownerUid : undefined,
      },
      categories,
      products,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, restPath);
  }
}

/**
 * Écoute en TEMPS RÉEL la vitrine publique, les catégories et les produits disponibles d'un restaurant.
 */
export function subscribePublicRestaurantStorefront(
  restaurantIdRaw: string,
  callbacks: {
    onRestaurant: (patch: Partial<RestaurantConfig> & { restaurant_id: string }) => void;
    onCategories: (categories: Category[]) => void;
    onProducts: (products: Product[]) => void;
    onError?: () => void;
  }
): () => void {
  const restaurantId = safeId(restaurantIdRaw);
  let restaurantExistsInCloud = false;
  let pendingCategories: Category[] | null = null;
  let pendingProducts: Product[] | null = null;

  const flushPending = () => {
    if (!restaurantExistsInCloud) return;
    if (pendingCategories !== null) {
      callbacks.onCategories(pendingCategories);
      pendingCategories = null;
    }
    if (pendingProducts !== null) {
      callbacks.onProducts(pendingProducts);
      pendingProducts = null;
    }
  };

  const unsubRest = onSnapshot(
    doc(fsDb, 'restaurants', restaurantId),
    (snap) => {
      if (!snap.exists()) {
        restaurantExistsInCloud = false;
        callbacks.onError?.();
        return;
      }
      restaurantExistsInCloud = true;
      const d = snap.data();
      callbacks.onRestaurant({
        id: restaurantId,
        restaurant_id: restaurantId,
        name: String(d.name || 'Innova Group'),
        tagline: String(d.tagline || ''),
        logoText: String(d.logoText || 'IG'),
        primaryColor: String(d.primaryColor || '#E8590C'),
        phone: String(d.phone || ''),
        address: String(d.address || ''),
        heroImageUrl: typeof d.heroImageUrl === 'string' ? d.heroImageUrl : undefined,
        openingHoursLabel: String(d.openingHoursLabel || '11h00 – 23h00'),
        isOpen: Boolean(d.isOpen),
        deliveryFee: Math.round(Number(d.deliveryFee || 0)),
        deliveryEstimatedMinutes: Math.round(Number(d.deliveryEstimatedMinutes || 35)),
        cancelDelayMinutes: Math.round(Number(d.cancelDelayMinutes || 60)),
        firmReservationGraceMinutes: Math.round(Number(d.firmReservationGraceMinutes || 10)),
        surgeMode: Boolean(d.surgeMode),
        surgeExtraMinutes: Math.round(Number(d.surgeExtraMinutes || 10)),
        orangeMoneyNumber: String(d.orangeMoneyNumber || ''),
        orangeMoneyMerchantCode: String(d.orangeMoneyMerchantCode || ''),
        ussdTemplate: String(d.ussdTemplate || '*144*10*NUMERO*MONTANT#'),
        prepaymentMode: d.prepaymentMode === 'totalite' ? 'totalite' : 'acompte',
        depositPercent: Math.round(Number(d.depositPercent || 50)),
        heartbeatAt: typeof d.heartbeatAt === 'string' ? d.heartbeatAt : new Date().toISOString(),
        onboardingCompleted: true,
      });
      flushPending();
    },
    () => {
      restaurantExistsInCloud = false;
      callbacks.onError?.();
    }
  );

  const unsubCats = onSnapshot(
    query(
      collection(fsDb, 'restaurants', restaurantId, 'categories'),
      where('restaurantId', '==', restaurantId),
      limit(60)
    ),
    (catsSnap) => {
      const categories: Category[] = catsSnap.docs.map((cd) => {
        const x = cd.data();
        return {
          id: String(x.id || cd.id),
          restaurant_id: restaurantId,
          name: String(x.name || ''),
          sortOrder: Number(x.sortOrder || 0),
          active: Boolean(x.active),
        };
      });
      if (restaurantExistsInCloud) {
        callbacks.onCategories(categories);
      } else {
        pendingCategories = categories;
      }
    },
    () => callbacks.onError?.()
  );

  const unsubMenu = onSnapshot(
    query(
      collection(fsDb, 'restaurants', restaurantId, 'menu'),
      where('restaurantId', '==', restaurantId),
      limit(120)
    ),
    (menuSnap) => {
      const products: Product[] = menuSnap.docs.map((pd) => {
        const x = pd.data();
        return {
          id: String(x.id || pd.id),
          restaurant_id: restaurantId,
          categoryId: String(x.categoryId || ''),
          name: String(x.name || ''),
          description: String(x.description || ''),
          price: Math.round(Number(x.price || 0)),
          prepMinutes: Math.round(Number(x.prepMinutes || 10)),
          resellable: Boolean(x.resellable),
          trackStock: Boolean(x.trackStock),
          lowStockThreshold: Math.round(Number(x.lowStockThreshold || 0)),
          manualSoldOut: Boolean(x.manualSoldOut),
          active: Boolean(x.active),
          accentTone: (x.accentTone || 'orange') as Product['accentTone'],
          iconKey: (x.iconKey || 'burger') as Product['iconKey'],
          imageUrl: typeof x.imageUrl === 'string' ? x.imageUrl : undefined,
        };
      });
      if (restaurantExistsInCloud) {
        callbacks.onProducts(products);
      } else {
        pendingProducts = products;
      }
    },
    () => callbacks.onError?.()
  );

  return () => {
    unsubRest();
    unsubCats();
    unsubMenu();
  };
}

/**
 * Soumet de façon atomique une commande client APP + sa projection publique orderStatus (zéro PII).
 */
export async function submitClientOrderToCloud(
  restaurantIdRaw: string,
  order: Order
): Promise<boolean> {
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(order.id);
  const path = `restaurants/${restaurantId}/orders/${orderId}`;

  try {
    const batch = writeBatch(fsDb);
    const orderRef = doc(fsDb, 'restaurants', restaurantId, 'orders', orderId);
    const statusRef = doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId);

    const safeLines: OrderLineSnapshot[] = order.lines.slice(0, 40).map((l) => ({
      id: safeId(l.id),
      productId: safeId(l.productId),
      productName: clip(l.productName, MAX_LEN.name),
      unitPrice: Math.max(0, Math.round(l.unitPrice || 0)),
      quantity: Math.max(1, Math.round(l.quantity || 1)),
      prepMinutes: Math.max(0, Math.round(l.prepMinutes || 10)),
      resellable: Boolean(l.resellable),
      ...(l.note ? { note: clip(l.note, 120) } : {}),
    }));

    const safePayments: PaymentEntry[] = order.payments.slice(0, 10).map((p) => ({
      ...p,
      id: safeId(p.id),
      restaurant_id: restaurantId,
      orderId,
      amount: Math.max(0, Math.round(p.amount || 0)),
    }));

    const subtotal = Math.max(0, Math.round(order.subtotal || 0));
    const deliveryFee = Math.max(0, Math.round(order.deliveryFee || 0));
    // Respect strict des règles Firestore pour un client non authentifié : crédit = 0
    const safeTotal = subtotal + deliveryFee;

    const orderPayload: Record<string, unknown> = {
      id: orderId,
      restaurantId,
      ticketNumber: clip(order.ticketNumber, MAX_LEN.ticket),
      source: 'APP',
      type: order.type,
      status:
        order.status === 'en_attente_paiement' ? 'en_attente_paiement' : 'en_attente',
      dayKey: order.dayKey,
      subtotal,
      deliveryFee,
      creditApplied: 0,
      total: safeTotal,
      lines: safeLines,
      payments: safePayments,
      requiresPrepayment: Boolean(order.requiresPrepayment),
      requiredAmount: Math.max(0, Math.round(order.requiredAmount || 0)),
      lateReported: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (order.customerDeviceId) orderPayload.customerDeviceId = clip(order.customerDeviceId, MAX_LEN.id);
    if (order.customerName) orderPayload.customerName = clip(order.customerName, MAX_LEN.name);
    if (order.customerPhone) orderPayload.customerPhone = clip(order.customerPhone, MAX_LEN.phone);
    if (order.pickupTimeIso) orderPayload.pickupTimeIso = clip(order.pickupTimeIso, 40);
    if (order.deliveryDescription) {
      orderPayload.deliveryDescription = clip(order.deliveryDescription, MAX_LEN.deliveryDesc);
    }
    if (typeof order.deliveryLat === 'number') orderPayload.deliveryLat = order.deliveryLat;
    if (typeof order.deliveryLng === 'number') orderPayload.deliveryLng = order.deliveryLng;

    const statusPayload: Record<string, unknown> = {
      orderId,
      restaurantId,
      ticketNumber: clip(order.ticketNumber, MAX_LEN.ticket),
      status:
        order.status === 'en_attente_paiement' ? 'en_attente_paiement' : 'en_attente',
      lateReported: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (order.pickupTimeIso) statusPayload.pickupTimeIso = clip(order.pickupTimeIso, 40);

    batch.set(orderRef, orderPayload);
    batch.set(statusRef, statusPayload);
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Met à jour le statut d'une commande (et sa projection publique) depuis la caisse PC.
 */
export async function syncOrderStatusUpdateToCloud(
  restaurantIdRaw: string,
  order: Order
): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(order.id);
  const path = `restaurants/${restaurantId}/orders/${orderId}`;
  try {
    const batch = writeBatch(fsDb);
    const orderRef = doc(fsDb, 'restaurants', restaurantId, 'orders', orderId);
    const statusRef = doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId);

    const statusUpdate: Record<string, unknown> = {
      status: order.status,
      lateReported: Boolean(order.lateReported),
      updatedAt: serverTimestamp(),
    };
    if (order.pickupTimeIso) statusUpdate.pickupTimeIso = clip(order.pickupTimeIso, 40);
    if (typeof order.soldToCounterCustomer === 'boolean') {
      statusUpdate.soldToCounterCustomer = order.soldToCounterCustomer;
    }

    if (order.status === 'annulee') {
      batch.update(orderRef, {
        status: 'annulee',
        cancelReason: clip(order.cancelReason, MAX_LEN.cancelReason) || 'Annulée',
        cancelledBy: clip(order.cancelledBy, MAX_LEN.name) || 'Gérant',
        ...(typeof order.soldToCounterCustomer === 'boolean'
          ? { soldToCounterCustomer: order.soldToCounterCustomer }
          : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(orderRef, {
        status: order.status,
        payments: order.payments.slice(0, 10),
        ...(typeof order.soldToCounterCustomer === 'boolean'
          ? { soldToCounterCustomer: order.soldToCounterCustomer }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(statusRef, statusUpdate);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Permet au client de signaler un retard (+10 min) UNE seule fois sur la projection publique.
 */
export async function reportLateToCloud(
  restaurantIdRaw: string,
  orderIdRaw: string,
  newPickupTimeIso: string
): Promise<void> {
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(orderIdRaw);
  const path = `restaurants/${restaurantId}/orderStatus/${orderId}`;
  try {
    await updateDoc(doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId), {
      lateReported: true,
      pickupTimeIso: clip(newPickupTimeIso, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Écoute en temps réel les commandes reçues pour le gérant connecté (requête bornée).
 */
export function subscribeCloudOrdersForPos(
  restaurantIdRaw: string,
  onOrders: (orders: Order[]) => void
): () => void {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return () => {};
  const restaurantId = safeId(restaurantIdRaw);
  const path = `restaurants/${restaurantId}/orders`;
  const q = query(
    collection(fsDb, 'restaurants', restaurantId, 'orders'),
    where('restaurantId', '==', restaurantId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const mapped: Order[] = snap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          ticketNumber: String(x.ticketNumber || 'APP-0000'),
          source: (x.source || 'APP') as Order['source'],
          type: (x.type || 'a_emporter') as Order['type'],
          status: (x.status || 'en_attente') as OrderStatus,
          lines: Array.isArray(x.lines) ? (x.lines as OrderLineSnapshot[]) : [],
          subtotal: Math.round(Number(x.subtotal || 0)),
          deliveryFee: Math.round(Number(x.deliveryFee || 0)),
          creditApplied: Math.round(Number(x.creditApplied || 0)),
          total: Math.round(Number(x.total || 0)),
          payments: Array.isArray(x.payments) ? (x.payments as PaymentEntry[]) : [],
          dayKey: String(x.dayKey || ''),
          customerDeviceId: typeof x.customerDeviceId === 'string' ? x.customerDeviceId : undefined,
          customerName: typeof x.customerName === 'string' ? x.customerName : undefined,
          customerPhone: typeof x.customerPhone === 'string' ? x.customerPhone : undefined,
          pickupTimeIso: typeof x.pickupTimeIso === 'string' ? x.pickupTimeIso : undefined,
          deliveryDescription:
            typeof x.deliveryDescription === 'string' ? x.deliveryDescription : undefined,
          deliveryLat: typeof x.deliveryLat === 'number' ? x.deliveryLat : undefined,
          deliveryLng: typeof x.deliveryLng === 'number' ? x.deliveryLng : undefined,
          requiresPrepayment: Boolean(x.requiresPrepayment),
          requiredAmount: Math.round(Number(x.requiredAmount || 0)),
          lateReported: Boolean(x.lateReported),
          soldToCounterCustomer: Boolean(x.soldToCounterCustomer),
          cancelReason: typeof x.cancelReason === 'string' ? x.cancelReason : undefined,
          cancelledBy: typeof x.cancelledBy === 'string' ? x.cancelledBy : undefined,
          cashierName: typeof x.cashierName === 'string' ? x.cashierName : undefined,
          createdAt: tsToIso(x.createdAt),
          updatedAt: tsToIso(x.updatedAt),
          syncStatus: 'synced',
        };
      });
      onOrders(mapped);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

/**
 * Écoute en temps réel le statut public sans PII d'une commande client (1 doc unique).
 */
export function subscribeClientOrderStatus(
  restaurantIdRaw: string,
  orderIdRaw: string,
  onStatus: (patch: {
    status: OrderStatus;
    pickupTimeIso?: string;
    lateReported: boolean;
    soldToCounterCustomer?: boolean;
  }) => void
): () => void {
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(orderIdRaw);
  const path = `restaurants/${restaurantId}/orderStatus/${orderId}`;
  return onSnapshot(
    doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId),
    (snap) => {
      if (!snap.exists()) return;
      const x = snap.data();
      onStatus({
        status: (x.status || 'en_attente') as OrderStatus,
        pickupTimeIso: typeof x.pickupTimeIso === 'string' ? x.pickupTimeIso : undefined,
        lateReported: Boolean(x.lateReported),
        soldToCounterCustomer:
          typeof x.soldToCounterCustomer === 'boolean' ? x.soldToCounterCustomer : undefined,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}
