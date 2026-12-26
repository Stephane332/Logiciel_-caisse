// Calcul proportionnel des commissions plateforme / intégrateur et suivi des versements quotidiens.
// Exemple de référence : taux 5 % => 50 FCFA pour 1 000 FCFA, proportionnel à toute somme.

import { assertIntegerFcfa } from './money';
import type { CommissionSettlement, RestaurantConfig } from './types';

export interface DayCommissionStatus {
  enabled: boolean;
  dayKey: string;
  ratePercent: number;
  salesBaseAmount: number;
  orderCount: number;
  expectedAmount: number;
  paidAmount: number;
  cashPaidAmount: number;
  orangeMoneyPaidAmount: number;
  remainingAmount: number;
  isSettled: boolean;
  settlements: CommissionSettlement[];
}

export function normalizeCommissionRate(ratePercent: number | undefined): number {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) return 5;
  return Math.max(0, Math.min(50, Math.round(ratePercent * 100) / 100));
}

export function computeCommissionAmount(baseAmount: number, ratePercent: number): number {
  const safeBase = Math.max(0, assertIntegerFcfa(baseAmount));
  const safeRate = normalizeCommissionRate(ratePercent);
  return Math.round((safeBase * safeRate) / 100);
}

export function getDayCommissionStatus(
  dayKey: string,
  salesBaseAmount: number,
  orderCount: number,
  settlements: CommissionSettlement[],
  config: Pick<RestaurantConfig, 'commissionEnabled' | 'commissionRatePercent'>
): DayCommissionStatus {
  const enabled = config.commissionEnabled !== false;
  const ratePercent = normalizeCommissionRate(config.commissionRatePercent);
  const safeBase = Math.max(0, Math.round(salesBaseAmount));
  const expectedAmount = enabled ? computeCommissionAmount(safeBase, ratePercent) : 0;

  const daySettlements = settlements.filter((s) => s.dayKey === dayKey && s.status === 'paid');
  const paidAmount = daySettlements.reduce((sum, s) => sum + Math.max(0, Math.round(s.commissionAmount)), 0);
  const cashPaidAmount = daySettlements
    .filter((s) => s.paymentMethod === 'especes')
    .reduce((sum, s) => sum + Math.max(0, Math.round(s.commissionAmount)), 0);
  const orangeMoneyPaidAmount = daySettlements
    .filter((s) => s.paymentMethod === 'orange_money')
    .reduce((sum, s) => sum + Math.max(0, Math.round(s.commissionAmount)), 0);

  const remainingAmount = enabled ? Math.max(0, expectedAmount - paidAmount) : 0;
  const isSettled = !enabled || expectedAmount === 0 || remainingAmount === 0;

  return {
    enabled,
    dayKey,
    ratePercent,
    salesBaseAmount: safeBase,
    orderCount,
    expectedAmount,
    paidAmount,
    cashPaidAmount,
    orangeMoneyPaidAmount,
    remainingAmount,
    isSettled,
    settlements: daySettlements,
  };
}
