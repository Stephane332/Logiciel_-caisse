import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Download, Lock, MessageCircle, Play, Printer, CheckCircle2, RotateCcw } from 'lucide-react';
import {
  buildWhatsappDailySummary,
  computeDaySummary,
  findOpenPreviousDay,
} from '../core/closing';
import { formatFcfa } from '../core/money';
import { getTodayDayKey } from '../core/orders';
import type { AppDatabase, StaffUser } from '../core/types';
import { exportDaySummaryCsv } from '../services/exports';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface PosClosingViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  onOpenDay: (dayKey: string, openingFloat: number) => void;
  onCloseDay: (dayKey: string, countedCash: number, expectedCash: number, gapReason: string) => void;
  onReopenDay: (sessionId: string, reason: string) => void;
}

export const PosClosingView: React.FC<PosClosingViewProps> = ({
  db,
  currentUser,
  onOpenDay,
  onCloseDay,
  onReopenDay,
}) => {
  const todayKey = getTodayDayKey(new Date().toISOString());
  const openPrevious = findOpenPreviousDay(db.sessions, todayKey);
  const targetDayKey = openPrevious?.dayKey || todayKey;
  const activeSession =
    db.sessions.find((s) => s.dayKey === targetDayKey && s.status === 'open') ||
    db.sessions.find((s) => s.dayKey === targetDayKey);

  const summary = useMemo(
    () => computeDaySummary(targetDayKey, db.orders, db.expenses, activeSession),
    [targetDayKey, db.orders, db.expenses, activeSession]
  );
  const waSummary = useMemo(
    () => buildWhatsappDailySummary(summary, db.restaurant),
    [summary, db.restaurant]
  );

  const [openingFloatInput, setOpeningFloatInput] = useState('25000');
  const [countedCashInput, setCountedCashInput] = useState(
    String(activeSession?.countedCash ?? summary.expectedCash)
  );
  const [gapReason, setGapReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const canReopen =
    currentUser.role === 'gerant' ||
    currentUser.role === 'proprietaire' ||
    currentUser.role === 'admin';

  // Resynchroniser le champ de comptage dès que la journée, la session ou le solde théorique change
  useEffect(() => {
    if (activeSession?.status === 'closed' && activeSession.countedCash != null) {
      setCountedCashInput(String(activeSession.countedCash));
    } else {
      setCountedCashInput(String(summary.expectedCash));
    }
    setGapReason('');
    setError(null);
  }, [targetDayKey, activeSession?.id, activeSession?.status, summary.expectedCash]);

  const countedNum = Math.round(Number(countedCashInput) || 0);
  const liveGap = countedNum - summary.expectedCash;

  const handleOpenDay = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const val = Math.round(Number(openingFloatInput));
    if (!Number.isFinite(val) || val < 0) {
      setError('Saisissez un fond de caisse valide (0 FCFA ou plus).');
      return;
    }
    onOpenDay(todayKey, val);
  };

  const requestClose = () => {
    setError(null);
    if (liveGap !== 0 && !gapReason.trim()) {
      setError('Un écart de caisse est détecté : saisissez un motif obligatoire avant de clôturer.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(waSummary.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            Clôture de la journée ({targetDayKey})
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Comptage des espèces, écart de caisse, verrouillage et résumé WhatsApp.
          </p>
        </div>
        <StatusLabel
          tone={activeSession?.status === 'closed' ? 'success' : 'warning'}
          label={
            !activeSession
              ? 'Journée non ouverte'
              : activeSession.status === 'closed'
              ? 'Journée clôturée et verrouillée'
              : 'Journée ouverte'
          }
        />
      </div>

      {openPrevious && (
        <InlineAlert
          tone="danger"
          title={`La journée du ${openPrevious.dayKey} n’a pas été clôturée`}
          description="Fermez d’abord cette journée précédente avant d’ouvrir celle d’aujourd’hui."
        />
      )}

      {error && <InlineAlert tone="danger" title={error} />}

      {!activeSession ? (
        <form
          onSubmit={handleOpenDay}
          className="max-w-md space-y-4 rounded-2xl border border-[var(--border-subtle)] p-6 bg-[var(--surface-card)]"
        >
          <h3 className="text-lg font-bold text-[var(--text-primary)]">
            Ouvrir la journée
          </h3>
          <div>
            <label htmlFor="opening-float-input" className="mb-1.5 block text-sm font-medium">
              Fond de caisse initial (FCFA)
            </label>
            <input
              id="opening-float-input"
              type="number"
              min={0}
              step={500}
              value={openingFloatInput}
              onChange={(e) => setOpeningFloatInput(e.target.value)}
              className="min-h-[52px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-xl font-bold dark:bg-[var(--surface-muted)]"
            />
          </div>
          <button
            type="submit"
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white"
            style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>Ouvrir la journée</span>
          </button>
        </form>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Détail comptable */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Suivi espèces et Orange Money
              </h3>
              <dl className="mt-4 divide-y divide-[var(--border-subtle)] text-sm dark:divide-[var(--border-subtle)]">
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Fond de caisse</dt>
                  <dd className="font-mono-num font-semibold">{formatFcfa(summary.openingFloat)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Ventes espèces</dt>
                  <dd className="font-mono-num font-semibold text-[#1F6F2E] dark:text-[#7DE090]">
                    +{formatFcfa(summary.cashSales)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Dépenses espèces</dt>
                  <dd className="font-mono-num font-semibold text-[#B42323] dark:text-[#FF9B9B]">
                    -{formatFcfa(summary.expensesCash)}
                  </dd>
                </div>
                <div className="flex justify-between py-3 text-base font-bold">
                  <dt>Solde espèces théorique</dt>
                  <dd className="font-mono-num">{formatFcfa(summary.expectedCash)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Ventes Orange Money (à part)</dt>
                  <dd className="font-mono-num font-semibold">{formatFcfa(summary.orangeMoneySales)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Dépenses Orange Money</dt>
                  <dd className="font-mono-num font-semibold">{formatFcfa(summary.expensesOrangeMoney)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Frais de livraison (à part)</dt>
                  <dd className="font-mono-num font-semibold">{formatFcfa(summary.deliveryFeesTotal)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Solde du jour (ventes − dépenses)</dt>
                  <dd className="font-mono-num font-bold">{formatFcfa(summary.dayBalance)}</dd>
                </div>
              </dl>
            </div>

            {activeSession.status === 'open' ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] p-5 space-y-4 bg-[var(--surface-card)]">
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Comptage physique de la caisse
                </h3>
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor="counted-cash-input" className="block text-sm font-medium">
                      Espèces comptées dans le tiroir (FCFA)
                    </label>
                    <button
                      type="button"
                      onClick={() => setCountedCashInput(String(summary.expectedCash))}
                      className="text-[14px] font-semibold text-[var(--brand)] hover:underline"
                    >
                      Utiliser le théorique
                    </button>
                  </div>
                  <input
                    id="counted-cash-input"
                    type="number"
                    min={0}
                    step={50}
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    className="min-h-[52px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-xl font-bold dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-3 dark:bg-[var(--surface-muted)]">
                  <span className="text-sm font-medium">Écart constaté</span>
                  <span
                    className={`font-mono-num text-xl font-extrabold ${
                      liveGap === 0
                        ? 'text-[#1F6F2E] dark:text-[#7DE090]'
                        : 'text-[#B42323] dark:text-[#FF9B9B]'
                    }`}
                  >
                    {liveGap > 0 ? `+${formatFcfa(liveGap)}` : formatFcfa(liveGap)}
                  </span>
                </div>

                {liveGap !== 0 && (
                  <div>
                    <label htmlFor="gap-reason-input" className="mb-1.5 block text-sm font-medium">
                      Motif de l’écart (obligatoire)
                    </label>
                    <input
                      id="gap-reason-input"
                      type="text"
                      placeholder="Ex. Erreur rendu monnaie, billet oublié"
                      value={gapReason}
                      onChange={(e) => setGapReason(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm dark:bg-[var(--surface-muted)]"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={requestClose}
                  className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-bold text-white"
                  style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
                >
                  <Lock className="h-5 w-5" aria-hidden="true" />
                  <span>Fermer la journée</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4 rounded-2xl border border-[#2F9E44]/40 bg-[#2F9E44]/10 p-5">
                <div>
                  <p className="flex items-center gap-2 text-base font-bold text-[#1F6F2E] dark:text-[#7DE090]">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    <span>Journée verrouillée</span>
                  </p>
                  <p className="mt-1 text-sm text-[var(--text-primary)]">
                    Espèces comptées : <strong className="font-mono-num">{formatFcfa(activeSession.countedCash ?? 0)}</strong> · Écart :{' '}
                    <strong className="font-mono-num">{formatFcfa(activeSession.cashGap ?? 0)}</strong>
                    {activeSession.gapReason ? ` (${activeSession.gapReason})` : ''}
                  </p>
                  <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                    Clôturée par {activeSession.closedBy}. Une copie de sauvegarde a été enregistrée automatiquement.
                  </p>
                </div>

                {canReopen && (
                  <button
                    type="button"
                    onClick={() => {
                      setReopenReason('');
                      setReopenError(null);
                      setReopenOpen(true);
                    }}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Rouvrir la journée</span>
                  </button>
                )}
              </div>
            )}

            {activeSession.corrections.length > 0 && (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                <h4 className="text-[14px] font-bold text-[var(--text-primary)]">
                  Historique des réouvertures
                </h4>
                <ul className="mt-2 space-y-1.5 text-[14px] text-[var(--text-secondary)]">
                  {activeSession.corrections.map((c) => (
                    <li key={c.id}>
                      <strong className="text-[var(--text-primary)]">{c.by}</strong> ({new Date(c.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}) : {c.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Résumé WhatsApp + Exports */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Résumé WhatsApp
              </h3>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Un seul message par jour au propriétaire ({db.restaurant.whatsappOwnerNumber || 'non défini'}). Note : l’automatisation WhatsApp Web comporte un risque de restriction par WhatsApp ; le bouton manuel reste toujours disponible.
              </p>
              <div
                id="printable-area"
                className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3.5 "
              >
                <pre className="whitespace-pre-wrap font-mono-num text-[14px] leading-relaxed text-[var(--text-primary)]">
                  {waSummary.text}
                </pre>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <a
                  href={waSummary.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#2F9E44] px-4 text-sm font-bold text-white"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Envoyer par WhatsApp</span>
                </a>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] text-[14px] font-semibold hover:bg-[var(--border-subtle)] bg-[var(--surface-card)]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{copied ? 'Copié' : 'Copier'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportDaySummaryCsv(summary, db.restaurant.name)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] text-[14px] font-semibold hover:bg-[var(--border-subtle)] bg-[var(--surface-card)]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Excel (CSV)</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] text-[14px] font-semibold hover:bg-[var(--border-subtle)] bg-[var(--surface-card)]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Imprimer / PDF</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] p-6 bg-[var(--surface-card)]">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Confirmer la fermeture de la journée
            </h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Après confirmation, la journée du <strong className="font-mono-num">{targetDayKey}</strong> sera verrouillée. Seul un gérant pourra la rouvrir avec un motif tracé.
            </p>
            <div className="mt-4 space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 text-sm dark:bg-[var(--surface-muted)]">
              <div className="flex justify-between">
                <span>Attendu :</span>
                <strong className="font-mono-num">{formatFcfa(summary.expectedCash)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Compté :</span>
                <strong className="font-mono-num">{formatFcfa(countedNum)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Écart :</span>
                <strong className="font-mono-num">{formatFcfa(liveGap)}</strong>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="min-h-[48px] rounded-xl border border-[var(--border-subtle)] text-sm font-semibold bg-[var(--surface-card)]"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmOpen(false);
                  onCloseDay(targetDayKey, countedNum, summary.expectedCash, gapReason);
                }}
                className="min-h-[48px] rounded-xl text-[14px] font-bold text-white"
                style={{ backgroundColor: db.restaurant.primaryColor || 'var(--brand)' }}
              >
                Verrouiller la journée
              </button>
            </div>
          </div>
        </div>
      )}

      {reopenOpen && activeSession && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Rouvrir la journée du {targetDayKey}
            </h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Les ventes et dépenses pourront reprendre immédiatement. Indiquez un motif pour garder une trace dans l’historique.
            </p>
            {reopenError && (
              <div className="mt-3">
                <InlineAlert tone="danger" title={reopenError} />
              </div>
            )}
            <label htmlFor="reopen-reason-input" className="mt-4 mb-1.5 block text-sm font-medium text-[var(--text-primary)]">
              Motif obligatoire
            </label>
            <input
              id="reopen-reason-input"
              type="text"
              placeholder="Ex. Service du soir, clôture effectuée par erreur"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)]"
            />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setReopenOpen(false)}
                className="min-h-[48px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-sm font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!reopenReason.trim()) {
                    setReopenError('Saisissez un motif avant de rouvrir la journée.');
                    return;
                  }
                  setReopenOpen(false);
                  onReopenDay(activeSession.id, reopenReason.trim());
                }}
                className="min-h-[48px] rounded-xl text-[14px] font-bold text-white"
                style={{ backgroundColor: db.restaurant.primaryColor || 'var(--brand)' }}
              >
                Confirmer la réouverture
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
