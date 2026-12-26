// Export CSV (compatible Excel avec BOM UTF-8), fichier rapport patron (.html autonome) et partage direct.

import type { DaySummaryMetrics } from '../core/closing';
import { formatFcfa } from '../core/money';
import type { AppDatabase, CommissionSettlement, Order, RestaurantConfig } from '../core/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadBlob(content: string | Blob, filename: string, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportDaySummaryCsv(summary: DaySummaryMetrics, restaurantName: string): void {
  const rows: (string | number)[][] = [
    ['Restaurant', restaurantName],
    ['Date comptable', summary.dayKey],
    ['Nombre de ventes', summary.salesCount],
    ['Ventes annulées', summary.cancelledCount],
    ['Chiffre d’affaires (hors livraison)', summary.revenue],
    ['Frais de livraison (à part)', summary.deliveryFeesTotal],
    ['Total encaissé brut', summary.grossTotal],
    ['Ventes Espèces', summary.cashSales],
    ['Ventes Orange Money', summary.orangeMoneySales],
    ['Ventes Caisse', summary.posSalesTotal],
    ['Ventes Application', summary.appSalesTotal],
    ['Dépenses Espèces', summary.expensesCash],
    ['Dépenses Orange Money', summary.expensesOrangeMoney],
    ['Total Dépenses', summary.expensesTotal],
    ['Solde du jour (ventes - dépenses)', summary.dayBalance],
    ['Taux commission (%)', summary.commissionEnabled ? summary.commissionRatePercent : 0],
    ['Commission attendue', summary.commissionExpected],
    ['Commission réglée', summary.commissionPaid],
    ['Commission réglée en espèces', summary.commissionCashPaid],
    ['Commission réglée via Orange Money', summary.commissionOmPaid],
    ['Commission restante à régler', summary.commissionRemaining],
    ['Net disponible après dépenses & commission', summary.netAfterExpensesAndCommission],
    ['Panier moyen', summary.averageBasket],
    ['Fond de caisse', summary.openingFloat],
    ['Solde espèces théorique', summary.expectedCash],
    ['Espèces comptées', summary.countedCash ?? ''],
    ['Écart de caisse', summary.cashGap ?? ''],
  ];

  const csv =
    '\uFEFF' +
    rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'))
      .join('\n');
  downloadBlob(csv, `rapport-${summary.dayKey}.csv`, 'text/csv;charset=utf-8;');
}

export function exportOrdersHistoryCsv(orders: Order[], filenamePrefix = 'historique-ventes'): void {
  const header = [
    'Ticket',
    'Journée',
    'Date',
    'Source',
    'Type',
    'Statut',
    'Sous-total',
    'Livraison',
    'Total',
    'Paiements',
    'Caissier',
    'Motif annulation',
  ];
  const rows = orders.map((o) => [
    o.ticketNumber,
    o.dayKey,
    new Date(o.createdAt).toLocaleString('fr-FR'),
    o.source,
    o.type,
    o.status,
    o.subtotal,
    o.deliveryFee,
    o.total,
    o.payments.map((p) => `${p.method}:${p.amount}`).join(' | '),
    o.cashierName || '',
    o.cancelReason || '',
  ]);

  const csv =
    '\uFEFF' +
    [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'))
      .join('\n');
  downloadBlob(csv, `${filenamePrefix}.csv`, 'text/csv;charset=utf-8;');
}

export function exportDatabaseBackupJson(db: AppDatabase): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadBlob(
    JSON.stringify(db, null, 2),
    `sauvegarde-innova-${stamp}.json`,
    'application/json;charset=utf-8;'
  );
}

export function formatSummaryForPrintText(summary: DaySummaryMetrics, restaurantName: string): string {
  return [
    `${restaurantName} — Rapport du ${summary.dayKey}`,
    `Ventes valides : ${summary.salesCount} (Annulées : ${summary.cancelledCount})`,
    `Chiffre d'affaires : ${formatFcfa(summary.revenue)}`,
    `Frais de livraison : ${formatFcfa(summary.deliveryFeesTotal)}`,
    `Espèces : ${formatFcfa(summary.cashSales)}`,
    `Orange Money : ${formatFcfa(summary.orangeMoneySales)}`,
    `Dépenses : ${formatFcfa(summary.expensesTotal)}`,
    `Solde du jour : ${formatFcfa(summary.dayBalance)}`,
    ...(summary.commissionEnabled
      ? [
          `Commission (${summary.commissionRatePercent}%) : ${formatFcfa(summary.commissionPaid)} réglés / ${formatFcfa(summary.commissionExpected)} attendus`,
          `Net après dépenses & commission : ${formatFcfa(summary.netAfterExpensesAndCommission)}`,
        ]
      : []),
    `Écart de caisse : ${summary.cashGap != null ? formatFcfa(summary.cashGap) : 'Non clôturé'}`,
  ].join('\n');
}

export function buildOwnerReportHtml(
  summary: DaySummaryMetrics,
  restaurant: Pick<
    RestaurantConfig,
    'name' | 'address' | 'phone' | 'whatsappOwnerNumber' | 'commissionRecipientName'
  >,
  orders: Order[],
  commissions: CommissionSettlement[]
): string {
  const dayOrders = orders.filter((o) => o.dayKey === summary.dayKey && o.status !== 'annulee');
  const dayComms = commissions.filter((c) => c.dayKey === summary.dayKey);
  const commRecipient = escapeHtml(restaurant.commissionRecipientName || 'Innova Group');

  const topRows =
    summary.topProducts.length > 0
      ? summary.topProducts
          .map(
            (p) =>
              `<tr><td>${escapeHtml(p.productName)}</td><td style="text-align:right;">${p.quantity}</td><td style="text-align:right;">${escapeHtml(formatFcfa(p.revenue))}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="3" style="color:#6b6258;">Aucune vente enregistrée</td></tr>';

  const commRows =
    dayComms.length > 0
      ? dayComms
          .map(
            (c) =>
              `<tr><td>${escapeHtml(new Date(c.paidAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}</td><td>${c.paymentMethod === 'orange_money' ? 'Orange Money' : 'Espèces caisse'}</td><td>${escapeHtml(c.reference || '—')}</td><td>${escapeHtml(c.paidBy)}</td><td style="text-align:right;font-weight:700;">${escapeHtml(formatFcfa(c.commissionAmount))}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="5" style="color:#6b6258;">Aucun versement enregistré pour cette journée</td></tr>';

  const orderRows = dayOrders
    .slice(0, 60)
    .map(
      (o) =>
        `<tr><td>${escapeHtml(o.ticketNumber)}</td><td>${escapeHtml(new Date(o.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}</td><td>${escapeHtml(o.source)}</td><td>${escapeHtml(o.cashierName || o.customerName || '—')}</td><td style="text-align:right;font-weight:600;">${escapeHtml(formatFcfa(o.total))}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Rapport journalier ${escapeHtml(summary.dayKey)} — ${escapeHtml(restaurant.name)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; background: #faf8f5; color: #191511; line-height: 1.45; }
  .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border: 1px solid #e2d9ce; border-radius: 14px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #191511; padding-bottom: 16px; margin-bottom: 20px; gap: 16px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 20px; font-weight: 800; }
  .meta { font-size: 13px; color: #5c544b; margin-top: 4px; }
  .badge { display: inline-block; background: #191511; color: #fff; font-size: 12px; font-weight: 700; padding: 5px 10px; border-radius: 6px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 22px; }
  .kpi { border: 1px solid #e2d9ce; border-radius: 10px; padding: 12px 14px; background: #faf8f5; }
  .kpi-label { font-size: 12px; color: #5c544b; font-weight: 600; }
  .kpi-val { font-size: 18px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #5c544b; margin: 22px 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #eee7dd; text-align: left; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5c544b; background: #faf8f5; }
  .comm-box { border: 1px solid #e2d9ce; border-left: 4px solid #e8590c; border-radius: 8px; padding: 12px 14px; background: #fffaf5; margin: 16px 0; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2d9ce; font-size: 12px; color: #5c544b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <h1>${escapeHtml(restaurant.name)}</h1>
        <div class="meta">${escapeHtml(restaurant.address || 'Rapport de gestion journalière')}${restaurant.phone ? ` · Tél : ${escapeHtml(restaurant.phone)}` : ''}</div>
      </div>
      <div style="text-align:right;">
        <span class="badge">Journée comptable ${escapeHtml(summary.dayKey)}</span>
        <div class="meta">Édité le ${escapeHtml(new Date().toLocaleString('fr-FR'))}</div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Chiffre d’affaires</div><div class="kpi-val">${escapeHtml(formatFcfa(summary.revenue))}</div></div>
      <div class="kpi"><div class="kpi-label">Livraisons (à part)</div><div class="kpi-val">${escapeHtml(formatFcfa(summary.deliveryFeesTotal))}</div></div>
      <div class="kpi"><div class="kpi-label">Dépenses</div><div class="kpi-val">${escapeHtml(formatFcfa(summary.expensesTotal))}</div></div>
      <div class="kpi"><div class="kpi-label">Net après commission</div><div class="kpi-val">${escapeHtml(formatFcfa(summary.netAfterExpensesAndCommission))}</div></div>
    </div>

    <div class="comm-box">
      <strong>Versement commission ${commRecipient} (${summary.commissionRatePercent}%)</strong><br/>
      Attendu : ${escapeHtml(formatFcfa(summary.commissionExpected))} · Réglé : <strong>${escapeHtml(formatFcfa(summary.commissionPaid))}</strong> · Reste : ${escapeHtml(formatFcfa(summary.commissionRemaining))}
    </div>

    <h2>Synthèse financière & Caisse</h2>
    <table>
      <tbody>
        <tr><td>Ventes valides / annulées</td><td style="text-align:right;">${summary.salesCount} valides · ${summary.cancelledCount} annulée(s)</td></tr>
        <tr><td>Encaissements Espèces</td><td style="text-align:right;">${escapeHtml(formatFcfa(summary.cashSales))}</td></tr>
        <tr><td>Encaissements Orange Money</td><td style="text-align:right;">${escapeHtml(formatFcfa(summary.orangeMoneySales))}</td></tr>
        <tr><td>Dépenses caisse / Orange Money</td><td style="text-align:right;">${escapeHtml(formatFcfa(summary.expensesCash))} / ${escapeHtml(formatFcfa(summary.expensesOrangeMoney))}</td></tr>
        <tr><td>Solde du jour (ventes − dépenses)</td><td style="text-align:right;font-weight:700;">${escapeHtml(formatFcfa(summary.dayBalance))}</td></tr>
        <tr><td>Fond de caisse initial</td><td style="text-align:right;">${escapeHtml(formatFcfa(summary.openingFloat))}</td></tr>
        <tr><td>Espèces attendues (après dépenses & commission espèces)</td><td style="text-align:right;font-weight:700;">${escapeHtml(formatFcfa(summary.expectedCash))}</td></tr>
        <tr><td>Espèces comptées / Écart de caisse</td><td style="text-align:right;font-weight:700;">${summary.countedCash != null ? escapeHtml(formatFcfa(summary.countedCash)) : 'Non clôturé'} / ${summary.cashGap != null ? escapeHtml(formatFcfa(summary.cashGap)) : '—'}</td></tr>
      </tbody>
    </table>

    <h2>Détail des versements de commission</h2>
    <table>
      <thead><tr><th>Heure</th><th>Moyen</th><th>Référence</th><th>Caissier</th><th style="text-align:right;">Montant</th></tr></thead>
      <tbody>${commRows}</tbody>
    </table>

    <h2>Meilleures ventes</h2>
    <table>
      <thead><tr><th>Produit</th><th style="text-align:right;">Qté</th><th style="text-align:right;">Total</th></tr></thead>
      <tbody>${topRows}</tbody>
    </table>

    ${
      orderRows
        ? `<h2>Tickets encaissés (${Math.min(dayOrders.length, 60)} sur ${dayOrders.length})</h2>
    <table>
      <thead><tr><th>Ticket</th><th>Heure</th><th>Canal</th><th>Opérateur / Client</th><th style="text-align:right;">Total</th></tr></thead>
      <tbody>${orderRows}</tbody>
    </table>`
        : ''
    }

    <div class="footer">
      <span>Destinataire patron : ${escapeHtml(restaurant.whatsappOwnerNumber || 'Non renseigné')}</span>
      <span>Document de gestion interne · Non certifié fiscalement</span>
    </div>
  </div>
</body>
</html>`;
}

export async function shareOrDownloadOwnerReportFile(
  summary: DaySummaryMetrics,
  restaurant: Pick<
    RestaurantConfig,
    'name' | 'address' | 'phone' | 'whatsappOwnerNumber' | 'commissionRecipientName'
  >,
  orders: Order[],
  commissions: CommissionSettlement[]
): Promise<{ mode: 'shared' | 'downloaded' }> {
  const html = buildOwnerReportHtml(summary, restaurant, orders, commissions);
  const slug = (restaurant.name || 'restaurant')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'restaurant';
  const filename = `rapport-${slug}-${summary.dayKey}.html`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'text/html' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Rapport du ${summary.dayKey} — ${restaurant.name}`,
          text: formatSummaryForPrintText(summary, restaurant.name),
        });
        return { mode: 'shared' };
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return { mode: 'downloaded' };
      }
    }
  }

  downloadBlob(blob, filename, 'text/html;charset=utf-8');
  return { mode: 'downloaded' };
}
