// Construction isolée du code USSD Orange Money (modifiable sans toucher le reste du code).
// Modèle validé par défaut : *144*10*NUMERO*MONTANT#

import { assertIntegerFcfa } from './money';

export interface UssdConfig {
  orangeMoneyNumber: string;
  orangeMoneyMerchantCode?: string;
  ussdTemplate: string; // ex: *144*10*NUMERO*MONTANT#
}

export interface UssdResult {
  code: string;
  telUri: string;
}

export function sanitizePhoneDigits(phone: string): string {
  return phone.replace(/\D+/g, '');
}

export function buildOrangeMoneyUssd(config: UssdConfig, amountFcfa: number): UssdResult {
  const cleanAmount = Math.max(0, assertIntegerFcfa(amountFcfa, 'Montant USSD'));
  const cleanNumber = sanitizePhoneDigits(config.orangeMoneyNumber || '');
  const cleanMerchant = sanitizePhoneDigits(config.orangeMoneyMerchantCode || '');
  const template = (config.ussdTemplate || '*144*10*NUMERO*MONTANT#').trim();

  const code = template
    .replace(/NUMERO/g, cleanNumber)
    .replace(/MARCHAND/g, cleanMerchant || cleanNumber)
    .replace(/MONTANT/g, String(cleanAmount));

  // Encodage correct de * (%2A) et # (%23) pour les liens téléphone Android / iPhone
  const encoded = code.replace(/\*/g, '%2A').replace(/#/g, '%23');
  return {
    code,
    telUri: `tel:${encoded}`,
  };
}
