import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  History,
  Minus,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import { formatFcfa, generateUuid } from '../core/money';
import { computeDisplayedPrepMinutes, isRestaurantResponding } from '../core/orders';
import { getProductAvailability } from '../core/stock';
import type {
  AppDatabase,
  CustomerProfile,
  Order,
  OrderLineSnapshot,
  Product,
} from '../core/types';
import {
  reportLateToCloud,
  submitClientOrderToCloud,
} from '../services/cloudSync';
import {
  getOrCreateClientDeviceId,
  loadClientCart,
  loadClientProfile,
  recordClientOrder,
  reportClientRunningLate,
  saveClientCart,
  saveClientProfile,
} from '../services/store';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert } from '../components/StatusLabel';
import { EmptyState, StatusPill } from '../components/ui';
import { OfflineIndicator, PWAInstallButton, useOnlineStatus } from '../components/PWAInstallButton';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';
import { ClientCheckoutFlow } from './ClientCheckoutFlow';
import { ClientTrackingView } from './ClientTrackingView';

type ClientTab = 'menu' | 'checkout' | 'tracking' | 'history';

interface ClientAppProps {
  db: AppDatabase;
  onDbChange: (updater: (prev: AppDatabase) => AppDatabase) => void;
}

export const ClientApp: React.FC<ClientAppProps> = ({ db, onDbChange }) => {
  const isOnline = useOnlineStatus();
  const deviceId = useMemo(() => getOrCreateClientDeviceId(), []);
  const [customer, setCustomer] = useState<CustomerProfile | null>(() => loadClientProfile());
  const [cart, setCart] = useState<OrderLineSnapshot[]>(() => loadClientCart());
  const [tab, setTab] = useState<ClientTab>('menu');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeOrderId, setActiveOrderId] = useState<string | undefined>(undefined);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');

  const brand = db.restaurant.primaryColor || 'var(--brand)';
  const restaurantName = db.restaurant.name?.trim() || 'Innova Group';
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    saveClientCart(cart);
  }, [cart]);

  const restaurantResponding = isRestaurantResponding(
    db.restaurant.heartbeatAt,
    new Date(nowTick).toISOString()
  );
  const canOrder = db.restaurant.isOpen && restaurantResponding && isOnline;

  const activeCategories = useMemo(
    () => db.categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [db.categories]
  );

  useEffect(() => {
    if (
      selectedCategory !== 'all' &&
      !activeCategories.some((c) => c.id === selectedCategory)
    ) {
      setSelectedCategory('all');
    }
  }, [activeCategories, selectedCategory]);

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.products.filter((p) => {
      if (!p.active) return false;
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [db.products, selectedCategory, searchQuery]);

  const hasAnyProducts = db.products.some((p) => p.active);

  const unreadNotifs = db.notifications.filter(
    (n) => n.target === 'client' && n.customerDeviceId === deviceId && !n.read
  ).length;

  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);
  const cartSubtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);

  const liveWaitMinutes = useMemo(() => {
    const sample = cart.length > 0 ? cart : db.products.slice(0, 1).map((p) => ({
      id: p.id,
      productId: p.id,
      productName: p.name,
      unitPrice: p.price,
      quantity: 1,
      prepMinutes: p.prepMinutes,
      resellable: p.resellable,
    }));
    const computed = computeDisplayedPrepMinutes('a_emporter', sample, db.restaurant);
    if (computed != null) return computed;
    return 15 + (db.restaurant.surgeMode ? db.restaurant.surgeExtraMinutes : 0);
  }, [cart, db.products, db.restaurant]);

  const addItem = (product: Product) => {
    if (!canOrder) return;
    const avail = getProductAvailability(product, db.stockMovements, db.orders);
    if (!avail.isAvailable) return;
    const existing = cart.find((l) => l.productId === product.id);
    if (existing) {
      if (product.trackStock && existing.quantity >= avail.availableStock) return;
      setCart(
        cart.map((l) => (l.productId === product.id ? { ...l, quantity: l.quantity + 1 } : l))
      );
    } else {
      setCart([
        ...cart,
        {
          id: generateUuid(),
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
          prepMinutes: product.prepMinutes,
          resellable: product.resellable,
        },
      ]);
    }
  };

  const changeQty = (productId: string, delta: number) => {
    if (delta > 0) {
      const prod = db.products.find((p) => p.id === productId);
      const existing = cart.find((l) => l.productId === productId);
      if (prod?.trackStock && existing) {
        const avail = getProductAvailability(prod, db.stockMovements, db.orders);
        if (existing.quantity + delta > avail.availableStock) return;
      }
    }
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  };

  const updateLineNote = (productId: string, note: string) => {
    setCart((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, note } : l))
    );
  };

  const handleSyncPrices = () => {
    setCart((prev) =>
      prev.map((l) => {
        const prod = db.products.find((p) => p.id === l.productId);
        return prod ? { ...l, unitPrice: prod.price, productName: prod.name } : l;
      })
    );
  };

  const handleReorder = (order: Order) => {
    const fresh: OrderLineSnapshot[] = [];
    for (const line of order.lines) {
      const prod = db.products.find((p) => p.id === line.productId && p.active && !p.deleted);
      if (!prod) continue;
      const avail = getProductAvailability(prod, db.stockMovements, db.orders);
      if (!avail.isAvailable) continue;
      const maxQty = prod.trackStock
        ? Math.min(line.quantity, Math.max(0, avail.availableStock))
        : line.quantity;
      if (maxQty <= 0) continue;
      fresh.push({
        id: generateUuid(),
        productId: prod.id,
        productName: prod.name,
        unitPrice: prod.price,
        quantity: maxQty,
        prepMinutes: prod.prepMinutes,
        resellable: prod.resellable,
        ...(line.note ? { note: line.note } : {}),
      });
    }
    setCart(fresh);
    setTab(fresh.length > 0 ? 'checkout' : 'menu');
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <OfflineIndicator />

      {/* 5ter — Bandeau restaurant : nom, pastille Ouvert/Fermé, temps d'attente */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[14px] font-extrabold text-white shadow-sm"
              style={{ backgroundColor: brand }}
            >
              {db.restaurant.logoText || restaurantName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[18px] font-extrabold leading-tight text-[var(--text-primary)]">
                  {restaurantName}
                </h1>
                <StatusPill
                  tone={canOrder ? 'success' : 'danger'}
                  label={
                    !db.restaurant.isOpen
                      ? 'Fermé'
                      : !restaurantResponding
                      ? 'Indisponible'
                      : 'Ouvert'
                  }
                />
              </div>
              <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
                {!db.restaurant.isOpen
                  ? `Horaires : ${db.restaurant.openingHoursLabel}`
                  : !restaurantResponding
                  ? 'Le restaurant ne répond pas pour le moment'
                  : `Prêt en ~${liveWaitMinutes} min${db.restaurant.surgeMode ? ' (affluence)' : ''}`}
              </p>
            </div>
          </div>

          <div className="shrink-0">
            <PWAInstallButton compact />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-4 pb-28 sm:px-6">
        <AnimatePresence mode="wait">
          {tab === 'menu' && (
            <motion.div
              key="client-menu"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex flex-1 flex-col gap-4"
            >
              {!isOnline && (
                <InlineAlert
                  tone="warning"
                  title="Pas de connexion"
                  description="Le menu reste consultable hors ligne. La validation reprendra dès le retour du réseau."
                />
              )}

              {!restaurantResponding && isOnline && (
                <InlineAlert
                  tone="danger"
                  title="Le restaurant ne répond pas pour le moment"
                  description="Merci de réessayer dans quelques instants."
                />
              )}

              {/* Catégories collantes en haut au défilement + recherche discrète */}
              {(activeCategories.length > 0 || hasAnyProducts) && (
              <div className="sticky top-[73px] z-20 -mx-4 space-y-2.5 bg-[var(--surface-canvas)]/95 px-4 py-2 backdrop-blur-sm sm:-mx-6 sm:px-6">
                {activeCategories.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                    {[{ id: 'all', name: 'Tout' }, ...activeCategories].map((cat) => {
                      const active = selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedCategory(cat.id)}
                          className={`min-h-[48px] shrink-0 rounded-[12px] border px-4 text-[14px] font-bold whitespace-nowrap transition-colors ${
                            active
                              ? 'border-transparent text-white shadow-sm'
                              : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                          }`}
                          style={active ? { backgroundColor: brand } : undefined}
                        >
                          {cat.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                {hasAnyProducts && (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Rechercher un plat"
                      aria-label="Rechercher un plat"
                      className="min-h-[48px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] pl-10 pr-4 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
              )}

              {!hasAnyProducts ? (
                <EmptyState
                  title="La carte est en préparation"
                  description="Revenez très bientôt ou appelez directement le restaurant."
                  action={
                    db.restaurant.phone ? (
                      <a
                        href={`tel:${db.restaurant.phone.replace(/\s+/g, '')}`}
                        className="inline-flex min-h-[48px] items-center gap-2 rounded-[12px] px-5 text-[14px] font-bold text-white"
                        style={{ backgroundColor: brand }}
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                        <span>Appeler le restaurant</span>
                      </a>
                    ) : undefined
                  }
                />
              ) : visibleProducts.length === 0 ? (
                <EmptyState
                  title="Aucun plat trouvé"
                  description="Essayez une autre catégorie ou effacez la recherche."
                />
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleProducts.map((p, idx) => {
                    const avail = getProductAvailability(p, db.stockMovements, db.orders);
                    const greyed = !avail.isAvailable || !restaurantResponding;
                    const qty = cart.find((l) => l.productId === p.id)?.quantity ?? 0;

                    return (
                      <article
                        key={p.id}
                        className={`flex flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-card ${
                          greyed ? 'opacity-65' : ''
                        }`}
                      >
                        <FoodVisual
                          product={p}
                          className="aspect-[4/3] w-full"
                          soldOut={!avail.isAvailable}
                          priority={idx < 3}
                        />
                        <div className="mt-3 flex flex-1 flex-col justify-between gap-2 px-1">
                          <div>
                            <h2 className="text-[18px] font-extrabold leading-snug text-[var(--text-primary)]">
                              {p.name}
                            </h2>
                            {p.description && (
                              <p className="mt-0.5 truncate text-[14px] text-[var(--text-secondary)]">
                                {p.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-3 pt-1">
                            <p className="font-mono-num text-[18px] font-extrabold text-[var(--text-primary)]">
                              {formatFcfa(p.price)}
                            </p>

                            {!avail.isAvailable ? (
                              <span className="text-[14px] font-bold text-[var(--status-danger)]">
                                Épuisé
                              </span>
                            ) : qty > 0 ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`Retirer un ${p.name}`}
                                  onClick={() => changeQty(p.id, -1)}
                                  className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)]"
                                >
                                  <Minus className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <span className="w-6 text-center font-mono-num text-[16px] font-bold">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canOrder}
                                  aria-label={`Ajouter un ${p.name}`}
                                  onClick={() => addItem(p)}
                                  className="flex h-12 w-12 items-center justify-center rounded-full text-white shadow-sm disabled:opacity-45"
                                  style={{ backgroundColor: brand }}
                                >
                                  <Plus className="h-5 w-5" aria-hidden="true" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!canOrder}
                                aria-label={`Ajouter ${p.name}`}
                                onClick={() => addItem(p)}
                                className="flex h-12 w-12 items-center justify-center rounded-full text-white shadow-sm transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                                style={{ backgroundColor: brand }}
                              >
                                <Plus className="h-5 w-5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              <footer className="mt-auto flex flex-wrap items-center justify-center gap-3 pt-8 pb-2 text-[14px] text-[var(--text-secondary)]">
                <button
                  type="button"
                  onClick={() => {
                    setLegalTab('privacy');
                    setLegalOpen(true);
                  }}
                  className="min-h-[40px] rounded-lg px-2 font-medium hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                >
                  Confidentialité
                </button>
                <span aria-hidden="true" className="opacity-50">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setLegalTab('terms');
                    setLegalOpen(true);
                  }}
                  className="min-h-[40px] rounded-lg px-2 font-medium hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                >
                  Mentions légales
                </button>
              </footer>
            </motion.div>
          )}

          {tab === 'checkout' && (
            <motion.div
              key="client-checkout"
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.16 }}
            >
              {cart.length === 0 ? (
                <EmptyState
                  title="Votre commande est vide"
                  description="Ajoutez un plat depuis le menu pour commander."
                  action={
                    <button
                      type="button"
                      onClick={() => setTab('menu')}
                      className="inline-flex min-h-[48px] items-center rounded-[12px] px-5 text-[14px] font-bold text-white"
                      style={{ backgroundColor: brand }}
                    >
                      Voir le menu
                    </button>
                  }
                />
              ) : (
                <ClientCheckoutFlow
                  db={db}
                  cart={cart}
                  customer={customer}
                  deviceId={deviceId}
                  onChangeQty={changeQty}
                  onUpdateLineNote={updateLineNote}
                  onSyncCartPrices={handleSyncPrices}
                  onSaveCustomer={(profile) => {
                    setCustomer(profile);
                    saveClientProfile(profile);
                  }}
                  onSubmitOrder={(payload) => {
                    let createdOrder: Order | undefined;
                    onDbChange((prev) => {
                      const res = recordClientOrder(prev, {
                        type: payload.type,
                        lines: cart,
                        customer: payload.customer,
                        pickupTimeIso: payload.pickupTimeIso,
                        deliveryDescription: payload.deliveryDescription,
                        deliveryLat: payload.deliveryLat,
                        deliveryLng: payload.deliveryLng,
                        applyCredit: payload.applyCredit,
                        requiresPrepayment: payload.requiresPrepayment,
                        requiredAmount: payload.requiredAmount,
                        payViaOrangeMoney: payload.payViaOrangeMoney,
                      });
                      createdOrder = res.order;
                      return res.db;
                    });
                    if (createdOrder && isOnline) {
                      void submitClientOrderToCloud(db.restaurant.restaurant_id, createdOrder).catch(
                        () => {}
                      );
                    }
                    setCart([]);
                    setActiveOrderId(createdOrder?.id);
                    setTab('tracking');
                  }}
                  onBackToMenu={() => setTab('menu')}
                  onOpenPrivacy={() => {
                    setLegalTab('privacy');
                    setLegalOpen(true);
                  }}
                />
              )}
            </motion.div>
          )}

          {(tab === 'tracking' || tab === 'history') && (
            <motion.div
              key={`client-${tab}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              <ClientTrackingView
                db={db}
                deviceId={deviceId}
                customer={customer}
                section={tab}
                activeOrderId={activeOrderId}
                unreadNotifs={unreadNotifs}
                onMarkAlertsRead={() => {
                  onDbChange((prev) => ({
                    ...prev,
                    notifications: prev.notifications.map((n) =>
                      n.target === 'client' && n.customerDeviceId === deviceId
                        ? { ...n, read: true }
                        : n
                    ),
                  }));
                }}
                onSelectOrder={(id) => {
                  setActiveOrderId(id);
                  setTab('tracking');
                }}
                onBackToMenu={() => setTab('menu')}
                onReportLate={(id) => {
                  let updatedPickupIso: string | undefined;
                  onDbChange((prev) => {
                    const next = reportClientRunningLate(prev, id);
                    const updated = next.orders.find((o) => o.id === id);
                    if (updated && updated.lateReported && updated.pickupTimeIso) {
                      const before = prev.orders.find((o) => o.id === id);
                      if (!before?.lateReported) {
                        updatedPickupIso = updated.pickupTimeIso;
                      }
                    }
                    return next;
                  });
                  if (updatedPickupIso && isOnline) {
                    void reportLateToCloud(db.restaurant.restaurant_id, id, updatedPickupIso).catch(
                      () => {}
                    );
                  }
                }}
                onReorder={handleReorder}
                onDeleteMyData={() => {
                  setCustomer(null);
                  saveClientProfile(null);
                }}
                onOpenPrivacy={() => {
                  setLegalTab('privacy');
                  setLegalOpen(true);
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* 5ter — Panier flottant au-dessus de la barre de navigation */}
      <AnimatePresence>
        {tab === 'menu' && cartCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-none fixed bottom-[76px] left-0 right-0 z-30 flex justify-center px-4"
          >
            <button
              type="button"
              disabled={!canOrder}
              onClick={() => setTab('checkout')}
              className="pointer-events-auto flex min-h-[56px] w-full max-w-lg items-center justify-between gap-3 rounded-[12px] px-5 text-[16px] font-bold text-white shadow-lg disabled:opacity-50"
              style={{ backgroundColor: brand }}
            >
              <span className="truncate">
                {!isOnline
                  ? 'Pas de connexion'
                  : !restaurantResponding
                  ? 'Le restaurant ne répond pas pour le moment'
                  : `Voir ma commande · ${cartCount} article${cartCount > 1 ? 's' : ''} · ${formatFcfa(cartSubtotal)}`}
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5ter — Barre du bas fixe avec 3 entrées : Menu, Ma commande, Mes commandes */}
      <nav
        aria-label="Navigation client"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-[68px] grid-cols-3 border-t border-[var(--border-subtle)] bg-[var(--surface-card)]"
      >
        {(
          [
            { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
            {
              id: cartCount > 0 ? 'checkout' : 'tracking',
              label: 'Ma commande',
              icon: ShoppingBag,
              badge: cartCount > 0 ? cartCount : undefined,
            },
            {
              id: 'history',
              label: 'Mes commandes',
              icon: History,
              badge: unreadNotifs > 0 ? unreadNotifs : undefined,
            },
          ] as { id: ClientTab; label: string; icon: React.ElementType; badge?: number }[]
        ).map(({ id, label, icon: Icon, badge }) => {
          const active =
            (label === 'Menu' && tab === 'menu') ||
            (label === 'Ma commande' && (tab === 'checkout' || tab === 'tracking')) ||
            (label === 'Mes commandes' && tab === 'history');
          return (
            <button
              key={label}
              type="button"
              onClick={() => setTab(id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[14px] font-semibold transition-colors ${
                active ? '' : 'text-[var(--text-secondary)]'
              }`}
              style={active ? { color: brand } : undefined}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">{label}</span>
              {badge != null && (
                <span
                  className="absolute right-[22%] top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono-num text-[14px] font-bold leading-none text-white"
                  style={{ backgroundColor: brand }}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={restaurantName}
        restaurantPhone={db.restaurant.phone}
        primaryColor={db.restaurant.primaryColor || '#E8590C'}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
