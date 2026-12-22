import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bike,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  Utensils,
} from 'lucide-react';
import { computeOrderTotal, computeSubtotal, formatFcfa, generateUuid } from '../core/money';
import { getProductAvailability } from '../core/stock';
import { orderTypeLabel } from '../core/orders';
import type {
  AppDatabase,
  HeldOrder,
  OrderLineSnapshot,
  OrderType,
  Product,
} from '../core/types';
import { HERO_SHOWCASE_IMAGE } from '../services/media';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert } from '../components/StatusLabel';

interface PosSaleViewProps {
  db: AppDatabase;
  orderType: OrderType;
  cart: OrderLineSnapshot[];
  readOnly: boolean;
  dayClosed: boolean;
  onOrderTypeChange: (type: OrderType) => void;
  onCartChange: (lines: OrderLineSnapshot[]) => void;
  onHoldOrder: () => void;
  onResumeHeld: (held: HeldOrder) => void;
  onDeleteHeld: (heldId: string) => void;
  onOpenPayment: () => void;
  onGoToMenu?: () => void;
}

export const PosSaleView: React.FC<PosSaleViewProps> = ({
  db,
  orderType,
  cart,
  readOnly,
  dayClosed,
  onOrderTypeChange,
  onCartChange,
  onHoldOrder,
  onResumeHeld,
  onDeleteHeld,
  onOpenPayment,
  onGoToMenu,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [bumpKey, setBumpKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const brand = db.restaurant.primaryColor || '#E8590C';

  const activeCategories = useMemo(
    () => db.categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [db.categories]
  );

  const filteredProducts = useMemo(() => {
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

  const subtotal = computeSubtotal(cart);
  const deliveryFee = orderType === 'livraison' ? db.restaurant.deliveryFee : 0;
  const total = computeOrderTotal(subtotal, deliveryFee, 0);
  const itemCount = cart.reduce((s, l) => s + l.quantity, 0);

  // Raccourcis clavier caisse : "/" recherche, Entrée encaisser, Ctrl+Z retirer dernier ajout
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && cart.length > 0 && !readOnly) {
        e.preventDefault();
        const last = cart[cart.length - 1];
        if (last.quantity > 1) {
          onCartChange(
            cart.map((l, idx) => (idx === cart.length - 1 ? { ...l, quantity: l.quantity - 1 } : l))
          );
        } else {
          onCartChange(cart.slice(0, -1));
        }
      } else if (
        e.key === 'Enter' &&
        tag !== 'INPUT' &&
        tag !== 'TEXTAREA' &&
        tag !== 'BUTTON' &&
        cart.length > 0 &&
        !readOnly &&
        !dayClosed
      ) {
        e.preventDefault();
        onOpenPayment();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cart, readOnly, dayClosed, onCartChange, onOpenPayment]);

  const addToCart = (product: Product) => {
    if (readOnly || dayClosed) return;
    const avail = getProductAvailability(product, db.stockMovements, db.orders);
    if (!avail.isAvailable) return;

    const existing = cart.find((l) => l.productId === product.id);
    if (existing) {
      onCartChange(
        cart.map((l) => (l.productId === product.id ? { ...l, quantity: l.quantity + 1 } : l))
      );
    } else {
      onCartChange([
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
    setBumpKey((k) => k + 1);
  };

  const updateQty = (productId: string, delta: number) => {
    if (readOnly || dayClosed) return;
    const next = cart
      .map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + delta } : l))
      .filter((l) => l.quantity > 0);
    onCartChange(next);
  };

  const hasAnyProducts = db.products.some((p) => p.active);

  return (
    <div className="flex h-full flex-col gap-4 lg:flex-row">
      {/* Zone gauche : Catégories, recherche et grille produits */}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {readOnly && (
          <InlineAlert
            tone="warning"
            title="Mode lecture seule"
            description="Le téléphone de secours est actuellement actif en vente. Reprenez la main dans Réglages."
          />
        )}
        {dayClosed && (
          <InlineAlert
            tone="danger"
            title="Journée clôturée"
            description="Cette journée est verrouillée. Ouvrez une nouvelle journée dans Clôture pour reprendre les ventes."
          />
        )}

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un plat (raccourci /)"
              aria-label="Rechercher un plat"
              className="min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-white pl-10 pr-4 text-sm text-[#0F172A] pos-shadow-panel placeholder:text-[#475569] focus:border-[#E8590C] focus:outline-none dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
            />
          </div>

          {db.heldOrders.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto">
              {db.heldOrders.map((h) => (
                <motion.div
                  key={h.id}
                  initial={{ scale: 0.9, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#F59F00]/45 bg-[#F59F00]/12 px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => onResumeHeld(h)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 px-2 text-xs font-semibold text-[#6F4600] dark:text-[#FFD170]"
                  >
                    <PlayCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Reprendre {h.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Supprimer ${h.label}`}
                    onClick={() => onDeleteHeld(h.id)}
                    className="inline-flex min-h-[36px] items-center rounded-lg px-1.5 text-xs text-[#6F4600] hover:bg-black/10 dark:text-[#FFD170]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </motion.div>
              ))}
            </div>
          )}
        </div>

        {/* Onglets catégories animés avec layoutId */}
        {activeCategories.length > 0 && (
          <div
            role="tablist"
            aria-label="Catégories de plats"
            className="flex items-center gap-1.5 overflow-x-auto pb-1"
          >
            {[{ id: 'all', name: 'Tout voir' }, ...activeCategories].map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`relative min-h-[44px] shrink-0 rounded-xl border px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'border-transparent text-white dark:text-[#0F172A]'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sale-cat-pill"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-xl bg-[#0F172A] dark:bg-[#F8FAFC]"
                    />
                  )}
                  <span className="relative z-10">{cat.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Grille produits ou état vide éditorial */}
        {!hasAnyProducts ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center pos-shadow-panel sm:p-10 dark:border-[#334155] dark:bg-[#111827]"
          >
            <div className="relative mb-5 h-44 w-full max-w-md overflow-hidden rounded-2xl">
              <img
                src={db.restaurant.heroImageUrl || HERO_SHOWCASE_IMAGE}
                alt="Illustration de plats à ajouter"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/20 to-transparent" />
              <p className="absolute bottom-3 left-4 right-4 text-left text-sm font-semibold text-white">
                Votre future vitrine client et votre grille caisse
              </p>
            </div>
            <h3 className="text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Aucun plat dans votre menu
            </h3>
            <p className="mt-1.5 max-w-sm text-sm text-[#475569] dark:text-[#94A3B8]">
              Commencez par ajouter vos plats avec leurs photos et prix pour lancer votre première vente en quelques secondes.
            </p>
            {onGoToMenu && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={onGoToMenu}
                className="mt-5 inline-flex min-h-[52px] items-center gap-2 rounded-xl px-6 text-sm font-bold text-white shadow-md"
                style={{ backgroundColor: brand }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Ajouter mon premier plat</span>
              </motion.button>
            )}
          </motion.div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E8F0] bg-white p-10 text-center dark:border-[#334155] dark:bg-[#111827]">
            <p className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Aucun plat trouvé
            </p>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">
              Modifiez votre recherche ou changez de catégorie.
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold hover:bg-[#E2E8F0] dark:border-[#334155]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Réinitialiser</span>
              </button>
            )}
          </div>
        ) : (
          <motion.div
            layout
            className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4"
          >
            {filteredProducts.map((product, index) => {
              const avail = getProductAvailability(product, db.stockMovements, db.orders);
              const qtyInCart = cart.find((l) => l.productId === product.id)?.quantity ?? 0;
              return (
                <motion.button
                  key={product.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: Math.min(index * 0.03, 0.24) }}
                  whileHover={avail.isAvailable && !readOnly && !dayClosed ? { y: -2 } : undefined}
                  whileTap={avail.isAvailable && !readOnly && !dayClosed ? { scale: 0.97 } : undefined}
                  type="button"
                  disabled={!avail.isAvailable || readOnly || dayClosed}
                  onClick={() => addToCart(product)}
                  className={`group flex flex-col rounded-2xl border p-2.5 text-left pos-shadow-panel transition-colors ${
                    !avail.isAvailable
                      ? 'cursor-not-allowed border-[#E2E8F0] bg-[#E2E8F0]/60 opacity-75 dark:border-[#334155] dark:bg-[#111827]/50'
                      : qtyInCart > 0
                      ? 'bg-white dark:bg-[#111827]'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] dark:border-[#334155] dark:bg-[#111827] dark:hover:border-[#554A3C]'
                  }`}
                  style={qtyInCart > 0 && avail.isAvailable ? { borderColor: brand } : undefined}
                >
                  <FoodVisual product={product} className="aspect-[4/3] w-full" soldOut={!avail.isAvailable} />
                  <div className="mt-2.5 flex flex-1 flex-col justify-between gap-1.5 px-1 pb-0.5">
                    <span className="line-clamp-2 text-sm font-bold leading-snug text-[#0F172A] dark:text-[#F8FAFC]">
                      {product.name}
                    </span>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-mono-num text-xs font-extrabold whitespace-nowrap text-[#0F172A] sm:text-[13px] dark:text-[#F8FAFC]">
                        {formatFcfa(product.price)}
                      </span>
                      {qtyInCart > 0 ? (
                        <motion.span
                          key={`${product.id}-${qtyInCart}`}
                          initial={{ scale: 0.7 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                          className="shrink-0 rounded-lg px-2 py-0.5 font-mono-num text-xs font-bold whitespace-nowrap text-white"
                          style={{ backgroundColor: brand }}
                        >
                          x{qtyInCart}
                        </motion.span>
                      ) : product.trackStock && avail.isAvailable ? (
                        <span
                          className={`shrink-0 whitespace-nowrap text-[11px] ${
                            avail.isLowStock
                              ? 'font-semibold text-[#9A6300] dark:text-[#FFD170]'
                              : 'text-[#475569] dark:text-[#94A3B8]'
                          }`}
                        >
                          {avail.availableStock} rest.
                        </span>
                      ) : null}
                    </div>
                  </div>
                </motion.button>
              );
            })}
          </motion.div>
        )}
      </div>

      {/* Zone droite : Panier & bouton principal Encaisser */}
      <aside className="flex w-full shrink-0 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 pos-shadow-panel lg:w-[360px] xl:w-[390px] dark:border-[#334155] dark:bg-[#111827]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            Panier en cours
          </h2>
          <motion.span
            key={bumpKey}
            initial={{ scale: 1.2 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 22 }}
            className="font-mono-num text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
          >
            {itemCount} article{itemCount > 1 ? 's' : ''}
          </motion.span>
        </div>

        {/* Type de commande animé */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[#F8FAFC] p-1 dark:bg-[#0B1120]">
          {(
            [
              { id: 'sur_place', icon: Utensils },
              { id: 'a_emporter', icon: ShoppingBag },
              { id: 'livraison', icon: Bike },
            ] as const
          ).map(({ id, icon: Icon }) => {
            const active = orderType === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onOrderTypeChange(id)}
                className={`relative flex min-h-[44px] items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'text-[#0F172A] dark:text-[#F8FAFC]'
                    : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="order-type-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs dark:bg-[#1E293B]"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1">
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{orderTypeLabel(id)}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Lignes panier animées */}
        <div className="mt-4 min-h-[160px] max-h-[380px] flex-1 space-y-2 overflow-y-auto pr-1">
          {cart.length === 0 ? (
            <div className="flex h-full min-h-[160px] flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] px-4 py-8 text-center dark:border-[#334155]">
              <ShoppingBag className="h-6 w-6 text-[#475569] dark:text-[#94A3B8]" aria-hidden="true" />
              <p className="mt-2 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Panier vide
              </p>
              <p className="mt-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                Touchez un plat pour démarrer la vente.
              </p>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {cart.map((line) => (
                <motion.div
                  key={line.productId}
                  layout
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18 }}
                  className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-2.5 dark:border-[#334155]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {line.productName}
                    </p>
                    <p className="font-mono-num text-xs text-[#475569] dark:text-[#94A3B8]">
                      {formatFcfa(line.unitPrice * line.quantity)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      aria-label={`Retirer un ${line.productName}`}
                      onClick={() => updateQty(line.productId, -1)}
                      className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                    >
                      <Minus className="h-4 w-4" aria-hidden="true" />
                    </motion.button>
                    <span className="w-7 text-center font-mono-num text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      {line.quantity}
                    </span>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      aria-label={`Ajouter un ${line.productName}`}
                      onClick={() => updateQty(line.productId, 1)}
                      className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </motion.button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          )}
        </div>

        {/* Totaux et actions */}
        <div className="mt-4 space-y-2 border-t border-[#E2E8F0] pt-4 dark:border-[#334155]">
          <div className="flex items-center justify-between text-sm text-[#475569] dark:text-[#94A3B8]">
            <span>Sous-total</span>
            <span className="font-mono-num">{formatFcfa(subtotal)}</span>
          </div>
          {deliveryFee > 0 && (
            <div className="flex items-center justify-between text-sm text-[#475569] dark:text-[#94A3B8]">
              <span>Frais de livraison</span>
              <span className="font-mono-num">{formatFcfa(deliveryFee)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-1">
            <span className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">Total</span>
            <span className="font-mono-num text-3xl font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {formatFcfa(total)}
            </span>
          </div>

          <motion.button
            type="button"
            whileTap={cart.length > 0 && !readOnly && !dayClosed ? { scale: 0.98 } : undefined}
            disabled={cart.length === 0 || readOnly || dayClosed}
            onClick={onOpenPayment}
            className="mt-2 flex min-h-[56px] w-full items-center justify-center rounded-xl px-4 text-base font-bold text-white shadow-md transition disabled:cursor-not-allowed disabled:opacity-45"
            style={{ backgroundColor: brand }}
          >
            Encaisser
          </motion.button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={cart.length === 0 || readOnly}
              onClick={onHoldOrder}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] disabled:opacity-40 dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
            >
              <PauseCircle className="h-4 w-4" aria-hidden="true" />
              <span>Mettre en attente</span>
            </button>
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => onCartChange([])}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#475569] hover:bg-[#E2E8F0] disabled:opacity-40 dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Vider</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
