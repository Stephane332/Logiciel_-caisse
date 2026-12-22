// Calculs monétaires stricts en Franc CFA (FCFA) — entiers uniquement, aucune décimale.

import type { OrderLineSnapshot, PaymentEntry } from './types';

export function assertIntegerFcfa(value: number, label = 'Montant'): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} invalide`);
  }
  return Math.round(value);
}

export function formatFcfa(amount: number): string {
  const integer = assertIntegerFcfa(amount);
  // Séparateur d'espace fine insécable compatible partout (sans décimale)
  const sign = integer < 0 ? '-' : '';
  const absStr = Math.abs(integer).toString();
  const formatted = absStr.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${formatted} FCFA`;
}

export function computeLineTotal(line: Pick<OrderLineSnapshot, 'unitPrice' | 'quantity'>): number {
  return assertIntegerFcfa(line.unitPrice * line.quantity, 'Total ligne');
}

export function computeSubtotal(lines: Pick<OrderLineSnapshot, 'unitPrice' | 'quantity'>[]): number {
  return lines.reduce((sum, line) => sum + computeLineTotal(line), 0);
}

export function computeOrderTotal(
  subtotal: number,
  deliveryFee: number,
  creditApplied = 0
): number {
  const raw = assertIntegerFcfa(subtotal) + assertIntegerFcfa(deliveryFee) - assertIntegerFcfa(creditApplied);
  return Math.max(0, raw);
}

export function computeCashChange(amountDue: number, receivedAmount: number): {
  valid: boolean;
  change: number;
  missing: number;
} {
  const due = assertIntegerFcfa(amountDue, 'Montant dû');
  const received = assertIntegerFcfa(receivedAmount, 'Montant reçu');
  if (received < due) {
    return { valid: false, change: 0, missing: due - received };
  }
  return { valid: true, change: received - due, missing: 0 };
}

export function computeConfirmedPaid(payments: Pick<PaymentEntry, 'amount' | 'confirmed'>[]): number {
  return payments
    .filter((p) => p.confirmed)
    .reduce((sum, p) => sum + assertIntegerFcfa(p.amount), 0);
}

export function computeRecordedPaid(payments: Pick<PaymentEntry, 'amount'>[]): number {
  return payments.reduce((sum, p) => sum + assertIntegerFcfa(p.amount), 0);
}

export function computeRemainingDue(total: number, payments: Pick<PaymentEntry, 'amount' | 'confirmed'>[]): number {
  return Math.max(0, assertIntegerFcfa(total) - computeConfirmedPaid(payments));
}

export function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback déterministe compatible environnements sans randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
