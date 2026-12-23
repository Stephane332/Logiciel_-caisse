// Module de ticket isolé (ESC/POS 58 mm ou 80 mm et texte lisible).
// La facture électronique certifiée n'est PAS gérée dans cette version :
// le ticket n'est jamais présenté comme une facture certifiée.

import { formatFcfa } from './money';
import { orderTypeLabel } from './orders';
import type { Order, RestaurantConfig } from './types';

function centerLine(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  const left = Math.floor((width - text.length) / 2);
  return ' '.repeat(left) + text;
}

function pairLine(left: string, right: string, width: number): string {
  const space = Math.max(1, width - left.length - right.length);
  if (left.length + right.length + 1 > width) {
    return `${left.slice(0, Math.max(4, width - right.length - 1))} ${right}`;
  }
  return `${left}${' '.repeat(space)}${right}`;
}

export function buildReceiptText(
  order: Order,
  config: Pick<RestaurantConfig, 'name' | 'address' | 'phone' | 'printerPaperWidth'>
): string {
  const width = config.printerPaperWidth === 58 ? 32 : 44;
  const sep = '-'.repeat(width);
  const lines: string[] = [];

  lines.push(centerLine(config.name.toUpperCase(), width));
  if (config.address) lines.push(centerLine(config.address, width));
  if (config.phone) lines.push(centerLine(`Tel : ${config.phone}`, width));
  lines.push(sep);
  lines.push(pairLine(`Ticket : ${order.ticketNumber}`, orderTypeLabel(order.type), width));
  const dateStr = new Date(order.createdAt).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  lines.push(`Date : ${dateStr}`);
  if (order.cashierName) lines.push(`Caissier : ${order.cashierName}`);
  if (order.customerName) lines.push(`Client : ${order.customerName}`);
  if (order.status === 'annulee') {
    lines.push(sep);
    lines.push(centerLine('*** VENTE ANNULEE ***', width));
    if (order.cancelReason) lines.push(`Motif : ${order.cancelReason}`);
  }
  lines.push(sep);

  for (const item of order.lines) {
    const qtyLabel = `${item.quantity}x ${item.productName}`;
    lines.push(pairLine(qtyLabel, formatFcfa(item.unitPrice * item.quantity), width));
    if (item.note && item.note.trim()) {
      lines.push(`  Note : ${item.note.trim()}`);
    }
  }

  lines.push(sep);
  lines.push(pairLine('Sous-total', formatFcfa(order.subtotal), width));
  if (order.deliveryFee > 0) {
    lines.push(pairLine('Frais de livraison', formatFcfa(order.deliveryFee), width));
  }
  if (order.creditApplied > 0) {
    lines.push(pairLine('Avoir client deduit', `-${formatFcfa(order.creditApplied)}`, width));
  }
  lines.push(pairLine('TOTAL', formatFcfa(order.total), width));
  lines.push(sep);

  for (const pay of order.payments) {
    const label =
      pay.method === 'especes'
        ? 'Especes'
        : pay.method === 'orange_money'
        ? `Orange Money${pay.reference ? ` (${pay.reference})` : ''}`
        : 'Avoir client';
    lines.push(pairLine(label, formatFcfa(pay.amount), width));
    if (pay.method === 'especes' && pay.receivedAmount != null) {
      lines.push(pairLine('  Recu', formatFcfa(pay.receivedAmount), width));
      lines.push(pairLine('  Monnaie rendue', formatFcfa(pay.changeAmount ?? 0), width));
    }
  }

  lines.push(sep);
  lines.push(centerLine('Merci pour votre visite !', width));
  lines.push(centerLine('Ticket de caisse simple', width));
  lines.push(centerLine('(Non certifie fiscalement)', width));
  return lines.join('\n');
}

// Séquence ESC/POS brute prête pour imprimante thermique USB/Bluetooth 58 ou 80 mm.
export function buildEscPosPayload(
  order: Order,
  config: Pick<RestaurantConfig, 'name' | 'address' | 'phone' | 'printerPaperWidth'>
): Uint8Array {
  const encoder = new TextEncoder();
  const init = [0x1b, 0x40]; // ESC @ initialise
  const textBytes = Array.from(encoder.encode(buildReceiptText(order, config) + '\n\n\n'));
  const cut = [0x1d, 0x56, 0x41, 0x03]; // coupe partielle
  return new Uint8Array([...init, ...textBytes, ...cut]);
}
