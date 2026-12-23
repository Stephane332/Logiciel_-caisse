import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFcfa,
  computeCashChange,
  computeOrderTotal,
  computeSubtotal,
} from './money';
import { buildOrangeMoneyUssd } from './ussd';
import {
  PIN_MAX_FAILED_ATTEMPTS,
  createEmptyPinLockout,
  hashPin,
  hashPinSecure,
  hasPermission,
  isPbkdf2Hash,
  verifyStaffPin,
  verifyStaffPinSecure,
} from './auth';
import {
  applyServerClockSample,
  getServerNowIso,
  resetClockOffsetForTest,
} from '../services/clock';
import {
  computeMovementStock,
  detectNegativeStockConflicts,
  getProductAvailability,
} from './stock';
import {
  applyLateDelay,
  computeDisplayedPrepMinutes,
  detectPriceChanges,
  evaluatePrepaymentRequirement,
  formatTicketNumber,
  getReservationPhase,
  isPaymentPendingAlertOverdue,
  isPickupTimeValid,
  isRestaurantResponding,
  validateBurkinaPhone,
} from './orders';
import {
  buildWhatsappDailySummary,
  computeCashierOwnMetrics,
  computeDaySummary,
  computeExpectedCash,
  findOpenPreviousDay,
} from './closing';
import { buildReceiptText } from './receipt';
import { buildSeedDatabase } from './seed';
import type { Order, StockMovement } from './types';

test('money: integer FCFA formatting and change calculation', () => {
  assert.equal(formatFcfa(2500), '2 500 FCFA');
  assert.equal(formatFcfa(125000), '125 000 FCFA');
  assert.equal(formatFcfa(0), '0 FCFA');
  assert.equal(computeSubtotal([{ unitPrice: 2000, quantity: 3 }]), 6000);
  assert.equal(computeOrderTotal(6000, 1000, 500), 6500);
  assert.equal(computeOrderTotal(500, 0, 1000), 0);

  assert.deepEqual(computeCashChange(3500, 5000), {
    valid: true,
    change: 1500,
    missing: 0,
  });
  assert.deepEqual(computeCashChange(3500, 2000), {
    valid: false,
    change: 0,
    missing: 1500,
  });
});

test('ussd: builds Orange Money code with encoded * and #', () => {
  const res = buildOrangeMoneyUssd(
    {
      orangeMoneyNumber: '76 00 11 22',
      ussdTemplate: '*144*10*NUMERO*MONTANT#',
    },
    3500
  );
  assert.equal(res.code, '*144*10*76001122*3500#');
  assert.equal(res.telUri, 'tel:%2A144%2A10%2A76001122%2A3500%23');
});

test('auth: PIN verification and RBAC restrictions', () => {
  const db = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  const ok = verifyStaffPin(db.users, '1234', db.restaurant.restaurant_id);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.user.role, 'caissier');

  const wrong = verifyStaffPin(db.users, '4321', db.restaurant.restaurant_id);
  assert.deepEqual(wrong, { ok: false, reason: 'wrong_pin' });

  const deactivated = [
    {
      ...db.users[0],
      active: false,
      pinHash: hashPin('5555', db.restaurant.restaurant_id),
    },
  ];
  assert.deepEqual(
    verifyStaffPin(deactivated, '5555', db.restaurant.restaurant_id),
    { ok: false, reason: 'inactive' }
  );

  // Caissier ne peut ni modifier un prix ni annuler une vente ni voir le tableau global
  assert.equal(hasPermission('caissier', 'edit_menu_prices'), false);
  assert.equal(hasPermission('caissier', 'cancel_sale'), false);
  assert.equal(hasPermission('caissier', 'view_global_dashboard'), false);
  // Gérant peut annuler et modifier les prix
  assert.equal(hasPermission('gerant', 'cancel_sale'), true);
  assert.equal(hasPermission('gerant', 'edit_menu_prices'), true);
  // Propriétaire ne vend pas
  assert.equal(hasPermission('proprietaire', 'sell'), false);
  assert.equal(hasPermission('proprietaire', 'view_global_dashboard'), true);
  // Admin technique aucune action de vente
  assert.equal(hasPermission('admin', 'sell'), false);
});

test('stock: movement sum minus active reservations and conflict detection', () => {
  const db = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  const p = db.products.find((x) => x.id === 'prod-9')!; // stock initial = 4
  assert.equal(computeMovementStock(p.id, db.stockMovements), 4);

  const availBefore = getProductAvailability(p, db.stockMovements, []);
  assert.equal(availBefore.availableStock, 4);
  assert.equal(availBefore.isLowStock, true);

  // Réservation de 4 unités via APP
  const appOrder: Order = {
    id: 'o-app-res',
    restaurant_id: db.restaurant.restaurant_id,
    ticketNumber: 'APP-0099',
    source: 'APP',
    type: 'a_emporter',
    status: 'en_attente',
    lines: [
      {
        id: 'l-1',
        productId: p.id,
        productName: p.name,
        unitPrice: p.price,
        quantity: 4,
        prepMinutes: p.prepMinutes,
        resellable: p.resellable,
      },
    ],
    subtotal: 4000,
    deliveryFee: 0,
    creditApplied: 0,
    total: 4000,
    payments: [],
    dayKey: '2026-12-21',
    requiresPrepayment: false,
    requiredAmount: 0,
    createdAt: '2026-12-21T12:00:00.000Z',
    updatedAt: '2026-12-21T12:00:00.000Z',
    syncStatus: 'synced',
  };
  const availReserved = getProductAvailability(p, db.stockMovements, [appOrder]);
  assert.equal(availReserved.availableStock, 0);
  assert.equal(availReserved.isAvailable, false);
  assert.equal(availReserved.reason, 'out_of_stock');

  // Vente hors ligne qui pousse le stock en négatif
  const negMove: StockMovement = {
    id: 'mv-neg',
    restaurant_id: db.restaurant.restaurant_id,
    productId: p.id,
    type: 'sale',
    quantityDelta: -2,
    note: 'Vente hors ligne',
    createdAt: '2026-12-21T12:05:00.000Z',
  };
  const conflicts = detectNegativeStockConflicts(
    [p],
    [...db.stockMovements, negMove],
    [appOrder]
  );
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].availableStock, -2);
  assert.equal(conflicts[0].affectedOrders.length, 1);
});

test('orders: numbering, prep time, surge mode, reservations, late delay, price change', () => {
  const db = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  assert.equal(formatTicketNumber('PC', 1), 'PC-0001');
  assert.equal(formatTicketNumber('TEL', 42), 'TEL-0042');
  assert.equal(formatTicketNumber('APP', 120), 'APP-0120');

  // Temps affiché
  assert.equal(
    computeDisplayedPrepMinutes('sur_place', [{ prepMinutes: 20 }], db.restaurant),
    null
  );
  assert.equal(
    computeDisplayedPrepMinutes(
      'a_emporter',
      [{ prepMinutes: 8 }, { prepMinutes: 20 }],
      db.restaurant
    ),
    20
  );
  assert.equal(
    computeDisplayedPrepMinutes(
      'a_emporter',
      [{ prepMinutes: 8 }, { prepMinutes: 20 }],
      { ...db.restaurant, surgeMode: true, surgeExtraMinutes: 10 }
    ),
    30
  );
  assert.equal(
    computeDisplayedPrepMinutes('livraison', [{ prepMinutes: 5 }], db.restaurant),
    35
  );

  // Heure de retrait trop proche refusée
  assert.equal(
    isPickupTimeValid('2026-12-21T12:05:00.000Z', '2026-12-21T12:00:00.000Z', 15),
    false
  );
  assert.equal(
    isPickupTimeValid('2026-12-21T12:20:00.000Z', '2026-12-21T12:00:00.000Z', 15),
    true
  );

  // Phases de réservation
  const baseOrder = {
    type: 'a_emporter' as const,
    status: 'en_attente' as const,
    pickupTimeIso: '2026-12-21T12:30:00.000Z',
  };
  assert.equal(
    getReservationPhase(baseOrder, '2026-12-21T12:35:00.000Z', db.restaurant),
    'firm'
  );
  assert.equal(
    getReservationPhase(baseOrder, '2026-12-21T12:50:00.000Z', db.restaurant),
    'grace'
  );
  assert.equal(
    getReservationPhase(baseOrder, '2026-12-21T13:45:00.000Z', db.restaurant),
    'expired'
  );

  // Retard utilisable une seule fois
  const o: Order = { ...db.orders[3], pickupTimeIso: '2026-12-21T12:30:00.000Z', lateReported: false };
  const late1 = applyLateDelay(o);
  assert.equal(late1.ok, true);
  if (late1.ok) {
    assert.equal(late1.newPickupTimeIso, '2026-12-21T12:40:00.000Z');
  }
  const late2 = applyLateDelay({ ...o, lateReported: true });
  assert.deepEqual(late2, { ok: false, reason: 'already_used' });

  // Alerte 5 min + heartbeat 2 min
  assert.equal(
    isPaymentPendingAlertOverdue(
      {
        status: 'en_attente_paiement',
        paymentRequestedAt: '2026-12-21T12:00:00.000Z',
        createdAt: '2026-12-21T12:00:00.000Z',
      },
      '2026-12-21T12:06:00.000Z'
    ),
    true
  );
  assert.equal(
    isRestaurantResponding('2026-12-21T11:57:00.000Z', '2026-12-21T12:00:00.000Z'),
    false
  );
  assert.equal(
    isRestaurantResponding('2026-12-21T11:59:00.000Z', '2026-12-21T12:00:00.000Z'),
    true
  );

  // Changement de prix avant validation
  const changes = detectPriceChanges(
    [{ id: '1', productId: 'prod-1', productName: 'Classic Burger', unitPrice: 1800, quantity: 1, prepMinutes: 12, resellable: true }],
    db.products
  );
  assert.equal(changes.length, 1);
  assert.equal(changes[0].newPrice, 2000);

  // Téléphone Burkina Faso
  assert.equal(validateBurkinaPhone('70 45 12 89'), true);
  assert.equal(validateBurkinaPhone('+226 76 11 22 33'), true);
  assert.equal(validateBurkinaPhone('1234'), false);
});

test('orders: prepayment thresholds and non-resellable product', () => {
  const db = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  const resellableLine = [
    { id: '1', productId: 'prod-1', productName: 'Classic Burger', unitPrice: 2000, quantity: 2, prepMinutes: 12, resellable: true },
  ];
  // Tous les seuils désactivés au départ
  const freeEval = evaluatePrepaymentRequirement(resellableLine, 'a_emporter', db.restaurant, 0);
  assert.equal(freeEval.required, false);
  assert.equal(freeEval.allowPayOnSite, true);

  // Seuil montant actif
  const cfgAmount = {
    ...db.restaurant,
    prepaymentMode: 'totalite' as const,
    thresholds: {
      ...db.restaurant.thresholds,
      cartAmount: { enabled: true, value: 3000 },
    },
  };
  const blocked = evaluatePrepaymentRequirement(resellableLine, 'a_emporter', cfgAmount, 0);
  assert.equal(blocked.required, true);
  assert.equal(blocked.allowPayOnSite, false);
  assert.equal(blocked.requiredAmount, 4000);

  // Produit non revendable -> acompte obligatoire même sans seuil
  const nonResellable = [
    { id: '2', productId: 'prod-6', productName: 'Tacos', unitPrice: 2500, quantity: 1, prepMinutes: 12, resellable: false },
  ];
  const nrEval = evaluatePrepaymentRequirement(nonResellable, 'a_emporter', db.restaurant, 0);
  assert.equal(nrEval.required, true);
  assert.equal(nrEval.requiredAmount, 1250); // 50% acompte
});

test('closing: 200 simulated sales with cancellations produce exact totals to the franc', () => {
  const dayKey = '2026-12-21';
  const orders: Order[] = [];
  let expectedCashSales = 0;
  let expectedOmSales = 0;
  let expectedCount = 0;
  let expectedCancelled = 0;
  let expectedDelivery = 0;

  for (let i = 1; i <= 200; i++) {
    const isCancelled = i % 17 === 0;
    const isOm = i % 3 === 0;
    const subtotal = 1500 + (i % 5) * 500;
    const deliveryFee = i % 10 === 0 ? 1000 : 0;
    const total = subtotal + deliveryFee;

    if (isCancelled) {
      expectedCancelled++;
    } else {
      expectedCount++;
      expectedDelivery += deliveryFee;
      if (isOm) expectedOmSales += total;
      else expectedCashSales += total;
    }

    orders.push({
      id: `sim-${i}`,
      restaurant_id: 'rest-1',
      ticketNumber: formatTicketNumber(i % 4 === 0 ? 'APP' : 'PC', i),
      source: i % 4 === 0 ? 'APP' : 'PC',
      type: deliveryFee > 0 ? 'livraison' : 'sur_place',
      status: isCancelled ? 'annulee' : 'remise',
      lines: [
        {
          id: `sl-${i}`,
          productId: 'prod-1',
          productName: 'Classic Burger',
          unitPrice: subtotal,
          quantity: 1,
          prepMinutes: 10,
          resellable: true,
        },
      ],
      subtotal,
      deliveryFee,
      creditApplied: 0,
      total,
      payments: isCancelled
        ? []
        : [
            {
              id: `sp-${i}`,
              restaurant_id: 'rest-1',
              orderId: `sim-${i}`,
              method: isOm ? 'orange_money' : 'especes',
              amount: total,
              confirmed: true,
              createdAt: `${dayKey}T13:00:00.000Z`,
            },
          ],
      cashierId: 'user-cashier-1',
      cashierName: 'Awa',
      dayKey,
      requiresPrepayment: false,
      requiredAmount: 0,
      createdAt: `${dayKey}T13:00:00.000Z`,
      updatedAt: `${dayKey}T13:00:00.000Z`,
      syncStatus: 'synced',
    });
  }

  const expenses = [
    {
      id: 'exp-1',
      restaurant_id: 'rest-1',
      dayKey,
      amount: 12000,
      label: 'Charbon',
      category: 'approvisionnement' as const,
      source: 'caisse' as const,
      userId: 'user-cashier-1',
      userName: 'Awa',
      createdAt: `${dayKey}T10:00:00.000Z`,
    },
  ];
  const openingFloat = 20000;
  const countedCash = computeExpectedCash(openingFloat, expectedCashSales, 12000) - 500;

  const summary = computeDaySummary(dayKey, orders, expenses, {
    id: 'sess-1',
    restaurant_id: 'rest-1',
    dayKey,
    openingFloat,
    openedBy: 'Awa',
    openedAt: `${dayKey}T08:00:00.000Z`,
    status: 'closed',
    countedCash,
    corrections: [],
  });

  assert.equal(summary.salesCount, expectedCount);
  assert.equal(summary.cancelledCount, expectedCancelled);
  assert.equal(summary.cashSales, expectedCashSales);
  assert.equal(summary.orangeMoneySales, expectedOmSales);
  assert.equal(summary.deliveryFeesTotal, expectedDelivery);
  assert.equal(summary.expectedCash, openingFloat + expectedCashSales - 12000);
  assert.equal(summary.cashGap, -500);
  assert.equal(
    summary.dayBalance,
    expectedCashSales + expectedOmSales - 12000
  );

  // Une commande APP non payée en attente ne doit pas gonfler le chiffre d'affaires
  const unpaidAppOrder: Order = {
    ...orders[0],
    id: 'unpaid-app',
    source: 'APP',
    status: 'en_attente',
    payments: [],
    subtotal: 4000,
    total: 4000,
  };
  const summaryWithUnpaid = computeDaySummary(dayKey, [...orders, unpaidAppOrder], expenses);
  assert.equal(summaryWithUnpaid.revenue, summary.revenue);
  assert.equal(summaryWithUnpaid.salesCount, summary.salesCount);

  // Résumé WhatsApp ne contient jamais le mot "bénéfice"
  const wa = buildWhatsappDailySummary(summary, {
    name: 'La Terrasse Grill',
    whatsappOwnerNumber: '22670451289',
  });
  assert.equal(wa.text.toLowerCase().includes('bénéfice'), false);
  assert.equal(wa.text.includes('Solde du jour'), true);

  // Caissier voit uniquement ses propres ventes
  const cashierStats = computeCashierOwnMetrics('user-cashier-1', orders, dayKey, 100000);
  assert.equal(cashierStats.todayCount, expectedCount);

  // Détection journée précédente non clôturée
  const unclosed = findOpenPreviousDay(
    [
      {
        id: 'old',
        restaurant_id: 'rest-1',
        dayKey: '2026-12-20',
        openingFloat: 15000,
        openedBy: 'Awa',
        openedAt: '2026-12-20T08:00:00.000Z',
        status: 'open',
        corrections: [],
      },
    ],
    dayKey
  );
  assert.equal(unclosed?.dayKey, '2026-12-20');
});

test('receipt: never presents ticket as certified electronic invoice', () => {
  const db = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  const txt = buildReceiptText(db.orders[0], db.restaurant);
  assert.equal(txt.includes('PC-0001'), true);
  assert.equal(txt.includes('Non certifie fiscalement'), true);
  assert.equal(txt.toLowerCase().includes('facture certifiée'), false);
});

test('C2: PBKDF2 salted PIN hashes differ for same PIN, migrate legacy, and lock after 5 failures', async () => {
  const h1 = await hashPinSecure('1234');
  const h2 = await hashPinSecure('1234');
  assert.equal(isPbkdf2Hash(h1), true);
  assert.equal(isPbkdf2Hash(h2), true);
  assert.notEqual(h1, h2, 'Deux utilisateurs avec le même PIN doivent avoir deux hachages différents');

  const legacyDb = buildSeedDatabase('2026-12-21T12:00:00.000Z');
  const migrated = await verifyStaffPinSecure(
    legacyDb.users,
    '1234',
    legacyDb.restaurant.restaurant_id,
    createEmptyPinLockout(),
    1_000_000
  );
  assert.equal(migrated.ok, true);
  if (migrated.ok) {
    assert.ok(migrated.migratedPinHash && isPbkdf2Hash(migrated.migratedPinHash));
  }

  let lockout = createEmptyPinLockout();
  let lastResult;
  for (let i = 0; i < PIN_MAX_FAILED_ATTEMPTS; i++) {
    lastResult = await verifyStaffPinSecure(
      legacyDb.users,
      '9876',
      legacyDb.restaurant.restaurant_id,
      lockout,
      2_000_000
    );
    lockout = lastResult.nextLockout;
  }
  assert.equal(lastResult?.ok, false);
  if (lastResult && !lastResult.ok) {
    assert.equal(lastResult.reason, 'locked_out');
    assert.ok((lastResult.remainingMs ?? 0) > 4 * 60_000);
  }
  // Même le bon PIN est refusé pendant le blocage
  const blockedValid = await verifyStaffPinSecure(
    legacyDb.users,
    '1234',
    legacyDb.restaurant.restaurant_id,
    lockout,
    2_060_000
  );
  assert.equal(blockedValid.ok, false);
  if (!blockedValid.ok) assert.equal(blockedValid.reason, 'locked_out');
});

test('C3: server clock offset corrects a phone set 30 minutes ahead', () => {
  resetClockOffsetForTest();
  const realServerMs = new Date('2026-12-22T12:00:00.000Z').getTime();
  const skewedPhoneMs = new Date('2026-12-22T12:30:00.000Z').getTime();
  applyServerClockSample(realServerMs, skewedPhoneMs);
  assert.equal(getServerNowIso(skewedPhoneMs), '2026-12-22T12:00:00.000Z');
  assert.equal(
    isPickupTimeValid('2026-12-22T12:10:00.000Z', getServerNowIso(skewedPhoneMs), 15),
    false
  );
  assert.equal(
    isPickupTimeValid('2026-12-22T12:20:00.000Z', getServerNowIso(skewedPhoneMs), 15),
    true
  );
  resetClockOffsetForTest();
});

test('C4/H6: 5000 simulated sales aggregate cleanly in well under 5 seconds', () => {
  const start = performance.now();
  const dayKey = '2026-12-22';
  const orders: Order[] = [];
  for (let i = 1; i <= 5000; i++) {
    orders.push({
      id: `perf-${i}`,
      restaurant_id: 'rest-perf',
      ticketNumber: formatTicketNumber('PC', i),
      source: 'PC',
      type: 'sur_place',
      status: 'remise',
      lines: [
        {
          id: `pl-${i}`,
          productId: 'prod-1',
          productName: 'Burger',
          unitPrice: 2000,
          quantity: 1,
          prepMinutes: 10,
          resellable: true,
        },
      ],
      subtotal: 2000,
      deliveryFee: 0,
      creditApplied: 0,
      total: 2000,
      payments: [
        {
          id: `pp-${i}`,
          restaurant_id: 'rest-perf',
          orderId: `perf-${i}`,
          method: 'especes',
          amount: 2000,
          confirmed: true,
          createdAt: `${dayKey}T12:00:00.000Z`,
        },
      ],
      dayKey,
      requiresPrepayment: false,
      requiredAmount: 0,
      createdAt: `${dayKey}T12:00:00.000Z`,
      updatedAt: `${dayKey}T12:00:00.000Z`,
      syncStatus: 'synced',
    });
  }
  const summary = computeDaySummary(dayKey, orders, []);
  const elapsedMs = performance.now() - start;
  assert.equal(summary.salesCount, 5000);
  assert.equal(summary.cashSales, 10_000_000);
  assert.ok(elapsedMs < 5000, `Aggregation took ${elapsedMs}ms`);
});

test('deleteProduct: hard-deletes unused dish and archives dish referenced in orders', async () => {
  const { deleteProduct } = await import('../services/store');
  const db = buildSeedDatabase('2026-12-23T12:00:00.000Z');
  const manager = db.users.find((u) => u.role === 'gerant') || db.users[0];

  // Produit jamais vendu ni mouvementé -> suppression physique complète
  const unusedProd = {
    ...db.products[0],
    id: 'prod-unused-test',
    name: 'Plat Test Inutilisé',
  };
  const dbWithUnused = { ...db, products: [...db.products, unusedProd] };
  const hardRes = deleteProduct(dbWithUnused, unusedProd.id, manager);
  assert.equal(hardRes.mode, 'deleted');
  assert.equal(
    hardRes.db.products.some((p) => p.id === unusedProd.id),
    false
  );

  // Produit déjà présent dans l'historique des commandes -> archivage (active=false, deleted=true)
  const usedProductId = db.orders[0].lines[0].productId;
  const archiveRes = deleteProduct(db, usedProductId, manager);
  assert.equal(archiveRes.mode, 'archived');
  const archived = archiveRes.db.products.find((p) => p.id === usedProductId);
  assert.ok(archived);
  assert.equal(archived.active, false);
  assert.equal(archived.deleted, true);
  assert.equal(archived.manualSoldOut, true);
  // L'historique comptable reste intact
  assert.equal(archiveRes.db.orders[0].lines[0].productId, usedProductId);
});

test('reopenDailySession: enforces manager role & reason, unlocks day and logs correction', async () => {
  const { closeDailySession, openDailySession, reopenDailySession } = await import('../services/store');
  let db = buildSeedDatabase('2026-12-23T12:00:00.000Z');
  const manager = db.users.find((u) => u.role === 'gerant')!;
  const cashier = db.users.find((u) => u.role === 'caissier')!;
  const dayKey = '2026-12-23';

  db = openDailySession(db, dayKey, 10000, manager);
  db = closeDailySession(db, dayKey, 10000, 10000, '', manager);
  const closedSession = db.sessions.find((s) => s.dayKey === dayKey)!;
  assert.equal(closedSession.status, 'closed');

  // Caissier refusé
  const deniedCashier = reopenDailySession(db, closedSession.id, 'Besoin de vendre', cashier);
  assert.equal(deniedCashier.sessions.find((s) => s.id === closedSession.id)?.status, 'closed');

  // Motif vide refusé
  const deniedEmpty = reopenDailySession(db, closedSession.id, '   ', manager);
  assert.equal(deniedEmpty.sessions.find((s) => s.id === closedSession.id)?.status, 'closed');

  // Gérant avec motif accepté
  const reopened = reopenDailySession(db, closedSession.id, 'Service du soir', manager);
  const active = reopened.sessions.find((s) => s.id === closedSession.id)!;
  assert.equal(active.status, 'open');
  assert.equal(active.corrections.length, 1);
  assert.ok(active.corrections[0].note.includes('Service du soir'));
  assert.ok(reopened.auditLogs.some((a) => a.action === 'Réouverture de journée'));
});

test('sellOrderToCounterCustomer: creates customer credit only for confirmed non-avoir payments', async () => {
  const { sellOrderToCounterCustomer } = await import('../services/store');
  const db = buildSeedDatabase('2026-12-23T12:00:00.000Z');
  const manager = db.users.find((u) => u.role === 'gerant')!;

  const paidAppOrder: Order = {
    id: 'app-paid-test',
    restaurant_id: db.restaurant.restaurant_id,
    ticketNumber: 'APP-0777',
    source: 'APP',
    type: 'a_emporter',
    status: 'prete',
    lines: [
      {
        id: 'l-paid',
        productId: db.products[0].id,
        productName: db.products[0].name,
        unitPrice: 2000,
        quantity: 2,
        prepMinutes: 10,
        resellable: true,
        note: 'Sans oignon',
      },
    ],
    subtotal: 4000,
    deliveryFee: 0,
    creditApplied: 0,
    total: 4000,
    payments: [
      {
        id: 'p-om-confirmed',
        restaurant_id: db.restaurant.restaurant_id,
        orderId: 'app-paid-test',
        method: 'orange_money',
        amount: 2000,
        confirmed: true,
        reference: 'OM-123',
        createdAt: '2026-12-23T12:00:00.000Z',
      },
      {
        id: 'p-om-pending',
        restaurant_id: db.restaurant.restaurant_id,
        orderId: 'app-paid-test',
        method: 'orange_money',
        amount: 2000,
        confirmed: false,
        createdAt: '2026-12-23T12:01:00.000Z',
      },
    ],
    dayKey: '2026-12-23',
    customerDeviceId: 'dev-credit-test',
    customerName: 'Amina',
    customerPhone: '70112233',
    requiresPrepayment: true,
    requiredAmount: 2000,
    createdAt: '2026-12-23T12:00:00.000Z',
    updatedAt: '2026-12-23T12:00:00.000Z',
    syncStatus: 'synced',
  };

  const withOrder = { ...db, orders: [paidAppOrder, ...db.orders] };
  const afterResale = sellOrderToCounterCustomer(withOrder, paidAppOrder.id, manager, false);
  const resold = afterResale.orders.find((o) => o.id === paidAppOrder.id)!;
  assert.equal(resold.status, 'annulee');
  assert.equal(resold.soldToCounterCustomer, true);
  // Seul le paiement confirmé de 2000 FCFA devient un avoir
  const createdCredit = afterResale.credits.find((c) => c.orderId === paidAppOrder.id)!;
  assert.ok(createdCredit);
  assert.equal(createdCredit.amountDelta, 2000);
  // La note client figure sur le ticket imprimé
  const receipt = buildReceiptText(paidAppOrder, db.restaurant);
  assert.ok(receipt.includes('Sans oignon'));
});
