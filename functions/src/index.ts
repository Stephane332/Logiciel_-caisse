import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as webpush from 'web-push';
import * as crypto from 'node:crypto';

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

/* ========================================================================
 * NOTIFICATIONS PUSH (Cloud Functions publiques)
 * Permettent au téléphone client (PWA sur Firebase Hosting, en 4G) de
 * s'abonner au Web Push et de recevoir les alertes de commande même app fermée.
 * Les abonnements sont stockés dans Firestore (collection pushSubscriptions).
 * ======================================================================== */

interface StoredPushSubLike {
  id: string;
  restaurantId: string;
  role: 'client' | 'pos';
  deviceId: string;
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  updatedAt: string;
}

function getVapidKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY || '';
  const privateKey = process.env.VAPID_PRIVATE_KEY || '';
  if (publicKey && privateKey) {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:stephanesawdogo@gmail.com',
      publicKey,
      privateKey,
    );
  }
  return { publicKey, privateKey, configured: Boolean(publicKey && privateKey) };
}

function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return [
      'fcm.googleapis.com',
      'updates.push.services.mozilla.com',
      'push.apple.com',
      'notify.windows.com',
      'wns.windows.com',
      'android.googleapis.com',
    ].some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

export const pushPublicKey = onRequest({ cors: true }, (_req, res) => {
  const { publicKey, configured } = getVapidKeys();
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ publicKey, configured });
});

export const pushSubscribe = onRequest(
  { cors: true },
  async (req, res) => {
    const { configured } = getVapidKeys();
    if (!configured) {
      res.status(503).json({ ok: false, error: 'Clés VAPID non configurées sur le serveur.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const restaurantId = typeof body.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    const role =
      body.role === 'pos' ? 'pos' : body.role === 'client' ? 'client' : null;
    const sub = body.subscription as
      | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      | undefined;

    if (!restaurantId || !deviceId || !role || !sub || typeof sub.endpoint !== 'string') {
      res.status(400).json({ ok: false, error: 'Abonnement push invalide.' });
      return;
    }
    if (!isAllowedPushEndpoint(String(sub.endpoint))) {
      res.status(400).json({ ok: false, error: 'Fournisseur de notification non autorisé.' });
      return;
    }
    const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
    if (!p256dh || !authKey) {
      res.status(400).json({ ok: false, error: 'Clés de chiffrement push invalides.' });
      return;
    }

    const id = crypto.createHash('sha256').update(String(sub.endpoint)).digest('hex').slice(0, 32);
    const ref = db.collection('pushSubscriptions').doc(id);
    await ref.set({
      id,
      restaurantId,
      role,
      deviceId,
      subscription: {
        endpoint: String(sub.endpoint),
        keys: { p256dh, auth: authKey },
      },
      updatedAt: FieldValue.serverTimestamp(),
    });
    res.status(200).json({ ok: true, id });
  },
);

export const pushUnsubscribe = onRequest(
  { cors: true },
  async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ ok: false, error: 'Endpoint manquant.' });
      return;
    }
    const id = crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
    await db.collection('pushSubscriptions').doc(id).delete();
    res.status(200).json({ ok: true });
  },
);

export const pushSendOrderEvent = onRequest(
  { cors: true },
  async (req, res) => {
    const { configured } = getVapidKeys();
    if (!configured) {
      res.status(503).json({ ok: false, error: 'Clés VAPID non configurées sur le serveur.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const restaurantId = typeof body.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const targetRole =
      body.targetRole === 'pos' ? 'pos' : body.targetRole === 'client' ? 'client' : null;
    const targetDeviceId = body.targetDeviceId ? String(body.targetDeviceId) : null;
    const title = String(body.title || 'Innova Group').slice(0, 120);
    const message = String(body.body || 'Mise à jour de commande.').slice(0, 260);
    const tag = String(body.tag || 'innova-order-event').slice(0, 64);
    const url =
      typeof body.url === 'string' && body.url.startsWith('/')
        ? body.url
        : targetRole === 'pos'
          ? '/?app=caisse'
          : '/?view=client';
    const requireInteraction = body.requireInteraction !== false;

    if (!restaurantId || !targetRole || !title || !message) {
      res.status(400).json({ ok: false, error: 'Paramètres de notification incomplets.' });
      return;
    }

    const snap = await db
      .collection('pushSubscriptions')
      .where('restaurantId', '==', restaurantId)
      .where('role', '==', targetRole)
      .get();

    const targets: StoredPushSubLike[] = [];
    snap.forEach((doc) => {
      const data = doc.data() as StoredPushSubLike;
      if (targetRole === 'client' && targetDeviceId && data.deviceId !== targetDeviceId) return;
      targets.push({ id: doc.id, ...data });
    });

    const payloadJson = JSON.stringify({
      title,
      body: message,
      tag,
      url,
      icon: targetRole === 'pos' ? '/pos-512x512.png' : '/client-icon.svg',
      requireInteraction,
      silent: false,
      vibrate: [500, 200, 500, 200, 500, 200, 800],
      renotify: true,
    });

    let sent = 0;
    let removed = 0;
    await Promise.all(
      targets.map(async (target) => {
        try {
          await webpush.sendNotification(target.subscription, payloadJson, { TTL: 3600 });
          sent += 1;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await db.collection('pushSubscriptions').doc(target.id).delete();
            removed += 1;
          }
        }
      }),
    );

    res.status(200).json({ ok: true, sent, targeted: targets.length, removed });
  },
);
