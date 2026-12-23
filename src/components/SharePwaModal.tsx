import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  AlertTriangle,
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
import { StatusPill } from './ui';

interface SharePwaModalProps {
  open: boolean;
  restaurantId: string;
  restaurantName: string;
  primaryColor: string;
  publicBaseUrl?: string;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudSyncedAt?: string;
  onUpdatePublicBaseUrl?: (url: string) => void;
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
  cloudSyncedAt,
  onUpdatePublicBaseUrl,
  onSyncNow,
  onSignInGoogle,
  onSignOutGoogle,
  onOpenClientPreview,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState(publicBaseUrl || '');
  const [baseSaved, setBaseSaved] = useState(false);

  useEffect(() => {
    if (open) {
      setBaseUrlInput(publicBaseUrl || '');
      setBaseSaved(false);
    }
  }, [open, publicBaseUrl]);

  const clientUrl = buildPublicClientUrl(restaurantId, publicBaseUrl);
  const isLocalOnly =
    clientUrl.includes('127.0.0.1') || clientUrl.includes('localhost');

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

  const handleSaveBaseUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdatePublicBaseUrl) return;
    onUpdatePublicBaseUrl(baseUrlInput);
    setBaseSaved(true);
    setTimeout(() => setBaseSaved(false), 2000);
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
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl"
          >
            {/* En-tête */}
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="share-pwa-title"
                    className="truncate text-[18px] font-extrabold text-[var(--text-primary)]"
                  >
                    Lien de l’application client
                  </h2>
                  <p className="truncate text-[14px] text-[var(--text-secondary)]">
                    {restaurantName || 'Innova Group'} · Lien de commande & QR code
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-3 text-[14px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Fermer</span>
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
              {/* Statut synchro temps réel */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cloud className="h-5 w-5 shrink-0 text-[var(--status-success)]" aria-hidden="true" />
                    <p className="text-[14px] font-bold text-[var(--text-primary)]">
                      Menu & disponibilité en direct
                    </p>
                  </div>
                  <StatusPill
                    tone={cloudUserEmail ? 'success' : 'warning'}
                    label={cloudUserEmail ? 'Connecté' : 'Non connecté'}
                  />
                </div>
                <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
                  {cloudUserEmail
                    ? `Chaque ajout, modification, suppression ou rupture de stock s’affiche aussitôt pour vos clients.${cloudSyncedAt ? ` Dernière mise à jour : ${new Date(cloudSyncedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.` : ''}`
                    : 'Connectez votre compte Google pour mettre vos plats disponibles et vos commandes à jour en direct.'}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {cloudUserEmail ? (
                    <>
                      {onSyncNow && (
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={onSyncNow}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[14px] font-bold text-white disabled:opacity-60"
                          style={{ backgroundColor: 'var(--status-success)' }}
                        >
                          <RefreshCw
                            className={`h-4 w-4 ${cloudSyncing ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{cloudSyncing ? 'Mise à jour…' : 'Mettre à jour maintenant'}</span>
                        </button>
                      )}
                      {onSignOutGoogle && (
                        <button
                          type="button"
                          onClick={onSignOutGoogle}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                        >
                          <LogOut className="h-4 w-4" aria-hidden="true" />
                          <span>Déconnecter</span>
                        </button>
                      )}
                    </>
                  ) : (
                    onSignInGoogle && (
                      <button
                        type="button"
                        onClick={onSignInGoogle}
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl px-4 text-[14px] font-bold text-white"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <Cloud className="h-4 w-4" aria-hidden="true" />
                        <span>Activer la commande en ligne</span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* QR Code + Lien copiable */}
              <div className="flex flex-col items-center gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4 sm:flex-row">
                <div className="flex h-36 w-36 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white p-2">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR code de commande ${restaurantName || 'Innova Group'}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <Smartphone className="h-8 w-8 text-[var(--text-secondary)]" aria-hidden="true" />
                  )}
                </div>
                <div className="w-full min-w-0 space-y-3">
                  <p className="text-[14px] font-bold text-[var(--text-primary)]">
                    Lien de commande de ce restaurant
                  </p>
                  <div className="break-all rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2.5 font-mono-num text-[14px] text-[var(--text-primary)]">
                    {clientUrl}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[14px] font-bold text-white transition active:scale-[0.98]"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {copied ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>{copied ? 'Lien copié' : 'Copier le lien'}</span>
                    </button>
                    {onOpenClientPreview && (
                      <button
                        type="button"
                        onClick={onOpenClientPreview}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        <span>Ouvrir la boutique</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {isLocalOnly && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-[14px] text-[var(--text-primary)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" aria-hidden="true" />
                  <span>
                    Cette adresse fonctionne uniquement sur cet ordinateur. Saisissez ci-dessous l’adresse internet de votre boutique client pour que vos clients y accèdent depuis leur téléphone.
                  </span>
                </div>
              )}

              {/* Adresse publique personnalisable */}
              {onUpdatePublicBaseUrl && (
                <form
                  onSubmit={handleSaveBaseUrl}
                  className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4"
                >
                  <label
                    htmlFor="public-base-url-input"
                    className="block text-[14px] font-semibold text-[var(--text-primary)]"
                  >
                    Adresse internet de votre boutique (optionnel)
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="public-base-url-input"
                      type="url"
                      value={baseUrlInput}
                      onChange={(e) => setBaseUrlInput(e.target.value)}
                      placeholder="https://votre-restaurant.web.app"
                      className="min-h-[46px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex min-h-[46px] items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      {baseSaved ? 'Enregistré' : 'Enregistrer'}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                <Laptop className="mt-0.5 h-5 w-5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                  Imprimez ce QR code pour le comptoir et les tables : vos clients commandent directement depuis leur téléphone, sans jamais accéder à la caisse.
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
