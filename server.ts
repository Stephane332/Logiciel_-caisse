import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import * as webpush from 'web-push';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist', 'index.html'));
const APP_VERSION = '2.3.2';
const DB_SCHEMA_VERSION = 4;

// --- Persistent local state dir (.data/) for restarts when hosting without env/external KV ---
const DATA_DIR = path.join(__dirname, '.data');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'push-subs.json');

try {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
} catch {
  // Ignore if running on read-only filesystem; fallback to in-memory
}

// --- VAPID configuration (server-side only; env vars override persisted fallback) ---
const envPublicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
const envPrivateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
const hasPersistentVapid = Boolean(envPublicKey && envPrivateKey);

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

function loadOrCreateFallbackVapid(): { keys: VapidKeyPair; savedToDisk: boolean } {
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeyPair>;
      if (
        typeof parsed.publicKey === 'string' &&
        parsed.publicKey.length > 20 &&
        typeof parsed.privateKey === 'string' &&
        parsed.privateKey.length > 20
      ) {
        return { keys: { publicKey: parsed.publicKey, privateKey: parsed.privateKey }, savedToDisk: true };
      }
    }
  } catch {
    // Regenerate safely below
  }

  const generated = webpush.generateVAPIDKeys();
  try {
    fs.writeFileSync(VAPID_FILE, JSON.stringify(generated, null, 2), { mode: 0o600 });
    return { keys: generated, savedToDisk: true };
  } catch {
    return { keys: generated, savedToDisk: false };
  }
}

const fallbackVapid = hasPersistentVapid ? null : loadOrCreateFallbackVapid();
const vapidKeys: VapidKeyPair = hasPersistentVapid
  ? { publicKey: envPublicKey, privateKey: envPrivateKey }
  : fallbackVapid!.keys;
const vapidSavedToDisk = !hasPersistentVapid && Boolean(fallbackVapid?.savedToDisk);

const vapidSubject = (process.env.VAPID_SUBJECT || '').trim() || 'mailto:stephanesawdogo@gmail.com';
webpush.setVapidDetails(vapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);

// --- WhatsApp Cloud API (server-side only) ---
const whatsappAccessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
const whatsappPhoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
const hasWhatsAppCloud = Boolean(whatsappAccessToken && whatsappPhoneNumberId);

// --- Push subscription store (validated, bounded, persisted to .data/push-subs.json) ---
interface StoredPushSub {
  id: string;
  restaurantId: string;
  role: 'client' | 'pos';
  deviceId: string;
  subscription: {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
  };
  updatedAt: string;
}

const MAX_SUBSCRIPTIONS = 2000;
const pushSubs = new Map<string, StoredPushSub>();

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  'wns.windows.com',
  'android.googleapis.com',
];

function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function loadPersistedSubscriptions(): void {
  try {
    if (!fs.existsSync(SUBS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return;
    for (const item of parsed.slice(0, MAX_SUBSCRIPTIONS)) {
      if (
        item &&
        typeof item.id === 'string' &&
        typeof item.restaurantId === 'string' &&
        (item.role === 'client' || item.role === 'pos') &&
        typeof item.deviceId === 'string' &&
        item.subscription &&
        typeof item.subscription.endpoint === 'string' &&
        isAllowedPushEndpoint(item.subscription.endpoint) &&
        typeof item.subscription.keys?.p256dh === 'string' &&
        typeof item.subscription.keys?.auth === 'string'
      ) {
        pushSubs.set(item.id, item as StoredPushSub);
      }
    }
  } catch {
    // Start cleanly with empty map if persisted file is corrupted
  }
}

function persistSubscriptions(): void {
  try {
    const tmpFile = `${SUBS_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(Array.from(pushSubs.values())), { mode: 0o600 });
    fs.renameSync(tmpFile, SUBS_FILE);
  } catch {
    // Non-fatal if filesystem is read-only
  }
}

loadPersistedSubscriptions();

function safeId(value: unknown, maxLen = 128): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return /^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : null;
}

function safeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function safeRelativeUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed.slice(0, 240);
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

// --- Lightweight IP rate limiter (protects push/WhatsApp routes) ---
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(req: Request, maxPerMinute: number): boolean {
  const ip = (req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || 'unknown').trim();
  const key = `${ip}:${req.path}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= maxPerMinute) return false;
  bucket.count += 1;
  return true;
}

// Same-origin / proxy-safe check for mutating API routes
function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients / same-origin fetch without Origin header
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim().toLowerCase();
    if (!expectedHost) return true;
    return originHost === expectedHost;
  } catch {
    return false;
  }
}

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Health & real version endpoint
app.get('/api/health', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    version: APP_VERSION,
    schemaVersion: DB_SCHEMA_VERSION,
    pushConfigured: true,
    persistentVapid: hasPersistentVapid,
    vapidPersistedOnDisk: vapidSavedToDisk,
    whatsappConfigured: hasWhatsAppCloud,
    activeSubscriptions: pushSubs.size,
    serverNowMs: Date.now(),
  });
});

// Real reference server clock (accessible to every device, no login required)
app.get('/api/server-time', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({
    serverNowIso: new Date().toISOString(),
    serverNowMs: Date.now(),
  });
});

// Public VAPID key for browser PushManager.subscribe()
app.get('/api/push/public-key', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({
    publicKey: vapidKeys.publicKey,
    persistentVapid: hasPersistentVapid,
  });
});

// Register or refresh a real Web Push subscription
app.post('/api/push/subscribe', (req: Request, res: Response) => {
  if (!isAllowedOrigin(req)) {
    res.status(403).json({ ok: false, error: 'Origine non autorisée.' });
    return;
  }
  if (!checkRateLimit(req, 30)) {
    res.status(429).json({ ok: false, error: 'Trop de requêtes. Réessayez dans une minute.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const restaurantId = safeId(body.restaurantId);
  const deviceId = safeId(body.deviceId);
  const role = body.role === 'pos' ? 'pos' : body.role === 'client' ? 'client' : null;
  const sub = body.subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;

  if (!restaurantId || !deviceId || !role || !sub || typeof sub.endpoint !== 'string') {
    res.status(400).json({ ok: false, error: 'Abonnement push invalide.' });
    return;
  }
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    res.status(400).json({ ok: false, error: 'Fournisseur de notification non autorisé.' });
    return;
  }
  const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const authKey = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
  if (!p256dh || !authKey || p256dh.length > 256 || authKey.length > 128) {
    res.status(400).json({ ok: false, error: 'Clés de chiffrement push invalides.' });
    return;
  }

  const id = hashEndpoint(sub.endpoint);
  if (!pushSubs.has(id) && pushSubs.size >= MAX_SUBSCRIPTIONS) {
    const oldestKey = pushSubs.keys().next().value;
    if (oldestKey) pushSubs.delete(oldestKey);
  }

  pushSubs.set(id, {
    id,
    restaurantId,
    role,
    deviceId,
    subscription: {
      endpoint: sub.endpoint,
      keys: { p256dh, auth: authKey },
    },
    updatedAt: new Date().toISOString(),
  });
  persistSubscriptions();

  res.status(200).json({ ok: true, id });
});

app.post('/api/push/unsubscribe', (req: Request, res: Response) => {
  if (!isAllowedOrigin(req)) {
    res.status(403).json({ ok: false, error: 'Origine non autorisée.' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!endpoint) {
    res.status(400).json({ ok: false, error: 'Endpoint manquant.' });
    return;
  }
  if (pushSubs.delete(hashEndpoint(endpoint))) {
    persistSubscriptions();
  }
  res.status(200).json({ ok: true });
});

// Send real encrypted Web Push notification to client device or restaurant POS devices
app.post('/api/push/send-order-event', async (req: Request, res: Response) => {
  if (!isAllowedOrigin(req)) {
    res.status(403).json({ ok: false, error: 'Origine non autorisée.' });
    return;
  }
  if (!checkRateLimit(req, 40)) {
    res.status(429).json({ ok: false, error: 'Limite de notifications atteinte.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const restaurantId = safeId(body.restaurantId);
  const targetRole = body.targetRole === 'pos' ? 'pos' : body.targetRole === 'client' ? 'client' : null;
  const targetDeviceId = body.targetDeviceId ? safeId(body.targetDeviceId) : null;
  const title = safeText(body.title, 120);
  const message = safeText(body.body, 260);
  const tag = safeText(body.tag, 64) || 'innova-order-event';
  const url = safeRelativeUrl(
    body.url,
    targetRole === 'pos' ? '/?app=caisse' : '/?view=client'
  );
  const requireInteraction = body.requireInteraction !== false;

  if (!restaurantId || !targetRole || !title || !message) {
    res.status(400).json({ ok: false, error: 'Paramètres de notification incomplets.' });
    return;
  }

  const targets: StoredPushSub[] = [];
  for (const entry of pushSubs.values()) {
    if (entry.restaurantId !== restaurantId || entry.role !== targetRole) continue;
    if (targetRole === 'client' && targetDeviceId && entry.deviceId !== targetDeviceId) continue;
    targets.push(entry);
  }

  const payloadJson = JSON.stringify({
    title,
    body: message,
    tag,
    url,
    icon: targetRole === 'pos' ? '/pos-512x512.png' : '/pwa-192x192.png',
    requireInteraction,
    silent: false,
    renotify: true,
    vibrate: [500, 200, 500, 200, 500, 200, 800],
  });

  let sent = 0;
  let removed = 0;

  await Promise.all(
    targets.map(async (target) => {
      try {
        await webpush.sendNotification(target.subscription, payloadJson, { TTL: 3600 });
        sent += 1;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          pushSubs.delete(target.id);
          removed += 1;
        }
      }
    })
  );

  if (removed > 0) {
    persistSubscriptions();
  }

  res.status(200).json({ ok: true, sent, targeted: targets.length, removed });
});

// Real WhatsApp Cloud API summary dispatch (honestly reports if env credentials are unset)
app.post('/api/whatsapp/send-summary', async (req: Request, res: Response) => {
  if (!isAllowedOrigin(req)) {
    res.status(403).json({ ok: false, error: 'Origine non autorisée.' });
    return;
  }
  if (!checkRateLimit(req, 10)) {
    res.status(429).json({ ok: false, error: 'Trop de requêtes WhatsApp.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const rawPhone = typeof body.toPhone === 'string' ? body.toPhone.replace(/\D/g, '') : '';
  const text = safeText(body.text, 2000);

  if (!rawPhone || rawPhone.length < 8 || rawPhone.length > 16 || !text) {
    res.status(400).json({ ok: false, error: 'Numéro WhatsApp ou message invalide.' });
    return;
  }

  if (!hasWhatsAppCloud) {
    res.status(200).json({
      ok: false,
      configured: false,
      reason: 'Clés WhatsApp Cloud API non configurées sur le serveur. Utilisez le bouton WhatsApp direct.',
    });
    return;
  }

  try {
    const graphUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(whatsappPhoneNumberId)}/messages`;
    const response = await fetch(graphUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${whatsappAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: rawPhone,
        type: 'text',
        text: { body: text },
      }),
    });

    if (!response.ok) {
      res.status(502).json({
        ok: false,
        configured: true,
        reason: 'Échec de l’envoi via WhatsApp Cloud API. Vérifiez le numéro et le jeton.',
      });
      return;
    }

    res.status(200).json({ ok: true, configured: true });
  } catch {
    res.status(502).json({
      ok: false,
      configured: true,
      reason: 'Impossible de joindre WhatsApp Cloud API pour le moment.',
    });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Innova Group v${APP_VERSION} server ready on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
