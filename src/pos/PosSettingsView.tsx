import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Database,
  Download,
  ExternalLink,
  Flame,
  LocateFixed,
  MapPin,
  Moon,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  UserPlus,
  Wand2,
} from 'lucide-react';
import { hasPermission, roleLabel } from '../core/auth';
import { computeCommissionAmount, normalizeCommissionRate } from '../core/commission';
import { buildMapsPinUrl, buildOsmEmbedUrl, isValidCoords, parseLatLngPair, roundCoord } from '../core/geo';
import { buildOrangeMoneyUssd } from '../core/ussd';
import { APP_VERSION, DB_SCHEMA_VERSION } from '../core/version';
import type { AppDatabase, BackupSnapshot, RestaurantConfig, Role, StaffUser } from '../core/types';
import { exportDatabaseBackupJson } from '../services/exports';
import {
  getPushSubscriptionStatus,
  subscribeDeviceToWebPush,
  unsubscribeDeviceFromWebPush,
} from '../services/pushClient';
import { checkForAppUpdate } from '../components/AppUpdateBanner';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';

interface PosSettingsViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  posDeviceId: string;
  isOnline: boolean;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  onUpdateConfig: (patch: Partial<RestaurantConfig>) => void;
  onSaveUser: (payload: {
    id?: string;
    name: string;
    role: Exclude<Role, 'client'>;
    pin?: string;
    active: boolean;
  }) => void;
  onCreateBackup: (label: string) => void;
  onRestoreBackup: (snapshot: BackupSnapshot) => void;
  onSwitchWriterDevice: (device: 'PC' | 'TEL') => void;
  onOpenWizard: () => void;
  onOpenSharePwa?: () => void;
  onResetToEmpty?: () => void;
}

export const PosSettingsView: React.FC<PosSettingsViewProps> = ({
  db,
  currentUser,
  posDeviceId,
  isOnline,
  batteryLevel,
  batteryCharging,
  onUpdateConfig,
  onSaveUser,
  onCreateBackup,
  onRestoreBackup,
  onSwitchWriterDevice,
  onOpenWizard,
  onOpenSharePwa,
  onResetToEmpty,
}) => {
  const canManageUsers = hasPermission(currentUser.role, 'manage_users');
  const canViewLogs =
    hasPermission(currentUser.role, 'view_backups_logs') || currentUser.role === 'gerant';

  const [form, setForm] = useState<RestaurantConfig>(db.restaurant);
  // Resynchroniser les drapeaux modifiés hors formulaire (ex. Ouvert/Fermé, Affluence, Thème, URL publique)
  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      isOpen: db.restaurant.isOpen,
      surgeMode: db.restaurant.surgeMode,
      themeMode: db.restaurant.themeMode,
      publicBaseUrl: db.restaurant.publicBaseUrl,
      activeWriterDevice: db.restaurant.activeWriterDevice,
      heartbeatAt: db.restaurant.heartbeatAt,
      cloudOwnerUid: db.restaurant.cloudOwnerUid,
      cloudSyncedAt: db.restaurant.cloudSyncedAt,
    }));
  }, [
    db.restaurant.isOpen,
    db.restaurant.surgeMode,
    db.restaurant.themeMode,
    db.restaurant.publicBaseUrl,
    db.restaurant.activeWriterDevice,
    db.restaurant.heartbeatAt,
    db.restaurant.cloudOwnerUid,
    db.restaurant.cloudSyncedAt,
  ]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<Exclude<Role, 'client'>>('caissier');
  const [newUserPin, setNewUserPin] = useState('');
  const [activeTab, setActiveTab] = useState<'general' | 'payments' | 'users' | 'system'>('general');
  const [gpsStatus, setGpsStatus] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [capturingGps, setCapturingGps] = useState(false);
  const [updateCheckMsg, setUpdateCheckMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  useEffect(() => {
    void getPushSubscriptionStatus().then((st) => {
      setPushSubscribed(st.subscribed || st.permission === 'granted');
    });
  }, []);

  const handleTogglePosPush = async () => {
    setPushBusy(true);
    setPushMsg(null);
    if (pushSubscribed) {
      await unsubscribeDeviceFromWebPush();
      setPushSubscribed(false);
      setPushMsg('Notifications push désactivées sur ce poste.');
    } else {
      const res = await subscribeDeviceToWebPush({
        restaurantId: db.restaurant.restaurant_id,
        role: 'pos',
        deviceId: posDeviceId,
      });
      setPushSubscribed(res.permission === 'granted');
      setPushMsg(res.message);
    }
    setPushBusy(false);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateCheckMsg(null);
    const res = await checkForAppUpdate();
    setCheckingUpdate(false);
    if (res === 'available') {
      setUpdateCheckMsg('Nouvelle version prête ! Utilisez le bandeau en haut de l’écran pour mettre à jour sans perte de données.');
    } else if (res === 'up_to_date') {
      setUpdateCheckMsg(`Logiciel à jour (v${APP_VERSION}, schéma base v${DB_SCHEMA_VERSION}).`);
    } else {
      setUpdateCheckMsg(`Version v${APP_VERSION} (schéma v${DB_SCHEMA_VERSION}). Les mises à jour à distance s’appliquent dès qu’une nouvelle version est publiée.`);
    }
  };

  const hasValidCoords = isValidCoords(form.latitude, form.longitude);

  const handleCaptureRestaurantGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus({
        tone: 'danger',
        text: 'GPS non disponible sur ce poste. Collez les coordonnées manuellement ci-dessous.',
      });
      return;
    }
    setCapturingGps(true);
    setGpsStatus({ tone: 'info', text: 'Localisation haute précision en cours…' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = roundCoord(pos.coords.latitude);
        const lng = roundCoord(pos.coords.longitude);
        const acc = Math.round(pos.coords.accuracy || 0);
        setForm((prev) => ({ ...prev, latitude: lat, longitude: lng }));
        setCapturingGps(false);
        setGpsStatus({
          tone: 'success',
          text: `Position capturée (${lat}, ${lng}${acc > 0 ? ` · ±${acc} m` : ''}). Cliquez sur Enregistrer pour publier.`,
        });
      },
      (err) => {
        setCapturingGps(false);
        setGpsStatus({
          tone: 'danger',
          text:
            err.code === err.PERMISSION_DENIED
              ? 'Accès GPS refusé. Autorisez la localisation ou saisissez les coordonnées manuellement.'
              : 'Signal GPS indisponible. Saisissez ou collez les coordonnées manuellement.',
        });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const ussdPreview = buildOrangeMoneyUssd(form, 2500);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateConfig({
      ...form,
      logoText: (form.logoText || form.name.slice(0, 2)).toUpperCase().slice(0, 3),
    });
    setSavedMsg('Réglages enregistrés et appliqués immédiatement.');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserName.trim() || !/^\d{4}$/.test(newUserPin)) return;
    onSaveUser({
      name: newUserName.trim(),
      role: newUserRole,
      pin: newUserPin,
      active: true,
    });
    setNewUserName('');
    setNewUserPin('');
    setSavedMsg('Compte utilisateur ajouté.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[var(--text-primary)]">Réglages</h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Rien n’est figé : nom, couleur, livraison, seuils, Orange Money et sauvegardes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onUpdateConfig({ surgeMode: !db.restaurant.surgeMode })}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition ${
            db.restaurant.surgeMode
              ? 'border-[#F59F00] bg-[#F59F00] text-[#1F1B16]'
              : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
          }`}
        >
          <Flame className="h-4 w-4" aria-hidden="true" />
          <span>
            Mode affluence (+{db.restaurant.surgeExtraMinutes} min) :{' '}
            {db.restaurant.surgeMode ? 'ACTIF' : 'Inactif'}
          </span>
        </button>
      </div>

      {savedMsg && <InlineAlert tone="success" title={savedMsg} />}

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
        {(
          [
            ['general', 'Restaurant & horaires'],
            ['payments', 'Paiements, commission & seuils'],
            ['users', 'Utilisateurs'],
            ['system', 'Sauvegardes & secours'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`min-h-[42px] rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition ${
              activeTab === id
                ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(activeTab === 'general' || activeTab === 'payments') && (
        <form
          onSubmit={handleSave}
          className="space-y-6 rounded-2xl border border-[var(--border-subtle)] p-5 sm:p-6 bg-[var(--surface-card)]"
        >
          {activeTab === 'general' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium">Nom du restaurant</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Initiales logo</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={form.logoText}
                    onChange={(e) => setForm({ ...form, logoText: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm font-bold uppercase dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Téléphone restaurant</label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Horaires d’ouverture</label>
                  <input
                    type="text"
                    value={form.openingHoursLabel}
                    placeholder="Ex. 11h00 – 23h00"
                    onChange={(e) => setForm({ ...form, openingHoursLabel: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Adresse</label>
                  <input
                    type="text"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Couleur principale</label>
                  <div className="flex min-h-[46px] items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 dark:bg-[var(--surface-muted)]">
                    <input
                      type="color"
                      value={form.primaryColor}
                      onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                      className="h-8 w-10 cursor-pointer border-0 bg-transparent"
                    />
                    <span className="font-mono-num text-sm">{form.primaryColor}</span>
                  </div>
                </div>
              </div>

              {/* Position GPS exacte du restaurant */}
              <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                      <MapPin className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                      <span>Position GPS exacte du restaurant</span>
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Permet aux clients de suivre une flèche pointée en direct vers votre établissement, même lorsqu’ils se déplacent.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={capturingGps}
                      onClick={handleCaptureRestaurantGps}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-55"
                    >
                      <LocateFixed className="h-4 w-4" aria-hidden="true" />
                      <span>{capturingGps ? 'Localisation…' : 'Capturer ma position'}</span>
                    </button>
                    {hasValidCoords && (
                      <button
                        type="button"
                        onClick={() => {
                          setForm({ ...form, latitude: undefined, longitude: undefined });
                          setGpsStatus({
                            tone: 'info',
                            text: 'Position retirée. Cliquez sur Enregistrer pour appliquer.',
                          });
                        }}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--status-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Effacer</span>
                      </button>
                    )}
                  </div>
                </div>

                {gpsStatus && (
                  <p
                    className={`text-xs font-semibold ${
                      gpsStatus.tone === 'success'
                        ? 'text-[var(--status-success)]'
                        : gpsStatus.tone === 'danger'
                        ? 'text-[var(--status-danger)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {gpsStatus.text}
                  </p>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                      Latitude (ou collez « lat, lng »)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.latitude ?? ''}
                      placeholder="Ex. 13.5718"
                      onChange={(e) => {
                        const raw = e.target.value;
                        const pair = parseLatLngPair(raw);
                        if (pair) {
                          setForm({
                            ...form,
                            latitude: pair.latitude,
                            longitude: pair.longitude,
                          });
                          setGpsStatus({
                            tone: 'success',
                            text: `Coordonnées reconnues (${pair.latitude}, ${pair.longitude}). Cliquez sur Enregistrer.`,
                          });
                          return;
                        }
                        const trimmed = raw.trim();
                        if (!trimmed) {
                          setForm({ ...form, latitude: undefined });
                          return;
                        }
                        const num = Number(trimmed.replace(',', '.'));
                        if (Number.isFinite(num)) {
                          setForm({ ...form, latitude: num });
                        }
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 font-mono-num text-sm text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                      Longitude
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.longitude ?? ''}
                      placeholder="Ex. -2.4216"
                      onChange={(e) => {
                        const trimmed = e.target.value.trim();
                        if (!trimmed) {
                          setForm({ ...form, longitude: undefined });
                          return;
                        }
                        const num = Number(trimmed.replace(',', '.'));
                        if (Number.isFinite(num)) {
                          setForm({ ...form, longitude: num });
                        }
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 font-mono-num text-sm text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                {hasValidCoords && (
                  <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                    <iframe
                      title="Aperçu de la position du restaurant"
                      src={buildOsmEmbedUrl(form.latitude!, form.longitude!)}
                      className="h-[190px] w-full border-0"
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                      <span className="font-mono-num">
                        {roundCoord(form.latitude!, 6)}, {roundCoord(form.longitude!, 6)}
                      </span>
                      <a
                        href={buildMapsPinUrl(form.latitude!, form.longitude!)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--brand)] hover:underline"
                      >
                        <span>Vérifier sur Google Maps</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-sm font-medium">Frais livraison (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={form.deliveryFee}
                    onChange={(e) => setForm({ ...form, deliveryFee: Number(e.target.value) })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Temps livraison (min)</label>
                  <input
                    type="number"
                    min={5}
                    value={form.deliveryEstimatedMinutes}
                    onChange={(e) =>
                      setForm({ ...form, deliveryEstimatedMinutes: Number(e.target.value) })
                    }
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Délai annulation (min)</label>
                  <input
                    type="number"
                    min={15}
                    value={form.cancelDelayMinutes}
                    onChange={(e) =>
                      setForm({ ...form, cancelDelayMinutes: Number(e.target.value) })
                    }
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Objectif du jour (FCFA)</label>
                  <input
                    type="number"
                    min={1000}
                    step={5000}
                    value={form.dailySalesGoal}
                    onChange={(e) => setForm({ ...form, dailySalesGoal: Number(e.target.value) })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
              </div>

              {/* Préférences d'interface et imprimante */}
              <div className="grid gap-3 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2 lg:grid-cols-4 ">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ isOpen: !db.restaurant.isOpen })}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm font-semibold dark:bg-[var(--surface-muted)]"
                >
                  <span>Statut : {db.restaurant.isOpen ? 'Ouvert' : 'Fermé'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({
                      themeMode: db.restaurant.themeMode === 'dark' ? 'light' : 'dark',
                    })
                  }
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm font-semibold dark:bg-[var(--surface-muted)]"
                >
                  {db.restaurant.themeMode === 'dark' ? (
                    <>
                      <Sun className="h-4 w-4" aria-hidden="true" />
                      <span>Mode clair</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4" aria-hidden="true" />
                      <span>Mode sombre</span>
                    </>
                  )}
                </button>
                <label className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm font-medium dark:bg-[var(--surface-muted)]">
                  <input
                    type="checkbox"
                    checked={form.reducedMotion}
                    onChange={(e) => setForm({ ...form, reducedMotion: e.target.checked })}
                  />
                  <span>Réduire les animations</span>
                </label>
                <button
                  type="button"
                  onClick={onOpenWizard}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm font-semibold dark:bg-[var(--surface-muted)]"
                >
                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                  <span>Assistant 4 étapes</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-[var(--border-subtle)] pt-4 text-sm ">
                <label className="flex items-center gap-2 font-medium">
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <input
                    type="checkbox"
                    checked={form.printerEnabled}
                    onChange={(e) => setForm({ ...form, printerEnabled: e.target.checked })}
                  />
                  <span>Imprimante thermique activée</span>
                </label>
                <select
                  aria-label="Largeur papier imprimante"
                  value={form.printerPaperWidth}
                  onChange={(e) =>
                    setForm({ ...form, printerPaperWidth: Number(e.target.value) as 58 | 80 })
                  }
                  className="min-h-[42px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                >
                  <option value={58}>Papier 58 mm</option>
                  <option value={80}>Papier 80 mm</option>
                </select>
                {!form.printerEnabled && (
                  <span className="text-[14px] text-[var(--text-secondary)]">
                    Sans imprimante, le ticket s’affiche à l’écran et peut être enregistré en PDF.
                  </span>
                )}
              </div>
            </>
          )}

          {activeTab === 'payments' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium">
                    Numéro réception Orange Money
                  </label>
                  <input
                    type="text"
                    value={form.orangeMoneyNumber}
                    onChange={(e) => setForm({ ...form, orangeMoneyNumber: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">
                    Code de paiement Orange Money (modifiable)
                  </label>
                  <input
                    type="text"
                    value={form.ussdTemplate}
                    onChange={(e) => setForm({ ...form, ussdTemplate: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
              </div>
              <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-2.5 text-[14px] text-[var(--text-secondary)]">
                Aperçu pour 2 500 FCFA :{' '}
                <strong className="font-mono-num text-[var(--text-primary)]">
                  {ussdPreview.code}
                </strong>
              </p>
              <InlineAlert
                tone="warning"
                title="Vérification obligatoire avant mise en service"
                description="Si aucun code marchand distinct n’est saisi, le paramètre MARCHAND est remplacé par le numéro Orange Money ci-dessus. Testez ce code sur un vrai téléphone Android et un iPhone avec un petit montant avant d’ouvrir aux clients."
              />

              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 ">
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Seuils de paiement à l’avance (tous désactivés au départ)
                </h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 dark:bg-[var(--surface-muted)]">
                    <label className="flex items-center gap-2 text-[14px] font-semibold">
                      <input
                        type="checkbox"
                        checked={form.thresholds.cartAmount.enabled}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            thresholds: {
                              ...form.thresholds,
                              cartAmount: { ...form.thresholds.cartAmount, enabled: e.target.checked },
                            },
                          })
                        }
                      />
                      <span>Montant panier (FCFA)</span>
                    </label>
                    <input
                      type="number"
                      min={500}
                      step={500}
                      value={form.thresholds.cartAmount.value}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          thresholds: {
                            ...form.thresholds,
                            cartAmount: {
                              ...form.thresholds.cartAmount,
                              value: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="mt-2 min-h-[40px] w-full rounded-lg border border-[var(--border-subtle)] px-2 font-mono-num text-sm bg-[var(--surface-card)]"
                    />
                  </div>
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 dark:bg-[var(--surface-muted)]">
                    <label className="flex items-center gap-2 text-[14px] font-semibold">
                      <input
                        type="checkbox"
                        checked={form.thresholds.itemCount.enabled}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            thresholds: {
                              ...form.thresholds,
                              itemCount: { ...form.thresholds.itemCount, enabled: e.target.checked },
                            },
                          })
                        }
                      />
                      <span>Nombre d’articles</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.thresholds.itemCount.value}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          thresholds: {
                            ...form.thresholds,
                            itemCount: {
                              ...form.thresholds.itemCount,
                              value: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="mt-2 min-h-[40px] w-full rounded-lg border border-[var(--border-subtle)] px-2 font-mono-num text-sm bg-[var(--surface-card)]"
                    />
                  </div>
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 dark:bg-[var(--surface-muted)]">
                    <label className="flex items-center gap-2 text-[14px] font-semibold">
                      <input
                        type="checkbox"
                        checked={form.thresholds.pendingOrders.enabled}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            thresholds: {
                              ...form.thresholds,
                              pendingOrders: {
                                ...form.thresholds.pendingOrders,
                                enabled: e.target.checked,
                              },
                            },
                          })
                        }
                      />
                      <span>Commandes en attente</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.thresholds.pendingOrders.value}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          thresholds: {
                            ...form.thresholds,
                            pendingOrders: {
                              ...form.thresholds.pendingOrders,
                              value: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="mt-2 min-h-[40px] w-full rounded-lg border border-[var(--border-subtle)] px-2 font-mono-num text-sm bg-[var(--surface-card)]"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-sm font-medium">Mode si seuil dépassé</label>
                    <select
                      value={form.prepaymentMode}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          prepaymentMode: e.target.value as 'acompte' | 'totalite',
                        })
                      }
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                    >
                      <option value="acompte">Acompte ({form.depositPercent}%)</option>
                      <option value="totalite">Totalité de la commande</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      WhatsApp du patron & heure d’alerte rapport
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Ex. +226 70 00 00 00"
                        value={form.whatsappOwnerNumber}
                        onChange={(e) =>
                          setForm({ ...form, whatsappOwnerNumber: e.target.value })
                        }
                        className="min-h-[46px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                      />
                      <input
                        type="time"
                        value={form.whatsappSummaryTime}
                        onChange={(e) =>
                          setForm({ ...form, whatsappSummaryTime: e.target.value })
                        }
                        className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-2 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Commission partenaire & bascule 24h/24 */}
              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[var(--text-primary)]">
                      Commission plateforme & service 24h/24
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Calcul proportionnel exact sur chaque vente (ex. à {normalizeCommissionRate(form.commissionRatePercent)}% : 1 000 F →{' '}
                      <span className="font-mono-num font-semibold">
                        {computeCommissionAmount(1000, normalizeCommissionRate(form.commissionRatePercent))} F
                      </span>
                      , 2 000 F →{' '}
                      <span className="font-mono-num font-semibold">
                        {computeCommissionAmount(2000, normalizeCommissionRate(form.commissionRatePercent))} F
                      </span>
                      , et ainsi de suite).
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 py-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={form.commissionEnabled !== false}
                      onChange={(e) => setForm({ ...form, commissionEnabled: e.target.checked })}
                    />
                    <span>Commission active</span>
                  </label>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-sm font-medium">Taux (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={form.commissionRatePercent ?? 5}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          commissionRatePercent: normalizeCommissionRate(Number(e.target.value)),
                        })
                      }
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium">Heure d’alerte & coupure</label>
                    <input
                      type="time"
                      value={form.commissionCutoffTime || '22:00'}
                      onChange={(e) =>
                        setForm({ ...form, commissionCutoffTime: e.target.value || '22:00' })
                      }
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium">Bénéficiaire</label>
                    <input
                      type="text"
                      placeholder="Ex. Innova Group"
                      value={form.commissionRecipientName || ''}
                      onChange={(e) =>
                        setForm({ ...form, commissionRecipientName: e.target.value })
                      }
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-sm font-medium">
                      <span>N° Orange Money commission</span>
                      <span className="text-[11px] font-bold text-[var(--brand)]">Verrouillé plateforme</span>
                    </label>
                    <input
                      type="text"
                      readOnly
                      value="66 79 80 31"
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-3 font-mono-num text-sm text-[var(--text-secondary)] cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 sm:grid-cols-4 dark:bg-[var(--surface-muted)]">
                  {[1000, 2000, 5000, 10000].map((sampleAmount) => (
                    <div key={sampleAmount} className="rounded-lg bg-[var(--surface-card)] px-3 py-2">
                      <p className="font-mono-num text-[12px] text-[var(--text-secondary)]">
                        Vente {sampleAmount.toLocaleString('fr-FR')} F
                      </p>
                      <p className="font-mono-num text-[14px] font-bold text-[var(--text-primary)]">
                        → {computeCommissionAmount(sampleAmount, normalizeCommissionRate(form.commissionRatePercent))} FCFA
                      </p>
                    </div>
                  ))}
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={form.businessDayCutoffEnabled !== false}
                    onChange={(e) =>
                      setForm({ ...form, businessDayCutoffEnabled: e.target.checked })
                    }
                  />
                  <span>
                    <strong className="text-[var(--text-primary)]">
                      Mode 24h/24 — bascule automatique après {form.commissionCutoffTime || '22:00'}
                    </strong>
                    <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                      Toutes les ventes encaissées à partir de {form.commissionCutoffTime || '22:00'} comptent automatiquement sur la journée comptable du lendemain (J+1), sans bloquer le versement ni la clôture de la journée J.
                    </span>
                  </span>
                </label>
              </div>
            </>
          )}

          <button
            type="submit"
            className="inline-flex min-h-[52px] items-center gap-2 rounded-xl px-6 text-sm font-bold text-white"
            style={{ backgroundColor: form.primaryColor || '#E8590C' }}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Enregistrer les réglages</span>
          </button>
        </form>
      )}

      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Comptes du personnel (PIN 4 chiffres haché)
            </h3>
            <div className="mt-3 divide-y divide-[var(--border-subtle)] dark:divide-[var(--border-subtle)]">
              {db.users.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">{u.name}</p>
                    <p className="text-[14px] text-[var(--text-secondary)]">{roleLabel(u.role)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusLabel
                      tone={u.active ? 'success' : 'danger'}
                      label={u.active ? 'Actif' : 'Désactivé'}
                    />
                    {canManageUsers && u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() =>
                          onSaveUser({
                            id: u.id,
                            name: u.name,
                            role: u.role,
                            active: !u.active,
                          })
                        }
                        className="min-h-[38px] rounded-lg border border-[var(--border-subtle)] px-3 text-[14px] font-semibold hover:bg-[var(--border-subtle)] "
                      >
                        {u.active ? 'Désactiver' : 'Réactiver'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {canManageUsers && (
            <form
              onSubmit={handleAddUser}
              className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] p-5 sm:grid-cols-4 bg-[var(--surface-card)]"
            >
              <input
                type="text"
                placeholder="Nom complet"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as Exclude<Role, 'client'>)}
                className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
              >
                <option value="caissier">Caissier</option>
                <option value="gerant">Gérant</option>
                <option value="proprietaire">Propriétaire</option>
                <option value="admin">Admin technique</option>
              </select>
              <input
                type="text"
                maxLength={4}
                pattern="\d{4}"
                placeholder="PIN 4 chiffres"
                required
                value={newUserPin}
                onChange={(e) => setNewUserPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="min-h-[46px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
              />
              <button
                type="submit"
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold text-white"
                style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Ajouter</span>
              </button>
            </form>
          )}
        </div>
      )}

      {activeTab === 'system' && (
        <div className="space-y-4">
          {/* Appareil actif (PC vs Téléphone de secours) & tests de résilience */}
          <div className="rounded-2xl border border-[var(--border-subtle)] p-5 space-y-4 bg-[var(--surface-card)]">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Téléphone de secours et résilience
            </h3>
            <p className="text-sm text-[var(--text-secondary)]">
              Un seul appareil vend à la fois. L’autre passe automatiquement en lecture seule.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSwitchWriterDevice('PC')}
                className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${
                  db.restaurant.activeWriterDevice === 'PC'
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] dark:bg-[var(--surface-muted)]'
                }`}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>PC Principal actif</span>
              </button>
              <button
                type="button"
                onClick={() => onSwitchWriterDevice('TEL')}
                className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${
                  db.restaurant.activeWriterDevice === 'TEL'
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)] dark:bg-[var(--surface-muted)]'
                }`}
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                <span>Basculer sur téléphone de secours</span>
              </button>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                État réel du poste :{' '}
                <strong className={isOnline ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'}>
                  {isOnline ? 'Connecté au réseau' : 'Hors ligne (enregistrement local actif)'}
                </strong>
                {batteryLevel !== null && (
                  <>
                    {' '}· Batterie :{' '}
                    <strong className="font-mono-num text-[var(--text-primary)]">
                      {batteryLevel}%{batteryCharging ? ' (en charge)' : ''}
                    </strong>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Notifications push caisse en temps réel */}
          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Notifications push caisse
                </h3>
                <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                  Recevez instantanément les nouvelles commandes, retards et relances Orange Money même si la fenêtre est réduite ou fermée.
                </p>
              </div>
              <button
                type="button"
                disabled={pushBusy}
                onClick={handleTogglePosPush}
                className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-sm font-bold transition disabled:opacity-55 ${
                  pushSubscribed
                    ? 'border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)]'
                    : 'text-white hover:brightness-110'
                }`}
                style={!pushSubscribed ? { backgroundColor: db.restaurant.primaryColor || '#E8590C' } : undefined}
              >
                {pushSubscribed ? (
                  <>
                    <BellOff className="h-4 w-4" aria-hidden="true" />
                    <span>Désactiver</span>
                  </>
                ) : (
                  <>
                    <Bell className="h-4 w-4" aria-hidden="true" />
                    <span>{pushBusy ? 'Activation…' : 'Activer sur ce poste'}</span>
                  </>
                )}
              </button>
            </div>
            {pushMsg && (
              <p className="text-sm font-medium text-[var(--status-success)]">{pushMsg}</p>
            )}
          </div>

          {/* Version & mises à jour à distance sans perte de données */}
          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Mises à jour à distance
                </h3>
                <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                  Version <strong className="font-mono-num text-[var(--text-primary)]">v{APP_VERSION}</strong> · Base de données schéma <strong className="font-mono-num text-[var(--text-primary)]">v{DB_SCHEMA_VERSION}</strong>. Chaque mise à jour crée une sauvegarde automatique et conserve 100 % des ventes, produits et comptes.
                </p>
              </div>
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={handleCheckUpdate}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-55"
              >
                <RefreshCw
                  className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{checkingUpdate ? 'Vérification…' : 'Vérifier les mises à jour'}</span>
              </button>
            </div>
            {updateCheckMsg && (
              <p className="text-sm font-medium text-[var(--status-success)]">{updateCheckMsg}</p>
            )}
          </div>

          {/* Sauvegardes */}
          <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Sauvegardes ({db.backups.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onCreateBackup(`Manuelle ${new Date().toLocaleTimeString('fr-FR')}`)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] font-semibold dark:bg-[var(--surface-muted)]"
                >
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sauvegarder</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportDatabaseBackupJson(db)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] font-semibold dark:bg-[var(--surface-muted)]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Télécharger une copie</span>
                </button>
              </div>
            </div>

            {db.backups.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">
                Aucune sauvegarde disponible pour le moment.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] dark:divide-[var(--border-subtle)]">
                {db.backups.slice(0, 6).map((b) => (
                  <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div>
                      <p className="font-semibold text-[var(--text-primary)]">{b.label}</p>
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        {new Date(b.createdAt).toLocaleString('fr-FR')} · {b.kind}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreBackup(b)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 text-[14px] font-semibold hover:bg-[var(--border-subtle)] "
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Restaurer</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Journal d'audit */}
          {canViewLogs && (
            <div className="rounded-2xl border border-[var(--border-subtle)] p-5 bg-[var(--surface-card)]">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Journal d’audit récent
              </h3>
              <div className="mt-3 max-h-60 space-y-2 overflow-y-auto text-[14px]">
                {db.auditLogs.slice(0, 25).map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-2 "
                  >
                    <div>
                      <strong className="text-[var(--text-primary)]">{log.action}</strong>
                      <span className="ml-2 text-[var(--text-secondary)]">{log.details}</span>
                    </div>
                    <span className="font-mono-num text-[var(--text-secondary)]">
                      {new Date(log.createdAt).toLocaleTimeString('fr-FR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {log.userName ? ` · ${log.userName}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {onResetToEmpty && canManageUsers && (
            <div className="rounded-2xl border border-[#E03131]/35 bg-[#E03131]/5 p-5 space-y-3">
              <h3 className="text-base font-bold text-[#B42323] dark:text-[#FF9B9B]">
                Remettre l’application à zéro
              </h3>
              <p className="text-[14px] text-[var(--text-secondary)]">
                Efface les données locales de cet appareil (plats, ventes, réglages, comptes) et relance l’assistant de premier démarrage.
              </p>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#E03131]/40 px-4 text-[14px] font-bold text-[#B42323] hover:bg-[#E03131]/10 bg-[var(--surface-card)] dark:text-[#FF9B9B]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Réinitialiser à zéro</span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReset(false);
                      onResetToEmpty();
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#E03131] px-4 text-[14px] font-bold text-white"
                  >
                    <span>Confirmer la remise à zéro</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--border-subtle)] px-4 text-[14px] font-semibold text-[var(--text-primary)] bg-[var(--surface-card)] dark:text-[var(--text-primary)]"
                  >
                    Annuler
                  </button>
                </div>
              )}
            </div>
          )}
          {onOpenSharePwa && (
            <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Lien de commande client & QR code
              </h3>
              <p className="text-[14px] text-[var(--text-secondary)]">
                Partagez le lien de votre boutique, activez la mise à jour en direct du menu et imprimez le QR code pour vos tables et votre comptoir.
              </p>
              <button
                type="button"
                onClick={onOpenSharePwa}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-[14px] font-bold text-white"
                style={{ backgroundColor: db.restaurant.primaryColor || '#E8590C' }}
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                <span>Ouvrir le lien client & QR code</span>
              </button>
            </div>
          )}
          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Confidentialité & mentions légales
            </h3>
            <p className="text-[14px] text-[var(--text-secondary)]">
              Innova Group — Logiciel de caisse et commande client ·{' '}
              <strong className="text-[var(--text-primary)]">
                Sawadogo Ange Stéphane
              </strong>{' '}
              (Ouahigouya, Burkina Faso).
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setLegalTab('privacy');
                  setLegalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Politique de confidentialité</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLegalTab('terms');
                  setLegalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                Mentions légales
              </button>
            </div>
          </div>
        </div>
      )}

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={db.restaurant.name}
        restaurantPhone={db.restaurant.phone}
        primaryColor={db.restaurant.primaryColor || '#E8590C'}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
