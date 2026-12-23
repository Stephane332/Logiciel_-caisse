# Guide de mise en ligne — Innova Group

**Concepteur** : Sawadogo Ange Stéphane (`stephanesawdogo@gmail.com`) — Ouahigouya, Burkina Faso.

---

## 1. Obtenir l’installateur Windows (`.exe`)

Ce dépôt contient toute la configuration **Electron** (`electron/main.cjs`, `electron/preload.cjs`, `electron-builder.yml`) ainsi que le workflow automatisé **GitHub Actions** (`.github/workflows/build-windows-exe.yml`).

### Méthode recommandée (automatique, sans rien installer sur votre PC)
1. Poussez ce projet sur **GitHub** (bouton *GitHub* dans AI Studio).
2. Ouvrez l’onglet **Actions** de votre dépôt GitHub.
3. Cliquez sur **Build Windows Installer (.exe)** puis sur **Run workflow** (ou attendez la fin de l’exécution déclenchée par le push sur `main`).
4. Téléchargez l’artefact **Innova-Group-Windows-Installer** et lancez **`Innova-Group-Setup-2.0.0.exe`** sur le PC de caisse Windows.

> Astuce : pour publier une version téléchargeable directement dans l’onglet *Releases*, créez un tag `v2.0.0` sur GitHub.

### Méthode locale sur un PC Windows
```bash
npm install
npm run build
npm install --no-save electron@33 electron-builder@25
npx electron-builder --win nsis --config electron-builder.yml
```
L’installateur sera généré dans le dossier `release/`.

---

## 2. Partager le lien PWA client (`Innova Group` ou nom du restaurant)

1. Publiez votre application depuis AI Studio (bouton *Publish*).
2. Ouvrez la **Caisse** (via l’installateur PC Windows `.exe` ou via l’URL équipe réservée `https://<votre-domaine>/?app=caisse`), puis cliquez sur le nom de la personne connectée → **Lien client & QR** (ou **Réglages → Lien de commande client & QR code**).
3. Connectez votre **compte Google** pour activer la synchronisation temps réel **Firebase Firestore** et publier votre menu.
4. Copiez le lien direct du restaurant (`https://<votre-domaine>/?view=client&r=<id>`) ou imprimez le **QR code** affiché pour le placer au comptoir et sur les tables.

Le nom par défaut de l’application client est **Innova Group**. Chaque restaurant peut personnaliser son propre nom, son slogan, sa couleur et ses photos dès l’assistant de premier lancement ou dans **Réglages**.

> **Isolation stricte** : l’adresse publique (`/` ou `/?view=client&r=<id>`) et la PWA installée ouvrent **uniquement** l’application client, sans aucun bouton ni lien vers la caisse. L’accès à la caisse est réservé au logiciel PC (`.exe`) et à l’adresse équipe `/?app=caisse`, protégée par code PIN.

---

## 3. Sécurité & base cloud Firebase

- Projet Firebase configuré dans `firebase-applet-config.json`.
- Schéma documenté dans `firebase-blueprint.json` et règles de sécurité déployées depuis `firestore.rules`.
- Les coordonnées clients (nom, téléphone, position GPS) sont isolées dans `orders/{orderId}` (lecture réservée au gérant vérifié). Le suivi en direct sur le téléphone client utilise une projection publique sans données personnelles (`orderStatus/{orderId}`).
- **Pensez à relire et adapter `firestore.rules`** avant un déploiement commercial massif multi-enseignes.
