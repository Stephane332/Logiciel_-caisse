// Point d'entrée desktop Electron sécurisé pour Innova Group (Caisse PC Windows).
// Sert le dossier dist/ en local sur 127.0.0.1 pour préserver les chemins absolus (/src/assets/...)
// et la persistance localStorage entre les mises à jour.

const { app, BrowserWindow, Menu, Notification, ipcMain, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const webpush = require('web-push');

// --- Clés VAPID pour les notifications push (générées une fois, persistées) ---
const VAPID_FILE = path.join(app.getPath('userData'), 'vapid.json');
let vapidKeys;
try {
  if (fs.existsSync(VAPID_FILE)) {
    vapidKeys = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
    if (!vapidKeys.publicKey || !vapidKeys.privateKey) throw new Error('clés invalides');
  } else {
    throw new Error('fichier absent');
  }
} catch {
  vapidKeys = webpush.generateVAPIDKeys();
  try { fs.writeFileSync(VAPID_FILE, JSON.stringify(vapidKeys), 'utf8'); } catch {}
}
webpush.setVapidDetails('mailto:stephanesawdogo@gmail.com', vapidKeys.publicKey, vapidKeys.privateKey);

// --- Abonnements push stockés localement (fichier JSON dans userData) ---
const SUBS_FILE = path.join(app.getPath('userData'), 'push-subs.json');
const pushSubs = new Map(); // id -> {id, restaurantId, role, deviceId, subscription, updatedAt}
const MAX_SUBSCRIPTIONS = 2000;

function hashEndpoint(endpoint) {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}
function loadPushSubs() {
  try {
    if (!fs.existsSync(SUBS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return;
    for (const item of parsed.slice(0, MAX_SUBSCRIPTIONS)) {
      if (item && item.id && item.restaurantId && (item.role === 'client' || item.role === 'pos') && item.deviceId && item.subscription && item.subscription.endpoint && item.subscription.keys && item.subscription.keys.p256dh && item.subscription.keys.auth) {
        pushSubs.set(item.id, item);
      }
    }
  } catch {}
}
function persistPushSubs() {
  try {
    const tmp = `${SUBS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(pushSubs.values())), { mode: 0o600 });
    fs.renameSync(tmp, SUBS_FILE);
  } catch {}
}
loadPushSubs();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

let server;
let mainWindow;
let saleInProgress = false;

function getQueueFilePath() {
  return path.join(app.getPath('userData'), 'whatsapp-summary-queue.json');
}

function readWhatsappQueue() {
  try {
    const p = getQueueFilePath();
    if (!fs.existsSync(p)) return [];
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return [];
  }
}

function writeWhatsappQueue(items) {
  try {
    fs.writeFileSync(getQueueFilePath(), JSON.stringify(items, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

function registerDesktopIpc() {
  // H5 — Empêche l'installation d'une mise à jour pendant une vente en cours
  ipcMain.on('innova:sale-in-progress', (_evt, active) => {
    saleInProgress = Boolean(active);
  });

  // H2 — File d'attente locale des résumés WhatsApp quotidiens (un message par jour)
  ipcMain.handle('innova:queue-whatsapp', async (_evt, payload) => {
    if (!payload || !payload.dayKey || !payload.url) {
      return { ok: false, reason: 'invalid_payload' };
    }
    const queue = readWhatsappQueue();
    if (queue.some((item) => item.dayKey === payload.dayKey)) {
      return { ok: true, status: 'already_queued' };
    }
    const entry = {
      dayKey: String(payload.dayKey),
      url: String(payload.url),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    queue.push(entry);
    writeWhatsappQueue(queue);
    try {
      await shell.openExternal(entry.url);
      entry.status = 'sent';
      entry.sentAt = new Date().toISOString();
      writeWhatsappQueue(queue);
      return { ok: true, status: 'sent' };
    } catch {
      entry.status = 'failed';
      writeWhatsappQueue(queue);
      return { ok: false, status: 'failed', reason: 'open_external_failed' };
    }
  });

  // H5 — Vérification de mise à jour sans perte (utilise electron-updater si présent)
  let updateState = { status: 'idle' };
  let updater;
  if (app.isPackaged) {
    try {
      updater = require('electron-updater').autoUpdater;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.on('update-available', info => { updateState = { status: 'available', version: info.version }; });
      updater.on('update-not-available', () => { updateState = { status: 'current' }; });
      updater.on('download-progress', progress => { updateState = { status: 'downloading', percent: Math.round(progress.percent) }; });
      updater.on('update-downloaded', info => { updateState = { status: 'ready', version: info.version }; });
      updater.on('error', () => { updateState = { status: 'error' }; });
    } catch {
      updateState = { status: 'error' };
    }
  }
  ipcMain.handle('innova:check-updates', async () => {
    if (!updater) return { status: 'unavailable' };
    if (['ready', 'downloading', 'available'].includes(updateState.status)) return updateState;
    try {
      await updater.checkForUpdates();
      return updateState;
    } catch {
      return { status: 'error' };
    }
  });
  ipcMain.handle('innova:download-update', async () => {
    if (!updater || updateState.status !== 'available') return updateState;
    updateState = { status: 'downloading', percent: 0 };
    try {
      await updater.downloadUpdate();
      return updateState;
    } catch {
      updateState = { status: 'error' };
      return updateState;
    }
  });
  ipcMain.handle('innova:install-update', () => {
    if (!updater || updateState.status !== 'ready' || saleInProgress) return false;
    updater.quitAndInstall(false, true);
    return true;
  });

  // Alertes persistantes Windows (nouvelles commandes / relances paiement / retards)
  let activeDesktopNotif = null;
  ipcMain.handle('innova:show-urgent-alert', (_evt, payload) => {
    const title = String((payload && payload.title) || 'Innova Group — Nouvelle commande').slice(0, 120);
    const body = String((payload && payload.body) || 'Une commande client vient d’arriver.').slice(0, 260);
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.flashFrame(true);
      }
      if (Notification.isSupported()) {
        if (activeDesktopNotif) {
          try { activeDesktopNotif.close(); } catch {}
        }
        const notif = new Notification({
          title,
          body,
          urgency: 'critical',
          timeoutType: 'never',
          silent: false,
          icon: path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
        });
        notif.on('click', () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
            mainWindow.flashFrame(false);
          }
        });
        activeDesktopNotif = notif;
        notif.show();
      }
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.on('innova:clear-urgent-alert', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(false);
    }
    if (activeDesktopNotif) {
      try { activeDesktopNotif.close(); } catch {}
      activeDesktopNotif = null;
    }
  });
}

const FIXED_POS_PORTS = [47821, 47822, 47823, 47824, 47825, 47826, 47827, 47828, 47829, 47830];

// --- Helpers API push -------------------------------------------------------
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function handleApiPush(req, res, relPath) {
  const method = req.method;
  const subPath = relPath.slice('/api/push/'.length);

  (async () => {
    if (subPath === 'public-key' && method === 'GET') {
      sendJson(res, 200, { publicKey: vapidKeys.publicKey });
      return;
    }
    if (subPath === 'subscribe' && method === 'POST') {
      const body = await readJsonBody(req);
      const restaurantId = body.restaurantId;
      const deviceId = body.deviceId;
      const role = body.role === 'pos' ? 'pos' : body.role === 'client' ? 'client' : null;
      const sub = body.subscription;
      if (!restaurantId || !deviceId || !role || !sub || typeof sub.endpoint !== 'string') {
        sendJson(res, 400, { ok: false, error: 'Abonnement push invalide.' });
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
          keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        },
        updatedAt: new Date().toISOString(),
      });
      persistPushSubs();
      sendJson(res, 200, { ok: true, id });
      return;
    }
    if (subPath === 'unsubscribe' && method === 'POST') {
      const body = await readJsonBody(req);
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      if (endpoint && pushSubs.delete(hashEndpoint(endpoint))) {
        persistPushSubs();
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    if (subPath === 'send-order-event' && method === 'POST') {
      const body = await readJsonBody(req);
      const restaurantId = body.restaurantId;
      const targetRole = body.targetRole;
      const targetDeviceId = body.targetDeviceId ? String(body.targetDeviceId) : null;
      const title = String(body.title || 'Innova Group').slice(0, 120);
      const message = String(body.body || 'Mise à jour de commande.').slice(0, 260);
      const tag = String(body.tag || 'innova-order-event').slice(0, 64);
      const url = typeof body.url === 'string' && body.url.startsWith('/') ? body.url : (targetRole === 'pos' ? '/?app=caisse' : '/?view=client');
      const requireInteraction = Boolean(body.requireInteraction);

      const targets = [];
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
        icon: targetRole === 'pos' ? '/pos-512x512.png' : '/client-icon.svg',
        requireInteraction: body.requireInteraction !== false,
        silent: false,
        vibrate: [500, 200, 500, 200, 500, 200, 800],
        renotify: true,
      });

      let sent = 0;
      for (const target of targets) {
        try {
          await webpush.sendNotification(target.subscription, payloadJson, { TTL: 3600 });
          sent += 1;
        } catch (err) {
          const statusCode = err && typeof err.statusCode === 'number' ? err.statusCode : 0;
          if (statusCode === 404 || statusCode === 410) {
            pushSubs.delete(target.id);
          }
        }
      }
      persistPushSubs();
      sendJson(res, 200, { ok: true, sent, targeted: targets.length });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'Route API non trouvée.' });
  })().catch((err) => {
    sendJson(res, 500, { ok: false, error: err.message || 'Erreur serveur.' });
  });
}

function listenOnStablePort(srv, ports) {
  return new Promise((resolve, reject) => {
    const tryPort = (index) => {
      const port = index < ports.length ? ports[index] : 0;
      const onError = (err) => {
        srv.removeListener('listening', onListening);
        if (err && err.code === 'EADDRINUSE' && index < ports.length) {
          tryPort(index + 1);
          return;
        }
        reject(err);
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        const addr = srv.address();
        resolve({ server: srv, port: addr.port });
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(port, '127.0.0.1');
    };
    tryPort(0);
  });
}

function startStaticServer(distDir) {
  return new Promise((resolve, reject) => {
    const resolvedRoot = path.resolve(distDir);
    const srv = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(reqUrl.pathname);

      // Routes API push (notifications Web Push) — gérées avant les fichiers statiques
      if (relPath.startsWith('/api/push/')) {
        void handleApiPush(req, res, relPath);
        return;
      }

      if (relPath === '/') relPath = '/index.html';

      const targetPath = path.resolve(resolvedRoot, '.' + relPath);
      if (!targetPath.startsWith(resolvedRoot)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const sendFile = (filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        const isMutable = ext === '.html' || ext === '.webmanifest' || relPath === '/sw.js' || relPath === '/registerSW.js';
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': isMutable ? 'no-cache' : 'public, max-age=31536000',
        });
        fs.createReadStream(filePath).pipe(res);
      };

      fs.stat(targetPath, (err, stats) => {
        if (!err && stats.isFile()) {
          sendFile(targetPath);
          return;
        }
        sendFile(path.join(resolvedRoot, 'index.html'));
      });
    });

    listenOnStablePort(srv, FIXED_POS_PORTS).then(resolve, reject);
  });
}

function buildAppMenu() {
  const template = [
    {
      label: 'Innova Group',
      submenu: [
        {
          label: 'Ouvrir l’interface Caisse',
          click: () => {
            if (mainWindow && server) {
              const port = server.address().port;
              mainWindow.loadURL(`http://127.0.0.1:${port}/?app=caisse`);
            }
          },
        },
        {
          label: 'Aperçu Application Client (navigateur)',
          click: () => {
            if (server) {
              const port = server.address().port;
              shell.openExternal(`http://127.0.0.1:${port}/?view=client`);
            }
          },
        },
        { type: 'separator' },
        { label: 'Quitter', role: 'quit' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { label: 'Recharger', role: 'reload' },
        { label: 'Plein écran', role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Zoom +', role: 'zoomIn' },
        { label: 'Zoom -', role: 'zoomOut' },
        { label: 'Taille normale', role: 'resetZoom' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const distDir = path.join(__dirname, '..', 'dist');
  const started = await startStaticServer(distDir);
  server = started.server;

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'Innova Group — Caisse',
    icon: path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
    backgroundColor: '#FAF8F5',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const isAuthPopupUrl = (rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'about:' && rawUrl === 'about:blank') return true;
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'accounts.google.com' ||
        host === 'apis.google.com' ||
        host === 'precise-marker-4g33w.firebaseapp.com' ||
        host.endsWith('.firebaseapp.com') ||
        host.endsWith('.web.app')
      );
    } catch {
      return false;
    }
  };

  mainWindow.webContents.on('did-create-window', (childWindow) => {
    const cleanUa = childWindow.webContents.getUserAgent().replace(/\s*Electron\/[^\s]+/gi, '');
    childWindow.webContents.setUserAgent(cleanUa);
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tel:')) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Préserver window.opener pour la connexion Google Firebase Auth (signInWithPopup)
    if (isAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tel:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  buildAppMenu();
  await mainWindow.loadURL(`http://127.0.0.1:${started.port}/?app=caisse`);
}

app.whenReady().then(() => {
  registerDesktopIpc();
  createWindow().catch((err) => {
    console.error('Erreur au démarrage desktop Innova Group :', err);
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch(() => {});
    }
  });
});

app.on('window-all-closed', () => {
  if (server) {
    server.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
