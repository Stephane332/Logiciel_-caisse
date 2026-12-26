import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  FileText,
  Lock,
  MessageCircle,
  Play,
  Printer,
  RotateCcw,
  Send,
  Smartphone,
} from 'lucide-react';
import {
  buildWhatsappDailySummary,
  computeDaySummary,
  findOpenPreviousDay,
} from '../core/closing';
import { computeCommissionAmount } from '../core/commission';
import { formatFcfa } from '../core/money';
import { getEveningSettlementTargetDayKey, getTodayDayKey } from '../core/orders';
import { buildOrangeMoneyUssd } from '../core/ussd';
import type { AppDatabase, StaffUser } from '../core/types';
import { exportDaySummaryCsv, shareOrDownloadOwnerReportFile } from '../services/exports';
import { sendAutomatedWhatsAppSummary } from '../services/pushClient';
import { getServerNowIso } from '../services/store';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface PosClosingViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  onOpenDay: (dayKey: string, openingFloat: number) => void;
  onCloseDay: (dayKey: string, countedCash: number, expectedCash: number, gapReason: string) => void;
  onReopenDay: (sessionId: string, reason: string) => void;
  onPayCommission: (payload: {
    dayKey: string;
    salesBaseAmount: number;
    ratePercent: number;
    commissionAmount: number;
    orderCount: number;
    paymentMethod: 'orange_money' | 'especes';
    reference?: string;
  }) => void;
  onUpdateOwnerWhatsapp: (phone: string) => void;
  onMarkReportSent: (dayKey: string) => void;
}

export const PosClosingView: React.FC<PosClosingViewProps> = ({
  db,
  currentUser,
  onOpenDay,
  onCloseDay,
  onReopenDay,
  onPayCommission,
  onUpdateOwnerWhatsapp,
  onMarkReportSent,
}) => {
  const nowIso = getServerNowIso();
  const todayKey = getTodayDayKey(nowIso, db.restaurant);
  const eveningKey = getEveningSettlementTargetDayKey(nowIso, db.restaurant);
  const openPrevious = findOpenPreviousDay(db.sessions, todayKey);
  const defaultDayKey = openPrevious?.dayKey || eveningKey;
  const [selectedDayKey, setSelectedDayKey] = useState<string>(defaultDayKey);

  useEffect(() => {
    setSelectedDayKey(defaultDayKey);
  }, [defaultDayKey]);

  const targetDayKey =
    selectedDayKey === todayKey || selectedDayKey === eveningKey || selectedDayKey === openPrevious?.dayKey
      ? selectedDayKey
      : defaultDayKey;

  const activeSession =
    db.sessions.find((s) => s.dayKey === targetDayKey && s.status === 'open') ||
    db.sessions.find((s) => s.dayKey === targetDayKey);

  const summary = useMemo(
    () =>
      computeDaySummary(
        targetDayKey,
        db.orders,
        db.expenses,
        activeSession,
        db.commissions || [],
        db.restaurant
      ),
    [targetDayKey, db.orders, db.expenses, activeSession, db.commissions, db.restaurant]
  );

  const [ownerPhoneInput, setOwnerPhoneInput] = useState(db.restaurant.whatsappOwnerNumber || '');
  const [ownerSavedOk, setOwnerSavedOk] = useState(false);

  useEffect(() => {
    setOwnerPhoneInput(db.restaurant.whatsappOwnerNumber || '');
  }, [db.restaurant.whatsappOwnerNumber]);

  const effectiveConfigForReport = useMemo(
    () => ({
      ...db.restaurant,
      whatsappOwnerNumber: ownerPhoneInput.trim(),
    }),
    [db.restaurant, ownerPhoneInput]
  );

  const waSummary = useMemo(
    () => buildWhatsappDailySummary(summary, effectiveConfigForReport),
    [summary, effectiveConfigForReport]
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
  const [waSending, setWaSending] = useState(false);
  const [waStatusMsg, setWaStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fileShareBusy, setFileShareBusy] = useState(false);

  // État règlement de commission en 1 clic
  const [commMethod, setCommMethod] = useState<'orange_money' | 'especes'>('orange_money');
  const [commRefInput, setCommRefInput] = useState('');
  const [commPaidBanner, setCommPaidBanner] = useState<string | null>(null);
  const [copiedUssd, setCopiedUssd] = useState(false);

  const dayCommissionRecords = useMemo(
    () => (db.commissions || []).filter((c) => c.dayKey === targetDayKey && c.status === 'paid'),
    [db.commissions, targetDayKey]
  );

  const commUssd = useMemo(() => {
    const recipientPhone = (db.restaurant.commissionRecipientPhone || '').trim();
    if (!recipientPhone || summary.commissionRemaining <= 0) return null;
    return buildOrangeMoneyUssd(
      {
        ...db.restaurant,
        orangeMoneyNumber: recipientPhone,
        orangeMoneyMerchantCode: undefined,
      },
      summary.commissionRemaining
    );
  }, [db.restaurant, summary.commissionRemaining]);

  const handleSaveOwnerPhone = () => {
    onUpdateOwnerWhatsapp(ownerPhoneInput.trim());
    setOwnerSavedOk(true);
    window.setTimeout(() => setOwnerSavedOk(false), 2200);
  };

  const handleSendWhatsAppAuto = async () => {
    const phone = ownerPhoneInput.trim();
    if (!phone) {
      setWaStatusMsg({
        ok: false,
        text: 'Saisissez le numéro WhatsApp du patron ci-dessus avant d’envoyer.',
      });
      return;
    }
    if (phone !== (db.restaurant.whatsappOwnerNumber || '').trim()) {
      onUpdateOwnerWhatsapp(phone);
    }
    setWaSending(true);
    setWaStatusMsg(null);
    const res = await sendAutomatedWhatsAppSummary({
      toPhone: phone,
      text: waSummary.text,
    });
    setWaSending(false);
    if (res.ok) {
      onMarkReportSent(targetDayKey);
      setWaStatusMsg({ ok: true, text: 'Rapport envoyé automatiquement au patron.' });
    } else {
      setWaStatusMsg({
        ok: false,
        text: res.reason || 'Envoi automatique indisponible — utilisez « Envoyer le fichier au patron » ou « Ouvrir dans WhatsApp ».',
      });
    }
  };

  const handleShareOwnerReportFile = async () => {
    const cleanPhone = ownerPhoneInput.trim();
    if (cleanPhone !== (db.restaurant.whatsappOwnerNumber || '').trim()) {
      onUpdateOwnerWhatsapp(cleanPhone);
    }
    setFileShareBusy(true);
    setWaStatusMsg(null);
    try {
      const res = await shareOrDownloadOwnerReportFile(
        summary,
        effectiveConfigForReport,
        db.orders,
        db.commissions || []
      );
      onMarkReportSent(targetDayKey);
      setWaStatusMsg({
        ok: true,
        text:
          res.mode === 'shared'
            ? 'Fichier rapport partagé avec succès.'
            : `Fichier rapport téléchargé (rapport-${targetDayKey}.html). Joignez-le directement sur WhatsApp au patron.`,
      });
    } catch {
      setWaStatusMsg({ ok: false, text: 'Impossible de générer le fichier rapport.' });
    } finally {
      setFileShareBusy(false);
    }
  };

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
    onOpenDay(targetDayKey, val);
  };

  const handleOneClickPayCommission = () => {
    if (summary.commissionRemaining <= 0) return;
    onPayCommission({
      dayKey: targetDayKey,
      salesBaseAmount: summary.grossTotal,
      ratePercent: summary.commissionRatePercent,
      commissionAmount: summary.commissionRemaining,
      orderCount: summary.salesCount,
      paymentMethod: commMethod,
      reference: commRefInput.trim() || undefined,
    });
    setCommRefInput('');
    setCommPaidBanner(
      `Commission de ${formatFcfa(summary.commissionRemaining)} enregistrée (${commMethod === 'orange_money' ? 'Orange Money' : 'Espèces caisse'}).`
    );
    window.setTimeout(() => setCommPaidBanner(null), 4000);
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

  const brand = db.restaurant.primaryColor || '#E8590C';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">
            Clôture & versement du soir ({targetDayKey})
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Règlement de commission ({summary.commissionRatePercent}%), comptage des espèces, verrouillage et fichier rapport pour le patron.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {eveningKey !== todayKey && (
            <div className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
              <button
                type="button"
                onClick={() => setSelectedDayKey(eveningKey)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition ${
                  targetDayKey === eveningKey
                    ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Soir ({eveningKey})
              </button>
              <button
                type="button"
                onClick={() => setSelectedDayKey(todayKey)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-bold transition ${
                  targetDayKey === todayKey
                    ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Service nuit ({todayKey})
              </button>
            </div>
          )}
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
      </div>

      {eveningKey !== todayKey && (
        <InlineAlert
          tone="info"
          title={`Service 24h/24 actif après ${db.restaurant.commissionCutoffTime || '22:00'}`}
          description={`Les nouvelles ventes enregistrées maintenant comptent automatiquement sur ${todayKey}, pendant que vous réglez et clôturez ${eveningKey}.`}
        />
      )}

      {openPrevious && openPrevious.dayKey !== targetDayKey && (
        <InlineAlert
          tone="danger"
          title={`La journée du ${openPrevious.dayKey} n’a pas été clôturée`}
          description="Fermez d’abord cette journée précédente avant d’ouvrir celle d’aujourd’hui."
        />
      )}

      {commPaidBanner && <InlineAlert tone="success" title={commPaidBanner} />}
      {error && <InlineAlert tone="danger" title={error} />}

      {/* Carte dédiée : Règlement de commission en 1 clic */}
      {summary.commissionEnabled && (
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] text-[var(--brand)]">
                <Coins className="h-4 w-4" aria-hidden="true" />
                <span>
                  Commission {db.restaurant.commissionRecipientName || 'Innova Group'} · {summary.commissionRatePercent}%
                </span>
              </div>
              <h3 className="mt-1 text-lg font-bold text-[var(--text-primary)]">
                Versement du soir pour le {targetDayKey}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Taux proportionnel de {summary.commissionRatePercent}% sur {summary.salesCount} vente(s) (
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatFcfa(summary.grossTotal)}
                </strong>
                ) · Ex. 1 000 F →{' '}
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatFcfa(computeCommissionAmount(1000, summary.commissionRatePercent))}
                </strong>
                , 2 000 F →{' '}
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatFcfa(computeCommissionAmount(2000, summary.commissionRatePercent))}
                </strong>
                , 5 000 F →{' '}
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {formatFcfa(computeCommissionAmount(5000, summary.commissionRatePercent))}
                </strong>
                .
              </p>
            </div>
            <StatusLabel
              tone={summary.commissionSettled ? 'success' : 'warning'}
              label={
                summary.commissionExpected === 0
                  ? 'Aucune vente sur la base'
                  : summary.commissionRemaining === 0
                  ? 'Commission soldée'
                  : `À régler : ${formatFcfa(summary.commissionRemaining)}`
              }
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Commission calculée</p>
              <p className="mt-0.5 font-mono-num text-lg font-extrabold text-[var(--text-primary)]">
                {formatFcfa(summary.commissionExpected)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Déjà réglée</p>
              <p className="mt-0.5 font-mono-num text-lg font-extrabold text-[var(--status-success)]">
                {formatFcfa(summary.commissionPaid)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Reste à verser</p>
              <p className="mt-0.5 font-mono-num text-lg font-extrabold text-[var(--brand)]">
                {formatFcfa(summary.commissionRemaining)}
              </p>
            </div>
          </div>

          {summary.commissionRemaining > 0 && (
            <div className="mt-4 space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>
                  Bénéficiaire :{' '}
                  <strong className="text-[var(--text-primary)]">
                    {db.restaurant.commissionRecipientName || 'Innova Group'}
                  </strong>
                  {db.restaurant.commissionRecipientPhone
                    ? ` · Orange Money ${db.restaurant.commissionRecipientPhone}`
                    : ' · N° Orange Money non défini dans Réglages'}
                </span>
                {commUssd && (
                  <div className="flex items-center gap-2">
                    <a
                      href={commUssd.telUri}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[var(--brand)] px-2.5 text-xs font-bold text-white"
                    >
                      <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Composer USSD</span>
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!navigator.clipboard) return;
                        try {
                          await navigator.clipboard.writeText(commUssd.code);
                          setCopiedUssd(true);
                          window.setTimeout(() => setCopiedUssd(false), 1800);
                        } catch {
                          // Ignoré
                        }
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {copiedUssd ? 'Copié' : commUssd.code}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-12">
                <div className="grid grid-cols-2 gap-2 sm:col-span-5">
                  <button
                    type="button"
                    onClick={() => setCommMethod('orange_money')}
                    className={`flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                      commMethod === 'orange_money'
                        ? 'border-transparent bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)]'
                    }`}
                  >
                    <Smartphone className="h-4 w-4" aria-hidden="true" />
                    <span>Orange Money</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCommMethod('especes')}
                    className={`flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                      commMethod === 'especes'
                        ? 'border-transparent bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)]'
                    }`}
                  >
                    <Banknote className="h-4 w-4" aria-hidden="true" />
                    <span>Espèces caisse</span>
                  </button>
                </div>

                <input
                  type="text"
                  placeholder={
                    commMethod === 'orange_money'
                      ? 'Référence OM (optionnel)'
                      : 'Note interne (optionnel)'
                  }
                  value={commRefInput}
                  onChange={(e) => setCommRefInput(e.target.value)}
                  className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-sm sm:col-span-3"
                />

                <button
                  type="button"
                  onClick={handleOneClickPayCommission}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold text-white shadow-sm transition hover:brightness-105 sm:col-span-4"
                  style={{ backgroundColor: brand }}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Régler en 1 clic ({formatFcfa(summary.commissionRemaining)})</span>
                </button>
              </div>
              {commMethod === 'especes' && (
                <p className="text-xs text-[var(--text-secondary)]">
                  En espèces caisse, ce montant est automatiquement déduit du solde espèces théorique du tiroir pour éviter tout écart.
                </p>
              )}
            </div>
          )}

          {dayCommissionRecords.length > 0 && (
            <div className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-2.5">
              <p className="text-xs font-bold text-[var(--text-secondary)]">
                Versements enregistrés ce jour
              </p>
              <ul className="mt-1.5 divide-y divide-[var(--border-subtle)] text-xs">
                {dayCommissionRecords.map((rec) => (
                  <li key={rec.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span className="text-[var(--text-primary)]">
                      {new Date(rec.paidAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} ·{' '}
                      <strong>{rec.paymentMethod === 'orange_money' ? 'Orange Money' : 'Espèces caisse'}</strong>
                      {rec.reference ? ` (${rec.reference})` : ''} · par {rec.paidBy}
                    </span>
                    <span className="font-mono-num font-bold text-[var(--status-success)]">
                      {formatFcfa(rec.commissionAmount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {!activeSession ? (
        <form
          onSubmit={handleOpenDay}
          className="max-w-md space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6"
        >
          <h3 className="text-lg font-bold text-[var(--text-primary)]">
            Ouvrir la journée ({targetDayKey})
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
            style={{ backgroundColor: brand }}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>Ouvrir la journée</span>
          </button>
        </form>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Détail comptable */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Suivi espèces, Orange Money & commissions
              </h3>
              <dl className="mt-4 divide-y divide-[var(--border-subtle)] text-sm">
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Fond de caisse</dt>
                  <dd className="font-mono-num font-semibold">{formatFcfa(summary.openingFloat)}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Ventes espèces</dt>
                  <dd className="font-mono-num font-semibold text-[var(--status-success)]">
                    +{formatFcfa(summary.cashSales)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[var(--text-secondary)]">Dépenses espèces</dt>
                  <dd className="font-mono-num font-semibold text-[var(--status-danger)]">
                    -{formatFcfa(summary.expensesCash)}
                  </dd>
                </div>
                {summary.commissionCashPaid > 0 && (
                  <div className="flex justify-between py-2.5">
                    <dt className="text-[var(--text-secondary)]">Commission réglée en espèces</dt>
                    <dd className="font-mono-num font-semibold text-[var(--status-danger)]">
                      -{formatFcfa(summary.commissionCashPaid)}
                    </dd>
                  </div>
                )}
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
                {summary.commissionEnabled && (
                  <div className="flex justify-between py-2.5">
                    <dt className="text-[var(--text-secondary)]">
                      Net après dépenses & commission réglée
                    </dt>
                    <dd className="font-mono-num font-bold text-[var(--text-primary)]">
                      {formatFcfa(summary.netAfterExpensesAndCommission)}
                    </dd>
                  </div>
                )}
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

          {/* Rapport journalier direct en fichier + WhatsApp (numéro patron modifiable sur place) */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-[var(--text-primary)]">
                    Rapport journalier du patron
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Modifiez le numéro à tout moment avant l’envoi et transmettez le rapport complet en fichier.
                  </p>
                </div>
                {activeSession.whatsappStatus === 'sent' && (
                  <StatusLabel tone="success" label="Envoyé" />
                )}
              </div>

              <div className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3">
                <label
                  htmlFor="closing-owner-phone"
                  className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Numéro WhatsApp du patron (modifiable avant envoi)
                </label>
                <div className="flex gap-2">
                  <input
                    id="closing-owner-phone"
                    type="text"
                    placeholder="Ex. +226 70 00 00 00"
                    value={ownerPhoneInput}
                    onChange={(e) => setOwnerPhoneInput(e.target.value)}
                    className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 font-mono-num text-sm text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveOwnerPhone}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    {ownerSavedOk ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--status-success)]" aria-hidden="true" />
                        <span>Enregistré</span>
                      </>
                    ) : (
                      <span>Mettre à jour</span>
                    )}
                  </button>
                </div>
              </div>

              <div
                id="printable-area"
                className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3.5"
              >
                <pre className="whitespace-pre-wrap font-mono-num text-[13px] leading-relaxed text-[var(--text-primary)]">
                  {waSummary.text}
                </pre>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={fileShareBusy}
                  onClick={handleShareOwnerReportFile}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold text-white shadow-sm transition hover:brightness-105 disabled:opacity-55"
                  style={{ backgroundColor: brand }}
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span>{fileShareBusy ? 'Préparation…' : 'Envoyer le fichier au patron'}</span>
                </button>

                <button
                  type="button"
                  disabled={waSending}
                  onClick={handleSendWhatsAppAuto}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#2F9E44]/40 bg-[#2F9E44]/10 px-4 text-sm font-bold text-[#1F6F2E] transition hover:bg-[#2F9E44]/15 disabled:opacity-55 dark:text-[#7DE090]"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>{waSending ? 'Envoi…' : 'Envoi auto (API WhatsApp)'}</span>
                </button>

                {waStatusMsg && (
                  <p
                    className={`text-[12.5px] font-medium ${
                      waStatusMsg.ok
                        ? 'text-[var(--status-success)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {waStatusMsg.text}
                  </p>
                )}

                <a
                  href={waSummary.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onMarkReportSent(targetDayKey)}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#2F9E44] px-4 text-sm font-bold text-white transition hover:brightness-105"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Ouvrir WhatsApp (texte)</span>
                </a>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{copied ? 'Copié' : 'Copier'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportDaySummaryCsv(summary, db.restaurant.name)}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PDF</span>
                  </button>
                </div>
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
