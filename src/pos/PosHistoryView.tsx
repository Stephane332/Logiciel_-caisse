import React, { useMemo, useState } from 'react';
import { Ban, Check, Copy, Download, ExternalLink, Printer, QrCode, Search, X } from 'lucide-react';
import { hasPermission } from '../core/auth';
import { formatFcfa } from '../core/money';
import { orderStatusLabel, orderTypeLabel } from '../core/orders';
import { buildDigitalReceiptUrl, buildReceiptText } from '../core/receipt';
import type { AppDatabase, Order, StaffUser } from '../core/types';
import { exportOrdersHistoryCsv } from '../services/exports';
import { QrCodeImg } from '../components/QrCodeImg';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface PosHistoryViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  onCancelOrder: (orderId: string, reason: string) => void;
}

export const PosHistoryView: React.FC<PosHistoryViewProps> = ({
  db,
  currentUser,
  onCancelOrder,
}) => {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'PC' | 'TEL' | 'APP'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'annulee'>('all');
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [receiptTab, setReceiptTab] = useState<'ticket' | 'qr'>('qr');
  const [copiedLink, setCopiedLink] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const canCancel = hasPermission(currentUser.role, 'cancel_sale');

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return db.orders.filter((o) => {
      if (sourceFilter !== 'all' && o.source !== sourceFilter) return false;
      if (statusFilter === 'valid' && o.status === 'annulee') return false;
      if (statusFilter === 'annulee' && o.status !== 'annulee') return false;
      if (q) {
        const hitTicket = o.ticketNumber.toLowerCase().includes(q);
        const hitClient = (o.customerName || '').toLowerCase().includes(q);
        const hitItem = o.lines.some((l) => l.productName.toLowerCase().includes(q));
        if (!hitTicket && !hitClient && !hitItem) return false;
      }
      return true;
    });
  }, [db.orders, search, sourceFilter, statusFilter]);

  const confirmCancel = () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      setCancelError('Un motif d’annulation est obligatoire.');
      return;
    }
    onCancelOrder(cancelTarget.id, cancelReason.trim());
    setCancelTarget(null);
    setCancelReason('');
    setCancelError(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">Historique</h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Aucune vente n’est supprimée : les annulations restent visibles et tracées.
          </p>
        </div>
        <button
          type="button"
          onClick={() => exportOrdersHistoryCsv(filteredOrders)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--border-subtle)] bg-[var(--surface-card)] dark:text-[var(--text-primary)]"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Exporter Excel (CSV)</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher ticket, plat ou client"
            aria-label="Rechercher dans l'historique"
            className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] pl-10 pr-4 text-sm bg-[var(--surface-card)]"
          />
        </div>

        <select
          aria-label="Filtrer par source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
          className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] px-3 text-sm font-medium bg-[var(--surface-card)]"
        >
          <option value="all">Toutes sources</option>
          <option value="PC">Caisse PC</option>
          <option value="TEL">Téléphone secours</option>
          <option value="APP">Application client</option>
        </select>

        <select
          aria-label="Filtrer par statut"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] px-3 text-sm font-medium bg-[var(--surface-card)]"
        >
          <option value="all">Tous statuts</option>
          <option value="valid">Valides</option>
          <option value="annulee">Annulées</option>
        </select>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-10 text-center bg-[var(--surface-card)]">
          <p className="text-base font-semibold text-[var(--text-primary)]">
            Aucune vente correspondante
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)]">
          <table className="w-full min-w-[740px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[14px] font-semibold text-[var(--text-secondary)] dark:text-[var(--text-secondary)]">
                <th className="px-4 py-3">Ticket</th>
                <th className="px-4 py-3">Heure</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Détail</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] dark:divide-[var(--border-subtle)]">
              {filteredOrders.map((o) => (
                <tr key={o.id} className="hover:bg-[var(--surface-canvas)] dark:hover:bg-[var(--surface-muted)]/60">
                  <td className="px-4 py-3 font-mono-num font-bold text-[var(--text-primary)]">
                    {o.ticketNumber}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-[14px] text-[var(--text-secondary)]">
                    {new Date(o.createdAt).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {orderTypeLabel(o.type)}
                  </td>
                  <td className="max-w-[240px] px-4 py-3">
                    <p className="truncate text-[var(--text-primary)]">
                      {o.lines.map((l) => `${l.quantity}x ${l.productName}`).join(', ')}
                    </p>
                    {o.cancelReason && (
                      <p className="truncate text-[14px] text-[#B42323] dark:text-[#FF9B9B]">
                        Motif : {o.cancelReason}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      tone={
                        o.status === 'annulee'
                          ? 'danger'
                          : o.status === 'remise' || o.status === 'prete'
                          ? 'success'
                          : 'warning'
                      }
                      label={orderStatusLabel(o.status)}
                    />
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[var(--text-primary)]">
                    {formatFcfa(o.total)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptTab('qr');
                          setCopiedLink(false);
                          setReceiptOrder(o);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reçu & QR</span>
                      </button>
                      {canCancel && o.status !== 'annulee' && (() => {
                        const orderDayClosed = db.sessions.some(
                          (s) => s.dayKey === o.dayKey && s.status === 'closed'
                        );
                        return (
                          <button
                            type="button"
                            disabled={orderDayClosed}
                            title={
                              orderDayClosed
                                ? 'Journée clôturée — rouvrez-la dans Clôture pour modifier'
                                : undefined
                            }
                            onClick={() => {
                              setCancelTarget(o);
                              setCancelReason('');
                              setCancelError(null);
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E03131]/35 bg-[#E03131]/8 px-2.5 text-[14px] font-semibold text-[#B42323] hover:bg-[#E03131]/15 disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#FF9B9B]"
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Annuler</span>
                          </button>
                        );
                      })()}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {receiptOrder && (() => {
        const receiptUrl = buildDigitalReceiptUrl(receiptOrder, db.restaurant);
        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
            <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-elevated">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Reçu · {receiptOrder.ticketNumber}
                </h3>
                <button
                  type="button"
                  onClick={() => setReceiptOrder(null)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Fermer</span>
                </button>
              </div>

              <div className="mt-4 flex rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-1">
                <button
                  type="button"
                  onClick={() => setReceiptTab('qr')}
                  className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition ${
                    receiptTab === 'qr'
                      ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  <span>QR Numérique</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptTab('ticket')}
                  className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition ${
                    receiptTab === 'ticket'
                      ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Ticket texte</span>
                </button>
              </div>

              {receiptTab === 'qr' && (
                <div className="mt-4 flex flex-col items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-5 text-center">
                  <QrCodeImg
                    value={receiptUrl}
                    size={200}
                    alt={`QR Reçu ${receiptOrder.ticketNumber}`}
                  />
                  <p className="mt-3 text-[13px] font-semibold text-[var(--text-primary)]">
                    À scanner par le client pour afficher son reçu numérique
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (typeof navigator === 'undefined' || !navigator.clipboard) return;
                        try {
                          await navigator.clipboard.writeText(receiptUrl);
                          setCopiedLink(true);
                          window.setTimeout(() => setCopiedLink(false), 2000);
                        } catch {
                          // Ignoré
                        }
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[var(--status-success)]" aria-hidden="true" />
                          <span>Lien copié</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copier le lien</span>
                        </>
                      )}
                    </button>
                    <a
                      href={receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Aperçu reçu</span>
                    </a>
                  </div>
                </div>
              )}

              <div
                id="printable-area"
                className={`${receiptTab === 'ticket' ? 'mt-4 block' : 'hidden print:block'} rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4`}
              >
                <pre className="whitespace-pre-wrap font-mono-num text-[14px] leading-relaxed text-[var(--text-primary)]">
                  {buildReceiptText(receiptOrder, db.restaurant)}
                </pre>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--text-primary)] px-4 text-sm font-bold text-[var(--ink-inverse)]"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Imprimer / PDF</span>
              </button>
            </div>
          </div>
        );
      })()}

      {cancelTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] p-6 bg-[var(--surface-card)]">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Annuler la vente {cancelTarget.ticketNumber}
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Montant : <strong className="font-mono-num">{formatFcfa(cancelTarget.total)}</strong>. La vente restera visible et marquée annulée, et le stock sera restitué.
            </p>
            {cancelError && (
              <div className="mt-3">
                <InlineAlert tone="danger" title={cancelError} />
              </div>
            )}
            <label htmlFor="cancel-reason-input" className="mt-4 mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              Motif obligatoire
            </label>
            <input
              id="cancel-reason-input"
              type="text"
              placeholder="Ex. Erreur de saisie, client parti"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm dark:bg-[var(--surface-muted)]"
            />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[48px] rounded-xl border border-[var(--border-subtle)] text-sm font-semibold bg-[var(--surface-card)]"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={confirmCancel}
                className="min-h-[48px] rounded-xl bg-[#E03131] text-sm font-bold text-white hover:bg-[#C62828]"
              >
                Confirmer l’annulation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
