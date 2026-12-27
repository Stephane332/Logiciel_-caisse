/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Cache Google Fonts (1 year)
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// Cache menu images (30 days)
registerRoute(
  ({ url, request }) =>
    request.destination === 'image' && /\.(?:png|jpg|jpeg|webp|svg)$/i.test(url.pathname),
  new CacheFirst({
    cacheName: 'menu-images-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// Activation contrôlée par la bannière de mise à jour (aucun rechargement en pleine vente)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  icon?: string;
  requireInteraction?: boolean;
}

// Vraies notifications Web Push — fonctionnent même application fermée / téléphone verrouillé
self.addEventListener('push', (event) => {
  let payload: PushPayload = {};
  if (event.data) {
    try {
      payload = event.data.json() as PushPayload;
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = (payload.title || 'Innova Group').slice(0, 120);
  const body = (payload.body || 'Mise à jour de commande disponible.').slice(0, 260);
  const targetUrl =
    typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/?view=client';
  const icon =
    typeof payload.icon === 'string' && payload.icon.startsWith('/')
      ? payload.icon
      : '/pwa-192x192.png';

  const options: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
    silent?: boolean;
    actions?: Array<{ action: string; title: string }>;
  } = {
    body,
    icon,
    badge: '/pwa-192x192.png',
    tag: payload.tag || 'innova-order-push',
    renotify: true,
    silent: false,
    requireInteraction: payload.requireInteraction !== false,
    vibrate: [500, 200, 500, 200, 500, 200, 800],
    actions: [{ action: 'open', title: 'Voir la commande' }],
    data: { url: targetUrl },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
        for (const client of windowClients) {
          client.postMessage({
            type: 'INNOVA_PUSH_RECEIVED',
            title,
            body,
            url: targetUrl,
            tag: options.tag,
          });
        }
      }),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data as { url?: string } | undefined)?.url;
  const targetUrl =
    typeof rawUrl === 'string' && rawUrl.startsWith('/') ? rawUrl : '/?view=client';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          if ('navigate' in client && client.url !== new URL(targetUrl, self.location.origin).href) {
            return client.navigate(targetUrl).then(() => client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
