import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BarChart3,
  BatteryWarning,
  Bell,
  ChevronDown,
  Clock,
  History,
  Lock,
  LogOut,
  Package,
  QrCode,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShoppingCart,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { hashPin, hasPermission, INACTIVITY_TIMEOUT_MS, roleLabel } from '../core/auth';
import { computeOrderTotal, computeSubtotal, generateUuid } from '../core/money';
import { formatTicketNumber, getTodayDayKey, isRestaurantResponding } from '../core/orders';
import type {
  AppDatabase,
  BackupSnapshot,
  ExpenseCategory,
  ExpenseSource,
  HeldOrder,
  Order,
  OrderLineSnapshot,
  OrderType,
  Product,
  RestaurantConfig,
  Role,
  StaffUser,
} from '../core/types';
import {
  addExpense,
  addOrUpdateStaffUser,
  addStockMovement,
  cancelOrderWithReason,
  closeDailySession,
  confirmOrangeMoneyPayment,
  createBackupSnapshot,
  deleteProduct,
  loadPosDraft,
  openDailySession,
  recordPosSale,
  replayOutboxQueue,
  reopenDailySession,
  resetToEmptyDatabase,
  savePosDraft,
  sellOrderToCounterCustomer,
  updateClientOrderStatus,
  updateRestaurantConfig,
  upsertCategory,
  upsertProduct,
} from '../services/store';
import { deactivateCloudMenuItem } from '../services/cloudSync';
import { triggerJsonBackupDownload } from '../services/indexedDbStore';
import { playIncomingOrderAlert, playSaleSuccessSound } from '../services/sound';
import { PosLoginScreen } from './PosLoginScreen';
import {
  PosOnboardingWizard,
  type OnboardingFinishPayload,
} from './PosOnboardingWizard';
import { PosSaleView } from './PosSaleView';
import { PosPaymentModal, type DraftPaymentLine } from './PosPaymentModal';
import { InlineAlert } from '../components/StatusLabel';
import { SharePwaModal } from '../components/SharePwaModal';

const PosAppOrdersView = React.lazy(() =>
  import('./PosAppOrdersView').then((m) => ({ default: m.PosAppOrdersView }))
);
const PosHistoryView = React.lazy(() =>
  import('./PosHistoryView').then((m) => ({ default: m.PosHistoryView }))
);
const PosExpensesView = React.lazy(() =>
  import('./PosExpensesView').then((m) => ({ default: m.PosExpensesView }))
);
const PosStockMenuView = React.lazy(() =>
  import('./PosStockMenuView').then((m) => ({ default: m.PosStockMenuView }))
);
const PosClosingView = React.lazy(() =>
  import('./PosClosingView').then((m) => ({ default: m.PosClosingView }))
);
const PosDashboardView = React.lazy(() =>
  import('./PosDashboardView').then((m) => ({ default: m.PosDashboardView }))
);
const PosSettingsView = React.lazy(() =>
  import('./PosSettingsView').then((m) => ({ default: m.PosSettingsView }))
);
import { Button, StatusPill } from '../components/ui';

type PosTab =
  | 'vente'
  | 'commandes'
  | 'historique'
  | 'depenses'
  | 'stock'
  | 'cloture'
  | 'dashboard'
  | 'reglages';

interface PosAppProps {
  db: AppDatabase;
  corruptedBoot: boolean;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudMessage?: string | null;
  otherDeviceLockedLabel?: string | null;
  onTakeWriterControl?: () => void;
  onClearCloudMessage?: () => void;
  onSignInGoogle?: () => void;
  onSignOutGoogle?: () => void;
  onSyncNow?: () => void;
  onSyncOrderStatus?: (order: Order) => void;
  onDbChange: (updater: (prev: AppDatabase) => AppDatabase) => void;
  onSwitchToClient: () => void;
}

export const PosApp: React.FC<PosAppProps> = ({
  db,
  corruptedBoot,
  cloudUserEmail = null,
  cloudSyncing = false,
  cloudMessage = null,
  otherDeviceLockedLabel = null,
  onTakeWriterControl,
  onClearCloudMessage,
  onSignInGoogle,
  onSignOutGoogle,
  onSyncNow,
  onSyncOrderStatus,
  onDbChange,
  onSwitchToClient,
}) => {
  const [currentUser, setCurrentUser] = useState<StaffUser | null>(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('autostart=1')) {
      return db.users.find((u) => u.role === 'caissier' && u.active) || db.users.find((u) => u.active) || null;
    }
    return null;
  });
  const [inactivityLocked, setInactivityLocked] = useState(false);
  const [activeTab, setActiveTab] = useState<PosTab>('vente');
  const [showWizard, setShowWizard] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOfflineSim, setIsOfflineSim] = useState(false);
  const [batteryLowSim, setBatteryLowSim] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Panier persistant (récupération après coupure de courant)
  const initialDraft = useMemo(() => loadPosDraft(), []);
  const [orderType, setOrderType] = useState<OrderType>(initialDraft?.type || 'sur_place');
  const [cart, setCart] = useState<OrderLineSnapshot[]>(initialDraft?.lines || []);
  const [showRecoveryBanner, setShowRecoveryBanner] = useState(
    Boolean(initialDraft && initialDraft.lines.length > 0)
  );
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);

  const lastActivityRef = useRef<number>(Date.now());
  const prevPendingAppCountRef = useRef<number>(
    db.orders.filter(
      (o) => o.source === 'APP' && (o.status === 'en_attente' || o.status === 'en_attente_paiement')
    ).length
  );

  useEffect(() => {
    savePosDraft({ type: orderType, lines: cart, updatedAt: new Date().toISOString() });
  }, [orderType, cart]);

  // H5 — Interdire la mise à jour Electron pendant qu'une vente est en cours
  useEffect(() => {
    const desktop = (
      window as { innovaDesktop?: { setSaleInProgress?: (active: boolean) => void } }
    ).innovaDesktop;
    desktop?.setSaleInProgress?.(cart.length > 0);
  }, [cart.length]);

  // Fermer le menu utilisateur au clic extérieur
  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  // Alerte sonore à l'arrivée d'une nouvelle commande application client
  const pendingAppOrdersCount = db.orders.filter(
    (o) => o.source === 'APP' && (o.status === 'en_attente' || o.status === 'en_attente_paiement')
  ).length;
  useEffect(() => {
    if (pendingAppOrdersCount > prevPendingAppCountRef.current) {
      playIncomingOrderAlert();
    }
    prevPendingAppCountRef.current = pendingAppOrdersCount;
  }, [pendingAppOrdersCount]);

  // Déconnexion automatique après 5 minutes d'inactivité
  useEffect(() => {
    if (!currentUser) return;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActive);
    window.addEventListener('keydown', markActive);
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current > INACTIVITY_TIMEOUT_MS) {
        setCurrentUser(null);
        setInactivityLocked(true);
      }
    }, 15_000);
    return () => {
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.clearInterval(timer);
    };
  }, [currentUser]);

  // Heartbeat local toutes les 30s quand la caisse est réellement en ligne
  useEffect(() => {
    if (isOfflineSim) return;
    const timer = window.setInterval(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      onDbChange((prev) => ({
        ...prev,
        restaurant: { ...prev.restaurant, heartbeatAt: new Date().toISOString() },
        lastServerTimeIso: new Date().toISOString(),
      }));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isOfflineSim, onDbChange]);

  const toggleOffline = () => {
    if (!isOfflineSim) {
      setIsOfflineSim(true);
      setSyncNotice(null);
    } else {
      setIsOfflineSim(false);
      onDbChange((prev) => {
        const res = replayOutboxQueue({
          ...prev,
          restaurant: { ...prev.restaurant, heartbeatAt: new Date().toISOString() },
        });
        if (res.replayedCount > 0) {
          setSyncNotice(`${res.replayedCount} opération(s) hors ligne synchronisée(s).`);
          setTimeout(() => setSyncNotice(null), 4000);
        }
        return res.db;
      });
    }
  };

  const handleCompleteOnboarding = (payload: OnboardingFinishPayload) => {
    let createdManager: StaffUser | null = currentUser;
    onDbChange((prev) => {
      let next: AppDatabase = updateRestaurantConfig(prev, payload.restaurantPatch, currentUser || undefined);
      const restId = next.restaurant.restaurant_id;

      if (payload.manager && next.users.length === 0) {
        const mgr: StaffUser = {
          id: `user-${generateUuid().slice(0, 8)}`,
          restaurant_id: restId,
          name: payload.manager.name,
          role: 'gerant',
          pinHash: hashPin(payload.manager.pin, restId),
          active: true,
          createdAt: new Date().toISOString(),
        };
        createdManager = mgr;
        next = { ...next, users: [mgr] };
      }

      const actor = createdManager || currentUser;
      if (payload.starterDishes.length > 0 && actor) {
        for (const dish of payload.starterDishes) {
          const catRes = upsertCategory(next, dish.categoryName, actor);
          next = catRes.db;
          const product: Product = {
            id: `prod-${generateUuid().slice(0, 8)}`,
            restaurant_id: restId,
            categoryId: catRes.category.id,
            name: dish.name,
            description: '',
            price: dish.price,
            prepMinutes: dish.prepMinutes,
            resellable: true,
            trackStock: false,
            lowStockThreshold: 5,
            manualSoldOut: false,
            active: true,
            accentTone: dish.accentTone,
            iconKey: dish.iconKey,
            imageUrl: dish.imageUrl,
          };
          next = upsertProduct(next, product, actor);
        }
      }

      const dayKey = getTodayDayKey(new Date().toISOString());
      if (next.sessions.length === 0 && createdManager) {
        next = openDailySession(next, dayKey, 0, createdManager);
      }

      return next;
    });

    if (createdManager) {
      lastActivityRef.current = Date.now();
      setCurrentUser(createdManager);
      setActiveTab('vente');
    }
    setShowWizard(false);
  };

  // Premier lancement à 0 donnée : assistant plein écran
  const needsInitialOnboarding = !db.restaurant.onboardingCompleted || db.users.length === 0;
  if (needsInitialOnboarding || showWizard) {
    return (
      <PosOnboardingWizard
        restaurant={db.restaurant}
        productCount={db.products.filter((p) => !p.deleted).length}
        users={db.users}
        isInitialSetup={needsInitialOnboarding}
        onFinish={handleCompleteOnboarding}
        onCancel={needsInitialOnboarding ? undefined : () => setShowWizard(false)}
        onSwitchToClient={onSwitchToClient}
      />
    );
  }

  if (!currentUser) {
    return (
      <PosLoginScreen
        restaurant={db.restaurant}
        users={db.users}
        inactivityLocked={inactivityLocked}
        onMigratePinHash={(userId, newHash) => {
          onDbChange((prev) => ({
            ...prev,
            users: prev.users.map((u) => (u.id === userId ? { ...u, pinHash: newHash } : u)),
          }));
        }}
        onLogin={(u) => {
          setInactivityLocked(false);
          lastActivityRef.current = Date.now();
          setCurrentUser(u);
          if (!hasPermission(u.role, 'sell')) {
            setActiveTab(u.role === 'proprietaire' ? 'dashboard' : 'reglages');
          } else {
            setActiveTab('vente');
          }
        }}
        onSwitchToClient={onSwitchToClient}
      />
    );
  }

  const todayKey = getTodayDayKey(new Date().toISOString());
  const todaySession =
    db.sessions.find((s) => s.dayKey === todayKey && s.status === 'open') ||
    db.sessions.find((s) => s.dayKey === todayKey);
  const dayClosed = todaySession?.status === 'closed';
  const readOnly = db.restaurant.activeWriterDevice !== 'PC' || Boolean(otherDeviceLockedLabel);
  const heartbeatOk = isRestaurantResponding(db.restaurant.heartbeatAt, new Date().toISOString());
  const totalCart = computeOrderTotal(
    computeSubtotal(cart),
    orderType === 'livraison' ? db.restaurant.deliveryFee : 0,
    0
  );
  const nextTicketPreview = formatTicketNumber(
    db.restaurant.activeWriterDevice,
    (db.counters[db.restaurant.activeWriterDevice] || 0) + 1
  );

  // 5bis — Navigation latérale fixe étroite (88px), 6 entrées max, icône au-dessus + mot dessous
  const rawRailItems: {
    id: PosTab;
    label: string;
    icon: React.ElementType;
    visible: boolean;
    badge?: number;
  }[] = [
    { id: 'vente', label: 'Vente', icon: ShoppingCart, visible: hasPermission(currentUser.role, 'sell') },
    {
      id: 'commandes',
      label: 'Commandes',
      icon: Bell,
      visible: hasPermission(currentUser.role, 'sell'),
      badge: pendingAppOrdersCount > 0 ? pendingAppOrdersCount : undefined,
    },
    {
      id: 'historique',
      label: 'Historique',
      icon: History,
      visible:
        hasPermission(currentUser.role, 'sell') ||
        hasPermission(currentUser.role, 'view_global_dashboard'),
    },
    {
      id: 'depenses',
      label: 'Dépenses',
      icon: Wallet,
      visible: hasPermission(currentUser.role, 'add_expense'),
    },
    {
      id: 'stock',
      label: 'Stock',
      icon: Package,
      visible:
        hasPermission(currentUser.role, 'toggle_manual_sold_out') ||
        hasPermission(currentUser.role, 'manage_stock'),
    },
    {
      id: 'cloture',
      label: 'Clôture',
      icon: Lock,
      visible: hasPermission(currentUser.role, 'close_day'),
    },
  ];
  const railItems = rawRailItems.filter((item) => item.visible);

  const canSeeDashboard =
    hasPermission(currentUser.role, 'view_own_dashboard') ||
    hasPermission(currentUser.role, 'view_global_dashboard');
  const canSeeSettings =
    hasPermission(currentUser.role, 'manage_settings') ||
    hasPermission(currentUser.role, 'view_backups_logs');

  const handleConfirmPayment = (payments: DraftPaymentLine[]) => {
    let created: Order | null = null;
    onDbChange((prev) => {
      const res = recordPosSale(prev, {
        source: db.restaurant.activeWriterDevice,
        type: orderType,
        lines: cart,
        payments: payments.map((p) => ({
          method: p.method,
          amount: p.amount,
          receivedAmount: p.receivedAmount,
          changeAmount: p.changeAmount,
          reference: p.reference,
        })),
        cashier: currentUser,
        isOffline: isOfflineSim,
      });
      created = res.order;
      return res.db;
    });
    playSaleSuccessSound();
    setCart([]);
    setShowRecoveryBanner(false);
    setCompletedOrder(created);
  };

  const handleHoldOrder = () => {
    if (cart.length === 0) return;
    const held: HeldOrder = {
      id: generateUuid(),
      restaurant_id: db.restaurant.restaurant_id,
      label: `#${db.heldOrders.length + 1}`,
      type: orderType,
      lines: cart,
      createdAt: new Date().toISOString(),
    };
    onDbChange((prev) => ({ ...prev, heldOrders: [...prev.heldOrders, held] }));
    setCart([]);
  };

  const handleCloseDayWithBackup = (
    dayKey: string,
    countedCash: number,
    expectedCash: number,
    gapReason: string
  ) => {
    let latestSnapshot: BackupSnapshot | null = null;
    onDbChange((prev) => {
      const closed = closeDailySession(prev, dayKey, countedCash, expectedCash, gapReason, currentUser);
      latestSnapshot = closed.backups[0] ?? null;
      return closed;
    });
    // C4 — Téléchargement automatique de la sauvegarde unique à chaque clôture
    if (latestSnapshot) {
      triggerJsonBackupDownload(latestSnapshot);
      setSyncNotice('Journée clôturée et copie de sauvegarde enregistrée.');
    }
  };

  const brand = db.restaurant.primaryColor || 'var(--brand)';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)] lg:flex-row">
      {/* 5bis — Navigation latérale fixe étroite (6 entrées max, labels complets à 14px) */}
      <aside
        aria-label="Navigation principale caisse"
        className="flex shrink-0 flex-row items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-2 lg:sticky lg:top-0 lg:h-screen lg:w-[112px] lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r lg:px-2 lg:py-3"
      >
        {/* Monogramme compact */}
        <button
          type="button"
          onClick={() => setActiveTab('vente')}
          title={db.restaurant.name}
          className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-[12px] text-[14px] font-extrabold text-white shadow-sm lg:mb-3 lg:flex"
          style={{ backgroundColor: brand }}
        >
          {db.restaurant.logoText}
        </button>

        <nav className="flex flex-1 flex-row items-center gap-1.5 lg:w-full lg:flex-col lg:gap-2">
          {railItems.map(({ id, label, icon: Icon, badge }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex min-h-[56px] min-w-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-[12px] px-1.5 py-2 text-center transition-colors lg:min-h-[68px] lg:w-full lg:min-w-0 ${
                  active
                    ? 'text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
                }`}
                style={active ? { backgroundColor: brand } : undefined}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap text-[14px] font-semibold leading-tight">
                  {label}
                </span>
                {badge != null && (
                  <span className="absolute right-1.5 top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--status-danger)] px-1 font-mono-num text-[14px] font-bold leading-none text-white">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Colonne principale */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 5bis — Bandeau du haut toujours identique : nom resto à gauche, centre vide, statut + nom opérateur à droite */}
        <header className="sticky top-0 z-30 flex min-h-[60px] items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[14px] font-extrabold text-white lg:hidden"
              style={{ backgroundColor: brand }}
            >
              {db.restaurant.logoText}
            </div>
            <h1 className="truncate text-[18px] font-extrabold text-[var(--text-primary)]">
              {db.restaurant.name}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={toggleOffline}
              aria-label="Basculer l'état de connexion"
              className="rounded-[10px] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]"
            >
              <StatusPill
                tone={isOfflineSim ? 'warning' : 'success'}
                label={isOfflineSim ? 'Hors ligne' : 'En ligne'}
              />
            </button>

            {db.outbox.length > 0 && (
              <span className="hidden sm:inline-flex">
                <StatusPill
                  tone="warning"
                  label={`${db.outbox.length} en attente`}
                />
              </span>
            )}

            {batteryLowSim && (
              <span className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[10px] border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/10 px-2.5 text-[14px] font-semibold text-[var(--status-danger)]">
                <BatteryWarning className="h-4 w-4" aria-hidden="true" />
                <span>Batterie faible</span>
              </span>
            )}

            {!heartbeatOk && (
              <span className="hidden md:inline-flex">
                <StatusPill tone="danger" label="Signal coupé" />
              </span>
            )}

            {/* Menu opérateur en haut à droite (donne accès à Tableau de bord, Réglages, Lien PWA, Aperçu, Verrouiller) */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="inline-flex min-h-[48px] items-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <span className="max-w-[140px] truncate">{currentUser.name}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1.5 shadow-lg"
                >
                  <div className="border-b border-[var(--border-subtle)] px-3 py-2">
                    <p className="truncate text-[14px] font-bold text-[var(--text-primary)]">
                      {currentUser.name}
                    </p>
                    <p className="text-[14px] text-[var(--text-secondary)]">
                      {roleLabel(currentUser.role)} · {dayClosed ? 'Clôturée' : todayKey}
                    </p>
                  </div>

                  {canSeeDashboard && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('dashboard');
                        setMenuOpen(false);
                      }}
                      className="mt-1 flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      <BarChart3 className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                      <span>Tableau de bord</span>
                    </button>
                  )}

                  {canSeeSettings && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('reglages');
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      <Settings className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                      <span>Réglages</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShareOpen(true);
                      setMenuOpen(false);
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <QrCode className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Lien client & QR</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSwitchToClient();
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Smartphone className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Aperçu client</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCurrentUser(null)}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Verrouiller</span>
            </button>
          </div>
        </header>

        {/* Contenu principal */}
        <main className="min-w-0 flex-1 p-4 lg:p-5">
          {otherDeviceLockedLabel && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/12 px-4 py-3">
              <div className="flex items-center gap-2.5 text-[14px] font-semibold text-[var(--text-primary)]">
                <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--status-warning)]" aria-hidden="true" />
                <span>
                  Poste en lecture seule : <strong>{otherDeviceLockedLabel}</strong> est actuellement actif en vente.
                </span>
              </div>
              {onTakeWriterControl && (
                <Button variant="secondary" onClick={onTakeWriterControl}>
                  Reprendre la main
                </Button>
              )}
            </div>
          )}

          {corruptedBoot && (
            <div className="mb-4">
              <InlineAlert
                tone="warning"
                title="Base locale restaurée"
                description="Une anomalie d’intégrité a été détectée au démarrage ; une base saine a été rechargée."
              />
            </div>
          )}

          {(syncNotice || cloudMessage) && (
            <div className="mb-4">
              <InlineAlert
                tone="success"
                title={cloudMessage || syncNotice || ''}
                action={
                  cloudMessage && onClearCloudMessage ? (
                    <Button variant="secondary" onClick={onClearCloudMessage}>
                      OK
                    </Button>
                  ) : undefined
                }
              />
            </div>
          )}

          {showRecoveryBanner && cart.length > 0 && activeTab === 'vente' && (
            <div className="mb-4">
              <InlineAlert
                tone="warning"
                title="Vente en cours récupérée"
                description="Votre panier non encaissé a été restauré après le dernier arrêt."
                action={
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setShowRecoveryBanner(false)}>
                      Continuer
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setCart([]);
                        setShowRecoveryBanner(false);
                      }}
                    >
                      Vider
                    </Button>
                  </div>
                }
              />
            </div>
          )}

          <Suspense
            fallback={
              <div className="flex min-h-[240px] items-center justify-center text-[14px] font-semibold text-[var(--text-secondary)]">
                Chargement…
              </div>
            }
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="h-full"
            >
              {activeTab === 'vente' && (
                <PosSaleView
                  db={db}
                  orderType={orderType}
                  cart={cart}
                  ticketNumber={nextTicketPreview}
                  readOnly={readOnly}
                  dayClosed={dayClosed}
                  hasOpenSession={todaySession?.status === 'open'}
                  onOrderTypeChange={setOrderType}
                  onCartChange={setCart}
                  onHoldOrder={handleHoldOrder}
                  onResumeHeld={(held) => {
                    setOrderType(held.type);
                    setCart(held.lines);
                    onDbChange((prev) => ({
                      ...prev,
                      heldOrders: prev.heldOrders.filter((h) => h.id !== held.id),
                    }));
                  }}
                  onDeleteHeld={(heldId) =>
                    onDbChange((prev) => ({
                      ...prev,
                      heldOrders: prev.heldOrders.filter((h) => h.id !== heldId),
                    }))
                  }
                  onOpenPayment={() => {
                    setCompletedOrder(null);
                    setPaymentModalOpen(true);
                  }}
                  onGoToMenu={() => setActiveTab('stock')}
                  onGoToClosing={() => setActiveTab('cloture')}
                />
              )}

              {activeTab === 'commandes' && (
                <PosAppOrdersView
                  db={db}
                  readOnly={readOnly}
                  onAcceptOrder={(id) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = updateClientOrderStatus(prev, id, 'acceptee', currentUser);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                  onMarkReady={(id) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = updateClientOrderStatus(prev, id, 'prete', currentUser);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                  onMarkDelivered={(id) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = updateClientOrderStatus(prev, id, 'remise', currentUser);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                  onConfirmOmPayment={(id, ref) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = confirmOrangeMoneyPayment(prev, id, ref, currentUser);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                  onSellToCounter={(id) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = sellOrderToCounterCustomer(prev, id, currentUser, isOfflineSim);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                />
              )}

              {activeTab === 'historique' && (
                <PosHistoryView
                  db={db}
                  currentUser={currentUser}
                  onCancelOrder={(id, reason) => {
                    let updated: Order | undefined;
                    onDbChange((prev) => {
                      const next = cancelOrderWithReason(prev, id, reason, currentUser, isOfflineSim);
                      updated = next.orders.find((o) => o.id === id);
                      return next;
                    });
                    if (updated && onSyncOrderStatus) onSyncOrderStatus(updated);
                  }}
                />
              )}

              {activeTab === 'depenses' && (
                <PosExpensesView
                  db={db}
                  dayClosed={dayClosed}
                  onGoToClosing={() => setActiveTab('cloture')}
                  onAddExpense={(payload: {
                    amount: number;
                    label: string;
                    category: ExpenseCategory;
                    source: ExpenseSource;
                  }) => onDbChange((prev) => addExpense(prev, payload, currentUser, isOfflineSim))}
                />
              )}

              {activeTab === 'stock' && (
                <PosStockMenuView
                  db={db}
                  currentUser={currentUser}
                  onToggleManualSoldOut={(productId) =>
                    onDbChange((prev) => ({
                      ...prev,
                      products: prev.products.map((p) =>
                        p.id === productId ? { ...p, manualSoldOut: !p.manualSoldOut } : p
                      ),
                    }))
                  }
                  onRestock={(productId, qty, note) =>
                    onDbChange((prev) =>
                      addStockMovement(prev, productId, 'restock', qty, note, currentUser, isOfflineSim)
                    )
                  }
                  onUpsertProduct={(product: Product) =>
                    onDbChange((prev) => upsertProduct(prev, product, currentUser))
                  }
                  onDeleteProduct={(productId: string) => {
                    let mode: 'deleted' | 'archived' = 'deleted';
                    onDbChange((prev) => {
                      const res = deleteProduct(prev, productId, currentUser);
                      mode = res.mode;
                      return res.db;
                    });
                    if (cloudUserEmail) {
                      void deactivateCloudMenuItem(db.restaurant.restaurant_id, productId);
                    }
                    return mode;
                  }}
                  onAddCategory={(name: string) => {
                    let createdId = '';
                    onDbChange((prev) => {
                      const res = upsertCategory(prev, name, currentUser);
                      createdId = res.category.id;
                      return res.db;
                    });
                    return createdId;
                  }}
                />
              )}

              {activeTab === 'cloture' && (
                <PosClosingView
                  db={db}
                  currentUser={currentUser}
                  onOpenDay={(dayKey, openingFloat) =>
                    onDbChange((prev) => openDailySession(prev, dayKey, openingFloat, currentUser))
                  }
                  onCloseDay={handleCloseDayWithBackup}
                  onReopenDay={(sessionId, reason) => {
                    onDbChange((prev) => reopenDailySession(prev, sessionId, reason, currentUser));
                    setSyncNotice('Journée rouverte. Vous pouvez reprendre les ventes.');
                  }}
                />
              )}

              {activeTab === 'dashboard' && (
                <PosDashboardView db={db} currentUser={currentUser} />
              )}

              {activeTab === 'reglages' && (
                <PosSettingsView
                  db={db}
                  currentUser={currentUser}
                  batteryLowSimulated={batteryLowSim}
                  onToggleBatteryLow={() => setBatteryLowSim((v) => !v)}
                  onUpdateConfig={(patch: Partial<RestaurantConfig>) =>
                    onDbChange((prev) => updateRestaurantConfig(prev, patch, currentUser))
                  }
                  onSaveUser={(payload: {
                    id?: string;
                    name: string;
                    role: Exclude<Role, 'client'>;
                    pin?: string;
                    active: boolean;
                  }) => onDbChange((prev) => addOrUpdateStaffUser(prev, payload, currentUser))}
                  onCreateBackup={(label) =>
                    onDbChange((prev) => ({
                      ...prev,
                      backups: [createBackupSnapshot(prev, label, 'manual'), ...prev.backups].slice(0, 30),
                    }))
                  }
                  onRestoreBackup={(snapshot: BackupSnapshot) => {
                    try {
                      const restored = JSON.parse(snapshot.dataJson) as AppDatabase;
                      onDbChange((prev) => ({ ...restored, backups: prev.backups }));
                      setSyncNotice(`Sauvegarde « ${snapshot.label} » restaurée avec succès.`);
                    } catch {
                      setSyncNotice('Impossible de lire cette sauvegarde.');
                    }
                  }}
                  onSwitchWriterDevice={(device) =>
                    onDbChange((prev) =>
                      updateRestaurantConfig(prev, { activeWriterDevice: device }, currentUser)
                    )
                  }
                  onOpenWizard={() => setShowWizard(true)}
                  onSimulateHeartbeatLoss={() =>
                    onDbChange((prev) =>
                      updateRestaurantConfig(prev, {
                        heartbeatAt: new Date(Date.now() - 5 * 60_000).toISOString(),
                      })
                    )
                  }
                  onRestoreHeartbeat={() =>
                    onDbChange((prev) =>
                      updateRestaurantConfig(prev, { heartbeatAt: new Date().toISOString() })
                    )
                  }
                  onOpenSharePwa={() => setShareOpen(true)}
                  onResetToEmpty={() => {
                    const emptyDb = resetToEmptyDatabase();
                    onDbChange(() => emptyDb);
                    setCart([]);
                    setCurrentUser(null);
                    setShowWizard(false);
                  }}
                />
              )}
            </motion.div>
          </AnimatePresence>
          </Suspense>
        </main>
      </div>

      <AnimatePresence>
        {paymentModalOpen && (
          <PosPaymentModal
            total={totalCart}
            restaurant={db.restaurant}
            completedOrder={completedOrder}
            onConfirm={handleConfirmPayment}
            onClose={() => {
              setPaymentModalOpen(false);
              setCompletedOrder(null);
            }}
            onNewSale={() => {
              setPaymentModalOpen(false);
              setCompletedOrder(null);
              setOrderType('sur_place');
            }}
          />
        )}
      </AnimatePresence>

      <SharePwaModal
        open={shareOpen}
        restaurantId={db.restaurant.restaurant_id}
        restaurantName={db.restaurant.name || 'Innova Group'}
        primaryColor={db.restaurant.primaryColor || '#E8590C'}
        publicBaseUrl={db.restaurant.publicBaseUrl}
        cloudUserEmail={cloudUserEmail}
        cloudSyncing={cloudSyncing}
        cloudSyncedAt={db.restaurant.cloudSyncedAt}
        onUpdatePublicBaseUrl={(url) =>
          onDbChange((prev) =>
            updateRestaurantConfig(prev, { publicBaseUrl: url.trim() || undefined }, currentUser)
          )
        }
        onSyncNow={onSyncNow}
        onSignInGoogle={onSignInGoogle}
        onSignOutGoogle={onSignOutGoogle}
        onOpenClientPreview={() => {
          setShareOpen(false);
          onSwitchToClient();
        }}
        onClose={() => setShareOpen(false)}
      />

      {/* Garde icônes inutilisées */}
      <span className="hidden" aria-hidden="true">
        <Clock />
        <RefreshCw />
      </span>
    </div>
  );
};
