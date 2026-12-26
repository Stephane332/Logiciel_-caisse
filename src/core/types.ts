// Modèle de données partagé entre la caisse, l'application client et le serveur.
// Toutes les tables portent restaurant_id, des identifiants UUID et des montants entiers en FCFA.

export type Role = 'caissier' | 'gerant' | 'proprietaire' | 'admin' | 'client';
export type OrderType = 'sur_place' | 'a_emporter' | 'livraison';
export type OrderSource = 'PC' | 'TEL' | 'APP';
export type PaymentMethod = 'especes' | 'orange_money' | 'avoir';
export type ExpenseCategory =
  | 'approvisionnement'
  | 'transport'
  | 'salaire'
  | 'electricite'
  | 'autre';
export type ExpenseSource = 'caisse' | 'orange_money';
export type StockMovementType =
  | 'initial'
  | 'restock'
  | 'sale'
  | 'cancellation'
  | 'correction';

export type OrderStatus =
  | 'en_attente_paiement'
  | 'en_attente'
  | 'acceptee'
  | 'prete'
  | 'remise'
  | 'annulee';

export type ThemeMode = 'light' | 'dark';
export type PaperWidth = 58 | 80;

export interface PrepaymentThresholdRule {
  enabled: boolean;
  value: number;
}

export interface RestaurantConfig {
  id: string;
  restaurant_id: string;
  name: string;
  tagline: string;
  phone: string;
  address: string;
  latitude?: number;
  longitude?: number;
  logoText: string;
  primaryColor: string;
  heroImageUrl?: string;
  openingHoursLabel: string;
  isOpen: boolean;
  deliveryFee: number; // entier FCFA
  deliveryEstimatedMinutes: number;
  cancelDelayMinutes: number; // délai après l'heure de retrait (défaut 60)
  firmReservationGraceMinutes: number; // réservation ferme (défaut 10)
  surgeMode: boolean; // mode affluence (+10 min réglable)
  surgeExtraMinutes: number;
  orangeMoneyNumber: string;
  orangeMoneyMerchantCode: string;
  ussdTemplate: string; // ex: *144*10*NUMERO*MONTANT#
  prepaymentMode: 'acompte' | 'totalite';
  depositPercent: number; // si acompte
  thresholds: {
    cartAmount: PrepaymentThresholdRule; // montant du panier en FCFA
    itemCount: PrepaymentThresholdRule; // nombre d'articles
    pendingOrders: PrepaymentThresholdRule; // commandes en attente pour un client
  };
  whatsappOwnerNumber: string;
  whatsappSummaryTime: string; // HH:mm
  whatsappAutomatedEnabled: boolean;
  commissionEnabled: boolean;
  commissionRatePercent: number; // ex. 5 = 50 FCFA par 1 000 FCFA
  commissionCutoffTime: string; // HH:mm, défaut 22:00
  commissionRecipientName: string;
  commissionRecipientPhone: string;
  businessDayCutoffEnabled: boolean; // >= 22h00 comptabilisé sur le jour suivant (service 24h/24)
  printerEnabled: boolean;
  printerPaperWidth: PaperWidth;
  dailySalesGoal: number; // objectif du jour pour le tableau de bord caissier
  cashGapAlertThreshold: number; // seuil d'alerte d'écart de caisse
  heartbeatAt: string; // ISO date — signal de la caisse
  activeWriterDevice: 'PC' | 'TEL'; // un seul appareil vend à la fois
  onboardingCompleted: boolean;
  publicBaseUrl?: string;
  cloudOwnerUid?: string;
  cloudSyncedAt?: string;
  reducedMotion: boolean;
  themeMode: ThemeMode;
  language: 'fr';
}

export interface StaffUser {
  id: string;
  restaurant_id: string;
  name: string;
  role: Exclude<Role, 'client'>;
  pinHash: string;
  active: boolean;
  createdAt: string;
}

export interface Category {
  id: string;
  restaurant_id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface Product {
  id: string;
  restaurant_id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number; // entier FCFA
  prepMinutes: number;
  resellable: boolean;
  trackStock: boolean;
  lowStockThreshold: number;
  manualSoldOut: boolean;
  active: boolean; // désactivé = disparaît de la vente, reste dans l'historique
  deleted?: boolean; // supprimé de la carte active, conservé si présent dans l'historique
  accentTone: 'orange' | 'amber' | 'terracotta' | 'olive' | 'espresso' | 'cream';
  iconKey: 'burger' | 'chicken' | 'fries' | 'wrap' | 'drink' | 'sauce' | 'dessert' | 'combo';
  imageUrl?: string;
}

export interface StockMovement {
  id: string;
  restaurant_id: string;
  productId: string;
  type: StockMovementType;
  quantityDelta: number; // positif pour ajout, négatif pour sortie
  note: string;
  orderId?: string;
  userId?: string;
  createdAt: string;
}

export interface OrderLineSnapshot {
  id: string;
  productId: string;
  productName: string; // figé au moment de la vente
  unitPrice: number; // entier FCFA figé au moment de la vente
  quantity: number;
  prepMinutes: number;
  resellable: boolean;
  note?: string; // précision client (ex. sans oignon)
}

export interface PaymentEntry {
  id: string;
  restaurant_id: string;
  orderId: string;
  method: PaymentMethod;
  amount: number; // entier FCFA
  receivedAmount?: number; // espèces reçues
  changeAmount?: number; // monnaie rendue
  reference?: string; // référence Orange Money
  confirmed: boolean;
  confirmedBy?: string;
  confirmedAt?: string;
  createdAt: string;
}

export interface Order {
  id: string;
  restaurant_id: string;
  ticketNumber: string; // PC-0001, TEL-0001, APP-0001
  source: OrderSource;
  type: OrderType;
  status: OrderStatus;
  lines: OrderLineSnapshot[];
  subtotal: number;
  deliveryFee: number;
  creditApplied: number; // avoir utilisé
  total: number;
  payments: PaymentEntry[];
  cashierId?: string;
  cashierName?: string;
  dayKey: string; // YYYY-MM-DD (heure serveur de référence)
  // Client & retrait / livraison
  customerDeviceId?: string;
  customerName?: string;
  customerPhone?: string;
  pickupTimeIso?: string;
  lateReported?: boolean; // bouton "Je suis en retard" utilisé une seule fois
  deliveryDescription?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  // Paiement à l'avance & réservation
  requiresPrepayment: boolean;
  requiredAmount: number;
  paymentRequestedAt?: string;
  paymentReconfirmedAt?: string;
  paymentReconfirmCount?: number;
  paymentReferenceNote?: string;
  soldToCounterCustomer?: boolean;
  // Annulation (aucune suppression physique)
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: 'synced' | 'queued';
}

export interface HeldOrder {
  id: string;
  restaurant_id: string;
  label: string;
  type: OrderType;
  lines: OrderLineSnapshot[];
  createdAt: string;
}

export interface Expense {
  id: string;
  restaurant_id: string;
  dayKey: string;
  amount: number; // entier FCFA
  label: string;
  category: ExpenseCategory;
  source: ExpenseSource;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface DailySession {
  id: string;
  restaurant_id: string;
  dayKey: string; // YYYY-MM-DD
  openingFloat: number; // fond de caisse
  openedBy: string;
  openedAt: string;
  status: 'open' | 'closed';
  countedCash?: number;
  expectedCash?: number;
  cashGap?: number;
  gapReason?: string;
  closedBy?: string;
  closedAt?: string;
  whatsappSentAt?: string;
  whatsappStatus?: 'pending' | 'sent' | 'failed';
  corrections: {
    id: string;
    note: string;
    by: string;
    at: string;
  }[];
}

export interface CustomerCredit {
  id: string;
  restaurant_id: string;
  customerDeviceId: string;
  customerPhone: string;
  amountDelta: number; // positif = crédit créé, négatif = avoir utilisé
  reason: string;
  orderId?: string;
  createdAt: string;
}

export interface CustomerProfile {
  deviceId: string;
  name: string;
  phone: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  restaurant_id: string;
  target: 'client' | 'caisse' | 'gerant';
  customerDeviceId?: string;
  orderId?: string;
  title: string;
  body: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  smsFallback?: boolean;
  read: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  restaurant_id: string;
  action: string;
  details: string;
  userId?: string;
  userName?: string;
  createdAt: string;
}

export interface ErrorLogEntry {
  id: string;
  restaurant_id: string;
  context: string;
  message: string;
  createdAt: string;
}

export interface CommissionSettlement {
  id: string;
  restaurant_id: string;
  dayKey: string; // journée comptable réglée (YYYY-MM-DD)
  salesBaseAmount: number; // assiette de calcul en FCFA
  ratePercent: number; // ex. 5 pour 5 %
  commissionAmount: number; // montant reversé en FCFA
  orderCount: number;
  status: 'paid';
  paymentMethod: 'orange_money' | 'especes';
  recipientName: string;
  recipientPhone?: string;
  reference?: string;
  paidBy: string;
  paidAt: string;
}

export interface OutboxOperation {
  id: string; // UUID unique pour rejouer sans doublon
  type:
    | 'CREATE_ORDER'
    | 'UPDATE_ORDER'
    | 'CREATE_EXPENSE'
    | 'STOCK_MOVEMENT'
    | 'CLOSE_DAY'
    | 'PAY_COMMISSION'
    | 'UPDATE_CONFIG';
  payloadSummary: string;
  createdAt: string;
  replayedAt?: string;
}

export interface BackupSnapshot {
  id: string;
  label: string;
  kind: 'daily' | 'monthly' | 'pre_update' | 'manual';
  createdAt: string;
  dataJson: string;
}

export interface AppDatabase {
  schemaVersion: number;
  restaurant: RestaurantConfig;
  users: StaffUser[];
  categories: Category[];
  products: Product[];
  stockMovements: StockMovement[];
  orders: Order[];
  heldOrders: HeldOrder[];
  expenses: Expense[];
  sessions: DailySession[];
  credits: CustomerCredit[];
  commissions: CommissionSettlement[];
  notifications: AppNotification[];
  auditLogs: AuditLogEntry[];
  errorLogs: ErrorLogEntry[];
  outbox: OutboxOperation[];
  counters: {
    PC: number;
    TEL: number;
    APP: number;
  };
  backups: BackupSnapshot[];
  lastAppVersion?: string;
  lastWhatsappSummaryDayKey?: string;
  lastCommissionReminderDayKey?: string;
  lastServerTimeIso: string;
}
