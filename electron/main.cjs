// Point d'entrée desktop Electron sécurisé pour Innova Group (Caisse PC Windows).
// Sert le dossier dist/ en local sur 127.0.0.1 pour préserver les chemins absolus (/src/assets/...)
// et la persistance localStorage entre les mises à jour.

const { app, BrowserWindow, Menu, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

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

function startStaticServer(distDir) {
  return new Promise((resolve, reject) => {
    const resolvedRoot = path.resolve(distDir);
    const srv = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/') relPath = '/index.html';

      const targetPath = path.resolve(resolvedRoot, '.' + relPath);
      if (!targetPath.startsWith(resolvedRoot)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const sendFile = (filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000',
        });
        fs.createReadStream(filePath).pipe(res);
      };

      fs.stat(targetPath, (err, stats) => {
        if (!err && stats.isFile()) {
          sendFile(targetPath);
          return;
        }
        // Fallback SPA vers index.html
        sendFile(path.join(resolvedRoot, 'index.html'));
      });
    });

    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ server: srv, port: addr.port });
    });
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

  // Ouvrir les liens externes (WhatsApp, Google Maps, Orange Money) dans le navigateur système
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tel:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  buildAppMenu();
  await mainWindow.loadURL(`http://127.0.0.1:${started.port}/?app=caisse`);
}

app.whenReady().then(() => {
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
