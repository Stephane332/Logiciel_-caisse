import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Delete,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import { verifyStaffPin } from '../core/auth';
import { buildRestaurantInitials } from '../core/orders';
import type { RestaurantConfig, StaffUser } from '../core/types';
import { InlineAlert } from '../components/StatusLabel';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';

interface PosLoginScreenProps {
  restaurant: RestaurantConfig;
  users: StaffUser[];
  inactivityLocked?: boolean;
  onLogin: (user: StaffUser) => void;
  onSwitchToClient: () => void;
}

export const PosLoginScreen: React.FC<PosLoginScreenProps> = ({
  restaurant,
  users,
  inactivityLocked = false,
  onLogin,
  onSwitchToClient,
}) => {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const attemptLogin = (candidate: string) => {
    const res = verifyStaffPin(users, candidate, restaurant.restaurant_id);
    if (res.ok) {
      setErrorMsg(null);
      setPin('');
      onLogin(res.user);
      return;
    }
    if (res.reason === 'inactive') {
      setErrorMsg('Ce compte est désactivé. Demandez au gérant de le réactiver.');
    } else {
      setErrorMsg('Code PIN incorrect. Vérifiez vos 4 chiffres et réessayez.');
    }
    setShakeKey((k) => k + 1);
    setPin('');
  };

  const pushDigit = (digit: string) => {
    setPin((prev) => {
      if (prev.length >= 4) return prev;
      setErrorMsg(null);
      const next = prev + digit;
      if (next.length === 4) {
        window.setTimeout(() => attemptLogin(next), 90);
      }
      return next;
    });
  };

  const backspace = () => {
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  };

  // Support clavier physique sur PC Windows (.exe)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (legalOpen) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setPin('');
        setErrorMsg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legalOpen, users, restaurant.restaurant_id]);

  const brand = restaurant.primaryColor || '#E8590C';
  const activeCount = users.filter((u) => u.active).length;
  const timeStr = now.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const dateStr = now.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="pos-grid-bg relative grid min-h-screen overflow-hidden bg-[#0B1120] text-slate-100 lg:grid-cols-12">
      {/* Halo subtil aux couleurs de la marque */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-32 -top-32 h-[420px] w-[420px] rounded-full opacity-20 blur-3xl"
        style={{ backgroundColor: brand }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 right-0 h-[360px] w-[360px] rounded-full bg-slate-700 opacity-20 blur-3xl"
      />

      {/* Colonne gauche : Identité Terminal Caisse Pro (distincte de la vitrine client) */}
      <section className="relative z-10 hidden flex-col justify-between border-r border-slate-800/80 p-10 lg:col-span-6 lg:flex xl:p-14">
        <div className="flex items-center gap-3.5">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-xl text-base font-extrabold text-white shadow-lg"
            style={{ backgroundColor: brand }}
          >
            {restaurant.logoText || buildRestaurantInitials(restaurant.name)}
          </div>
          <div>
            <p className="text-lg font-extrabold tracking-tight text-white">{restaurant.name}</p>
            <p className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
              Innova Group · Terminal Caisse Pro
            </p>
          </div>
        </div>

        <div className="my-auto max-w-md py-12">
          <p className="font-mono-num text-5xl font-bold tracking-tight text-white xl:text-6xl">
            {timeStr}
          </p>
          <p className="mt-2 text-sm font-medium capitalize text-slate-400">{dateStr}</p>

          <div className="mt-10 space-y-3 border-t border-slate-800 pt-7">
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900">
                <Monitor className="h-4 w-4 text-slate-200" aria-hidden="true" />
              </span>
              <span>
                Poste {restaurant.activeWriterDevice} · {activeCount} opérateur
                {activeCount > 1 ? 's' : ''} actif{activeCount > 1 ? 's' : ''}
              </span>
            </div>
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900">
                <WifiOff className="h-4 w-4 text-slate-200" aria-hidden="true" />
              </span>
              <span>Continuité d’encaissement garantie même hors ligne</span>
            </div>
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900">
                <ShieldCheck className="h-4 w-4 text-slate-200" aria-hidden="true" />
              </span>
              <span>Espace équipe isolé de l’application client PWA</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          {restaurant.address || 'Ouagadougou, Burkina Faso'} · Horaires{' '}
          {restaurant.openingHoursLabel || '11h00 – 23h00'}
        </p>
      </section>

      {/* Colonne droite : Pavé PIN tactile + clavier physique */}
      <section className="relative z-10 flex flex-col items-center justify-center px-4 py-10 sm:px-8 lg:col-span-6">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827]/95 p-6 shadow-2xl backdrop-blur-xl sm:p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white shadow-sm"
                style={{ backgroundColor: brand }}
              >
                {restaurant.logoText || buildRestaurantInitials(restaurant.name)}
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-lg font-extrabold tracking-tight text-white">
                  {restaurant.name}
                </h1>
                <p className="flex items-center gap-1.5 text-xs text-slate-400">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Connexion opérateur · PIN 4 chiffres</span>
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 font-mono-num text-[11px] font-bold text-slate-200 lg:hidden">
              {timeStr.slice(0, 5)}
            </span>
          </div>

          {inactivityLocked && (
            <div className="mt-4">
              <InlineAlert
                tone="warning"
                title="Session verrouillée"
                description="Déconnexion automatique après 5 minutes d’inactivité."
              />
            </div>
          )}

          <div className="mt-8 flex flex-col items-center">
            <motion.div
              key={shakeKey}
              initial={shakeKey > 0 ? { x: 0 } : false}
              animate={shakeKey > 0 ? { x: [0, -10, 10, -7, 7, 0] } : undefined}
              transition={{ duration: 0.36 }}
              className="flex items-center gap-4 rounded-xl border border-slate-800 bg-[#0B1120] px-7 py-4"
              aria-label={`Code PIN saisi : ${pin.length} sur 4 chiffres`}
            >
              {[0, 1, 2, 3].map((idx) => {
                const filled = idx < pin.length;
                return (
                  <motion.div
                    key={idx}
                    animate={{ scale: filled ? 1.2 : 1 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                    className={`h-3.5 w-3.5 rounded-full border-2 ${
                      filled ? 'border-transparent' : 'border-slate-600 bg-transparent'
                    }`}
                    style={filled ? { backgroundColor: brand } : undefined}
                  />
                );
              })}
            </motion.div>

            {errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-4 w-full"
              >
                <InlineAlert tone="danger" title={errorMsg} />
              </motion.div>
            )}

            <div className="mt-6 grid w-full grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <motion.button
                  key={d}
                  type="button"
                  whileTap={{ scale: 0.93 }}
                  onClick={() => pushDigit(d)}
                  className="flex min-h-[60px] items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/75 font-mono-num text-xl font-bold text-white transition-colors hover:bg-slate-700/90"
                >
                  {d}
                </motion.button>
              ))}
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => {
                  setPin('');
                  setErrorMsg(null);
                }}
                className="flex min-h-[60px] items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
              >
                Effacer
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.93 }}
                onClick={() => pushDigit('0')}
                className="flex min-h-[60px] items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/75 font-mono-num text-xl font-bold text-white transition-colors hover:bg-slate-700/90"
              >
                0
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={backspace}
                aria-label="Supprimer le dernier chiffre"
                className="flex min-h-[60px] items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-900 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
              >
                <Delete className="h-4 w-4" aria-hidden="true" />
                <span>Retour</span>
              </motion.button>
            </div>
            <p className="mt-3 text-[11px] text-slate-500">
              Astuce : vous pouvez aussi saisir votre PIN au clavier numérique.
            </p>
          </div>

          <button
            type="button"
            onClick={onSwitchToClient}
            className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-[#0B1120] px-4 text-xs font-semibold text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Prévisualiser la boutique client (PWA)</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4 text-[11px] text-slate-400">
            <span>Conçu par Sawadogo Ange Stéphane</span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setLegalTab('privacy');
                  setLegalOpen(true);
                }}
                className="font-semibold underline hover:text-white"
              >
                Confidentialité
              </button>
              <button
                type="button"
                onClick={() => {
                  setLegalTab('terms');
                  setLegalOpen(true);
                }}
                className="font-semibold underline hover:text-white"
              >
                Mentions
              </button>
            </div>
          </div>
        </motion.div>
      </section>

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={restaurant.name}
        restaurantPhone={restaurant.phone}
        primaryColor={brand}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
