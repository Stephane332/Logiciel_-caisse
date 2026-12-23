// Règles métier des commandes : numérotation, temps utiles, réservations,
// seuils de paiement à l'avance, mode affluence, vérification de prix et avoirs.

import { assertIntegerFcfa, computeSubtotal } from './money';
import type {
  CustomerCredit,
  Order,
  OrderLineSnapshot,
  OrderSource,
  OrderType,
  Product,
  RestaurantConfig,
} from './types';

export function formatTicketNumber(source: OrderSource, sequence: number): string {
  const padded = String(Math.max(1, Math.floor(sequence))).padStart(4, '0');
  return `${source}-${padded}`;
}

export function getTodayDayKey(referenceIso: string): string {
  return referenceIso.slice(0, 10);
}

// Temps affiché au client :
// - Sur place : aucun temps (null)
// - À emporter : temps du produit le plus long + mode affluence éventuel (jamais temps brut de cuisson)
// - Livraison : un seul temps estimé défini par le restaurant + mode affluence éventuel
export function computeDisplayedPrepMinutes(
  orderType: OrderType,
  lines: Pick<OrderLineSnapshot, 'prepMinutes'>[],
  config: Pick<RestaurantConfig, 'deliveryEstimatedMinutes' | 'surgeMode' | 'surgeExtraMinutes'>
): number | null {
  const extra = config.surgeMode ? Math.max(0, assertIntegerFcfa(config.surgeExtraMinutes)) : 0;
  if (orderType === 'sur_place') {
    return null;
  }
  if (orderType === 'livraison') {
    return Math.max(1, assertIntegerFcfa(config.deliveryEstimatedMinutes)) + extra;
  }
  // À emporter : panier mixte = temps du produit le plus long
  const maxItem = lines.reduce((max, l) => Math.max(max, Math.max(0, l.prepMinutes)), 0);
  const base = maxItem > 0 ? maxItem : 10;
  return base + extra;
}

export function getEarliestPickupIso(
  serverNowIso: string,
  prepMinutes: number
): string {
  const baseMs = new Date(serverNowIso).getTime();
  return new Date(baseMs + Math.max(1, prepMinutes) * 60_000).toISOString();
}

export function isPickupTimeValid(
  chosenIso: string,
  serverNowIso: string,
  prepMinutes: number
): boolean {
  const chosenMs = new Date(chosenIso).getTime();
  const earliestMs = new Date(getEarliestPickupIso(serverNowIso, prepMinutes)).getTime();
  if (!Number.isFinite(chosenMs) || !Number.isFinite(earliestMs)) return false;
  return chosenMs >= earliestMs - 30_000; // tolérance d'arrondi de 30s
}

export type ReservationPhase = 'none' | 'firm' | 'grace' | 'expired';

export function getReservationPhase(
  order: Pick<Order, 'type' | 'status' | 'pickupTimeIso'>,
  serverNowIso: string,
  config: Pick<RestaurantConfig, 'firmReservationGraceMinutes' | 'cancelDelayMinutes'>
): ReservationPhase {
  if (order.type !== 'a_emporter' || !order.pickupTimeIso) return 'none';
  if (order.status === 'remise' || order.status === 'annulee') return 'none';

  const nowMs = new Date(serverNowIso).getTime();
  const pickupMs = new Date(order.pickupTimeIso).getTime();
  const firmEndMs = pickupMs + config.firmReservationGraceMinutes * 60_000;
  const cancelEndMs = pickupMs + config.cancelDelayMinutes * 60_000;

  if (nowMs <= firmEndMs) return 'firm';
  if (nowMs <= cancelEndMs) return 'grace';
  return 'expired';
}

export function applyLateDelay(
  order: Order
): { ok: true; newPickupTimeIso: string } | { ok: false; reason: 'already_used' | 'no_pickup_time' | 'closed' } {
  if (order.status === 'annulee' || order.status === 'remise') {
    return { ok: false, reason: 'closed' };
  }
  if (!order.pickupTimeIso) {
    return { ok: false, reason: 'no_pickup_time' };
  }
  if (order.lateReported) {
    return { ok: false, reason: 'already_used' };
  }
  const nextMs = new Date(order.pickupTimeIso).getTime() + 10 * 60_000;
  return { ok: true, newPickupTimeIso: new Date(nextMs).toISOString() };
}

export function isPaymentPendingAlertOverdue(
  order: Pick<Order, 'status' | 'paymentRequestedAt' | 'createdAt'>,
  serverNowIso: string
): boolean {
  if (order.status !== 'en_attente_paiement') return false;
  const refIso = order.paymentRequestedAt || order.createdAt;
  const elapsedMs = new Date(serverNowIso).getTime() - new Date(refIso).getTime();
  return elapsedMs >= 5 * 60_000;
}

export function isRestaurantResponding(heartbeatAtIso: string, serverNowIso: string): boolean {
  const diffMs = new Date(serverNowIso).getTime() - new Date(heartbeatAtIso).getTime();
  return diffMs <= 2 * 60_000; // sans signal pendant 2 min -> commandes suspendues
}

export function isClockSkewDetected(localNowIso: string, serverNowIso: string): boolean {
  const diffMs = Math.abs(new Date(localNowIso).getTime() - new Date(serverNowIso).getTime());
  return diffMs > 5 * 60_000; // écart > 5 minutes
}

export function computeCustomerCreditBalance(
  credits: CustomerCredit[],
  customerDeviceId: string
): number {
  const sum = credits
    .filter((c) => c.customerDeviceId === customerDeviceId)
    .reduce((acc, c) => acc + assertIntegerFcfa(c.amountDelta), 0);
  return Math.max(0, sum);
}

export interface PrepaymentEvaluation {
  required: boolean;
  reasons: string[];
  requiredAmount: number;
  allowPayOnSite: boolean;
}

export function evaluatePrepaymentRequirement(
  lines: OrderLineSnapshot[],
  orderType: OrderType,
  config: RestaurantConfig,
  customerPendingOrdersCount: number,
  creditToApply = 0
): PrepaymentEvaluation {
  const reasons: string[] = [];
  const subtotal = computeSubtotal(lines);
  const deliveryFee = orderType === 'livraison' ? config.deliveryFee : 0;
  const totalAfterCredit = Math.max(0, subtotal + deliveryFee - creditToApply);
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);

  // Produits non revendables : paiement à l'avance ou acompte obligatoire
  if (lines.some((l) => !l.resellable)) {
    reasons.push('Votre panier contient un produit non revendable.');
  }
  if (config.thresholds.cartAmount.enabled && subtotal >= config.thresholds.cartAmount.value) {
    reasons.push(`Le montant atteint le seuil de prépaiement.`);
  }
  if (config.thresholds.itemCount.enabled && itemCount >= config.thresholds.itemCount.value) {
    reasons.push(`Le nombre d’articles (${itemCount}) atteint le seuil de prépaiement.`);
  }
  if (
    config.thresholds.pendingOrders.enabled &&
    customerPendingOrdersCount >= config.thresholds.pendingOrders.value
  ) {
    reasons.push(`Vous avez déjà ${customerPendingOrdersCount} commande(s) en attente.`);
  }

  const required = reasons.length > 0;
  if (!required) {
    return {
      required: false,
      reasons: [],
      requiredAmount: 0,
      allowPayOnSite: true,
    };
  }

  const requiredAmount =
    config.prepaymentMode === 'acompte'
      ? Math.max(100, Math.round((totalAfterCredit * Math.min(100, Math.max(10, config.depositPercent))) / 100))
      : totalAfterCredit;

  return {
    required: true,
    reasons,
    requiredAmount: Math.min(requiredAmount, totalAfterCredit),
    allowPayOnSite: false, // bouton Payer sur place masqué quand seuil actif
  };
}

export interface PriceChangeItem {
  productId: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
}

export function detectPriceChanges(
  cartLines: OrderLineSnapshot[],
  currentProducts: Product[]
): PriceChangeItem[] {
  const changes: PriceChangeItem[] = [];
  for (const line of cartLines) {
    const product = currentProducts.find((p) => p.id === line.productId);
    if (product && product.price !== line.unitPrice) {
      changes.push({
        productId: product.id,
        productName: product.name,
        oldPrice: line.unitPrice,
        newPrice: product.price,
      });
    }
  }
  return changes;
}

export function buildDriverWhatsappMessage(
  order: Order,
  restaurantName: string
): { url: string; message: string } {
  const itemsText = order.lines.map((l) => `- ${l.quantity}x ${l.productName}`).join('\n');
  const confirmedPaid = order.payments.filter((p) => p.confirmed).reduce((s, p) => s + p.amount, 0);
  const remaining = Math.max(0, order.total - confirmedPaid);
  const gpsLink =
    order.deliveryLat != null && order.deliveryLng != null
      ? `https://www.google.com/maps?q=${order.deliveryLat},${order.deliveryLng}`
      : 'Position GPS non fournie';
  const amountLine =
    remaining > 0 ? `À encaisser : ${remaining} FCFA` : 'Déjà payé (rien à encaisser)';

  const message = [
    `Livraison ${restaurantName} — Ticket ${order.ticketNumber}`,
    `Client : ${order.customerName || 'Client'} (${order.customerPhone || '—'})`,
    `Repère : ${order.deliveryDescription || 'Non précisé'}`,
    `Position : ${gpsLink}`,
    `Articles :\n${itemsText}`,
    amountLine,
  ].join('\n');

  return {
    message,
    url: `https://wa.me/?text=${encodeURIComponent(message)}`,
  };
}

export function buildGoogleMapsLink(lat?: number, lng?: number, description?: string): string {
  if (lat != null && lng != null) {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${description || ''} Burkina Faso`.trim()
  )}`;
}

export function orderStatusLabel(status: Order['status']): string {
  switch (status) {
    case 'en_attente_paiement':
      return 'Paiement en attente';
    case 'en_attente':
      return 'Nouvelle commande';
    case 'acceptee':
      return 'En préparation';
    case 'prete':
      return 'Prête';
    case 'remise':
      return 'Remise';
    case 'annulee':
      return 'Annulée';
  }
}

export function orderTypeLabel(type: OrderType): string {
  switch (type) {
    case 'sur_place':
      return 'Sur place';
    case 'a_emporter':
      return 'À emporter';
    case 'livraison':
      return 'Livraison';
  }
}

export function validateBurkinaPhone(raw: string): boolean {
  const digits = raw.replace(/\D+/g, '');
  // Accepte 8 chiffres locaux (Burkina) ou 11 avec indicatif 226
  return digits.length === 8 || (digits.length === 11 && digits.startsWith('226'));
}

export function buildRestaurantInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return 'FC';
  const stopWords = new Set(['le', 'la', 'les', 'de', 'du', 'des', 'et', 'au', 'aux', 'en']);
  const words = clean
    .replace(/['’]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const meaningful = words.filter((w) => !stopWords.has(w.toLowerCase()) && w.length > 1);
  if (meaningful.length >= 2) {
    return (meaningful[0][0] + meaningful[1][0]).toUpperCase();
  }
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

