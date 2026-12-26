import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Banknote, Check, Copy, ExternalLink, Plus, Printer, QrCode, Smartphone, Trash2 } from 'lucide-react';
import { computeCashChange, formatFcfa } from '../core/money';
import { buildDigitalReceiptUrl, buildReceiptText } from '../core/receipt';
import type { Order, PaymentMethod, RestaurantConfig } from '../core/types';
import { QrCodeImg } from '../components/QrCodeImg';
import { InlineAlert } from '../components/StatusLabel';

export interface DraftPaymentLine {
  id: string;
  method: Exclude<PaymentMethod, 'avoir'>;
  amount: number;
  receivedAmount?: number;
  changeAmount?: number;
  reference?: string;
}

interface PosPaymentModalProps {
  total: number;
  restaurant: RestaurantConfig;
  completedOrder?: Order | null;
  onConfirm: (payments: DraftPaymentLine[]) => void;
  onClose: () => void;
  onNewSale: () => void;
}

export const PosPaymentModal: React.FC<PosPaymentModalProps> = ({
  total,
  restaurant,
  completedOrder,
  onConfirm,
  onClose,
  onNewSale,
}) => {
  const [method, setMethod] = useState<'especes' | 'orange_money'>('especes');
  const [receivedInput, setReceivedInput] = useState(String(total));
  const [omRefInput, setOmRefInput] = useState('');
  const [partialAmountInput, setPartialAmountInput] = useState(String(total));
  const [addedPayments, setAddedPayments] = useState<DraftPaymentLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [receiptTab, setReceiptTab] = useState<'qr' | 'ticket'>('qr');
  const [copiedReceiptLink, setCopiedReceiptLink] = useState(false);

  const brand = restaurant.primaryColor || 'var(--brand)';

  // 8.5 — Écran succès : coche verte animée, QR reçu numérique scannable, Ticket imprimable et Nouvelle vente
  if (completedOrder) {
    const receiptText = buildReceiptText(completedOrder, restaurant);
    const receiptUrl = buildDigitalReceiptUrl(completedOrder, restaurant);

    const handleCopyReceiptLink = async () => {
      if (typeof navigator === 'undefined' || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(receiptUrl);
        setCopiedReceiptLink(true);
        window.setTimeout(() => setCopiedReceiptLink(false), 2200);
      } catch {
        // Ignoré
      }
    };

    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-success-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-2xl"
        >
          <div className="flex flex-col items-center text-center">
            <motion.div
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.22 }}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--status-success)]/15 text-[var(--status-success)]"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-9 w-9"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <motion.path
                  d="M20 6L9 17l-5-5"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.35 }}
                />
              </svg>
            </motion.div>
            <h2
              id="payment-success-title"
              className="mt-3 text-[24px] font-extrabold text-[var(--text-primary)]"
            >
              Vente enregistrée
            </h2>
            <p className="mt-1 font-mono-num text-[36px] font-extrabold leading-none text-[var(--text-primary)]">
              {formatFcfa(completedOrder.total)}
            </p>
            <p className="mt-1 font-mono-num text-[14px] font-semibold text-[var(--text-secondary)]">
              Ticket {completedOrder.ticketNumber}
            </p>
            {completedOrder.syncStatus === 'queued' && (
              <p className="mt-2 text-[14px] font-semibold text-[var(--status-warning)]">
                Hors ligne — envoi automatique au retour d’internet.
              </p>
            )}
          </div>

          <div className="mt-5 flex rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-1">
            <button
              type="button"
              onClick={() => setReceiptTab('qr')}
              className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[9px] text-[13px] font-bold transition ${
                receiptTab === 'qr'
                  ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              <span>QR Reçu numérique</span>
            </button>
            <button
              type="button"
              onClick={() => setReceiptTab('ticket')}
              className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[9px] text-[13px] font-bold transition ${
                receiptTab === 'ticket'
                  ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Détail du ticket</span>
            </button>
          </div>

          {receiptTab === 'qr' ? (
            <div className="mt-4 flex flex-col items-center rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-5 text-center">
              <QrCodeImg
                value={receiptUrl}
                size={180}
                alt={`Reçu numérique ${completedOrder.ticketNumber}`}
              />
              <p className="mt-3 text-[13px] font-semibold text-[var(--text-primary)]">
                Le client scanne ce QR pour recevoir son reçu numérique
              </p>
              <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                Fonctionne même hors connexion pour afficher et imprimer le justificatif.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyReceiptLink}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  {copiedReceiptLink ? (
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
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ouvrir le reçu</span>
                </a>
              </div>
            </div>
          ) : null}

          <div
            id="printable-area"
            className={`${receiptTab === 'ticket' ? 'mt-4 block' : 'hidden print:block'} rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4`}
          >
            <pre className="whitespace-pre-wrap font-mono-num text-[14px] leading-relaxed text-[var(--text-primary)]">
              {receiptText}
            </pre>
          </div>

          <div
            className={`mt-5 grid gap-3 ${
              restaurant.printerEnabled ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {restaurant.printerEnabled && (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[56px] items-center justify-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[16px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <Printer className="h-5 w-5" aria-hidden="true" />
                <span>Imprimer le ticket</span>
              </button>
            )}
            <button
              type="button"
              onClick={onNewSale}
              className="inline-flex min-h-[56px] items-center justify-center rounded-[12px] px-4 text-[16px] font-extrabold text-white shadow-sm"
              style={{ backgroundColor: brand }}
            >
              Nouvelle vente
            </button>
          </div>
        </motion.div>
      </motion.div>
    );
  }

  const paidSoFar = addedPayments.reduce((s, p) => s + p.amount, 0);
  const remaining = Math.max(0, total - paidSoFar);
  const receivedNum = parseInt(receivedInput, 10) || 0;
  const cashCalc = computeCashChange(remaining, receivedNum);

  const quickOptions: { label: string; value: number }[] = [
    { label: 'Exact', value: remaining },
    { label: '1 000', value: 1000 },
    { label: '2 000', value: 2000 },
    { label: '5 000', value: 5000 },
    { label: '10 000', value: 10000 },
  ];

  const appendDigit = (digit: string) => {
    setError(null);
    setReceivedInput((prev) => {
      const next = prev === '0' ? digit : prev + digit;
      return next.slice(0, 8);
    });
  };

  const addPartialPayment = () => {
    setError(null);
    const amt = Math.min(remaining, Math.max(0, parseInt(partialAmountInput, 10) || 0));
    if (amt <= 0) {
      setError('Saisissez un montant supérieur à 0 FCFA.');
      return;
    }
    if (method === 'orange_money' && !omRefInput.trim()) {
      setError('Saisissez la référence de transaction Orange Money.');
      return;
    }
    const line: DraftPaymentLine = {
      id: `dp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      method,
      amount: amt,
      receivedAmount: method === 'especes' ? amt : undefined,
      changeAmount: method === 'especes' ? 0 : undefined,
      reference: method === 'orange_money' ? omRefInput.trim() : undefined,
    };
    const nextList = [...addedPayments, line];
    setAddedPayments(nextList);
    const nextRemaining = Math.max(0, total - nextList.reduce((s, p) => s + p.amount, 0));
    setPartialAmountInput(String(nextRemaining));
    setReceivedInput(String(nextRemaining));
    setOmRefInput('');
  };

  const handleFinalize = () => {
    setError(null);
    if (remaining === 0 && addedPayments.length > 0) {
      onConfirm(addedPayments);
      return;
    }

    if (method === 'especes') {
      if (!cashCalc.valid) {
        setError(`Montant insuffisant : il manque ${formatFcfa(cashCalc.missing)}.`);
        return;
      }
      onConfirm([
        ...addedPayments,
        {
          id: 'dp-final',
          method: 'especes',
          amount: remaining,
          receivedAmount: receivedNum,
          changeAmount: cashCalc.change,
        },
      ]);
      return;
    }

    if (!omRefInput.trim()) {
      setError('Saisissez la référence de la transaction Orange Money.');
      return;
    }
    onConfirm([
      ...addedPayments,
      {
        id: 'dp-final',
        method: 'orange_money',
        amount: remaining,
        reference: omRefInput.trim(),
      },
    ]);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="max-h-[94vh] w-full max-w-lg overflow-y-auto rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-2xl"
      >
        {/* Montant à payer en très grand */}
        <div className="text-center">
          <h2 id="payment-modal-title" className="text-[14px] font-semibold text-[var(--text-secondary)]">
            À payer
          </h2>
          <p className="mt-1 font-mono-num text-[36px] font-extrabold leading-none text-[var(--text-primary)]">
            {formatFcfa(remaining)}
          </p>
          {paidSoFar > 0 && (
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              Total : {formatFcfa(total)} · Déjà saisi : {formatFcfa(paidSoFar)}
            </p>
          )}
        </div>

        {error && (
          <div className="mt-4">
            <InlineAlert tone="danger" title={error} />
          </div>
        )}

        {addedPayments.length > 0 && (
          <div className="mt-4 space-y-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3">
            {addedPayments.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-[14px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  {p.method === 'especes' ? 'Espèces' : `Orange Money (${p.reference})`}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-bold">{formatFcfa(p.amount)}</span>
                  <button
                    type="button"
                    aria-label="Retirer ce paiement"
                    onClick={() => {
                      const next = addedPayments.filter((x) => x.id !== p.id);
                      setAddedPayments(next);
                      const rem = Math.max(0, total - next.reduce((s, x) => s + x.amount, 0));
                      setReceivedInput(String(rem));
                      setPartialAmountInput(String(rem));
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-[8px] text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {remaining > 0 && (
          <>
            {/* Deux grands boutons côte à côte : Espèces / Orange Money */}
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              {(
                [
                  { id: 'especes', label: 'Espèces', icon: Banknote },
                  { id: 'orange_money', label: 'Orange Money', icon: Smartphone },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = method === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setMethod(id);
                      setError(null);
                    }}
                    className={`flex min-h-[56px] items-center justify-center gap-2 rounded-[12px] border text-[16px] font-bold transition-colors ${
                      active
                        ? 'border-transparent bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {method === 'especes' ? (
              <div className="mt-4 space-y-3">
                <div>
                  <label
                    htmlFor="cash-received-input"
                    className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
                  >
                    Montant reçu
                  </label>
                  <input
                    id="cash-received-input"
                    type="number"
                    min={0}
                    step={50}
                    value={receivedInput}
                    onChange={(e) => setReceivedInput(e.target.value)}
                    className="min-h-[52px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-[18px] font-bold text-[var(--text-primary)]"
                  />
                </div>

                {/* Montants rapides : Exact, 1 000, 2 000, 5 000, 10 000 */}
                <div className="grid grid-cols-5 gap-1.5">
                  {quickOptions.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setError(null);
                        setReceivedInput(String(opt.value));
                      }}
                      className="min-h-[48px] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-1 font-mono-num text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Pavé numérique tactile compact */}
                <div className="grid grid-cols-3 gap-1.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => appendDigit(d)}
                      className="min-h-[48px] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] font-mono-num text-[18px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setReceivedInput('0')}
                    className="min-h-[48px] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Effacer
                  </button>
                </div>

                {/* Monnaie à rendre en grand et vert dès que le montant suffit */}
                <div className="flex items-center justify-between rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-3">
                  <span className="text-[14px] font-semibold text-[var(--text-secondary)]">
                    {cashCalc.valid ? 'Monnaie à rendre' : 'Manque'}
                  </span>
                  <span
                    className={`font-mono-num text-[24px] font-extrabold ${
                      cashCalc.valid
                        ? 'text-[var(--status-success)]'
                        : 'text-[var(--status-danger)]'
                    }`}
                  >
                    {formatFcfa(cashCalc.valid ? cashCalc.change : cashCalc.missing)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                <div>
                  <label
                    htmlFor="om-ref-input"
                    className="mb-1.5 block text-[14px] font-semibold text-[var(--text-primary)]"
                  >
                    Référence de la transaction
                  </label>
                  <input
                    id="om-ref-input"
                    type="text"
                    placeholder="Ex. OM261222.1425"
                    value={omRefInput}
                    onChange={(e) => setOmRefInput(e.target.value)}
                    className="min-h-[52px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-[18px] font-semibold text-[var(--text-primary)]"
                  />
                </div>
                <p className="text-[14px] font-medium text-[var(--text-secondary)]">
                  Vérifiez le message sur votre téléphone.
                </p>
              </div>
            )}

            {/* Lien discret Payer en deux fois */}
            <details className="mt-4">
              <summary className="cursor-pointer text-[14px] font-semibold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]">
                Payer en deux fois
              </summary>
              <div className="mt-2.5 flex items-center gap-2">
                <input
                  type="number"
                  min={100}
                  max={remaining}
                  value={partialAmountInput}
                  onChange={(e) => setPartialAmountInput(e.target.value)}
                  className="min-h-[48px] flex-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-[14px] font-bold"
                />
                <button
                  type="button"
                  onClick={addPartialPayment}
                  className="inline-flex min-h-[48px] items-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Ajouter</span>
                </button>
              </div>
            </details>
          </>
        )}

        {/* Annuler en bas à gauche, Valider le paiement (orange) en bas à droite */}
        <div className="mt-6 flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[56px] px-3 text-[16px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={handleFinalize}
            className="inline-flex min-h-[56px] flex-1 items-center justify-center rounded-[12px] px-5 text-[16px] font-extrabold text-white shadow-sm transition-opacity active:scale-[0.98]"
            style={{ backgroundColor: brand }}
          >
            Valider le paiement
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
