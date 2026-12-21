# Fonroche Field – suivi de pose : photos par étape, carte, QR AGL, réserves, base partagée

Application web (PWA) pour les installateurs et les contrôleurs. Chaque chantier contient des candélabres ; chaque candélabre suit
5 étapes de pose (**Implantation → Massif → Candélabre → QR Code → Réception**) avec photo, date, auteur et GPS.
Les **réserves** (points non conformes) se rattachent à un candélabre **ou** à un « autre point » libre (ex. dépose d'un ancien matériel).
Tout est **partagé en direct** entre les téléphones (Firebase) ; les photos partent sur **Google Drive**. Fonctionne **sans réseau**.

## Utilisation sur le terrain

1. **Accueil** : tableau de bord (nombre de chantiers, candélabres suivis, terminés / en cours / à faire, réserves en rouge) ; la liste déroulante « Sélection des chantiers » permet de cocher / décocher les chantiers pris en compte (mémorisé sur le téléphone). **＋ Nouveau chantier**.
2. **Candélabres** : « Créer en série » (ex. PC-001…PC-035) ou, sur place, **Carte → ＋ Candélabre ici** (position GPS prise sur le terrain).
3. **Fiche d'un candélabre** : pour chaque étape, 📷 *Prendre une photo*. L'étape « Réception » est facultative (case « Marquer comme réalisé »).
4. **QR Code** : dès que la photo est ajoutée (appareil photo ou galerie), le QR est lu sur la photo d'origine avec **ZBar** (le lecteur utilisé par pyzbar) puis jsQR, sur plusieurs variantes (brute, contraste étiré, Otsu, seuil adaptatif), échelles, morceaux et rotations ; marge blanche comme dans le script Python ; s'il est illisible, le **texte imprimé est lu par OCR** (confusions O→0, B→8… corrigées). Le **n° AGL** (AGL + 11 chiffres) s'inscrit dans le champ de l'étape avec sa source (« Lu par : QR code / OCR ») ; « 🔳 Relire la dernière photo » relance la lecture. Alerte si le numéro existe déjà. L'OCR (≈ 11 Mo) est téléchargé une fois en arrière-plan puis fonctionne hors connexion.
5. **Carte** : elle occupe tout l'écran disponible, bouton **⛶ Plein écran**. Un point par candélabre (gris à faire, orange en cours, vert terminé, contour rouge = réserve ouverte), losanges ⚠ pour les réserves « autre point ». **Touche un point** : il passe en surbrillance et **sa fiche s'ouvre sous la carte** (même écran) avec les photos de chaque étape, le QR, les réserves… (« Ouvrir ↗ » = fiche en pleine page, ✕ = fermer).
   **＋ Point sur la carte** : touche la carte à l'endroit voulu, un point déplaçable apparaît (affine-le en le faisant glisser), propose le code, puis **✅ Candélabre** ou **⚠️ Réserve** (autre point) à cet endroit, sans aller chercher de coordonnées ailleurs. « 📍＋ Point ici (GPS) » crée au contraire à ta position.
   **✋ Déplacer** (en-tête de la fiche) : fais glisser le point sélectionné, ou touche la carte, puis **✅ Valider** pour enregistrer sa nouvelle position.
   Bouton **🛰️ Satellite IGN** : photographies aériennes de l'IGN, zoom jusqu'au niveau 21.
6. **Réserves** (onglet du chantier, ou depuis une fiche candélabre, ou « ⚠️ Réserve ici » sur la carte) :
   description, gravité (mineure / majeure / bloquante), installateur à qui elle revient, photos du **constat**, GPS pour un autre point.
   Cycle : **Ouverte → Traitée** (l’installateur ajoute ses photos de **correction**) **→ Validée** (le contrôleur clôture) ; on peut **rouvrir**. L'historique est conservé.
7. **Import CSV** (Chantier → ⚙️ → « Importer une liste de candélabres ») : choisis le fichier (export Excel en CSV ; séparateur `;` `,` ou tabulation et encodage détectés).
   L'appli repère les colonnes **identifiant, latitude, longitude, modèle, n° AGL** d'après leur titre (tu peux corriger dans la fenêtre), les **autres colonnes deviennent des champs supplémentaires**
   (adresse, puissance, zone, lot…). Ils s'affichent sur la fiche (modifiables), servent à **rechercher et filtrer** la liste, et sont dans le CSV et le JSON.
   Coordonnées en degrés décimaux WGS84 (virgule ou point). Un identifiant déjà présent est mis à jour (ou ignoré, au choix) ; un bouton « Télécharger un modèle » donne un exemple. Les champs se renomment / suppriment / s'ajoutent dans *Chantier → Champs supplémentaires*.
8. **Chantier → ⚙️ → Exports** : CSV (avec n° AGL), CSV des réserves, dossier photo PDF (candélabres puis réserves), **Export JSON complet** (candélabres, AGL, étapes, positions, liens Drive des photos, réserves + historique), structure seule.

## Mettre en ligne (GitHub Pages)

1. https://github.com/new → nom `suivi-chantier`, **Public** → *Create repository*.
2. **uploading an existing file** → glisse **le contenu** du dossier (pas le ZIP) → *Commit changes*.
3. **Settings → Pages** → *Deploy from a branch* → `main` / `/ (root)` → *Save*.
4. Après ~1 minute : `https://TON-PSEUDO.github.io/suivi-chantier/`. Sur téléphone : *Ajouter à l'écran d'accueil* (une première fois **avec du réseau**).

## Base partagée (Firebase) – à faire une fois

Gratuit (offre « Spark ») largement suffisant. Fais-le avec le **compte Google du service**.

1. https://console.firebase.google.com → **Ajouter un projet** → nom `suivi-chantier` → désactive Google Analytics → *Créer*.
2. **Build → Firestore Database → Créer une base de données** → région **europe-west9 (Paris)** ou eur3 → *mode production* → *Activer*.
3. **Build → Authentication → Commencer → Méthode de connexion → E-mail/Mot de passe → Activer**. Onglet **Users → Ajouter un utilisateur** :
   l'adresse e-mail du service + un mot de passe (c'est ce couple que tout le monde utilise pour se connecter dans l'appli).
   Dans *Authentication → Paramètres → Actions de l'utilisateur*, décoche « Autoriser la création (inscription) » si l'option est proposée.
4. **Roue ⚙️ → Paramètres du projet → Général → Vos applications → icône Web `</>`** → nom `suivi-chantier` → *Enregistrer*.
   Copie les valeurs de `firebaseConfig` dans `js/core.js`, bloc `firebase: { … }` (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId).
   Ces valeurs ne sont pas secrètes : la sécurité vient des règles ci-dessous.
5. **Firestore → Règles** → remplace tout par (en mettant TON adresse e-mail) puis **Publier** :
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if request.auth != null
           && request.auth.token.email in ['ADRESSE-DU-SERVICE@gmail.com'];
       }
     }
   }
   ```
6. Recharge l'appli : un écran **Base partagée** demande l'e-mail et le mot de passe. Ensuite la pastille en haut indique **✅ Synchronisé / ⏳ Envoi / 📴 Hors ligne**.

Les données déjà saisies sur un téléphone avant l'activation sont **envoyées automatiquement** à la première connexion (Profil → « Renvoyer toutes les données de ce téléphone » pour forcer).

**Comment ça marche** : chaque téléphone garde une copie locale (rapide, utilisable sans réseau). Les modifications partent vers Firebase dès que le réseau est là
et les modifications des collègues arrivent en direct. Si deux personnes modifient la même chose en même temps, **la plus récente gagne** (les photos et les actions d'historique ne s'écrasent pas).
L'écran n'est pas rafraîchi pendant que tu écris dans un champ.

## Google Drive (photos et exports)

Arborescence : `Fonroche Field / <commune - chantier> / <candélabre> / <candélabre> - 02 Massif - 1.jpg` et, pour les réserves, `… / Réserves / R-001 / R-001 (PC-002) - constat - 1.jpg`.
Active-le en collant ton **ID client OAuth** dans `js/core.js` (`googleClientId`), comme pour l'appli Réception (même adresse `https://TON-PSEUDO.github.io`).

- Les photos prises hors connexion sont mises en file d'attente et envoyées **quand l'appli est ouverte** et le réseau revenu (limite des navigateurs, surtout iPhone).
- Une photo prise par un collègue s'affiche chez toi en étant téléchargée depuis le Drive du service (même compte Google). Si Google demande une confirmation : touche la vignette (« ☁️ Toucher pour charger »).
- Supprimer une photo dans l'appli ne la supprime pas sur Drive.

## À savoir

- Ne vide pas les données du site tant que le bandeau orange affiche des fichiers en attente d'envoi.
- Supprimer un chantier le supprime **chez tout le monde**. Supprimer un candélabre garde ses réserves comme « autre point ».
- Tout le monde voit et modifie tout (pas encore de droits par installateur ni de notifications : étapes suivantes).
- Hors connexion, la carte affiche les zones déjà consultées (max. 1500 tuiles gardées) ; les points restent visibles.
- Les étapes se modifient dans l'appli (*Chantier → Étapes de pose* : renommer, réordonner, photo obligatoire ou non, ajouter, supprimer).

## Modifier l'application

| Je veux changer… | Où |
|---|---|
| Étapes par défaut, préfixe `PC-`, forme du n° AGL, gravités des réserves | `js/core.js` → `CONFIG` |
| Configuration Firebase, ID client Google | `js/core.js` → `CONFIG` |
| Taille / qualité des photos | `js/core.js` → `photoMaxPx`, `photoQualite` |
| Couleurs (bleu nuit / orange Fonroche) | `css/style.css` (variables `:root`) |
| Écrans | `js/ui.js`, réserves : `js/reserves.js` |
| Synchronisation | `js/sync.js` |
| CSV, PDF, JSON | `js/exports.js` |
| Envoi Drive | `js/drive.js` |

Après une modification du code, change `VERSION` dans `sw.js` (`'v2'` → `'v3'`) pour que les téléphones rechargent la nouvelle version.

## Bibliothèques (copiées en local, aucun CDN)
Leaflet (BSD-2), jsPDF (MIT), jsQR (Apache-2.0), Firebase JS SDK 10.14 (Apache-2.0). Fonds de carte : © OpenStreetMap ; photographies aériennes © IGN (Géoplateforme).


### Fonds de carte
Le bouton « calques » (en haut à droite de la carte) permet de choisir : Plan OpenStreetMap, Satellite IGN ou Google Maps hybride (satellite + noms de rues). Le choix est mémorisé. Les réserves se créent et se consultent directement dans le panneau de droite de la carte.


## Utilisateurs, rôles et droits (v1.20)

Chaque personne a **son compte** (e-mail + mot de passe), créé par un super-administrateur.

| Rôle | Accès |
|---|---|
| **Super-administrateur** | tous les chantiers, création/suppression de chantiers, écran 👥 Utilisateurs |
| **Administrateur d'un chantier** | uniquement SES chantiers : onglet ⚙️ Chantier (paramétrage, import, équipe), tous les candélabres, gateway, exports. Peut **créer ses propres chantiers** et **créer des comptes d'installateurs** (écran 👥 Utilisateurs limité à ses comptes), mais **ne peut pas nommer d'administrateur ni de super-administrateur** |
| **Installateur** | uniquement les candélabres qui lui sont **affectés** (photos, réserves) |

### Mise en place (une fois)
1. **Firebase › Authentication › Sign-in method** : « E-mail/Mot de passe » activé (déjà fait pour la base partagée).
2. Dans `js/core.js`, renseigne `superAdmins: ["ton.email@fonroche.fr"]` (le compte avec lequel tu te connectes aujourd'hui).
3. **Firebase › Firestore › Règles** : remplace TOUTES les règles par celles-ci (remplace `ton.email@fonroche.fr`), puis « Publier » :

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signed() { return request.auth != null; }
    function isSuper() {
      return signed() && (request.auth.token.email in ['ton.email@fonroche.fr']
        || (exists(/databases/$(database)/documents/users/$(request.auth.uid))
            && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'super'));
    }
    function chant(id) { return get(/databases/$(database)/documents/chantiers/$(id)).data; }
    function myCo() { return get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('company', '-'); }
    function isMember(id) { return signed() && (request.auth.uid in chant(id).get('memberIds', []) || myCo() in chant(id).get('companyIds', [])); }

    match /users/{u} {
      allow read: if signed();
      allow write: if signed();   // à durcir par le service informatique
    }
    match /chantiers/{id} {
      allow read: if isSuper() || (signed() && (request.auth.uid in resource.data.get('memberIds', []) || myCo() in resource.data.get('companyIds', [])));
      allow create: if signed();
      allow update: if isSuper() || (signed() && (resource.data.get('members', {}).get(request.auth.uid, '') in ['admin', 'poseur'] || myCo() in resource.data.get('companyIds', [])));
      allow delete: if isSuper() || (signed() && resource.data.get('members', {}).get(request.auth.uid, '') == 'admin');
    }
    match /poles/{id} {
      allow read: if isSuper() || (signed() && (request.auth.uid in resource.data.get('assign', []) || myCo() in resource.data.get('assignCo', []) || isMember(resource.data.chantierId)));
      allow write: if signed();
    }
    match /pmeta/{id} { allow read, write: if signed(); }
    match /reserves/{id} { allow read, write: if signed(); }
  }
}
```

### Utilisation
- **Créer un compte** : accueil › 👥 Utilisateurs › e-mail, nom, mot de passe provisoire › « Créer le compte » (transmets-lui l'e-mail et le mot de passe ; bouton 🔑 pour lui envoyer un lien de changement).
- **Mettre quelqu'un sur un chantier** : chantier › ⚙️ Chantier › « Équipe du chantier » : choisir la personne + son rôle (Installateur ou Administrateur du chantier). Un administrateur de chantier peut aussi gérer l'équipe de SON chantier.
- **Affecter des candélabres** : fiche du candélabre › « 👷 Affecté à », ou sur la carte : icône lasso › entourer les points › « 👷 Affecter ». Filtre « Affecté à » dans 🔎 Filtres.
- Les chantiers existants n'ont pas d'équipe : seuls les super-administrateurs les voient tant que tu n'y as pas ajouté de monde.
- Sans base partagée (mode local), il n'y a pas de comptes : tout est accessible, comme avant.

## Identification des mâts et plan d'implantation (v1.37)
- ID : `SMART|SKY-<taille>.<1|2>-<SC|FD|VD>-<N°>` ou `NOW-<BRUT|FOLLOW S|FOLLOW L|FOLLOW UP|CRYSTAL>-<N°>` ; le N° est propre à chaque chantier. Fiche du candélabre › « Identification du mât » ; en masse : lasso › « Type ». Import CSV : colonnes gamme / taille / variante / option / n° chantier (modèle de CSV mis à jour).
- Plan PDF : lasso › « Plan PDF » → A3 paysage, planches à l'échelle (1/250, 1/500, 1/1000), quadrillage Lambert-93 en mètres, barre d'échelle, planche d'ensemble, tableau des coordonnées. Imprimer à 100 %.
