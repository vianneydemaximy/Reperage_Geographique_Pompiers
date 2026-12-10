# Suivi en direct : message station → tablette, transport, simulateur

Paquet : `packages/tracking` (`@reperage/tracking`). Source de vérité du contrat :
`packages/tracking/src/message.ts` (Zod). Choix argumentés :
`docs/adr/0009-transport-station-tablette.md`. Exigences : PRD §B1 et §B3, cahier des charges
§8.4 (« Format du message radio »), EF-A1 à EF-A4, EF-D3/D4.

> **À valider avec l'équipe intégration (Vianney, Mahmoud)** : format du message, transport
> WebSocket, URL par défaut. Tant que la station n'existe pas, la fausse station
> (`pnpm station:sim`) en est le comportement de référence.

## 1. Message de position

La station envoie, pour chaque pompier et à chaque émission (1 à 2 Hz), un objet JSON :

| Champ        | Type                                                       | Unité         | Sens                                                                                            |
| ------------ | ---------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `deviceId`   | chaîne, 1 à 64 caractères                                  | —             | Numéro de l'équipement (du pompier). Toujours une chaîne : `"3"`, pas `3`.                      |
| `seq`        | entier ≥ 0                                                 | —             | Numéro de séquence, croissant par boîtier. Un trou = paquet(s) perdu(s).                        |
| `x`          | nombre fini                                                | m             | Position **cumulée** depuis le point d'entrée, vers la **droite** du pompier au départ.         |
| `y`          | nombre fini                                                | m             | Position **cumulée** depuis le point d'entrée, vers l'**avant** du pompier au départ.           |
| `heading`    | nombre fini                                                | degrés        | Cap : 0 = avant initial, sens horaire vu de dessus (90 = à droite). Ramené dans [0, 360).       |
| `floor`      | entier                                                     | étages        | Écart d'étages depuis le niveau de l'entrée (+1 = un étage au-dessus, −1 = sous-sol).           |
| `status`     | `"normal"` \| `"prealarm"` \| `"distress"` \| `"immobile"` | —             | Statut de la balise ceinture (voir §3).                                                         |
| `battery`    | nombre 0 à 100                                             | %             | Niveau de batterie de la balise.                                                                |
| `receivedAt` | nombre                                                     | ms (tablette) | **Ajouté par la tablette** à la réception (horloge de la tablette). La station ne l'envoie pas. |

- **Positions cumulées, pas de dx/dy** (cdc §8.4) : un paquet perdu ne décale pas la
  trajectoire, il manque seulement un point.
- Les champs inconnus sont ignorés (la station peut ajouter `rssi`, etc. sans casser la tablette).
- Un message invalide est rejeté seul, compté et décrit en français avec le champ fautif ; les
  autres messages de la même trame sont gardés.

Exemple, un message par trame :

```json
{
  "deviceId": "3",
  "seq": 128,
  "x": -1.42,
  "y": 10.05,
  "heading": 270.5,
  "floor": 0,
  "status": "normal",
  "battery": 87
}
```

Exemple, un lot (tableau) dans une trame, accepté aussi :

```json
[
  {
    "deviceId": "1",
    "seq": 40,
    "x": 0.1,
    "y": 9.2,
    "heading": 0,
    "floor": 0,
    "status": "normal",
    "battery": 95
  },
  {
    "deviceId": "2",
    "seq": 38,
    "x": 3.5,
    "y": 10.5,
    "heading": 90,
    "floor": 0,
    "status": "distress",
    "battery": 91
  }
]
```

API : `parseStationPayload(data, receivedAt)` accepte une chaîne JSON ou une valeur déjà
décodée, un objet ou un tableau, et renvoie `{ messages, errors }` sans jamais lever d'exception.

## 2. Repère « pompier »

Procédure de départ (cdc §8.4) : le pompier se place **au point d'entrée de référence**, dans
l'encadrement de la porte, **face à l'intérieur du bâtiment**, et remet son boîtier à zéro.

```text
                      +y  (devant, au départ)
                       ▲
                       │      cap 0°
                       │
          cap 270° ◄───┼───► +x  (droite, au départ)   cap 90°
                       │
                       │      cap 180°
     ══════════════════●══════════════════  mur de façade
                 point d'entrée (origine)
                   extérieur du bâtiment
```

- Origine = point d'entrée de référence ; mètres ; +y = avant au départ ; +x = droite au départ.
- Cap `h` en degrés, sens horaire vu de dessus ; vecteur direction = `(sin h, cos h)`.
  Marcher vers +y donne 0, vers +x donne 90, vers −y donne 180.
- La conversion vers le plan (PRD §B2, côté application) utilise `referenceEntrance.position`,
  la direction d'entrée (`referenceEntrance.heading`, lot A3) et l'échelle du plan. Le cap de la
  centrale et l'orientation du plan doivent être alignés au départ, sinon la trajectoire tourne
  (cdc §8.4, points d'attention).

## 3. Statuts

| Statut     | Déclencheur (balise ceinture)                                       | Attendu sur la tablette (PRD §B5)     |
| ---------- | ------------------------------------------------------------------- | ------------------------------------- |
| `normal`   | —                                                                   | Pastille normale                      |
| `prealarm` | Immobilité depuis environ 20 s, pré-alarme sonore annulable (EF-D4) | Pastille signalée (proposition)       |
| `distress` | Appui sur le bouton de détresse (EF-D2)                             | Bandeau rouge, son, dernière position |
| `immobile` | Pied et buste immobiles 20 à 30 s : « homme à terre » (EF-D3)       | Bandeau rouge, son, dernière position |

**Perte de liaison** (EF-A4) : ce n'est pas un statut envoyé, c'est l'absence de message.
La tablette la déduit de l'âge du dernier `receivedAt` (seuil proposé dans le PRD : 5 s, à
confirmer). Les trous de `seq` mesurent les pertes de paquets.

## 4. Transport : WebSocket sur le Wi-Fi local de la station

- La station de réception crée un **Wi-Fi local sans Internet** ; la tablette s'y connecte et
  ouvre une WebSocket. La station **pousse** des trames **texte** JSON (un message ou un
  tableau de messages par trame). Les trames binaires UTF-8 sont aussi acceptées.
- **URL proposée par défaut : `ws://192.168.4.1:8080`** (IP par défaut d'un ESP32 en point
  d'accès, port 8080) — _à valider avec l'équipe intégration_.
- Fréquence : 1 à 2 messages par seconde et par pompier (cdc §8.4).
- Côté tablette, `WebSocketSource` se reconnecte seule après une coupure (2 s, puis 4, 8,
  plafonné à 10 s ; remis à 2 s après une connexion réussie) et compte les messages invalides.
- Pourquoi pas Bluetooth ou port série : Safari sur iPad n'a ni Web Bluetooth ni Web Serial
  (cdc §8.4). Si une tablette Chrome/Android est retenue, une `WebSerialSource` pourra être
  ajoutée derrière la même interface `PositionSource` (ADR 0009).

Interface commune (`src/source.ts`) :

```ts
interface PositionSource {
  readonly kind: string; // "simulated", "websocket"…
  start(onMessage: (m: PositionMessage) => void, onStatus?: (s: SourceStatus) => void): void;
  stop(): void; // idempotent ; start() deux fois n'émet pas en double
}
type SourceStatus = {
  state: "idle" | "connecting" | "open" | "closed" | "error";
  detail?: string;
  invalidMessages?: number;
};
```

## 5. Simulateur et scénarios

`simulate(scenario, options)` (fonction pure, déterministe) calcule toutes les émissions ;
`SimulatedSource` les joue en temps réel derrière `PositionSource`.

Options : `rateHz` (1 par défaut, de 0,5 à 4 ; exigence 1–2 Hz), `noiseM` (bruit gaussien sur x
et y, 0,1 m par défaut), `headingDriftDegPerMin` (dérive du cap : la trajectoire tourne autour de
l'origine, comme une centrale inertielle qui dérive), `packetLoss` (0 à 1 ; `seq` avance quand
même), `seed` (même graine ⇒ même sortie). `SimulatedSource` ajoute `speed` (accéléré), `loop`
(démo en boucle, `seq` reste croissant) et `now` (horloge de `receivedAt`).

Un scénario décrit, pour chaque pompier : `deviceId`, `label`, `speedMps` (0,8 m/s par défaut ;
sous ARI environ 0,5–1 m/s), `startS`, `path` (points `[x, y]` ou `[x, y, étage]` du repère
pompier, parcourus en ligne droite), `pauses`, `events` (changements de statut), `silences`
(liaison coupée ; sans `toS` = jusqu'à la fin), `batteryStart`, `batteryDrainPerMin`. Un champ
`defaults` facultatif donne les réglages conseillés (les options explicites priment).

**Source de vérité des scénarios : les fichiers `packages/tracking/scenarios/*.json`** (un
fichier par scénario, nommé par son `id`). `src/scenarios.ts` les importe et les valide au
chargement ; un test vérifie chaque fichier.

| `id`                     | Pompiers | Durée | Contenu                                                                                                |
| ------------------------ | -------- | ----- | ------------------------------------------------------------------------------------------------------ |
| `couloir-porte-detresse` | 1        | 60 s  | Couloir, porte de l'open space, arrêt à ~3,5 m, **détresse** ~5 s après l'arrêt (critère de fin §8.4). |
| `quatre-pompiers`        | 4        | 90 s  | Binôme A → bureau de direction ; binôme B → salle de réunion puis cuisine ; 5 % de pertes conseillées. |
| `perte-liaison`          | 2        | 60 s  | Le 2 entre dans le local serveur et se **tait** à 25 s ; le 1 continue.                                |
| `homme-a-terre`          | 1        | 60 s  | Arrêt en cuisine ; **pré-alarme** 20 s puis **immobile** 30 s après l'arrêt (EF-D3, EF-D4).            |

### Plan de démonstration (`DEMO_LAYOUT`)

Les scénarios sont dessinés pour un bâtiment fictif de 24 × 16 m (repère du plan : mètres, x à
droite, **y vers le bas** ; bande y ∈ [0, 2] hors bâtiment). Entrée de référence en (12, 16),
on entre vers le haut, donc `planX = 12 + x`, `planY = 16 − y` (`demoToPlan`, réservé aux tests).

```text
 x→ 0              10.5     13.5               24
y 2 ┌────────────────┬────────┬─────────────────┐
↓   │                │        │                 │
  5 │ Bureau         ▯        ▯ (5.5) Open space│
    │ direction      │        │                 │
  8 ├────────────────┤        │                 │
  9 │                │Couloir ├─────────────────┤
    │ Salle de       │        ▯ (10.5) Local    │
 12 │ réunion        ▯        ├──── serveur ────┤
    │                │        ▯ (14)  Cuisine   │
 16 └────────────────┴───▯────┴─────────────────┘
                       entrée (12, 16)        ▯ = porte (0,9 m ; entrée 1,4 m)
```

| Pièce            | Rectangle [minX, minY, maxX, maxY] | Porte (centre)  |
| ---------------- | ---------------------------------- | --------------- |
| Couloir          | [10.5, 2, 13.5, 16]                | entrée (12, 16) |
| Bureau direction | [0, 2, 10.5, 8]                    | (10.5, 5)       |
| Salle de réunion | [0, 8, 10.5, 16]                   | (10.5, 12)      |
| Open space       | [13.5, 2, 24, 9]                   | (13.5, 5.5)     |
| Local serveur    | [13.5, 9, 24, 12]                  | (13.5, 10.5)    |
| Cuisine          | [13.5, 12, 24, 16]                 | (13.5, 14)      |

Garantie testée (`test/scenarios.test.ts`) : sans bruit, chaque pompier finit dans la pièce
prévue, et chaque segment de chaque trajet reste dans le bâtiment et ne change de pièce qu'à
moins de 0,6 m du centre d'une porte (aucune traversée de mur).

## 6. Fausse station : `pnpm station:sim`

Serveur WebSocket (paquet `ws`) qui diffuse un scénario, **une trame texte JSON par message**,
à tous les clients connectés. Outil de développement et de démo, et comportement de référence
pour la vraie station.

```bash
pnpm station:sim                                   # quatre-pompiers, port 8080, 1 Hz, en direct
pnpm station:sim --scenario couloir-porte-detresse --rate 2 --loop
pnpm station:sim --scenario perte-liaison --noise 0.3 --loss 0.05 --drift 2
pnpm station:sim --list                            # liste des scénarios
```

Comme la vraie station devra le faire (ADR 0009), la fausse station envoie une trame de vie
`[]` quand elle n'a rien envoyé depuis 10 s (fin de scénario, attente d'un client).

Options : `--port 8080`, `--host 0.0.0.0`, `--scenario <id>`, `--rate <Hz>`, `--noise <m>`,
`--loss <0..1>`, `--drift <°/min>`, `--seed <n>`, `--speed <×>`, `--loop`, `--wait` (lancer le
scénario à la connexion du premier client). Au démarrage, le script affiche les URL à saisir sur
la tablette (`ws://<IP du poste>:<port>`) : le poste et la tablette doivent être sur le même
réseau Wi-Fi.

Mesure (poste de dev, `quatre-pompiers --rate 2`, client Node pendant 5 s, 3 s après le
lancement) : 32 trames reçues, cohérent avec 2 Hz × pompiers déjà partis moins ~5 % de pertes.

## Journal et export RETEX (B6)

Chaque réception (simulateur ou station) est enregistrée sur l'appareil (IndexedDB, tables
`trackingSessions` et `trackingMessages`), avec les acquittements d'alerte. Les messages sont
écrits par lots d'une seconde, et aussi quand la page est masquée ou fermée.

- Une session restée ouverte après une fermeture brutale est close à son dernier message et
  marquée « interrompue ».
- Un acquittement donné après l'arrêt de la réception revient à la dernière session.

Le panneau Suivi liste les sessions du plan :

- **Rejouer** : `ReplaySource` rejoue les messages par la même chaîne que le direct, avec les
  intervalles d'origine à ×1 (divisés par 2 ou 4 en ×2 / ×4 : une perte de liaison de 6 s peut
  alors ne plus s'afficher) ;
- **Exporter** : fichier `retex-<plan>-<date>.json`, format `reperage-retex` v1 :
  - `building` (version utilisée pour les pièces et version affichée pendant la session),
    `referenceEntrance`, `session` (source, début, fin, durée, `interrupted`) ;
  - `devices[]` : messages, paquets perdus, plus long silence, épisodes de perte de liaison
    (> 5 s, y compris une balise muette jusqu'à la fin : `linkLostAtEnd`), dernière position
    (mètres du plan, pièce, étage), batterie ;
  - `alerts[]` : pompier, type, heure, position, pièce, étage, délai d'acquittement (`null`
    si jamais acquittée) ;
  - `acknowledgements[]` et `messages[]` (messages bruts, `PositionMessage`) ;
  - `warning` : non nul si le plan n'a pas de repère complet (entrée, direction, échelle) ;
    alertes et pièces ne sont alors pas recalculées, seuls les messages bruts font foi.

Le bilan est calculé par `buildRetex` (`apps/tablet/src/domain/retex.ts`) avec la même logique
que l'affichage. Messages et acquittements sont rejoués dans l'ordre : un acquittement couvre
les alertes du pompier ouvertes à ce moment-là, jamais les suivantes. Les pièces sont calculées
sur la version du plan affichée pendant la session, si elle est encore dans l'historique.
Supprimer un plan supprime aussi son journal.
