import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBefore = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBefore);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBefore);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3 text-sm font-medium text-[#1F1B16] transition hover:bg-[#F2EDE6] whitespace-nowrap shrink-0 dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB] dark:hover:bg-[#2D271F] ${
          compact ? 'text-xs' : ''
        }`}
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>Installer</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3 text-sm font-medium text-[#1F1B16] transition hover:bg-[#F2EDE6] whitespace-nowrap shrink-0 dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Installer</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#E6DFD5] bg-white p-6 dark:border-[#3A3228] dark:bg-[#231F19]">
              <div className="flex items-start justify-between gap-4">
                <h2 id="ios-install-title" className="text-lg font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                  Installer sur iPhone
                </h2>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[#6B645C] hover:bg-[#F2EDE6] dark:text-[#B8AFA5] dark:hover:bg-[#2D271F]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Fermer</span>
                </button>
              </div>
              <ol className="mt-4 space-y-2 text-sm leading-relaxed text-[#6B645C] dark:text-[#B8AFA5]">
                <li>1. Appuyez sur le bouton Partager dans Safari.</li>
                <li>2. Choisissez Sur l’écran d’accueil.</li>
                <li>3. Validez pour retrouver le menu même hors ligne.</li>
              </ol>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ forcedOffline?: boolean }> = ({ forcedOffline = false }) => {
  const browserOnline = useOnlineStatus();
  if (browserOnline && !forcedOffline) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-[#F59F00]/40 bg-[#F59F00]/15 px-4 py-2 text-sm font-medium text-[#8B5900] dark:bg-[#F59F00]/20 dark:text-[#FFD27D]"
    >
      <span>Hors ligne — menu en cache affiché.</span>
    </div>
  );
};
