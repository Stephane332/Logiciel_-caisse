// Gestion de la journée, solde espèces théorique, écart de caisse, commission, résumé et tableaux de bord.
// Règle stricte : le solde (ventes - dépenses) n'est JAMAIS appelé "bénéfice".

import { getDayCommissionStatus } from './commission';
import { formatFcfa } from './money';
import type {
  CommissionSettlement,
  DailySession,
  Expense,
  Order,
  RestaurantConfig,
} from './types';

export function findOpenPreviousDay(
  sessions: DailySession[],
  todayDayKey: string
): DailySession | undefined {
  return sessions.find((s) => s.status === 'open' && s.dayKey < todayDayKey);
}

export function computeExpectedCash(
  openingFloat: number,
  cashSales: number,
  cashExpenses: number,
  cashCommissionsPaid = 0
): number {
  return (
    Math.round(openingFloat) +
    Math.round(cashSales) -
    Math.round(cashExpenses) -
    Math.round(cashCommissionsPaid)
  );
}

export interface DaySummaryMetrics {
  dayKey: string;
  salesCount: number;
  cancelledCount: number;
  revenue: number; // chiffre d'affaires (hors livraisons séparées)
  deliveryFeesTotal: number;
  grossTotal: number;
  cashSales: number;
  orangeMoneySales: number;
  creditSales: number;
  posSalesTotal: number;
  posSalesCount: number;
  appSalesTotal: number;
  appSalesCount: number;
  expensesCash: number;
  expensesOrangeMoney: number;
  expensesTotal: number;
  dayBalance: number; // solde du jour (ventes - dépenses, jamais appelé bénéfice)
  commissionEnabled: boolean;
  commissionRatePercent: number;
  commissionExpected: number;
  commissionPaid: number;
  commissionCashPaid: number;
  commissionOmPaid: number;
  commissionRemaining: number;
  commissionSettled: boolean;
  netAfterExpensesAndCommission: number; // net disponible après dépenses & commission
  averageBasket: number;
  expectedCash: number;
  openingFloat: number;
  countedCash?: number;
  cashGap?: number;
  topProducts: { productName: string; quantity: number; revenue: number }[];
  peakHours: { hourLabel: string; count: number; revenue: number }[];
}

export function computeDaySummary(
  dayKey: string,
  orders: Order[],
  expenses: Expense[],
  session?: DailySession,
  commissions: CommissionSettlement[] = [],
  commissionConfig: Pick<RestaurantConfig, 'commissionEnabled' | 'commissionRatePercent'> = {
    commissionEnabled: true,
    commissionRatePercent: 5,
  }
): DaySummaryMetrics {
  const dayOrders = orders.filter((o) => o.dayKey === dayKey);
  const validOrders = dayOrders.filter(
    (o) =>
      o.status !== 'annulee' &&
      (o.status === 'remise' || o.payments.some((p) => p.confirmed))
  );
  const cancelledCount = dayOrders.filter((o) => o.status === 'annulee').length;

  let cashSales = 0;
  let orangeMoneySales = 0;
  let creditSales = 0;
  let revenue = 0;
  let deliveryFeesTotal = 0;
  let posSalesTotal = 0;
  let posSalesCount = 0;
  let appSalesTotal = 0;
  let appSalesCount = 0;

  const productMap = new Map<string, { productName: string; quantity: number; revenue: number }>();
  const hourMap = new Map<number, { count: number; revenue: number }>();

  for (const order of validOrders) {
    revenue += order.subtotal;
    deliveryFeesTotal += order.deliveryFee;
    const orderGross = order.total;

    if (order.source === 'APP') {
      appSalesCount += 1;
      appSalesTotal += orderGross;
    } else {
      posSalesCount += 1;
      posSalesTotal += orderGross;
    }

    for (const p of order.payments) {
      if (!p.confirmed) continue;
      if (p.method === 'especes') cashSales += p.amount;
      else if (p.method === 'orange_money') orangeMoneySales += p.amount;
      else if (p.method === 'avoir') creditSales += p.amount;
    }

    for (const line of order.lines) {
      const existing = productMap.get(line.productName) || {
        productName: line.productName,
        quantity: 0,
        revenue: 0,
      };
      existing.quantity += line.quantity;
      existing.revenue += line.unitPrice * line.quantity;
      productMap.set(line.productName, existing);
    }

    const hour = new Date(order.createdAt).getUTCHours();
    const hBucket = hourMap.get(hour) || { count: 0, revenue: 0 };
    hBucket.count += 1;
    hBucket.revenue += orderGross;
    hourMap.set(hour, hBucket);
  }

  const dayExpenses = expenses.filter((e) => e.dayKey === dayKey);
  const expensesCash = dayExpenses
    .filter((e) => e.source === 'caisse')
    .reduce((s, e) => s + e.amount, 0);
  const expensesOrangeMoney = dayExpenses
    .filter((e) => e.source === 'orange_money')
    .reduce((s, e) => s + e.amount, 0);
  const expensesTotal = expensesCash + expensesOrangeMoney;

  const grossTotal = revenue + deliveryFeesTotal;
  const dayBalance = grossTotal - expensesTotal;

  const commStatus = getDayCommissionStatus(
    dayKey,
    grossTotal,
    validOrders.length,
    commissions,
    commissionConfig
  );
  const netAfterExpensesAndCommission = dayBalance - commStatus.paidAmount;

  const averageBasket = validOrders.length > 0 ? Math.round(grossTotal / validOrders.length) : 0;
  const openingFloat = session?.openingFloat ?? 0;
  const expectedCash = computeExpectedCash(
    openingFloat,
    cashSales,
    expensesCash,
    commStatus.cashPaidAmount
  );
  const cashGap = session?.countedCash != null ? session.countedCash - expectedCash : undefined;

  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 6);

  const peakHours = Array.from(hourMap.entries())
    .map(([h, stats]) => ({
      hourLabel: `${String(h).padStart(2, '0')}h`,
      count: stats.count,
      revenue: stats.revenue,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    dayKey,
    salesCount: validOrders.length,
    cancelledCount,
    revenue,
    deliveryFeesTotal,
    grossTotal,
    cashSales,
    orangeMoneySales,
    creditSales,
    posSalesTotal,
    posSalesCount,
    appSalesTotal,
    appSalesCount,
    expensesCash,
    expensesOrangeMoney,
    expensesTotal,
    dayBalance,
    commissionEnabled: commStatus.enabled,
    commissionRatePercent: commStatus.ratePercent,
    commissionExpected: commStatus.expectedAmount,
    commissionPaid: commStatus.paidAmount,
    commissionCashPaid: commStatus.cashPaidAmount,
    commissionOmPaid: commStatus.orangeMoneyPaidAmount,
    commissionRemaining: commStatus.remainingAmount,
    commissionSettled: commStatus.isSettled,
    netAfterExpensesAndCommission,
    averageBasket,
    expectedCash,
    openingFloat,
    countedCash: session?.countedCash,
    cashGap,
    topProducts,
    peakHours,
  };
}

export interface CashierOwnMetrics {
  todayTotal: number;
  todayCount: number;
  weekTotal: number;
  monthTotal: number;
  bestSale: number;
  bestDay: { dayKey: string; total: number } | null;
  topProducts: { productName: string; quantity: number }[];
  dailyGoal: number;
  goalProgressPercent: number;
}

// Le caissier voit UNIQUEMENT ses propres chiffres : jamais de dépenses, de solde ni des autres.
export function computeCashierOwnMetrics(
  cashierId: string,
  orders: Order[],
  todayDayKey: string,
  dailyGoal: number
): CashierOwnMetrics {
  const own = orders.filter(
    (o) => o.cashierId === cashierId && o.status !== 'annulee' && o.status !== 'en_attente_paiement'
  );
  const todayDate = new Date(`${todayDayKey}T12:00:00Z`).getTime();
  const weekPrefix = todayDate - 6 * 86_400_000;
  const monthPrefix = todayDayKey.slice(0, 7);

  let todayTotal = 0;
  let todayCount = 0;
  let weekTotal = 0;
  let monthTotal = 0;
  let bestSale = 0;
  const dayTotals = new Map<string, number>();
  const productCounts = new Map<string, number>();

  for (const o of own) {
    const oTime = new Date(`${o.dayKey}T12:00:00Z`).getTime();
    if (o.dayKey === todayDayKey) {
      todayTotal += o.total;
      todayCount += 1;
    }
    if (oTime >= weekPrefix && oTime <= todayDate + 86_400_000) {
      weekTotal += o.total;
    }
    if (o.dayKey.startsWith(monthPrefix)) {
      monthTotal += o.total;
    }
    if (o.total > bestSale) {
      bestSale = o.total;
    }
    dayTotals.set(o.dayKey, (dayTotals.get(o.dayKey) || 0) + o.total);
    for (const l of o.lines) {
      productCounts.set(l.productName, (productCounts.get(l.productName) || 0) + l.quantity);
    }
  }

  let bestDay: { dayKey: string; total: number } | null = null;
  for (const [dk, tot] of dayTotals.entries()) {
    if (!bestDay || tot > bestDay.total) {
      bestDay = { dayKey: dk, total: tot };
    }
  }

  const topProducts = Array.from(productCounts.entries())
    .map(([productName, quantity]) => ({ productName, quantity }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);

  const safeGoal = Math.max(1, Math.round(dailyGoal));
  const goalProgressPercent = Math.min(100, Math.round((todayTotal / safeGoal) * 100));

  return {
    todayTotal,
    todayCount,
    weekTotal,
    monthTotal,
    bestSale,
    bestDay,
    topProducts,
    dailyGoal: safeGoal,
    goalProgressPercent,
  };
}

export function buildWhatsappDailySummary(
  summary: DaySummaryMetrics,
  config: Pick<RestaurantConfig, 'name' | 'whatsappOwnerNumber' | 'commissionRecipientName'>
): { text: string; url: string } {
  const topLines =
    summary.topProducts.length > 0
      ? summary.topProducts
          .slice(0, 4)
          .map((p, i) => `${i + 1}. ${p.productName} (${p.quantity})`)
          .join('\n')
      : 'Aucune vente enregistrée';

  const gapLine =
    summary.cashGap != null
      ? `Écart de caisse : ${formatFcfa(summary.cashGap)}`
      : 'Écart de caisse : non clôturé';

  const commissionLine = summary.commissionEnabled
    ? `Commission ${config.commissionRecipientName || 'plateforme'} (${summary.commissionRatePercent}%) : ${formatFcfa(summary.commissionPaid)} réglés / ${formatFcfa(summary.commissionExpected)} attendus${summary.commissionRemaining > 0 ? ` (reste ${formatFcfa(summary.commissionRemaining)})` : ' · Soldée'}`
    : 'Commission plateforme : désactivée';

  const text = [
    `Résumé du ${summary.dayKey} — ${config.name}`,
    `Ventes : ${summary.salesCount} (annulées : ${summary.cancelledCount})`,
    `Chiffre d'affaires : ${formatFcfa(summary.revenue)}`,
    `Frais de livraison (à part) : ${formatFcfa(summary.deliveryFeesTotal)}`,
    `Espèces : ${formatFcfa(summary.cashSales)}`,
    `Orange Money : ${formatFcfa(summary.orangeMoneySales)}`,
    `Caisse : ${summary.posSalesCount} (${formatFcfa(summary.posSalesTotal)})`,
    `Application : ${summary.appSalesCount} (${formatFcfa(summary.appSalesTotal)})`,
    `Dépenses : ${formatFcfa(summary.expensesTotal)}`,
    `Solde du jour (ventes - dépenses) : ${formatFcfa(summary.dayBalance)}`,
    commissionLine,
    `Net après dépenses & commission : ${formatFcfa(summary.netAfterExpensesAndCommission)}`,
    `Panier moyen : ${formatFcfa(summary.averageBasket)}`,
    gapLine,
    `Top produits :\n${topLines}`,
  ].join('\n');

  const phone = (config.whatsappOwnerNumber || '').replace(/\D+/g, '');
  const baseUrl = phone ? `https://wa.me/${phone}` : 'https://wa.me/';
  return {
    text,
    url: `${baseUrl}?text=${encodeURIComponent(text)}`,
  };
}
