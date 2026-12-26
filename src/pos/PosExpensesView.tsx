import React, { useState } from 'react';
import { Plus, Wallet } from 'lucide-react';
import { formatFcfa } from '../core/money';
import { getTodayDayKey } from '../core/orders';
import { getServerNowIso } from '../services/clock';
import type { AppDatabase, ExpenseCategory, ExpenseSource } from '../core/types';
import { InlineAlert } from '../components/StatusLabel';

interface PosExpensesViewProps {
  db: AppDatabase;
  dayClosed: boolean;
  onGoToClosing?: () => void;
  onAddExpense: (payload: {
    amount: number;
    label: string;
    category: ExpenseCategory;
    source: ExpenseSource;
  }) => void;
}

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  approvisionnement: 'Approvisionnement',
  transport: 'Transport',
  salaire: 'Salaire',
  electricite: 'Électricité',
  autre: 'Autre',
};

export const PosExpensesView: React.FC<PosExpensesViewProps> = ({
  db,
  dayClosed,
  onGoToClosing,
  onAddExpense,
}) => {
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('approvisionnement');
  const [source, setSource] = useState<ExpenseSource>('caisse');
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const todayKey = getTodayDayKey(getServerNowIso(), db.restaurant);
  const todayExpenses = db.expenses.filter((e) => e.dayKey === todayKey);
  const totalToday = todayExpenses.reduce((s, e) => s + e.amount, 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);
    const amt = Math.round(Number(amount));
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Saisissez un montant entier supérieur à 0 FCFA.');
      return;
    }
    if (!label.trim()) {
      setError('Indiquez le libellé de la dépense.');
      return;
    }
    onAddExpense({ amount: amt, label: label.trim(), category, source });
    setAmount('');
    setLabel('');
    setSavedNotice(`Dépense de ${formatFcfa(amt)} enregistrée.`);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">Dépenses</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          Déduites automatiquement du solde du jour (espèces et Orange Money suivis séparément).
        </p>
      </div>

      {dayClosed && (
        <InlineAlert
          tone="danger"
          title="Journée clôturée"
          description="Impossible d’ajouter une dépense sur une journée verrouillée."
          action={
            onGoToClosing ? (
              <button
                type="button"
                onClick={onGoToClosing}
                className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                Aller à Clôture
              </button>
            ) : undefined
          }
        />
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-[var(--border-subtle)] p-5 lg:col-span-5 bg-[var(--surface-card)]"
        >
          <h3 className="text-lg font-bold text-[var(--text-primary)]">
            Nouvelle sortie d’argent
          </h3>
          {error && <InlineAlert tone="danger" title={error} />}
          {savedNotice && <InlineAlert tone="success" title={savedNotice} />}

          <div>
            <label htmlFor="exp-amount" className="mb-1.5 block text-sm font-medium">
              Montant (FCFA)
            </label>
            <input
              id="exp-amount"
              type="number"
              min={50}
              step={50}
              disabled={dayClosed}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Ex. 5000"
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-base font-bold dark:bg-[var(--surface-muted)]"
            />
          </div>

          <div>
            <label htmlFor="exp-label" className="mb-1.5 block text-sm font-medium">
              Libellé
            </label>
            <input
              id="exp-label"
              type="text"
              disabled={dayClosed}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex. Huile de friture, gaz, glace"
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm dark:bg-[var(--surface-muted)]"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="exp-cat" className="mb-1.5 block text-sm font-medium">
                Catégorie
              </label>
              <select
                id="exp-cat"
                disabled={dayClosed}
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exp-src" className="mb-1.5 block text-sm font-medium">
                Source
              </label>
              <select
                id="exp-src"
                disabled={dayClosed}
                value={source}
                onChange={(e) => setSource(e.target.value as ExpenseSource)}
                className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
              >
                <option value="caisse">Caisse (espèces)</option>
                <option value="orange_money">Orange Money</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={dayClosed}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white transition active:scale-[0.98] disabled:opacity-45"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Enregistrer la dépense</span>
          </button>
        </form>

        <div className="rounded-2xl border border-[var(--border-subtle)] p-5 lg:col-span-7 bg-[var(--surface-card)]">
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border-subtle)] pb-3 ">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Dépenses du jour
            </h3>
            <span className="font-mono-num text-xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(totalToday)}
            </span>
          </div>

          {todayExpenses.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Wallet className="h-7 w-7 text-[var(--text-secondary)]" aria-hidden="true" />
              <p className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                Aucune dépense enregistrée aujourd’hui
              </p>
              <p className="text-[14px] text-[var(--text-secondary)]">
                Utilisez le formulaire pour noter toute sortie de caisse.
              </p>
            </div>
          ) : (
            <div className="mt-3 divide-y divide-[var(--border-subtle)] dark:divide-[var(--border-subtle)]">
              {todayExpenses.map((exp) => (
                <div key={exp.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">{exp.label}</p>
                    <p className="text-[14px] text-[var(--text-secondary)]">
                      {CATEGORY_LABELS[exp.category]} ·{' '}
                      {exp.source === 'caisse' ? 'Caisse (espèces)' : 'Orange Money'} ·{' '}
                      {exp.userName}
                    </p>
                  </div>
                  <span className="font-mono-num font-bold text-[var(--text-primary)]">
                    {formatFcfa(exp.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
