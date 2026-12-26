import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { DownloadCloud, X } from 'lucide-react';
import { APP_VERSION } from '../core/version';

export type UpdateCheckResult = 'available' | 'up_to_date' | 'unavailable';

/**
 * Demande activement au navigateur de vérifier si une nouvelle version déployée est disponible.
 */
export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return 'unavailable';
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return 'unavailable';
    if (reg.waiting) return 'available';
    await reg.update();
    if (reg.waiting || reg.installing) return 'available';
    return 'up_to_date';
  } catch {
    return 'unavailable';
  }
}

interface AppUpdateBannerProps {
  onBeforeReload?: () => void;
  primaryColor?: string;
}

/**
 * Détecte une nouvelle version publiée à distance et propose une mise à jour
 * propre sans interrompre une commande ni perdre de données locales.
 */
export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({
  onBeforeReload,
  primaryColor = '#E8590C',
}) => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    let regRef: ServiceWorkerRegistration | null = null;
    let active = true;

    const handleControllerChange = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    const monitorInstalling = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (!active) return;
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          setWaitingWorker(worker);
          setDismissed(false);
        }
      });
    };

    const handleUpdateFound = () => {
      if (!regRef) return;
      monitorInstalling(regRef.installing);
    };

    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (!active || !reg) return;
      regRef = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        setWaitingWorker(reg.waiting);
      }
      reg.addEventListener('updatefound', handleUpdateFound);
    });

    const triggerCheck = () => {
      if (!navigator.onLine) return;
      void navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg) return;
        if (reg.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(reg.waiting);
          return;
        }
        void reg.update().catch(() => {});
      });
    };

    // Vérification silencieuse au retour au premier plan, au retour réseau, et toutes les 30 min
    const onVisibility = () => {
      if (document.visibilityState === 'visible') triggerCheck();
    };
    window.addEventListener('online', triggerCheck);
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = window.setInterval(triggerCheck, 30 * 60_000);
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('online', triggerCheck);
      document.removeEventListener('visibilitychange', onVisibility);
      regRef?.removeEventListener('updatefound', handleUpdateFound);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  const handleApplyUpdate = () => {
    setUpdating(true);
    try {
      onBeforeReload?.();
    } catch {
      // ne bloque jamais la mise à jour
    }
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      // Sécurité si le navigateur ne déclenche pas controllerchange immédiatement
      window.setTimeout(() => {
        if (!reloadingRef.current) {
          reloadingRef.current = true;
          window.location.reload();
        }
      }, 1500);
    } else {
      window.location.reload();
    }
  };

  return (
    <AnimatePresence>
      {waitingWorker && !dismissed && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="fixed left-1/2 top-3 z-[85] w-[calc(100%-24px)] max-w-md -translate-x-1/2 rounded-2xl border border-white/15 bg-[#1B1712] p-3.5 text-[#F5F1EB] shadow-elevated"
        >
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: primaryColor }}
            >
              <DownloadCloud className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-bold text-white">
                Nouvelle version disponible
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-[#CFC6BA]">
                Vos données locales et commandes sont sauvegardées avant le rechargement (actuelle : v{APP_VERSION}).
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  disabled={updating}
                  onClick={handleApplyUpdate}
                  className="inline-flex min-h-[36px] items-center rounded-lg px-3.5 text-[12.5px] font-bold text-white transition hover:brightness-110 disabled:opacity-60"
                  style={{ backgroundColor: primaryColor }}
                >
                  {updating ? 'Mise à jour…' : 'Mettre à jour'}
                </button>
                <button
                  type="button"
                  onClick={() => setDismissed(true)}
                  className="inline-flex min-h-[36px] items-center rounded-lg px-2.5 text-[12.5px] font-semibold text-[#CFC6BA] hover:text-white"
                >
                  Plus tard
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              aria-label="Fermer la notification de mise à jour"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#CFC6BA] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
