import React, { useMemo } from 'react';
import { AlertTriangle, Download, Printer } from 'lucide-react';
import { hasPermission } from '../core/auth';
import {
  computeCashierOwnMetrics,
  computeDaySummary,
  findOpenPreviousDay,
} from '../core/closing';
import { formatFcfa } from '../core/money';
import { getTodayDayKey } from '../core/orders';
import { getServerNowIso } from '../services/clock';
import type { AppDatabase, StaffUser } from '../core/types';
import { exportDaySummaryCsv } from '../services/exports';
import { InlineAlert } from '../components/StatusLabel';

interface PosDashboardViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
}

export const PosDashboardView: React.FC<PosDashboardViewProps> = ({ db, currentUser }) => {
  const canViewGlobal = hasPermission(currentUser.role, 'view_global_dashboard');
  const todayKey = getTodayDayKey(getServerNowIso(), db.restaurant);
  const session =
    db.sessions.find((s) => s.dayKey === todayKey && s.status === 'open') ||
    db.sessions.find((s) => s.dayKey === todayKey);

  const summary = useMemo(
    () =>
      computeDaySummary(
        todayKey,
        db.orders,
        db.expenses,
        session,
        db.commissions || [],
        db.restaurant
      ),
    [todayKey, db.orders, db.expenses, session, db.commissions, db.restaurant]
  );

  // Classement des caissiers
  const cashierRanking = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number }>();
    for (const o of db.orders) {
      if (o.status === 'annulee' || o.status === 'en_attente_paiement' || !o.cashierId) continue;
      const prev = map.get(o.cashierId) || {
        name: o.cashierName || 'Caissier',
        count: 0,
        total: 0,
      };
      prev.count += 1;
      prev.total += o.total;
      map.set(o.cashierId, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [db.orders]);

  // Vue caissier strictement limitée à ses propres chiffres
  if (!canViewGlobal) {
    const own = computeCashierOwnMetrics(
      currentUser.id,
      db.orders,
      todayKey,
      db.restaurant.dailySalesGoal
    );
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            Mon tableau de bord
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Vos ventes personnelles uniquement ({currentUser.name}).
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <p className="text-[14px] font-medium text-[var(--text-secondary)]">Aujourd’hui</p>
            <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(own.todayTotal)}
            </p>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              {own.todayCount} vente{own.todayCount > 1 ? 's' : ''}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <p className="text-[14px] font-medium text-[var(--text-secondary)]">7 derniers jours</p>
            <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(own.weekTotal)}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <p className="text-[14px] font-medium text-[var(--text-secondary)]">Ce mois</p>
            <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(own.monthTotal)}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <p className="text-[14px] font-medium text-[var(--text-secondary)]">Vente la plus élevée</p>
            <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(own.bestSale)}
            </p>
          </div>
        </div>

        {/* Barre d'objectif du jour */}
        <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Objectif du jour
            </h3>
            <span className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
              {own.goalProgressPercent}% ({formatFcfa(own.todayTotal)} / {formatFcfa(own.dailyGoal)})
            </span>
          </div>
          <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-[var(--border-subtle)] dark:bg-[var(--surface-muted)]">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${own.goalProgressPercent}%`,
                backgroundColor: db.restaurant.primaryColor || '#E8590C',
              }}
            />
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Vos plats les plus vendus
            </h3>
            {own.topProducts.length === 0 ? (
              <p className="mt-4 text-sm text-[var(--text-secondary)]">
                Pas encore de données pour votre compte.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border-subtle)] text-sm dark:divide-[var(--border-subtle)]">
                {own.topProducts.map((p) => (
                  <li key={p.productName} className="flex items-center justify-between py-2.5">
                    <span>{p.productName}</span>
                    <strong className="font-mono-num">{p.quantity}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Votre meilleure journée
            </h3>
            {own.bestDay ? (
              <div className="mt-4">
                <p className="font-mono-num text-3xl font-extrabold text-[var(--text-primary)]">
                  {formatFcfa(own.bestDay.total)}
                </p>
                <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                  Date : {own.bestDay.dayKey}
                </p>
              </div>
            ) : (
              <p className="mt-4 text-sm text-[var(--text-secondary)]">
                Pas encore de journée enregistrée.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Vue globale Gérant / Propriétaire
  const unclosedPrev = findOpenPreviousDay(db.sessions, todayKey);
  const abnormalGaps = db.sessions.filter(
    (s) => s.status === 'closed' && Math.abs(s.cashGap ?? 0) >= db.restaurant.cashGapAlertThreshold
  );

  const maxProductQty = Math.max(1, ...summary.topProducts.map((p) => p.quantity));

  return (
    <div id="printable-area" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Tableau de bord global
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Journée comptable du {todayKey} · Solde du jour = ventes − dépenses.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportDaySummaryCsv(summary, db.restaurant.name)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Excel (CSV)</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>PDF / Imprimer</span>
          </button>
        </div>
      </div>

      {/* Alertes de gestion */}
      {(unclosedPrev || abnormalGaps.length > 0 || summary.cancelledCount >= 3) && (
        <div className="space-y-2">
          {unclosedPrev && (
            <InlineAlert
              tone="danger"
              title={`Journée non clôturée : ${unclosedPrev.dayKey}`}
              description="Demandez la clôture dans l’écran Clôture."
            />
          )}
          {abnormalGaps.length > 0 && (
            <InlineAlert
              tone="warning"
              title={`${abnormalGaps.length} écart(s) de caisse au-dessus du seuil`}
              description={`Seuil configuré : ${formatFcfa(db.restaurant.cashGapAlertThreshold)}.`}
            />
          )}
          {summary.cancelledCount >= 3 && (
            <InlineAlert
              tone="warning"
              title={`Annulations fréquentes aujourd’hui (${summary.cancelledCount})`}
              description="Consultez l’historique pour vérifier les motifs."
            />
          )}
        </div>
      )}

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
          <p className="text-[14px] font-medium text-[var(--text-secondary)]">Chiffre d’affaires</p>
          <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
            {formatFcfa(summary.revenue)}
          </p>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            {summary.salesCount} vente(s) · Panier moy. {formatFcfa(summary.averageBasket)}
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
          <p className="text-[14px] font-medium text-[var(--text-secondary)]">Solde du jour</p>
          <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
            {formatFcfa(summary.dayBalance)}
          </p>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Dépenses : {formatFcfa(summary.expensesTotal)}
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
          <p className="text-[14px] font-medium text-[var(--text-secondary)]">Espèces vs Orange Money</p>
          <p className="mt-2 font-mono-num text-lg font-bold text-[var(--text-primary)]">
            {formatFcfa(summary.cashSales)}
          </p>
          <p className="mt-0.5 font-mono-num text-sm font-semibold text-[var(--brand)]">
            OM : {formatFcfa(summary.orangeMoneySales)}
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
          <p className="text-[14px] font-medium text-[var(--text-secondary)]">Livraisons (à part)</p>
          <p className="mt-2 font-mono-num text-2xl font-extrabold text-[var(--text-primary)]">
            {formatFcfa(summary.deliveryFeesTotal)}
          </p>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Caisse : {summary.posSalesCount} · App : {summary.appSalesCount}
          </p>
        </div>
      </div>

      {db.restaurant.commissionEnabled && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card">
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              Commission plateforme ({summary.commissionRatePercent}%)
            </p>
            <p className="mt-1.5 font-mono-num text-xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(summary.commissionExpected)}
            </p>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Réglée : {formatFcfa(summary.commissionPaid)}
            </p>
          </div>
          <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card">
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              Reste à reverser
            </p>
            <p
              className={`mt-1.5 font-mono-num text-xl font-extrabold ${
                summary.commissionRemaining > 0
                  ? 'text-[var(--brand)]'
                  : 'text-[var(--status-success)]'
              }`}
            >
              {formatFcfa(summary.commissionRemaining)}
            </p>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              {summary.commissionRemaining > 0
                ? `Règlement dès ${db.restaurant.commissionCutoffTime || '22:00'} dans Clôture`
                : 'À jour sur la journée'}
            </p>
          </div>
          <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-card">
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              Net après dépenses &amp; commission réglée
            </p>
            <p className="mt-1.5 font-mono-num text-xl font-extrabold text-[var(--text-primary)]">
              {formatFcfa(summary.netAfterExpensesAndCommission)}
            </p>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Ventes − dépenses − commission versée
            </p>
          </div>
        </div>
      )}

      {/* Produits populaires (graphique simple en barres) et classement caissiers */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
          <h3 className="text-base font-bold text-[var(--text-primary)]">
            Produits les plus vendus
          </h3>
          {summary.topProducts.length === 0 ? (
            <p className="mt-4 text-sm text-[var(--text-secondary)]">
              Pas encore de ventes aujourd’hui.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {summary.topProducts.map((p) => (
                <div key={p.productName}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {p.productName}
                    </span>
                    <span className="font-mono-num text-[14px] text-[var(--text-secondary)]">
                      {p.quantity} · {formatFcfa(p.revenue)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)] dark:bg-[var(--surface-muted)]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(8, Math.round((p.quantity / maxProductQty) * 100))}%`,
                        backgroundColor: db.restaurant.primaryColor || '#E8590C',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
          <h3 className="text-base font-bold text-[var(--text-primary)]">
            Classement des caissiers
          </h3>
          {cashierRanking.length === 0 ? (
            <p className="mt-4 flex items-center gap-2 text-sm text-[var(--text-secondary)]">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <span>Aucune vente attribuée à un caissier.</span>
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)] text-sm dark:divide-[var(--border-subtle)]">
              {cashierRanking.map((row, idx) => (
                <li key={row.name} className="flex items-center justify-between py-3">
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      {idx + 1}. {row.name}
                    </p>
                    <p className="text-[14px] text-[var(--text-secondary)]">
                      {row.count} vente(s)
                    </p>
                  </div>
                  <span className="font-mono-num font-bold text-[var(--text-primary)]">
                    {formatFcfa(row.total)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
