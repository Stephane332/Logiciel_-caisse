import React, { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ImagePlus,
  Plus,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Utensils,
  Wallet,
  Users,
} from 'lucide-react';
import { formatFcfa, generateUuid } from '../core/money';
import { buildRestaurantInitials } from '../core/orders';
import type { Product, RestaurantConfig, StaffUser } from '../core/types';
import {
  fileToCompressedDataUrl,
  HERO_SHOWCASE_IMAGE,
  STUDIO_DISH_IMAGES,
} from '../services/media';
import { InlineAlert } from '../components/StatusLabel';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';

export interface OnboardingDraftDish {
  id: string;
  name: string;
  categoryName: string;
  price: number;
  prepMinutes: number;
  imageUrl?: string;
  iconKey: Product['iconKey'];
  accentTone: Product['accentTone'];
}

export interface OnboardingFinishPayload {
  restaurantPatch: Partial<RestaurantConfig>;
  starterDishes: OnboardingDraftDish[];
  manager?: { name: string; pin: string };
}

interface PosOnboardingWizardProps {
  restaurant: RestaurantConfig;
  productCount: number;
  users: StaffUser[];
  isInitialSetup?: boolean;
  onFinish: (payload: OnboardingFinishPayload) => void;
  onCancel?: () => void;
  onSwitchToClient?: () => void;
}

const COLOR_SWATCHES = [
  { hex: '#E8590C', label: 'Braises' },
  { hex: '#C92A2A', label: 'Piment' },
  { hex: '#2B8A3E', label: 'Basilic' },
  { hex: '#1864AB', label: 'Azuré' },
  { hex: '#862E9C', label: 'Bissap' },
  { hex: '#5C4033', label: 'Cacao' },
];

export const PosOnboardingWizard: React.FC<PosOnboardingWizardProps> = ({
  restaurant,
  productCount,
  users,
  isInitialSetup = false,
  onFinish,
  onCancel,
  onSwitchToClient,
}) => {
  const needsManager = isInitialSetup && users.length === 0;
  const [step, setStep] = useState(0);

  // Étape 1 : Restaurant (Innova Group par défaut, personnalisable)
  const [name, setName] = useState(restaurant.name || 'Innova Group');
  const [tagline, setTagline] = useState(restaurant.tagline || 'Grillades, burgers et plats faits minute');
  const [phone, setPhone] = useState(restaurant.phone);
  const [address, setAddress] = useState(restaurant.address);
  const [primaryColor, setPrimaryColor] = useState(restaurant.primaryColor || '#E8590C');

  // Étape 2 : Plats de départ (optionnel)
  const [starterDishes, setStarterDishes] = useState<OnboardingDraftDish[]>([]);
  const [dishName, setDishName] = useState('');
  const [dishCategory, setDishCategory] = useState('Plats');
  const [dishPrice, setDishPrice] = useState('2500');
  const [dishPrep, setDishPrep] = useState('12');
  const [dishImageUrl, setDishImageUrl] = useState<string>(STUDIO_DISH_IMAGES[0].url);
  const [dishIconKey, setDishIconKey] = useState<Product['iconKey']>(STUDIO_DISH_IMAGES[0].iconKey);
  const [dishTone, setDishTone] = useState<Product['accentTone']>(STUDIO_DISH_IMAGES[0].accentTone);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Étape 3 : Paiements & livraison
  const [deliveryFee, setDeliveryFee] = useState(String(restaurant.deliveryFee));
  const [deliveryMinutes, setDeliveryMinutes] = useState(String(restaurant.deliveryEstimatedMinutes));
  const [omNumber, setOmNumber] = useState(restaurant.orangeMoneyNumber);
  const [ussdTemplate, setUssdTemplate] = useState(restaurant.ussdTemplate || '*144*10*NUMERO*MONTANT#');
  const [waNumber, setWaNumber] = useState(restaurant.whatsappOwnerNumber);

  // Étape 4 : Compte Gérant (si premier lancement à zéro utilisateur)
  const [managerName, setManagerName] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [managerPinConfirm, setManagerPinConfirm] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');

  const steps = [
    { label: 'Identité', icon: Store },
    { label: 'Menu', icon: Utensils },
    { label: 'Paiements', icon: Wallet },
    { label: needsManager ? 'Gérant' : 'Équipe', icon: Users },
  ];

  const handlePhotoUpload = async (evt: React.ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingPhoto(true);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setDishImageUrl(dataUrl);
    } catch {
      setError('Impossible de charger cette photo. Essayez un fichier JPG ou PNG.');
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddStarterDish = () => {
    setError(null);
    const cleanName = dishName.trim();
    const priceNum = Math.round(parseInt(dishPrice, 10) || 0);
    if (!cleanName) {
      setError('Donnez un nom à votre plat avant de l’ajouter.');
      return;
    }
    if (priceNum <= 0) {
      setError('Le prix doit être supérieur à 0 FCFA.');
      return;
    }
    const newDish: OnboardingDraftDish = {
      id: `dish-${generateUuid().slice(0, 8)}`,
      name: cleanName,
      categoryName: dishCategory.trim() || 'Plats',
      price: priceNum,
      prepMinutes: Math.max(1, parseInt(dishPrep, 10) || 10),
      imageUrl: dishImageUrl,
      iconKey: dishIconKey,
      accentTone: dishTone,
    };
    setStarterDishes((prev) => [...prev, newDish]);
    setDishName('');
  };

  const handleNext = () => {
    setError(null);
    if (step === 0 && !name.trim()) {
      setError('Saisissez le nom de votre restaurant pour continuer.');
      return;
    }
    if (step === 3 && needsManager) {
      if (!managerName.trim()) {
        setError('Saisissez le nom du gérant pour créer l’accès caisse.');
        return;
      }
      if (!/^\d{4}$/.test(managerPin)) {
        setError('Le code PIN doit comporter exactement 4 chiffres.');
        return;
      }
      if (managerPin !== managerPinConfirm) {
        setError('Les deux codes PIN ne correspondent pas.');
        return;
      }
    }

    if (step < 3) {
      setStep(step + 1);
      return;
    }

    const cleanName = name.trim();
    onFinish({
      restaurantPatch: {
        name: cleanName,
        tagline: tagline.trim(),
        logoText: buildRestaurantInitials(cleanName),
        phone: phone.trim(),
        address: address.trim(),
        primaryColor,
        heroImageUrl: restaurant.heroImageUrl || HERO_SHOWCASE_IMAGE,
        deliveryFee: Math.max(0, parseInt(deliveryFee, 10) || 0),
        deliveryEstimatedMinutes: Math.max(5, parseInt(deliveryMinutes, 10) || 35),
        orangeMoneyNumber: omNumber.trim(),
        orangeMoneyMerchantCode: omNumber.replace(/\D/g, ''),
        ussdTemplate: ussdTemplate.trim() || '*144*10*NUMERO*MONTANT#',
        whatsappOwnerNumber: waNumber.trim(),
        onboardingCompleted: true,
      },
      starterDishes,
      manager: needsManager ? { name: managerName.trim(), pin: managerPin } : undefined,
    });
  };

  const previewInitials = buildRestaurantInitials(name);

  return (
    <div className=" grid min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)] lg:grid-cols-12 dark:text-[var(--text-primary)]">
      {/* Colonne gauche Obsidian : Configuration Terminal Caisse Pro */}
      <aside className=" relative hidden overflow-hidden border-r border-[var(--border-subtle)] bg-[var(--surface-canvas)] lg:sticky lg:top-0 lg:col-span-5 lg:flex lg:h-screen lg:flex-col lg:justify-between">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full opacity-20 blur-3xl"
          style={{ backgroundColor: primaryColor }}
        />

        <div className="relative z-10 p-8 xl:p-10">
          <div className="inline-flex items-center gap-2 text-slate-300">
            <Sparkles className="h-4 w-4" aria-hidden="true" style={{ color: primaryColor }} />
            <span className="font-mono-num text-[14px] font-semibold uppercase tracking-[0.16em]">
              Innova Group · Caisse Pro
            </span>
          </div>
          <h1 className="mt-5 max-w-sm text-3xl font-extrabold leading-[1.12] tracking-tight text-white xl:text-4xl">
            Configurez votre poste d’encaissement en 4 étapes.
          </h1>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-[var(--text-secondary)]">
            Démarrage propre à zéro donnée fictive. Personnalisez votre enseigne, votre carte et vos accès équipe — la boutique client PWA reste séparée.
          </p>

          <div className="mt-8 space-y-2.5 text-[14px] text-slate-300">
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: primaryColor }} />
              <span>Caisse PC (.exe) et accès équipe protégés par PIN</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: primaryColor }} />
              <span>Fonctionnement 100 % hors ligne + sync Firebase</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: primaryColor }} />
              <span>Boutique client PWA dédiée sans accès à la caisse</span>
            </div>
          </div>
        </div>

        {/* Aperçu en direct du terminal caisse */}
        <div className="relative z-10 p-8 xl:p-10">
          <motion.div
            layout
            className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <span className="font-mono-num text-[14px] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                Aperçu Poste Caisse
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono-num text-[14px] font-bold text-emerald-300">
                Hors ligne prêt
              </span>
            </div>
            <div className="mt-4 flex items-center gap-3.5">
              <motion.div
                layout
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base font-extrabold text-white shadow-lg"
                style={{ backgroundColor: primaryColor }}
              >
                {previewInitials}
              </motion.div>
              <div className="min-w-0">
                <p className="truncate text-lg font-bold text-white">
                  {name.trim() || 'Innova Group'}
                </p>
                <p className="truncate font-mono-num text-[14px] text-[var(--text-secondary)]">
                  {address.trim() || 'Adresse ou quartier'} · {starterDishes.length + productCount} plat
                  {starterDishes.length + productCount > 1 ? 's' : ''}
                </p>
              </div>
            </div>

            {starterDishes.length > 0 && (
              <div className="mt-4 grid grid-cols-3 gap-2">
                {starterDishes.slice(0, 3).map((d) => (
                  <div
                    key={d.id}
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)]"
                  >
                    {d.imageUrl && (
                      <img
                        src={d.imageUrl}
                        alt={d.name}
                        className="h-14 w-full object-cover"
                      />
                    )}
                    <div className="p-1.5">
                      <p className="truncate text-[14px] font-semibold text-white">{d.name}</p>
                      <p className="font-mono-num text-[14px] text-[var(--text-secondary)]">
                        {formatFcfa(d.price)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </div>
      </aside>

      {/* Colonne droite : Assistant interactif en 4 étapes */}
      <main className="flex flex-col justify-between px-4 py-6 sm:px-8 lg:col-span-7 lg:px-14 lg:py-10">
        <div className="mx-auto w-full max-w-xl">
          {/* En-tête mobile sombre */}
          <div className=" mb-6 flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--text-primary)] p-4 text-white lg:hidden">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white"
              style={{ backgroundColor: primaryColor }}
            >
              {previewInitials}
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-bold">
                {name.trim() || 'Innova Group'}
              </p>
              <p className="font-mono-num text-[14px] text-[var(--text-secondary)]">
                Caisse Pro · Configuration 4 étapes
              </p>
            </div>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] ">
                {needsManager ? 'Créer votre espace caisse' : 'Assistant de configuration'}
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)] dark:text-[var(--text-secondary)]">
                Étape {step + 1} sur 4 · modifiable à tout moment dans les réglages.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="min-h-[42px] rounded-xl border border-[var(--border-subtle)] bg-white px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)] dark:border-[var(--border-subtle)] dark:bg-[var(--surface-muted)] "
                >
                  Fermer
                </button>
              )}
              {onSwitchToClient && !onCancel && (
                <button
                  type="button"
                  onClick={onSwitchToClient}
                  className="min-h-[42px] rounded-xl border border-[var(--border-subtle)] bg-white px-3.5 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)] whitespace-nowrap dark:border-[var(--border-subtle)] dark:bg-[var(--surface-muted)] "
                >
                  Aperçu client
                </button>
              )}
            </div>
          </div>

          {/* Barre d'étapes animée avec layoutId */}
          <div className="mt-6 grid grid-cols-4 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-white p-1.5 shadow-card dark:border-[var(--border-subtle)] bg-[var(--surface-card)]">
            {steps.map((s, idx) => {
              const Icon = s.icon;
              const active = idx === step;
              const done = idx < step;
              return (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => idx <= step && setStep(idx)}
                  className={`relative flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-2 text-[14px] font-semibold transition-colors ${
                    active
                      ? 'text-white'
                      : done
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[var(--text-secondary)] dark:text-[var(--text-secondary)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="wizard-step-bar"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl"
                      style={{ backgroundColor: primaryColor }}
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5 truncate">
                    {done ? (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{s.label}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Formulaire animé par étape */}
          <div className="mt-6 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-white p-6 shadow-card sm:p-7 bg-[var(--surface-card)]">
            <AnimatePresence mode="wait">
              {error && (
                <motion.div
                  key="wizard-error"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="mb-4"
                >
                  <InlineAlert tone="danger" title={error} />
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence mode="wait">
              {step === 0 && (
                <motion.div
                  key="step-0"
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.22 }}
                  className="space-y-4"
                >
                  <div>
                    <h3 className="text-lg font-bold text-[var(--text-primary)]">
                      1. Identité du restaurant
                    </h3>
                    <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
                      Ces informations apparaîtront sur vos tickets et sur l’application client.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="wiz-name"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      Nom du restaurant
                    </label>
                    <input
                      id="wiz-name"
                      type="text"
                      placeholder="Ex. Le Grill d’Ouaga"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-base text-[var(--text-primary)] transition focus:border-[#E8590C] focus:outline-none dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wiz-tagline"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      Phrase d’accroche (facultatif)
                    </label>
                    <input
                      id="wiz-tagline"
                      type="text"
                      placeholder="Ex. Burgers smash, poulet braisé et bissap frais"
                      value={tagline}
                      onChange={(e) => setTagline(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm text-[var(--text-primary)] transition focus:border-[#E8590C] focus:outline-none dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wiz-phone"
                        className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Téléphone
                      </label>
                      <input
                        id="wiz-phone"
                        type="text"
                        placeholder="Ex. 70 00 00 00"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-address"
                        className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Adresse / Quartier
                      </label>
                      <input
                        id="wiz-address"
                        type="text"
                        placeholder="Ex. Ouaga 2000"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                      Couleur signature
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {COLOR_SWATCHES.map((swatch) => {
                        const selected = primaryColor.toLowerCase() === swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.hex}
                            type="button"
                            onClick={() => setPrimaryColor(swatch.hex)}
                            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3 text-[14px] font-semibold transition ${
                              selected
                                ? 'border-[var(--text-primary)] bg-[var(--surface-canvas)] text-[var(--text-primary)] dark:border-white dark:bg-[var(--surface-muted)] dark:text-white'
                                : 'border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:border-[var(--border-subtle)] bg-[var(--surface-card)] dark:text-[var(--text-secondary)]'
                            }`}
                          >
                            <span
                              className="h-4 w-4 rounded-full"
                              style={{ backgroundColor: swatch.hex }}
                            />
                            <span>{swatch.label}</span>
                          </button>
                        );
                      })}
                      <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-white px-2.5 text-[14px] font-semibold text-[var(--text-secondary)] bg-[var(--surface-card)] dark:text-[var(--text-secondary)]">
                        <input
                          type="color"
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent"
                        />
                        <span>Libre</span>
                      </label>
                    </div>
                  </div>
                </motion.div>
              )}

              {step === 1 && (
                <motion.div
                  key="step-1"
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.22 }}
                  className="space-y-4"
                >
                  <div>
                    <h3 className="text-lg font-bold text-[var(--text-primary)]">
                      2. Premiers plats (facultatif)
                    </h3>
                    <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
                      Ajoutez vos premiers plats avec photo dès maintenant, ou passez directement à l’étape suivante.
                    </p>
                  </div>

                  {/* Sélecteur de photo studio ou upload */}
                  <div>
                    <span className="mb-2 block text-[14px] font-semibold text-[var(--text-primary)]">
                      Photo du plat
                    </span>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {STUDIO_DISH_IMAGES.map((preset) => {
                        const selected = dishImageUrl === preset.url;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setDishImageUrl(preset.url);
                              setDishIconKey(preset.iconKey);
                              setDishTone(preset.accentTone);
                            }}
                            className={`group relative overflow-hidden rounded-xl border-2 transition ${
                              selected
                                ? 'scale-[1.03]'
                                : 'border-transparent opacity-80 hover:opacity-100'
                            }`}
                            style={selected ? { borderColor: primaryColor } : undefined}
                            title={preset.label}
                          >
                            <img
                              src={preset.url}
                              alt={preset.label}
                              className="h-14 w-full object-cover"
                            />
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingPhoto}
                        className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[14px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--text-primary)] hover:text-[var(--text-primary)] dark:border-[#554A3C] dark:bg-[var(--surface-muted)] dark:text-[var(--text-secondary)]"
                      >
                        <ImagePlus className="h-4 w-4" aria-hidden="true" />
                        <span>{uploadingPhoto ? '...' : 'Importer'}</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handlePhotoUpload}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wiz-dish-name"
                        className="mb-1 block text-[14px] font-medium text-[var(--text-primary)]"
                      >
                        Nom du plat
                      </label>
                      <input
                        id="wiz-dish-name"
                        type="text"
                        placeholder="Ex. Smash Burger Maison"
                        value={dishName}
                        onChange={(e) => setDishName(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-dish-cat"
                        className="mb-1 block text-[14px] font-medium text-[var(--text-primary)]"
                      >
                        Catégorie
                      </label>
                      <input
                        id="wiz-dish-cat"
                        type="text"
                        placeholder="Ex. Burgers"
                        value={dishCategory}
                        onChange={(e) => setDishCategory(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-dish-price"
                        className="mb-1 block text-[14px] font-medium text-[var(--text-primary)]"
                      >
                        Prix (FCFA)
                      </label>
                      <input
                        id="wiz-dish-price"
                        type="number"
                        min={100}
                        step={50}
                        value={dishPrice}
                        onChange={(e) => setDishPrice(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-dish-prep"
                        className="mb-1 block text-[14px] font-medium text-[var(--text-primary)]"
                      >
                        Préparation (min)
                      </label>
                      <input
                        id="wiz-dish-prep"
                        type="number"
                        min={1}
                        value={dishPrep}
                        onChange={(e) => setDishPrep(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddStarterDish}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--text-primary)] bg-[var(--text-primary)] px-4 text-sm font-semibold text-white transition active:scale-[0.99] dark:border-[var(--surface-canvas)] dark:text-[var(--text-primary)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Ajouter ce plat à la carte</span>
                  </button>

                  {starterDishes.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <AnimatePresence>
                        {starterDishes.map((d) => (
                          <motion.div
                            key={d.id}
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="flex items-center justify-between gap-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2.5 dark:bg-[var(--surface-muted)]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              {d.imageUrl && (
                                <img
                                  src={d.imageUrl}
                                  alt={d.name}
                                  className="h-11 w-14 shrink-0 rounded-lg object-cover"
                                />
                              )}
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                  {d.name}
                                </p>
                                <p className="text-[14px] text-[var(--text-secondary)]">
                                  {d.categoryName} ·{' '}
                                  <span className="font-mono-num font-semibold">
                                    {formatFcfa(d.price)}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={`Retirer ${d.name}`}
                              onClick={() =>
                                setStarterDishes((prev) => prev.filter((item) => item.id !== d.id))
                              }
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-[14px] font-semibold text-[#B42323] hover:bg-[#E03131]/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Retirer</span>
                            </button>
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </div>
                  )}
                </motion.div>
              )}

              {step === 2 && (
                <motion.div
                  key="step-2"
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.22 }}
                  className="space-y-4"
                >
                  <div>
                    <h3 className="text-lg font-bold text-[var(--text-primary)]">
                      3. Paiements Orange Money & livraison
                    </h3>
                    <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
                      Laissez vide si vous encaissez uniquement en espèces au démarrage.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="wiz-om"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      Numéro de réception Orange Money
                    </label>
                    <input
                      id="wiz-om"
                      type="text"
                      placeholder="Ex. 76 00 11 22"
                      value={omNumber}
                      onChange={(e) => setOmNumber(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-base text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wiz-ussd"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      Modèle USSD (modifiable à tout moment)
                    </label>
                    <input
                      id="wiz-ussd"
                      type="text"
                      value={ussdTemplate}
                      onChange={(e) => setUssdTemplate(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wiz-fee"
                        className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Frais de livraison (FCFA)
                      </label>
                      <input
                        id="wiz-fee"
                        type="number"
                        min={0}
                        step={100}
                        value={deliveryFee}
                        onChange={(e) => setDeliveryFee(e.target.value)}
                        className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-mins"
                        className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Délai livraison estimé (min)
                      </label>
                      <input
                        id="wiz-mins"
                        type="number"
                        min={5}
                        value={deliveryMinutes}
                        onChange={(e) => setDeliveryMinutes(e.target.value)}
                        className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="wiz-wa"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      Numéro WhatsApp du propriétaire (résumé du soir)
                    </label>
                    <input
                      id="wiz-wa"
                      type="text"
                      placeholder="Ex. 22670000000"
                      value={waNumber}
                      onChange={(e) => setWaNumber(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-sm text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                    />
                  </div>
                </motion.div>
              )}

              {step === 3 && (
                <motion.div
                  key="step-3"
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.22 }}
                  className="space-y-4"
                >
                  {needsManager ? (
                    <>
                      <div className="flex items-start gap-3">
                        <div
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
                          style={{ backgroundColor: primaryColor }}
                        >
                          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                          <h3 className="text-lg font-bold text-[var(--text-primary)]">
                            4. Créez votre compte gérant
                          </h3>
                          <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
                            Ce code PIN à 4 chiffres protège vos réglages, vos prix et vos rapports.
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="wiz-mgr-name"
                          className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                        >
                          Nom complet du gérant
                        </label>
                        <input
                          id="wiz-mgr-name"
                          type="text"
                          placeholder="Ex. Moussa Sawadogo"
                          value={managerName}
                          onChange={(e) => setManagerName(e.target.value)}
                          className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-base text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                        />
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="wiz-mgr-pin"
                            className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                          >
                            Code PIN (4 chiffres)
                          </label>
                          <input
                            id="wiz-mgr-pin"
                            type="password"
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="••••"
                            value={managerPin}
                            onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                            className="min-h-[52px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-center font-mono-num text-xl font-bold tracking-[0.4em] text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="wiz-mgr-pin-confirm"
                            className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                          >
                            Confirmer le PIN
                          </label>
                          <input
                            id="wiz-mgr-pin-confirm"
                            type="password"
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="••••"
                            value={managerPinConfirm}
                            onChange={(e) =>
                              setManagerPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))
                            }
                            className="min-h-[52px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-center font-mono-num text-xl font-bold tracking-[0.4em] text-[var(--text-primary)] dark:bg-[var(--surface-muted)] dark:text-[var(--text-primary)]"
                          />
                        </div>
                      </div>
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        Vous pourrez ajouter vos caissiers et autres comptes ensuite dans Réglages &gt; Utilisateurs.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="text-lg font-bold text-[var(--text-primary)]">
                        4. Équipe et accès PIN
                      </h3>
                      <p className="text-sm text-[var(--text-secondary)]">
                        {users.filter((u) => u.active).length} compte(s) actif(s) configuré(s). Gérez vos accès depuis Réglages &gt; Utilisateurs.
                      </p>
                      <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] dark:divide-[var(--border-subtle)] ">
                        {users.map((u) => (
                          <div key={u.id} className="flex items-center justify-between px-4 py-3 text-sm">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {u.name}
                            </span>
                            <span className="text-[var(--text-secondary)]">{u.role}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mt-7 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-5 ">
              <button
                type="button"
                disabled={step === 0}
                onClick={() => {
                  setError(null);
                  setStep((s) => Math.max(0, s - 1));
                }}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-white px-4 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--border-subtle)] disabled:opacity-40 bg-[var(--surface-card)] dark:text-[var(--text-primary)]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Précédent</span>
              </button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={handleNext}
                className="inline-flex min-h-[54px] items-center gap-2 rounded-xl px-6 text-sm font-bold text-white shadow-md transition"
                style={{ backgroundColor: primaryColor }}
              >
                <span>
                  {step === 3
                    ? 'Ouvrir ma caisse'
                    : step === 1 && starterDishes.length === 0
                    ? 'Passer pour plus tard'
                    : 'Continuer'}
                </span>
                {step === 3 ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                )}
              </motion.button>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 px-1 text-[14px] text-[var(--text-secondary)]">
            <span>Innova Group · Conçu par Sawadogo Ange Stéphane</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setLegalTab('privacy');
                  setLegalOpen(true);
                }}
                className="font-semibold underline hover:text-[var(--text-primary)] dark:hover:text-[var(--text-primary)]"
              >
                Confidentialité
              </button>
              <button
                type="button"
                onClick={() => {
                  setLegalTab('terms');
                  setLegalOpen(true);
                }}
                className="font-semibold underline hover:text-[var(--text-primary)] dark:hover:text-[var(--text-primary)]"
              >
                Mentions légales
              </button>
            </div>
          </div>
        </div>
      </main>

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={name.trim() || undefined}
        restaurantPhone={phone.trim() || undefined}
        primaryColor={primaryColor}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
