import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Navigation,
  Phone,
  QrCode,
  RefreshCw,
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
import { buildDigitalReceiptUrl } from '../core/receipt';
import { getServerNowIso } from '../services/clock';
import type { AppDatabase, CustomerProfile, Order } from '../core/types';
import { InlineAlert } from '../components/StatusLabel';
import { QrCodeImg } from '../components/QrCodeImg';
import { Button, EmptyState } from '../components/ui';
import {
  getPhoneNotificationPermission,
  sendClientPhoneNotification,
  type PhoneNotificationPermission,
} from '../components/ClientToast';
import { subscribeDeviceToWebPush } from '../services/pushClient';
import { playReadyCelebrationSound } from '../services/sound';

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
  onStartNewOrder?: () => void;
  onOpenHistory?: () => void;
  onReportLate: (orderId: string) => void;
  onReconfirmPayment?: (orderId: string, referenceNote?: string) => void;
  onReorder: (order: Order) => void;
  onDeleteMyData: () => void;
  onOpenGuidance?: () => void;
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
  onStartNewOrder,
  onOpenHistory,
  onReportLate,
  onReconfirmPayment,
  onReorder,
  onDeleteMyData,
  onOpenGuidance,
  onOpenPrivacy,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refInput, setRefInput] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notifPerm, setNotifPerm] = useState<PhoneNotificationPermission>(() =>
    getPhoneNotificationPermission()
  );

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const myOrders = useMemo(
    () => db.orders.filter((o) => o.customerDeviceId === deviceId),
    [db.orders, deviceId]
  );
  const myNotifs = useMemo(
    () => db.notifications.filter((n) => n.target === 'client' && n.customerDeviceId === deviceId),
    [db.notifications, deviceId]
  );
  const creditBalance = computeCustomerCreditBalance(db.credits, deviceId);
  const activeOrder = myOrders.find(
    (o) =>
      o.status === 'prete' ||
      o.status === 'acceptee' ||
      o.status === 'en_attente' ||
      o.status === 'en_attente_paiement'
  );

  const currentOrder =
    (activeOrderId ? myOrders.find((o) => o.id === activeOrderId) : null) ||
    activeOrder ||
    null;
  const nowIso = getServerNowIso();
  const brand = db.restaurant.primaryColor || '#E8590C';

  const [notifMsg, setNotifMsg] = useState<string | null>(null);
  const [notifBusy, setNotifBusy] = useState(false);
  const [qrOpenOrderId, setQrOpenOrderId] = useState<string | null>(null);
  const [copiedReceiptLink, setCopiedReceiptLink] = useState(false);

  const currentReceiptUrl = useMemo(() => {
    if (!currentOrder) return '';
    return buildDigitalReceiptUrl(currentOrder, db.restaurant);
  }, [currentOrder, db.restaurant]);

  const handleCopyReceiptLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedReceiptLink(true);
      window.setTimeout(() => setCopiedReceiptLink(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleEnableNotifications = async () => {
    setNotifBusy(true);
    setNotifMsg(null);
    const result = await subscribeDeviceToWebPush({
      restaurantId: db.restaurant.restaurant_id,
      role: 'client',
      deviceId,
    });
    setNotifBusy(false);
    setNotifPerm(result.permission);
    setNotifMsg(result.message);
    if (result.permission === 'granted') {
      sendClientPhoneNotification(
        'Notifications activées',
        'Vous serez averti dès que le statut de votre commande évolue.',
        'innova-notif-welcome'
      );
    }
  };

  if (section === 'history') {
    return (
      <div className="mx-auto max-w-2xl space-y-5 pb-24">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="font-display text-[24px] font-bold tracking-tight text-[var(--text-primary)]">
              Historique des commandes
            </h2>
            <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
              Consultez vos tickets, vos reçus QR et recommandez rapidement.
            </p>
          </div>
          {creditBalance > 0 && (
            <p className="font-mono-num text-[14px] font-bold text-[var(--status-success)]">
              Avoir disponible : {formatFcfa(creditBalance)}
            </p>
          )}
        </div>

        {myNotifs.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-[14px] font-bold text-[var(--text-primary)]">
                <Bell className="h-4 w-4" style={{ color: brand }} aria-hidden="true" />
                <span>Messages du restaurant · {myNotifs.length}</span>
              </p>
              {unreadNotifs > 0 && onMarkAlertsRead && (
                <button
                  type="button"
                  onClick={onMarkAlertsRead}
                  className="text-[13px] font-semibold underline"
                  style={{ color: brand }}
                >
                  Marquer lu
                </button>
              )}
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {myNotifs.slice(0, 4).map((n) => (
                <div key={n.id} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="text-[14px] font-semibold text-[var(--text-primary)]">{n.title}</p>
                  <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{n.body}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeOrder && (
          <button
            type="button"
            onClick={() => onSelectOrder(activeOrder.id)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl bg-[#1B1712] px-5 py-4 text-left text-[#F5F1EB] shadow-card transition hover:brightness-105"
          >
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#CFC6BA]">
                Commande en cours
              </p>
              <p className="mt-0.5 font-mono-num text-[22px] font-extrabold text-white">
                {activeOrder.ticketNumber}
              </p>
            </div>
            <span
              className="rounded-lg px-3 py-1.5 text-[13px] font-bold text-white"
              style={{
                backgroundColor:
                  activeOrder.status === 'prete' ? 'var(--status-success)' : brand,
              }}
            >
              {orderStatusLabel(activeOrder.status)}
            </span>
          </button>
        )}

        {myOrders.length === 0 ? (
          <EmptyState
            title="Aucune commande enregistrée"
            description="Votre historique apparaîtra ici après votre première commande."
            action={
              onBackToMenu ? (
                <Button variant="primary" onClick={onBackToMenu}>
                  Voir le menu
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {myOrders.map((o) => {
              const isDone = o.status === 'remise';
              const isOrderCancelled = o.status === 'annulee' || Boolean(o.soldToCounterCustomer);
              const isInProgress = !isDone && !isOrderCancelled;
              const statusColor = isOrderCancelled
                ? 'var(--status-danger)'
                : o.status === 'prete' || isDone
                ? 'var(--status-success)'
                : 'var(--status-warning)';
              const statusText = isDone
                ? 'Terminée'
                : isOrderCancelled
                ? 'Annulée'
                : orderStatusLabel(o.status);
              return (
                <div
                  key={o.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card transition hover:shadow-elevated"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono-num text-[18px] font-extrabold text-[var(--text-primary)]">
                        {o.ticketNumber}
                      </p>
                      <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                        {new Date(o.createdAt).toLocaleDateString('fr-FR')} · {orderTypeLabel(o.type)} ·{' '}
                        <strong className="whitespace-nowrap font-bold tabular-nums text-[var(--text-primary)]">
                          {formatFcfa(o.total)}
                        </strong>
                      </p>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-[13px] font-bold" style={{ color: statusColor }}>
                      {statusText}
                    </span>
                  </div>
                  <p className="mt-2 text-[14px] text-[var(--text-primary)]">
                    {o.lines.map((l) => `${l.quantity}× ${l.productName}`).join(', ')}
                  </p>
                  <div className="mt-3.5 flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => onSelectOrder(o.id)}>
                      {isInProgress ? 'Suivre' : 'Voir le détail'}
                    </Button>
                    {!isOrderCancelled && (
                      <a
                        href={buildDigitalReceiptUrl(o, db.restaurant)}
                        className="inline-flex min-h-[46px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
                      >
                        <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Reçu</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onReorder(o)}
                      className="inline-flex min-h-[46px] items-center gap-1.5 rounded-xl px-4 text-[14px] font-bold text-white transition hover:brightness-110 active:scale-95"
                      style={{ backgroundColor: brand }}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>{isInProgress ? 'Recommander' : 'Nouvelle identique'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {customer && (
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Coordonnées enregistrées : <strong className="text-[var(--text-primary)]">{customer.name}</strong> · {customer.phone}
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

  // Vue suivi vide (aucune commande active)
  if (!currentOrder) {
    return (
      <div className="mx-auto max-w-2xl pb-24">
        <EmptyState
          title="Aucune commande en cours"
          description={
            myOrders.length > 0
              ? 'Vos commandes précédentes sont terminées et enregistrées dans votre historique.'
              : 'Ajoutez un article depuis le menu pour obtenir votre code de suivi.'
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {onBackToMenu && (
                <button
                  type="button"
                  onClick={onBackToMenu}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 text-[14px] font-bold text-white transition hover:brightness-110"
                  style={{ backgroundColor: brand }}
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>Nouvelle commande</span>
                </button>
              )}
              {myOrders.length > 0 && onOpenHistory && (
                <Button variant="secondary" onClick={onOpenHistory}>
                  Voir l’historique
                </Button>
              )}
            </div>
          }
        />
      </div>
    );
  }

  const overdue = isPaymentPendingAlertOverdue(currentOrder, nowIso);
  const isCancelled = currentOrder.status === 'annulee' || Boolean(currentOrder.soldToCounterCustomer);
  const isReady = currentOrder.status === 'prete';
  const isDelivered = currentOrder.status === 'remise';

  const steps = [
    { key: 'recue', label: 'Reçue' },
    { key: 'confirmee', label: 'Confirmée' },
    { key: 'preparation', label: 'En préparation' },
    { key: 'prete', label: 'Prête' },
  ] as const;

  let currentStepIdx = 0;
  if (currentOrder.status === 'acceptee') currentStepIdx = 2;
  else if (isReady || isDelivered) currentStepIdx = 3;
  else if (currentOrder.status === 'en_attente') currentStepIdx = 1;
  else currentStepIdx = 0;

  const progressPercent = (currentStepIdx / (steps.length - 1)) * 100;

  const etaMs = currentOrder.pickupTimeIso ? new Date(currentOrder.pickupTimeIso).getTime() : null;
  const remainingMins = etaMs ? Math.max(0, Math.ceil((etaMs - nowMs) / 60_000)) : null;
  const etaLabel = etaMs
    ? new Date(etaMs).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : null;

  const isQueued = currentOrder.syncStatus === 'queued';
  const statusHeadline = isCancelled
    ? 'Commande clôturée'
    : isReady
    ? 'Commande prête au comptoir'
    : isDelivered
    ? 'Commande remise — merci !'
    : isQueued
    ? 'En attente d’envoi au restaurant'
    : currentOrder.status === 'acceptee'
    ? 'Préparation en cours'
    : currentOrder.status === 'en_attente_paiement'
    ? 'Paiement en attente de validation'
    : 'Commande reçue';

  const statusDetail = isCancelled
    ? currentOrder.soldToCounterCustomer
      ? 'Le délai de retrait étant dépassé, les articles ont été remis en vente au comptoir.'
      : currentOrder.cancelReason || 'Cette commande a été annulée.'
    : isReady
    ? 'Présentez votre code ci-dessous au comptoir pour retirer votre commande.'
    : isDelivered
    ? 'Tout est terminé : votre commande a bien été remise. Vous pouvez consulter le récapitulatif ci-dessous ou passer une nouvelle commande.'
    : isQueued
    ? 'Votre commande est sauvegardée sur votre téléphone mais n’a pas encore atteint la caisse. Gardez internet actif : l’envoi est relancé automatiquement.'
    : currentOrder.status === 'acceptee'
    ? remainingMins !== null && etaLabel
      ? remainingMins > 0
        ? `Retrait estimé vers ${etaLabel} (environ ${remainingMins} min).`
        : `Heure estimée atteinte (${etaLabel}).`
      : 'Votre commande est en cours de préparation par le restaurant.'
    : currentOrder.status === 'en_attente_paiement'
    ? overdue
      ? 'Plus de 5 minutes se sont écoulées. Contactez le restaurant pour confirmer rapidement.'
      : 'La préparation démarrera dès validation de votre paiement Orange Money.'
    : 'Le restaurant a bien reçu votre commande.';

  const accentColor = isCancelled
    ? 'var(--status-danger)'
    : isQueued
    ? 'var(--status-warning)'
    : isReady || isDelivered
    ? 'var(--status-success)'
    : brand;

  const completedAtLabel =
    isDelivered && currentOrder.updatedAt
      ? `${new Date(currentOrder.updatedAt).toLocaleDateString('fr-FR')} à ${new Date(
          currentOrder.updatedAt
        ).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
      : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-24">
      {/* Carte de suivi principale, sobre et lisible */}
      <section
        aria-label={isDelivered ? 'Récapitulatif de commande terminée' : 'Suivi de commande'}
        className={`relative overflow-hidden rounded-2xl border bg-[var(--surface-card)] shadow-card ${
          isReady || isDelivered ? 'border-[var(--status-success)]/55' : 'border-[var(--border-subtle)]'
        }`}
      >
        <div
          className={`border-b border-[var(--border-subtle)] px-6 py-4 ${
            isDelivered ? 'bg-[var(--status-success)]/8' : 'bg-[var(--surface-canvas)]/55'
          }`}
        >
          <p
            className="text-[12px] font-bold uppercase tracking-[0.12em]"
            style={{ color: accentColor }}
          >
            {isDelivered
              ? 'Commande terminée'
              : isCancelled
              ? 'Annulée'
              : orderStatusLabel(currentOrder.status)}
          </p>
          <h2 className="font-display mt-1 flex items-center gap-2 text-[24px] font-bold tracking-tight text-[var(--text-primary)]">
            {isDelivered && (
              <CheckCircle2
                className="h-6 w-6 shrink-0 text-[var(--status-success)]"
                aria-hidden="true"
              />
            )}
            <span>{statusHeadline}</span>
          </h2>
          <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
            {statusDetail}
          </p>
        </div>

        {/* Code de retrait / Récapitulatif */}
        <div className="px-6 py-6 text-center">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--text-secondary)]">
            {isDelivered || isCancelled
              ? 'Récapitulatif du ticket'
              : currentOrder.type === 'livraison'
              ? 'Numéro de commande'
              : 'Code de retrait'}
          </p>
          <p className="mt-2 font-mono-num text-[48px] font-extrabold leading-none tracking-tight text-[var(--text-primary)]">
            {currentOrder.ticketNumber}
          </p>
          {completedAtLabel && (
            <p className="mt-3 text-[13px] font-semibold text-[var(--status-success)]">
              Remise le {completedAtLabel}
            </p>
          )}
          {remainingMins !== null && etaLabel && !isCancelled && !isDelivered && !isReady && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--text-secondary)]">
              <Clock className="h-4 w-4" style={{ color: brand }} aria-hidden="true" />
              <span>
                {remainingMins > 0
                  ? `Estimé à ${etaLabel} (~${remainingMins} min)`
                  : `Heure estimée : ${etaLabel}`}
              </span>
            </p>
          )}
        </div>

        {/* Séparateur perforé */}
        <div className="relative flex items-center">
          <div
            className="pointer-events-none absolute -left-3 h-6 w-6 rounded-full border-r border-[var(--border-subtle)] bg-[var(--surface-canvas)]"
            aria-hidden="true"
          />
          <div className="mx-6 w-full border-t border-dashed border-[var(--border-subtle)]" />
          <div
            className="pointer-events-none absolute -right-3 h-6 w-6 rounded-full border-l border-[var(--border-subtle)] bg-[var(--surface-canvas)]"
            aria-hidden="true"
          />
        </div>

        {/* Progression 4 étapes (uniquement pendant le suivi actif) */}
        {!isCancelled && !isDelivered && (
          <div className="px-5 py-6 sm:px-6">
            <div className="relative flex items-start justify-between">
              <div className="absolute left-4 right-4 top-4 h-[3px] rounded-full bg-[var(--surface-muted)]" />
              <motion.div
                className="absolute left-4 top-4 h-[3px] rounded-full"
                style={{ backgroundColor: accentColor }}
                initial={{ width: 0 }}
                animate={{ width: `calc((100% - 2rem) * ${progressPercent / 100})` }}
                transition={{ type: 'spring', stiffness: 240, damping: 28 }}
              />
              {steps.map((s, idx) => {
                const done =
                  idx < currentStepIdx || (idx === currentStepIdx && (isReady || isDelivered));
                const active = idx === currentStepIdx && !isReady && !isDelivered;
                return (
                  <div key={s.key} className="relative z-10 flex flex-1 flex-col items-center gap-2">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-full border-2 font-mono-num text-[13px] font-bold transition-colors ${
                        done || active
                          ? 'border-transparent text-white shadow-sm'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)]'
                      }`}
                      style={done || active ? { backgroundColor: accentColor } : undefined}
                    >
                      {done ? <Check className="h-4 w-4" strokeWidth={2.75} aria-hidden="true" /> : idx + 1}
                    </div>
                    <span
                      className={`text-center text-[12px] font-semibold leading-tight sm:text-[13px] ${
                        done || active
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {s.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Détail de la commande */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-canvas)]/45 px-6 py-4">
          <div className="space-y-1.5 text-[14px]">
            {currentOrder.lines.map((l) => (
              <div key={l.id} className="flex items-start justify-between gap-2">
                <span className="min-w-0 text-[var(--text-primary)]">
                  <strong className="font-mono-num">{l.quantity}×</strong> {l.productName}
                  {l.note && (
                    <span className="block text-[12px] text-[var(--text-secondary)]">
                      {l.note}
                    </span>
                  )}
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono-num font-semibold text-[var(--text-secondary)]">
                  {formatFcfa(l.unitPrice * l.quantity)}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[15px] font-extrabold">
            <span className="text-[var(--text-primary)]">{orderTypeLabel(currentOrder.type)}</span>
            <span className="shrink-0 whitespace-nowrap font-mono-num text-[var(--text-primary)]">
              Total · {formatFcfa(currentOrder.total)}
            </span>
          </div>

          {!isCancelled && currentReceiptUrl && (() => {
            const isQrOpen = isDelivered
              ? qrOpenOrderId !== '__hidden__'
              : qrOpenOrderId === currentOrder.id;
            return (
              <div className="mt-3 border-t border-dashed border-[var(--border-subtle)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDelivered) {
                        setQrOpenOrderId((prev) =>
                          prev === '__hidden__' ? currentOrder.id : '__hidden__'
                        );
                      } else {
                        setQrOpenOrderId((prev) =>
                          prev === currentOrder.id ? null : currentOrder.id
                        );
                      }
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[13.5px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
                  >
                    <QrCode className="h-4 w-4 shrink-0" style={{ color: brand }} aria-hidden="true" />
                    <span>
                      {isQrOpen ? 'Masquer le code QR du reçu' : 'Reçu numérique (QR)'}
                    </span>
                  </button>
                  <a
                    href={currentReceiptUrl}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3 text-[13.5px] font-bold transition hover:underline"
                    style={{ color: brand }}
                  >
                    <span>Ouvrir le reçu</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>

                {isQrOpen && (
                  <div className="mt-3 flex flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-center sm:flex-row sm:text-left">
                    <QrCodeImg
                      value={currentReceiptUrl}
                      size={136}
                      alt={`Code QR du reçu ${currentOrder.ticketNumber}`}
                      className="shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-[14px] font-bold text-[var(--text-primary)]">
                        Reçu numérique vérifié · {currentOrder.ticketNumber}
                      </p>
                      <p className="text-[13px] leading-snug text-[var(--text-secondary)]">
                        Scannez ce code QR depuis n’importe quel téléphone pour ouvrir, partager ou imprimer votre justificatif d’achat.
                      </p>
                      <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
                        <button
                          type="button"
                          onClick={() => handleCopyReceiptLink(currentReceiptUrl)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{copiedReceiptLink ? 'Lien copié' : 'Copier le lien'}</span>
                        </button>
                        <a
                          href={currentReceiptUrl}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-bold text-white"
                          style={{ backgroundColor: brand }}
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Voir le reçu complet</span>
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </section>

      {/* Alertes navigateur opt-in */}
      {!isCancelled && !isDelivered && notifPerm !== 'unsupported' && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3.5 shadow-card">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
              style={{
                backgroundColor: notifPerm === 'granted' ? 'var(--status-success)' : brand,
              }}
            >
              {notifPerm === 'granted' ? (
                <BellRing className="h-5 w-5" aria-hidden="true" />
              ) : notifPerm === 'denied' ? (
                <BellOff className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Bell className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-[var(--text-primary)]">
                {notifPerm === 'granted'
                  ? 'Alertes activées'
                  : notifPerm === 'denied'
                  ? 'Alertes bloquées'
                  : 'Notifications de suivi'}
              </p>
              <p className="text-[13px] leading-snug text-[var(--text-secondary)]">
                {notifMsg
                  ? notifMsg
                  : notifPerm === 'granted'
                  ? 'Vous serez prévenu dès que la commande avance.'
                  : notifPerm === 'denied'
                  ? 'Autorisez les notifications dans les réglages du navigateur.'
                  : 'Recevez une alerte lorsque votre commande est prête.'}
              </p>
            </div>
          </div>

          {notifPerm === 'default' ? (
            <button
              type="button"
              disabled={notifBusy}
              onClick={handleEnableNotifications}
              className="shrink-0 rounded-xl px-4 py-2 text-[13px] font-bold text-white transition hover:brightness-110 active:scale-95 disabled:opacity-55"
              style={{ backgroundColor: brand }}
            >
              {notifBusy ? '…' : 'Activer'}
            </button>
          ) : notifPerm === 'granted' ? (
            <button
              type="button"
              onClick={() => {
                playReadyCelebrationSound();
                sendClientPhoneNotification(
                  'Test d’alerte — Innova Group',
                  'Votre téléphone sonnera et vibrera ainsi quand votre commande sera prête.',
                  'innova-notif-test',
                  { sticky: true }
                );
              }}
              className="shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 py-2 text-[12.5px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
            >
              Tester
            </button>
          ) : null}
        </div>
      )}

      {currentOrder.status === 'en_attente_paiement' && onReconfirmPayment && (
        <section
          className={`overflow-hidden rounded-2xl border bg-[var(--surface-card)] shadow-card ${
            overdue
              ? 'border-[var(--status-danger)]/45'
              : 'border-[var(--status-warning)]/45'
          }`}
        >
          <div
            className={`px-4 py-3 sm:px-5 ${
              overdue
                ? 'bg-[var(--status-danger)]/10'
                : 'bg-[var(--status-warning)]/12'
            }`}
          >
            <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
              {overdue
                ? 'Le restaurant n’a pas encore confirmé votre paiement'
                : 'Déjà payé par Orange Money ?'}
            </h3>
            <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">
              {overdue
                ? 'Plus de 5 minutes se sont écoulées. Renvoyez une vérification avec la référence du SMS reçu (facultatif) ou appelez le restaurant.'
                : 'Si le restaurant ne voit pas encore votre paiement, renvoyez une vérification avec la référence du SMS (facultatif). Ne saisissez jamais votre code secret.'}
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <input
                type="text"
                maxLength={48}
                value={refInput}
                onChange={(e) => setRefInput(e.target.value)}
                placeholder="Ex. OM261226.1234"
                aria-label="Référence SMS Orange Money"
                className="min-h-[46px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 font-mono-num text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
              />
              <button
                type="button"
                disabled={(currentOrder.paymentReconfirmCount ?? 0) >= 10}
                onClick={() => {
                  onReconfirmPayment(currentOrder.id, refInput);
                  setRefInput('');
                }}
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-[14px] font-bold text-white transition hover:brightness-110 active:scale-[0.99] disabled:opacity-45"
                style={{ backgroundColor: brand }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Reconfirmer mon paiement</span>
              </button>
            </div>

            {currentOrder.paymentReconfirmedAt && (
              <p className="mt-2.5 text-[13px] font-semibold text-[var(--status-success)]">
                Relance envoyée à{' '}
                {new Date(currentOrder.paymentReconfirmedAt).toLocaleTimeString('fr-FR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {currentOrder.paymentReconfirmCount && currentOrder.paymentReconfirmCount > 1
                  ? ` (${currentOrder.paymentReconfirmCount}×)`
                  : ''}
                {currentOrder.paymentReferenceNote
                  ? ` · Réf. ${currentOrder.paymentReferenceNote}`
                  : ''}
              </p>
            )}
          </div>
        </section>
      )}

      {currentOrder.status === 'en_attente_paiement' && !onReconfirmPayment && (
        <InlineAlert
          tone={overdue ? 'danger' : 'warning'}
          title={
            overdue
              ? 'Le restaurant n’a pas encore confirmé'
              : 'Paiement en attente de confirmation'
          }
          description="Contactez le restaurant si vous avez déjà effectué le transfert."
        />
      )}

      {isCancelled && (
        <div className="space-y-3 rounded-2xl border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 p-5 text-center">
          {(() => {
            const confirmedPaid = currentOrder.payments
              .filter((p) => p.confirmed && p.method !== 'avoir')
              .reduce((s, p) => s + p.amount, 0);
            if (confirmedPaid <= 0) return null;
            return (
              <p className="text-[14px] font-bold text-[var(--status-success)]">
                Votre paiement est conservé en avoir ({formatFcfa(confirmedPaid)}).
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

      {/* Actions bas de page intégrées dans le flux (évite le double empilement fixe sur mobile) */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card">
        {isDelivered || isCancelled ? (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => (onStartNewOrder ? onStartNewOrder() : onBackToMenu?.())}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-[14px] font-bold text-white transition hover:brightness-110 active:scale-[0.99]"
              style={{ backgroundColor: brand }}
            >
              <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Nouvelle commande</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenHistory?.()}
              className="flex min-h-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-5 text-[14px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
            >
              <span>Historique</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {currentOrder.type === 'a_emporter' && (
              <button
                type="button"
                disabled={Boolean(currentOrder.lateReported)}
                onClick={() => onReportLate(currentOrder.id)}
                className="col-span-2 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-50"
              >
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {currentOrder.lateReported ? 'Retard signalé' : 'Je suis en retard (+10 min)'}
                </span>
              </button>
            )}

            {onOpenGuidance && (
              <button
                type="button"
                onClick={onOpenGuidance}
                className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
              >
                <Navigation className="h-4 w-4 shrink-0" style={{ color: brand }} aria-hidden="true" />
                <span className="truncate">Me guider</span>
              </button>
            )}

            <a
              href={`tel:${(db.restaurant.phone || '').replace(/\s+/g, '')}`}
              className={`flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl px-3 text-[14px] font-bold transition hover:brightness-105 ${
                !onOpenGuidance ? 'col-span-2' : ''
              } ${
                overdue
                  ? 'text-white shadow-sm'
                  : 'border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
              }`}
              style={overdue ? { backgroundColor: brand } : undefined}
            >
              <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Appeler</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
