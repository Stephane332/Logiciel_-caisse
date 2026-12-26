# Audit fonctionnel Innova Group Caisse

## Objectif

La caisse gère les produits, les stocks, les ventes, les dépenses et la clôture locale. La boutique publique permet aux clients de consulter le menu et de commander depuis leur téléphone. Firestore transmet les changements entre les appareils.

## Constats et modifications

| Sujet | Constat | Modification locale |
| --- | --- | --- |
| Lien client | Une adresse de prévisualisation était utilisée par défaut sur PC. Elle pouvait ne plus répondre. | Le lien exige une adresse HTTPS publique configurée ou l'origine HTTPS de la boutique ouverte. Le QR et la copie sont désactivés sans adresse utilisable. |
| Publication | La signature était mémorisée avant la réussite de la publication. Après un échec, une modification était nécessaire pour relancer. | Publication séquentielle, mémorisation après réussite et nouvelle tentative avec délai progressif. |
| Catalogue | Publication et lecture limitées à 60 catégories et 120 produits. | Suppression de ces limites sur les parcours de boutique examinés et découpage des écritures en lots. |
| Connexion | La publication initiale pouvait retourner un échec sans empêcher le message de réussite. | Le résultat est pris en compte avant de confirmer la publication. |

## Limites

Les images importées sous forme de données locales ne sont pas publiées par le service actuel. Un hébergement partagé des images reste nécessaire pour les rendre visibles aux clients. Les chemins des images intégrées doivent être présents sur le site publié.

Le logiciel installé sur le PC ne reçoit pas automatiquement ces modifications. Il faut compiler et installer une nouvelle version. Une boutique HTTPS accessible publiquement doit être déployée et son adresse enregistrée dans la caisse. La connexion et la publication dépendent du projet Firebase configuré.

Cet examen porte sur le fonctionnement des parcours indiqués. La validation sur deux appareils, les paiements réels, la restauration des sauvegardes et la recette commerciale restent à effectuer avant une vente. Aucun déploiement distant n'a été réalisé.
