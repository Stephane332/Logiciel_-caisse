import React, { useMemo, useState } from 'react';
import { Ban, Download, Printer, Search, X } from 'lucide-react';
import { hasPermission } from '../core/auth';
import { formatFcfa } from '../core/money';
import { orderStatusLabel, orderTypeLabel } from '../core/orders';
import { buildReceiptText } from '../core/receipt';
import type { AppDatabase, Order, StaffUser } from '../core/types';
import { exportOrdersHistoryCsv } from '../services/exports';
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
          <h2 className="text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">Historique</h2>
          <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
            Aucune vente n’est supprimée : les annulations restent visibles et tracées.
          </p>
        </div>
        <button
          type="button"
          onClick={() => exportOrdersHistoryCsv(filteredOrders)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Exporter Excel (CSV)</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher ticket, plat ou client"
            aria-label="Rechercher dans l'historique"
            className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-white pl-10 pr-4 text-sm dark:border-[#334155] dark:bg-[#111827]"
          />
        </div>

        <select
          aria-label="Filtrer par source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
          className="min-h-[46px] rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-medium dark:border-[#334155] dark:bg-[#111827]"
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
          className="min-h-[46px] rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-medium dark:border-[#334155] dark:bg-[#111827]"
        >
          <option value="all">Tous statuts</option>
          <option value="valid">Valides</option>
          <option value="annulee">Annulées</option>
        </select>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E2E8F0] bg-white p-10 text-center dark:border-[#334155] dark:bg-[#111827]">
          <p className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Aucune vente correspondante
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white dark:border-[#334155] dark:bg-[#111827]">
          <table className="w-full min-w-[740px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#475569] dark:border-[#334155] dark:text-[#94A3B8]">
                <th className="px-4 py-3">Ticket</th>
                <th className="px-4 py-3">Heure</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Détail</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
              {filteredOrders.map((o) => (
                <tr key={o.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60">
                  <td className="px-4 py-3 font-mono-num font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {o.ticketNumber}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-xs text-[#475569] dark:text-[#94A3B8]">
                    {new Date(o.createdAt).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-4 py-3 text-[#475569] dark:text-[#94A3B8]">
                    {orderTypeLabel(o.type)}
                  </td>
                  <td className="max-w-[240px] px-4 py-3">
                    <p className="truncate text-[#0F172A] dark:text-[#F8FAFC]">
                      {o.lines.map((l) => `${l.quantity}x ${l.productName}`).join(', ')}
                    </p>
                    {o.cancelReason && (
                      <p className="truncate text-xs text-[#B42323] dark:text-[#FF9B9B]">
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
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatFcfa(o.total)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReceiptOrder(o)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:text-[#F8FAFC]"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ticket</span>
                      </button>
                      {canCancel && o.status !== 'annulee' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCancelTarget(o);
                            setCancelReason('');
                            setCancelError(null);
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E03131]/35 bg-[#E03131]/8 px-2.5 text-xs font-semibold text-[#B42323] hover:bg-[#E03131]/15 dark:text-[#FF9B9B]"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Annuler</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {receiptOrder && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 dark:border-[#334155] dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Réimpression · {receiptOrder.ticketNumber}
              </h3>
              <button
                type="button"
                onClick={() => setReceiptOrder(null)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[#475569] hover:bg-[#E2E8F0]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Fermer</span>
              </button>
            </div>
            <div id="printable-area" className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0B1120]">
              <pre className="whitespace-pre-wrap font-mono-num text-xs leading-relaxed text-[#0F172A] dark:text-[#F8FAFC]">
                {buildReceiptText(receiptOrder, db.restaurant)}
              </pre>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-bold text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Imprimer / PDF</span>
            </button>
          </div>
        </div>
      )}

      {cancelTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 dark:border-[#334155] dark:bg-[#111827]">
            <h3 className="text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Annuler la vente {cancelTarget.ticketNumber}
            </h3>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">
              Montant : <strong className="font-mono-num">{formatFcfa(cancelTarget.total)}</strong>. La vente restera visible et marquée annulée, et le stock sera restitué.
            </p>
            {cancelError && (
              <div className="mt-3">
                <InlineAlert tone="danger" title={cancelError} />
              </div>
            )}
            <label htmlFor="cancel-reason-input" className="mt-4 mb-1.5 block text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              Motif obligatoire
            </label>
            <input
              id="cancel-reason-input"
              type="text"
              placeholder="Ex. Erreur de saisie, client parti"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 text-sm dark:border-[#334155] dark:bg-[#1E293B]"
            />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-white text-sm font-semibold dark:border-[#334155] dark:bg-[#111827]"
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
