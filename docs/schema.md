# Format de données `plan-schema` v0.2.0

Source de vérité : `packages/plan-schema/src/schema.ts` (Zod). JSON Schema généré :
`packages/plan-schema/schema/plan.schema.v0.2.json` (`pnpm --filter @reperage/plan-schema generate-schema`).
Choix argumentés : `docs/adr/0002-format-plan-schema.md`.

La version 0.2.0 retire l'élément « Vous êtes ici » ; les plans 0.1.0 sont migrés à la lecture.

## Repère et unités

- Toutes les géométries sont en **mètres**, dans le repère local du niveau.
- Origine : coin haut-gauche de l'**image redressée** du niveau ; x vers la droite, **y vers le bas**.
- `pixel redressé × scale.metersPerPixel = mètres`.
- Pas de géoréférencement en v0.2 (l'export GeoJSON est en repère local, y inversé).

## Structure

```text
Building
├── schemaVersion   "0.2.0"
├── id, name, address?
├── site?                                                   lieu et données publiques (ci-dessous)
├── referenceEntrance? { levelId, elementId?, position, heading? }   entrée des secours
├── levels: Level[]
├── layers: Layer[]                                         réservé : positions IoT, zones de feu…
└── metadata { createdAt, updatedAt, author?, version, status: draft|validated, validatedAt? }

Level
├── id, label ("RDC", "R+1"… tel qu'écrit), order (0 = RDC, -1 = sous-sol)
├── source? { imageId, fileName?, pdfPage?, width, height,             image d'origine (px)
│             corners? [4 points px source : HG, HD, BD, BG],
│             homography [9 nombres, source → redressée],
│             rectifiedImageId?, rectifiedWidth, rectifiedHeight, preprocessing? }
├── scale { metersPerPixel, method, uncertainty, calibration? { p1, p2, distanceMeters } }
└── elements: PlanElement[]
```

`scale.method`, du plus au moins fiable : `scaleBar`, `dimension` (cote), `manual`,
`doorWidth` (estimation), `provisional` (défaut, 0,02 m/px, incertitude 1 = 100 %).

## Lieu (`site`, facultatif)

Renseigné quand le plan est associé à une adresse (voir `docs/adr/0028-adresse-et-fiche-batiment.md`) :
`banId?`, `location` [longitude, latitude] WGS 84, `fetchedAt`, `footprints[]` (bâtiments BD TOPO
retenus), `facts[]` (`key`, `label`, `value`, `source`), `notes?` et `imagery?` (identifiants des
deux images enregistrées et leur emprise). Ces degrés ne sont **pas** reliés au repère en mètres
du plan : le calage n'est pas encore fait.

## Entrée de référence et direction d'entrée

`referenceEntrance` est l'origine des trajectoires des pompiers (contrat avec l'intégration,
cahier des charges §8.2) :

- `position` : point d'entrée en mètres (repère du niveau `levelId`) ; `elementId` désigne la
  porte ou l'issue touchée, et la position la suit si elle est déplacée (à la validation) ;
- `heading` (optionnel) : **direction d'entrée** en radians dans le repère du plan (0 = vers +x,
  π/2 = vers +y, c'est-à-dire vers le bas) : le sens dans lequel le pompier entre. Une position
  `(x, y)` du repère pompier (x à sa droite, y devant lui au départ) devient
  `position + y·(cos h, sin h) + x·(−sin h, cos h)`. Voir `docs/adr/0007-direction-entree-repere-pompier.md`.

## Éléments

Champs communs : `id`, `kind`, `confidence` (0–1), `status` (`auto` détecté non vérifié,
`confirmed` vérifié, `manual` ajouté à la main), `source` (`auto` | `manual`), `note?`.

| `kind`            | Géométrie                                | Autres champs                                   |
| ----------------- | ---------------------------------------- | ----------------------------------------------- |
| `wall`            | `points` (polyligne ≥ 2)                 | `thickness` (m)                                 |
| `room`            | `polygon` (≥ 3, fermé implicitement)     | `name?` (OCR ou saisi)                          |
| `door`            | `position` (centre)                      | `width` (m), `angle` (rad), `swing`             |
| `emergencyExit`   | `position`                               | `angle`, `isFinal`, `label?`                    |
| `evacuationRoute` | `polygon?` (bande) et/ou `path?` (ligne) | `alternate` (tirets)                            |
| `stair`           | `polygon`                                | `connectsLevelIds`                              |
| `elevator`        | `polygon`                                | `connectsLevelIds`                              |
| `equipment`       | `position`                               | `equipmentType`, `isoCode?` (voir `legende.md`) |
| `label`           | `position` (centre du texte)             | `text`, `height?` (m), `roomId?`                |

## Exemple minimal

```json
{
  "schemaVersion": "0.2.0",
  "id": "b1",
  "name": "Bureaux Saint-Loubès",
  "levels": [
    {
      "id": "l1",
      "label": "1ER ETAGE",
      "order": 1,
      "scale": { "metersPerPixel": 0.02, "method": "provisional", "uncertainty": 1 },
      "elements": [
        {
          "id": "w1",
          "kind": "wall",
          "points": [
            [0, 0],
            [10, 0]
          ],
          "thickness": 0.2,
          "confidence": 0.8,
          "status": "auto",
          "source": "auto"
        },
        {
          "id": "e1",
          "kind": "emergencyExit",
          "position": [10, 5],
          "angle": 0,
          "isFinal": true,
          "confidence": 1,
          "status": "manual",
          "source": "manual"
        }
      ]
    }
  ],
  "layers": [],
  "metadata": {
    "createdAt": "2026-11-15T10:00:00Z",
    "updatedAt": "2026-11-15T10:00:00Z",
    "version": 0,
    "status": "draft"
  }
}
```

## Exports

- **JSON** : le `Building` tel quel (format natif, rechargeable). C'est le **format d'échange
  avec l'intégration** (voir ci-dessous).
- **Image redressée** (JPEG) : l'image dont les pixels sont décrits par `source.rectifiedWidth ×
rectifiedHeight` et `scale.metersPerPixel` (« Plus → Exporter l'image redressée »).
- **SVG** : un niveau, 1 unité = 1 m (`levelToSvg`).
- **GeoJSON** : repère local en mètres, y inversé, propriétés inspirées d'OSM Simple Indoor
  Tagging (`indoor=room`, `door=yes`, `entrance=emergency`, `level=*`…) (`buildingToGeoJSON`).
- **Annotation** : un seul niveau, `source.fileName = plans/<image>`, pour `data/annotations/`.

## Contrat avec l'intégration (cahier des charges §8.2)

| Champ du cahier des charges | Où dans le JSON exporté                                                               |
| --------------------------- | ------------------------------------------------------------------------------------- |
| Image (plan redressé, px)   | fichier « image redressée » + `levels[].source.rectifiedWidth/Height`                 |
| Échelle                     | `levels[].scale` : `metersPerPixel`, `method` (`doorWidth`, `manual`…), `uncertainty` |
| Murs                        | `levels[].elements[]` de `kind: "wall"` (`points` en mètres, `thickness`)             |
| Portes et issues            | `kind: "door"` (`position`, `width`, `angle`) et `kind: "emergencyExit"`              |
| Point d'entrée              | `referenceEntrance.position` (+ `levelId`, `elementId`)                               |
| Direction d'entrée          | `referenceEntrance.heading` (radians, repère du plan)                                 |
| Niveau                      | `levels[].label` (« RDC », « R+1 »…) et `order`                                       |

Mètres → pixels de l'image redressée : diviser par `scale.metersPerPixel`.

## Évolution

Toute modification incompatible incrémente `SCHEMA_VERSION` et ajoute une migration dans
`validate.ts` (`migrateBuilding`) ainsi qu'un nouveau fichier JSON Schema.
