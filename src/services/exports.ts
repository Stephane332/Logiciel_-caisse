// Export CSV (compatible Excel avec BOM UTF-8), sauvegarde JSON et impression PDF.

import type { DaySummaryMetrics } from '../core/closing';
import { formatFcfa } from '../core/money';
import type { AppDatabase, Order } from '../core/types';

function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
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
    ['Date', summary.dayKey],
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
  downloadBlob(csv, `resume-${summary.dayKey}.csv`, 'text/csv;charset=utf-8;');
}

export function exportOrdersHistoryCsv(orders: Order[], filenamePrefix = 'historique-ventes'): void {
  const header = ['Ticket', 'Date', 'Source', 'Type', 'Statut', 'Sous-total', 'Livraison', 'Total', 'Paiements', 'Caissier', 'Motif annulation'];
  const rows = orders.map((o) => [
    o.ticketNumber,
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
    `sauvegarde-fasocaisse-${stamp}.json`,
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
    `Écart de caisse : ${summary.cashGap != null ? formatFcfa(summary.cashGap) : 'Non clôturé'}`,
  ].join('\n');
}
