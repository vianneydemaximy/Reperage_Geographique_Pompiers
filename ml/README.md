# `ml/` — évaluation et apprentissage automatique

Partie Python du projet de repérage géographique pour les pompiers. Aujourd'hui elle
sert à **mesurer la qualité du moteur de numérisation** (TypeScript) en comparant ses
prédictions à des plans annotés à la main. À terme, elle accueillera la génération de
données synthétiques et l'entraînement de modèles légers exportés en ONNX.

## Arborescence

```
ml/
├── pyproject.toml        # projet uv « reperage-ml » (numpy, pillow ; dev : pytest, ruff)
├── .python-version       # 3.11
├── uv.lock               # à versionner
├── eval/
│   ├── formats.py        # lecture annotations / prédictions, mètres → px redressés
│   ├── metrics.py        # métriques pures (appariement, masques, IoU, OCR, échelle, coins)
│   ├── evaluate.py       # CLI + rapport Markdown
│   └── reports/          # rapport-AAAA-MM-JJ-HHMM.md et latest.md
├── synth/README.md       # notes de conception du générateur synthétique
└── tests/                # pytest
```

## Données

- **Annotations** : `data/annotations/<radical-image>.json`, un `Building` au format
  plan-schema v0.1.0 (`packages/plan-schema/schema/plan.schema.v0.1.json`). Coordonnées
  en **mètres** (= px redressés × `metersPerPixel`). Si plusieurs niveaux, celui dont
  `source.fileName` a le même radical que l'image est retenu, sinon le premier.
- **Prédictions** : `data/predictions/<radical-image>.json`, écrites par la CLI du
  moteur. Coordonnées en **px de l'image redressée**. Si la taille redressée diffère de
  celle de l'annotation, les coordonnées sont mises à l'échelle proportionnellement (un
  avertissement est ajouté au rapport).

Les images de `plans/` ne doivent jamais être modifiées ni déplacées.

## Commandes (depuis `ml/`)

`uv` s'appelle via `python -m uv` sur les postes du projet.

```sh
python -m uv sync                       # crée .venv et installe les dépendances
python -m uv run python -m eval.evaluate  # évalue data/predictions vs data/annotations
python -m uv run python -m eval.evaluate --annotations ../data/annotations \
    --predictions ../data/predictions --out eval/reports --tol-ratio 0.015 --wall-tol-px 3
python -m uv run pytest                 # tests
python -m uv run ruff check .           # lint
python -m uv run ruff format .          # formatage
```

Sans prédiction, la CLI affiche un message et sort avec le code 0. Une prédiction sans
annotation est quand même rapportée (temps, comptages) avec la mention « pas de vérité
terrain ».

## Métriques

| Élément                                                      | Méthode                                                                                                                          |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Issues, portes, matériel, escaliers / ascenseurs (centroïde) | Appariement glouton un-à-un, tolérance = 1,5 % de la diagonale de l'image redressée → VP/FP/FN, précision, rappel, F1            |
| Matériel par type                                            | Score global indépendant du type + exactitude du type parmi les paires appariées + score par `equipmentType`                     |
| Murs                                                         | Rastérisation des polylignes avec leur épaisseur ; précision = part des px prédits dans la VT dilatée de 3 px, rappel symétrique |
| Cheminements                                                 | Polygones remplis + tracés épais (1 % de la diagonale) → IoU                                                                     |
| Textes (OCR)                                                 | Normalisation (minuscules, sans accents ni ponctuation) ; précision / rappel sur le sac de mots des `label` et `room.name`       |
| Échelle                                                      | Erreur relative de `metersPerPixel` ; « non estimée » si la méthode prédite est `provisional`                                    |
| Coins                                                        | Distance moyenne (px source) entre coins prédits et annotés, si les deux existent                                                |
| Temps                                                        | Par étape et total ; signalé au-delà de 10 s (objectif) et 60 s (maximum)                                                        |

Les agrégats sont des **micro-moyennes** (sommes des VP/FP/FN ou des pixels sur toutes
les images).

## Feuille de route ML

1. **Générateur synthétique** de plans d'évacuation (voir `synth/README.md`) : plans
   procéduraux, pictogrammes ISO 7010, styles variés, puis augmentations photo
   (perspective, reflets, flou, faible luminosité, JPEG). Les annotations sont produites
   directement au format plan-schema.
2. **Modèles légers** : détection des pictogrammes (issues, matériel), segmentation des
   murs et des cheminements, éventuellement détection des coins du plan. Entraînement
   Python, **export ONNX** pour exécution dans la PWA (onnxruntime-web) sur tablette.
3. **Boucle d'évaluation** : chaque modèle est jugé avec `eval/` sur les vraies photos
   annotées, jamais seulement sur le synthétique.

## Licences — points de vigilance

- **Ultralytics YOLO (v5/v8/v11…) est sous AGPL-3.0** : l'intégrer (ou ses poids) dans
  l'application imposerait de publier le code de toute l'application sous AGPL. Préférer
  des détecteurs sous licence permissive (Apache-2.0 / MIT), par ex. **RT-DETR**
  (implémentation officielle, Apache-2.0) ou **YOLOX** (Apache-2.0). Vérifier aussi la
  licence des poids pré-entraînés.
- **CubiCasa5K est sous CC BY-NC 4.0** : usage non commercial uniquement → réservé à la
  recherche / aux expériences ; ne pas livrer de modèle entraîné dessus dans un produit
  commercial.
- **Pictogrammes ISO 7010** : la norme elle-même n'est pas libre ; les SVG de Wikimedia
  Commons ont des licences **variables selon le fichier** (domaine public, CC BY-SA…).
  Vérifier et consigner la licence de chaque fichier utilisé par le générateur.
- Dépendances actuelles : numpy (BSD-3), Pillow (MIT-CMU / HPND), pytest (MIT),
  ruff (MIT).
