# PRD — Software tablette (numérisation du plan + suivi en direct)

PFE27-P-3513 · Groupe 1 · owner : **Paul Clark** · version 1 du 4 décembre 2026
Source : cahier des charges de Vianney (2 déc.), point d'équipe du 2 déc., code de ce dépôt.

## 0. Le cadre en 5 lignes

- **Rendu Jalon 3 : lundi 14 décembre, 18h.** Passage officiel : jeudi 17 décembre, 8h30.
- Le dépôt marche déjà : photo → plan redressé en 2 à 2,5 s, éditeur, OCR, validation, exports. 52 tests verts.
- **On ne réécrit rien.** On comble les trous des exigences Must, puis on ajoute la vue « suivi en direct ».
- **Critère de réussite :** démo de bout en bout sur un plan de l'école, avec le simulateur si le matériel n'est pas prêt.
- Les conventions de `CLAUDE.md` à la racine s'appliquent (plans/ intouchable, hors ligne, FR dans l'UI, ADR, branches).

## 1. Ce qui existe vs ce que demande le cahier des charges

| Exigence                                      | Prio               | État dans le dépôt                     | Action                        |
| --------------------------------------------- | ------------------ | -------------------------------------- | ----------------------------- |
| EF-P1 photo / import image / PDF              | Must               | ✅ fait                                | —                             |
| EF-P2 redressement + 4 coins manuels          | Must               | ✅ fait                                | —                             |
| EF-P3 luminosité, contraste, reflets          | Must               | ✅ fait                                | —                             |
| EF-P4 murs, **portes**, issues                | Must               | ⚠️ murs + issues oui, **portes non**   | **Lot A2**                    |
| EF-P5 échelle **porte 90 cm** ou 2 points     | Must               | ⚠️ 2 points oui, **porte non**         | **Lot A1**                    |
| EF-P6 correction manuelle + validation        | Should             | ✅ fait                                | —                             |
| EF-P7 escaliers, extincteurs, noms, recherche | Should             | ⚠️ noms + recherche oui, escaliers non | Hors scope sauf temps         |
| EF-P8 plusieurs niveaux                       | Should             | ⚠️ schéma oui, UI partielle            | Hors scope sauf temps         |
| EF-P9 orientation entrée + rotation           | Could              | ✅ fait                                | —                             |
| Format d'échange : **direction d'entrée**     | Must (intégration) | ❌ `referenceEntrance` n'a pas de cap  | **Lot A3**                    |
| EF-A1 pastille + fil d'Ariane en direct       | Must               | ❌                                     | **Lot B** (à confirmer, §6)   |
| EF-A2 pièce du binôme identifiable            | Must               | ❌                                     | **Lot B**                     |
| EF-A3 alerte détresse + dernière position     | Must               | ❌                                     | **Lot B**                     |
| EF-A4 perte de liaison                        | Should             | ❌                                     | **Lot B**                     |
| Simulateur de positions                       | Must (cdc 8.4)     | ❌                                     | **Lot B** (priorité 1 du lot) |
| EF-A6 rejouer / export RETEX                  | Could              | ❌                                     | Si temps                      |

## 2. Hors scope jusqu'au 14 décembre (ne pas ouvrir)

- Entraînement de modèles ML, tri des datasets, générateur synthétique (ADR 0004 « ensuite » : reporté).
- Sources OpenStreetMap (`plan-source.ts`), géoréférencement.
- Escaliers et multi-niveaux au-delà de l'existant.
- Map-matching (EF-L3) : côté intégration, et seulement si tout le reste tourne.
- Firmware, Meshtastic, station de réception : lots hardware / intégration.

## 3. Lot A — Fermer les Must de la numérisation (cible : 7 décembre)

**A1. Échelle par porte (EF-P5).** Nouvel outil « Échelle par porte » : l'utilisateur touche les deux montants d'une porte → `scale = 0.90 / distance_px`, `method: "doorWidth"`, `uncertainty: 0.1`. Réutiliser le code d'étalonnage 2 points existant avec une distance pré-remplie (modifiable). Si A2 détecte des portes, proposer la médiane de leurs largeurs en pixels comme estimation automatique.
_Terminé quand_ : sur `plan-evacuation-incendie-2.jpg`, l'échelle est fixée en 2 touchers, enregistrée avec sa méthode, et un test unitaire couvre le calcul.

**A2. Portes (EF-P4).** Approche heuristique, timeboxée à **1 jour** : chercher les ouvertures dans les murs détectés (interruption d'un mur entre deux segments colinéaires, largeur plausible 0,7 à 1,0 m une fois l'échelle connue, sinon en pixels relatifs) et/ou les arcs de battant. Chaque porte porte une `confidence` et passe dans la file « à vérifier ». L'outil d'ajout manuel de porte existe déjà dans l'éditeur (`EditPanel.tsx`) : c'est lui qui garantit le Must si l'heuristique est faible.
_Terminé quand_ : heuristique mesurée par `pnpm eval` sur les plans exploitables, résultat noté honnêtement (même faible).

**A3. Point et direction d'entrée (format d'échange).** Ajouter à `ReferenceEntranceSchema` un champ optionnel `heading` (radians, repère du plan : direction dans laquelle le pompier **entre** dans le bâtiment). UI : après avoir touché l'entrée des secours, une flèche à orienter (ou déduite de l'angle de la porte/issue, puis ajustable). Champ optionnel → pas de rupture, mais régénérer le JSON Schema et documenter dans `docs/schema.md`.
_Terminé quand_ : export JSON d'un plan validé contient image redressée (taille px), `scale`, murs, portes, issues, `referenceEntrance.position` + `heading`, niveau. C'est le contrat avec l'intégration (cdc 8.2).

**A4. Jeu de test réel.** 5 à 10 photos de plans d'évacuation **de l'école** (plusieurs angles, reflets), à ajouter dans un **nouveau** dossier (`plans/` est intouchable : proposer `plans-ece/` via ADR courte ou demander à Vianney). Mesurer T-01 / T-02 avec `pnpm eval`. À coordonner avec Joseph (protocole de test).

## 4. Lot B — Vue « suivi en direct » (cible : 10 décembre)

Nouveau mode de l'app, à côté de Modifier / Valider / Consultation : **Suivi**. Accessible seulement sur un plan validé avec échelle et entrée.

**B1. Contrat de message (figé J1 avec Vianney et Mahmoud).** Type TS dans un nouveau paquet `packages/tracking` (ou dans `plan-schema`), validé par Zod :

```ts
type PositionMessage = {
  deviceId: string; // numéro d'équipement
  seq: number; // détecte les paquets perdus
  x: number;
  y: number; // mètres depuis le point d'entrée, repère « pompier » (avant = +y du pompier au départ)
  heading: number; // degrés
  floor: number; // écart d'étages depuis l'entrée
  status: "normal" | "prealarm" | "distress" | "immobile";
  battery: number; // %
  receivedAt: number; // horodatage tablette (ms), ajouté à la réception
};
```

Position **cumulée** (pas de dx/dy), comme le prévoit le cdc.

**B2. Transformation repère pompier → plan.** Fonction pure dans `src/domain` : `toPlanPoint(msg, referenceEntrance, scale)` = rotation par `heading` d'entrée + translation au point d'entrée + mètres → px. Tests unitaires obligatoires (cas : avancer tout droit doit suivre la direction d'entrée ; tourner à 90° ; y vers le bas).

**B3. Transport abstrait.** Interface `PositionSource { start(onMessage); stop() }` avec deux implémentations :

1. `SimulatedSource` — **à faire en premier.** Rejoue des trajets scriptés (JSON : liste de points + statut + bruit/dérive réglable) pour 1 à 4 pompiers, à 1–2 Hz. Inclure un scénario « couloir + porte + détresse » et un « perte de liaison ». Sert au développement, aux tests et de **démo de secours**.
2. `WebSocketSource` — la station de réception expose un Wi-Fi local sans Internet et pousse les messages JSON en WebSocket. Recommandé car c'est la seule option qui marche sur iPad (Safari n'a ni Web Bluetooth ni Web Serial ; cf. cdc 8.4). **Décision à valider avec l'intégration** ; si Chrome/Android est retenu, ajouter `WebSerialSource` derrière la même interface.

**B4. Affichage (EF-A1, A2).** Sur le plan existant (`PlanCanvas`) : une pastille par pompier (couleur + numéro, grosse cible tactile), fil d'Ariane (dernières N positions), étage, âge du dernier message. Pièce courante : si le point tombe dans un polygone `room`, afficher son nom ; sinon le label OCR le plus proche.

**B5. Alertes (EF-A3, A4).** Statut `distress` ou `immobile` → bandeau rouge plein écran en haut + son + pastille qui clignote à la dernière position, acquittement par toucher. Aucune donnée depuis > 5 s (valeur à confirmer) → pastille grisée + « liaison perdue ».

**B6. Si temps (Could).** Journal des messages reçus dans IndexedDB + bouton « Rejouer » + export JSON (RETEX).

_Terminé quand_ : avec le simulateur, 4 pastilles bougent à 1–2 Hz sur un plan de l'école, la pièce affichée est la bonne sur le scénario couloir + porte, une détresse s'affiche en < 1 s avec sa position, et une perte de liaison est signalée.

## 5. Planning

| Dates           | Quoi                                                                                  | Dépend de           |
| --------------- | ------------------------------------------------------------------------------------- | ------------------- |
| ven 4 – sam 5   | Setup, lecture du dépôt, **figer B1 (message) + B3 (transport) avec Vianney/Mahmoud** | —                   |
| sam 5 – lun 7   | Lot A (A1, A3 d'abord, puis A2 timeboxé, A4 en parallèle)                             | —                   |
| lun 7 – jeu 10  | Lot B (B3 simulateur → B2 → B4 → B5)                                                  | A3 pour B2          |
| jeu 10 – ven 11 | Brancher les vrais messages de la station avec Vianney                                | hardware + firmware |
| sam 12 – dim 13 | Tests T-01, T-02, T-07, T-08, T-09 avec Joseph ; corrections ; script de démo         | intégration         |
| **lun 14, 18h** | Rendu Jalon 3                                                                         | —                   |
| mar 15 – mer 16 | Répétition démo (simulateur en secours)                                               | —                   |

## 6. Points à trancher avec l'équipe

1. **Qui code la vue « suivi en direct » ?** Le cdc la met dans le lot intégration (Vianney) ; l'appel du 2 déc. te donne « software, visualisation et analyse ». Proposition : toi l'UI de suivi + simulateur dans l'app tablette, Vianney le firmware, la station et le décodage vers `PositionMessage`.
2. **Transport station → tablette** (B3) et **tablette utilisée** (iPad ou Android).
3. **Seuils manquants du cdc** : délai de perte de liaison, latence max d'affichage, erreur de position acceptée.
4. **Accès au dépôt** : être ajouté collaborateur par Vianney (pas de push sur `main`, une branche + PR par lot).
