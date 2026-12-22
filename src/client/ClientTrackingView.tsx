import React, { useMemo, useState } from 'react';
import {
  Bell,
  Clock,
  Phone,
  RotateCcw,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { formatFcfa } from '../core/money';
import {
  computeCustomerCreditBalance,
  isPaymentPendingAlertOverdue,
  orderStatusLabel,
  orderTypeLabel,
} from '../core/orders';
import type { AppDatabase, CustomerProfile, Order } from '../core/types';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface ClientTrackingViewProps {
  db: AppDatabase;
  deviceId: string;
  customer: CustomerProfile | null;
  section: 'tracking' | 'history' | 'notifications';
  activeOrderId?: string;
  onSelectOrder: (orderId: string) => void;
  onReportLate: (orderId: string) => void;
  onReorder: (order: Order) => void;
  onDeleteMyData: () => void;
  onOpenPrivacy?: () => void;
}

export const ClientTrackingView: React.FC<ClientTrackingViewProps> = ({
  db,
  deviceId,
  customer,
  section,
  activeOrderId,
  onSelectOrder,
  onReportLate,
  onReorder,
  onDeleteMyData,
  onOpenPrivacy,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const myOrders = useMemo(
    () => db.orders.filter((o) => o.customerDeviceId === deviceId),
    [db.orders, deviceId]
  );
  const myNotifs = useMemo(
    () => db.notifications.filter((n) => n.target === 'client' && n.customerDeviceId === deviceId),
    [db.notifications, deviceId]
  );
  const creditBalance = computeCustomerCreditBalance(db.credits, deviceId);

  const currentOrder =
    myOrders.find((o) => o.id === activeOrderId) || myOrders[0] || null;
  const nowIso = new Date().toISOString();

  if (section === 'notifications') {
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-24">
        <h2 className="text-2xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">Notifications</h2>
        {myNotifs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E6DFD5] bg-white p-10 text-center dark:border-[#3A3228] dark:bg-[#231F19]">
            <Bell className="h-7 w-7 text-[#6B645C]" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold">Aucune notification pour le moment</p>
            <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
              Vous serez prévenu dès la confirmation, la préparation ou la mise à disposition de votre commande.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {myNotifs.map((n) => (
              <div
                key={n.id}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-4 dark:border-[#3A3228] dark:bg-[#231F19]"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-[#1F1B16] dark:text-[#F5F1EB]">{n.title}</p>
                  <span className="font-mono-num text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                    {new Date(n.createdAt).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#6B645C] dark:text-[#B8AFA5]">{n.body}</p>
                {n.smsFallback && (
                  <p className="mt-1.5 text-xs font-semibold text-[#9A6300] dark:text-[#FFD170]">
                    Rappel critique doublé d’un SMS
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (section === 'history') {
    return (
      <div className="mx-auto max-w-2xl space-y-5 pb-24">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold text-[#1F1B16] dark:text-[#F5F1EB]">Mes commandes</h2>
          {creditBalance > 0 && (
            <span className="rounded-xl border border-[#2F9E44]/40 bg-[#2F9E44]/10 px-3 py-1.5 font-mono-num text-xs font-bold text-[#1F6F2E] dark:text-[#7DE090]">
              Avoir disponible : {formatFcfa(creditBalance)}
            </span>
          )}
        </div>

        {myOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E6DFD5] bg-white p-10 text-center dark:border-[#3A3228] dark:bg-[#231F19]">
            <ShoppingBag className="h-7 w-7 text-[#6B645C]" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold">Aucune commande passée</p>
            <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
              Votre historique est lié à cet appareil pour protéger votre confidentialité.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {myOrders.map((o) => (
              <div
                key={o.id}
                className="rounded-2xl border border-[#E6DFD5] bg-white p-4 dark:border-[#3A3228] dark:bg-[#231F19]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono-num text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                      {o.ticketNumber}
                    </p>
                    <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                      {orderTypeLabel(o.type)} · {formatFcfa(o.total)}
                    </p>
                  </div>
                  <StatusLabel
                    tone={
                      o.status === 'annulee'
                        ? 'danger'
                        : o.status === 'prete' || o.status === 'remise'
                        ? 'success'
                        : 'warning'
                    }
                    label={orderStatusLabel(o.status)}
                  />
                </div>
                <p className="mt-2 text-sm text-[#1F1B16] dark:text-[#F5F1EB]">
                  {o.lines.map((l) => `${l.quantity}x ${l.productName}`).join(', ')}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectOrder(o.id)}
                    className="min-h-[42px] rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3.5 text-xs font-semibold dark:border-[#3A3228] dark:bg-[#2D271F]"
                  >
                    Suivre
                  </button>
                  <button
                    type="button"
                    onClick={() => onReorder(o)}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold text-white"
                    style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Recommander</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {customer && (
          <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 dark:border-[#3A3228] dark:bg-[#231F19]">
            <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
              Données personnelles enregistrées sur cet appareil : <strong>{customer.name}</strong> ({customer.phone}). Utilisées uniquement pour vos commandes et livraisons.
            </p>
            {!confirmDelete ? (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E03131]/35 px-3 text-xs font-semibold text-[#B42323] dark:text-[#FF9B9B]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Supprimer mes données</span>
                </button>
                {onOpenPrivacy && (
                  <button
                    type="button"
                    onClick={onOpenPrivacy}
                    className="text-xs font-semibold text-[#6B645C] underline hover:text-[#1F1B16] dark:text-[#B8AFA5] dark:hover:text-[#F5F1EB]"
                  >
                    Politique de confidentialité
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMyData();
                    setConfirmDelete(false);
                  }}
                  className="min-h-[40px] rounded-xl bg-[#E03131] px-3 text-xs font-bold text-white"
                >
                  Confirmer la suppression
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[40px] rounded-xl border border-[#E6DFD5] px-3 text-xs font-semibold"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Vue Suivi de commande
  if (!currentOrder) {
    return (
      <div className="mx-auto max-w-2xl pb-24">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E6DFD5] bg-white p-12 text-center dark:border-[#3A3228] dark:bg-[#231F19]">
          <Clock className="h-8 w-8 text-[#6B645C]" aria-hidden="true" />
          <p className="mt-3 text-base font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
            Aucune commande à suivre
          </p>
          <p className="mt-1 text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            Choisissez vos plats dans le menu pour obtenir votre code de retrait.
          </p>
        </div>
      </div>
    );
  }

  const overdue = isPaymentPendingAlertOverdue(currentOrder, nowIso);
  const steps: { id: Order['status']; label: string }[] = [
    { id: 'en_attente_paiement', label: 'Paiement' },
    { id: 'acceptee', label: 'Préparation' },
    { id: 'prete', label: 'Prête' },
    { id: 'remise', label: 'Remise' },
  ];
  const currentIdx =
    currentOrder.status === 'en_attente'
      ? 0
      : steps.findIndex((s) => s.id === currentOrder.status);

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-24">
      <div className="rounded-2xl border border-[#E6DFD5] bg-white p-6 text-center dark:border-[#3A3228] dark:bg-[#231F19]">
        <p className="text-xs font-semibold text-[#6B645C] dark:text-[#B8AFA5]">
          Votre code de retrait ({orderTypeLabel(currentOrder.type)})
        </p>
        <p className="mt-2 font-mono-num text-4xl font-extrabold tracking-tight text-[#1F1B16] dark:text-[#F5F1EB]">
          {currentOrder.ticketNumber}
        </p>
        <div className="mt-3 flex justify-center">
          <StatusLabel
            tone={
              currentOrder.status === 'annulee'
                ? 'danger'
                : currentOrder.status === 'prete' || currentOrder.status === 'remise'
                ? 'success'
                : 'warning'
            }
            label={orderStatusLabel(currentOrder.status)}
          />
        </div>
        {currentOrder.pickupTimeIso && currentOrder.status !== 'annulee' && (
          <p className="mt-2 text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            Retrait prévu :{' '}
            <strong className="font-mono-num text-[#1F1B16] dark:text-[#F5F1EB]">
              {new Date(currentOrder.pickupTimeIso).toLocaleTimeString('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </strong>
          </p>
        )}

        {/* Barre d'avancement */}
        {currentOrder.status !== 'annulee' && (
          <div className="mt-6 grid grid-cols-4 gap-2">
            {steps.map((s, idx) => {
              const reached = currentIdx >= idx;
              return (
                <div key={s.id} className="space-y-1.5">
                  <div
                    className={`h-2 rounded-full ${
                      reached ? 'bg-[#2F9E44]' : 'bg-[#F2EDE6] dark:bg-[#2D271F]'
                    }`}
                  />
                  <p
                    className={`text-xs font-semibold ${
                      reached
                        ? 'text-[#1F1B16] dark:text-[#F5F1EB]'
                        : 'text-[#6B645C] dark:text-[#B8AFA5]'
                    }`}
                  >
                    {s.label}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {currentOrder.soldToCounterCustomer && (
        <InlineAlert
          tone="danger"
          title="Produit vendu à un client présent"
          description="Le délai de retrait étant dépassé, votre article a été cédé au comptoir."
        />
      )}

      {currentOrder.status === 'annulee' && !currentOrder.soldToCounterCustomer && (
        <InlineAlert
          tone="danger"
          title="Commande annulée"
          description={currentOrder.cancelReason || 'Contactez le restaurant pour plus de détails.'}
        />
      )}

      {currentOrder.status === 'en_attente_paiement' && (
        <InlineAlert
          tone={overdue ? 'danger' : 'warning'}
          title={
            overdue
              ? 'Paiement en attente depuis plus de 5 minutes'
              : 'En attente de confirmation Orange Money'
          }
          description="La préparation démarrera dès que la caissière aura confirmé votre paiement."
        />
      )}

      {/* Bouton Je suis en retard (+10 min, une seule fois) */}
      {currentOrder.type === 'a_emporter' &&
        currentOrder.status !== 'annulee' &&
        currentOrder.status !== 'remise' && (
          <button
            type="button"
            disabled={Boolean(currentOrder.lateReported)}
            onClick={() => onReportLate(currentOrder.id)}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl border border-[#F59F00]/50 bg-[#F59F00]/12 px-4 text-sm font-bold text-[#6F4600] disabled:opacity-50 dark:text-[#FFD170]"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            <span>
              {currentOrder.lateReported
                ? 'Retard déjà signalé (+10 min)'
                : 'Je suis en retard (+10 min)'}
            </span>
          </button>
        )}

      {/* Bouton Appeler le restaurant (mis en évidence si > 5 min) */}
      <a
        href={`tel:${db.restaurant.phone.replace(/\s+/g, '')}`}
        className={`flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-bold transition ${
          overdue
            ? 'bg-[#E03131] text-white'
            : 'border border-[#E6DFD5] bg-white text-[#1F1B16] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]'
        }`}
      >
        <Phone className="h-5 w-5" aria-hidden="true" />
        <span>Appeler le restaurant ({db.restaurant.phone})</span>
      </a>
    </div>
  );
};
