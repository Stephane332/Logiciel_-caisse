// Dictionnaire centralisé (français par défaut) prêt pour d'autres langues.

export type SupportedLocale = 'fr';

export const messages = {
  fr: {
    appName: 'Innova Group',
    actions: {
      checkout: 'Encaisser',
      holdOrder: 'Mettre en attente',
      resumeOrder: 'Reprendre',
      cancel: 'Annuler',
      confirm: 'Confirmer',
      closeDay: 'Fermer la journée',
      openDay: 'Ouvrir la journée',
      printTicket: 'Imprimer le ticket',
      save: 'Enregistrer',
      retry: 'Réessayer',
      callRestaurant: 'Appeler le restaurant',
      runningLate: 'Je suis en retard (+10 min)',
      reorder: 'Recommander',
    },
    status: {
      online: 'En ligne',
      offline: 'Hors ligne',
      soldOut: 'Épuisé',
      open: 'Ouvert',
      closed: 'Fermé',
      unresponsive: 'Le restaurant ne répond pas pour le moment',
    },
  },
} as const;

export function getMessages(locale: SupportedLocale = 'fr') {
  return messages[locale];
}
