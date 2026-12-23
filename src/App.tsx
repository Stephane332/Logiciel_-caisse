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
  fetchPublicRestaurantStorefront,
  getOrCreatePosDeviceId,
  getRequestedRestaurantIdFromUrl,
  initCloudConnection,
  sendCloudHeartbeat,
  subscribeActiveWriterLock,
  subscribeClientOrderStatus,
  subscribeCloudOrdersForPos,
  syncOrderStatusUpdateToCloud,
  syncRestaurantToCloud,
  syncServerClockOffset,
  type ActiveWriterLockState,
} from './services/cloudSync';
import { ClientApp } from './client/ClientApp';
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

export default function App() {
  const [boot] = useState(() => loadDatabaseWithIntegrityCheck());
  const [db, setDb] = useState<AppDatabase>(boot.db);
  const [surface, setSurface] = useState<AppSurface>(getInitialSurface);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudMessage, setCloudMessage] = useState<string | null>(null);
  const [writerLock, setWriterLock] = useState<ActiveWriterLockState | null>(null);
  const posDeviceId = useRef(getOrCreatePosDeviceId()).current;
  const dbRef = useRef(db);
  dbRef.current = db;

  // C4 — Hydratation asynchrone depuis IndexedDB (prioritaire si plus complet que localStorage)
  useEffect(() => {
    let cancelled = false;
    void hydrateDatabaseFromIdb().then((idbDb) => {
      if (cancelled || !idbDb) return;
      if (
        idbDb.orders.length > dbRef.current.orders.length ||
        idbDb.products.length > dbRef.current.products.length
      ) {
        setDb(idbDb);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronisation du mode surface si l'historique navigateur change
  useEffect(() => {
    const onPopState = () => setSurface(getInitialSurface());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Test de connectivité Firestore + décalage horloge serveur (C3) au démarrage
  useEffect(() => {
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
  }, [
    db.restaurant.themeMode,
    db.restaurant.reducedMotion,
    db.restaurant.primaryColor,
    db.restaurant.name,
    surface,
  ]);

  const handleDbChange = useCallback((updater: (prev: AppDatabase) => AppDatabase) => {
    setDb((prev) => {
      const next = updater(prev);
      persistDatabase(next, true);
      return next;
    });
  }, []);

  // Mode CLIENT : chargement du restaurant ciblé via ?r=<restaurantId> depuis Firestore
  useEffect(() => {
    if (surface !== 'client') return;
    const requestedId = getRequestedRestaurantIdFromUrl();
    if (!requestedId) return;
    let cancelled = false;

    fetchPublicRestaurantStorefront(requestedId)
      .then((snapshot) => {
        if (cancelled || !snapshot) return;
        handleDbChange((prev) => ({
          ...prev,
          restaurant: {
            ...prev.restaurant,
            ...snapshot.restaurant,
            id: snapshot.restaurant.restaurant_id,
            restaurant_id: snapshot.restaurant.restaurant_id,
          },
          categories: snapshot.categories.length > 0 ? snapshot.categories : prev.categories,
          products: snapshot.products.length > 0 ? snapshot.products : prev.products,
        }));
      })
      .catch((err) => {
        console.warn('Chargement boutique cloud ignoré (hors ligne ou introuvable) :', err);
      });

    return () => {
      cancelled = true;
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

    const unsub = subscribeCloudOrdersForPos(posRestaurantId, (cloudOrders) => {
      handleDbChange((prev) => {
        const localById = new Map(prev.orders.map((o) => [o.id, o]));
        let changed = false;
        const merged = [...prev.orders];

        for (const co of cloudOrders) {
          const existing = localById.get(co.id);
          if (!existing) {
            merged.unshift(co);
            changed = true;
          } else if (
            existing.status !== co.status ||
            existing.lateReported !== co.lateReported ||
            existing.pickupTimeIso !== co.pickupTimeIso
          ) {
            const idx = merged.findIndex((o) => o.id === co.id);
            if (idx >= 0) {
              merged[idx] = { ...existing, ...co };
              changed = true;
            }
          }
        }
        return changed ? { ...prev, orders: merged } : prev;
      });
    });

    const unsubLock = subscribeActiveWriterLock(posRestaurantId, (lock) => {
      setWriterLock(lock);
    });

    // H1 — Signal heartbeat toutes les 30 secondes + immédiat au retour d'arrière-plan
    const beat = () => {
      void sendCloudHeartbeat(posRestaurantId);
      void syncServerClockOffset(posRestaurantId);
    };
    beat();
    const hbTimer = window.setInterval(beat, 30_000);
    const onVisChange = () => {
      beat();
    };
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      unsub();
      unsubLock();
      window.clearInterval(hbTimer);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [surface, authReady, cloudUser, posRestaurantId, handleDbChange]);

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
      setCloudMessage('Connectez un compte Google vérifié pour activer le cloud.');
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
        setCloudMessage('Menu et boutique publiés dans le cloud Firebase.');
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
      await syncRestaurantToCloud(dbRef.current, user.uid);
      handleDbChange((prev) => ({
        ...prev,
        restaurant: {
          ...prev.restaurant,
          cloudOwnerUid: user.uid,
          cloudSyncedAt: new Date().toISOString(),
        },
      }));
      setCloudMessage('Cloud activé et boutique publiée avec succès.');
    } catch {
      setCloudMessage('Connexion Google annulée ou bloquée par le navigateur.');
    } finally {
      setCloudSyncing(false);
    }
  }, [handleDbChange]);

  const handleSignOutGoogle = useCallback(async () => {
    await signOutFirebase();
    setCloudUser(null);
    setCloudMessage('Déconnecté du cloud. La caisse continue hors ligne.');
  }, []);

  const handleSyncOrderStatus = useCallback(
    async (order: Order) => {
      if (!cloudUser?.emailVerified) return;
      try {
        await syncOrderStatusUpdateToCloud(dbRef.current.restaurant.restaurant_id, order);
      } catch {
        // Ne bloque jamais l'action locale hors ligne
      }
    },
    [cloudUser]
  );

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion={db.restaurant.reducedMotion ? 'always' : 'user'}>
        <AnimatePresence mode="wait">
          {surface === 'client' ? (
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
                  cloudUserEmail={cloudUser?.email ?? null}
                  cloudSyncing={cloudSyncing}
                  cloudMessage={cloudMessage}
                  onClearCloudMessage={() => setCloudMessage(null)}
                  onSignInGoogle={handleSignInGoogle}
                  onSignOutGoogle={handleSignOutGoogle}
                  onSyncNow={handleSyncNow}
                  onSyncOrderStatus={handleSyncOrderStatus}
                  otherDeviceLockedLabel={isLockedByOtherDevice ? writerLock?.label || 'TEL' : null}
                  onTakeWriterControl={handleTakeControl}
                  onDbChange={handleDbChange}
                  onSwitchToClient={() => {
                    const rid = dbRef.current.restaurant.restaurant_id;
                    const targetUrl = rid
                      ? `/?view=client&r=${encodeURIComponent(rid)}`
                      : '/?view=client';
                    if (typeof window !== 'undefined') {
                      window.history.pushState({}, '', targetUrl);
                    }
                    setSurface('client');
                  }}
                />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    </ErrorBoundary>
  );
}
