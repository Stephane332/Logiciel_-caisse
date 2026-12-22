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
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#E6DFD5] bg-white shadow-2xl dark:border-[#3A3228] dark:bg-[#231F19]"
          >
            {/* En-tête */}
            <div className="flex items-start justify-between gap-4 border-b border-[#E6DFD5] px-6 py-5 dark:border-[#3A3228]">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="legal-modal-title"
                    className="text-lg font-extrabold text-[#1F1B16] dark:text-[#F5F1EB]"
                  >
                    Confidentialité & mentions légales
                  </h2>
                  <p className="text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                    Innova Group · Concepteur : Sawadogo Ange Stéphane ·{' '}
                    <span className="whitespace-nowrap">21 déc. 2026</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[#E6DFD5] px-3 text-xs font-semibold text-[#6B645C] hover:bg-[#F2EDE6] dark:border-[#3A3228] dark:text-[#B8AFA5]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Fermer</span>
              </button>
            </div>

            {/* Onglets animés */}
            <div className="border-b border-[#E6DFD5] bg-[#FAF8F5] px-6 py-2.5 dark:border-[#3A3228] dark:bg-[#17140F]">
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white p-1 border border-[#E6DFD5] dark:bg-[#231F19] dark:border-[#3A3228]">
                {(
                  [
                    { id: 'privacy', label: 'Politique de confidentialité', icon: Lock },
                    { id: 'terms', label: 'Conditions & mentions', icon: FileText },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTab(id)}
                      className={`relative flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-bold whitespace-nowrap transition-colors ${
                        active
                          ? 'text-white'
                          : 'text-[#6B645C] hover:text-[#1F1B16] dark:text-[#B8AFA5]'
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
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Contenu défilable */}
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-[#1F1B16] dark:text-[#F5F1EB]">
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
                    <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 dark:border-[#3A3228] dark:bg-[#17140F]">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#6B645C] dark:text-[#B8AFA5]">
                        Concepteur et responsable du logiciel
                      </p>
                      <p className="mt-1 font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                        Sawadogo Ange Stéphane — Concepteur de l’application et du logiciel Innova Group
                      </p>
                      <p className="mt-1 text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                        Ouagadougou, Burkina Faso
                        {restaurantName ? ` · Établissement utilisateur : ${restaurantName}` : ''}
                      </p>
                    </section>

                    <div>
                      <h3 className="font-bold">1. Données collectées (strict minimum)</h3>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[#6B645C] dark:text-[#B8AFA5]">
                        <li>
                          <strong className="text-[#1F1B16] dark:text-[#F5F1EB]">Côté restaurant :</strong>{' '}
                          nom de l’établissement, coordonnées, menu, photos importées, prix, ventes, dépenses et mouvements de stock.
                        </li>
                        <li>
                          <strong className="text-[#1F1B16] dark:text-[#F5F1EB]">Côté personnel :</strong>{' '}
                          nom, rôle et code PIN à 4 chiffres enregistré uniquement sous forme hachée (jamais en clair).
                        </li>
                        <li>
                          <strong className="text-[#1F1B16] dark:text-[#F5F1EB]">Côté client :</strong>{' '}
                          nom et numéro de téléphone demandés uniquement lors de la validation d’une commande, ainsi que la position GPS facultative en mode livraison.
                        </li>
                      </ul>
                    </div>

                    <div>
                      <h3 className="font-bold">2. Finalités d’utilisation</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Les données servent exclusivement à préparer, encaisser, suivre et livrer les commandes, gérer les avoirs éventuels, assurer la clôture de caisse et protéger le restaurant contre les erreurs ou pertes de saisie. Aucune donnée n’est vendue ni transmise à des régies publicitaires.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">3. Sécurité des paiements Orange Money</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Innova Group ne demande et ne stocke jamais votre code secret Orange Money, mot de passe bancaire ou numéro de carte. Les paiements mobiles s’effectuent par code USSD officiel et seule la référence de transaction saisie par le caissier est conservée pour le suivi comptable.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">4. Stockage local et mode hors ligne</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Dans cette version autonome, vos données sont conservées localement sur votre appareil afin de garantir un fonctionnement continu même sans connexion internet. L’historique client est lié à l’appareil utilisé afin qu’aucun client ne puisse consulter les commandes d’un autre.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">5. Vos droits (accès, export, suppression)</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Conformément aux principes applicables de protection des données personnelles au Burkina Faso (Loi n° 001-2021/AN — Commission de l’Informatique et des Libertés), chaque utilisateur peut exporter ses données (JSON / CSV), demander une correction ou supprimer ses données personnelles à tout moment depuis l’onglet « Commandes » (côté client) ou « Réglages &gt; Sauvegardes &amp; secours » (côté gérant).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#2F9E44]/30 bg-[#2F9E44]/8 p-3.5 text-xs text-[#1F6F2E] dark:text-[#7DE090]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        Aucun traceur publicitaire, aucun cookie tiers intrusif, aucune revente de données personnelles.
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
                    <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 dark:border-[#3A3228] dark:bg-[#17140F]">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#6B645C] dark:text-[#B8AFA5]">
                        Mentions légales & propriété intellectuelle
                      </p>
                      <p className="mt-1 font-bold text-[#1F1B16] dark:text-[#F5F1EB]">
                        © 2026 Innova Group — Tous droits réservés à Sawadogo Ange Stéphane
                      </p>
                      <p className="mt-1 text-xs text-[#6B645C] dark:text-[#B8AFA5]">
                        Application de caisse et de commande client conçue par Sawadogo Ange Stéphane (Ouagadougou, Burkina Faso).
                      </p>
                    </section>

                    <div>
                      <h3 className="font-bold">1. Objet du logiciel</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Innova Group met à disposition un outil de gestion de point de vente, de suivi de stock, de clôture journalière et de commande en ligne pour les établissements de restauration rapide.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">2. Tickets et portée fiscale</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Les reçus générés par l’application constituent des tickets de caisse internes et ne sont jamais présentés comme une facture électronique certifiée. Chaque restaurant demeure responsable du respect de ses obligations fiscales et légales locales.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">3. Réservations, acomptes et avoirs</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Pour les commandes à emporter, les articles sont réservés pendant le délai configuré par l’établissement. Lorsqu’une commande payée à l’avance n’est pas récupérée dans le délai imparti, son montant n’est pas remboursé mais transformé en avoir utilisable lors d’une prochaine commande dans le même restaurant.
                      </p>
                    </div>

                    <div>
                      <h3 className="font-bold">4. Sauvegardes & responsabilité d’exploitation</h3>
                      <p className="mt-1 text-[#6B645C] dark:text-[#B8AFA5]">
                        Il est recommandé au gérant d’exporter régulièrement ses sauvegardes (JSON / CSV) depuis les réglages afin de disposer d’une copie externe en cas de perte ou de panne matérielle de l’appareil.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-[#E6DFD5] pt-4 text-xs text-[#6B645C] dark:border-[#3A3228] dark:text-[#B8AFA5]">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Contact concepteur :{' '}
                        <a
                          href="mailto:stephanesawdogo@gmail.com"
                          className="font-semibold text-[#1F1B16] underline dark:text-[#F5F1EB]"
                        >
                          stephanesawdogo@gmail.com
                        </a>
                        {restaurantPhone ? ` · Restaurant : ${restaurantPhone}` : ''}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center justify-end border-t border-[#E6DFD5] bg-[#FAF8F5] px-6 py-3.5 dark:border-[#3A3228] dark:bg-[#17140F]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl px-5 text-sm font-bold text-white"
                style={{ backgroundColor: primaryColor }}
              >
                J’ai compris
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
