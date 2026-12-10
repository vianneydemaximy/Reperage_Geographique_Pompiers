# Lancer le projet

Ce guide explique comment lancer l'application tablette (partie logicielle, sans le matériel) :
d'abord **la première fois**, puis **les fois suivantes**, puis **toutes les manières de lancer**
et leurs différences.

Toutes les commandes se tapent dans **PowerShell, à la racine du projet**
(le dossier qui contient `package.json`).

## 0. Savoir sur quelle branche on est

Le contenu de l'app change selon la branche. Vérifiez-la avec `git branch --show-current`.

| Branche               | Ce que l'on peut lancer en plus                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `main` (local)        | L'app de base : photo → plan, édition, consultation. Aucun suivi.                                                |
| `origin/main`         | La version de Paul avant intégration (station WebSocket).                                                        |
| `feat/integration-v0` | La V1 : suivi des balises, mode **Suivi**, **« Tester avec de fausses données »**, passerelle.                   |
| `merge-paul-2`        | La V1 + la numérisation et l'interface de Paul : parcours en 5 étapes, trajets sur le plan, 3 modes de recalage. |

Changer de branche : `git switch <nom>`, puis refaire l'étape d'installation (§ 1.2), car les
dépendances peuvent différer d'une branche à l'autre.

## 1. La première fois

### 1.1 Prérequis

- **Node.js ≥ 20** : `node --version` doit afficher `v20` ou plus (ici : v24).
- **pnpm** : géré par **corepack**, déjà fourni avec Node. Rien à installer.
- Python et `uv` : seulement pour le dossier `ml/` (évaluation), pas pour lancer l'app.

### 1.2 Installer les dépendances

```powershell
corepack pnpm install
```

À refaire si `package.json` ou `pnpm-lock.yaml` change (changement de branche, `git pull`).
Un message « Ignored build scripts: tesseract.js » est normal.

> **Pourquoi `corepack pnpm` et pas `pnpm` ?** Sur ce PC, `pnpm` seul n'est pas reconnu.
> Le préfixe `corepack` marche partout. Si vous exécutez `corepack enable` (peut demander les
> droits administrateur), vous pourrez écrire `pnpm` à la place. Même alors, les raccourcis
> du `package.json` racine (`pnpm dev`, `pnpm build`, `pnpm test`, `pnpm station:sim`…)
> rappellent `pnpm` en interne et échouent tant qu'il n'est pas dans le PATH : utilisez les
> commandes complètes de ce guide.

### 1.3 Lancer

Suivez la manière A (§ 3) : une seule commande, puis ouvrir http://localhost:5173.

## 2. Les fois suivantes

Les dépendances sont déjà installées : il suffit de relancer.

```powershell
corepack pnpm --filter @reperage/tablet dev
```

Puis ouvrir http://localhost:5173. Pour arrêter : **Ctrl+C** dans le terminal.
Relancez `corepack pnpm install` seulement après un changement de branche ou un `git pull`.

## 3. Toutes les manières de lancer

### A. Mode développement (le plus simple)

```powershell
corepack pnpm --filter @reperage/tablet dev
```

Adresse : **http://localhost:5173**

- Copie d'abord les ressources OCR hors ligne, puis démarre Vite.
- **Rechargement à chaud** : le code modifié s'affiche tout de suite, sans relancer.
- Pas de service worker : ce n'est **pas** la version « hors ligne » de l'app.
- Premier chargement un peu plus long (Vite prépare les dépendances, dont OpenCV ~10 Mo).
- Accessible depuis un autre appareil du même Wi-Fi (adresse « Network » affichée au lancement).

C'est la manière à utiliser pour travailler sur le code ou pour une démonstration rapide.

### B. Version compilée (« production », PWA)

```powershell
corepack pnpm --filter @reperage/tablet build
corepack pnpm --filter @reperage/tablet preview
```

Adresse : **http://localhost:4173**

- `build` compile l'app dans `apps/tablet/dist/` (≈ 10 s) ; `preview` sert ce dossier.
- C'est la version **installable et utilisable hors ligne** (service worker, tout précaché).
  Elle correspond à ce qui serait livré : à utiliser pour la démo finale (script du README).
- **Aucun rechargement à chaud** : après chaque modification du code, refaire `build`.
- `preview` seul ne compile rien : sans `build` préalable, il n'y a rien à servir.
- Piège : le service worker garde l'ancienne version en cache. Après un changement de
  branche ou de code, faire **Ctrl+Maj+R** (ou vider les données du site dans Firefox).

### C. Depuis une tablette ou un autre appareil du réseau

- Mode A : l'adresse « Network » (ex. `http://192.168.x.x:5173`) est affichée au lancement.
- Mode B : ajouter `--host` : `corepack pnpm --filter @reperage/tablet preview --host`
  (port 4173).

Limite : le navigateur n'active certaines fonctions (service worker donc hors ligne,
**Web Serial**) que sur `localhost` ou en **https**. Via une adresse IP en `http://`, l'app
s'affiche et fonctionne, mais sans mode hors ligne et sans connexion à la passerelle USB.

### D. Avec les données du suivi

**Sur `feat/integration-v0`** : lancer A (ou B), ouvrir un plan dont l'entrée de secours est
placée, puis mode **📡 Suivi** :

- **« Tester avec de fausses données »** : une passerelle simulée, intégrée à l'app. Rien
  d'autre à lancer ; marche dans Firefox, Chrome et Edge. Elle produit les mêmes lignes que
  le vrai matériel. **Pas à pas détaillé : § 6.**
- **« Connecter la passerelle »** : vraie passerelle LoRa en USB (Web Serial). Seulement
  **Chrome ou Edge** sur ordinateur, sur `localhost` ou https : **pas dans Firefox**.

### E. Sans interface (ligne de commande)

Ces commandes n'ouvrent aucune page web :

```powershell
corepack pnpm -r test                                 # tous les tests (Vitest)
corepack pnpm -r typecheck                            # vérification des types
corepack pnpm --filter @reperage/plan-engine run-plans   # pipeline sur plans/ → data/predictions/
corepack pnpm eval                                    # prédictions + rapport ml/eval/reports/latest.md
```

`corepack pnpm eval` a besoin de Python et `uv` (dossier `ml/`).
Tests de bout en bout (branche `merge-paul-2`) : compiler, servir la version compilée dans un
premier terminal (`corepack pnpm --filter @reperage/tablet preview`), puis dans un second :

```powershell
corepack pnpm --filter @reperage/tablet exec playwright install chromium   # la première fois
corepack pnpm --filter @reperage/tablet exec playwright test
```

## 4. Comparatif rapide

| Manière              | Commande                      | Adresse            | Rechargement à chaud | Hors ligne (PWA) | Compilation nécessaire | Usage                 |
| -------------------- | ----------------------------- | ------------------ | -------------------- | ---------------- | ---------------------- | --------------------- |
| A. Dev               | `… @reperage/tablet dev`      | `localhost:5173`   | oui                  | non              | non                    | travailler, tester    |
| B. Build + preview   | `… build` puis `… preview`    | `localhost:4173`   | non                  | oui              | oui, à chaque change   | démo finale, vérifier |
| C. Autre appareil    | A, ou B avec `--host`         | `http://<IP>:port` | idem A / B           | non (http)       | idem A / B             | essai sur tablette    |
| E. Ligne de commande | `… test`, `… run-plans`, etc. | aucune             | –                    | –                | non                    | tests, mesures        |

## 5. Problèmes fréquents

- **`'pnpm' n'est pas reconnu`** : utiliser `corepack pnpm …` (voir § 1.2).
- **`doesn't provide an export named: 'default'` à l'import d'un plan** (mode A) : OpenCV.js
  n'est pas pré-empaqueté par Vite. Correctif dans `apps/tablet/vite.config.ts`
  (`optimizeDeps.include`), présent dans votre copie de travail mais **pas encore commité** :
  une copie propre de `main` ou de `merge-paul` l'a toujours. Le mode B n'est pas concerné.
- **Port déjà utilisé** (5173, 4173 ou 8080) : un ancien serveur tourne encore. Fermez son
  terminal (Ctrl+C). Vite prend sinon automatiquement le port suivant : lisez l'adresse
  affichée.
- **Page qui montre une ancienne version** : service worker en cache (mode B) →
  Ctrl+Maj+R, ou Outils de développement → Stockage → supprimer les données du site.
- **Erreur « Failed to resolve import @reperage/tracking »** : `corepack pnpm install` n'a
  pas été relancé après un changement de branche.
- **La vraie passerelle n'apparaît pas dans Firefox** : normal, Firefox ne gère pas
  Web Serial. Utiliser Chrome ou Edge, ou la simulation.
- **Bouton « 📡 Suivi » grisé** : le niveau affiché n'a pas encore de plan importé (§ 6, étape 2).

## 6. Tester le suivi avec de fausses données (pas à pas)

Branche **`feat/integration-v0`**. Aucun matériel n'est nécessaire : l'app contient une fausse
passerelle qui envoie **exactement les mêmes lignes** que la vraie passerelle LoRa branchée en
USB (même format, même rythme d'une trame toutes les 2 s par binôme, pertes et relais LoRa
compris). Ces lignes passent par le même code que les vraies données : si la simulation
fonctionne, la chaîne « passerelle → plan » fonctionne.

### 6.1 Lancer l'app

```powershell
corepack pnpm --filter @reperage/tablet dev
```

Ouvrir **http://localhost:5173** (Chrome, Edge ou Firefox).

### 6.2 Préparer un plan (une seule fois)

Si vous avez déjà un plan avec son entrée de secours, ouvrez-le et passez à § 6.3.

1. Écran d'accueil → **« ＋ Nouveau plan »** → saisir un nom → **« Valider »**.
2. **« 📂 Importer un fichier »** → choisir une photo de `plans/`, par exemple
   `plans/plan-evacuation-incendie-2.jpg` (le meilleur des plans de test).
3. Attendre la fin du traitement (fenêtre « … en cours »). Si l'écran **Redressement**
   s'affiche, cliquer **« Redresser et analyser »**.
4. Le plan s'affiche en mode **Modifier**. Dans le panneau de droite, cliquer
   **« 🚒 Désigner l'entrée des secours »**, puis **cliquer sur le plan** à l'endroit de la porte
   par laquelle les pompiers entrent. Un cercle orange **« ENTRÉE SECOURS »** apparaît.

> L'entrée de secours est le point de départ des binômes. Sans elle, les binômes partent du
> centre du niveau et un avertissement s'affiche dans le panneau de suivi.

### 6.3 Démarrer les fausses données

1. En haut à droite, cliquer **« 📡 Suivi »** (le badge bleu **SUIVI** apparaît).
2. Dans le panneau de droite, section **Source des données**, cliquer
   **« 🧪 Tester avec de fausses données »**.
3. Vérifier que la ligne d'état indique **« Simulation : fausses données (aucun matériel) »**
   et que le compteur **« N trames reçues »** augmente.
4. Facultatif : **« 🔇 Son coupé »** → **« 🔊 Son activé »** pour entendre les alertes (le
   navigateur n'autorise le son qu'après ce clic).

Les binômes **B1** puis **B2** apparaissent à l'entrée de secours après 1 à 4 s et commencent
à marcher.

Dès le passage en mode Suivi, une **flèche orange** part de l'entrée de secours : c'est la
direction « droit devant » d'un pompier qui entre. Elle est alignée sur les murs les plus
proches de l'entrée (section **Opération** : « alignée sur les murs de l'entrée ») ; à défaut,
elle vise le centre du plan.

### 6.4 Ce qui se passe (scénario, en secondes après le clic)

| Temps     | Binôme | Événement                                                         | Ce que l'on voit                                                             |
| --------- | ------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1 s / 4 s | B1, B2 | Connexion au réseau                                               | Points à l'entrée, fiches dans le panneau, « Connecté au réseau » au journal |
| 26 s      | B2     | S'arrête (immobile)                                               | Le point de B2 ne bouge plus                                                 |
| 36 s      | B1     | Double clic sur le bouton : victime signalée                      | Carré bleu **« V »** sur le plan, section « Victimes signalées »             |
| 46 s      | B2     | Immobile 20 s : **pré-alarme**                                    | Anneau orange qui pulse, étiquette « PRÉ-ALARME »                            |
| 56 s      | B2     | Immobile 30 s : **alarme**                                        | **Bandeau rouge** en haut, anneau rouge, bips si le son est activé           |
| 66–76 s   | B1     | Capteur du pied perdu puis retrouvé                               | Fiche de B1 : « Pied ✗ perdu (position figée) », puis « ✓ connecté »         |
| 82 s      | B2     | Clic sur le bouton (« je vais bien ») : retour à la normale       | Bandeau et anneau disparaissent, B2 repart                                   |
| 98 s      | B1     | S'arrête                                                          | Le point de B1 ne bouge plus                                                 |
| 102 s     | B1     | Appui long de 3 s : **détresse**                                  | Bandeau rouge « DÉTRESSE · Binôme 1 »                                        |
| 116 s     | B1     | Clic : retour à la normale                                        | B1 repart                                                                    |
| ensuite   | B1, B2 | Les deux binômes tournent en boucle sur leur trajet, sans alarme. |                                                                              |

Environ 6 % des trames sont « perdues » et un quart arrive « relayé (1 saut) », comme en vrai :
la fiche affiche donc un taux de réception inférieur à 100 %.

### 6.5 Ce que vous pouvez essayer

- **Acquitter** : dans le bandeau rouge ou la fiche du binôme. Le bandeau disparaît ; l'anneau
  reste rouge tant que l'alarme n'est pas levée sur la ceinture.
- **Voir** (fiche ou bandeau) : centre et zoome le plan sur le binôme.
- **Cliquer sur un point** du plan : sélectionne le binôme (cercle noir, fiche encadrée).
- **Recaler** : cliquer « ✥ Recaler » dans la fiche, puis cliquer sur le plan à la position
  réelle du binôme. Le point et tout son trajet se déplacent. **Échap** annule.
- **Engager** : la position actuelle du binôme devient l'entrée de secours (remise à zéro,
  comme si on rallumait le pied à l'entrée).
- **Orientation** (jauge de la fiche) : fait tourner le trajet du binôme autour de son point
  de départ, de −180° à +180°. Boutons −5°/−1°/+1°/+5° pour l'ajustement fin ; cliquer sur la
  valeur remet à 0°. À utiliser si le tracé part de travers par rapport aux couloirs.
- **Étage** : liste déroulante de la fiche (utile seulement si le bâtiment a plusieurs niveaux).
- **Changer de mode** (Modifier, Consultation) : la simulation continue, les points restent
  sur le plan et le bandeau d'alarme reste visible.
- **« ⬇ Exporter la session (JSON) »** : télécharge les trames reçues, le journal et les victimes.

### 6.6 Recalage sur les murs

Le point ne traverse pas les murs du plan : il glisse le long, **dans la limite de la marge
d'erreur des mesures** (le halo). Si la mesure va franchement au-delà d'un mur, on la croit :
le point passe et une **ouverture non prévue par le plan** est signalée (symbole orange « ? »).
Détails : `docs/adr/0018-recalage-murs.md`.

1. **Étalonner l'échelle d'abord**, sinon le recalage reste inactif (message orange dans le
   panneau) : mode **Modifier** → **« 📏 Étalonner (2 points) »** → cliquer deux points du plan
   dont vous connaissez l'écart → saisir la distance en mètres → **« Valider »**.
2. Mode **📡 Suivi** → **« 🧪 Tester avec de fausses données »**.
3. Section **Recalage sur les murs** du panneau :
   - **« 🧱 Activé : positions recalées »** / **« Désactivé : mesures brutes »** : comparer les
     deux affichages (le calcul continue en arrière-plan) ;
   - liste des **ouvertures non prévues** : bouton de l'heure → voir l'endroit ; **« Ajouter une
     porte »** → la porte est ajoutée au plan (annulable avec Ctrl+Z en mode Modifier) et se
     franchit ensuite librement.
4. Dans chaque fiche, la ligne **Plan** indique « mesure brute », « recalé de X m » ou « glisse le
   long d'un mur ».

> Les trajets simulés ne connaissent pas le plan : ils traversent de vrais murs, d'où plusieurs
> ouvertures signalées. C'est attendu. Avec le vrai montage, elles n'apparaissent que là où le
> plan diffère du terrain (porte manquante, mur mal détecté).

### 6.7 Arrêter, recommencer

- **« ⏹ Arrêter »** : stoppe les fausses données. Les points et le journal restent affichés pour
  relecture.
- **« 🧪 Tester avec de fausses données »** à nouveau : tout est remis à zéro et le scénario
  repart du début.
- **« ↺ Réinitialiser le tracé »** (section Opération) : efface les traînées ; les binômes
  gardent leur position, leur réglage et le point de départ.
- **« ⟲ Réinitialiser l'opération »** (après confirmation) : efface binômes, tracés, victimes,
  ouvertures, journal **et le point de départ**. Le panneau affiche « Placez le point de
  départ » : **cliquer sur le plan** à l'entrée par laquelle les binômes vont s'engager (le point
  s'accroche à la porte la plus proche). « Plus tard » ou **Échap** reporte ce choix. Si la
  source tourne toujours, chaque binôme est engagé à sa première trame suivante. La suppression
  de l'entrée est une modification du plan : **Ctrl+Z** en mode Modifier la rétablit.
- Après avoir placé une nouvelle entrée, la vue tourne pour mettre l'entrée en bas de l'écran
  (comportement habituel du plan).
- Recharger la page efface le suivi (il n'est jamais enregistré dans le plan).

### 6.8 Passer au vrai montage

Mêmes écrans, mais **Chrome ou Edge** sur `http://localhost:5173` :

1. Allumer chaque pied **à l'entrée de secours, tourné vers l'intérieur**, puis les ceintures.
2. Brancher la passerelle en USB et **fermer le moniteur série de l'IDE Arduino** (il bloque
   le port).
3. Mode **📡 Suivi** → **« 🔌 Connecter la passerelle »** → choisir le port de la carte dans la
   fenêtre du navigateur.

La seule différence visible est la ligne d'état (« Passerelle connectée · 115200 bauds »).
Réglages d'axage (sens, miroir, longueur de pas) : `apps/tablet/src/config/tracking.ts`.

## 7. Version intégrée (`merge-paul-2`) : ce qui change par rapport au § 6

Sur cette branche, les § 6.2 (préparer un plan) et 6.6 (bouton de recalage) décrivent
l'ancienne interface : suivre les étapes ci-dessous.

1. Importer une photo (par exemple `plans-ece/E3-sous-sol/ece-eiffel3-n1-photo11.jpg`) et suivre les 5 étapes (le cadrage est
   automatique, « Recadrer le plan » permet de le corriger) :
   cadrage, vérification, échelle, entrée et direction.
2. Bouton **Suivi** (posé sur le plan, ou en haut après validation).
3. **« Tester avec de fausses données »** : si l'échelle et l'entrée sont définies, les binômes
   suivent les couloirs du plan (trajets différents à chaque lancement) ; sinon, trajets fixes
   du § 6.4. Les alarmes se déclenchent aux mêmes instants.
4. **Recalage sur les murs** : « Aucun », « Murs » ou « Particules », à changer en cours de route
   pour comparer. Les portes détectées ne laissent passer qu'une fois confirmées.

La version de Paul avant intégration se lance avec `git switch --detach origin/main` puis
`corepack pnpm install`. Utiliser alors un autre port (`… dev --port 5174`) pour ne pas mélanger
les bases locales.
