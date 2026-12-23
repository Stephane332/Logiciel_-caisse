import React, { useMemo, useState } from 'react';
import { Bell, Clock, Phone, RotateCcw, ShoppingBag, Trash2 } from 'lucide-react';
import { formatFcfa } from '../core/money';
import {
  computeCustomerCreditBalance,
  isPaymentPendingAlertOverdue,
  orderStatusLabel,
  orderTypeLabel,
} from '../core/orders';
import { getServerNowIso } from '../services/clock';
import type { AppDatabase, CustomerProfile, Order } from '../core/types';
import { InlineAlert } from '../components/StatusLabel';
import { Button, EmptyState, StatusPill } from '../components/ui';

interface ClientTrackingViewProps {
  db: AppDatabase;
  deviceId: string;
  customer: CustomerProfile | null;
  section: 'tracking' | 'history';
  activeOrderId?: string;
  unreadNotifs?: number;
  onMarkAlertsRead?: () => void;
  onSelectOrder: (orderId: string) => void;
  onBackToMenu?: () => void;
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
  unreadNotifs = 0,
  onMarkAlertsRead,
  onSelectOrder,
  onBackToMenu,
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
  const waitingTakeaway = myOrders.find(
    (o) =>
      o.type === 'a_emporter' &&
      (o.status === 'prete' || o.status === 'acceptee' || o.status === 'en_attente')
  );

  const currentOrder = myOrders.find((o) => o.id === activeOrderId) || myOrders[0] || null;
  const nowIso = getServerNowIso();
  const brand = db.restaurant.primaryColor || 'var(--brand)';

  if (section === 'history') {
    return (
      <div className="mx-auto max-w-2xl space-y-5 pb-24">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[18px] font-extrabold text-[var(--text-primary)]">Mes commandes</h2>
          {creditBalance > 0 && (
            <StatusPill tone="success" label={`Avoir disponible : ${formatFcfa(creditBalance)}`} />
          )}
        </div>

        {/* Notifications compactes (repliées depuis la barre du bas à 3 entrées) */}
        {myNotifs.length > 0 && (
          <div className="space-y-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-primary)]">
                <Bell className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>Messages du restaurant ({myNotifs.length})</span>
              </p>
              {unreadNotifs > 0 && onMarkAlertsRead && (
                <button
                  type="button"
                  onClick={onMarkAlertsRead}
                  className="text-[14px] font-semibold text-[var(--brand)] underline"
                >
                  Marquer lu
                </button>
              )}
            </div>
            <div className="space-y-2">
              {myNotifs.slice(0, 3).map((n) => (
                <div
                  key={n.id}
                  className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 py-2 text-[14px]"
                >
                  <p className="font-bold text-[var(--text-primary)]">{n.title}</p>
                  <p className="text-[var(--text-secondary)]">{n.body}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {waitingTakeaway && (
          <button
            type="button"
            onClick={() => onSelectOrder(waitingTakeaway.id)}
            className="flex w-full items-center justify-between gap-3 rounded-[12px] border border-[var(--brand)]/40 bg-[var(--brand)]/10 p-4 text-left"
          >
            <div>
              <p className="text-[14px] font-bold text-[var(--brand)]">
                Votre commande vous attend
              </p>
              <p className="font-mono-num text-[18px] font-extrabold text-[var(--text-primary)]">
                {waitingTakeaway.ticketNumber}
              </p>
            </div>
            <StatusPill tone="warning" label={orderStatusLabel(waitingTakeaway.status)} />
          </button>
        )}

        {myOrders.length === 0 ? (
          <EmptyState
            title="Aucune commande passée"
            description="Votre historique est conservé sur cet appareil."
            action={
              onBackToMenu ? (
                <Button variant="primary" onClick={onBackToMenu}>
                  Découvrir le menu
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {myOrders.map((o) => (
              <div
                key={o.id}
                className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono-num text-[18px] font-extrabold text-[var(--text-primary)]">
                      {o.ticketNumber}
                    </p>
                    <p className="text-[14px] text-[var(--text-secondary)]">
                      {new Date(o.createdAt).toLocaleDateString('fr-FR')} · {orderTypeLabel(o.type)} ·{' '}
                      <strong className="font-mono-num text-[var(--text-primary)]">
                        {formatFcfa(o.total)}
                      </strong>
                    </p>
                  </div>
                  <StatusPill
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
                <p className="mt-2 text-[14px] text-[var(--text-primary)]">
                  {o.lines.map((l) => `${l.quantity}x ${l.productName}`).join(', ')}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => onSelectOrder(o.id)}>
                    Suivre
                  </Button>
                  <button
                    type="button"
                    onClick={() => onReorder(o)}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[12px] px-4 text-[14px] font-bold text-white"
                    style={{ backgroundColor: brand }}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Recommander</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {customer && (
          <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Coordonnées enregistrées : <strong className="text-[var(--text-primary)]">{customer.name}</strong> ({customer.phone}).
            </p>
            {!confirmDelete ? (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Supprimer mes données</span>
                </Button>
                {onOpenPrivacy && (
                  <button
                    type="button"
                    onClick={onOpenPrivacy}
                    className="text-[14px] font-semibold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
                  >
                    Confidentialité
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  onClick={() => {
                    onDeleteMyData();
                    setConfirmDelete(false);
                  }}
                >
                  Confirmer la suppression
                </Button>
                <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                  Annuler
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Vue Suivi de commande (Section 5ter : écran le plus soigné)
  if (!currentOrder) {
    return (
      <div className="mx-auto max-w-2xl pb-24">
        <EmptyState
          title="Aucune commande en cours"
          description="Choisissez vos plats dans le menu pour obtenir votre code de retrait."
          action={
            onBackToMenu ? (
              <Button variant="primary" size="lg" onClick={onBackToMenu}>
                <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                <span>Voir le menu</span>
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const overdue = isPaymentPendingAlertOverdue(currentOrder, nowIso);
  // 5ter — Barre d'étapes horizontale : Reçue, Confirmée, En préparation, Prête
  const steps = [
    { key: 'recue', label: 'Reçue' },
    { key: 'confirmee', label: 'Confirmée' },
    { key: 'preparation', label: 'En préparation' },
    { key: 'prete', label: 'Prête' },
  ] as const;

  let currentStepIdx = 0;
  if (currentOrder.status === 'acceptee') currentStepIdx = 2;
  else if (currentOrder.status === 'prete' || currentOrder.status === 'remise') currentStepIdx = 3;
  else if (currentOrder.status === 'en_attente') currentStepIdx = 1;
  else currentStepIdx = 0;

  const etaLabel = currentOrder.pickupTimeIso
    ? new Date(currentOrder.pickupTimeIso).toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const statusSentence =
    currentOrder.status === 'prete'
      ? 'Votre commande est prête au comptoir.'
      : currentOrder.status === 'remise'
      ? 'Commande remise. Bon appétit !'
      : currentOrder.status === 'acceptee'
      ? etaLabel
        ? `Votre commande est en préparation, prête vers ${etaLabel}.`
        : 'Votre commande est en préparation.'
      : currentOrder.status === 'en_attente_paiement'
      ? 'Paiement en attente de confirmation.'
      : 'Votre commande a été reçue par le restaurant.';

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-40">
      {/* 1. Code de retrait 48px gras centré */}
      <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 text-center shadow-card">
        <p className="text-[14px] font-semibold text-[var(--text-secondary)]">
          Montrez ce code au comptoir
        </p>
        <p className="mt-2 font-mono-num text-[48px] font-extrabold leading-none tracking-tight text-[var(--text-primary)]">
          {currentOrder.ticketNumber}
        </p>

        {/* 2. Barre d'étapes horizontale (étape active en orange) */}
        {currentOrder.status !== 'annulee' && (
          <div className="mt-7 space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {steps.map((s, idx) => {
                const done = idx < currentStepIdx;
                const active = idx === currentStepIdx;
                return (
                  <div key={s.key} className="space-y-1.5">
                    <div
                      className="h-2.5 rounded-full transition-colors"
                      style={{
                        backgroundColor:
                          active || done ? brand : 'var(--surface-muted)',
                      }}
                    />
                    <p
                      className={`text-[14px] font-semibold ${
                        active || done
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {s.label}
                    </p>
                  </div>
                );
              })}
            </div>
            <p className="text-[14px] font-medium text-[var(--text-primary)]">
              {statusSentence}
            </p>
          </div>
        )}
      </div>

      {/* 3. Encadré ambre paiement en attente (> 5 min alerte) */}
      {currentOrder.status === 'en_attente_paiement' && (
        <InlineAlert
          tone={overdue ? 'danger' : 'warning'}
          title={
            overdue
              ? 'Le restaurant n’a pas encore répondu'
              : 'Paiement en attente de confirmation'
          }
          description={
            overdue
              ? 'Plus de 5 minutes se sont écoulées. Appelez le restaurant pour confirmer rapidement.'
              : 'La préparation démarrera dès la validation de votre paiement Orange Money.'
          }
        />
      )}

      {/* 5. Annulée ou vendue au comptoir */}
      {(currentOrder.status === 'annulee' || currentOrder.soldToCounterCustomer) && (
        <div className="space-y-4 rounded-[12px] border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 p-5 text-center">
          <p className="text-[18px] font-extrabold text-[var(--status-danger)]">
            Votre commande n’est plus disponible
          </p>
          <p className="text-[14px] text-[var(--text-primary)]">
            {currentOrder.soldToCounterCustomer
              ? 'Le délai de retrait étant dépassé, le plat a été vendu au comptoir.'
              : currentOrder.cancelReason || 'Le délai de retrait a expiré.'}
          </p>
          {(() => {
            const confirmedPaid = currentOrder.payments
              .filter((p) => p.confirmed && p.method !== 'avoir')
              .reduce((s, p) => s + p.amount, 0);
            if (confirmedPaid <= 0) return null;
            return (
              <p className="text-[14px] font-bold text-[var(--status-success)]">
                Votre paiement est gardé en avoir pour votre prochaine commande ({formatFcfa(confirmedPaid)}).
              </p>
            );
          })()}
          {onBackToMenu && (
            <Button variant="primary" onClick={onBackToMenu}>
              Revenir au menu
            </Button>
          )}
        </div>
      )}

      {/* 4. Deux boutons toujours visibles en bas */}
      <div className="fixed bottom-[68px] left-0 right-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--surface-card)]/95 px-4 py-3 backdrop-blur-sm">
        <div className="mx-auto grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
          {currentOrder.type === 'a_emporter' &&
            currentOrder.status !== 'annulee' &&
            currentOrder.status !== 'remise' && (
              <button
                type="button"
                disabled={Boolean(currentOrder.lateReported)}
                onClick={() => onReportLate(currentOrder.id)}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-bold text-[var(--text-primary)] disabled:opacity-50"
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>
                  {currentOrder.lateReported ? 'Déjà utilisé' : 'Je suis en retard (+10 min)'}
                </span>
              </button>
            )}

          <a
            href={`tel:${(db.restaurant.phone || '').replace(/\s+/g, '')}`}
            className={`flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[12px] px-4 text-[14px] font-bold transition ${
              overdue
                ? 'text-white shadow-sm'
                : 'border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
            }`}
            style={overdue ? { backgroundColor: brand } : undefined}
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span>Appeler le restaurant</span>
          </a>
        </div>
      </div>
    </div>
  );
};
