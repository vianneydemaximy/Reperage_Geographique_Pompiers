# STATUS — software tablette (PRD `docs/PRD-software.md`)

> **Depuis l'intégration (ADR 0021), la partie « Suivi » de ce document est périmée** : la
> station WebSocket, le journal RETEX et leurs tests ont été remplacés par le suivi des balises
> (ADR 0017 à 0021).

Rendu Jalon 3 : **lundi 14 décembre 2026, 18h**. Mis à jour le 2026-12-04, à chaque lot. Les
chiffres sont des mesures réelles, avec la commande qui les produit, sans arrondi flatteur.
Tableau exigence → test : [`docs/exigences-tests.md`](docs/exigences-tests.md).

## Lots

Chaque lot a sa branche, empilée sur celle du lot précédent, et sa PR dans le fork
`paulclark-04/Reperage_Geographique_Pompiers` (voir « Décisions »).

Un lot est « fait » quand trois conditions sont remplies :

- `pnpm test && pnpm lint && pnpm typecheck && pnpm format:check && pnpm build` sont verts ;
- les e2e Playwright sont verts ;
- un sous-agent qui n'a pas écrit le code l'a relu contre le PRD et le cahier des charges, et
  ses remarques confirmées sont corrigées dans un commit `fix: apply review`.

| Lot | Branche                   | Objectif (PRD)                                                           | Critère de fin                                                                                 | État                         | PR  |
| --- | ------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------- | --- |
| L0  | `chore/status-and-format` | Base de travail : STATUS.md, PRD versionné, `format:check` vert          | Les 5 commandes vertes sur la base existante                                                   | fait                         | #1  |
| L1  | `feat/door-scale`         | A1 — échelle par porte 90 cm (EF-P5) + estimation par médiane des portes | 2 touchers fixent l'échelle `doorWidth` ±10 % ; tests du calcul                                | fait, relu                   | #2  |
| L2  | `feat/entrance-heading`   | A3 — `referenceEntrance.heading` (schéma, UI flèche, export)             | Export JSON d'un plan validé : image (px), échelle, murs, portes, issues, entrée + cap, niveau | fait, relu                   | #3  |
| L3  | `feat/door-detection`     | A2 — détection heuristique des portes (timebox 1 jour)                   | Heuristique mesurée (`pnpm engine:run`, `pnpm eval`), résultat noté honnêtement                | fait, relu (résultat faible) | #4  |
| L4  | `docs/plans-ece`          | A4 — jeu de test de l'école : dossier, protocole, commande de mesure     | ADR + protocole + mesure prête ; photos = **bloqué par l'équipe**                              | fait, relu (photos bloquées) | #5  |
| L5  | `feat/tracking-core`      | B1 contrat `PositionMessage`, B3 `PositionSource`, simulateur, WebSocket | Paquet `@reperage/tracking` testé : 3 scénarios, 1–4 pompiers, 1–2 Hz, WebSocket décodé        | fait, relu                   | #6  |
| L6  | `feat/tracking-view`      | B2 repère pompier → plan, B4 affichage, B5 alertes (mode **Suivi**)      | Simulateur : 4 pastilles à 1–2 Hz, bonne pièce, détresse < 1 s, perte de liaison ; captures    | fait, relu                   | #7  |
| L7  | `feat/tracking-replay`    | B6 (Could) — journal IndexedDB, rejouer, export RETEX (EF-A6)            | Une session simulée se rejoue et s'exporte en JSON                                             | fait, relu                   | #8  |
| L8  | `docs/final`              | README (ce qui marche + démo Suivi), tableau exigence → test             | Chaque Must du software relié à un test, ou marqué partiel / hors périmètre                    | fait, relu                   | #9  |

## Mesures (2026-12-04, poste de dev, Chrome / Chromium headless)

| Quoi                                                      | Valeur mesurée                                                                                                                                                                       | Commande / preuve                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Tests unitaires                                           | schéma 29, tracking 125, moteur 38, tablette 63 (255 au total, tous verts)                                                                                                           | `pnpm test`                                     |
| Tests de bout en bout                                     | 9 verts (échelle par porte, entrée + export, 5 Suivi, journal RETEX, station WebSocket)                                                                                              | `pnpm build && pnpm e2e`                        |
| Analyse d'une photo (sans décodage ni OCR)                | `R.jpg` (16 Mpx) 465 ms, `plan-evacuation-incendie-2` 139 ms (Mac de dev, 2026-12-04) ; « 2 à 2,5 s dans Chrome » = chiffre antérieur du README, non remesuré ; tablette non mesurée | `pnpm engine:run`                               |
| Détection des portes (A2)                                 | 26 détections pour 4 vraies portes sur 5 photos (≈ 15 % ; 23 % avec les plausibles) ; étape ≤ 26 ms                                                                                  | `docs/mesures-portes.md`                        |
| Échelle par porte (incertitude **déclarée**, non mesurée) | ±10 % (1 porte pointée ou ≥ 3 confirmées), ±20 % (< 3 confirmées), ±30 % (portes non vérifiées, à valider)                                                                           | `domain.test.ts`                                |
| Réception → bandeau de détresse                           | **8 et 9 ms** (2 exécutions)                                                                                                                                                         | `e2e/tracking.e2e.ts` (journal console)         |
| Fréquence affichée                                        | 1 à 2 Hz pour chacun des 4 pompiers via la fausse station (2,0 Hz sur la capture) ; 1 et 2 Hz ±10 % sur le simulateur                                                                | `e2e/station.e2e.ts`, `demo-tracking.test.ts`   |
| Perte de liaison                                          | non signalée à 29 s, signalée à 31 s pour un pompier muet depuis 25 s (seuil 5 s)                                                                                                    | `demo-tracking.test.ts`                         |
| Export RETEX d'une session simulée ×4                     | 117 messages, 1 alerte dans « Open space », délai d'acquittement mesuré                                                                                                              | `e2e/tracking-replay.e2e.ts`                    |
| Écart d'échelle sur place (T-02)                          | **non mesuré** : pas de photos de l'école                                                                                                                                            | `pnpm engine:run:ece`, `plans-ece/resultats.md` |

## Décisions prises (seul, faute de réponse ; à valider par l'équipe)

- **Dépôt** : le compte de Paul n'a pas le droit d'écriture sur
  `vianneydemaximy/Reperage_Geographique_Pompiers` (`permissions.push = false`). Les branches
  sont poussées sur le fork `paulclark-04/Reperage_Geographique_Pompiers`, avec des PR empilées
  **dans le fork** (base = lot précédent) pour garder des diffs lisibles. Aucune PR sur le dépôt
  de l'équipe, et donc aucun push sur `main`.
- **Format** : `ml/eval/reports/` (rapports générés) est ajouté à `.prettierignore`. La CI
  vérifie `format:check`.
- **Échelle par porte** (L1) : l'incertitude enregistrée suit la qualité de la mesure (voir
  Mesures). Les portes tracées à la main sont exclues de la médiane.
- **Direction d'entrée et repère pompier** (L2, ADR 0007) : pour le pompier, x va à droite et
  y vers l'avant, depuis l'entrée. Le cap est en degrés, 0 correspondant à la direction
  d'entrée. Les positions sont cumulées en mètres.
- **Portes détectées** (L3) : l'heuristique est **active par défaut**, chaque porte marquée
  « à vérifier » (confiance ≤ 0,6). Elle reste utile pour l'échelle une fois confirmée, mais
  la précision est faible.
- **Jeu de test de l'école** (L4, ADR 0008) : il est rangé dans `plans-ece/`, à part de
  `plans/`, qui reste intouché. Le protocole est dans `plans-ece/README.md`.
- **Transport** (L5, ADR 0009) :
  - interface `PositionSource` ; le `SimulatedSource`, puis le `WebSocketSource` sur le Wi-Fi
    local de la station ;
  - trames JSON, reconnexion automatique, liaison abandonnée après 5 s si la connexion ne
    s'établit pas ;
  - liaison jugée morte après 15 s sans trame : la station doit donc envoyer une trame de vie
    `[]` toutes les 15 s.
- **Suivi** (L6) :
  - perte de liaison après **5 s** sans message ;
  - une alerte n'est jamais rétrogradée : une détresse suivie d'une immobilité reste une
    détresse ;
  - un étage sans plan reste affiché sur le niveau d'entrée, avec l'étage indiqué ;
  - l'écran reste allumé pendant le Suivi (Wake Lock) ;
  - toute action qui efface l'affichage demande confirmation ;
  - revenir au Suivi après une modification du repère (échelle, entrée, rang des niveaux) efface
    les positions et alertes en mémoire, avec un message : elles étaient calculées dans
    l'ancien repère (les sessions restent dans le journal) ;
  - le suivi est refusé si deux niveaux ont le même rang d'étage (étage ambigu).
- **Journal** (L7) :
  - toutes les sessions (simulateur et station) sont enregistrées sur l'appareil ;
  - le RETEX est exporté au format `reperage-retex` v1 (`docs/tracking.md`) ;
  - supprimer un plan supprime aussi son journal ;
  - un acquittement couvre les alertes du pompier ouvertes à ce moment-là (bandeau continu),
    jamais les suivantes.
- **EF-A5** (marquage des pièces, Could) n'est **pas fait** : la priorité est allée à EF-A6,
  demandé par le PRD (B6).
- **Tests de bout en bout** (ADR 0010) : Playwright (Apache-2.0), job CI `e2e`.

## Bloqué par l'équipe

| Sujet                                                                                             | Qui                   | Bouchon en place                                                                                                               |
| ------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Accès en écriture au dépôt (collaborateur), puis PR des lots vers le dépôt de l'équipe            | Vianney               | Fork + PR empilées #1 à #10 dans le fork                                                                                       |
| CI GitHub : les workflows ne tournent pas dans le fork (aucune exécution sur les PR #1 à #10)     | Paul                  | Porte locale complète avant chaque commit (tests, lint, typecheck, format, build, e2e) ; activer Actions dans l'onglet du fork |
| **Vrais messages de la station** : format exact, URL et port, trame de vie toutes les 15 s        | Vianney, Mahmoud      | Fausse station `pnpm station:sim` = comportement de référence (`docs/tracking.md`, ADR 0009)                                   |
| Page en `https://` contre station en `ws://` (contenu mixte) ; tablette retenue (iPad ou Android) | Vianney               | Servir la PWA en `http://` local ou depuis la station ; test iPadOS à faire                                                    |
| **Photos des plans de l'école** (T-01, T-02) et distances mesurées au ruban                       | Équipe                | `plans-ece/` vide ; `pnpm engine:run:ece` et `plans-ece/resultats.md` prêts ; test sauté si vide                               |
| Seuils du cdc : perte de liaison (5 s proposé), latence max, erreur de position acceptée          | Équipe + chef d'agrès | Constantes `LINK_LOST_MS` (5 s), option `idleTimeoutMs` (15 s) ; latence mesurée 8 à 9 ms côté tablette                        |
| ADR 0007 (repère pompier) et ADR 0009 (transport) à valider avec l'intégration                    | Vianney, Mahmoud      | Statut « proposé »                                                                                                             |
| Portes détectées actives par défaut (précision ≈ 15 %) : garder ou désactiver ?                   | Équipe                | Actives, toutes « à vérifier »                                                                                                 |
| Tests sur la chaîne réelle (T-07, T-08, T-09) avec le matériel                                    | Joseph, intégration   | Mêmes critères vérifiés sur le simulateur (`demo-tracking.test.ts`, `e2e/tracking.e2e.ts`)                                     |

## Journal

- 2026-12-04 — Base mesurée : 52 tests verts (schéma 25, moteur 18, tablette 9), lint et
  typecheck verts, `format:check` rouge (9 Markdown) → corrigé en L0.
- 2026-12-04 — L1 à L6 : implémentés, relus par des sous-agents indépendants, corrigés, PR #2
  à #7 dans le fork.
- 2026-12-04 — L7 (journal, rejeu, RETEX) implémenté ; e2e enregistrement → export → rejeu
  vert. Relecture : acquittements mal attribués dans le RETEX (une détresse non acquittée
  sortait « acquittée »), version du plan, premiers messages non journalisés, sessions
  interrompues → corrigés (PR #8).
- 2026-12-04 — L8 relu : statuts trop optimistes corrigés (EF-P2, EF-P4, ENF-2, ENF-9 passés
  en partiel), incertitude d'échelle présentée comme déclarée et non mesurée, temps d'analyse
  remesuré (`R.jpg` 465 ms), script de démo précisé, e2e station durci (fréquence vérifiée
  pour les 4 pompiers), trame de vie ajoutée à la fausse station (PR #9).
- 2026-12-04 — Relecture de toute la pile (branche `fix/stack-review`, PR #10), défauts entre
  lots corrigés :
  - positions et alertes en mémoire effacées quand le repère du plan a changé (échelle, entrée) ;
  - numéros de version strictement croissants, une version n'est plus écrasée ;
  - bandeau d'alerte et anneau sur l'étage de l'alerte, pas sur l'étage actuel ;
  - fil d'Ariane d'un étage sans plan estompé ;
  - niveaux de même rang refusés pour le suivi ;
  - « Valider » désactivé pendant la lecture du texte ;
  - horloge du Suivi relancée en développement (StrictMode) ;
  - avertissement au rejeu d'une session enregistrée sur une autre version du plan. L8 : README, tableau exigence → test, e2e station WebSocket.
