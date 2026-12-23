import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Delete } from 'lucide-react';
import {
  createEmptyPinLockout,
  isPinLockedOut,
  PIN_MAX_FAILED_ATTEMPTS,
  registerFailedPinAttempt,
  verifyStaffPinSecure,
  type PinLockoutState,
} from '../core/auth';
import { buildRestaurantInitials } from '../core/orders';
import type { RestaurantConfig, StaffUser } from '../core/types';
import { InlineAlert } from '../components/StatusLabel';
import { LegalPrivacyModal, type LegalTab } from '../components/LegalPrivacyModal';

const LOCKOUT_STORAGE_KEY = 'innova_pin_lockout_v1';

function loadLockoutState(): PinLockoutState {
  try {
    const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY);
    if (!raw) return createEmptyPinLockout();
    const parsed = JSON.parse(raw) as PinLockoutState;
    if (typeof parsed.failedAttempts === 'number') {
      return {
        failedAttempts: parsed.failedAttempts,
        lockedUntilMs: typeof parsed.lockedUntilMs === 'number' ? parsed.lockedUntilMs : null,
      };
    }
  } catch {
    // ignore storage errors
  }
  return createEmptyPinLockout();
}

function saveLockoutState(state: PinLockoutState): void {
  try {
    localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

interface PosLoginScreenProps {
  restaurant: RestaurantConfig;
  users: StaffUser[];
  inactivityLocked?: boolean;
  onMigratePinHash?: (userId: string, newHash: string) => void;
  onLogin: (user: StaffUser) => void;
  onSwitchToClient: () => void;
}

export const PosLoginScreen: React.FC<PosLoginScreenProps> = ({
  restaurant,
  users,
  inactivityLocked = false,
  onMigratePinHash,
  onLogin,
}) => {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');
  const [lockout, setLockout] = useState<PinLockoutState>(() => loadLockoutState());
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const lockCheck = isPinLockedOut(lockout, nowMs);

  const attemptLogin = async (candidate: string) => {
    const currentCheck = isPinLockedOut(lockout, Date.now());
    if (currentCheck.locked) {
      setPin('');
      setErrorMsg(
        `Trop d’essais. Réessayez dans ${Math.max(1, Math.ceil(currentCheck.remainingMs / 1000))} s.`
      );
      return;
    }

    setVerifying(true);
    try {
      const res = await verifyStaffPinSecure(users, candidate, restaurant.restaurant_id);
      if (res.ok) {
        const cleared = createEmptyPinLockout();
        setLockout(cleared);
        saveLockoutState(cleared);
        setErrorMsg(null);
        setPin('');
        if (res.migratedPinHash && onMigratePinHash) {
          onMigratePinHash(res.user.id, res.migratedPinHash);
        }
        onLogin(res.migratedPinHash ? { ...res.user, pinHash: res.migratedPinHash } : res.user);
        return;
      }

      if (res.reason === 'inactive') {
        setErrorMsg('Compte désactivé.');
      } else {
        const nextLock = registerFailedPinAttempt(lockout, Date.now());
        setLockout(nextLock);
        saveLockoutState(nextLock);
        const afterCheck = isPinLockedOut(nextLock, Date.now());
        if (afterCheck.locked) {
          setErrorMsg(
            `Bloqué 5 min après ${PIN_MAX_FAILED_ATTEMPTS} essais incorrects.`
          );
        } else {
          const left = Math.max(0, PIN_MAX_FAILED_ATTEMPTS - nextLock.failedAttempts);
          setErrorMsg(`PIN incorrect (${left} essai${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}).`);
        }
      }
      setShakeKey((k) => k + 1);
      setPin('');
    } finally {
      setVerifying(false);
    }
  };

  const pushDigit = (digit: string) => {
    if (verifying || lockCheck.locked) return;
    setPin((prev) => {
      if (prev.length >= 4) return prev;
      setErrorMsg(null);
      const next = prev + digit;
      if (next.length === 4) {
        window.setTimeout(() => {
          void attemptLogin(next);
        }, 70);
      }
      return next;
    });
  };

  const backspace = () => {
    if (verifying) return;
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  };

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
  }, [legalOpen, users, restaurant.restaurant_id, verifying, lockout, nowMs]);

  const brand = restaurant.primaryColor || 'var(--brand)';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-canvas)] px-4 py-10 text-[var(--text-primary)]">
      {/* 8.9 — Connexion : nom du restaurant, pavé de 4 chiffres, rien d'autre */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-sm rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-card sm:p-8"
      >
        <div className="flex flex-col items-center text-center">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-[12px] text-[18px] font-extrabold text-white shadow-sm"
            style={{ backgroundColor: brand }}
          >
            {restaurant.logoText || buildRestaurantInitials(restaurant.name)}
          </div>
          <h1 className="mt-3 text-[24px] font-extrabold leading-tight text-[var(--text-primary)]">
            {restaurant.name}
          </h1>
        </div>

        {inactivityLocked && (
          <div className="mt-4">
            <InlineAlert tone="warning" title="Session verrouillée" />
          </div>
        )}

        {lockCheck.locked && (
          <div className="mt-4">
            <InlineAlert
              tone="danger"
              title={`Bloqué (${Math.max(1, Math.ceil(lockCheck.remainingMs / 1000))} s)`}
            />
          </div>
        )}

        <div className="mt-6 flex flex-col items-center">
          <motion.div
            key={shakeKey}
            initial={shakeKey > 0 ? { x: 0 } : false}
            animate={shakeKey > 0 ? { x: [0, -10, 10, -6, 6, 0] } : undefined}
            transition={{ duration: 0.3 }}
            className="flex items-center gap-5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-8 py-4"
            aria-label={`Code PIN : ${pin.length} sur 4 chiffres`}
          >
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < pin.length;
              return (
                <span
                  key={idx}
                  className={`h-4 w-4 rounded-full border-2 transition-transform ${
                    filled ? 'scale-110 border-transparent' : 'border-[var(--text-secondary)]/50 bg-transparent'
                  }`}
                  style={filled ? { backgroundColor: brand } : undefined}
                />
              );
            })}
          </motion.div>

          {errorMsg && !lockCheck.locked && (
            <div className="mt-4 w-full">
              <InlineAlert tone="danger" title={errorMsg} />
            </div>
          )}

          <div className="mt-6 grid w-full grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <motion.button
                key={d}
                type="button"
                disabled={verifying || lockCheck.locked}
                whileTap={{ scale: 0.94 }}
                onClick={() => pushDigit(d)}
                className="flex min-h-[64px] items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] font-mono-num text-[24px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:opacity-45"
              >
                {d}
              </motion.button>
            ))}
            <button
              type="button"
              disabled={verifying}
              onClick={() => {
                setPin('');
                setErrorMsg(null);
              }}
              className="flex min-h-[64px] items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Effacer
            </button>
            <motion.button
              type="button"
              disabled={verifying || lockCheck.locked}
              whileTap={{ scale: 0.94 }}
              onClick={() => pushDigit('0')}
              className="flex min-h-[64px] items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] font-mono-num text-[24px] font-bold text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:opacity-45"
            >
              0
            </motion.button>
            <button
              type="button"
              disabled={verifying}
              onClick={backspace}
              aria-label="Supprimer le dernier chiffre"
              className="flex min-h-[64px] items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Delete className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.div>

      <div className="mt-6 flex items-center gap-4 text-[14px] text-[var(--text-secondary)]">
        <button
          type="button"
          onClick={() => {
            setLegalTab('privacy');
            setLegalOpen(true);
          }}
          className="underline hover:text-[var(--text-primary)]"
        >
          Confidentialité
        </button>
        <button
          type="button"
          onClick={() => {
            setLegalTab('terms');
            setLegalOpen(true);
          }}
          className="underline hover:text-[var(--text-primary)]"
        >
          Mentions légales
        </button>
      </div>

      <LegalPrivacyModal
        open={legalOpen}
        initialTab={legalTab}
        restaurantName={restaurant.name}
        restaurantPhone={restaurant.phone}
        primaryColor={restaurant.primaryColor || '#E8590C'}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
};
