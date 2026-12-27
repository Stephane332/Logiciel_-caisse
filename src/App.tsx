import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { User } from 'firebase/auth';
import type { AppDatabase, Order } from './core/types';
import {
  hydrateDatabaseFromIdb,
  loadDatabaseWithIntegrityCheck,
  persistDatabase,
  subscribeDatabaseSync,
} from './services/store';
import {
  signInWithGooglePopup,
  signOutFirebase,
  subscribeAuthState,
} from './services/firebase';
import {
  acquireActiveWriterLock,
  fetchPosCloudRecords,
  flushAllPendingDataToCloud,
  getOrCreatePosDeviceId,
  getRequestedRestaurantIdFromUrl,
  initCloudConnection,
  sendCloudHeartbeat,
  subscribeActiveWriterLock,
  subscribeClientOrderStatus,
  subscribeCloudOrderStatusesForPos,
  subscribeCloudOrdersForPos,
  subscribePublicRestaurantStorefront,
  syncCommissionToCloud,
  syncCreditToCloud,
  syncExpenseToCloud,
  syncOrderUpsertToCloud,
  syncRestaurantToCloud,
  syncServerClockOffset,
  syncSessionToCloud,
  syncStockMovementToCloud,
  type ActiveWriterLockState,
} from './services/cloudSync';
import { parseDigitalReceiptToken, type DigitalReceiptSnapshot } from './core/receipt';
import { syncClockWithServerApi } from './services/clock';
import { getProductAvailability } from './core/stock';
import { formatFcfa } from './core/money';
import { showBrowserNotification, triggerServerPushEvent } from './services/pushClient';
import {
  disableScreenWakeLock,
  enableScreenWakeLock,
  installAudioUnlock,
  startPersistentAlertRing,
  stopPersistentAlertRing,
} from './services/sound';
import { ClientApp } from './client/ClientApp';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { DesktopUpdateBanner } from './components/DesktopUpdateBanner';
import { DigitalReceiptView } from './components/DigitalReceiptView';
import { ErrorBoundary } from './components/ErrorBoundary';

const PosApp = lazy(() =>
  import('./pos/PosApp').then((m) => ({ default: m.PosApp }))
);

type AppSurface = 'pos' | 'client';

function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as { innovaDesktop?: { isDesktop?: boolean } }).innovaDesktop?.isDesktop
  );
}

function getInitialSurface(): AppSurface {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    // Toute URL client explicite reste strictement sur l'application client
    if (params.get('view') === 'client' || params.has('r')) {
      return 'client';
    }
    // Accès Caisse réservé uniquement au logiciel PC (.exe) ou à l'URL équipe ?app=caisse
    if (isDesktopApp() || params.get('app') === 'caisse') {
      return 'pos';
    }
  }
  // Par défaut sur le web, un client n'accède JAMAIS à la caisse
  return 'client';
}

function getInitialReceiptFromUrl(): DigitalReceiptSnapshot | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('receipt');
  return raw ? parseDigitalReceiptToken(raw) : null;
}

export default function App() {
  const [boot] = useState(() => {
    const loaded = loadDatabaseWithIntegrityCheck();
    if (getInitialSurface() === 'client' && loaded.db.products.some((p) => p.trackStock)) {
      return {
        ...loaded,
        db: {
          ...loaded.db,
          products: loaded.db.products.map((p) => ({ ...p, trackStock: false })),
        },
      };
    }
    return loaded;
  });
  const [db, setDb] = useState<AppDatabase>(boot.db);
  const [surface, setSurface] = useState<AppSurface>(getInitialSurface);
  const [receiptSnapshot, setReceiptSnapshot] = useState<DigitalReceiptSnapshot | null>(
    getInitialReceiptFromUrl
  );
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudMessage, setCloudMessage] = useState<string | null>(null);
  const [writerLock, setWriterLock] = useState<ActiveWriterLockState | null>(null);
  const [urgentPosAlert, setUrgentPosAlert] = useState<{
    title: string;
    body: string;
  } | null>(null);
  const knownActiveAppIdsRef = useRef<Set<string> | null>(null);
  const posDeviceId = useRef(getOrCreatePosDeviceId()).current;
  const dbRef = useRef(db);
  dbRef.current = db;

  const dismissUrgentPosAlert = useCallback(() => {
    setUrgentPosAlert(null);
    stopPersistentAlertRing();
    const desktop = (
      window as { innovaDesktop?: { clearUrgentAlert?: () => void } }
    ).innovaDesktop;
    desktop?.clearUrgentAlert?.();
  }, []);

  const triggerUrgentPosAlert = useCallback((title: string, body: string) => {
    setUrgentPosAlert({ title, body });
    startPersistentAlertRing('pos_order', `🔔 ${title}`);
    const desktop = (
      window as {
        innovaDesktop?: {
          showUrgentAlert?: (payload: { title: string; body: string }) => void;
        };
      }
    ).innovaDesktop;
    desktop?.showUrgentAlert?.({ title, body });
    void showBrowserNotification({
      title,
      body,
      tag: 'innova-pos-urgent',
      url: '/?app=caisse',
      requireInteraction: true,
    });
  }, []);

  // Déverrouillage audio global + écoute des messages Web Push depuis le Service Worker
  useEffect(() => {
    installAudioUnlock();
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (evt: MessageEvent) => {
      if (evt.data?.type === 'INNOVA_PUSH_RECEIVED') {
        const title = String(evt.data.title || 'Nouvelle notification');
        const body = String(evt.data.body || '');
        if (surface === 'pos') {
          triggerUrgentPosAlert(title, body);
        } else {
          startPersistentAlertRing('client_ready', `🔔 ${title}`);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [surface, triggerUrgentPosAlert]);

  // Maintenir l'écran allumé en mode Caisse
  useEffect(() => {
    if (surface === 'pos') {
      enableScreenWakeLock();
      return () => {
        disableScreenWakeLock();
      };
    }
    return undefined;
  }, [surface]);

  // C4 — Hydratation asynchrone depuis IndexedDB (prioritaire si plus complet que localStorage)
  useEffect(() => {
    let cancelled = false;
    void hydrateDatabaseFromIdb().then((idbDb) => {
      if (cancelled || !idbDb) return;
      if (
        idbDb.orders.length > dbRef.current.orders.length ||
        idbDb.products.length > dbRef.current.products.length
      ) {
        dbRef.current = idbDb;
        setDb(idbDb);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronisation du mode surface et du reçu QR si l'historique navigateur change
  useEffect(() => {
    const onPopState = () => {
      setSurface(getInitialSurface());
      setReceiptSnapshot(getInitialReceiptFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Test de connectivité Firestore + décalage horloge serveur réelle (/api/server-time + Firestore)
  useEffect(() => {
    void syncClockWithServerApi();
    void initCloudConnection().then((ok) => {
      if (ok && dbRef.current.restaurant.restaurant_id) {
        void syncServerClockOffset(dbRef.current.restaurant.restaurant_id);
      }
    });
    return subscribeAuthState((u) => {
      setCloudUser(u);
      setAuthReady(true);
    });
  }, []);

  // Synchronisation inter-onglets locale en temps réel
  useEffect(() => {
    return subscribeDatabaseSync(() => {
      const reloaded = loadDatabaseWithIntegrityCheck();
      if (!reloaded.corrupted) {
        dbRef.current = reloaded.db;
        setDb(reloaded.db);
      }
    });
  }, []);

  // Application immédiate du thème, animations, couleur et titre dynamique (Innova Group ou nom du restaurant)
  useEffect(() => {
    const root = document.documentElement;
    if (db.restaurant.themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    if (db.restaurant.reducedMotion) {
      root.classList.add('reduced-motion');
    } else {
      root.classList.remove('reduced-motion');
    }
    if (db.restaurant.primaryColor) {
      root.style.setProperty('--brand', db.restaurant.primaryColor);
    }
    const brandName = db.restaurant.name?.trim() || 'Innova Group';
    document.title =
      surface === 'client' ? `${brandName} — Commande client` : `${brandName} — Caisse`;

    const iconHref = surface === 'pos' ? '/pos-icon.svg' : '/client-icon.svg';
    const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (iconLink) {
      iconLink.href = iconHref;
    }
    const appleIconLink = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (appleIconLink) {
      appleIconLink.href = iconHref;
    }
    const appleTitle = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-title"]'
    );
    if (appleTitle) {
      appleTitle.content = surface === 'pos' ? 'La Caisse' : brandName;
    }
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = surface === 'pos' ? '#1F1B16' : db.restaurant.primaryColor || '#E8590C';
    }
  }, [
    db.restaurant.themeMode,
    db.restaurant.reducedMotion,
    db.restaurant.primaryColor,
    db.restaurant.name,
    surface,
  ]);

  const handleDbChange = useCallback((updater: (prev: AppDatabase) => AppDatabase) => {
    const next = updater(dbRef.current);
    dbRef.current = next;
    persistDatabase(next, true);
    setDb(next);
  }, []);

  // Mode CLIENT : abonnement TEMPS RÉEL à la boutique ciblée via ?r=<restaurantId> (ou restaurant courant)
  useEffect(() => {
    if (surface !== 'client') return;
    const targetId =
      getRequestedRestaurantIdFromUrl() || dbRef.current.restaurant.restaurant_id;
    if (!targetId) return;

    const unsub = subscribePublicRestaurantStorefront(targetId, {
      onRestaurant: (patch) => {
        handleDbChange((prev) => {
          const switchingRestaurant = prev.restaurant.restaurant_id !== patch.restaurant_id;
          return {
            ...prev,
            restaurant: {
              ...prev.restaurant,
              ...patch,
              id: patch.restaurant_id,
              restaurant_id: patch.restaurant_id,
            },
            ...(switchingRestaurant ? { stockMovements: [], orders: [] } : {}),
          };
        });
      },
      onCategories: (categories) => {
        handleDbChange((prev) => ({
          ...prev,
          categories,
        }));
      },
      onProducts: (products) => {
        handleDbChange((prev) => ({
          ...prev,
          products: products.map((p) => ({ ...p, trackStock: false })),
          // Ne jamais écraser les mouvements de stock locaux si la caisse partage le même navigateur
          stockMovements:
            prev.users.length === 0 && prev.restaurant.restaurant_id === targetId
              ? []
              : prev.stockMovements,
        }));
      },
      onError: () => {
        // Hors ligne ou boutique pas encore publiée : le cache local reste affiché
      },
    });

    return () => {
      unsub();
    };
  }, [surface, handleDbChange]);

  // Mode CLIENT : suivi temps réel des statuts publics (zéro PII) pour les 3 commandes actives max
  const activeClientOrderIds =
    surface === 'client'
      ? db.orders
          .filter(
            (o) =>
              o.source === 'APP' &&
              o.status !== 'remise' &&
              o.status !== 'annulee'
          )
          .slice(0, 3)
          .map((o) => o.id)
          .join(',')
      : '';

  useEffect(() => {
    if (surface !== 'client' || !activeClientOrderIds) return;
    const restaurantId = dbRef.current.restaurant.restaurant_id;
    const ids = activeClientOrderIds.split(',').filter(Boolean);
    const unsubs = ids.map((orderId) =>
      subscribeClientOrderStatus(restaurantId, orderId, (patch) => {
        handleDbChange((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: patch.status,
                  pickupTimeIso: patch.pickupTimeIso ?? o.pickupTimeIso,
                  lateReported: patch.lateReported,
                  soldToCounterCustomer:
                    patch.soldToCounterCustomer ?? o.soldToCounterCustomer,
                  paymentReconfirmedAt:
                    patch.paymentReconfirmedAt ?? o.paymentReconfirmedAt,
                  paymentReconfirmCount:
                    patch.paymentReconfirmCount ?? o.paymentReconfirmCount,
                  paymentReferenceNote:
                    patch.paymentReferenceNote ?? o.paymentReferenceNote,
                }
              : o
          ),
        }));
      })
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [surface, activeClientOrderIds, handleDbChange]);

  // Mode CAISSE : écoute temps réel des commandes APP cloud pour le gérant connecté
  const posRestaurantId = db.restaurant.restaurant_id;
  useEffect(() => {
    if (surface !== 'pos' || !authReady || !cloudUser?.emailVerified) return;
    if (!posRestaurantId) return;

    knownActiveAppIdsRef.current = null;
    const unsub = subscribeCloudOrdersForPos(posRestaurantId, (cloudOrders) => {
      // Détection immédiate des nouvelles commandes APP (même sur l'écran de verrouillage PIN)
      const activeAppOrders = cloudOrders.filter(
        (o) =>
          o.source === 'APP' &&
          (o.status === 'en_attente' || o.status === 'en_attente_paiement')
      );
      if (knownActiveAppIdsRef.current === null) {
        knownActiveAppIdsRef.current = new Set(activeAppOrders.map((o) => o.id));
        if (activeAppOrders.length > 0) {
          const newest = activeAppOrders[0];
          triggerUrgentPosAlert(
            `${activeAppOrders.length} commande${activeAppOrders.length > 1 ? 's' : ''} en attente`,
            `${newest.ticketNumber} · ${newest.customerName || 'Client'} · ${formatFcfa(newest.total)}`
          );
        }
      } else {
        const brandNew = activeAppOrders.filter(
          (o) => !knownActiveAppIdsRef.current!.has(o.id)
        );
        for (const o of activeAppOrders) {
          knownActiveAppIdsRef.current.add(o.id);
        }
        if (brandNew.length > 0) {
          const newest = brandNew[0];
          triggerUrgentPosAlert(
            `Nouvelle commande · ${newest.ticketNumber}`,
            `${newest.customerName || 'Client'} · ${formatFcfa(newest.total)} (${newest.status === 'en_attente_paiement' ? 'Paiement Orange Money à vérifier' : 'À préparer'})`
          );
        }
      }

      handleDbChange((prev) => {
        const localById = new Map(prev.orders.map((o) => [o.id, o]));
        let changed = false;
        const merged = [...prev.orders];

        for (const co of cloudOrders) {
          const existing = localById.get(co.id);
          if (!existing) {
            merged.push(co);
            changed = true;
          } else if (
            existing.status !== co.status ||
            existing.lateReported !== co.lateReported ||
            existing.pickupTimeIso !== co.pickupTimeIso ||
            existing.payments.length !== co.payments.length ||
            existing.deliveryDescription !== co.deliveryDescription ||
            existing.deliveryLat !== co.deliveryLat ||
            existing.deliveryLng !== co.deliveryLng
          ) {
            const idx = merged.findIndex((o) => o.id === co.id);
            if (idx >= 0) {
              merged[idx] = { ...existing, ...co };
              changed = true;
            }
          }
        }
        if (changed) {
          merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        }
        return changed ? { ...prev, orders: merged } : prev;
      });
    });

    const unsubStatuses = subscribeCloudOrderStatusesForPos(posRestaurantId, (rows) => {
      handleDbChange((prev) => {
        const byId = new Map(rows.map((r) => [r.orderId, r]));
        let changed = false;
        const newAlerts: AppDatabase['notifications'] = [];
        const updatedOrders = prev.orders.map((o) => {
          const st = byId.get(o.id);
          if (!st) return o;
          const prevCount = o.paymentReconfirmCount ?? 0;
          const nextCount = st.paymentReconfirmCount ?? prevCount;
          const refChanged =
            Boolean(st.paymentReferenceNote) && st.paymentReferenceNote !== o.paymentReferenceNote;
          const lateChanged = st.lateReported && !o.lateReported;
          const countIncreased = nextCount > prevCount;
          if (!refChanged && !lateChanged && !countIncreased) return o;

          changed = true;
          if (countIncreased) {
            triggerUrgentPosAlert(
              `Paiement reconfirmé · ${o.ticketNumber}`,
              `${o.customerName || 'Le client'} confirme avoir payé${st.paymentReferenceNote ? ` (réf. ${st.paymentReferenceNote})` : ''}.`
            );
            newAlerts.push({
              id: `reconf-${o.id}-${nextCount}`,
              restaurant_id: prev.restaurant.restaurant_id,
              target: 'caisse',
              orderId: o.id,
              title: `Paiement reconfirmé · ${o.ticketNumber}`,
              body: `${o.customerName || 'Le client'} confirme avoir payé${st.paymentReferenceNote ? ` (réf. ${st.paymentReferenceNote})` : ''}.`,
              severity: 'warning',
              smsFallback: true,
              read: false,
              createdAt: st.paymentReconfirmedAt || new Date().toISOString(),
            });
          }
          return {
            ...o,
            lateReported: st.lateReported || o.lateReported,
            pickupTimeIso: st.pickupTimeIso ?? o.pickupTimeIso,
            paymentReconfirmedAt: st.paymentReconfirmedAt ?? o.paymentReconfirmedAt,
            paymentReconfirmCount: nextCount,
            paymentReferenceNote: st.paymentReferenceNote ?? o.paymentReferenceNote,
          };
        });
        if (!changed) return prev;
        return {
          ...prev,
          orders: updatedOrders,
          notifications:
            newAlerts.length > 0 ? [...newAlerts, ...prev.notifications] : prev.notifications,
        };
      });
    });

    const unsubLock = subscribeActiveWriterLock(posRestaurantId, (lock) => {
      setWriterLock(lock);
    });

    // Recharge réelle des dépenses, sessions, mouvements de stock, avoirs et alertes serveur
    void fetchPosCloudRecords(posRestaurantId).then((cloud) => {
      if (!cloud) return;
      handleDbChange((prev) => {
        const mergeById = <T extends { id: string }>(local: T[], remote: T[]): T[] => {
          const map = new Map(local.map((x) => [x.id, x]));
          let dirty = false;
          for (const item of remote) {
            if (!map.has(item.id)) {
              map.set(item.id, item);
              dirty = true;
            }
          }
          return dirty ? Array.from(map.values()) : local;
        };
        const expenses = mergeById(prev.expenses, cloud.expenses);
        const sessions = mergeById(prev.sessions, cloud.sessions);
        const stockMovements = mergeById(prev.stockMovements, cloud.stockMovements);
        const credits = mergeById(prev.credits, cloud.credits);
        const commissions = mergeById(prev.commissions || [], cloud.commissions || []);
        const notifications = mergeById(prev.notifications, cloud.alerts);
        if (
          expenses === prev.expenses &&
          sessions === prev.sessions &&
          stockMovements === prev.stockMovements &&
          credits === prev.credits &&
          commissions === (prev.commissions || []) &&
          notifications === prev.notifications
        ) {
          return prev;
        }
        return { ...prev, expenses, sessions, stockMovements, credits, commissions, notifications };
      });
    });

    // H1 — Signal heartbeat toutes les 30 secondes + horloge serveur + vidage réel de la file hors ligne
    const beat = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void sendCloudHeartbeat(posRestaurantId);
      void syncServerClockOffset(posRestaurantId);
      void syncClockWithServerApi();
    };
    beat();
    const hbTimer = window.setInterval(beat, 30_000);
    const onVisChange = () => {
      beat();
    };
    const onReconnect = () => {
      beat();
      void flushAllPendingDataToCloud(dbRef.current).then((res) => {
        if (res.syncedOrderIds.length > 0 || (dbRef.current.outbox.length > 0 && res.failedCount === 0)) {
          const syncedSet = new Set(res.syncedOrderIds);
          handleDbChange((prev) => ({
            ...prev,
            orders: prev.orders.map((o) =>
              syncedSet.has(o.id) ? { ...o, syncStatus: 'synced' } : o
            ),
            outbox: res.failedCount === 0 ? [] : prev.outbox,
            lastServerTimeIso: new Date().toISOString(),
          }));
        }
      });
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('online', onReconnect);

    return () => {
      unsub();
      unsubStatuses();
      unsubLock();
      window.clearInterval(hbTimer);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('online', onReconnect);
    };
  }, [surface, authReady, cloudUser, posRestaurantId, handleDbChange, triggerUrgentPosAlert]);

  // Mode CAISSE : publication automatique temps réel vers le cloud à chaque changement menu/stock/réglages
  const autoSyncSignature =
    surface === 'pos'
      ? JSON.stringify({
          r: {
            n: db.restaurant.name,
            o: db.restaurant.isOpen,
            p: db.restaurant.primaryColor,
            ph: db.restaurant.phone,
            ad: db.restaurant.address,
            la: db.restaurant.latitude ?? '',
            ln: db.restaurant.longitude ?? '',
            h: db.restaurant.openingHoursLabel,
            df: db.restaurant.deliveryFee,
            dm: db.restaurant.deliveryEstimatedMinutes,
            sm: db.restaurant.surgeMode,
            se: db.restaurant.surgeExtraMinutes,
            om: db.restaurant.orangeMoneyNumber,
            mc: db.restaurant.orangeMoneyMerchantCode,
            u: db.restaurant.ussdTemplate,
            pm: db.restaurant.prepaymentMode,
            dp: db.restaurant.depositPercent,
          },
          c: db.categories.map((x) => `${x.id}:${x.name}:${x.active}:${x.sortOrder}`),
          p: db.products.map((x) => {
            const avail = getProductAvailability(x, db.stockMovements, db.orders);
            return `${x.id}:${x.name}:${x.price}:${x.active}:${x.deleted ? 1 : 0}:${x.manualSoldOut ? 1 : 0}:${avail.isAvailable ? 1 : 0}:${x.trackStock ? 1 : 0}:${x.resellable ? 1 : 0}:${x.lowStockThreshold}:${x.categoryId}:${x.prepMinutes}:${x.description}:${x.imageUrl?.startsWith('data:') ? 'local' : x.imageUrl || ''}`;
          }),
          s: db.stockMovements.length,
        })
      : '';
  const lastAutoSyncSigRef = useRef<string>('');
  const cloudPublishQueue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (surface !== 'pos' || !authReady || !cloudUser?.emailVerified || !posRestaurantId) return;
    const signature = cloudUser.uid + ':' + posRestaurantId + ':' + autoSyncSignature;
    if (!autoSyncSignature || signature === lastAutoSyncSigRef.current) return;
    let cancelled = false;
    let timer: number;
    let retryDelay = 3000;

    const publish = () => {
      cloudPublishQueue.current = cloudPublishQueue.current.catch(() => undefined).then(async () => {
        if (cancelled) return;
        try {
          lastAutoSyncSigRef.current = "";
          const result = await syncRestaurantToCloud(dbRef.current, cloudUser.uid);
          if (cancelled) return;
          if (!result.ok) throw new Error(result.reason || 'Publication impossible');
          lastAutoSyncSigRef.current = signature;
          const syncedAt = new Date().toISOString();
          handleDbChange((prev) => ({
            ...prev,
            restaurant: { ...prev.restaurant, cloudOwnerUid: cloudUser.uid, cloudSyncedAt: syncedAt },
          }));
        } catch {
          if (!cancelled) {
            timer = window.setTimeout(publish, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 60000);
          }
        }
      });
    };
    timer = window.setTimeout(publish, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [surface, authReady, cloudUser, posRestaurantId, autoSyncSignature, handleDbChange]);

  const isLockedByOtherDevice = Boolean(
    writerLock &&
      writerLock.deviceId &&
      writerLock.deviceId !== posDeviceId &&
      Date.now() - new Date(writerLock.lastHeartbeatIso).getTime() < 2 * 60_000
  );

  const handleTakeControl = useCallback(() => {
    void acquireActiveWriterLock(posRestaurantId, posDeviceId, dbRef.current.restaurant.activeWriterDevice);
  }, [posRestaurantId, posDeviceId]);

  const handleSyncNow = useCallback(async () => {
    if (!cloudUser?.emailVerified) {
      setCloudMessage('Connectez un compte Google vérifié pour activer la synchronisation en ligne.');
      return;
    }
    setCloudSyncing(true);
    setCloudMessage(null);
    try {
      const res = await syncRestaurantToCloud(dbRef.current, cloudUser.uid);
      if (res.ok) {
        const syncedAt = new Date().toISOString();
        handleDbChange((prev) => ({
          ...prev,
          restaurant: {
            ...prev.restaurant,
            cloudOwnerUid: cloudUser.uid,
            cloudSyncedAt: syncedAt,
          },
        }));
        setCloudMessage('Menu et boutique mis à jour en ligne.');
      } else {
        setCloudMessage(res.reason || 'Synchronisation impossible pour le moment.');
      }
    } catch {
      setCloudMessage('Synchronisation interrompue. Vérifiez votre connexion internet.');
    } finally {
      setCloudSyncing(false);
    }
  }, [cloudUser, handleDbChange]);

  const handleSignInGoogle = useCallback(async () => {
    setCloudMessage(null);
    try {
      const user = await signInWithGooglePopup();
      setCloudUser(user);
      setCloudSyncing(true);
      const published = await syncRestaurantToCloud(dbRef.current, user.uid);
      if (!published.ok) throw new Error(published.reason || "Publication impossible");
      handleDbChange((prev) => ({
        ...prev,
        restaurant: {
          ...prev.restaurant,
          cloudOwnerUid: user.uid,
          cloudSyncedAt: new Date().toISOString(),
        },
      }));
      setCloudMessage('Synchronisation activée et boutique publiée avec succès.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('invalid') || msg.includes('auth/') || msg.includes('popup')) {
        setCloudMessage('Erreur d’authentification Google : ajoutez votre domaine ou URL Cloud Run dans la console Firebase (Authentication > Paramètres > Domaines autorisés).');
      } else {
        setCloudMessage('Connexion Google annulée ou bloquée par le navigateur.');
      }
    } finally {
      setCloudSyncing(false);
    }
  }, [handleDbChange]);

  const handleSignOutGoogle = useCallback(async () => {
    await signOutFirebase();
    setCloudUser(null);
    setCloudMessage('Synchronisation déconnectée. La caisse continue hors ligne.');
  }, []);

  const handleSyncOrderStatus = useCallback(
    async (order: Order) => {
      const restId = dbRef.current.restaurant.restaurant_id;
      // Vraie notification push chiffrée vers le téléphone du client (même app fermée)
      if (order.source === 'APP' && order.customerDeviceId) {
        let title = '';
        let body = '';
        if (order.status === 'acceptee') {
          title = `${order.ticketNumber} · En préparation`;
          body = 'Le restaurant a confirmé et prépare votre commande.';
        } else if (order.status === 'prete') {
          title = `${order.ticketNumber} · Commande prête !`;
          body = 'Présentez votre code au comptoir pour retirer votre commande.';
        } else if (order.status === 'remise') {
          title = `${order.ticketNumber} · Commande terminée`;
          body = 'Votre commande a bien été remise. Merci !';
        } else if (order.status === 'annulee') {
          title = `${order.ticketNumber} · Commande annulée`;
          body = order.cancelReason || 'Contactez le restaurant pour plus de détails.';
        } else if (order.status === 'en_attente') {
          title = `${order.ticketNumber} · Paiement confirmé`;
          body = 'Votre paiement Orange Money est validé.';
        }
        if (title) {
          triggerServerPushEvent({
            restaurantId: restId,
            targetRole: 'client',
            targetDeviceId: order.customerDeviceId,
            title,
            body,
            tag: `order-${order.id}-${order.status}`,
            url: `/?view=client&r=${encodeURIComponent(restId)}`,
            requireInteraction:
              order.status === 'prete' ||
              order.status === 'acceptee' ||
              order.status === 'en_attente' ||
              order.status === 'annulee',
          });
        }
      }
      if (!cloudUser?.emailVerified) return;
      try {
        await syncOrderUpsertToCloud(restId, order);
      } catch {
        // Ne bloque jamais l'action locale hors ligne
      }
    },
    [cloudUser]
  );

  const handleFlushOutbox = useCallback(async () => {
    if (!cloudUser?.emailVerified) {
      return { syncedCount: 0, failedCount: dbRef.current.outbox.length };
    }
    const res = await flushAllPendingDataToCloud(dbRef.current);
    const syncedSet = new Set(res.syncedOrderIds);
    handleDbChange((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        syncedSet.has(o.id) ? { ...o, syncStatus: 'synced' } : o
      ),
      outbox: res.failedCount === 0 ? [] : prev.outbox,
      lastServerTimeIso: new Date().toISOString(),
    }));
    return { syncedCount: res.syncedCount, failedCount: res.failedCount };
  }, [cloudUser, handleDbChange]);

  const handleSyncExpense = useCallback(
    async (expense: AppDatabase['expenses'][number]) => {
      if (!cloudUser?.emailVerified) return;
      await syncExpenseToCloud(dbRef.current.restaurant.restaurant_id, expense);
    },
    [cloudUser]
  );

  const handleSyncSession = useCallback(
    async (session: AppDatabase['sessions'][number]) => {
      if (!cloudUser?.emailVerified) return;
      await syncSessionToCloud(dbRef.current.restaurant.restaurant_id, session);
    },
    [cloudUser]
  );

  const handleSyncStockMovement = useCallback(
    async (movement: AppDatabase['stockMovements'][number]) => {
      if (!cloudUser?.emailVerified) return;
      await syncStockMovementToCloud(dbRef.current.restaurant.restaurant_id, movement);
    },
    [cloudUser]
  );

  const handleSyncCredit = useCallback(
    async (credit: AppDatabase['credits'][number]) => {
      if (!cloudUser?.emailVerified) return;
      await syncCreditToCloud(dbRef.current.restaurant.restaurant_id, credit);
    },
    [cloudUser]
  );

  const handleSyncCommission = useCallback(
    async (commission: AppDatabase['commissions'][number]) => {
      if (!cloudUser?.emailVerified) return;
      await syncCommissionToCloud(dbRef.current.restaurant.restaurant_id, commission);
    },
    [cloudUser]
  );

  const handleCloseReceipt = useCallback(() => {
    setReceiptSnapshot(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('receipt');
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion={db.restaurant.reducedMotion ? 'always' : 'user'}>
        {surface === 'pos' && urgentPosAlert && (
          <div
            role="alert"
            aria-live="assertive"
            className="fixed left-1/2 top-3 z-[95] flex w-[calc(100%-24px)] max-w-2xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-white/30 bg-[#C92A2A] px-4 py-3 text-white shadow-2xl"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-extrabold leading-tight">
                🔔 {urgentPosAlert.title}
              </p>
              <p className="mt-0.5 truncate text-[13px] text-white/90">
                {urgentPosAlert.body}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissUrgentPosAlert}
              className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl bg-white px-4 text-[13px] font-extrabold text-[#C92A2A] shadow-sm transition hover:bg-white/90"
            >
              Arrêter la sonnerie / J’ai vu
            </button>
          </div>
        )}
        {isDesktopApp() ? <DesktopUpdateBanner onBeforeInstall={() => persistDatabase(dbRef.current, false)} /> : <AppUpdateBanner
          primaryColor={db.restaurant.primaryColor}
          onBeforeReload={() => persistDatabase(dbRef.current, false)}
        />}
        <AnimatePresence mode="wait">
          {receiptSnapshot ? (
            <motion.div
              key="surface-receipt"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              <DigitalReceiptView
                snapshot={receiptSnapshot}
                onOpenMenu={handleCloseReceipt}
              />
            </motion.div>
          ) : surface === 'client' ? (
            <motion.div
              key="surface-client"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              <ClientApp
                db={db}
                onDbChange={handleDbChange}
              />
            </motion.div>
          ) : (
            <motion.div
              key="surface-pos"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              <Suspense
                fallback={
                  <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] text-[14px] font-semibold text-[var(--text-secondary)]">
                    Chargement de la caisse…
                  </div>
                }
              >
                <PosApp
                  db={db}
                  corruptedBoot={boot.corrupted}
                  posDeviceId={posDeviceId}
                  cloudUserEmail={cloudUser?.email ?? null}
                  cloudSyncing={cloudSyncing}
                  cloudMessage={cloudMessage}
                  onClearCloudMessage={() => setCloudMessage(null)}
                  onSignInGoogle={handleSignInGoogle}
                  onSignOutGoogle={handleSignOutGoogle}
                  onSyncNow={handleSyncNow}
                  onSyncOrderStatus={handleSyncOrderStatus}
                  onSyncExpense={handleSyncExpense}
                  onSyncSession={handleSyncSession}
                  onSyncStockMovement={handleSyncStockMovement}
                  onSyncCredit={handleSyncCredit}
                  onSyncCommission={handleSyncCommission}
                  onFlushOutbox={handleFlushOutbox}
                  otherDeviceLockedLabel={isLockedByOtherDevice ? writerLock?.label || 'TEL' : null}
                  onTakeWriterControl={handleTakeControl}
                  onDbChange={handleDbChange}
                />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    </ErrorBoundary>
  );
}
