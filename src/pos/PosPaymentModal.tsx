import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Banknote, CheckCircle2, Plus, Printer, Smartphone, Trash2, X } from 'lucide-react';
import { computeCashChange, formatFcfa } from '../core/money';
import { buildReceiptText } from '../core/receipt';
import type { Order, PaymentMethod, RestaurantConfig } from '../core/types';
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

  const brand = restaurant.primaryColor || '#E8590C';

  if (completedOrder) {
    const receiptText = buildReceiptText(completedOrder, restaurant);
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
          initial={{ opacity: 0, scale: 0.92, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-[#334155] dark:bg-[#111827]"
        >
          <div className="flex flex-col items-center text-center">
            <motion.div
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 20, delay: 0.05 }}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[#2F9E44]/15 text-[#2F9E44]"
            >
              <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
                <motion.path
                  d="M20 6L9 17l-5-5"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.4, delay: 0.12 }}
                />
              </svg>
            </motion.div>
            <h2
              id="payment-success-title"
              className="mt-3 text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]"
            >
              Vente enregistrée · {completedOrder.ticketNumber}
            </h2>
            <p className="mt-1 font-mono-num text-2xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              {formatFcfa(completedOrder.total)}
            </p>
            {completedOrder.syncStatus === 'queued' && (
              <p className="mt-2 text-xs font-semibold text-[#9A6300] dark:text-[#FFD170]">
                Enregistrée hors ligne — sera synchronisée dès le retour d’internet.
              </p>
            )}
          </div>

          <div
            id="printable-area"
            className="mt-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#334155] dark:bg-[#0B1120]"
          >
            <pre className="whitespace-pre-wrap font-mono-num text-xs leading-relaxed text-[#0F172A] dark:text-[#F8FAFC]">
              {receiptText}
            </pre>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>{restaurant.printerEnabled ? 'Imprimer / PDF' : 'Enregistrer / PDF'}</span>
            </button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={onNewSale}
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-md"
              style={{ backgroundColor: brand }}
            >
              <span>Nouvelle vente</span>
            </motion.button>
          </div>
        </motion.div>
      </motion.div>
    );
  }

  const paidSoFar = addedPayments.reduce((s, p) => s + p.amount, 0);
  const remaining = Math.max(0, total - paidSoFar);
  const receivedNum = parseInt(receivedInput, 10) || 0;
  const cashCalc = computeCashChange(remaining, receivedNum);

  const quickBills = [1000, 2000, 5000, 10000].filter((b) => b >= remaining);
  if (remaining > 0 && !quickBills.includes(remaining)) {
    quickBills.unshift(remaining);
  }

  const addPartialPayment = () => {
    setError(null);
    const amt = Math.min(remaining, Math.max(0, parseInt(partialAmountInput, 10) || 0));
    if (amt <= 0) {
      setError('Saisissez un montant valide supérieur à 0 FCFA.');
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
          id: `dp-final`,
          method: 'especes',
          amount: remaining,
          receivedAmount: receivedNum,
          changeAmount: cashCalc.change,
        },
      ]);
      return;
    }

    if (!omRefInput.trim()) {
      setError('Saisissez la référence reçue par SMS Orange Money avant de confirmer.');
      return;
    }
    onConfirm([
      ...addedPayments,
      {
        id: `dp-final`,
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
        initial={{ opacity: 0, scale: 0.94, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-[#334155] dark:bg-[#111827]"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="payment-modal-title" className="text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Encaisser
            </h2>
            <p className="mt-1 font-mono-num text-3xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              {formatFcfa(remaining)}
            </p>
            {paidSoFar > 0 && (
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Total commande : {formatFcfa(total)} · Déjà saisi : {formatFcfa(paidSoFar)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 text-sm font-semibold text-[#475569] hover:bg-[#E2E8F0] dark:border-[#334155] dark:text-[#94A3B8]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Fermer</span>
          </button>
        </div>

        {error && (
          <div className="mt-4">
            <InlineAlert tone="danger" title={error} />
          </div>
        )}

        {addedPayments.length > 0 && (
          <div className="mt-4 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#334155] dark:bg-[#1E293B]">
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Paiements déjà ajoutés
            </p>
            {addedPayments.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  {p.method === 'especes' ? 'Espèces' : `Orange Money (${p.reference})`}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-semibold">{formatFcfa(p.amount)}</span>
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
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs text-[#E03131] hover:bg-[#E03131]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retirer</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {remaining > 0 && (
          <>
            <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-[#F8FAFC] p-1 dark:bg-[#0B1120]">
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
                    className={`relative flex min-h-[52px] items-center justify-center gap-2 rounded-xl text-sm font-bold transition-colors ${
                      active
                        ? 'text-white'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="pay-method-pill"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        className="absolute inset-0 rounded-xl"
                        style={{
                          backgroundColor: id === 'orange_money' ? brand : '#0F172A',
                        }}
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span>{label}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {method === 'especes' ? (
              <div className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="cash-received-input"
                    className="mb-1.5 block text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    Montant reçu (FCFA)
                  </label>
                  <input
                    id="cash-received-input"
                    type="number"
                    min={0}
                    step={50}
                    value={receivedInput}
                    onChange={(e) => setReceivedInput(e.target.value)}
                    className="min-h-[52px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 font-mono-num text-xl font-bold text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {quickBills.slice(0, 4).map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setReceivedInput(String(bill))}
                      className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-3.5 font-mono-num text-sm font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                    >
                      {formatFcfa(bill)}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 dark:border-[#334155] dark:bg-[#1E293B]">
                  <span className="text-sm font-medium text-[#475569] dark:text-[#94A3B8]">
                    {cashCalc.valid ? 'Monnaie à rendre' : 'Montant manquant'}
                  </span>
                  <span
                    className={`font-mono-num text-xl font-bold ${
                      cashCalc.valid
                        ? 'text-[#1F6F2E] dark:text-[#7DE090]'
                        : 'text-[#B42323] dark:text-[#FF9B9B]'
                    }`}
                  >
                    {formatFcfa(cashCalc.valid ? cashCalc.change : cashCalc.missing)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Numéro de réception :{' '}
                  <strong className="font-mono-num">
                    {restaurant.orangeMoneyNumber || 'Non configuré (à définir dans Réglages)'}
                  </strong>
                </p>
                <div>
                  <label
                    htmlFor="om-ref-input"
                    className="mb-1.5 block text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    Référence de la transaction Orange Money
                  </label>
                  <input
                    id="om-ref-input"
                    type="text"
                    placeholder="Ex. OM261221.1425"
                    value={omRefInput}
                    onChange={(e) => setOmRefInput(e.target.value)}
                    className="min-h-[52px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 font-mono-num text-base font-semibold text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>
            )}

            <details className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 dark:border-[#334155] dark:bg-[#1E293B]">
              <summary className="cursor-pointer text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Paiement en plusieurs fois (acompte + solde)
              </summary>
              <div className="mt-3 flex items-center gap-2">
                <input
                  type="number"
                  min={100}
                  max={remaining}
                  value={partialAmountInput}
                  onChange={(e) => setPartialAmountInput(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 font-mono-num text-sm dark:border-[#334155] dark:bg-[#111827]"
                />
                <button
                  type="button"
                  onClick={addPartialPayment}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-xs font-bold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Ajouter</span>
                </button>
              </div>
            </details>
          </>
        )}

        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={handleFinalize}
          className="mt-6 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-bold text-white shadow-md"
          style={{ backgroundColor: brand }}
        >
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          <span>Confirmer l’encaissement</span>
        </motion.button>
      </motion.div>
    </motion.div>
  );
};
