// Calcul du stock uniquement à partir des mouvements et des réservations actives.
// Jamais de compteur écrasé !

import type { Order, Product, StockMovement } from './types';

export function computeMovementStock(productId: string, movements: StockMovement[]): number {
  return movements
    .filter((m) => m.productId === productId)
    .reduce((sum, m) => sum + Math.round(m.quantityDelta), 0);
}

// Les commandes client en attente (non remises, non annulées) réservent leurs articles
// tant qu'elles ne sont pas sorties en mouvement de vente définitive.
// Une borne de temps (24h) empêche une commande abandonnée de verrouiller le stock indéfiniment.
export function computeActiveReservedQuantity(
  productId: string,
  orders: Order[],
  nowIso: string = new Date().toISOString()
): number {
  const nowMs = new Date(nowIso).getTime();
  const RESERVE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // au-delà de 24h, la réservation est levée
  return orders
    .filter(
      (o) =>
        o.source === 'APP' &&
        (o.status === 'en_attente_paiement' || o.status === 'en_attente' || o.status === 'acceptee' || o.status === 'prete') &&
        nowMs - new Date(o.updatedAt).getTime() <= RESERVE_MAX_AGE_MS
    )
    .reduce((sum, o) => {
      const lineQty = o.lines
        .filter((l) => l.productId === productId)
        .reduce((s, l) => s + l.quantity, 0);
      return sum + lineQty;
    }, 0);
}

export interface ProductAvailability {
  movementStock: number;
  reservedQty: number;
  availableStock: number;
  isAvailable: boolean;
  isLowStock: boolean;
  reason?: 'inactive' | 'manual_sold_out' | 'out_of_stock';
}

export function getProductAvailability(
  product: Product,
  movements: StockMovement[],
  orders: Order[],
  nowIso: string = new Date().toISOString()
): ProductAvailability {
  const movementStock = computeMovementStock(product.id, movements);
  const reservedQty = computeActiveReservedQuantity(product.id, orders, nowIso);
  const availableStock = movementStock - reservedQty;

  if (!product.active) {
    return {
      movementStock,
      reservedQty,
      availableStock,
      isAvailable: false,
      isLowStock: false,
      reason: 'inactive',
    };
  }
  if (product.manualSoldOut) {
    return {
      movementStock,
      reservedQty,
      availableStock,
      isAvailable: false,
      isLowStock: product.trackStock && availableStock <= product.lowStockThreshold,
      reason: 'manual_sold_out',
    };
  }
  if (product.trackStock && availableStock <= 0) {
    return {
      movementStock,
      reservedQty,
      availableStock,
      isAvailable: false,
      isLowStock: true,
      reason: 'out_of_stock',
    };
  }
  return {
    movementStock,
    reservedQty,
    availableStock,
    isAvailable: true,
    isLowStock: product.trackStock && availableStock <= product.lowStockThreshold,
  };
}

export interface NegativeStockConflict {
  productId: string;
  productName: string;
  movementStock: number;
  availableStock: number;
  affectedOrders: Order[];
}

export function detectNegativeStockConflicts(
  products: Product[],
  movements: StockMovement[],
  orders: Order[],
  nowIso: string = new Date().toISOString()
): NegativeStockConflict[] {
  const conflicts: NegativeStockConflict[] = [];
  for (const product of products) {
    if (!product.trackStock) continue;
    const avail = getProductAvailability(product, movements, orders, nowIso);
    if (avail.movementStock < 0 || avail.availableStock < 0) {
      const affected = orders.filter(
        (o) =>
          o.source === 'APP' &&
          o.status !== 'annulee' &&
          o.status !== 'remise' &&
          o.lines.some((l) => l.productId === product.id)
      );
      conflicts.push({
        productId: product.id,
        productName: product.name,
        movementStock: avail.movementStock,
        availableStock: avail.availableStock,
        affectedOrders: affected,
      });
    }
  }
  return conflicts;
}
