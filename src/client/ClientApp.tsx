import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  Clock,
  History,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { formatFcfa, generateUuid } from '../core/money';
import { isRestaurantResponding } from '../core/orders';
import { getProductAvailability } from '../core/stock';
import type {
  AppDatabase,
  CustomerProfile,
  Order,
  OrderLineSnapshot,
  Product,
} from '../core/types';
import { HERO_SHOWCASE_IMAGE } from '../services/media';
import {
  reportLateToCloud,
  submitClientOrderToCloud,
} from '../services/cloudSync';
import {
  getOrCreateClientDeviceId,
  loadClientCart,
  loadClientProfile,
  recordClientOrder,
  saveClientCart,
  saveClientProfile,
} from '../services/store';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';
import { OfflineIndicator, PWAInstallButton, useOnlineStatus } from '../components/PWAInstallButton';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';
import { ClientCheckoutFlow } from './ClientCheckoutFlow';
import { ClientTrackingView } from './ClientTrackingView';

type ClientTab = 'menu' | 'checkout' | 'tracking' | 'history' | 'notifications';

interface ClientAppProps {
  db: AppDatabase;
  onDbChange: (updater: (prev: AppDatabase) => AppDatabase) => void;
}

export const ClientApp: React.FC<ClientAppProps> = ({
  db,
  onDbChange,
}) => {
  const isOnline = useOnlineStatus();
  const deviceId = useMemo(() => getOrCreateClientDeviceId(), []);
  const [customer, setCustomer] = useState<CustomerProfile | null>(() => loadClientProfile());
  const [cart, setCart] = useState<OrderLineSnapshot[]>(() => loadClientCart());
  const [tab, setTab] = useState<ClientTab>('menu');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [activeOrderId, setActiveOrderId] = useState<string | undefined>(undefined);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');

  const brand = db.restaurant.primaryColor || '#E8590C';
  const restaurantName = db.restaurant.name?.trim() || 'Innova Group';

  useEffect(() => {
    saveClientCart(cart);
  }, [cart]);

  const restaurantResponding = isRestaurantResponding(
    db.restaurant.heartbeatAt,
    new Date().toISOString()
  );
  const canOrder = db.restaurant.isOpen && restaurantResponding && isOnline;

  const activeCategories = useMemo(
    () => db.categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [db.categories]
  );

  const visibleProducts = useMemo(
    () =>
      db.products.filter(
        (p) => p.active && (selectedCategory === 'all' || p.categoryId === selectedCategory)
      ),
    [db.products, selectedCategory]
  );

  const hasAnyProducts = db.products.some((p) => p.active);

  const unreadNotifs = db.notifications.filter(
    (n) => n.target === 'client' && n.customerDeviceId === deviceId && !n.read
  ).length;

  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);
  const cartSubtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);

  const addItem = (product: Product) => {
    if (!canOrder) return;
    const avail = getProductAvailability(product, db.stockMovements, db.orders);
    if (!avail.isAvailable) return;
    const existing = cart.find((l) => l.productId === product.id);
    if (existing) {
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
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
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
      const prod = db.products.find((p) => p.id === line.productId && p.active);
      if (prod) {
        fresh.push({
          id: generateUuid(),
          productId: prod.id,
          productName: prod.name,
          unitPrice: prod.price,
          quantity: line.quantity,
          prepMinutes: prod.prepMinutes,
          resellable: prod.resellable,
        });
      }
    }
    setCart(fresh);
    setTab('checkout');
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#1F1B16] dark:bg-[#17140F] dark:text-[#F5F1EB]">
      <OfflineIndicator />

      {/* En-tête compact */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#E6DFD5] bg-white/92 px-4 py-2.5 backdrop-blur-md dark:border-[#3A3228] dark:bg-[#231F19]/92">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold text-white shadow-xs"
            style={{ backgroundColor: brand }}
          >
            {db.restaurant.logoText || restaurantName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-extrabold leading-tight">
              {restaurantName}
            </h1>
            <StatusLabel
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
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <PWAInstallButton compact />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
        <AnimatePresence mode="wait">
          {tab === 'menu' && (
            <motion.div
              key="client-menu"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="space-y-5 pb-28"
            >
              {/* Bannière héro éditoriale avec photo studio */}
              <section className="relative h-56 overflow-hidden rounded-3xl border border-[#E6DFD5] shadow-card sm:h-64 dark:border-[#3A3228]">
                <img
                  src={db.restaurant.heroImageUrl || HERO_SHOWCASE_IMAGE}
                  alt={restaurantName}
                  className="animate-ken-burns h-full w-full object-cover"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-t from-[#120F0B]/92 via-[#120F0B]/45 to-[#120F0B]/15"
                  aria-hidden="true"
                />
                <div className="absolute inset-x-0 bottom-0 p-5 sm:p-7">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-white/85">
                    <span>{db.restaurant.openingHoursLabel}</span>
                    {db.restaurant.address && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" aria-hidden="true" />
                          <span>{db.restaurant.address}</span>
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="mt-1.5 text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-3xl">
                    {db.restaurant.tagline || 'Commandez frais, récupérez sans attente.'}
                  </h2>
                  {db.restaurant.surgeMode && (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#F59F00] px-2.5 py-1 text-xs font-bold text-[#1F1B16]">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        Forte affluence : +{db.restaurant.surgeExtraMinutes} min sur les délais
                      </span>
                    </p>
                  )}
                </div>
              </section>

              {!restaurantResponding && (
                <InlineAlert
                  tone="danger"
                  title="Le restaurant ne répond pas pour le moment"
                  description="La prise de commande est suspendue momentanément. Merci de réessayer dans quelques instants."
                />
              )}

              {!db.restaurant.isOpen && (
                <InlineAlert
                  tone="warning"
                  title="Restaurant actuellement fermé"
                  description={`Horaires habituels : ${db.restaurant.openingHoursLabel}.`}
                />
              )}

              {activeCategories.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {[{ id: 'all', name: 'Tout le menu' }, ...activeCategories].map((cat) => {
                    const active = selectedCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`relative min-h-[44px] shrink-0 rounded-xl border px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                          active
                            ? 'border-transparent text-white dark:text-[#1F1B16]'
                            : 'border-[#E6DFD5] bg-white text-[#1F1B16] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="client-cat-pill"
                            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                            className="absolute inset-0 rounded-xl bg-[#1F1B16] dark:bg-[#F5F1EB]"
                          />
                        )}
                        <span className="relative z-10">{cat.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!hasAnyProducts ? (
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[#C9BFAF] bg-white px-6 py-12 text-center shadow-card dark:border-[#3A3228] dark:bg-[#231F19]"
                >
                  <div
                    className="flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-sm"
                    style={{ backgroundColor: brand }}
                  >
                    <Sparkles className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-xl font-extrabold text-[#1F1B16] dark:text-[#F5F1EB]">
                    La carte est en préparation
                  </h3>
                  <p className="mt-1.5 max-w-sm text-sm text-[#6B645C] dark:text-[#B8AFA5]">
                    Notre menu est en cours de mise à jour. Revenez très bientôt ou appelez directement le restaurant pour commander.
                  </p>
                  {db.restaurant.phone && (
                    <a
                      href={`tel:${db.restaurant.phone.replace(/\s+/g, '')}`}
                      className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 text-sm font-bold text-white shadow-md"
                      style={{ backgroundColor: brand }}
                    >
                      <Phone className="h-4 w-4" aria-hidden="true" />
                      <span>Appeler le restaurant</span>
                    </a>
                  )}
                </motion.div>
              ) : visibleProducts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E6DFD5] bg-white p-10 text-center dark:border-[#3A3228] dark:bg-[#231F19]">
                  <p className="text-base font-semibold">Aucun plat dans cette catégorie</p>
                </div>
              ) : (
                <motion.div
                  layout
                  className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {visibleProducts.map((p, idx) => {
                    const avail = getProductAvailability(p, db.stockMovements, db.orders);
                    const greyed = !avail.isAvailable || !restaurantResponding;
                    const qty = cart.find((l) => l.productId === p.id)?.quantity ?? 0;

                    return (
                      <motion.div
                        key={p.id}
                        layout
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, delay: Math.min(idx * 0.04, 0.28) }}
                        className={`group flex flex-col rounded-2xl border border-[#E6DFD5] bg-white p-3 shadow-card transition-shadow hover:shadow-md dark:border-[#3A3228] dark:bg-[#231F19] ${
                          greyed ? 'opacity-70' : ''
                        }`}
                      >
                        <FoodVisual
                          product={p}
                          className="aspect-[4/3] w-full"
                          soldOut={!avail.isAvailable}
                          priority={idx < 3}
                        />
                        <div className="mt-3 flex flex-1 flex-col justify-between gap-2.5 px-1 pb-1">
                          <div>
                            <h3 className="text-base font-extrabold text-[#1F1B16] dark:text-[#F5F1EB]">
                              {p.name}
                            </h3>
                            {p.description && (
                              <p className="mt-0.5 line-clamp-2 text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                                {p.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1.5">
                            <div>
                              <p className="font-mono-num text-base font-extrabold text-[#1F1B16] dark:text-[#F5F1EB]">
                                {formatFcfa(p.price)}
                              </p>
                              {!p.resellable && (
                                <p className="text-[11px] font-medium text-[#9A6300] dark:text-[#FFD170]">
                                  Acompte requis
                                </p>
                              )}
                            </div>

                            {!avail.isAvailable ? (
                              <span className="text-xs font-bold text-[#B42323] dark:text-[#FF9B9B]">
                                Épuisé
                              </span>
                            ) : qty > 0 ? (
                              <div className="flex items-center gap-1.5">
                                <motion.button
                                  type="button"
                                  whileTap={{ scale: 0.9 }}
                                  aria-label={`Retirer un ${p.name}`}
                                  onClick={() => changeQty(p.id, -1)}
                                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] dark:border-[#3A3228] dark:bg-[#2D271F]"
                                >
                                  <Minus className="h-4 w-4" aria-hidden="true" />
                                </motion.button>
                                <motion.span
                                  key={`${p.id}-${qty}`}
                                  initial={{ scale: 0.75 }}
                                  animate={{ scale: 1 }}
                                  className="w-6 text-center font-mono-num text-sm font-bold"
                                >
                                  {qty}
                                </motion.span>
                                <motion.button
                                  type="button"
                                  whileTap={{ scale: 0.9 }}
                                  disabled={!canOrder}
                                  aria-label={`Ajouter un ${p.name}`}
                                  onClick={() => addItem(p)}
                                  className="flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-xs disabled:opacity-45"
                                  style={{ backgroundColor: brand }}
                                >
                                  <Plus className="h-4 w-4" aria-hidden="true" />
                                </motion.button>
                              </div>
                            ) : (
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.94 }}
                                disabled={!canOrder}
                                onClick={() => addItem(p)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-sm font-bold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-45"
                                style={{ backgroundColor: brand }}
                              >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                <span>Ajouter</span>
                              </motion.button>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </motion.div>
              )}

              <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6DFD5] pt-4 text-xs text-[#6B645C] dark:border-[#3A3228] dark:text-[#B8AFA5]">
                <span>Innova Group · Conçu par Sawadogo Ange Stéphane</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setLegalTab('privacy');
                      setLegalOpen(true);
                    }}
                    className="font-semibold underline hover:text-[#1F1B16] dark:hover:text-[#F5F1EB]"
                  >
                    Confidentialité
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLegalTab('terms');
                      setLegalOpen(true);
                    }}
                    className="font-semibold underline hover:text-[#1F1B16] dark:hover:text-[#F5F1EB]"
                  >
                    Mentions légales
                  </button>
                </div>
              </footer>
            </motion.div>
          )}

          {tab === 'checkout' && (
            <motion.div
              key="client-checkout"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.2 }}
            >
              <ClientCheckoutFlow
                db={db}
                cart={cart}
                customer={customer}
                deviceId={deviceId}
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
                      (err) => {
                        console.warn('Commande enregistrée localement (sync cloud différée) :', err);
                      }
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
            </motion.div>
          )}

          {(tab === 'tracking' || tab === 'history' || tab === 'notifications') && (
            <motion.div
              key={`client-${tab}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
            >
              <ClientTrackingView
                db={db}
                deviceId={deviceId}
                customer={customer}
                section={tab}
                activeOrderId={activeOrderId}
                onSelectOrder={(id) => {
                  setActiveOrderId(id);
                  setTab('tracking');
                }}
                onReportLate={(id) => {
                  const target = db.orders.find((o) => o.id === id);
                  if (!target || target.lateReported || !target.pickupTimeIso) return;
                  const nextIso = new Date(
                    new Date(target.pickupTimeIso).getTime() + 10 * 60_000
                  ).toISOString();
                  onDbChange((prev) => {
                    const order = prev.orders.find((o) => o.id === id);
                    if (!order || order.lateReported || !order.pickupTimeIso) return prev;
                    return {
                      ...prev,
                      orders: prev.orders.map((o) =>
                        o.id === id ? { ...o, lateReported: true, pickupTimeIso: nextIso } : o
                      ),
                      notifications: [
                        {
                          id: generateUuid(),
                          restaurant_id: prev.restaurant.restaurant_id,
                          target: 'caisse',
                          orderId: id,
                          title: `Retard signalé · ${order.ticketNumber}`,
                          body: `${order.customerName || 'Client'} ajoute 10 minutes à son heure de retrait.`,
                          severity: 'warning',
                          read: false,
                          createdAt: new Date().toISOString(),
                        },
                        ...prev.notifications,
                      ],
                    };
                  });
                  if (isOnline) {
                    void reportLateToCloud(db.restaurant.restaurant_id, id, nextIso).catch(() => {});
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

      {/* Barre panier flottante animée */}
      <AnimatePresence>
        {tab === 'menu' && cartCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            className="pointer-events-none fixed bottom-[70px] left-0 right-0 z-30 flex justify-center px-4 pb-2"
          >
            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={!canOrder}
              onClick={() => setTab('checkout')}
              className="pointer-events-auto flex min-h-[54px] w-full max-w-md items-center justify-between gap-3 rounded-2xl px-5 text-sm font-bold text-white shadow-xl disabled:opacity-50"
              style={{ backgroundColor: brand }}
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span>Voir le panier ({cartCount})</span>
              </span>
              <span className="font-mono-num">{formatFcfa(cartSubtotal)}</span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navigation basse tactile avec indicateur layoutId */}
      <nav
        aria-label="Navigation client"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-4 border-t border-[#E6DFD5] bg-white/95 backdrop-blur-md dark:border-[#3A3228] dark:bg-[#231F19]/95"
      >
        {(
          [
            { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
            { id: 'tracking', label: 'Suivi', icon: Clock },
            { id: 'history', label: 'Commandes', icon: History },
            {
              id: 'notifications',
              label: unreadNotifs > 0 ? `Alertes (${unreadNotifs})` : 'Alertes',
              icon: Bell,
            },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = tab === id || (id === 'menu' && tab === 'checkout');
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'notifications') {
                  onDbChange((prev) => ({
                    ...prev,
                    notifications: prev.notifications.map((n) =>
                      n.target === 'client' && n.customerDeviceId === deviceId
                        ? { ...n, read: true }
                        : n
                    ),
                  }));
                }
                setTab(id);
              }}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                active ? '' : 'text-[#6B645C] dark:text-[#B8AFA5]'
              }`}
              style={active ? { color: brand } : undefined}
            >
              {active && (
                <motion.span
                  layoutId="client-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  className="absolute top-0 h-0.5 w-10 rounded-full"
                  style={{ backgroundColor: brand }}
                />
              )}
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={restaurantName}
        restaurantPhone={db.restaurant.phone}
        primaryColor={brand}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
