import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Check,
  Clock,
  Copy,
  LocateFixed,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Smartphone,
  Trash2,
  Utensils,
} from 'lucide-react';
import { computeOrderTotal, computeSubtotal, formatFcfa } from '../core/money';
import {
  computeCustomerCreditBalance,
  computeDisplayedPrepMinutes,
  detectPriceChanges,
  evaluatePrepaymentRequirement,
  getEarliestPickupIso,
  isPickupTimeValid,
  validateBurkinaPhone,
} from '../core/orders';
import { getProductAvailability } from '../core/stock';
import { buildOrangeMoneyUssd } from '../core/ussd';
import { getServerNowIso } from '../services/clock';
import type {
  AppDatabase,
  CustomerProfile,
  OrderLineSnapshot,
  OrderType,
} from '../core/types';
import { InlineAlert } from '../components/StatusLabel';

interface ClientCheckoutFlowProps {
  db: AppDatabase;
  cart: OrderLineSnapshot[];
  customer: CustomerProfile | null;
  deviceId: string;
  onChangeQty: (productId: string, delta: number) => void;
  onUpdateLineNote: (productId: string, note: string) => void;
  onSyncCartPrices: () => void;
  onSaveCustomer: (profile: CustomerProfile) => void;
  onSubmitOrder: (payload: {
    type: OrderType;
    customer: CustomerProfile;
    pickupTimeIso?: string;
    deliveryDescription?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    applyCredit: boolean;
    requiresPrepayment: boolean;
    requiredAmount: number;
    payViaOrangeMoney: boolean;
  }) => void;
  onBackToMenu: () => void;
  onOpenPrivacy?: () => void;
}

type CheckoutStep = 'mode' | 'details' | 'identity' | 'payment';

export const ClientCheckoutFlow: React.FC<ClientCheckoutFlowProps> = ({
  db,
  cart,
  customer,
  deviceId,
  onChangeQty,
  onUpdateLineNote,
  onSyncCartPrices,
  onSaveCustomer,
  onSubmitOrder,
  onBackToMenu,
  onOpenPrivacy,
}) => {
  const [step, setStep] = useState<CheckoutStep>('mode');
  const [orderType, setOrderType] = useState<OrderType>('a_emporter');
  const [pickupLocal, setPickupLocal] = useState<string>(() => {
    const mins =
      computeDisplayedPrepMinutes('a_emporter', cart, db.restaurant) ?? 15;
    const d = new Date(getEarliestPickupIso(getServerNowIso(), mins + 5));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [deliveryDesc, setDeliveryDesc] = useState('');
  const [deliveryLat, setDeliveryLat] = useState<number | undefined>(undefined);
  const [deliveryLng, setDeliveryLng] = useState<number | undefined>(undefined);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(customer?.name || '');
  const [phoneInput, setPhoneInput] = useState(customer?.phone || '');
  const [payMethod, setPayMethod] = useState<'orange_money' | 'sur_place'>('orange_money');
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const brand = db.restaurant.primaryColor || 'var(--brand)';
  const serverNowIso = getServerNowIso();
  const prepMinutes = computeDisplayedPrepMinutes(orderType, cart, db.restaurant);
  const subtotal = computeSubtotal(cart);
  const deliveryFee = orderType === 'livraison' ? db.restaurant.deliveryFee : 0;
  const creditAvailable = computeCustomerCreditBalance(db.credits, deviceId);
  // Pour les commandes en ligne, la déduction d'avoir est validée au comptoir par sécurité
  // afin que le montant reçu en caisse corresponde exactement au total affiché côté client.
  const creditToApply = 0;
  const total = computeOrderTotal(subtotal, deliveryFee, creditToApply);

  const pendingOrdersCount = db.orders.filter(
    (o) =>
      o.customerDeviceId === deviceId &&
      (o.status === 'en_attente_paiement' || o.status === 'en_attente' || o.status === 'acceptee')
  ).length;

  const unavailableItems = cart.filter((line) => {
    const prod = db.products.find((p) => p.id === line.productId && p.active && !p.deleted);
    if (!prod) return true;
    const avail = getProductAvailability(prod, db.stockMovements, db.orders);
    if (!avail.isAvailable) return true;
    if (prod.trackStock && line.quantity > avail.availableStock) return true;
    return false;
  });

  const prepayment = evaluatePrepaymentRequirement(
    cart,
    orderType,
    db.restaurant,
    pendingOrdersCount,
    creditToApply
  );
  const effectivePayMethod =
    total === 0 ? 'sur_place' : prepayment.allowPayOnSite ? payMethod : 'orange_money';
  const amountForUssd = prepayment.required ? prepayment.requiredAmount : total;
  const ussd = buildOrangeMoneyUssd(db.restaurant, amountForUssd);
  const priceChanges = detectPriceChanges(cart, db.products);

  const buildPickupIsoFromHHMM = (hhmm: string): string => {
    const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10) || 0);
    const nowMs = new Date(getServerNowIso()).getTime();
    const d = new Date(nowMs);
    d.setHours(h, m, 0, 0);
    // Passage minuit (ex. à 23:50 on choisit 00:15 -> lendemain)
    if (d.getTime() < nowMs - 12 * 60 * 60_000) {
      d.setDate(d.getDate() + 1);
    }
    return d.toISOString();
  };

  const requestGps = () => {
    setGpsNotice(null);
    if (!navigator.geolocation) {
      setGpsNotice('Position GPS indisponible sur cet appareil. Décrivez bien le repère.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDeliveryLat(Number(pos.coords.latitude.toFixed(6)));
        setDeliveryLng(Number(pos.coords.longitude.toFixed(6)));
        setGpsNotice('Position GPS enregistrée avec succès.');
      },
      () => {
        setGpsNotice('Position refusée. Indiquez un repère précis ci-dessous (ex. derrière la pharmacie, portail bleu).');
      },
      { timeout: 8000 }
    );
  };

  const selectMode = (mode: OrderType) => {
    setOrderType(mode);
    setError(null);
    if (mode === 'sur_place') {
      setStep(customer ? 'payment' : 'identity');
    } else {
      setStep('details');
    }
  };

  const proceedFromDetails = () => {
    setError(null);
    if (orderType === 'a_emporter') {
      const chosenIso = buildPickupIsoFromHHMM(pickupLocal);
      const minPrep = prepMinutes ?? 10;
      if (!isPickupTimeValid(chosenIso, serverNowIso, minPrep)) {
        setError(`Heure trop proche : prévoyez au moins ${minPrep} minutes de préparation.`);
        return;
      }
    } else if (orderType === 'livraison') {
      if (!deliveryDesc.trim()) {
        setError('Décrivez le lieu de livraison pour le livreur (ex. derrière la pharmacie, portail bleu).');
        return;
      }
    }
    setStep(customer ? 'payment' : 'identity');
  };

  const proceedFromIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nameInput.trim()) {
      setError('Saisissez votre nom.');
      return;
    }
    if (!validateBurkinaPhone(phoneInput)) {
      setError('Numéro invalide. Utilisez un numéro Burkina Faso à 8 chiffres (ex. 70 45 12 89).');
      return;
    }
    const profile: CustomerProfile = {
      deviceId,
      name: nameInput.trim(),
      phone: phoneInput.trim(),
      createdAt: customer?.createdAt || getServerNowIso(),
    };
    onSaveCustomer(profile);
    setStep('payment');
  };

  const handleConfirm = () => {
    if (submitting) return;
    setError(null);
    if (unavailableItems.length > 0) {
      setError('Retirez les plats devenus indisponibles avant de valider votre commande.');
      return;
    }
    if (priceChanges.length > 0) {
      setError('Certains prix ont changé depuis l’ajout au panier. Actualisez les prix avant de valider.');
      return;
    }
    setSubmitting(true);
    const finalProfile: CustomerProfile = customer || {
      deviceId,
      name: nameInput.trim() || 'Client',
      phone: phoneInput.trim() || '70 00 00 00',
      createdAt: getServerNowIso(),
    };
    onSubmitOrder({
      type: orderType,
      customer: finalProfile,
      pickupTimeIso: orderType === 'a_emporter' ? buildPickupIsoFromHHMM(pickupLocal) : undefined,
      deliveryDescription: orderType === 'livraison' ? deliveryDesc.trim() : undefined,
      deliveryLat,
      deliveryLng,
      applyCredit: creditToApply > 0,
      requiresPrepayment: prepayment.required,
      requiredAmount: prepayment.requiredAmount,
      payViaOrangeMoney: effectivePayMethod === 'orange_money',
    });
  };

  const handleBack = () => {
    setError(null);
    if (step === 'mode') onBackToMenu();
    else if (step === 'details') setStep('mode');
    else if (step === 'identity') setStep(orderType === 'sur_place' ? 'mode' : 'details');
    else if (step === 'payment') setStep(customer ? (orderType === 'sur_place' ? 'mode' : 'details') : 'identity');
  };

  const copyUssd = async () => {
    try {
      await navigator.clipboard.writeText(ussd.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore
    }
  };

  const stepLabel =
    step === 'mode'
      ? 'Étape 1 sur 3 · Panier & mode'
      : step === 'details' || step === 'identity'
      ? 'Étape 2 sur 3 · Coordonnées'
      : 'Étape 3 sur 3 · Paiement';

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Retour</span>
        </button>
        <span className="font-mono-num text-[13px] font-semibold text-[var(--text-secondary)]">
          {stepLabel}
        </span>
      </div>

      {error && <InlineAlert tone="danger" title={error} />}

      {unavailableItems.length > 0 && (
        <InlineAlert
          tone="danger"
          title="Un plat de votre panier n’est plus disponible"
          description={`${unavailableItems.map((i) => i.productName).join(', ')} — retirez-le pour continuer.`}
        />
      )}

      {pendingOrdersCount > 0 && step === 'mode' && (
        <InlineAlert
          tone="warning"
          title={`Vous avez déjà ${pendingOrdersCount} commande(s) en attente`}
          description="Vérifiez son statut dans « Mes commandes » avant d’en passer une nouvelle."
        />
      )}

      {/* Écran Choix du mode + édition rapide du panier */}
      {step === 'mode' && (
        <div className="space-y-5">
          {/* Articles modifiables avec champ Une précision ? */}
          <section className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card sm:p-5">
            <h2 className="font-display text-[20px] font-bold tracking-tight text-[var(--text-primary)]">
              Votre panier ({cart.reduce((s, l) => s + l.quantity, 0)})
            </h2>
            <div className="divide-y divide-[var(--border-subtle)]">
              {cart.map((l) => {
                const isOut = unavailableItems.some((u) => u.productId === l.productId);
                return (
                  <div key={l.id} className="space-y-2 py-3 first:pt-1 last:pb-1">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className={`truncate text-[16px] font-bold ${
                            isOut
                              ? 'text-[var(--status-danger)] line-through'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {l.productName}
                        </p>
                        <p className="font-mono-num text-[14px] font-semibold text-[var(--text-secondary)]">
                          {formatFcfa(l.unitPrice * l.quantity)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Retirer un ${l.productName}`}
                          onClick={() => onChangeQty(l.productId, -1)}
                          className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                        >
                          {l.quantity <= 1 ? (
                            <Trash2 className="h-4 w-4 text-[var(--status-danger)]" aria-hidden="true" />
                          ) : (
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <span className="w-7 text-center font-mono-num text-[16px] font-bold">
                          {l.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={
                            isOut ||
                            (() => {
                              const p = db.products.find((x) => x.id === l.productId);
                              if (!p?.trackStock) return false;
                              return (
                                l.quantity >=
                                getProductAvailability(p, db.stockMovements, db.orders)
                                  .availableStock
                              );
                            })()
                          }
                          aria-label={`Ajouter un ${l.productName}`}
                          onClick={() => onChangeQty(l.productId, 1)}
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-white disabled:opacity-40"
                          style={{ backgroundColor: brand }}
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      maxLength={120}
                      value={l.note || ''}
                      onChange={(e) => onUpdateLineNote(l.productId, e.target.value)}
                      placeholder="Une précision ? (ex. sans oignon, sauce à part)"
                      aria-label={`Précision pour ${l.productName}`}
                      className="min-h-[42px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <h2 className="text-[22px] font-extrabold leading-tight text-[var(--text-primary)]">
            Comment souhaitez-vous recevoir votre commande ?
          </h2>
          <div className="grid gap-3">
            <button
              type="button"
              onClick={() => selectMode('a_emporter')}
              className="flex min-h-[84px] items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-left shadow-card transition-colors hover:border-[var(--brand)] sm:p-5"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <ShoppingBag className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-[16px] font-bold text-[var(--text-primary)]">À emporter</p>
                <p className="text-[14px] text-[var(--text-secondary)]">
                  Choisissez l’heure de retrait · prêt en{' '}
                  {`${computeDisplayedPrepMinutes('a_emporter', cart, db.restaurant)}\u00A0min\u00A0env.`}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectMode('livraison')}
              className="flex min-h-[84px] items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-left shadow-card transition-colors hover:border-[var(--brand)] sm:p-5"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <Bike className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-[16px] font-bold text-[var(--text-primary)]">Livraison</p>
                <p className="text-[14px] text-[var(--text-secondary)]">
                  {formatFcfa(db.restaurant.deliveryFee)} · estimée en{' '}
                  {computeDisplayedPrepMinutes('livraison', cart, db.restaurant)} min
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectMode('sur_place')}
              className="flex min-h-[84px] items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-left shadow-card transition-colors hover:border-[var(--brand)] sm:p-5"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <Utensils className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-[16px] font-bold text-[var(--text-primary)]">Sur place</p>
                <p className="text-[14px] text-[var(--text-secondary)]">
                  Dégustation au restaurant, sans horaire à choisir.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Écran À emporter */}
      {step === 'details' && orderType === 'a_emporter' && (
        <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card sm:p-6">
          <h2 className="text-[20px] font-extrabold text-[var(--text-primary)]">
            Heure de retrait
          </h2>
          <p className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Temps de préparation estimé :{' '}
              <strong className="font-mono-num text-[var(--text-primary)]">{prepMinutes} min</strong>
              {db.restaurant.surgeMode ? ' (mode affluence actif)' : ''}
            </span>
          </p>
          <div>
            <label
              htmlFor="pickup-time-input"
              className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Choisissez votre heure de passage
            </label>
            <input
              id="pickup-time-input"
              type="time"
              value={pickupLocal}
              onChange={(e) => setPickupLocal(e.target.value)}
              className="min-h-[52px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-[20px] font-bold text-[var(--text-primary)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <InlineAlert
            tone="warning"
            title={`Sans retrait dans les ${db.restaurant.cancelDelayMinutes} min qui suivent, votre commande sera annulée et vendue à quelqu’un d’autre.`}
          />
          <button
            type="button"
            onClick={proceedFromDetails}
            className="min-h-[56px] w-full rounded-xl text-[16px] font-bold text-white"
            style={{ backgroundColor: brand }}
          >
            Continuer
          </button>
        </div>
      )}

      {/* Écran Livraison */}
      {step === 'details' && orderType === 'livraison' && (
        <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card sm:p-6">
          <h2 className="text-[20px] font-extrabold text-[var(--text-primary)]">
            Où livrer votre commande ?
          </h2>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Frais de livraison :{' '}
            <strong className="font-mono-num text-[var(--text-primary)]">{formatFcfa(deliveryFee)}</strong>{' '}
            · Temps estimé :{' '}
            <strong className="font-mono-num text-[var(--text-primary)]">{prepMinutes} min</strong>.
          </p>

          <button
            type="button"
            onClick={requestGps}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
          >
            <LocateFixed className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {deliveryLat != null
                ? `Position enregistrée (${deliveryLat}, ${deliveryLng})`
                : 'Envoyer ma position GPS'}
            </span>
          </button>
          {gpsNotice && (
            <p className="text-[14px] font-medium text-[var(--text-secondary)]">{gpsNotice}</p>
          )}

          <div>
            <label
              htmlFor="delivery-desc"
              className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Description précise du lieu (obligatoire)
            </label>
            <textarea
              id="delivery-desc"
              rows={3}
              value={deliveryDesc}
              onChange={(e) => setDeliveryDesc(e.target.value)}
              placeholder="Ex. Derrière la pharmacie, portail bleu en face du kiosque"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Confidentialité : votre position GPS et votre téléphone sont utilisés uniquement pour cette livraison.{' '}
            {onOpenPrivacy && (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="font-semibold text-[var(--text-primary)] underline"
              >
                Politique de confidentialité
              </button>
            )}
          </p>
          <button
            type="button"
            onClick={proceedFromDetails}
            className="min-h-[56px] w-full rounded-xl text-[16px] font-bold text-white"
            style={{ backgroundColor: brand }}
          >
            Continuer
          </button>
        </div>
      )}

      {/* Écran Identification légère */}
      {step === 'identity' && (
        <form
          onSubmit={proceedFromIdentity}
          className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card sm:p-6"
        >
          <h2 className="text-[20px] font-extrabold text-[var(--text-primary)]">
            Vos coordonnées
          </h2>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Pas de mot de passe : juste votre nom et votre numéro pour vous prévenir quand votre commande est prête.
          </p>
          <div>
            <label
              htmlFor="client-name"
              className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Nom complet
            </label>
            <input
              id="client-name"
              type="text"
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Ex. Salif Diallo"
              className="min-h-[50px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="client-phone"
              className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Téléphone (Burkina Faso)
            </label>
            <input
              id="client-phone"
              type="tel"
              required
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="Ex. 70 45 12 89"
              className="min-h-[50px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="min-h-[56px] w-full rounded-xl text-[16px] font-bold text-white"
            style={{ backgroundColor: brand }}
          >
            Voir le récapitulatif et payer
          </button>
        </form>
      )}

      {/* Écran Panier et paiement */}
      {step === 'payment' && (
        <div className="space-y-4">
          {priceChanges.length > 0 && (
            <InlineAlert
              tone="warning"
              title="Prix mis à jour depuis l’ajout au panier"
              description={priceChanges
                .map((c) => `${c.productName} : ${formatFcfa(c.oldPrice)} → ${formatFcfa(c.newPrice)}`)
                .join(' · ')}
              action={
                <button
                  type="button"
                  onClick={onSyncCartPrices}
                  className="min-h-[40px] rounded-xl bg-[var(--text-primary)] px-3.5 text-[14px] font-bold text-[var(--ink-inverse)]"
                >
                  Actualiser les prix
                </button>
              }
            />
          )}

          <div className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
            <h2 className="font-display text-[21px] font-bold tracking-tight text-[var(--text-primary)]">
              Récapitulatif et paiement
            </h2>
            <div className="divide-y divide-[var(--border-subtle)] text-[14px]">
              {cart.map((l) => (
                <div key={l.id} className="flex justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <span className="text-[var(--text-primary)]">
                      <strong className="font-mono-num">{l.quantity}x</strong> {l.productName}
                    </span>
                    {l.note && (
                      <p className="text-[14px] italic text-[var(--text-secondary)]">
                        Note : {l.note}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 font-mono-num font-semibold text-[var(--text-primary)]">
                    {formatFcfa(l.unitPrice * l.quantity)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between py-2.5 text-[var(--text-secondary)]">
                <span>Sous-total</span>
                <span className="font-mono-num">{formatFcfa(subtotal)}</span>
              </div>
              {deliveryFee > 0 && (
                <div className="flex justify-between py-2.5 text-[var(--text-secondary)]">
                  <span>Frais de livraison</span>
                  <span className="font-mono-num">{formatFcfa(deliveryFee)}</span>
                </div>
              )}
              {creditAvailable > 0 && (
                <div className="py-2.5 text-[13px] font-medium text-[var(--status-success)]">
                  Avoir disponible ({formatFcfa(creditAvailable)}) : présentez ce numéro au comptoir pour le faire déduire par la caisse.
                </div>
              )}
              <div className="flex items-baseline justify-between pt-3 text-[18px] font-extrabold text-[var(--text-primary)]">
                <span>Total</span>
                <span className="font-mono-num text-[24px]">{formatFcfa(total)}</span>
              </div>
            </div>
          </div>

          {prepayment.required && (
            <InlineAlert
              tone="warning"
              title="Paiement à l’avance requis"
              description={`${prepayment.reasons.join(' ')} Montant à payer via Orange Money : ${formatFcfa(prepayment.requiredAmount)}.`}
            />
          )}

          {/* Mode de paiement */}
          {total === 0 ? (
            <InlineAlert
              tone="success"
              title="Commande intégralement couverte par votre avoir"
              description="Aucun paiement supplémentaire n’est requis (0 FCFA à payer)."
            />
          ) : (
            <div className={`grid gap-2.5 ${prepayment.allowPayOnSite ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={() => setPayMethod('orange_money')}
                className={`flex min-h-[54px] items-center justify-center gap-2 rounded-xl border text-[14px] font-bold ${
                  effectivePayMethod === 'orange_money'
                    ? 'border-transparent text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)]'
                }`}
                style={effectivePayMethod === 'orange_money' ? { backgroundColor: brand } : undefined}
              >
                <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Payer par Orange Money</span>
              </button>
              {prepayment.allowPayOnSite && (
                <button
                  type="button"
                  onClick={() => setPayMethod('sur_place')}
                  className={`flex min-h-[54px] items-center justify-center gap-2 rounded-xl border text-[14px] font-bold transition ${
                    effectivePayMethod === 'sur_place'
                      ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{orderType === 'livraison' ? 'Payer à la livraison' : 'Payer sur place'}</span>
                </button>
              )}
            </div>
          )}

          {effectivePayMethod === 'orange_money' && total > 0 && (
            <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
              <p className="text-[14px] font-bold text-[var(--text-primary)]">
                Code Orange Money à composer ({formatFcfa(amountForUssd)})
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-3">
                <code className="font-mono-num text-[16px] font-bold text-[var(--text-primary)]">
                  {ussd.code}
                </code>
                <button
                  type="button"
                  onClick={copyUssd}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>{copiedCode ? 'Copié' : 'Copier'}</span>
                </button>
              </div>
              <a
                href={ussd.telUri}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--brand)] bg-[var(--brand-soft)] px-4 text-[14px] font-bold text-[var(--brand)]"
              >
                <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Composer le code Orange Money</span>
              </a>
              <p className="flex items-start gap-2 text-[14px] text-[var(--text-secondary)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" aria-hidden="true" />
                <span>
                  L’application ne demande jamais votre code secret. La caissière confirmera dès réception du SMS. En cas de non-retrait, aucun remboursement n’est effectué : le montant payé devient un avoir.
                </span>
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={submitting || priceChanges.length > 0 || unavailableItems.length > 0}
            onClick={handleConfirm}
            className="flex min-h-[56px] w-full items-center justify-center rounded-xl text-[16px] font-bold text-white transition active:scale-[0.98] disabled:opacity-45"
            style={{ backgroundColor: brand }}
          >
            {submitting
              ? 'Envoi en cours…'
              : effectivePayMethod === 'orange_money' && total > 0
              ? 'J’ai payé — Envoyer ma commande'
              : 'Valider ma commande'}
          </button>
        </div>
      )}
    </div>
  );
};
