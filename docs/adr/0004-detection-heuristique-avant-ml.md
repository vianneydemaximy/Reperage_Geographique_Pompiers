# ADR 0004 — Détection heuristique d'abord, modèles entraînés ensuite (et licences)

- Statut : accepté
- Date : 2026-11-15

## Contexte

Seulement 7 photos réelles (dont 2 vignettes inexploitables et 3 plans non français), aucun
jeu annoté, démo dans 3 jours. Interdiction des API d'IA payantes. Dépôt public.

## Décision

1. **Maintenant** : vision classique, sans apprentissage.
   - Couleurs NF X 08-070 / ISO 7010 en HSV après balance des blancs : vert compact →
     issue de secours ; vert allongé/étendu → cheminement ; rouge compact → matériel
     incendie (type « à préciser ») ; bleu compact → candidat « Vous êtes ici ».
   - Murs : pixels colorés blanchis, binarisation Otsu, suppression des petites composantes
     (texte), ouverture morphologique horizontale/verticale, fusion colinéaire, Hough pour
     les obliques.
   - Chaque détection porte une **confiance** ; l'éditeur sert à corriger **et** à annoter.
2. **Ensuite** : modèles légers (segmentation des murs, détection des pictogrammes et des
   portes) entraînés en PyTorch sur nos annotations + un **générateur synthétique**, exportés
   en **ONNX** et exécutés avec ONNX Runtime Web (WebGPU sinon WASM). Évaluation
   reproductible avec `ml/eval`.

## Licences

| Élément                           | Licence              | Décision                                             |
| --------------------------------- | -------------------- | ---------------------------------------------------- |
| OpenCV.js, pdf.js, Tesseract.js   | Apache-2.0           | Utilisés                                             |
| Modèles Tesseract `fra`, `eng`    | Apache-2.0           | Embarqués (`@tesseract.js-data`, MIT pour le paquet) |
| ONNX Runtime Web                  | MIT                  | Prévu                                                |
| Ultralytics YOLOv5/v8/11          | **AGPL-3.0**         | **Écarté** (contaminerait l'application)             |
| RT-DETR (Paddle / HF), YOLOX      | Apache-2.0           | Candidats pour la détection de pictogrammes          |
| CubiCasa5K                        | **CC BY-NC 4.0**     | Recherche seulement, pas dans un produit diffusé     |
| Pictogrammes ISO 7010 (Wikimedia) | Variable par fichier | Vérifier chaque fichier avant usage (générateur)     |

## Conséquences

- Qualité très dépendante du style du plan ; d'où le placement des coins sur le dessin
  seul, la file « à vérifier » et l'édition manuelle soignée.
- Les classes fines (RIA, déclencheur, coupures…) et les portes/escaliers attendent les modèles.
