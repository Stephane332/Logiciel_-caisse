import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const app = initializeApp();
const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID ||
  'ai-studio-fasocaisse-9a29759e-d765-4fbc-a88f-5f5c22ab0605';
const db = getFirestore(app, FIRESTORE_DATABASE_ID);

interface PaymentEntryLike {
  amount?: number;
  confirmed?: boolean;
}

interface OrderDocLike {
  id: string;
  restaurantId: string;
  ticketNumber: string;
  type: 'sur_place' | 'a_emporter' | 'livraison';
  status: string;
  pickupTimeIso?: string;
  paymentRequestedAt?: string;
  createdAt?: FirebaseFirestore.Timestamp | string;
  customerDeviceId?: string;
  customerPhone?: string;
  payments?: PaymentEntryLike[];
  lateAlertSent?: boolean;
  paymentOverdueAlertSent?: boolean;
}

type ReservationPhase = 'none' | 'firm' | 'grace' | 'expired';

// Reprend exactement la règle métier de src/core/orders.ts (getReservationPhase)
function computeReservationPhase(
  order: Pick<OrderDocLike, 'type' | 'status' | 'pickupTimeIso'>,
  nowMs: number,
  firmGraceMin: number,
  cancelDelayMin: number
): ReservationPhase {
  if (order.type !== 'a_emporter' || !order.pickupTimeIso) return 'none';
  if (order.status === 'remise' || order.status === 'annulee') return 'none';
  const pickupMs = new Date(order.pickupTimeIso).getTime();
  if (!Number.isFinite(pickupMs)) return 'none';
  if (nowMs <= pickupMs + firmGraceMin * 60_000) return 'firm';
  if (nowMs <= pickupMs + cancelDelayMin * 60_000) return 'grace';
  return 'expired';
}

/**
 * C3 — Horloge serveur de référence (HTTP public, zéro PII).
 * Permet à l'application client et à la caisse de calculer le décalage exact
 * même si l'horloge du téléphone est réglée en avance ou en retard.
 */
export const serverTime = onRequest({ cors: true }, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ serverNowIso: new Date().toISOString(), serverNowMs: Date.now() });
});

/**
 * C1 — Tâche planifiée chaque minute (Cloud Scheduler).
 * Fonctionne même si le PC de caisse est éteint :
 * - annule les réservations à emporter expirées et libère la projection publique orderStatus,
 * - crée un avoir client automatique si la commande avait un paiement confirmé,
 * - déclenche une alerte de paiement en attente au-delà de 5 minutes.
 */
export const processOrderExpirations = onSchedule(
  { schedule: 'every 1 minutes', timeZone: 'Africa/Ouagadougou' },
  async () => {
    const nowMs = Date.now();
    const restaurantsSnap = await db.collection('restaurants').limit(200).get();

    for (const restDoc of restaurantsSnap.docs) {
      const rest = restDoc.data();
      const restaurantId = restDoc.id;
      const firmGraceMin = typeof rest.firmReservationGraceMinutes === 'number' ? rest.firmReservationGraceMinutes : 10;
      const cancelDelayMin = typeof rest.cancelDelayMinutes === 'number' ? rest.cancelDelayMinutes : 60;

      const activeOrdersSnap = await db
        .collection('restaurants')
        .doc(restaurantId)
        .collection('orders')
        .where('status', 'in', ['en_attente_paiement', 'en_attente', 'acceptee', 'prete'])
        .limit(250)
        .get();

      for (const orderDoc of activeOrdersSnap.docs) {
        const order = orderDoc.data() as OrderDocLike;
        const phase = computeReservationPhase(order, nowMs, firmGraceMin, cancelDelayMin);

        if (phase === 'expired') {
          const confirmedPaid = (order.payments || [])
            .filter((p) => p.confirmed)
            .reduce((sum, p) => sum + Math.max(0, Math.round(Number(p.amount || 0))), 0);

          const batch = db.batch();
          const orderRef = orderDoc.ref;
          const statusRef = db
            .collection('restaurants')
            .doc(restaurantId)
            .collection('orderStatus')
            .doc(order.id);

          batch.update(orderRef, {
            status: 'annulee',
            cancelReason: 'Délai de retrait dépassé (annulation automatique serveur)',
            cancelledBy: 'Système (Cloud Scheduler)',
            updatedAt: FieldValue.serverTimestamp(),
          });

          batch.set(
            statusRef,
            {
              orderId: order.id,
              restaurantId,
              ticketNumber: order.ticketNumber,
              status: 'annulee',
              lateReported: Boolean(order.lateAlertSent),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          // Si un paiement avait déjà été confirmé, créer l'avoir client automatiquement
          if (confirmedPaid > 0 && order.customerDeviceId) {
            const creditRef = db
              .collection('restaurants')
              .doc(restaurantId)
              .collection('credits')
              .doc(`auto-exp-${order.id}`);
            batch.set(creditRef, {
              id: `auto-exp-${order.id}`,
              restaurantId,
              customerDeviceId: order.customerDeviceId,
              customerPhone: order.customerPhone || '',
              amountDelta: confirmedPaid,
              reason: `Avoir automatique suite à expiration (${order.ticketNumber})`,
              orderId: order.id,
              createdAt: FieldValue.serverTimestamp(),
            });
          }

          await batch.commit();
          continue;
        }

        // Alerte paiement en attente depuis plus de 5 minutes
        if (order.status === 'en_attente_paiement' && !order.paymentOverdueAlertSent) {
          const refMs =
            typeof order.paymentRequestedAt === 'string'
              ? new Date(order.paymentRequestedAt).getTime()
              : order.createdAt && typeof order.createdAt === 'object' && 'toMillis' in order.createdAt
                ? order.createdAt.toMillis()
                : nowMs;
          if (nowMs - refMs >= 5 * 60_000) {
            await db
              .collection('restaurants')
              .doc(restaurantId)
              .collection('alerts')
              .doc(`pay-overdue-${order.id}`)
              .set({
                id: `pay-overdue-${order.id}`,
                restaurantId,
                orderId: order.id,
                ticketNumber: order.ticketNumber,
                type: 'payment_pending_overdue',
                message: `Paiement Orange Money en attente depuis plus de 5 min (${order.ticketNumber}).`,
                createdAt: FieldValue.serverTimestamp(),
              });
            await orderDoc.ref.update({
              paymentOverdueAlertSent: true,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }
      }
    }
  }
);
