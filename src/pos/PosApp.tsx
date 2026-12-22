import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BarChart3,
  BatteryWarning,
  Bell,
  Clock,
  Lock,
  LogOut,
  Package,
  QrCode,
  RefreshCw,
  Settings,
  ShoppingCart,
  Smartphone,
  Wallet,
  Wifi,
  WifiOff,
  History,
} from 'lucide-react';
import { hashPin, hasPermission, INACTIVITY_TIMEOUT_MS, roleLabel } from '../core/auth';
import { computeOrderTotal, computeSubtotal, generateUuid } from '../core/money';
import { getTodayDayKey, isRestaurantResponding } from '../core/orders';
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
  loadPosDraft,
  openDailySession,
  recordPosSale,
  replayOutboxQueue,
  resetToEmptyDatabase,
  savePosDraft,
  updateClientOrderStatus,
  updateRestaurantConfig,
  upsertCategory,
  upsertProduct,
} from '../services/store';
import { playIncomingOrderAlert, playSaleSuccessSound } from '../services/sound';
import { PosLoginScreen } from './PosLoginScreen';
import {
  PosOnboardingWizard,
  type OnboardingFinishPayload,
} from './PosOnboardingWizard';
import { PosSaleView } from './PosSaleView';
import { PosPaymentModal, type DraftPaymentLine } from './PosPaymentModal';
import { PosAppOrdersView } from './PosAppOrdersView';
import { PosHistoryView } from './PosHistoryView';
import { PosExpensesView } from './PosExpensesView';
import { PosStockMenuView } from './PosStockMenuView';
import { PosClosingView } from './PosClosingView';
import { PosDashboardView } from './PosDashboardView';
import { PosSettingsView } from './PosSettingsView';
import { InlineAlert } from '../components/StatusLabel';
import { SharePwaModal } from '../components/SharePwaModal';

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
  onClearCloudMessage,
  onSignInGoogle,
  onSignOutGoogle,
  onSyncNow,
  onSyncOrderStatus,
  onDbChange,
  onSwitchToClient,
}) => {
  const [currentUser, setCurrentUser] = useState<StaffUser | null>(() => {
    // ?autostart=1 ouvre directement la caisse en session caissier pour tests rapides
    if (typeof window !== 'undefined' && window.location.search.includes('autostart=1')) {
      return db.users.find((u) => u.role === 'caissier' && u.active) || null;
    }
    return null;
  });
  const [inactivityLocked, setInactivityLocked] = useState(false);
  const [activeTab, setActiveTab] = useState<PosTab>('vente');
  const [showWizard, setShowWizard] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [isOfflineSim, setIsOfflineSim] = useState(false);
  const [batteryLowSim, setBatteryLowSim] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [clockLabel, setClockLabel] = useState<string>(() =>
    new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  useEffect(() => {
    const t = window.setInterval(() => {
      setClockLabel(
        new Date().toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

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

  // Heartbeat toutes les 30s quand la caisse est en ligne
  useEffect(() => {
    if (isOfflineSim) return;
    const timer = window.setInterval(() => {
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
          setSyncNotice(`${res.replayedCount} opération(s) hors ligne synchronisée(s) sans doublon.`);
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

      // Ouvrir automatiquement la journée du jour au premier démarrage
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

  // Premier lancement à 0 donnée : ouvre directement l'assistant plein écran
  const needsInitialOnboarding = !db.restaurant.onboardingCompleted || db.users.length === 0;
  if (needsInitialOnboarding || showWizard) {
    return (
      <PosOnboardingWizard
        restaurant={db.restaurant}
        productCount={db.products.length}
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
  const todaySession = db.sessions.find((s) => s.dayKey === todayKey);
  const dayClosed = todaySession?.status === 'closed';
  const readOnly = db.restaurant.activeWriterDevice !== 'PC';
  const heartbeatOk = isRestaurantResponding(db.restaurant.heartbeatAt, new Date().toISOString());
  const totalCart = computeOrderTotal(
    computeSubtotal(cart),
    orderType === 'livraison' ? db.restaurant.deliveryFee : 0,
    0
  );

  const rawNavItems: { id: PosTab; label: string; icon: React.ElementType; visible: boolean; badge?: number }[] = [
    { id: 'vente', label: 'Vente', icon: ShoppingCart, visible: hasPermission(currentUser.role, 'sell') },
    {
      id: 'commandes',
      label: 'Commandes app',
      icon: Bell,
      visible: hasPermission(currentUser.role, 'sell'),
      badge: pendingAppOrdersCount > 0 ? pendingAppOrdersCount : undefined,
    },
    { id: 'historique', label: 'Historique', icon: History, visible: hasPermission(currentUser.role, 'sell') || hasPermission(currentUser.role, 'view_global_dashboard') },
    { id: 'depenses', label: 'Dépenses', icon: Wallet, visible: hasPermission(currentUser.role, 'add_expense') },
    { id: 'stock', label: 'Stock et menu', icon: Package, visible: hasPermission(currentUser.role, 'toggle_manual_sold_out') || hasPermission(currentUser.role, 'manage_stock') },
    { id: 'cloture', label: 'Clôture', icon: Lock, visible: hasPermission(currentUser.role, 'close_day') },
    { id: 'dashboard', label: 'Tableau de bord', icon: BarChart3, visible: hasPermission(currentUser.role, 'view_own_dashboard') || hasPermission(currentUser.role, 'view_global_dashboard') },
    { id: 'reglages', label: 'Réglages', icon: Settings, visible: hasPermission(currentUser.role, 'manage_settings') || hasPermission(currentUser.role, 'view_backups_logs') || currentUser.role === 'caissier' },
  ];
  const navItems = rawNavItems.filter((item) => item.visible);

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

  const activeNavMeta = navItems.find((n) => n.id === activeTab);

  return (
    <div className="pos-workstation flex min-h-screen flex-col bg-[#F1F5F9] text-[#0F172A] lg:flex-row dark:bg-[#0B1120] dark:text-[#F8FAFC]">
      {/* Barre latérale Obsidian — Identité Caisse Pro distincte de l'app client */}
      <aside className="flex shrink-0 flex-col bg-[#0F172A] text-slate-100 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:border-r lg:border-slate-800">
        {/* Marque + Horloge temps réel */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-3.5 lg:flex-col lg:items-stretch lg:gap-3 lg:px-5 lg:py-5">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white shadow-md"
              style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
            >
              {db.restaurant.logoText}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight text-white">
                {db.restaurant.name}
              </p>
              <p className="font-mono-num text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                Caisse Pro · Poste {db.restaurant.activeWriterDevice}
              </p>
            </div>
          </div>

          <div className="hidden items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 lg:flex">
            <span className="text-[11px] font-medium text-slate-400">Heure poste</span>
            <span className="font-mono-num text-xs font-bold text-slate-100">{clockLabel}</span>
          </div>

          {/* Bouton Verrouiller mobile */}
          <button
            type="button"
            onClick={() => setCurrentUser(null)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 lg:hidden"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Verrouiller</span>
          </button>
        </div>

        {/* Navigation latérale (desktop) / bandeau horizontal sombre (mobile) */}
        <nav
          aria-label="Navigation caisse"
          className="flex shrink-0 gap-1 overflow-x-auto px-2 py-2 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:px-3 lg:py-4"
        >
          {navItems.map(({ id, label, icon: Icon, badge }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex min-h-[44px] shrink-0 items-center justify-between gap-2.5 rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'text-white'
                    : 'text-slate-400 hover:bg-slate-800/75 hover:text-slate-100'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="pos-nav-active"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl shadow-md"
                    style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {badge != null && (
                  <span
                    className={`relative z-10 rounded-md px-1.5 py-0.5 font-mono-num text-[11px] font-bold ${
                      active ? 'bg-white/25 text-white' : 'bg-[#E03131] text-white'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Pied de barre latérale : session opérateur + raccourcis PWA */}
        <div className="hidden space-y-2.5 border-t border-slate-800 p-3 lg:block">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Lien PWA</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToClient}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Aperçu</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-700 text-xs font-bold text-white">
                {currentUser.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-white">{currentUser.name}</p>
                <p className="truncate text-[10px] font-medium text-slate-400">
                  {roleLabel(currentUser.role)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCurrentUser(null)}
              title="Verrouiller la caisse"
              aria-label="Verrouiller la caisse"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {/* Colonne principale : En-tête de commande + surface de travail slate */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur-md lg:px-6 dark:border-slate-800 dark:bg-[#111827]/95">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-base font-extrabold tracking-tight text-slate-900 lg:text-lg dark:text-slate-100">
              {activeNavMeta?.label || 'Caisse Pro'}
            </h1>
            <span className="hidden rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-slate-600 sm:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {dayClosed ? 'Journée clôturée' : `Session ${todayKey}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={toggleOffline}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 font-semibold whitespace-nowrap transition ${
                isOfflineSim
                  ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-950/50 dark:text-amber-200'
                  : 'border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-300'
              }`}
            >
              {isOfflineSim ? (
                <>
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hors ligne</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>En ligne</span>
                </>
              )}
            </button>

            {db.outbox.length > 0 && (
              <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-50 px-2.5 font-mono-num font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{db.outbox.length} en attente</span>
              </span>
            )}

            {batteryLowSim && (
              <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-400/60 bg-red-50 px-2.5 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">
                <BatteryWarning className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Batterie faible</span>
              </span>
            )}

            {!heartbeatOk && (
              <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-400/60 bg-red-50 px-2.5 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Signal interrompu</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lien PWA</span>
            </button>

            <button
              type="button"
              onClick={onSwitchToClient}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Aperçu</span>
            </button>
          </div>
        </header>

        {/* Contenu principal */}
        <main className="min-w-0 flex-1 p-4 sm:p-5 lg:p-6">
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
                    <button
                      type="button"
                      onClick={onClearCloudMessage}
                      className="min-h-[34px] rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A]"
                    >
                      OK
                    </button>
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
                    <button
                      type="button"
                      onClick={() => setShowRecoveryBanner(false)}
                      className="min-h-[38px] rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white"
                    >
                      Continuer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCart([]);
                        setShowRecoveryBanner(false);
                      }}
                      className="min-h-[38px] rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A]"
                    >
                      Abandonner
                    </button>
                  </div>
                }
              />
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="h-full"
            >
              {activeTab === 'vente' && (
                <PosSaleView
                  db={db}
                  orderType={orderType}
                  cart={cart}
                  readOnly={readOnly}
                  dayClosed={dayClosed}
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
                      const next = updateClientOrderStatus(prev, id, 'annulee', currentUser, {
                        soldToCounterCustomer: true,
                      });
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
                  onOpenDay={(dayKey, openingFloat) =>
                    onDbChange((prev) => openDailySession(prev, dayKey, openingFloat, currentUser))
                  }
                  onCloseDay={(dayKey, countedCash, expectedCash, gapReason) =>
                    onDbChange((prev) =>
                      closeDailySession(prev, dayKey, countedCash, expectedCash, gapReason, currentUser)
                    )
                  }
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
        onSyncNow={onSyncNow}
        onSignInGoogle={onSignInGoogle}
        onSignOutGoogle={onSignOutGoogle}
        onOpenClientPreview={() => {
          setShareOpen(false);
          onSwitchToClient();
        }}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
};
