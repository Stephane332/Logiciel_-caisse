# Spécification de sécurité Firestore — Innova Group

## 1. Invariants de données

1. **Isolation par restaurant** : Chaque document sous `/restaurants/{restaurantId}` porte un champ `restaurantId` strictement identique au paramètre de chemin.
2. **Propriétaire vérifié** : La création et la modification de la configuration, des catégories, du menu, des dépenses, des clôtures et la lecture des commandes complètes exigent un compte Google vérifié (`email_verified == true`) dont `uid == ownerUid` du restaurant (ou administrateur vérifié `stephanesawdogo@gmail.com`).
3. **Isolation des données personnelles (PII)** : Les commandes complètes (`orders/{orderId}`) contiennent `customerName`, `customerPhone` et `deliveryDescription/GPS`. Elles ne sont **jamais** lisibles ni listables par un client externe. Le suivi en direct sur le téléphone client passe par une projection dédiée `orderStatus/{orderId}` dépourvue de toute coordonnée personnelle, adressée par UUID non prévisible.
4. **Atomicité commande + statut** : Toute création de commande `APP` exige la création atomique de sa projection `orderStatus/{orderId}` via `existsAfter(...)`.
5. **Pas de suppression destructive** : Aucune vente, aucun restaurant, aucun produit et aucune clôture ne peuvent être supprimés définitivement.
6. **Verrouillage d’état terminal** : Une commande `remise` ou `annulee`, ainsi qu’une session `closed`, ne peuvent plus être modifiées côté client (hors administrateur).
7. **Horodatage serveur** : `createdAt` et `updatedAt` doivent valoir `request.time`.

## 2. Les 12 charges utiles hostiles (« Dirty Dozen »)

1. **Usurpation de propriétaire** : Créer `/restaurants/r1` avec `ownerUid: "autre-uid"`. -> `PERMISSION_DENIED`.
2. **Email admin non vérifié** : Lire `/restaurants/r1/orders` avec `email: "stephanesawdogo@gmail.com"` mais `email_verified: false`. -> `PERMISSION_DENIED`.
3. **Champ fantôme (« Shadow Update »)** : Ajouter `isVerified: true` ou `discountHack: 9999` lors de la création ou mise à jour d’une commande. -> `PERMISSION_DENIED`.
4. **Lecture en masse des commandes client** : Exécuter `list` sur `/restaurants/r1/orders` sans être propriétaire. -> `PERMISSION_DENIED`.
5. **Lecture d’une commande tierce (PII)** : Exécuter `get` sur `/restaurants/r1/orders/ord-123` depuis le téléphone d’un client. -> `PERMISSION_DENIED`.
6. **ID empoisonné (Denial of Wallet)** : Créer un document avec un ID de 1 500 caractères ou contenant `$` / espaces. -> `PERMISSION_DENIED`.
7. **Montant négatif / falsifié** : Créer une commande `APP` avec `total: -5000` ou `subtotal: -100`. -> `PERMISSION_DENIED`.
8. **Saut d’état à la création** : Un client soumet une commande `APP` directement avec `status: "remise"` ou `source: "PC"`. -> `PERMISSION_DENIED`.
9. **Modification d’une commande terminée** : Changer le statut d’une commande déjà `remise` ou `annulee`. -> `PERMISSION_DENIED`.
10. **Double signalement de retard** : Un client tente de passer `lateReported` de `true` à `true` (ou de modifier `status`) sur `orderStatus/{orderId}`. -> `PERMISSION_DENIED`.
11. **Création orpheline sans projection** : Écrire `orders/{orderId}` sans créer `orderStatus/{orderId}` dans le même lot atomique. -> `PERMISSION_DENIED`.
12. **Liste non bornée / non filtrée** : Exécuter `list` sur `/restaurants` sans filtre `ownerUid == request.auth.uid`. -> `PERMISSION_DENIED`.
