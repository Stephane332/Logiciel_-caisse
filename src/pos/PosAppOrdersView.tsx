import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  ShieldAlert,
  Store,
} from 'lucide-react';
import { formatFcfa } from '../core/money';
import {
  buildDriverWhatsappMessage,
  buildGoogleMapsLink,
  getReservationPhase,
  isPaymentPendingAlertOverdue,
  orderStatusLabel,
  orderTypeLabel,
} from '../core/orders';
import { detectNegativeStockConflicts } from '../core/stock';
import type { AppDatabase, Order } from '../core/types';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface PosAppOrdersViewProps {
  db: AppDatabase;
  readOnly: boolean;
  onAcceptOrder: (orderId: string) => void;
  onMarkReady: (orderId: string) => void;
  onMarkDelivered: (orderId: string) => void;
  onConfirmOmPayment: (orderId: string, reference: string) => void;
  onSellToCounter: (orderId: string) => void;
}

export const PosAppOrdersView: React.FC<PosAppOrdersViewProps> = ({
  db,
  readOnly,
  onAcceptOrder,
  onMarkReady,
  onMarkDelivered,
  onConfirmOmPayment,
  onSellToCounter,
}) => {
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [omRefs, setOmRefs] = useState<Record<string, string>>({});
  const [refError, setRefError] = useState<string | null>(null);
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());

  React.useEffect(() => {
    const id = window.setInterval(() => setNowIso(new Date().toISOString()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const conflicts = useMemo(
    () => detectNegativeStockConflicts(db.products, db.stockMovements, db.orders),
    [db.products, db.stockMovements, db.orders]
  );

  const orders = useMemo(() => {
    const appOnly = db.orders.filter((o) => o.source === 'APP');
    if (filter === 'active') {
      return appOnly.filter((o) => o.status !== 'remise' && o.status !== 'annulee');
    }
    return appOnly;
  }, [db.orders, filter]);

  const confirmPayment = (order: Order) => {
    const ref = (omRefs[order.id] || '').trim();
    if (!ref) {
      setRefError(`Saisissez la référence SMS Orange Money pour ${order.ticketNumber}.`);
      return;
    }
    setRefError(null);
    onConfirmOmPayment(order.id, ref);
    setOmRefs((prev) => ({ ...prev, [order.id]: '' }));
  };

  const countPriorDeliveries = (phone?: string) => {
    if (!phone) return 0;
    return db.orders.filter(
      (o) =>
        o.source === 'APP' &&
        o.type === 'livraison' &&
        o.customerPhone === phone &&
        o.status === 'remise'
    ).length;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Commandes de l’application
          </h2>
          <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
            Confirmez les paiements Orange Money à la réception du SMS, préparez et remettez.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white p-1 dark:border-[#334155] dark:bg-[#111827]">
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`min-h-[40px] rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition ${
              filter === 'active'
                ? 'bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8]'
            }`}
          >
            En cours
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[40px] rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition ${
              filter === 'all'
                ? 'bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8]'
            }`}
          >
            Toutes
          </button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="space-y-2">
          {conflicts.map((c) => (
            <InlineAlert
              key={c.productId}
              tone="danger"
              title={`Conflit de stock après synchronisation : ${c.productName}`}
              description={`Disponible : ${c.availableStock}. ${c.affectedOrders
                .map((o) => `${o.customerName || 'Client'} (${o.customerPhone || '—'})`)
                .join(', ')}`}
            />
          ))}
        </div>
      )}

      {refError && <InlineAlert tone="danger" title={refError} />}

      {orders.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E2E8F0] bg-white p-12 text-center dark:border-[#334155] dark:bg-[#111827]">
          <PackageCheck className="h-8 w-8 text-[#475569] dark:text-[#94A3B8]" aria-hidden="true" />
          <p className="mt-3 text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Aucune commande en attente
          </p>
          <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">
            Les nouvelles commandes passées depuis l’application client apparaîtront ici avec une alerte sonore.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {orders.map((order) => {
            const overdue = isPaymentPendingAlertOverdue(order, nowIso);
            const phase = getReservationPhase(order, nowIso, db.restaurant);
            const mapsUrl = buildGoogleMapsLink(
              order.deliveryLat,
              order.deliveryLng,
              order.deliveryDescription
            );
            const waDriver = buildDriverWhatsappMessage(order, db.restaurant.name);
            const isFirstDelivery =
              order.type === 'livraison' && countPriorDeliveries(order.customerPhone) === 0;
            const pendingOmPayment = order.payments.find(
              (p) => p.method === 'orange_money' && !p.confirmed
            );

            const statusTone =
              order.status === 'annulee'
                ? 'danger'
                : order.status === 'en_attente_paiement'
                ? overdue
                  ? 'danger'
                  : 'warning'
                : order.status === 'prete' || order.status === 'remise'
                ? 'success'
                : 'neutral';

            return (
              <div
                key={order.id}
                className={`rounded-2xl border bg-white p-5 dark:bg-[#111827] ${
                  overdue
                    ? 'border-[#E03131]/60'
                    : 'border-[#E2E8F0] dark:border-[#334155]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num text-lg font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                        {order.ticketNumber}
                      </span>
                      <span className="text-xs text-[#475569] dark:text-[#94A3B8]">
                        · {orderTypeLabel(order.type)}
                      </span>
                      {order.lateReported && (
                        <StatusLabel tone="warning" label="Retard +10 min signalé" />
                      )}
                    </div>
                    <p className="mt-1 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {order.customerName || 'Client'}
                      {order.customerPhone && (
                        <span className="ml-2 font-mono-num text-xs font-normal text-[#475569] dark:text-[#94A3B8]">
                          {order.customerPhone}
                        </span>
                      )}
                    </p>
                  </div>
                  <StatusLabel
                    tone={statusTone}
                    label={overdue ? 'Paiement > 5 min' : orderStatusLabel(order.status)}
                  />
                </div>

                {/* Horaires et repère */}
                <div className="mt-3 space-y-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                  {order.pickupTimeIso && (
                    <p className="flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        Retrait prévu :{' '}
                        <strong className="font-mono-num text-[#0F172A] dark:text-[#F8FAFC]">
                          {new Date(order.pickupTimeIso).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </strong>
                        {phase === 'firm' && ' · Réservation ferme'}
                        {phase === 'grace' && ' · Délai dépassé (comptoir prioritaire)'}
                      </span>
                    </p>
                  )}
                  {order.type === 'livraison' && order.deliveryDescription && (
                    <p className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{order.deliveryDescription}</span>
                    </p>
                  )}
                  {isFirstDelivery && (
                    <p className="flex items-center gap-1.5 font-semibold text-[#9A6300] dark:text-[#FFD170]">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>1re livraison de ce numéro : appelez le client avant d’envoyer le livreur.</span>
                    </p>
                  )}
                </div>

                {/* Lignes de commande */}
                <div className="mt-4 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] py-2 dark:divide-[#334155] dark:border-[#334155]">
                  {order.lines.map((l) => (
                    <div key={l.id} className="flex items-center justify-between py-1.5 text-sm">
                      <span className="text-[#0F172A] dark:text-[#F8FAFC]">
                        <span className="font-mono-num font-bold">{l.quantity}x</span> {l.productName}
                      </span>
                      <span className="font-mono-num text-[#475569] dark:text-[#94A3B8]">
                        {formatFcfa(l.unitPrice * l.quantity)}
                      </span>
                    </div>
                  ))}
                  {order.deliveryFee > 0 && (
                    <div className="flex items-center justify-between py-1.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                      <span>Frais de livraison</span>
                      <span className="font-mono-num">{formatFcfa(order.deliveryFee)}</span>
                    </div>
                  )}
                  {order.creditApplied > 0 && (
                    <div className="flex items-center justify-between py-1.5 text-xs text-[#1F6F2E] dark:text-[#7DE090]">
                      <span>Avoir déduit</span>
                      <span className="font-mono-num">-{formatFcfa(order.creditApplied)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    <span>Total</span>
                    <span className="font-mono-num">{formatFcfa(order.total)}</span>
                  </div>
                </div>

                {/* Confirmation Orange Money requise avant préparation */}
                {pendingOmPayment && order.status === 'en_attente_paiement' && (
                  <div className="mt-4 rounded-xl border border-[#F59F00]/45 bg-[#F59F00]/10 p-3">
                    <p className="text-xs font-semibold text-[#6F4600] dark:text-[#FFE0A3]">
                      Paiement Orange Money attendu : {formatFcfa(pendingOmPayment.amount)}. Ne démarrez pas la préparation avant confirmation.
                    </p>
                    <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        placeholder="Référence SMS Orange Money"
                        value={omRefs[order.id] || ''}
                        onChange={(e) =>
                          setOmRefs((prev) => ({ ...prev, [order.id]: e.target.value }))
                        }
                        className="min-h-[44px] flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 font-mono-num text-sm text-[#0F172A] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                      />
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => confirmPayment(order)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#2F9E44] px-4 text-sm font-bold text-white transition hover:bg-[#268438] disabled:opacity-45"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Confirmer paiement</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Actions opérationnelles */}
                <div className="mt-4 flex flex-wrap gap-2">
                  {order.status === 'en_attente' && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onAcceptOrder(order.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-white disabled:opacity-45"
                      style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Accepter</span>
                    </button>
                  )}
                  {order.status === 'acceptee' && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onMarkReady(order.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#2F9E44] px-4 text-sm font-bold text-white disabled:opacity-45"
                    >
                      <PackageCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Prête</span>
                    </button>
                  )}
                  {order.status === 'prete' && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onMarkDelivered(order.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-bold text-white disabled:opacity-45 dark:bg-[#F8FAFC] dark:text-[#0F172A]"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Remise</span>
                    </button>
                  )}
                  {phase === 'grace' && order.status !== 'annulee' && order.status !== 'remise' && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onSellToCounter(order.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E03131]/45 bg-[#E03131]/10 px-3.5 text-xs font-bold text-[#B42323] dark:text-[#FF9B9B]"
                    >
                      <Store className="h-4 w-4" aria-hidden="true" />
                      <span>Vendre au comptoir</span>
                    </button>
                  )}
                  {order.customerPhone && (
                    <a
                      href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Appeler</span>
                    </a>
                  )}
                  {order.type === 'livraison' && (
                    <>
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ouvrir dans Google Maps</span>
                      </a>
                      <a
                        href={waDriver.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#2F9E44]/40 bg-[#2F9E44]/10 px-3.5 text-xs font-semibold text-[#1F6F2E] dark:text-[#7DE090]"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Envoyer au livreur</span>
                      </a>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
