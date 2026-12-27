// Synchronisation hybride Firebase Firestore (Offline-First) entre la caisse PC et la PWA client.
// Respecte strictement le schéma firebase-blueprint.json et les règles firestore.rules.

import {
  collection,
  deleteField,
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
import { isValidCoords, roundCoord } from '../core/geo';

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

/**
 * Supprime récursivement les propriétés `undefined` des objets et tableaux
 * avant écriture Firestore (Firestore rejette toute valeur `undefined`),
 * tout en préservant les objets sentinelles Firestore (serverTimestamp, deleteField, etc.).
 */
export function sanitizeForFirestore<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      clean[k] = sanitizeForFirestore(v);
    }
    return clean as T;
  }
  return value;
}

function tsToIso(value: unknown): string {
  if (value && typeof value === 'object' && 'toDate' in value) {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export const DEFAULT_PUBLIC_STOREFRONT_URL = 'https://innova-group-caisse.web.app';

export function buildPublicClientUrl(restaurantId: string, customBaseUrl?: string): string {
  const candidates = [
    customBaseUrl?.trim(),
    typeof window !== 'undefined' ? window.location.origin : '',
    DEFAULT_PUBLIC_STOREFRONT_URL,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') continue;
      url.search = '';
      url.hash = '';
      return url.toString().replace(/\/+$/, '') + '/?view=client&r=' + encodeURIComponent(safeId(restaurantId));
    } catch {
      continue;
    }
  }
  return '';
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
    if (auth.currentUser?.emailVerified && ts && typeof ts === 'object' && 'toMillis' in ts) {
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
      openingHoursLabel: clip(appDb.restaurant.openingHoursLabel, MAX_LEN.hours),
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

    if (isValidCoords(appDb.restaurant.latitude, appDb.restaurant.longitude)) {
      basePayload.latitude = roundCoord(appDb.restaurant.latitude!);
      basePayload.longitude = roundCoord(appDb.restaurant.longitude!);
    } else if (existingSnap.exists()) {
      basePayload.latitude = deleteField();
      basePayload.longitude = deleteField();
    }

    if (!existingSnap.exists()) {
      await setDoc(restRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(restRef, basePayload);
    }

    // Synchroniser les catégories & produits actifs par lot (max 400 opérations)
    let batch = writeBatch(fsDb);
    let operations = 0;
    const flushBatch = async () => {
      if (operations < 400) return;
      await batch.commit();
      batch = writeBatch(fsDb);
      operations = 0;
    };
    const cats = appDb.categories;
    for (const c of cats) {
      await flushBatch();
      operations++;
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

    const prods = appDb.products;
    for (const p of prods) {
      await flushBatch();
      operations++;
      const prodId = safeId(p.id);
      const prodRef = doc(fsDb, 'restaurants', restaurantId, 'menu', prodId);
      const prodSnap = await getDoc(prodRef);
      const imgUrl = safeCloudImageUrl(p.imageUrl);
      const isEffectivelyActive = Boolean(p.active && !p.deleted);
      // Côté client, la collection privée stockMovements n'est pas accessible :
      // la caisse calcule la disponibilité réelle (stock - réservations + drapeau manuel)
      // et la publie dans manualSoldOut. Lorsque le plat est réapprovisionné ou qu'une
      // commande expire (> 24 h) / est annulée, manualSoldOut repasse aussitôt à false.
      const avail = getProductAvailability(p, appDb.stockMovements, appDb.orders);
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
        where('restaurantId', '==', restaurantId)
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
        where('restaurantId', '==', restaurantId)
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
        lowStockThreshold: Math.round(Number(x.lowStockThreshold || 0)),
        manualSoldOut: Boolean(x.manualSoldOut),
        // Le client ne gère pas le suivi fin (trackStock=false) : la disponibilité
        // s'appuie uniquement sur active + manualSoldOut, pilotés manuellement en caisse.
        trackStock: false,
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
        latitude: isValidCoords(d.latitude as number, d.longitude as number)
          ? Number(d.latitude)
          : undefined,
        longitude: isValidCoords(d.latitude as number, d.longitude as number)
          ? Number(d.longitude)
          : undefined,
        heroImageUrl: typeof d.heroImageUrl === 'string' ? d.heroImageUrl : undefined,
        openingHoursLabel: String(d.openingHoursLabel || ''),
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
        latitude: isValidCoords(d.latitude as number, d.longitude as number)
          ? Number(d.latitude)
          : undefined,
        longitude: isValidCoords(d.latitude as number, d.longitude as number)
          ? Number(d.longitude)
          : undefined,
        heroImageUrl: typeof d.heroImageUrl === 'string' ? d.heroImageUrl : undefined,
        openingHoursLabel: String(d.openingHoursLabel || ''),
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
      where('restaurantId', '==', restaurantId)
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
      where('restaurantId', '==', restaurantId)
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
          trackStock: false, // La disponibilité réelle est déjà calculée côté caisse dans manualSoldOut (les mouvements ne sont pas publics)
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
    const restSnap = await getDoc(doc(fsDb, 'restaurants', restaurantId));
    if (!restSnap.exists()) {
      return false;
    }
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

    batch.set(orderRef, sanitizeForFirestore(orderPayload));
    batch.set(statusRef, sanitizeForFirestore(statusPayload));
    await batch.commit();
    return true;
  } catch (error) {
    console.error('Échec envoi commande client vers Firestore :', path, error);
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
      batch.update(orderRef, sanitizeForFirestore({
        status: order.status,
        payments: order.payments.slice(0, 10),
        ...(typeof order.soldToCounterCustomer === 'boolean'
          ? { soldToCounterCustomer: order.soldToCounterCustomer }
          : {}),
        updatedAt: serverTimestamp(),
      }));
    }

    batch.update(statusRef, sanitizeForFirestore(statusUpdate));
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
  if (orderId.startsWith('ord-seed-')) return;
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
 * Permet au client de reconfirmer qu'il a payé (avec référence SMS facultative)
 * lorsque la commande est toujours en attente de validation Orange Money.
 */
export async function reconfirmClientPaymentToCloud(
  restaurantIdRaw: string,
  orderIdRaw: string,
  nextCount: number,
  reconfirmedAtIso: string,
  referenceNote?: string
): Promise<void> {
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(orderIdRaw);
  if (orderId.startsWith('ord-seed-')) return;
  const path = `restaurants/${restaurantId}/orderStatus/${orderId}`;
  try {
    const payload: Record<string, unknown> = {
      paymentReconfirmedAt: clip(reconfirmedAtIso, 40),
      paymentReconfirmCount: Math.max(1, Math.min(10, Math.round(nextCount))),
      updatedAt: serverTimestamp(),
    };
    const cleanRef = clip(referenceNote, 48);
    if (cleanRef) {
      payload.paymentReferenceNote = cleanRef;
    }
    await updateDoc(doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Écoute en temps réel les projections orderStatus du restaurant (relances paiement, retards)
 * pour la caisse connectée.
 */
export function subscribeCloudOrderStatusesForPos(
  restaurantIdRaw: string,
  onStatuses: (
    statuses: Array<{
      orderId: string;
      lateReported: boolean;
      pickupTimeIso?: string;
      paymentReconfirmedAt?: string;
      paymentReconfirmCount?: number;
      paymentReferenceNote?: string;
    }>
  ) => void
): () => void {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return () => {};
  const restaurantId = safeId(restaurantIdRaw);
  const path = `restaurants/${restaurantId}/orderStatus`;
  const q = query(
    collection(fsDb, 'restaurants', restaurantId, 'orderStatus'),
    where('restaurantId', '==', restaurantId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => {
        const x = d.data();
        return {
          orderId: String(x.orderId || d.id),
          lateReported: Boolean(x.lateReported),
          pickupTimeIso: typeof x.pickupTimeIso === 'string' ? x.pickupTimeIso : undefined,
          paymentReconfirmedAt:
            typeof x.paymentReconfirmedAt === 'string' ? x.paymentReconfirmedAt : undefined,
          paymentReconfirmCount:
            typeof x.paymentReconfirmCount === 'number' ? x.paymentReconfirmCount : undefined,
          paymentReferenceNote:
            typeof x.paymentReferenceNote === 'string' ? x.paymentReferenceNote : undefined,
        };
      });
      onStatuses(rows);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

/**
 * Écoute en temps réel les commandes reçues pour le gérant connecté.
 * Combine :
 * 1) une écoute dédiée aux commandes actives (garantit que toute nouvelle commande
 *    arrive immédiatement même si l'historique dépasse plusieurs milliers de ventes),
 * 2) une écoute large des commandes récentes (limit 500) pour l'historique et la clôture.
 */
export function subscribeCloudOrdersForPos(
  restaurantIdRaw: string,
  onOrders: (orders: Order[]) => void
): () => void {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return () => {};
  const restaurantId = safeId(restaurantIdRaw);
  const path = `restaurants/${restaurantId}/orders`;

  const mapDoc = (d: { id: string; data: () => Record<string, unknown> }): Order => {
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
  };

  let allCache = new Map<string, Order>();
  let activeCache = new Map<string, Order>();

  const emitMerged = () => {
    const merged = new Map<string, Order>(allCache);
    for (const [id, ord] of activeCache.entries()) {
      merged.set(id, ord);
    }
    const list = Array.from(merged.values());
    list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    onOrders(list);
  };

  const qAll = query(
    collection(fsDb, 'restaurants', restaurantId, 'orders'),
    where('restaurantId', '==', restaurantId),
    limit(500)
  );
  const qActive = query(
    collection(fsDb, 'restaurants', restaurantId, 'orders'),
    where('restaurantId', '==', restaurantId),
    where('status', 'in', ['en_attente_paiement', 'en_attente', 'acceptee', 'prete']),
    limit(200)
  );

  const unsubAll = onSnapshot(
    qAll,
    (snap) => {
      allCache = new Map(snap.docs.map((d) => [d.id, mapDoc(d)]));
      emitMerged();
    },
    (error) => {
      console.warn('Écoute commandes cloud différée :', path, error);
    }
  );

  const unsubActive = onSnapshot(
    qActive,
    (snap) => {
      activeCache = new Map(snap.docs.map((d) => [d.id, mapDoc(d)]));
      emitMerged();
    },
    (error) => {
      console.warn('Écoute commandes actives cloud différée :', path, error);
    }
  );

  return () => {
    unsubAll();
    unsubActive();
  };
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
    paymentReconfirmedAt?: string;
    paymentReconfirmCount?: number;
    paymentReferenceNote?: string;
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
        paymentReconfirmedAt:
          typeof x.paymentReconfirmedAt === 'string' ? x.paymentReconfirmedAt : undefined,
        paymentReconfirmCount:
          typeof x.paymentReconfirmCount === 'number' ? x.paymentReconfirmCount : undefined,
        paymentReferenceNote:
          typeof x.paymentReferenceNote === 'string' ? x.paymentReferenceNote : undefined,
      });
    },
    (error) => {
      console.warn('Suivi statut commande temporairement indisponible :', path, error);
    }
  );
}

/**
 * Synchronise une vente PC / TEL / APP complète dans Firestore (création ou mise à jour).
 * Garantie zéro perte même si la vente a été effectuée hors ligne puis rejouée au retour réseau.
 */
export async function syncOrderUpsertToCloud(
  restaurantIdRaw: string,
  order: Order
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const orderId = safeId(order.id);
  if (orderId.startsWith('ord-seed-')) return true;

  try {
    const orderRef = doc(fsDb, 'restaurants', restaurantId, 'orders', orderId);
    const snap = await getDoc(orderRef);

    if (snap.exists()) {
      await syncOrderStatusUpdateToCloud(restaurantId, order);
      return true;
    }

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

    const orderPayload: Record<string, unknown> = {
      id: orderId,
      restaurantId,
      ticketNumber: clip(order.ticketNumber, MAX_LEN.ticket),
      source: order.source,
      type: order.type,
      status: order.status,
      dayKey: order.dayKey,
      subtotal: Math.max(0, Math.round(order.subtotal || 0)),
      deliveryFee: Math.max(0, Math.round(order.deliveryFee || 0)),
      creditApplied: Math.max(0, Math.round(order.creditApplied || 0)),
      total: Math.max(0, Math.round(order.total || 0)),
      lines: safeLines,
      payments: safePayments,
      requiresPrepayment: Boolean(order.requiresPrepayment),
      requiredAmount: Math.max(0, Math.round(order.requiredAmount || 0)),
      lateReported: Boolean(order.lateReported),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (order.customerDeviceId) orderPayload.customerDeviceId = clip(order.customerDeviceId, MAX_LEN.id);
    if (order.customerName) orderPayload.customerName = clip(order.customerName, MAX_LEN.name);
    if (order.customerPhone) orderPayload.customerPhone = clip(order.customerPhone, MAX_LEN.phone);
    if (order.pickupTimeIso) orderPayload.pickupTimeIso = clip(order.pickupTimeIso, 40);
    if (order.deliveryDescription) orderPayload.deliveryDescription = clip(order.deliveryDescription, MAX_LEN.deliveryDesc);
    if (typeof order.deliveryLat === 'number') orderPayload.deliveryLat = order.deliveryLat;
    if (typeof order.deliveryLng === 'number') orderPayload.deliveryLng = order.deliveryLng;
    if (order.cashierName) orderPayload.cashierName = clip(order.cashierName, MAX_LEN.name);
    if (order.cancelReason) orderPayload.cancelReason = clip(order.cancelReason, MAX_LEN.cancelReason);
    if (order.cancelledBy) orderPayload.cancelledBy = clip(order.cancelledBy, MAX_LEN.name);
    if (typeof order.soldToCounterCustomer === 'boolean') {
      orderPayload.soldToCounterCustomer = order.soldToCounterCustomer;
    }

    const batch = writeBatch(fsDb);
    batch.set(orderRef, sanitizeForFirestore(orderPayload));
    batch.set(
      doc(fsDb, 'restaurants', restaurantId, 'orderStatus', orderId),
      sanitizeForFirestore({
        orderId,
        restaurantId,
        ticketNumber: clip(order.ticketNumber, MAX_LEN.ticket),
        status: order.status,
        lateReported: Boolean(order.lateReported),
        ...(order.pickupTimeIso ? { pickupTimeIso: clip(order.pickupTimeIso, 40) } : {}),
        ...(typeof order.soldToCounterCustomer === 'boolean'
          ? { soldToCounterCustomer: order.soldToCounterCustomer }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await batch.commit();
    return true;
  } catch (error) {
    console.warn('Synchronisation vente cloud différée :', orderId, error);
    return false;
  }
}

export async function syncExpenseToCloud(
  restaurantIdRaw: string,
  expense: AppDatabase['expenses'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const expenseId = safeId(expense.id);
  if (expenseId.startsWith('exp-seed-')) return true;
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'expenses', expenseId);
    const snap = await getDoc(ref);
    if (snap.exists()) return true;
    await setDoc(ref, {
      id: expenseId,
      restaurantId,
      dayKey: expense.dayKey,
      amount: Math.max(1, Math.round(expense.amount || 0)),
      label: clip(expense.label, 140) || 'Dépense',
      category: expense.category,
      source: expense.source,
      userName: clip(expense.userName, MAX_LEN.name) || 'Gérant',
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncSessionToCloud(
  restaurantIdRaw: string,
  session: AppDatabase['sessions'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const sessionId = safeId(session.id);
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'sessions', sessionId);
    const snap = await getDoc(ref);
    const base: Record<string, unknown> = {
      status: session.status,
      updatedAt: serverTimestamp(),
    };
    if (typeof session.countedCash === 'number') base.countedCash = Math.round(session.countedCash);
    if (typeof session.expectedCash === 'number') base.expectedCash = Math.round(session.expectedCash);
    if (typeof session.cashGap === 'number') base.cashGap = Math.round(session.cashGap);
    if (session.gapReason) base.gapReason = clip(session.gapReason, 200);
    if (session.closedBy) base.closedBy = clip(session.closedBy, MAX_LEN.name);

    if (!snap.exists()) {
      await setDoc(ref, {
        id: sessionId,
        restaurantId,
        dayKey: session.dayKey,
        openingFloat: Math.max(0, Math.round(session.openingFloat || 0)),
        openedBy: clip(session.openedBy, MAX_LEN.name) || 'Gérant',
        ...base,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, base);
    }
    return true;
  } catch {
    return false;
  }
}

export async function syncStockMovementToCloud(
  restaurantIdRaw: string,
  movement: AppDatabase['stockMovements'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const movementId = safeId(movement.id);
  if (movementId.startsWith('mv-sale-')) return true;
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'stockMovements', movementId);
    const snap = await getDoc(ref);
    if (snap.exists()) return true;
    await setDoc(ref, {
      id: movementId,
      restaurantId,
      productId: safeId(movement.productId),
      type: movement.type,
      quantityDelta: Math.round(movement.quantityDelta || 0),
      ...(movement.note ? { note: clip(movement.note, 200) } : {}),
      ...(movement.orderId ? { orderId: safeId(movement.orderId) } : {}),
      ...(movement.userId ? { userId: safeId(movement.userId) } : {}),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncCreditToCloud(
  restaurantIdRaw: string,
  credit: AppDatabase['credits'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const creditId = safeId(credit.id);
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'credits', creditId);
    const snap = await getDoc(ref);
    if (snap.exists()) return true;
    await setDoc(ref, {
      id: creditId,
      restaurantId,
      customerDeviceId: clip(credit.customerDeviceId, MAX_LEN.id),
      customerPhone: clip(credit.customerPhone, MAX_LEN.phone),
      amountDelta: Math.round(credit.amountDelta || 0),
      reason: clip(credit.reason, 200),
      ...(credit.orderId ? { orderId: safeId(credit.orderId) } : {}),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncAuditLogToCloud(
  restaurantIdRaw: string,
  log: AppDatabase['auditLogs'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const logId = safeId(log.id);
  if (logId.startsWith('aud-seed-')) return true;
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'auditLogs', logId);
    const snap = await getDoc(ref);
    if (snap.exists()) return true;
    await setDoc(ref, {
      id: logId,
      restaurantId,
      action: clip(log.action, 80) || 'Action',
      details: clip(log.details, 400),
      ...(log.userId ? { userId: safeId(log.userId) } : {}),
      ...(log.userName ? { userName: clip(log.userName, MAX_LEN.name) } : {}),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncCommissionToCloud(
  restaurantIdRaw: string,
  commission: AppDatabase['commissions'][number]
): Promise<boolean> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return false;
  const restaurantId = safeId(restaurantIdRaw);
  const commId = safeId(commission.id);
  try {
    const ref = doc(fsDb, 'restaurants', restaurantId, 'commissions', commId);
    const snap = await getDoc(ref);
    if (snap.exists()) return true;
    await setDoc(ref, {
      id: commId,
      restaurantId,
      dayKey: commission.dayKey,
      salesBaseAmount: Math.max(0, Math.round(commission.salesBaseAmount || 0)),
      ratePercent: Math.max(0, Math.min(50, commission.ratePercent)),
      commissionAmount: Math.max(0, Math.round(commission.commissionAmount || 0)),
      orderCount: Math.max(0, Math.round(commission.orderCount || 0)),
      status: 'paid',
      paymentMethod: commission.paymentMethod === 'especes' ? 'especes' : 'orange_money',
      recipientName: clip(commission.recipientName, MAX_LEN.name) || 'Innova Group',
      ...(commission.recipientPhone
        ? { recipientPhone: clip(commission.recipientPhone, MAX_LEN.phone) }
        : {}),
      ...(commission.reference ? { reference: clip(commission.reference, 60) } : {}),
      paidBy: clip(commission.paidBy, MAX_LEN.name) || 'Gérant',
      paidAt: clip(commission.paidAt, 40) || new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Rejoue réellement toutes les écritures locales en attente (ventes PC/TEL, dépenses,
 * mouvements de stock, sessions, avoirs, commissions) vers Firestore. Retourne le nombre d'éléments synchronisés.
 */
export async function flushAllPendingDataToCloud(
  appDb: AppDatabase
): Promise<{ syncedCount: number; failedCount: number; syncedOrderIds: string[] }> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { syncedCount: 0, failedCount: appDb.outbox.length, syncedOrderIds: [] };
  }
  const restId = appDb.restaurant.restaurant_id;
  let syncedCount = 0;
  let failedCount = 0;
  const syncedOrderIds: string[] = [];

  const queuedOrders = appDb.orders.filter(
    (o) => o.syncStatus === 'queued' && !o.id.startsWith('ord-seed-')
  );
  for (const order of queuedOrders) {
    const ok = await syncOrderUpsertToCloud(restId, order);
    if (ok) {
      syncedCount += 1;
      syncedOrderIds.push(order.id);
    } else {
      failedCount += 1;
    }
  }

  for (const exp of appDb.expenses.slice(0, 40)) {
    const ok = await syncExpenseToCloud(restId, exp);
    if (ok) syncedCount += 1;
  }
  for (const sess of appDb.sessions.slice(0, 20)) {
    const ok = await syncSessionToCloud(restId, sess);
    if (ok) syncedCount += 1;
  }
  for (const mv of appDb.stockMovements.slice(0, 40)) {
    const ok = await syncStockMovementToCloud(restId, mv);
    if (ok) syncedCount += 1;
  }
  for (const cr of appDb.credits.slice(0, 30)) {
    const ok = await syncCreditToCloud(restId, cr);
    if (ok) syncedCount += 1;
  }
  for (const cm of (appDb.commissions || []).slice(0, 30)) {
    const ok = await syncCommissionToCloud(restId, cm);
    if (ok) syncedCount += 1;
  }

  return { syncedCount, failedCount, syncedOrderIds };
}

/**
 * Recharge les dépenses, sessions, mouvements de stock, avoirs, commissions et alertes serveur
 * depuis Firestore lors de la connexion sur un nouvel appareil.
 */
export async function fetchPosCloudRecords(restaurantIdRaw: string): Promise<{
  expenses: AppDatabase['expenses'];
  sessions: AppDatabase['sessions'];
  stockMovements: AppDatabase['stockMovements'];
  credits: AppDatabase['credits'];
  commissions: AppDatabase['commissions'];
  alerts: AppDatabase['notifications'];
} | null> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return null;
  const restaurantId = safeId(restaurantIdRaw);
  try {
    const [expSnap, sessSnap, mvSnap, crSnap, commSnap, alertSnap] = await Promise.all([
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'expenses'), where('restaurantId', '==', restaurantId), limit(300))),
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'sessions'), where('restaurantId', '==', restaurantId), limit(120))),
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'stockMovements'), where('restaurantId', '==', restaurantId), limit(1000))),
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'credits'), where('restaurantId', '==', restaurantId), limit(300))),
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'commissions'), where('restaurantId', '==', restaurantId), limit(120))),
      getDocs(query(collection(fsDb, 'restaurants', restaurantId, 'alerts'), where('restaurantId', '==', restaurantId), limit(60))),
    ]);

    return {
      expenses: expSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          dayKey: String(x.dayKey || ''),
          amount: Math.round(Number(x.amount || 0)),
          label: String(x.label || ''),
          category: (x.category || 'autre') as AppDatabase['expenses'][number]['category'],
          source: (x.source || 'caisse') as AppDatabase['expenses'][number]['source'],
          userId: 'cloud',
          userName: String(x.userName || 'Gérant'),
          createdAt: tsToIso(x.createdAt),
        };
      }),
      sessions: sessSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          dayKey: String(x.dayKey || ''),
          openingFloat: Math.round(Number(x.openingFloat || 0)),
          openedBy: String(x.openedBy || 'Gérant'),
          openedAt: tsToIso(x.createdAt),
          status: x.status === 'closed' ? 'closed' : 'open',
          countedCash: typeof x.countedCash === 'number' ? Math.round(x.countedCash) : undefined,
          expectedCash: typeof x.expectedCash === 'number' ? Math.round(x.expectedCash) : undefined,
          cashGap: typeof x.cashGap === 'number' ? Math.round(x.cashGap) : undefined,
          gapReason: typeof x.gapReason === 'string' ? x.gapReason : undefined,
          closedBy: typeof x.closedBy === 'string' ? x.closedBy : undefined,
          closedAt: x.status === 'closed' ? tsToIso(x.updatedAt) : undefined,
          corrections: [],
        };
      }),
      stockMovements: mvSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          productId: String(x.productId || ''),
          type: (x.type || 'restock') as AppDatabase['stockMovements'][number]['type'],
          quantityDelta: Math.round(Number(x.quantityDelta || 0)),
          note: typeof x.note === 'string' ? x.note : '',
          orderId: typeof x.orderId === 'string' ? x.orderId : undefined,
          userId: typeof x.userId === 'string' ? x.userId : 'cloud',
          createdAt: tsToIso(x.createdAt),
        };
      }),
      credits: crSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          customerDeviceId: String(x.customerDeviceId || ''),
          customerPhone: String(x.customerPhone || ''),
          amountDelta: Math.round(Number(x.amountDelta || 0)),
          reason: String(x.reason || ''),
          orderId: typeof x.orderId === 'string' ? x.orderId : undefined,
          createdAt: tsToIso(x.createdAt),
        };
      }),
      commissions: commSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          dayKey: String(x.dayKey || ''),
          salesBaseAmount: Math.round(Number(x.salesBaseAmount || 0)),
          ratePercent: Number(x.ratePercent ?? 5),
          commissionAmount: Math.round(Number(x.commissionAmount || 0)),
          orderCount: Math.round(Number(x.orderCount || 0)),
          status: 'paid' as const,
          paymentMethod: x.paymentMethod === 'especes' ? ('especes' as const) : ('orange_money' as const),
          recipientName: String(x.recipientName || 'Innova Group'),
          recipientPhone: typeof x.recipientPhone === 'string' ? x.recipientPhone : undefined,
          reference: typeof x.reference === 'string' ? x.reference : undefined,
          paidBy: String(x.paidBy || 'Gérant'),
          paidAt: typeof x.paidAt === 'string' ? x.paidAt : tsToIso(x.createdAt),
        };
      }),
      alerts: alertSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          restaurant_id: restaurantId,
          target: 'caisse' as const,
          orderId: typeof x.orderId === 'string' ? x.orderId : undefined,
          title: x.ticketNumber ? `Alerte · ${String(x.ticketNumber)}` : 'Alerte serveur',
          body: String(x.message || ''),
          severity: 'warning' as const,
          smsFallback: true,
          read: false,
          createdAt: tsToIso(x.createdAt),
        };
      }),
    };
  } catch {
    return null;
  }
}
