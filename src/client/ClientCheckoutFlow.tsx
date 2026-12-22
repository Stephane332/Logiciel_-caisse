import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Check,
  Clock,
  Copy,
  LocateFixed,
  Phone,
  ShoppingBag,
  Smartphone,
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
import { buildOrangeMoneyUssd } from '../core/ussd';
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
    const d = new Date(getEarliestPickupIso(new Date().toISOString(), mins + 5));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [deliveryDesc, setDeliveryDesc] = useState('');
  const [deliveryLat, setDeliveryLat] = useState<number | undefined>(undefined);
  const [deliveryLng, setDeliveryLng] = useState<number | undefined>(undefined);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(customer?.name || '');
  const [phoneInput, setPhoneInput] = useState(customer?.phone || '');
  const [applyCredit, setApplyCredit] = useState(true);
  const [payMethod, setPayMethod] = useState<'orange_money' | 'sur_place'>('orange_money');
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serverNowIso = new Date().toISOString();
  const prepMinutes = computeDisplayedPrepMinutes(orderType, cart, db.restaurant);
  const subtotal = computeSubtotal(cart);
  const deliveryFee = orderType === 'livraison' ? db.restaurant.deliveryFee : 0;
  const creditAvailable = computeCustomerCreditBalance(db.credits, deviceId);
  const creditToApply = applyCredit ? Math.min(creditAvailable, subtotal + deliveryFee) : 0;
  const total = computeOrderTotal(subtotal, deliveryFee, creditToApply);

  const pendingOrdersCount = db.orders.filter(
    (o) =>
      o.customerDeviceId === deviceId &&
      (o.status === 'en_attente_paiement' || o.status === 'en_attente' || o.status === 'acceptee')
  ).length;

  const prepayment = evaluatePrepaymentRequirement(
    cart,
    orderType,
    db.restaurant,
    pendingOrdersCount,
    creditToApply
  );
  const effectivePayMethod = prepayment.allowPayOnSite ? payMethod : 'orange_money';
  const amountForUssd = prepayment.required ? prepayment.requiredAmount : total;
  const ussd = buildOrangeMoneyUssd(db.restaurant, amountForUssd);
  const priceChanges = detectPriceChanges(cart, db.products);

  const buildPickupIsoFromHHMM = (hhmm: string): string => {
    const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10) || 0);
    const d = new Date();
    d.setHours(h, m, 0, 0);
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
        setGpsNotice('Position refusée. Indiquez un repère précis ci-dessous (ex. derrière la pharmacie portail bleu).');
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
        setError('Décrivez le lieu de livraison pour le livreur (ex. derrière la pharmacie portail bleu).');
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
      createdAt: customer?.createdAt || new Date().toISOString(),
    };
    onSaveCustomer(profile);
    setStep('payment');
  };

  const handleConfirm = () => {
    setError(null);
    if (priceChanges.length > 0) {
      setError('Certains prix ont changé depuis l’ajout au panier. Mettez à jour le panier avant de valider.');
      return;
    }
    const finalProfile: CustomerProfile = customer || {
      deviceId,
      name: nameInput.trim() || 'Client',
      phone: phoneInput.trim() || '70 00 00 00',
      createdAt: new Date().toISOString(),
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

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-24">
      <button
        type="button"
        onClick={handleBack}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3.5 text-sm font-semibold text-[#1F1B16] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Retour</span>
      </button>

      {error && <InlineAlert tone="danger" title={error} />}

      {pendingOrdersCount > 0 && step === 'mode' && (
        <InlineAlert
          tone="warning"
          title={`Vous avez déjà ${pendingOrdersCount} commande(s) en attente`}
          description="Vérifiez son statut dans l’onglet Suivi avant d’en passer une nouvelle."
        />
      )}

      {/* Écran Choix du mode */}
      {step === 'mode' && (
        <div className="space-y-4">
          <h2 className="text-2xl font-bold text-balance text-[#1F1B16] dark:text-[#F5F1EB]">
            Comment souhaitez-vous recevoir votre commande ?
          </h2>
          <div className="grid gap-3">
            <button
              type="button"
              onClick={() => selectMode('a_emporter')}
              className="flex min-h-[88px] items-center gap-4 rounded-2xl border border-[#E6DFD5] bg-white p-5 text-left transition hover:border-[#E8590C] dark:border-[#3A3228] dark:bg-[#231F19]"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E8590C]/12 text-[#E8590C]">
                <ShoppingBag className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">À emporter</p>
                <p className="text-sm text-[#6B645C] dark:text-[#B8AFA5]">
                  Choisissez l’heure de retrait · prêt en{' '}
                  {`${computeDisplayedPrepMinutes('a_emporter', cart, db.restaurant)}\u00A0min\u00A0env.`}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectMode('livraison')}
              className="flex min-h-[88px] items-center gap-4 rounded-2xl border border-[#E6DFD5] bg-white p-5 text-left transition hover:border-[#E8590C] dark:border-[#3A3228] dark:bg-[#231F19]"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E8590C]/12 text-[#E8590C]">
                <Bike className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">Livraison</p>
                <p className="text-sm text-[#6B645C] dark:text-[#B8AFA5]">
                  {formatFcfa(db.restaurant.deliveryFee)} · estimée en{' '}
                  {computeDisplayedPrepMinutes('livraison', cart, db.restaurant)} min
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectMode('sur_place')}
              className="flex min-h-[88px] items-center gap-4 rounded-2xl border border-[#E6DFD5] bg-white p-5 text-left transition hover:border-[#E8590C] dark:border-[#3A3228] dark:bg-[#231F19]"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E8590C]/12 text-[#E8590C]">
                <Utensils className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <p className="text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">Sur place</p>
                <p className="text-sm text-[#6B645C] dark:text-[#B8AFA5]">
                  Dégustation au restaurant, sans attente horaire.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Écran À emporter / Livraison */}
      {step === 'details' && orderType === 'a_emporter' && (
        <div className="space-y-4 rounded-2xl border border-[#E6DFD5] bg-white p-6 dark:border-[#3A3228] dark:bg-[#231F19]">
          <h2 className="text-xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
            Heure de retrait
          </h2>
          <p className="flex items-center gap-2 text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            <Clock className="h-4 w-4" aria-hidden="true" />
            <span>
              Temps de préparation estimé : <strong className="font-mono-num">{prepMinutes} min</strong>
              {db.restaurant.surgeMode ? ' (mode affluence actif)' : ''}
            </span>
          </p>
          <div>
            <label htmlFor="pickup-time-input" className="mb-1.5 block text-sm font-medium">
              Choisissez votre heure de passage
            </label>
            <input
              id="pickup-time-input"
              type="time"
              value={pickupLocal}
              onChange={(e) => setPickupLocal(e.target.value)}
              className="min-h-[52px] w-full rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 font-mono-num text-xl font-bold dark:border-[#3A3228] dark:bg-[#2D271F]"
            />
          </div>
          <InlineAlert
            tone="warning"
            title="Règle de retrait"
            description={`Votre commande est réservée fermement jusqu’à votre heure + ${db.restaurant.firmReservationGraceMinutes} min. Sans retrait dans le délai (${db.restaurant.cancelDelayMinutes} min), elle pourra être annulée et revendue.`}
          />
          <button
            type="button"
            onClick={proceedFromDetails}
            className="min-h-[56px] w-full rounded-xl text-base font-bold text-white"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
          >
            Continuer
          </button>
        </div>
      )}

      {step === 'details' && orderType === 'livraison' && (
        <div className="space-y-4 rounded-2xl border border-[#E6DFD5] bg-white p-6 dark:border-[#3A3228] dark:bg-[#231F19]">
          <h2 className="text-xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
            Où livrer votre commande ?
          </h2>
          <p className="text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            Frais de livraison : <strong className="font-mono-num">{formatFcfa(deliveryFee)}</strong> · Temps estimé : <strong className="font-mono-num">{prepMinutes} min</strong>.
          </p>

          <button
            type="button"
            onClick={requestGps}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 text-sm font-semibold text-[#1F1B16] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:bg-[#2D271F] dark:text-[#F5F1EB]"
          >
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            <span>
              {deliveryLat != null
                ? `Position enregistrée (${deliveryLat}, ${deliveryLng})`
                : 'Envoyer ma position GPS'}
            </span>
          </button>
          {gpsNotice && (
            <p className="text-xs font-medium text-[#6B645C] dark:text-[#B8AFA5]">{gpsNotice}</p>
          )}

          <div>
            <label htmlFor="delivery-desc" className="mb-1.5 block text-sm font-medium">
              Description précise du lieu (obligatoire)
            </label>
            <textarea
              id="delivery-desc"
              rows={3}
              value={deliveryDesc}
              onChange={(e) => setDeliveryDesc(e.target.value)}
              placeholder="Ex. Derrière la pharmacie, portail bleu en face du kiosque"
              className="w-full rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 text-sm dark:border-[#3A3228] dark:bg-[#2D271F]"
            />
          </div>
          <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
            Confidentialité : votre position GPS et votre téléphone sont utilisés uniquement pour cette livraison.{' '}
            {onOpenPrivacy && (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="font-semibold underline hover:text-[#1F1B16] dark:hover:text-[#F5F1EB]"
              >
                Politique de confidentialité
              </button>
            )}
          </p>
          <button
            type="button"
            onClick={proceedFromDetails}
            className="min-h-[56px] w-full rounded-xl text-base font-bold text-white"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
          >
            Continuer
          </button>
        </div>
      )}

      {/* Écran Identification légère (seulement au moment de commander) */}
      {step === 'identity' && (
        <form
          onSubmit={proceedFromIdentity}
          className="space-y-4 rounded-2xl border border-[#E6DFD5] bg-white p-6 dark:border-[#3A3228] dark:bg-[#231F19]"
        >
          <h2 className="text-xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
            Vos coordonnées
          </h2>
          <p className="text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            Pas de mot de passe : juste votre nom et votre numéro pour suivre la commande.
          </p>
          <div>
            <label htmlFor="client-name" className="mb-1.5 block text-sm font-medium">
              Nom complet
            </label>
            <input
              id="client-name"
              type="text"
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Ex. Salif Diallo"
              className="min-h-[50px] w-full rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 text-base dark:border-[#3A3228] dark:bg-[#2D271F]"
            />
          </div>
          <div>
            <label htmlFor="client-phone" className="mb-1.5 block text-sm font-medium">
              Téléphone (Burkina Faso)
            </label>
            <input
              id="client-phone"
              type="tel"
              required
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="Ex. 70 45 12 89"
              className="min-h-[50px] w-full rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 font-mono-num text-base dark:border-[#3A3228] dark:bg-[#2D271F]"
            />
          </div>
          <button
            type="submit"
            className="min-h-[56px] w-full rounded-xl text-base font-bold text-white"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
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
                  className="min-h-[38px] rounded-lg bg-[#1F1B16] px-3 text-xs font-bold text-white"
                >
                  Actualiser les prix
                </button>
              }
            />
          )}

          <div className="rounded-2xl border border-[#E6DFD5] bg-white p-5 space-y-3 dark:border-[#3A3228] dark:bg-[#231F19]">
            <h2 className="text-xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
              Récapitulatif et paiement
            </h2>
            <div className="divide-y divide-[#E6DFD5] text-sm dark:divide-[#3A3228]">
              {cart.map((l) => (
                <div key={l.id} className="flex justify-between py-2">
                  <span>
                    <strong className="font-mono-num">{l.quantity}x</strong> {l.productName}
                  </span>
                  <span className="font-mono-num font-semibold">
                    {formatFcfa(l.unitPrice * l.quantity)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between py-2 text-[#6B645C] dark:text-[#B8AFA5]">
                <span>Sous-total</span>
                <span className="font-mono-num">{formatFcfa(subtotal)}</span>
              </div>
              {deliveryFee > 0 && (
                <div className="flex justify-between py-2 text-[#6B645C] dark:text-[#B8AFA5]">
                  <span>Frais de livraison</span>
                  <span className="font-mono-num">{formatFcfa(deliveryFee)}</span>
                </div>
              )}
              {creditAvailable > 0 && (
                <label className="flex items-center justify-between py-2 text-[#1F6F2E] dark:text-[#7DE090]">
                  <span className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={applyCredit}
                      onChange={(e) => setApplyCredit(e.target.checked)}
                    />
                    <span>Utiliser mon avoir ({formatFcfa(creditAvailable)})</span>
                  </span>
                  <span className="font-mono-num font-bold">
                    -{formatFcfa(creditToApply)}
                  </span>
                </label>
              )}
              <div className="flex items-baseline justify-between pt-3 text-lg font-extrabold">
                <span>Total</span>
                <span className="font-mono-num text-2xl">{formatFcfa(total)}</span>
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

          {/* Mode de paiement : Payer sur place masqué si seuil actif */}
          <div className={`grid gap-2.5 ${prepayment.allowPayOnSite ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => setPayMethod('orange_money')}
              className={`flex min-h-[54px] items-center justify-center gap-2 rounded-xl border text-sm font-bold ${
                effectivePayMethod === 'orange_money'
                  ? 'border-[#E8590C] bg-[#E8590C] text-white'
                  : 'border-[#E6DFD5] bg-white text-[#1F1B16] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]'
              }`}
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              <span>Payer par Orange Money</span>
            </button>
            {prepayment.allowPayOnSite && (
              <button
                type="button"
                onClick={() => setPayMethod('sur_place')}
                className={`flex min-h-[54px] items-center justify-center gap-2 rounded-xl border text-sm font-bold ${
                  effectivePayMethod === 'sur_place'
                    ? 'border-[#1F1B16] bg-[#1F1B16] text-white dark:border-[#F5F1EB] dark:bg-[#F5F1EB] dark:text-[#1F1B16]'
                    : 'border-[#E6DFD5] bg-white text-[#1F1B16] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]'
                }`}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{orderType === 'livraison' ? 'Payer à la livraison' : 'Payer sur place'}</span>
              </button>
            )}
          </div>

          {effectivePayMethod === 'orange_money' && total > 0 && (
            <div className="space-y-3 rounded-2xl border border-[#E6DFD5] bg-white p-5 dark:border-[#3A3228] dark:bg-[#231F19]">
              <p className="text-sm font-semibold text-[#1F1B16] dark:text-[#F5F1EB]">
                Code USSD prérempli ({formatFcfa(amountForUssd)})
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-3 dark:border-[#3A3228] dark:bg-[#17140F]">
                <code className="font-mono-num text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                  {ussd.code}
                </code>
                <button
                  type="button"
                  onClick={copyUssd}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E6DFD5] bg-white px-3 text-xs font-semibold dark:border-[#3A3228] dark:bg-[#231F19]"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copiedCode ? 'Copié' : 'Copier'}</span>
                </button>
              </div>
              <a
                href={ussd.telUri}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#E8590C] bg-[#E8590C]/10 px-4 text-sm font-bold text-[#B84308] dark:text-[#FFB085]"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                <span>Composer le code Orange Money</span>
              </a>
              <p className="flex items-start gap-2 text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59F00]" aria-hidden="true" />
                <span>
                  L’application ne demande jamais votre code secret. La caissière confirmera dès réception du SMS. En cas de non-retrait, aucun remboursement n’est effectué : le montant payé devient un avoir sur votre compte.
                </span>
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={priceChanges.length > 0}
            onClick={handleConfirm}
            className="flex min-h-[56px] w-full items-center justify-center rounded-xl text-base font-bold text-white transition active:scale-[0.98] disabled:opacity-45"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
          >
            {effectivePayMethod === 'orange_money' && total > 0
              ? 'Envoyer ma commande (après USSD)'
              : 'Valider ma commande'}
          </button>
        </div>
      )}
    </div>
  );
};
