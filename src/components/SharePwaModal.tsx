import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Laptop,
  LogOut,
  QrCode,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';
import { buildPublicClientUrl } from '../services/cloudSync';

interface SharePwaModalProps {
  open: boolean;
  restaurantId: string;
  restaurantName: string;
  primaryColor: string;
  publicBaseUrl?: string;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  onSyncNow?: () => void;
  onSignInGoogle?: () => void;
  onSignOutGoogle?: () => void;
  onOpenClientPreview?: () => void;
  onClose: () => void;
}

export const SharePwaModal: React.FC<SharePwaModalProps> = ({
  open,
  restaurantId,
  restaurantName,
  primaryColor,
  publicBaseUrl,
  cloudUserEmail,
  cloudSyncing = false,
  onSyncNow,
  onSignInGoogle,
  onSignOutGoogle,
  onOpenClientPreview,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const clientUrl = buildPublicClientUrl(restaurantId, publicBaseUrl);

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(clientUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#1F1B16', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [open, clientUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(clientUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignoré si le presse-papier est bloqué
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-pwa-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-[#E6DFD5] bg-white shadow-2xl dark:border-[#3A3228] dark:bg-[#231F19]"
          >
            {/* En-tête */}
            <div className="flex items-start justify-between gap-4 border-b border-[#E6DFD5] px-6 py-5 dark:border-[#3A3228]">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="share-pwa-title"
                    className="text-lg font-extrabold text-[#1F1B16] dark:text-[#F5F1EB]"
                  >
                    Lien PWA client & Cloud
                  </h2>
                  <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                    {restaurantName || 'Innova Group'} · Partagez ce lien sur vos tables ou WhatsApp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-xl border border-[#E6DFD5] px-3 text-xs font-semibold text-[#6B645C] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:text-[#B8AFA5]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Fermer</span>
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto px-6 py-5">
              {/* QR Code + Lien copiable */}
              <div className="flex flex-col items-center gap-4 rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-5 sm:flex-row dark:border-[#3A3228] dark:bg-[#17140F]">
                <div className="flex h-36 w-36 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#E6DFD5] bg-white p-2 dark:border-[#3A3228]">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR code de commande ${restaurantName || 'Innova Group'}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <Smartphone className="h-8 w-8 text-[#6B645C]" aria-hidden="true" />
                  )}
                </div>
                <div className="w-full min-w-0 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#6B645C] dark:text-[#B8AFA5]">
                    Lien direct client (PWA)
                  </p>
                  <div className="break-all rounded-xl border border-[#E6DFD5] bg-white px-3 py-2 font-mono-num text-xs text-[#1F1B16] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]">
                    {clientUrl}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold text-white transition active:scale-[0.98]"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {copied ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>{copied ? 'Lien copié !' : 'Copier le lien'}</span>
                    </button>
                    {onOpenClientPreview && (
                      <button
                        type="button"
                        onClick={onOpenClientPreview}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3.5 text-xs font-semibold text-[#1F1B16] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:bg-[#231F19] dark:text-[#F5F1EB]"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        <span>Tester la boutique</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Statut synchronisation Firebase */}
              <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 dark:border-[#3A3228] dark:bg-[#17140F]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Cloud className="h-5 w-5 text-[#2F9E44]" aria-hidden="true" />
                    <div>
                      <p className="text-sm font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                        Synchronisation temps réel Firebase
                      </p>
                      <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                        {cloudUserEmail
                          ? `Connecté : ${cloudUserEmail}`
                          : 'Connectez votre compte Google pour publier le menu et recevoir les commandes mobiles en direct.'}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {cloudUserEmail ? (
                    <>
                      {onSyncNow && (
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={onSyncNow}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#2F9E44] px-3.5 text-xs font-bold text-white disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${cloudSyncing ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{cloudSyncing ? 'Synchronisation...' : 'Publier le menu maintenant'}</span>
                        </button>
                      )}
                      {onSignOutGoogle && (
                        <button
                          type="button"
                          onClick={onSignOutGoogle}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E6DFD5] px-3 text-xs font-semibold text-[#6B645C] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:text-[#B8AFA5]"
                        >
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Déconnecter</span>
                        </button>
                      )}
                    </>
                  ) : (
                    onSignInGoogle && (
                      <button
                        type="button"
                        onClick={onSignInGoogle}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#1F1B16] px-4 text-xs font-bold text-white dark:bg-[#F5F1EB] dark:text-[#1F1B16]"
                      >
                        <Cloud className="h-4 w-4" aria-hidden="true" />
                        <span>Connecter Google & Activer le cloud</span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Information installateur Windows (.exe) */}
              <div className="flex items-start gap-3 rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 dark:border-[#3A3228] dark:bg-[#17140F]">
                <Laptop className="mt-0.5 h-5 w-5 shrink-0 text-[#6B645C]" aria-hidden="true" />
                <div className="text-xs leading-relaxed text-[#6B645C] dark:text-[#B8AFA5]">
                  <p className="font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                    Installateur PC Windows (.exe)
                  </p>
                  <p className="mt-1">
                    Le projet inclut la configuration Electron et le workflow GitHub Actions prêts à générer{' '}
                    <strong className="font-mono-num">Innova-Group-Setup.exe</strong> automatiquement dès que vous poussez le dépôt sur GitHub (onglet <em>Actions</em>). Sur Chrome ou Edge, vous pouvez aussi l’installer immédiatement en application bureau.
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
