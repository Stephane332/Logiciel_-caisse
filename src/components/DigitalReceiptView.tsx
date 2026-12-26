import React, { useState } from 'react';
import {
  Check,
  Printer,
  Share2,
  Store,
  MapPin,
  Phone,
  Clock,
  Receipt,
  ArrowLeft,
} from 'lucide-react';
import { formatFcfa } from '../core/money';
import { orderStatusLabel, orderTypeLabel } from '../core/orders';
import type { DigitalReceiptSnapshot } from '../core/receipt';

interface DigitalReceiptViewProps {
  snapshot: DigitalReceiptSnapshot;
  onOpenMenu: () => void;
}

export const DigitalReceiptView: React.FC<DigitalReceiptViewProps> = ({
  snapshot,
  onOpenMenu,
}) => {
  const [sharedOk, setSharedOk] = useState(false);

  const formattedDate = new Date(snapshot.createdAt).toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const handleShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const summary = `${snapshot.restaurantName} · Reçu ${snapshot.ticketNumber} (${formatFcfa(snapshot.total)})`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: summary, text: summary, url });
        setSharedOk(true);
        window.setTimeout(() => setSharedOk(false), 2500);
        return;
      } catch {
        // Fallback vers copie presse-papiers ci-dessous
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && url) {
      try {
        await navigator.clipboard.writeText(url);
        setSharedOk(true);
        window.setTimeout(() => setSharedOk(false), 2500);
      } catch {
        // Ignoré
      }
    }
  };

  const brand = snapshot.primaryColor || '#E8590C';

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] px-4 py-6 text-[var(--text-primary)] sm:py-10">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center justify-between gap-2 print:hidden">
          <button
            type="button"
            onClick={onOpenMenu}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Menu du restaurant</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[13px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
            >
              {sharedOk ? (
                <>
                  <Check className="h-4 w-4 text-[var(--status-success)]" />
                  <span>Lien copié</span>
                </>
              ) : (
                <>
                  <Share2 className="h-4 w-4" />
                  <span>Partager</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold text-white shadow-sm transition hover:opacity-95"
              style={{ backgroundColor: brand }}
            >
              <Printer className="h-4 w-4" />
              <span>Imprimer / PDF</span>
            </button>
          </div>
        </div>

        <article
          id="printable-area"
          className="overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-card"
        >
          <div className="h-1.5 w-full" style={{ backgroundColor: brand }} />

          <div className="border-b border-dashed border-[var(--border-subtle)] px-6 py-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                  <Receipt className="h-3.5 w-3.5" style={{ color: brand }} />
                  <span>Reçu numérique</span>
                </div>
                <h1 className="font-display mt-1 text-[24px] font-bold leading-tight text-[var(--text-primary)]">
                  {snapshot.restaurantName}
                </h1>
              </div>

              <span className="font-mono-num shrink-0 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-3 py-1.5 text-[15px] font-extrabold text-[var(--text-primary)]">
                {snapshot.ticketNumber}
              </span>
            </div>

            {(snapshot.restaurantAddress || snapshot.restaurantPhone) && (
              <div className="mt-3 space-y-1 text-[13px] text-[var(--text-secondary)]">
                {snapshot.restaurantAddress && (
                  <p className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>{snapshot.restaurantAddress}</span>
                  </p>
                )}
                {snapshot.restaurantPhone && (
                  <p className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-mono-num">{snapshot.restaurantPhone}</span>
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2 rounded-[12px] bg-[var(--surface-muted)] p-3 text-[12px]">
              <div>
                <p className="text-[var(--text-secondary)]">Date & heure</p>
                <p className="mt-0.5 flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                  <span>{formattedDate}</span>
                </p>
              </div>
              <div>
                <p className="text-[var(--text-secondary)]">Service</p>
                <p className="mt-0.5 font-semibold text-[var(--text-primary)]">
                  {orderTypeLabel(snapshot.type)} · {orderStatusLabel(snapshot.status)}
                </p>
              </div>
              {snapshot.customerName && (
                <div>
                  <p className="text-[var(--text-secondary)]">Client</p>
                  <p className="mt-0.5 font-semibold text-[var(--text-primary)]">
                    {snapshot.customerName}
                  </p>
                </div>
              )}
              {snapshot.cashierName && (
                <div>
                  <p className="text-[var(--text-secondary)]">Opérateur</p>
                  <p className="mt-0.5 font-semibold text-[var(--text-primary)]">
                    {snapshot.cashierName}
                  </p>
                </div>
              )}
            </div>

            {snapshot.status === 'annulee' && (
              <div className="mt-3 rounded-[10px] border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 px-3 py-2 text-center text-[13px] font-bold text-[var(--status-danger)]">
                TICKET ANNULÉ
              </div>
            )}
          </div>

          <div className="border-b border-dashed border-[var(--border-subtle)] px-6 py-5">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
              Détail de la commande
            </h2>
            <ul className="mt-3 space-y-2.5">
              {snapshot.lines.map((line, idx) => (
                <li key={`${line.name}-${idx}`} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                      <span className="font-mono-num mr-1.5 font-bold" style={{ color: brand }}>
                        {line.quantity}×
                      </span>
                      {line.name}
                    </p>
                    {line.note && (
                      <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                        Note : {line.note}
                      </p>
                    )}
                  </div>
                  <span className="font-mono-num shrink-0 text-[14px] font-bold text-[var(--text-primary)]">
                    {formatFcfa(line.unitPrice * line.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="border-b border-dashed border-[var(--border-subtle)] px-6 py-4 space-y-2 text-[14px]">
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span>Sous-total articles</span>
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                {formatFcfa(snapshot.subtotal)}
              </span>
            </div>
            {snapshot.deliveryFee > 0 && (
              <div className="flex items-center justify-between text-[var(--text-secondary)]">
                <span>Frais de livraison</span>
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {formatFcfa(snapshot.deliveryFee)}
                </span>
              </div>
            )}
            {snapshot.creditApplied > 0 && (
              <div className="flex items-center justify-between text-[var(--status-success)]">
                <span>Avoir client déduit</span>
                <span className="font-mono-num font-semibold">
                  −{formatFcfa(snapshot.creditApplied)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[18px] font-extrabold text-[var(--text-primary)]">
              <span>Total payé</span>
              <span className="font-mono-num" style={{ color: brand }}>
                {formatFcfa(snapshot.total)}
              </span>
            </div>
          </div>

          {snapshot.payments.length > 0 && (
            <div className="border-b border-dashed border-[var(--border-subtle)] px-6 py-4">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                Règlement
              </h2>
              <div className="mt-2 space-y-1.5 text-[13px]">
                {snapshot.payments.map((pay, idx) => (
                  <div key={`${pay.method}-${idx}`} className="space-y-0.5">
                    <div className="flex items-center justify-between font-medium text-[var(--text-primary)]">
                      <span>
                        {pay.method === 'especes'
                          ? 'Espèces'
                          : pay.method === 'orange_money'
                          ? `Orange Money${pay.reference ? ` (${pay.reference})` : ''}`
                          : 'Avoir client'}
                      </span>
                      <span className="font-mono-num font-bold">{formatFcfa(pay.amount)}</span>
                    </div>
                    {pay.method === 'especes' && pay.receivedAmount != null && (
                      <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                        <span>Reçu : {formatFcfa(pay.receivedAmount)}</span>
                        <span>Monnaie : {formatFcfa(pay.changeAmount ?? 0)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="px-6 py-5 text-center">
            <p className="text-[13px] font-semibold text-[var(--text-primary)]">
              Merci pour votre commande !
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
              Ticket de caisse numérique · Non certifié fiscalement
            </p>
          </div>
        </article>

        <div className="print:hidden">
          <button
            type="button"
            onClick={onOpenMenu}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[14px] px-5 text-[15px] font-bold text-white shadow-sm transition hover:opacity-95"
            style={{ backgroundColor: brand }}
          >
            <Store className="h-4 w-4" />
            <span>Commander au restaurant</span>
          </button>
        </div>
      </div>
    </div>
  );
};
