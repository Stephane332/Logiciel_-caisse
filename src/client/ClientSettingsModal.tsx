import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  BellOff,
  ChevronRight,
  Clock,
  FileText,
  Lock,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { APP_VERSION } from '../core/version';
import type { CustomerProfile, RestaurantConfig } from '../core/types';
import {
  getPushSubscriptionStatus,
  subscribeDeviceToWebPush,
  unsubscribeDeviceFromWebPush,
} from '../services/pushClient';
import { checkForAppUpdate } from '../components/AppUpdateBanner';
import type { LegalTab } from '../components/LegalPrivacyModal';

interface ClientSettingsModalProps {
  open: boolean;
  restaurant: RestaurantConfig;
  customer: CustomerProfile | null;
  deviceId: string;
  primaryColor: string;
  onOpenGuidance?: () => void;
  onOpenLegal: (tab: LegalTab) => void;
  onDeleteMyData: () => void;
  onClose: () => void;
}

export const ClientSettingsModal: React.FC<ClientSettingsModalProps> = ({
  open,
  restaurant,
  customer,
  deviceId,
  primaryColor,
  onOpenGuidance,
  onOpenLegal,
  onDeleteMyData,
  onClose,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushPerm, setPushPerm] = useState<NotificationPermission | 'unsupported'>('default');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setConfirmDelete(false);
      setUpdateMsg(null);
      setPushMsg(null);
      void getPushSubscriptionStatus().then((st) => {
        setPushPerm(st.permission);
        setPushSubscribed(st.subscribed || st.permission === 'granted');
      });
    }
  }, [open]);

  const handleTogglePush = async () => {
    setPushBusy(true);
    setPushMsg(null);
    if (pushSubscribed) {
      await unsubscribeDeviceFromWebPush();
      setPushSubscribed(false);
      setPushMsg('Notifications push désactivées sur cet appareil.');
    } else {
      const res = await subscribeDeviceToWebPush({
        restaurantId: restaurant.restaurant_id,
        role: 'client',
        deviceId: customer?.deviceId || deviceId,
      });
      setPushPerm(res.permission);
      setPushSubscribed(res.permission === 'granted');
      setPushMsg(res.message);
    }
    setPushBusy(false);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateMsg(null);
    const status = await checkForAppUpdate();
    setCheckingUpdate(false);
    if (status === 'available') {
      setUpdateMsg('Une nouvelle version est prête. Utilisez le bandeau affiché en haut pour mettre à jour.');
    } else if (status === 'up_to_date') {
      setUpdateMsg(`Vous utilisez déjà la dernière version (v${APP_VERSION}).`);
    } else {
      setUpdateMsg(`Version v${APP_VERSION} installée. Vérification automatique dès que le réseau est actif.`);
    }
  };

  const restaurantName = restaurant.name?.trim() || 'Innova Group';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="client-settings-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[65] flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl sm:rounded-2xl"
          >
            {/* En-tête */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Settings className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="client-settings-title"
                    className="truncate text-[18px] font-extrabold text-[var(--text-primary)]"
                  >
                    Paramètres
                  </h2>
                  <p className="truncate text-[14px] text-[var(--text-secondary)]">
                    {restaurantName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer les paramètres"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Corps défilable */}
            <div className="space-y-4 overflow-y-auto px-5 py-4">
              {/* Infos du restaurant */}
              <section className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                <h3 className="text-[14px] font-bold text-[var(--text-primary)]">
                  Le restaurant
                </h3>
                {restaurant.openingHoursLabel && (
                  <p className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
                    <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Horaires : {restaurant.openingHoursLabel}</span>
                  </p>
                )}
                {restaurant.address && (
                  <p className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
                    <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{restaurant.address}</span>
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  {onOpenGuidance && (
                    <button
                      type="button"
                      onClick={onOpenGuidance}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-[14px] font-bold text-white transition hover:brightness-110"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Navigation className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Me guider</span>
                    </button>
                  )}
                  {restaurant.phone && (
                    <a
                      href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Appeler · {restaurant.phone}</span>
                    </a>
                  )}
                </div>
              </section>

              {/* Mes coordonnées */}
              {customer && (
                <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                  <h3 className="text-[14px] font-bold text-[var(--text-primary)]">
                    Mes données
                  </h3>
                  <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                    Enregistré : <strong className="text-[var(--text-primary)]">{customer.name}</strong> ({customer.phone})
                  </p>
                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 px-3.5 text-[14px] font-semibold text-[var(--status-danger)]"
                    >
                      <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Supprimer mes données</span>
                    </button>
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteMyData();
                          setConfirmDelete(false);
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--status-danger)] px-4 text-[14px] font-bold text-white"
                      >
                        Confirmer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 text-[14px] font-semibold text-[var(--text-primary)]"
                      >
                        Annuler
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Notifications push réelles (même application fermée) */}
              <section className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-bold text-[var(--text-primary)]">
                      Notifications de commande
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                      {pushPerm === 'denied'
                        ? 'Bloquées par votre navigateur. Autorisez-les dans les réglages du site pour les réactiver.'
                        : pushPerm === 'unsupported'
                        ? 'Non prises en charge par ce navigateur.'
                        : 'Alertes en temps réel même lorsque l’application est fermée.'}
                    </p>
                  </div>
                  {pushPerm === 'denied' || pushPerm === 'unsupported' ? (
                    <span className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12.5px] font-bold text-[var(--status-danger)]">
                      <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{pushPerm === 'denied' ? 'Bloquées' : 'Indisponible'}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={handleTogglePush}
                      className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-bold transition disabled:opacity-55 ${
                        pushSubscribed
                          ? 'border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)]'
                          : 'text-white hover:brightness-110'
                      }`}
                      style={!pushSubscribed ? { backgroundColor: primaryColor } : undefined}
                    >
                      {pushSubscribed ? (
                        <>
                          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Désactiver</span>
                        </>
                      ) : (
                        <>
                          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{pushBusy ? '…' : 'Activer'}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                {pushMsg && (
                  <p className="text-[12px] font-medium text-[var(--text-secondary)]">{pushMsg}</p>
                )}
              </section>

              {/* Informations légales (emplacement standard d'une vraie application) */}
              <section className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)]">
                <p className="border-b border-[var(--border-subtle)] px-4 py-2.5 text-[14px] font-bold text-[var(--text-primary)]">
                  Confidentialité & mentions légales
                </p>
                <button
                  type="button"
                  onClick={() => onOpenLegal('privacy')}
                  className="flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 text-left text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  <span className="flex items-center gap-3">
                    <Lock className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Confidentialité</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegal('terms')}
                  className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 text-left text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  <span className="flex items-center gap-3">
                    <FileText className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Mentions légales</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                </button>
              </section>

              <div className="space-y-2 pb-1 text-center">
                <p className="text-[13px] font-medium text-[var(--text-secondary)]">
                  {restaurantName} · Version {APP_VERSION}
                </p>
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={handleCheckUpdate}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 text-[12.5px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-55"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {checkingUpdate ? 'Vérification…' : 'Vérifier les mises à jour'}
                  </span>
                </button>
                {updateMsg && (
                  <p className="text-[12px] text-[var(--text-secondary)]">{updateMsg}</p>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
