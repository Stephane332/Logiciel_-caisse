# Distribution de la caisse Innova Group

## Première installation

La version 2.3.0 introduit la mise à jour depuis les versions publiées sur GitHub. Les installations antérieures doivent recevoir une première installation manuelle de cette version. Conserver une sauvegarde des données avant installation.

## Publication Windows

1. Mettre à jour la version dans package.json, electron-builder.yml et src/core/version.ts.
2. Compiler depuis le workflow Windows. Le tag doit correspondre à la version, par exemple v2.3.0.
3. Publier la version GitHub avec le fichier exe, latest.yml et le fichier blockmap générés ensemble.
4. Les caisses équipées du nouveau mécanisme vérifient les versions à la connexion et toutes les 30 minutes. Le personnel choisit de télécharger et installer. Une vente en cours bloque le redémarrage.

Le dépôt GitHub configuré dans electron-builder.yml doit rester accessible aux caisses. Une mise à jour exige une connexion internet. Le logiciel local continue à fonctionner sans réseau.

## Boutique client

Publier le résultat de npm run build sur un hébergement HTTPS. Enregistrer son adresse dans Lien client et QR de la caisse. Le projet Firebase de la boutique et de la caisse doit être identique. Après publication, ouvrir le lien sur un téléphone utilisant une connexion distincte et vérifier la propagation d’un changement de produit.

## Avant livraison commerciale

Compiler l’installateur sur Windows, installer sur un poste de recette et vérifier la conservation des données après mise à jour. Vérifier aussi vente, clôture, sauvegarde et restauration, commandes mobiles et fonctionnement après coupure réseau. Ces vérifications nécessitent une installation et un environnement Firebase disponibles.
