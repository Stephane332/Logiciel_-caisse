import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bike,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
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
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert } from '../components/StatusLabel';
import { Button, EmptyState } from '../components/ui';

interface PosSaleViewProps {
  db: AppDatabase;
  orderType: OrderType;
  cart: OrderLineSnapshot[];
  ticketNumber: string;
  readOnly: boolean;
  dayClosed: boolean;
  hasOpenSession?: boolean;
  onOrderTypeChange: (type: OrderType) => void;
  onCartChange: (lines: OrderLineSnapshot[]) => void;
  onHoldOrder: () => void;
  onResumeHeld: (held: HeldOrder) => void;
  onDeleteHeld: (heldId: string) => void;
  onOpenPayment: () => void;
  onGoToMenu?: () => void;
  onGoToClosing?: () => void;
}

export const PosSaleView: React.FC<PosSaleViewProps> = ({
  db,
  orderType,
  cart,
  ticketNumber,
  readOnly,
  dayClosed,
  hasOpenSession = true,
  onOrderTypeChange,
  onCartChange,
  onHoldOrder,
  onResumeHeld,
  onDeleteHeld,
  onOpenPayment,
  onGoToMenu,
  onGoToClosing,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [heldOpen, setHeldOpen] = useState(false);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const brand = db.restaurant.primaryColor || 'var(--brand)';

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

  // Raccourcis clavier caisse : "/" recherche, Entrée encaisser, Ctrl+Z annuler dernier ajout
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

  const showStockNotice = (msg: string) => {
    setStockNotice(msg);
    window.setTimeout(() => setStockNotice((cur) => (cur === msg ? null : cur)), 2500);
  };

  const addToCart = (product: Product) => {
    if (readOnly || dayClosed) return;
    const avail = getProductAvailability(product, db.stockMovements, db.orders);
    if (!avail.isAvailable) return;

    const existing = cart.find((l) => l.productId === product.id);
    if (existing) {
      if (product.trackStock && existing.quantity >= avail.availableStock) {
        showStockNotice(`Stock disponible atteint pour ${product.name} (${avail.availableStock}).`);
        return;
      }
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
  };

  const updateQty = (productId: string, delta: number) => {
    if (readOnly || dayClosed) return;
    if (delta > 0) {
      const product = db.products.find((p) => p.id === productId);
      const line = cart.find((l) => l.productId === productId);
      if (product?.trackStock && line) {
        const avail = getProductAvailability(product, db.stockMovements, db.orders);
        if (line.quantity + delta > avail.availableStock) {
          showStockNotice(`Stock disponible atteint pour ${product.name} (${avail.availableStock}).`);
          return;
        }
      }
    }
    const next = cart
      .map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + delta } : l))
      .filter((l) => l.quantity > 0);
    onCartChange(next);
  };

  const removeLine = (productId: string) => {
    if (readOnly || dayClosed) return;
    onCartChange(cart.filter((l) => l.productId !== productId));
  };

  const hasAnyProducts = db.products.some((p) => p.active);

  return (
    <div className="flex h-full flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,65fr)_minmax(340px,35fr)] lg:items-start">
      {/* Zone gauche (~65%) : Catégories + recherche + grille 4 colonnes */}
      <div className="flex min-w-0 flex-col gap-4">
        {dayClosed && (
          <InlineAlert
            tone="danger"
            title="Journée clôturée"
            description="La caisse est verrouillée. Rouvrez la journée dans Clôture pour reprendre les ventes."
            action={
              onGoToClosing ? (
                <Button variant="secondary" onClick={onGoToClosing}>
                  Aller à Clôture
                </Button>
              ) : undefined
            }
          />
        )}

        {!dayClosed && !hasOpenSession && (
          <InlineAlert
            tone="warning"
            title="Journée non ouverte"
            description="Définissez votre fond de caisse initial pour un suivi exact des espèces."
            action={
              onGoToClosing ? (
                <Button variant="secondary" onClick={onGoToClosing}>
                  Ouvrir la journée
                </Button>
              ) : undefined
            }
          />
        )}

        {stockNotice && <InlineAlert tone="warning" title={stockNotice} />}

        {/* Catégories (retour à la ligne fluide sans coupure) + recherche */}
        <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
          <div
            role="tablist"
            aria-label="Catégories"
            className="flex flex-wrap items-center gap-2"
          >
            {[{ id: 'all', name: 'Tout' }, ...activeCategories].map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`min-h-[44px] shrink-0 rounded-[12px] border px-3.5 text-[13.5px] font-bold whitespace-nowrap transition-colors ${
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

          <div className="relative w-full shrink-0 xl:w-52">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher"
              aria-label="Rechercher un produit"
              className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] pl-10 pr-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
        </div>

        {/* Grille produits 4 colonnes (ou état vide court sans grande photo) */}
        {!hasAnyProducts ? (
          <EmptyState
            title="Aucun produit au menu"
            description="Ajoutez vos plats pour commencer à encaisser."
            action={
              onGoToMenu ? (
                <Button variant="primary" size="lg" onClick={onGoToMenu}>
                  <Plus className="h-5 w-5" aria-hidden="true" />
                  <span>Ajouter mon premier plat</span>
                </Button>
              ) : undefined
            }
          />
        ) : filteredProducts.length === 0 ? (
          <EmptyState
            title="Aucun résultat"
            description="Changez de catégorie ou effacez votre recherche."
            action={
              searchQuery ? (
                <Button variant="secondary" onClick={() => setSearchQuery('')}>
                  Tout afficher
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {filteredProducts.map((product) => {
              const avail = getProductAvailability(product, db.stockMovements, db.orders);
              const qtyInCart = cart.find((l) => l.productId === product.id)?.quantity ?? 0;
              const disabled = !avail.isAvailable || readOnly || dayClosed;

              return (
                <motion.button
                  key={product.id}
                  type="button"
                  disabled={disabled}
                  whileTap={disabled ? undefined : { scale: 0.96 }}
                  onClick={() => addToCart(product)}
                  className={`relative flex flex-col overflow-hidden rounded-[var(--radius-card)] border bg-[var(--surface-card)] p-2 text-left shadow-card transition-all ${
                    !avail.isAvailable
                      ? 'cursor-not-allowed border-[var(--border-subtle)] opacity-60'
                      : qtyInCart > 0
                      ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]/25'
                      : 'border-[var(--border-subtle)] hover:border-[var(--brand)]/60 hover:shadow-elevated'
                  }`}
                >
                  <div className="relative">
                    <FoodVisual
                      product={product}
                      className="aspect-[4/3] w-full"
                      soldOut={!avail.isAvailable}
                    />
                    {qtyInCart > 0 && avail.isAvailable && (
                      <motion.span
                        key={`${product.id}-${qtyInCart}`}
                        initial={{ scale: 0.6 }}
                        animate={{ scale: 1 }}
                        className="absolute right-2 top-2 flex h-7 min-w-[28px] items-center justify-center rounded-full px-1.5 font-mono-num text-[14px] font-extrabold text-white shadow-md"
                        style={{ backgroundColor: brand }}
                      >
                        {qtyInCart}
                      </motion.span>
                    )}
                  </div>

                  <div className="mt-2 flex flex-1 flex-col justify-between gap-1 px-1 pb-1">
                    <p className="line-clamp-2 text-[13.5px] font-bold leading-snug text-[var(--text-primary)]">
                      {product.name}
                    </p>
                    <p
                      className={`whitespace-nowrap font-mono-num text-[14px] font-extrabold ${
                        avail.isAvailable
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] line-through'
                      }`}
                    >
                      {formatFcfa(product.price)}
                    </p>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}
      </div>

      {/* Zone droite (~35%) : Ticket en cours toujours visible */}
      <aside className="sticky top-[76px] flex flex-col rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-elevated">
        {/* 1. Titre Commande en cours + numéro de ticket + pastille Attente */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-extrabold text-[var(--text-primary)]">
              Commande en cours
            </h2>
            <p className="font-mono-num text-[14px] font-semibold text-[var(--text-secondary)]">
              {ticketNumber}
            </p>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setHeldOpen((v) => !v)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border px-3 text-[14px] font-bold whitespace-nowrap ${
                db.heldOrders.length > 0
                  ? 'border-[var(--status-warning)]/45 bg-[var(--status-warning)]/12 text-[var(--status-warning)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              <span>Attente ({db.heldOrders.length})</span>
            </button>

            {heldOpen && (
              <div className="absolute right-0 z-20 mt-2 w-72 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-lg">
                <p className="mb-2 text-[14px] font-bold text-[var(--text-primary)]">
                  Commandes en attente
                </p>
                {db.heldOrders.length === 0 ? (
                  <p className="py-3 text-center text-[14px] text-[var(--text-secondary)]">
                    Aucune commande en attente
                  </p>
                ) : (
                  <div className="space-y-2">
                    {db.heldOrders.map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onResumeHeld(h);
                            setHeldOpen(false);
                          }}
                          className="flex min-h-[40px] flex-1 items-center gap-2 text-left text-[14px] font-semibold text-[var(--text-primary)]"
                        >
                          <PlayCircle className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                          <span>
                            {h.label} · {h.lines.reduce((s, l) => s + l.quantity, 0)} art.
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Supprimer ${h.label}`}
                          onClick={() => onDeleteHeld(h.id)}
                          className="flex h-10 w-10 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--status-danger)]/10 hover:text-[var(--status-danger)]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 2. Trois boutons côte à côte : Sur place, À emporter, Livraison */}
        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-[12px] bg-[var(--surface-muted)] p-1">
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
                className={`flex min-h-[48px] items-center justify-center gap-1 rounded-[10px] px-1 text-[14px] font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="hidden h-4 w-4 shrink-0 xl:block" aria-hidden="true" />
                <span>{orderTypeLabel(id)}</span>
              </button>
            );
          })}
        </div>

        {/* 3. Lignes du ticket (48px - / + / corbeille) */}
        <div className="mt-4 min-h-[160px] max-h-[360px] flex-1 space-y-2.5 overflow-y-auto pr-1">
          {cart.length === 0 ? (
            <div className="flex h-40 items-center justify-center rounded-[12px] border border-dashed border-[var(--border-subtle)] px-4 text-center">
              <p className="text-[14px] font-medium text-[var(--text-secondary)]">
                Touchez un produit pour commencer
              </p>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {cart.map((line) => (
                <motion.div
                  key={line.productId}
                  layout
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.15 }}
                  className="flex flex-col gap-2 border-b border-[var(--border-subtle)] pb-2.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="min-w-0 truncate text-[14px] font-bold text-[var(--text-primary)]">
                      {line.productName}
                    </p>
                    <span className="shrink-0 font-mono-num text-[14px] font-bold text-[var(--text-primary)]">
                      {formatFcfa(line.unitPrice * line.quantity)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Retirer un ${line.productName}`}
                        onClick={() => updateQty(line.productId, -1)}
                        className="flex h-12 w-12 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="w-8 text-center font-mono-num text-[18px] font-bold text-[var(--text-primary)]">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Ajouter un ${line.productName}`}
                        onClick={() => updateQty(line.productId, 1)}
                        className="flex h-12 w-12 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Supprimer ${line.productName}`}
                      onClick={() => removeLine(line.productId)}
                      className="flex h-12 w-12 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--status-danger)]/10 hover:text-[var(--status-danger)]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          )}
        </div>

        {/* 5. Total 36px gras + 6. Bouton Encaisser 64px orange + 7. Liens discrets */}
        <div className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-4">
          {deliveryFee > 0 && (
            <div className="flex items-center justify-between text-[14px] text-[var(--text-secondary)]">
              <span>Livraison</span>
              <span className="font-mono-num font-semibold">{formatFcfa(deliveryFee)}</span>
            </div>
          )}

          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[18px] font-bold text-[var(--text-primary)]">Total</span>
            <span className="font-mono-num text-[36px] font-extrabold leading-none tracking-tight text-[var(--text-primary)]">
              {formatFcfa(total)}
            </span>
          </div>

          <button
            type="button"
            disabled={cart.length === 0 || readOnly || dayClosed}
            onClick={onOpenPayment}
            className="flex min-h-[64px] w-full items-center justify-center rounded-[12px] px-4 text-[18px] font-extrabold text-white shadow-sm transition-opacity active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              backgroundColor: cart.length === 0 || readOnly || dayClosed ? 'var(--text-secondary)' : brand,
            }}
          >
            {cart.length > 0 ? `Encaisser ${formatFcfa(total)}` : 'Encaisser'}
          </button>

          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              disabled={cart.length === 0 || readOnly || dayClosed}
              onClick={onHoldOrder}
              className="inline-flex min-h-[48px] items-center gap-1.5 text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <PauseCircle className="h-4 w-4" aria-hidden="true" />
              <span>Mettre en attente</span>
            </button>
            <button
              type="button"
              disabled={cart.length === 0 || readOnly}
              onClick={() => onCartChange([])}
              className="inline-flex min-h-[48px] items-center gap-1.5 text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--status-danger)] disabled:opacity-40"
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
