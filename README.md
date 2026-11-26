# Suivi chantier – photos par étape de pose, carte des candélabres, QR AGL

Application web (PWA) pour les poseurs : chaque chantier contient des candélabres, chaque candélabre suit des
étapes de pose (implantation, terrassement, massif, mât, équipement, QR code, mise en service, réception) avec
photo, date, auteur et position GPS. Fonctionne sans connexion ; les photos partent sur Google Drive dès que le réseau revient.

## Utilisation sur le terrain

1. **Accueil → ＋ Nouveau chantier** : nom, client, commune, poseur, dates, nombre de candélabres prévus.
2. **Candélabres** : « Créer en série » (ex. 35 candélabres PC-001…PC-035) ou, sur place, **Carte → ＋ Candélabre ici** (position GPS prise sur le terrain).
3. **Fiche d'un candélabre** : pour chaque étape, 📷 *Prendre une photo*. Une étape est « Réalisée » dès qu'elle a une photo.
4. **QR code** : l'étape « QR Code » lit la photo et remplit le **n° AGL** automatiquement (modifiable à la main). Un avertissement s'affiche si le numéro est déjà attribué à un autre candélabre.
5. **Carte** : un point par candélabre, gris (à faire), orange (en cours), vert (terminé). Touche un point pour ouvrir sa fiche.
6. **Chantier → ⚙️ → Exports** : CSV (avec n° AGL, dates et nombre de photos par étape) et **dossier photo PDF** (une page par candélabre).

## Mettre en ligne (GitHub Pages)

1. https://github.com/new → nom : `suivi-chantier`, **Public**, ne coche rien → *Create repository*.
2. **uploading an existing file** → glisse **le contenu** du dossier (pas le ZIP) → *Commit changes*.
3. **Settings → Pages** → *Deploy from a branch* → `main` / `/ (root)` → *Save*.
4. Après ~1 minute : `https://TON-PSEUDO.github.io/suivi-chantier/`.

Sur téléphone : ouvre l'adresse puis *Ajouter à l'écran d'accueil* (Safari : Partager → Sur l'écran d'accueil). À faire une première fois **avec du réseau**.

## Google Drive

Arborescence créée automatiquement : `Suivi chantier – Photos / <commune - chantier> / <candélabre> / <candélabre> - 03 Massif - 1.jpg`
(le CSV et le PDF sont dans le dossier du chantier ; un nouvel export **remplace** le précédent).

Pour l'activer, colle ton **ID client OAuth** dans `js/core.js` : `googleClientId: "xxxx.apps.googleusercontent.com",`.
Le **même ID** que l'appli Réception convient (même adresse `https://TON-PSEUDO.github.io` déjà autorisée dans Google Cloud) ;
tout le monde se connecte avec le compte Google du service (ajouté comme « utilisateur de test »).

- Chaque photo prise est mise en **file d'attente** puis envoyée toute seule dès que possible (bandeau orange « N fichiers en attente »).
- Si Google demande une confirmation, touche **« ☁️ Envoyer maintenant »** (une fois).
- L'envoi ne se fait que **quand l'appli est ouverte** (limite des navigateurs, surtout sur iPhone).
- **Réglages du chantier → « Envoyer toutes les photos maintenant »** rattrape les photos prises avant l'activation de Drive.
- Supprimer une photo dans l'appli ne la supprime pas sur Drive.

## Ce qu'il faut savoir (étape 1)

- **Les données restent sur le téléphone** qui les a saisies (base IndexedDB). Deux téléphones ne se voient pas : c'est Drive qui centralise les photos et exports.
  Pour copier un chantier (liste de candélabres, positions, étapes) sur un autre téléphone : *Chantier → Structure (JSON)*, puis *Importer une structure* sur l'accueil de l'autre téléphone (sans les photos).
- Ne vide pas les données du site tant que le bandeau affiche des fichiers en attente.
- Hors connexion, la carte affiche les zones déjà consultées (fonds gardés au fil de l'eau, max. 1500 tuiles) ; les points restent visibles.
- Pas encore : réserves liées aux candélabres, droits par poseur, notifications, base partagée en direct (étapes suivantes).

## Modifier l'application

| Je veux changer… | Où |
|---|---|
| Étapes proposées par défaut, préfixe `PC-`, forme du n° AGL (`aglPattern`) | `js/core.js` → `CONFIG` |
| Taille / qualité des photos | `js/core.js` → `photoMaxPx`, `photoQualite` |
| Couleurs, tailles | `css/style.css` (variables `:root`) |
| Écrans | `js/ui.js` |
| CSV, dossier PDF | `js/exports.js` |
| Envoi Drive | `js/drive.js` |
| Logo | remplacer `img/logo.png` (et régénérer `js/logo-data.js` pour le PDF) |

Les étapes d'un chantier se modifient aussi directement dans l'appli (*Chantier → Étapes de pose* : renommer, réordonner, photo obligatoire ou non, ajouter, supprimer).
Après une modification du code, change `VERSION` dans `sw.js` (`'v1'` → `'v2'`) pour que les téléphones rechargent la nouvelle version.

## Bibliothèques (copiées en local, aucun CDN)
[Leaflet](https://leafletjs.com) (BSD-2), [jsPDF](https://github.com/parallax/jsPDF) (MIT), [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0).
Fonds de carte : © OpenStreetMap, imagerie © Esri.
