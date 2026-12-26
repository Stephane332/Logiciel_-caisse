// Client Web Push API — vrais abonnements chiffrés (VAPID) qui fonctionnent même app fermée.

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export interface PushSubscriptionStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
}

export async function getPushSubscriptionStatus(): Promise<PushSubscriptionStatus> {
  if (!isWebPushSupported()) {
    return { supported: false, permission: 'unsupported', subscribed: false };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return {
      supported: true,
      permission: Notification.permission,
      subscribed: Boolean(sub),
    };
  } catch {
    return {
      supported: true,
      permission: Notification.permission,
      subscribed: false,
    };
  }
}

export async function subscribeDeviceToWebPush(params: {
  restaurantId: string;
  role: 'client' | 'pos';
  deviceId: string;
}): Promise<{ ok: boolean; permission: NotificationPermission | 'unsupported'; message: string }> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Ce navigateur ne prend pas en charge les notifications.',
    };
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    permission = Notification.permission;
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      message:
        permission === 'denied'
          ? 'Notifications bloquées. Autorisez-les dans les réglages du navigateur.'
          : 'Autorisation non accordée.',
    };
  }

  if (!isWebPushSupported()) {
    return {
      ok: true,
      permission,
      message: 'Notifications locales activées (push en arrière-plan indisponible ici).',
    };
  }

  try {
    const keyRes = await fetch('/api/push/public-key', { cache: 'no-store' });
    if (!keyRes.ok) {
      return {
        ok: true,
        permission,
        message: 'Notifications locales activées. Serveur push temporairement inaccessible.',
      };
    }
    const { publicKey } = (await keyRes.json()) as { publicKey?: string };
    if (!publicKey) {
      return {
        ok: false,
        permission,
        message: 'Clé serveur de notification introuvable.',
      };
    }

    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      reg = await navigator.serviceWorker.ready.catch(() => undefined);
    }
    if (!reg) {
      return {
        ok: true,
        permission,
        message: 'Notifications autorisées. Les alertes push app fermée s’activent après installation sur la version publiée.',
      };
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      const appServerKey = urlBase64ToUint8Array(publicKey);
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }

    const subRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: params.restaurantId,
        role: params.role,
        deviceId: params.deviceId,
        subscription: subscription.toJSON(),
      }),
    });

    if (!subRes.ok) {
      return {
        ok: false,
        permission,
        message: 'Impossible d’enregistrer l’appareil auprès du serveur push.',
      };
    }

    return {
      ok: true,
      permission,
      message: 'Notifications push activées — vous serez alerté même application fermée.',
    };
  } catch {
    return {
      ok: true,
      permission,
      message: 'Notifications autorisées. Les alertes en arrière-plan seront actives dès que le service est en ligne.',
    };
  }
}

export async function unsubscribeDeviceFromWebPush(): Promise<boolean> {
  if (!isWebPushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return true;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Déclenche une vraie notification push chiffrée via le serveur vers un client ou la caisse.
 * Ne bloque jamais le flux de vente hors ligne si le réseau est coupé.
 */
export function triggerServerPushEvent(params: {
  restaurantId: string;
  targetRole: 'client' | 'pos';
  targetDeviceId?: string;
  title: string;
  body: string;
  tag?: string;
  url?: string;
  requireInteraction?: boolean;
}): void {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  void fetch('/api/push/send-order-event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  }).catch(() => {
    // Non bloquant : la synchronisation temps réel Firestore et le bandeau in-app restent actifs
  });
}

export async function sendAutomatedWhatsAppSummary(params: {
  toPhone: string;
  text: string;
}): Promise<{ ok: boolean; configured?: boolean; reason?: string }> {
  try {
    const res = await fetch('/api/whatsapp/send-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return (await res.json()) as { ok: boolean; configured?: boolean; reason?: string };
  } catch {
    return {
      ok: false,
      reason: 'Serveur inaccessible pour l’envoi WhatsApp automatique.',
    };
  }
}
