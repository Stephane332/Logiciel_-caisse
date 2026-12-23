import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, FileText, Lock, Mail, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'privacy' | 'terms';

interface LegalPrivacyModalProps {
  open: boolean;
  initialTab?: LegalTab;
  restaurantName?: string;
  restaurantPhone?: string;
  primaryColor?: string;
  onClose: () => void;
}

export const LegalPrivacyModal: React.FC<LegalPrivacyModalProps> = ({
  open,
  initialTab = 'privacy',
  restaurantName,
  restaurantPhone,
  primaryColor = '#E8590C',
  onClose,
}) => {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl"
          >
            {/* En-tête */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="legal-modal-title"
                    className="truncate text-[18px] font-extrabold text-[var(--text-primary)]"
                  >
                    Informations légales
                  </h2>
                  <p className="truncate text-[14px] text-[var(--text-secondary)]">
                    {restaurantName || 'Innova Group'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Onglets lisibles sur mobile 390px */}
            <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 py-2.5 sm:px-6">
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
                {(
                  [
                    { id: 'privacy', label: 'Confidentialité', icon: Lock },
                    { id: 'terms', label: 'Mentions légales', icon: FileText },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTab(id)}
                      className={`relative flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-[14px] font-bold whitespace-nowrap transition-colors ${
                        active
                          ? 'text-white'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="legal-tab-pill"
                          transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                          className="absolute inset-0 rounded-lg"
                          style={{ backgroundColor: primaryColor }}
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-1.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Contenu défilable */}
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-[14px] leading-relaxed text-[var(--text-primary)] sm:px-6">
              <AnimatePresence mode="wait">
                {tab === 'privacy' ? (
                  <motion.div
                    key="tab-privacy"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-4"
                  >
                    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                      <p className="text-[14px] font-bold text-[var(--text-primary)]">
                        Respect de votre vie privée
                      </p>
                      <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                        Établissement : <strong className="text-[var(--text-primary)]">{restaurantName || 'Innova Group'}</strong>
                        {restaurantPhone ? ` · Tél. : ${restaurantPhone}` : ''}
                      </p>
                    </section>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        1. Informations demandées
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Pour préparer et suivre votre commande, seules les informations strictement nécessaires sont demandées : votre nom, votre numéro de téléphone et, en cas de livraison, votre indication de lieu.
                      </p>
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        2. Utilisation de vos coordonnées
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Vos coordonnées servent uniquement à confirmer votre commande, vous prévenir lorsqu’elle est prête et gérer vos éventuels avoirs auprès de ce restaurant. Elles ne sont jamais vendues ni utilisées pour de la publicité.
                      </p>
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        3. Sécurité des paiements Orange Money
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Votre code secret Orange Money n’est jamais demandé ni conservé. Le paiement se fait directement depuis votre téléphone et seule la référence de confirmation est enregistrée par le restaurant.
                      </p>
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        4. Vos droits
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Conformément à la réglementation en vigueur au Burkina Faso (loi n° 001-2021/AN), vous pouvez effacer vos coordonnées à tout moment depuis l’onglet « Mes commandes » ou contacter le restaurant.
                      </p>
                    </div>

                    <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-success)]/35 bg-[var(--status-success)]/10 p-3.5 text-[14px] text-[var(--status-success)]">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        Aucune publicité ciblée, aucune revente de vos informations.
                      </span>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="tab-terms"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-4"
                  >
                    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
                      <p className="text-[14px] font-bold text-[var(--text-primary)]">
                        {restaurantName || 'Innova Group'}
                      </p>
                      <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                        Service de commande et de retrait{restaurantPhone ? ` · Tél. : ${restaurantPhone}` : ''}.
                      </p>
                    </section>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        1. Commandes et disponibilité
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Les plats, prix et disponibilités sont affichés tels que proposés par le restaurant. Les prix indiqués sont en francs CFA (FCFA).
                      </p>
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        2. Retrait, retards et avoirs
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Pour une commande à emporter, les plats sont réservés pendant le délai affiché lors de la validation. Sans retrait dans ce délai, une commande déjà payée est annulée et son montant reste disponible en avoir pour une prochaine commande dans ce restaurant (aucun remboursement en espèces).
                      </p>
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                        3. Justificatifs de paiement
                      </h3>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Les tickets remis par l’établissement sont des justificatifs internes de commande et de paiement.
                      </p>
                    </div>

                    <div className="border-t border-[var(--border-subtle)] pt-4">
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        Solution éditée par{' '}
                        <strong className="text-[var(--text-primary)]">Innova Group</strong> — Sawadogo Ange Stéphane, Ouahigouya, Burkina Faso.
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[14px] text-[var(--text-secondary)]">
                        <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <a
                          href="mailto:stephanesawdogo@gmail.com"
                          className="font-semibold text-[var(--text-primary)] underline"
                        >
                          stephanesawdogo@gmail.com
                        </a>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center justify-end border-t border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-5 py-3 sm:px-6">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] w-full rounded-xl px-5 text-[14px] font-bold text-white sm:w-auto"
                style={{ backgroundColor: primaryColor }}
              >
                Fermer
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
