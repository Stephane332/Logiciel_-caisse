import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Clock,
  History,
  MapPin,
  Minus,
  Navigation,
  Phone,
  Plus,
  Search,
  Settings,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { isValidCoords } from '../core/geo';
import { formatFcfa, generateUuid } from '../core/money';
import { computeDisplayedPrepMinutes, isRestaurantResponding, orderStatusLabel } from '../core/orders';
import { getProductAvailability } from '../core/stock';
import type {
  AppDatabase,
  Category,
  CustomerProfile,
  Order,
  OrderLineSnapshot,
  OrderStatus,
  Product,
} from '../core/types';
import {
  getRequestedRestaurantIdFromUrl,
  reconfirmClientPaymentToCloud,
  reportLateToCloud,
  submitClientOrderToCloud,
} from '../services/cloudSync';
import { getServerNowIso } from '../services/clock';
import {
  getOrCreateClientDeviceId,
  loadClientCart,
  loadClientProfile,
  reconfirmClientPayment,
  recordClientOrder,
  reportClientRunningLate,
  saveClientCart,
  saveClientProfile,
} from '../services/store';
import {
  disableScreenWakeLock,
  enableScreenWakeLock,
  playClientNotificationChime,
  startPersistentAlertRing,
  stopPersistentAlertRing,
} from '../services/sound';
import { triggerServerPushEvent } from '../services/pushClient';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert } from '../components/StatusLabel';
import { EmptyState } from '../components/ui';
import { OfflineIndicator, PWAInstallButton, useOnlineStatus } from '../components/PWAInstallButton';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';
import { ClientBrandMark } from '../components/BrandMarks';
import {
  ClientToastContainer,
  sendClientPhoneNotification,
  type ClientToastMessage,
} from '../components/ClientToast';
import { ClientCheckoutFlow } from './ClientCheckoutFlow';
import { ClientTrackingView } from './ClientTrackingView';
import { ClientSettingsModal } from './ClientSettingsModal';
import { ProductDetailSheet } from './ProductDetailSheet';
import { RestaurantGuidanceModal } from './RestaurantGuidanceModal';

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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  const [toast, setToast] = useState<ClientToastMessage | null>(null);
  const [scrolled, setScrolled] = useState(false);

  const hasRestaurantLocation = isValidCoords(
    db.restaurant.latitude,
    db.restaurant.longitude
  );

  const toastTimerRef = useRef<number | null>(null);
  const prevStatusesRef = useRef<Record<string, OrderStatus>>({});
  const hasHydratedStatusesRef = useRef(false);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const catTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const programmaticScrollRef = useRef(false);

  const brand = db.restaurant.primaryColor || '#E8590C';
  const restaurantName = db.restaurant.name?.trim() || 'Innova Group';
  const openingHours = db.restaurant.openingHoursLabel?.trim() || '';
  const [nowTick, setNowTick] = useState(() => Date.now());

  const showToast = useCallback((msg: Omit<ClientToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const duration = msg.durationMs ?? 3200;
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ ...msg, id, durationMs: duration });
    if (duration > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, duration);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 8);
      if (y < 40 && !programmaticScrollRef.current) {
        setSelectedCategory('all');
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    saveClientCart(cart);
  }, [cart]);

  // Suivi en temps réel des changements de statut (notification discrète + alerte navigateur opt-in)
  useEffect(() => {
    const myOrders = db.orders.filter((o) => o.customerDeviceId === deviceId);
    if (!hasHydratedStatusesRef.current) {
      const initial: Record<string, OrderStatus> = {};
      myOrders.forEach((o) => {
        initial[o.id] = o.status;
      });
      prevStatusesRef.current = initial;
      hasHydratedStatusesRef.current = true;
      return;
    }

    const nextMap: Record<string, OrderStatus> = { ...prevStatusesRef.current };
    for (const order of myOrders) {
      const prevStatus = prevStatusesRef.current[order.id];
      if (prevStatus && prevStatus !== order.status) {
        if (order.status === 'en_attente') {
          const title = `${order.ticketNumber} · Confirmée`;
          const body = 'Votre commande a été enregistrée par le restaurant.';
          playClientNotificationChime();
          sendClientPhoneNotification(title, body, order.id, { sticky: true });
          showToast({
            title,
            body,
            tone: 'neutral',
            actionLabel: 'Suivre',
            onAction: () => {
              stopPersistentAlertRing();
              setActiveOrderId(order.id);
              setTab('tracking');
            },
            durationMs: 0,
          });
        } else if (order.status === 'acceptee') {
          const title = `${order.ticketNumber} · En préparation`;
          const body = 'La cuisine prépare votre commande.';
          playClientNotificationChime();
          sendClientPhoneNotification(title, body, order.id, { sticky: true });
          showToast({
            title,
            body,
            tone: 'neutral',
            actionLabel: 'Suivre',
            onAction: () => {
              stopPersistentAlertRing();
              setActiveOrderId(order.id);
              setTab('tracking');
            },
            durationMs: 0,
          });
        } else if (order.status === 'prete') {
          const title = `${order.ticketNumber} · PRÊTE !`;
          const body = 'Votre commande est disponible au comptoir.';
          startPersistentAlertRing('client_ready', `✅ ${title}`);
          sendClientPhoneNotification(title, body, order.id, { sticky: true });
          showToast({
            title,
            body,
            tone: 'success',
            actionLabel: 'Voir mon ticket',
            onAction: () => {
              stopPersistentAlertRing();
              setActiveOrderId(order.id);
              setTab('tracking');
            },
            durationMs: 0,
          });
        } else if (order.status === 'remise') {
          const title = `${order.ticketNumber} · Commande terminée`;
          const body = 'Votre commande a bien été remise. Merci !';
          stopPersistentAlertRing();
          playClientNotificationChime();
          sendClientPhoneNotification(title, body, order.id, { sticky: true });
          showToast({
            title,
            body,
            tone: 'success',
            actionLabel: 'Récapitulatif',
            onAction: () => {
              setActiveOrderId(order.id);
              setTab('tracking');
            },
            durationMs: 0,
          });
        } else if (order.status === 'annulee') {
          const title = `${order.ticketNumber} · Annulée`;
          const body = 'Consultez le détail pour plus d’informations.';
          startPersistentAlertRing('client_urgent', `⚠️ ${title}`);
          sendClientPhoneNotification(title, body, order.id, { sticky: true });
          showToast({
            title,
            body,
            tone: 'danger',
            actionLabel: 'Détails',
            onAction: () => {
              stopPersistentAlertRing();
              setActiveOrderId(order.id);
              setTab('tracking');
            },
            durationMs: 0,
          });
        }
      }
      nextMap[order.id] = order.status;
    }
    prevStatusesRef.current = nextMap;
  }, [db.orders, deviceId, showToast]);

  const restaurantResponding = isRestaurantResponding(
    db.restaurant.heartbeatAt,
    getServerNowIso(nowTick)
  );
  const canOrder = db.restaurant.isOpen && restaurantResponding && isOnline;

  // Relance automatique des commandes client restées en attente d'envoi (hors ligne / erreur temporaire)
  const queuedOrderIdsRef = useRef<string>('');
  const queuedOrders = useMemo(
    () =>
      db.orders.filter(
        (o) =>
          o.source === 'APP' &&
          o.customerDeviceId === deviceId &&
          o.syncStatus === 'queued' &&
          o.status !== 'annulee'
      ),
    [db.orders, deviceId]
  );
  queuedOrderIdsRef.current = queuedOrders.map((o) => o.id).join(',');
  const queuedOrdersRef = useRef(queuedOrders);
  queuedOrdersRef.current = queuedOrders;
  const sendingQueuedRef = useRef(false);

  const flushQueuedClientOrders = useCallback(async () => {
    if (sendingQueuedRef.current || !navigator.onLine) return;
    const pending = queuedOrdersRef.current;
    if (pending.length === 0) return;
    const targetRestaurantId =
      getRequestedRestaurantIdFromUrl() || db.restaurant.restaurant_id;
    if (!targetRestaurantId) return;
    sendingQueuedRef.current = true;
    try {
      for (const order of pending) {
        try {
          const ok = await submitClientOrderToCloud(targetRestaurantId, order);
          if (ok) {
            onDbChange((prev) => ({
              ...prev,
              orders: prev.orders.map((o) =>
                o.id === order.id ? { ...o, syncStatus: 'synced' } : o
              ),
            }));
          }
        } catch {
          // Reste en file d'attente pour la prochaine tentative
        }
      }
    } finally {
      sendingQueuedRef.current = false;
    }
  }, [db.restaurant.restaurant_id, onDbChange]);

  useEffect(() => {
    if (!isOnline || queuedOrders.length === 0) return;
    void flushQueuedClientOrders();
    const timer = window.setInterval(() => {
      void flushQueuedClientOrders();
    }, 15_000);
    window.addEventListener('online', flushQueuedClientOrders);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', flushQueuedClientOrders);
    };
  }, [isOnline, queuedOrders.length, flushQueuedClientOrders]);

  const activeCategories = useMemo(
    () => db.categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [db.categories]
  );

  const activeProducts = useMemo(
    () => db.products.filter((p) => p.active && !p.deleted),
    [db.products]
  );

  const hasAnyProducts = activeProducts.length > 0;

  // Catégories qui possèdent au moins un produit actif (évite des onglets vides)
  const populatedCategories = useMemo(() => {
    const groups: { category: Category; products: Product[] }[] = [];
    for (const cat of activeCategories) {
      const items = activeProducts.filter((p) => p.categoryId === cat.id);
      if (items.length > 0) groups.push({ category: cat, products: items });
    }
    const uncategorized = activeProducts.filter(
      (p) => !activeCategories.some((c) => c.id === p.categoryId)
    );
    if (uncategorized.length > 0) {
      groups.push({
        category: {
          id: 'uncategorized',
          restaurant_id: db.restaurant.restaurant_id,
          name: 'Autres',
          sortOrder: 999,
          active: true,
        },
        products: uncategorized,
      });
    }
    return groups;
  }, [activeCategories, activeProducts, db.restaurant.restaurant_id]);

  // Filtrage par recherche instantanée
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [activeProducts, searchQuery]);

  // Scroll-spy propre pour mettre à jour l'onglet catégorie actif au défilement
  useEffect(() => {
    if (tab !== 'menu' || searchResults !== null || populatedCategories.length < 2) return;
    const elements = populatedCategories
      .map((g) => sectionRefs.current[g.category.id])
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (programmaticScrollRef.current) return;
        if (window.scrollY < 40) {
          setSelectedCategory('all');
          return;
        }
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute('data-cat-id');
          if (id) setSelectedCategory(id);
        }
      },
      { rootMargin: '-140px 0px -65% 0px', threshold: 0.01 }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [tab, searchResults, populatedCategories]);

  // Garde l'onglet catégorie actif visible dans le rail horizontal
  useEffect(() => {
    const btn = catTabRefs.current[selectedCategory];
    if (btn) {
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [selectedCategory]);

  const handleSelectCategory = (catId: string) => {
    setSelectedCategory(catId);
    if (searchQuery) setSearchQuery('');
    if (catId === 'all') {
      programmaticScrollRef.current = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 500);
      return;
    }
    const target = sectionRefs.current[catId];
    if (target) {
      programmaticScrollRef.current = true;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 550);
    }
  };

  const unreadNotifs = db.notifications.filter(
    (n) => n.target === 'client' && n.customerDeviceId === deviceId && !n.read
  ).length;

  const activeClientOrder = useMemo(() => {
    return db.orders.find(
      (o) =>
        o.customerDeviceId === deviceId &&
        (o.status === 'en_attente_paiement' ||
          o.status === 'en_attente' ||
          o.status === 'acceptee' ||
          o.status === 'prete')
    );
  }, [db.orders, deviceId]);

  // Maintenir l'écran du téléphone allumé pendant le suivi d'une commande active
  useEffect(() => {
    if (activeClientOrder || tab === 'tracking') {
      enableScreenWakeLock();
      return () => {
        disableScreenWakeLock();
      };
    }
    disableScreenWakeLock();
    return undefined;
  }, [activeClientOrder, tab]);

  const cartCount = cart.reduce((s, l) => s + l.quantity, 0);
  const cartSubtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);

  // Temps estimé affiché UNIQUEMENT lorsque le client a des articles au panier
  const displayedWaitMinutes = useMemo(() => {
    if (cart.length === 0) return null;
    return computeDisplayedPrepMinutes('a_emporter', cart, db.restaurant);
  }, [cart, db.restaurant]);

  // Image de couverture : uniquement celle définie par le restaurant (heroImageUrl)
  const coverImageUrl = db.restaurant.heroImageUrl?.trim() || '';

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
    playClientNotificationChime();
    showToast({
      title: `Ajouté : ${product.name}`,
      body: `${formatFcfa(product.price)} · ${cartCount + 1} article${cartCount + 1 > 1 ? 's' : ''} au panier`,
      tone: 'neutral',
      actionLabel: 'Panier',
      onAction: () => setTab('checkout'),
      durationMs: 2400,
    });
  };

  const confirmFromSheet = (product: Product, qty: number, note: string) => {
    if (!canOrder) return;
    const avail = getProductAvailability(product, db.stockMovements, db.orders);
    if (!avail.isAvailable) return;
    const clampedQty = product.trackStock ? Math.min(qty, avail.availableStock) : qty;
    if (clampedQty <= 0) return;

    setCart((prev) => {
      const exists = prev.find((l) => l.productId === product.id);
      if (exists) {
        return prev.map((l) =>
          l.productId === product.id
            ? { ...l, quantity: clampedQty, note: note || undefined }
            : l
        );
      }
      return [
        ...prev,
        {
          id: generateUuid(),
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: clampedQty,
          prepMinutes: product.prepMinutes,
          resellable: product.resellable,
          ...(note ? { note } : {}),
        },
      ];
    });
    playClientNotificationChime();
    showToast({
      title: `${clampedQty}× ${product.name}`,
      body: note ? `Note : « ${note} »` : 'Panier mis à jour',
      tone: 'neutral',
      actionLabel: 'Panier',
      onAction: () => setTab('checkout'),
      durationMs: 2600,
    });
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

  const renderProductCard = (p: Product, priority = false) => {
    const avail = getProductAvailability(p, db.stockMovements, db.orders);
    const greyed = !avail.isAvailable || !restaurantResponding;
    const qty = cart.find((l) => l.productId === p.id)?.quantity ?? 0;

    return (
      <article
        key={p.id}
        className={`group flex items-stretch justify-between gap-3.5 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-card transition-all duration-200 hover:border-[var(--brand)]/40 hover:shadow-elevated sm:flex-col sm:gap-0 sm:overflow-hidden sm:p-0 ${
          greyed ? 'opacity-65' : ''
        }`}
      >
        {/* Visuel cliquable (à droite sur mobile, plein cadre en haut sur desktop) */}
        <button
          type="button"
          onClick={() => setDetailProduct(p)}
          aria-label={`Voir la fiche de ${p.name}`}
          className="order-2 h-[104px] w-[104px] shrink-0 overflow-hidden rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] sm:order-1 sm:h-auto sm:w-full sm:rounded-none"
        >
          <FoodVisual
            product={p}
            className="h-full w-full rounded-xl sm:aspect-[16/10] sm:rounded-none"
            soldOut={!avail.isAvailable}
            priority={priority}
          />
        </button>

        {/* Contenu texte cliquable + ligne prix/quantité séparée (zéro bouton imbriqué) */}
        <div className="order-1 flex min-w-0 flex-1 flex-col justify-between gap-2.5 sm:order-2 sm:p-4">
          <button
            type="button"
            onClick={() => setDetailProduct(p)}
            className="block w-full text-left focus:outline-none focus-visible:underline"
          >
            <h3 className="text-[16px] font-bold leading-snug text-[var(--text-primary)] sm:text-[17px]">
              {p.name}
            </h3>
            {p.description && (
              <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {p.description}
              </p>
            )}
            {p.prepMinutes > 0 && (
              <p className="mt-1.5 inline-flex items-center gap-1 font-mono-num text-[12px] font-medium text-[var(--text-secondary)]">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{p.prepMinutes} min</span>
              </p>
            )}
          </button>

          <div className="flex items-center justify-between gap-2 pt-0.5 sm:border-t sm:border-[var(--border-subtle)]/70 sm:pt-3">
            <p className="whitespace-nowrap font-mono-num text-[15px] font-extrabold text-[var(--text-primary)] sm:text-[17px]">
              {formatFcfa(p.price)}
            </p>

            {!avail.isAvailable ? (
              <span className="whitespace-nowrap text-[12px] font-bold text-[var(--status-danger)]">
                Épuisé
              </span>
            ) : qty > 0 ? (
              <div className="flex items-center gap-0.5 sm:gap-1">
                <button
                  type="button"
                  aria-label={`Retirer un ${p.name}`}
                  onClick={() => changeQty(p.id, -1)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] active:scale-95"
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="w-6 text-center font-mono-num text-[14px] font-bold text-[var(--text-primary)]">
                  {qty}
                </span>
                <button
                  type="button"
                  disabled={!canOrder}
                  aria-label={`Ajouter un ${p.name}`}
                  onClick={() => addItem(p)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-white transition hover:brightness-110 active:scale-95 disabled:opacity-45"
                  style={{ backgroundColor: brand }}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!canOrder}
                aria-label={`Ajouter ${p.name}`}
                onClick={() => addItem(p)}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 sm:h-10 sm:w-10"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  // Construction du sous-titre d'en-tête strictement fidèle aux réglages du restaurant
  const statusLabel = !db.restaurant.isOpen
    ? 'Fermé'
    : !isOnline
    ? 'Hors ligne'
    : !restaurantResponding
    ? 'Indisponible'
    : 'Ouvert';

  const headerMetaParts: string[] = [statusLabel];
  if (!db.restaurant.isOpen && openingHours) {
    headerMetaParts.push(openingHours);
  } else if (db.restaurant.isOpen && restaurantResponding && isOnline) {
    if (displayedWaitMinutes != null) {
      headerMetaParts.push(`~${displayedWaitMinutes} min`);
    }
    if (db.restaurant.surgeMode) {
      headerMetaParts.push('Affluence');
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <OfflineIndicator />

      <ClientToastContainer
        message={toast}
        primaryColor={brand}
        onDismiss={() => {
          stopPersistentAlertRing();
          setToast(null);
        }}
      />

      {/* En-tête compact (< 60px) et lisible */}
      <header
        className={`sticky top-0 z-30 border-b bg-[var(--surface-card)]/96 px-4 py-2.5 backdrop-blur-md transition-shadow ${
          scrolled ? 'border-[var(--border-subtle)] shadow-sm' : 'border-[var(--border-subtle)]/70'
        }`}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setTab('menu')}
            className="flex min-w-0 items-center gap-2.5 text-left focus:outline-none"
          >
            <ClientBrandMark size="md" primaryColor={brand} />
            <div className="min-w-0">
              <h1 className="font-display truncate text-[18px] font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                {restaurantName}
              </h1>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12.5px] font-medium text-[var(--text-secondary)]">
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor: canOrder
                      ? 'var(--status-success)'
                      : 'var(--status-danger)',
                  }}
                  aria-hidden="true"
                />
                <span className="truncate">{headerMetaParts.join(' · ')}</span>
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton compact />
            {hasRestaurantLocation && (
              <button
                type="button"
                onClick={() => setGuidanceOpen(true)}
                aria-label="Localiser et me guider vers le restaurant"
                title="Me guider vers le restaurant"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] active:scale-95"
              >
                <Navigation className="h-[18px] w-[18px]" style={{ color: brand }} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Paramètres"
              title="Paramètres"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] active:scale-95"
            >
              <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-4 pb-32 sm:px-6 sm:py-5">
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
              {/* Bandeau discret de suivi si commande active */}
              {activeClientOrder && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveOrderId(activeClientOrder.id);
                    setTab('tracking');
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[#1B1712] px-4 py-3 text-left text-[#F5F1EB] shadow-card transition hover:brightness-105"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          activeClientOrder.status === 'prete'
                            ? 'var(--status-success)'
                            : brand,
                      }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-mono-num text-[14px] font-extrabold text-white">
                        Commande {activeClientOrder.ticketNumber}
                      </p>
                      <p className="truncate text-[12px] font-medium text-[#CFC6BA]">
                        {orderStatusLabel(activeClientOrder.status)}
                      </p>
                    </div>
                  </div>
                  <span
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-bold text-white"
                    style={{ backgroundColor: brand }}
                  >
                    <span>Suivre</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
              )}

              {/* Couverture photo éditoriale sobre — uniquement si le restaurant a défini une image */}
              {coverImageUrl ? (
                <section className="relative overflow-hidden rounded-[var(--radius-card)] bg-[#17140F] shadow-card">
                  <img
                    src={coverImageUrl}
                    alt={restaurantName}
                    className="h-[172px] w-full object-cover sm:h-[224px]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#120F0B]/92 via-[#120F0B]/42 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
                    <h2 className="font-display text-[24px] font-bold leading-tight tracking-tight text-white sm:text-[30px]">
                      {restaurantName}
                    </h2>
                    {db.restaurant.tagline && (
                      <p className="mt-1 max-w-xl text-[14px] text-white/90">
                        {db.restaurant.tagline}
                      </p>
                    )}
                    {(openingHours || db.restaurant.address) && (
                      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-white/80">
                        {openingHours && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{openingHours}</span>
                          </span>
                        )}
                        {db.restaurant.address && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{db.restaurant.address}</span>
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </section>
              ) : (db.restaurant.tagline || openingHours || db.restaurant.address) ? (
                <section className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3.5 shadow-card sm:px-5">
                  {db.restaurant.tagline && (
                    <p className="font-display text-[17px] font-semibold leading-snug text-[var(--text-primary)]">
                      {db.restaurant.tagline}
                    </p>
                  )}
                  {(openingHours || db.restaurant.address) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-medium text-[var(--text-secondary)]">
                      {openingHours && (
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{openingHours}</span>
                        </span>
                      )}
                      {(db.restaurant.address || hasRestaurantLocation) && (
                        hasRestaurantLocation ? (
                          <button
                            type="button"
                            onClick={() => setGuidanceOpen(true)}
                            className="inline-flex items-center gap-1.5 text-left font-semibold transition hover:underline"
                            style={{ color: brand }}
                          >
                            <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {db.restaurant.address
                                ? `${db.restaurant.address} · Me guider`
                                : 'Me guider vers le restaurant'}
                            </span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{db.restaurant.address}</span>
                          </span>
                        )
                      )}
                    </div>
                  )}
                </section>
              ) : null}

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

              {/* Recherche non-sticky pour conserver un en-tête épuré au défilement */}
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
                    placeholder="Rechercher un plat ou une boisson…"
                    aria-label="Rechercher un article"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] pl-10 pr-10 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Effacer la recherche"
                      className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}

              {/* Rail horizontal des catégories sticky compact (< 44px) */}
              {populatedCategories.length > 1 && searchResults === null && (
                <div className="sticky top-[57px] z-20 -mx-4 border-b border-[var(--border-subtle)] bg-[var(--surface-canvas)]/95 px-4 pt-1 backdrop-blur-md sm:-mx-6 sm:px-6">
                  <div className="scrollbar-none flex snap-x items-center gap-5 overflow-x-auto">
                    {[
                      { id: 'all', name: 'Tout' },
                      ...populatedCategories.map((g) => ({
                        id: g.category.id,
                        name: g.category.name,
                      })),
                    ].map((cat) => {
                      const active = selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          ref={(el) => {
                            catTabRefs.current[cat.id] = el;
                          }}
                          type="button"
                          onClick={() => handleSelectCategory(cat.id)}
                          className={`relative shrink-0 snap-start whitespace-nowrap pb-2.5 pt-1.5 text-[14px] font-semibold transition-colors ${
                            active
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span>{cat.name}</span>
                          {active && (
                            <motion.span
                              layoutId="client-category-underline"
                              transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                              className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full"
                              style={{ backgroundColor: brand }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Catalogue produits */}
              {!hasAnyProducts ? (
                <EmptyState
                  title="La carte est en préparation"
                  description="Aucun article n’est encore publié."
                  action={
                    db.restaurant.phone ? (
                      <a
                        href={`tel:${db.restaurant.phone.replace(/\s+/g, '')}`}
                        className="inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 text-[14px] font-bold text-white"
                        style={{ backgroundColor: brand }}
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                        <span>Appeler le restaurant</span>
                      </a>
                    ) : undefined
                  }
                />
              ) : searchResults !== null ? (
                searchResults.length === 0 ? (
                  <EmptyState
                    title="Aucun article trouvé"
                    description={`Aucun résultat pour « ${searchQuery} ».`}
                    action={
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                      >
                        Effacer la recherche
                      </button>
                    }
                  />
                ) : (
                  <section className="space-y-3 pt-1">
                    <p className="text-[13px] font-medium text-[var(--text-secondary)]">
                      {searchResults.length} résultat{searchResults.length > 1 ? 's' : ''}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                      {searchResults.map((p, idx) => renderProductCard(p, idx < 3))}
                    </div>
                  </section>
                )
              ) : (
                <div className="space-y-8 pt-1">
                  {populatedCategories.map(({ category, products }, groupIdx) => (
                    <section
                      key={category.id}
                      data-cat-id={category.id}
                      ref={(el) => {
                        sectionRefs.current[category.id] = el;
                      }}
                      className="scroll-mt-[120px] space-y-3.5"
                    >
                      <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                        <h2 className="font-display text-[20px] font-bold tracking-tight text-[var(--text-primary)] sm:text-[22px]">
                          {category.name}
                        </h2>
                        <span className="font-mono-num text-[13px] font-medium text-[var(--text-secondary)]">
                          {products.length} article{products.length > 1 ? 's' : ''}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                        {products.map((p, idx) =>
                          renderProductCard(p, groupIdx === 0 && idx < 3)
                        )}
                      </div>
                    </section>
                  ))}
                </div>
              )}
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
                  title="Votre panier est vide"
                  description="Sélectionnez un article dans le menu pour commencer."
                  action={
                    <button
                      type="button"
                      onClick={() => setTab('menu')}
                      className="inline-flex min-h-[48px] items-center rounded-xl px-5 text-[14px] font-bold text-white"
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
                    const targetRestaurantId =
                      getRequestedRestaurantIdFromUrl() || db.restaurant.restaurant_id;
                    setCart([]);
                    setActiveOrderId(createdOrder?.id);
                    setTab('tracking');
                    if (createdOrder) {
                      const orderToSend = createdOrder;
                      if (isOnline) {
                        void submitClientOrderToCloud(targetRestaurantId, orderToSend)
                          .then((ok) => {
                            if (ok) {
                              onDbChange((prev) => ({
                                ...prev,
                                orders: prev.orders.map((o) =>
                                  o.id === orderToSend.id ? { ...o, syncStatus: 'synced' } : o
                                ),
                              }));
                              playClientNotificationChime();
                              showToast({
                                title: `Commande ${orderToSend.ticketNumber} reçue`,
                                body: 'Transmise à la caisse. Suivez son avancement en direct.',
                                tone: 'success',
                                durationMs: 4200,
                              });
                            } else {
                              showToast({
                                title: `Envoi en attente (${orderToSend.ticketNumber})`,
                                body: 'La boutique ne répond pas encore. Nouvelle tentative automatique.',
                                tone: 'warning',
                                durationMs: 5500,
                              });
                            }
                          })
                          .catch(() => {
                            showToast({
                              title: `Envoi en attente (${orderToSend.ticketNumber})`,
                              body: 'Commande gardée sur votre téléphone. Nouvelle tentative automatique dès que la connexion revient.',
                              tone: 'warning',
                              durationMs: 6000,
                            });
                          });
                        triggerServerPushEvent({
                          restaurantId: targetRestaurantId,
                          targetRole: 'pos',
                          title: `Nouvelle commande · ${orderToSend.ticketNumber}`,
                          body: `${orderToSend.customerName || 'Client'} · ${formatFcfa(orderToSend.total)} (${orderToSend.type === 'livraison' ? 'Livraison' : 'À emporter'})`,
                          tag: `pos-new-${orderToSend.id}`,
                          url: '/?app=caisse',
                          requireInteraction: true,
                        });
                      } else {
                        showToast({
                          title: `Hors ligne (${orderToSend.ticketNumber})`,
                          body: 'Commande sauvegardée. Elle partira automatiquement au retour du réseau.',
                          tone: 'warning',
                          durationMs: 6000,
                        });
                      }
                    }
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
                onStartNewOrder={() => {
                  setActiveOrderId(undefined);
                  setTab('menu');
                }}
                onOpenHistory={() => setTab('history')}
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
                  const targetRestaurantId =
                    getRequestedRestaurantIdFromUrl() || db.restaurant.restaurant_id;
                  if (updatedPickupIso && isOnline) {
                    void reportLateToCloud(targetRestaurantId, id, updatedPickupIso).catch(
                      () => {}
                    );
                    const ord = db.orders.find((o) => o.id === id);
                    triggerServerPushEvent({
                      restaurantId: targetRestaurantId,
                      targetRole: 'pos',
                      title: `Retard signalé · ${ord?.ticketNumber || ''}`,
                      body: `${ord?.customerName || 'Un client'} annonce +10 min de retard.`,
                      tag: `pos-late-${id}`,
                      url: '/?app=caisse',
                      requireInteraction: true,
                    });
                  }
                  showToast({
                    title: 'Retard signalé',
                    body: 'Le restaurant a bien été prévenu (+10 min).',
                    tone: 'warning',
                    durationMs: 3800,
                  });
                }}
                onReconfirmPayment={(id, referenceNote) => {
                  const outcome: {
                    value: {
                      ok: boolean;
                      count: number;
                      reconfirmedAt: string;
                      reference: string;
                    } | null;
                  } = { value: null };
                  onDbChange((prev) => {
                    const res = reconfirmClientPayment(prev, id, referenceNote);
                    outcome.value = {
                      ok: res.ok,
                      count: res.count,
                      reconfirmedAt: res.reconfirmedAt,
                      reference: res.reference,
                    };
                    return res.db;
                  });
                  const result = outcome.value;
                  const targetRestaurantId =
                    getRequestedRestaurantIdFromUrl() || db.restaurant.restaurant_id;
                  if (result?.ok) {
                    if (isOnline) {
                      void reconfirmClientPaymentToCloud(
                        targetRestaurantId,
                        id,
                        result.count,
                        result.reconfirmedAt,
                        result.reference
                      ).catch(() => {});
                      const ord = db.orders.find((o) => o.id === id);
                      triggerServerPushEvent({
                        restaurantId: targetRestaurantId,
                        targetRole: 'pos',
                        title: `Paiement reconfirmé · ${ord?.ticketNumber || ''}`,
                        body: `${ord?.customerName || 'Le client'} confirme avoir payé${result.reference ? ` (réf. ${result.reference})` : ''}.`,
                        tag: `pos-reconf-${id}-${result.count}`,
                        url: '/?app=caisse',
                        requireInteraction: true,
                      });
                    }
                    playClientNotificationChime();
                    showToast({
                      title: 'Confirmation renvoyée',
                      body: result.reference
                        ? `Référence ${result.reference} transmise au restaurant.`
                        : 'Le restaurant a reçu votre relance de paiement.',
                      tone: 'success',
                      durationMs: 4200,
                    });
                  } else {
                    showToast({
                      title: 'Limite atteinte',
                      body: 'Appelez directement le restaurant pour finaliser la vérification.',
                      tone: 'warning',
                      durationMs: 4500,
                    });
                  }
                }}
                onReorder={handleReorder}
                onDeleteMyData={() => {
                  setCustomer(null);
                  saveClientProfile(null);
                }}
                onOpenGuidance={
                  hasRestaurantLocation ? () => setGuidanceOpen(true) : undefined
                }
                onOpenPrivacy={() => {
                  setLegalTab('privacy');
                  setLegalOpen(true);
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Barre panier flottante */}
      <AnimatePresence>
        {tab === 'menu' && cartCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="pointer-events-none fixed bottom-[78px] left-0 right-0 z-30 flex justify-center px-4"
          >
            <button
              type="button"
              disabled={!canOrder}
              onClick={() => setTab('checkout')}
              className="pointer-events-auto flex min-h-[54px] w-full max-w-lg items-center justify-between gap-3 rounded-xl px-4 text-[14px] font-bold text-white shadow-elevated transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
              style={{ backgroundColor: brand }}
            >
              <span className="inline-flex min-w-0 items-center gap-2.5">
                <span className="flex h-6 min-w-[26px] shrink-0 items-center justify-center rounded-md bg-white/22 px-1.5 text-[13px] font-extrabold tabular-nums">
                  {cartCount}
                </span>
                <span className="truncate">
                  {!isOnline
                    ? 'Hors ligne'
                    : !restaurantResponding
                    ? 'Restaurant indisponible'
                    : 'Voir mon panier'}
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[15px] font-extrabold tabular-nums">
                <span>{formatFcfa(cartSubtotal)}</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navigation basse sobre à 3 entrées */}
      <nav
        aria-label="Navigation client"
        className="fixed bottom-0 left-0 right-0 z-40 h-[68px] border-t border-[var(--border-subtle)] bg-[var(--surface-card)]/96 backdrop-blur-md"
      >
        <div className="mx-auto grid h-full max-w-2xl grid-cols-3">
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
                label: 'Historique',
                icon: History,
                badge: unreadNotifs > 0 ? unreadNotifs : undefined,
              },
            ] as { id: ClientTab; label: string; icon: React.ElementType; badge?: number }[]
          ).map(({ id, label, icon: Icon, badge }) => {
            const active =
              (label === 'Menu' && tab === 'menu') ||
              (label === 'Ma commande' && (tab === 'checkout' || tab === 'tracking')) ||
              (label === 'Historique' && tab === 'history');
            return (
              <button
                key={label}
                type="button"
                onClick={() => setTab(id)}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[12px] font-semibold transition-colors ${
                  active ? '' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                style={active ? { color: brand } : undefined}
              >
                {active && (
                  <span className="pointer-events-none absolute inset-x-0 top-0 flex justify-center">
                    <motion.span
                      initial={{ scaleX: 0.45, opacity: 0 }}
                      animate={{ scaleX: 1, opacity: 1 }}
                      transition={{ duration: 0.16, ease: 'easeOut' }}
                      className="h-[3px] w-12 rounded-b-full"
                      style={{ backgroundColor: brand }}
                    />
                  </span>
                )}
                <span className="relative inline-flex items-center justify-center">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {badge != null && (
                    <span
                      className="absolute -right-2.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-1 text-[10.5px] font-bold leading-none text-white tabular-nums"
                      style={{ backgroundColor: brand }}
                    >
                      {badge}
                    </span>
                  )}
                </span>
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Fiche produit détaillée */}
      <ProductDetailSheet
        product={detailProduct}
        categoryName={
          detailProduct
            ? activeCategories.find((c) => c.id === detailProduct.categoryId)?.name
            : undefined
        }
        initialQty={
          detailProduct
            ? cart.find((l) => l.productId === detailProduct.id)?.quantity ?? 1
            : 1
        }
        inCart={
          detailProduct
            ? Boolean(cart.find((l) => l.productId === detailProduct.id))
            : false
        }
        initialNote={
          detailProduct
            ? cart.find((l) => l.productId === detailProduct.id)?.note ?? ''
            : ''
        }
        available={
          detailProduct
            ? getProductAvailability(detailProduct, db.stockMovements, db.orders).isAvailable
            : false
        }
        maxStock={
          detailProduct && detailProduct.trackStock
            ? getProductAvailability(detailProduct, db.stockMovements, db.orders).availableStock
            : null
        }
        canOrder={canOrder}
        primaryColor={brand}
        onConfirm={confirmFromSheet}
        onClose={() => setDetailProduct(null)}
      />

      <ClientSettingsModal
        open={settingsOpen}
        restaurant={db.restaurant}
        customer={customer}
        deviceId={deviceId}
        primaryColor={brand}
        onOpenGuidance={
          hasRestaurantLocation
            ? () => {
                setSettingsOpen(false);
                setGuidanceOpen(true);
              }
            : undefined
        }
        onOpenLegal={(nextTab) => {
          setSettingsOpen(false);
          setLegalTab(nextTab);
          setLegalOpen(true);
        }}
        onDeleteMyData={() => {
          setCustomer(null);
          saveClientProfile(null);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <RestaurantGuidanceModal
        open={guidanceOpen}
        restaurant={db.restaurant}
        primaryColor={brand}
        onClose={() => setGuidanceOpen(false)}
      />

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
