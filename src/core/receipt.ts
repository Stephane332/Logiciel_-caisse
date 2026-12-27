// Module de ticket isolé (ESC/POS 58 mm ou 80 mm, texte lisible et reçu numérique QR).
// La facture électronique certifiée n'est PAS gérée dans cette version :
// le ticket n'est jamais présenté comme une facture certifiée.

import { formatFcfa } from './money';
import { orderTypeLabel } from './orders';
import type { Order, OrderSource, OrderStatus, OrderType, PaymentMethod, RestaurantConfig } from './types';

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

// --- Reçu numérique scannable via QR code (compact, autonome hors ligne et sécurisé) ---

export interface DigitalReceiptLine {
  name: string;
  quantity: number;
  unitPrice: number;
  note?: string;
}

export interface DigitalReceiptPayment {
  method: PaymentMethod;
  amount: number;
  reference?: string;
  receivedAmount?: number;
  changeAmount?: number;
}

export interface DigitalReceiptSnapshot {
  version: 1;
  restaurantId: string;
  restaurantName: string;
  restaurantPhone: string;
  restaurantAddress: string;
  primaryColor: string;
  orderId: string;
  ticketNumber: string;
  createdAt: string;
  source: OrderSource;
  type: OrderType;
  status: OrderStatus;
  customerName?: string;
  cashierName?: string;
  lines: DigitalReceiptLine[];
  subtotal: number;
  deliveryFee: number;
  creditApplied: number;
  total: number;
  payments: DigitalReceiptPayment[];
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlUtf8(token: string): string | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((token.length + 3) % 4);
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(padded);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
    } else {
      bytes = new Uint8Array(Buffer.from(padded, 'base64'));
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function clipSafeStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function clampInt(val: unknown, max = 50_000_000): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(max, Math.round(val)));
}

export function encodeDigitalReceiptToken(
  order: Order,
  config: Pick<
    RestaurantConfig,
    'restaurant_id' | 'name' | 'phone' | 'address' | 'primaryColor'
  >
): string {
  const compact = {
    v: 1,
    r: clipSafeStr(config.restaurant_id, 64),
    rn: clipSafeStr(config.name || 'Innova Group', 80),
    rp: clipSafeStr(config.phone, 30),
    ra: clipSafeStr(config.address, 120),
    pc: /^#[0-9a-fA-F]{3,6}$/.test(config.primaryColor) ? config.primaryColor : '#E8590C',
    id: clipSafeStr(order.id, 64),
    tk: clipSafeStr(order.ticketNumber, 24),
    dt: clipSafeStr(order.createdAt, 40),
    sr: order.source,
    tp: order.type,
    st: order.status,
    ...(order.customerName ? { cn: clipSafeStr(order.customerName, 60) } : {}),
    ...(order.cashierName ? { ca: clipSafeStr(order.cashierName, 60) } : {}),
    ln: order.lines.slice(0, 40).map((l) => [
      clipSafeStr(l.productName, 80),
      Math.max(1, Math.min(999, Math.round(l.quantity))),
      clampInt(l.unitPrice, 5_000_000),
      ...(l.note ? [clipSafeStr(l.note, 100)] : []),
    ]),
    sb: clampInt(order.subtotal),
    df: clampInt(order.deliveryFee, 500_000),
    cr: clampInt(order.creditApplied),
    tt: clampInt(order.total),
    pm: order.payments.slice(0, 10).map((p) => [
      p.method,
      clampInt(p.amount),
      p.reference ? clipSafeStr(p.reference, 40) : '',
      p.receivedAmount != null ? clampInt(p.receivedAmount) : -1,
      p.changeAmount != null ? clampInt(p.changeAmount) : -1,
    ]),
  };
  return encodeBase64UrlUtf8(JSON.stringify(compact));
}

export function buildDigitalReceiptUrl(
  order: Order,
  config: Pick<
    RestaurantConfig,
    'restaurant_id' | 'name' | 'phone' | 'address' | 'primaryColor' | 'publicBaseUrl'
  >,
  fallbackOrigin?: string
): string {
  const isPublicHttps = (raw?: string) => {
    if (!raw) return false;
    try {
      const u = new URL(raw.trim());
      return u.protocol === 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1' && u.hostname !== '[::1]';
    } catch {
      return false;
    }
  };
  const base = isPublicHttps(config.publicBaseUrl)
    ? config.publicBaseUrl!.trim().replace(/\/+$/, '')
    : isPublicHttps(fallbackOrigin)
    ? fallbackOrigin!.trim().replace(/\/+$/, '')
    : typeof window !== 'undefined' && isPublicHttps(window.location.origin)
    ? window.location.origin.replace(/\/+$/, '')
    : 'https://innova-group-caisse.web.app';

  const token = encodeDigitalReceiptToken(order, config);
  return `${base}/?view=client&r=${encodeURIComponent(config.restaurant_id)}&receipt=${encodeURIComponent(token)}`;
}

const VALID_SOURCES = new Set<OrderSource>(['PC', 'TEL', 'APP']);
const VALID_TYPES = new Set<OrderType>(['sur_place', 'a_emporter', 'livraison']);
const VALID_STATUSES = new Set<OrderStatus>([
  'en_attente_paiement',
  'en_attente',
  'acceptee',
  'prete',
  'remise',
  'annulee',
]);
const VALID_METHODS = new Set<PaymentMethod>(['especes', 'orange_money', 'avoir']);

export function parseDigitalReceiptToken(rawToken: string): DigitalReceiptSnapshot | null {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 4096) {
    return null;
  }
  const decoded = decodeBase64UrlUtf8(rawToken.trim());
  if (!decoded) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1) return null;

  const ticketNumber = clipSafeStr(obj.tk, 24);
  const restaurantName = clipSafeStr(obj.rn, 80);
  if (!ticketNumber || !restaurantName) return null;
  if (!Array.isArray(obj.ln) || obj.ln.length === 0 || obj.ln.length > 40) return null;

  const lines: DigitalReceiptLine[] = [];
  for (const rawLine of obj.ln) {
    if (!Array.isArray(rawLine) || rawLine.length < 3) return null;
    const name = clipSafeStr(rawLine[0], 80);
    const quantity = clampInt(rawLine[1], 999);
    const unitPrice = clampInt(rawLine[2], 5_000_000);
    const note = rawLine.length >= 4 ? clipSafeStr(rawLine[3], 100) : '';
    if (!name || quantity < 1) return null;
    lines.push({ name, quantity, unitPrice, ...(note ? { note } : {}) });
  }

  const payments: DigitalReceiptPayment[] = [];
  if (Array.isArray(obj.pm)) {
    for (const rawPay of obj.pm.slice(0, 10)) {
      if (!Array.isArray(rawPay) || rawPay.length < 2) continue;
      const method = rawPay[0] as PaymentMethod;
      if (!VALID_METHODS.has(method)) continue;
      const amount = clampInt(rawPay[1]);
      const reference = clipSafeStr(rawPay[2], 40);
      const recv = typeof rawPay[3] === 'number' && rawPay[3] >= 0 ? clampInt(rawPay[3]) : undefined;
      const chg = typeof rawPay[4] === 'number' && rawPay[4] >= 0 ? clampInt(rawPay[4]) : undefined;
      payments.push({
        method,
        amount,
        ...(reference ? { reference } : {}),
        ...(recv != null ? { receivedAmount: recv } : {}),
        ...(chg != null ? { changeAmount: chg } : {}),
      });
    }
  }

  const source = VALID_SOURCES.has(obj.sr as OrderSource) ? (obj.sr as OrderSource) : 'PC';
  const type = VALID_TYPES.has(obj.tp as OrderType) ? (obj.tp as OrderType) : 'sur_place';
  const status = VALID_STATUSES.has(obj.st as OrderStatus) ? (obj.st as OrderStatus) : 'remise';
  const rawColor = clipSafeStr(obj.pc, 7);
  const primaryColor = /^#[0-9a-fA-F]{3,6}$/.test(rawColor) ? rawColor : '#E8590C';

  return {
    version: 1,
    restaurantId: clipSafeStr(obj.r, 64),
    restaurantName,
    restaurantPhone: clipSafeStr(obj.rp, 30),
    restaurantAddress: clipSafeStr(obj.ra, 120),
    primaryColor,
    orderId: clipSafeStr(obj.id, 64),
    ticketNumber,
    createdAt: clipSafeStr(obj.dt, 40) || new Date().toISOString(),
    source,
    type,
    status,
    customerName: clipSafeStr(obj.cn, 60) || undefined,
    cashierName: clipSafeStr(obj.ca, 60) || undefined,
    lines,
    subtotal: clampInt(obj.sb),
    deliveryFee: clampInt(obj.df, 500_000),
    creditApplied: clampInt(obj.cr),
    total: clampInt(obj.tt),
    payments,
  };
}
