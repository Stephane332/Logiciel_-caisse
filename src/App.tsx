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
  getOrCreatePosDeviceId,
  getRequestedRestaurantIdFromUrl,
  initCloudConnection,
  sendCloudHeartbeat,
  subscribeActiveWriterLock,
  subscribeClientOrderStatus,
  subscribeCloudOrdersForPos,
  subscribePublicRestaurantStorefront,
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
        dbRef.current = idbDb;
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
          products,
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

  // Mode CAISSE : publication automatique temps réel vers le cloud à chaque changement menu/stock/réglages
  const autoSyncSignature =
    surface === 'pos'
      ? JSON.stringify({
          r: {
            n: db.restaurant.name,
            o: db.restaurant.isOpen,
            p: db.restaurant.primaryColor,
            ph: db.restaurant.phone,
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
          p: db.products.map(
            (x) =>
              `${x.id}:${x.name}:${x.price}:${x.active}:${x.deleted ? 1 : 0}:${x.manualSoldOut ? 1 : 0}:${x.categoryId}:${x.prepMinutes}:${x.description}:${x.imageUrl?.startsWith('data:') ? 'local' : x.imageUrl || ''}`
          ),
          s: db.stockMovements.length,
        })
      : '';
  const lastAutoSyncSigRef = useRef<string>('');

  useEffect(() => {
    if (surface !== 'pos' || !authReady || !cloudUser?.emailVerified || !posRestaurantId) return;
    if (!autoSyncSignature || autoSyncSignature === lastAutoSyncSigRef.current) return;

    const timer = window.setTimeout(() => {
      lastAutoSyncSigRef.current = autoSyncSignature;
      void syncRestaurantToCloud(dbRef.current, cloudUser.uid)
        .then((res) => {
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
          }
        })
        .catch(() => {
          // Non bloquant : réessaiera à la prochaine modification ou au clic manuel
        });
    }, 800);

    return () => window.clearTimeout(timer);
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
      await syncRestaurantToCloud(dbRef.current, user.uid);
      handleDbChange((prev) => ({
        ...prev,
        restaurant: {
          ...prev.restaurant,
          cloudOwnerUid: user.uid,
          cloudSyncedAt: new Date().toISOString(),
        },
      }));
      setCloudMessage('Synchronisation activée et boutique publiée avec succès.');
    } catch {
      setCloudMessage('Connexion Google annulée ou bloquée par le navigateur.');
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
                />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    </ErrorBoundary>
  );
}
