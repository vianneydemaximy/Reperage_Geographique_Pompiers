# Détection des portes : mesures (lot A2, EF-P4)

Mesures du 4 décembre 2026, branche `feat/door-detection`. Chiffres bruts, non arrondis à
l'avantage du lot. **Résultat : heuristique faible.** Elle trouve quelques vraies portes mais
produit plus de fausses détections que de vraies. Le Must EF-P4 reste garanti par l'outil
manuel « Porte » de l'éditeur ; chaque porte détectée arrive en statut `auto` avec une
confiance ≤ 0,6, donc dans la file « à vérifier ».

## Méthode

Code : `packages/plan-engine/src/steps/doors.ts`, appelé par `analyze()` après les murs (étape
chronométrée `doors`, désactivable par `AnalyzeOptions.doors = false`).

1. **Ouvertures entre murs colinéaires** (`findDoorGaps`, fonction pure) : pour chaque segment
   de mur axial (horizontal ou vertical) issu de `detectWalls`, on cherche le segment suivant sur
   la même ligne (coordonnée fixe égale à l'épaisseur près). L'intervalle entre les deux est une
   ouverture candidate.
2. **Filtres géométriques** (les bornes sont relatives au plus grand côté `side` de l'image
   redressée, car l'échelle n'est pas connue au moment de la détection) :
   - largeur entre `max(6 px ; 0,8 % side)` et `3,5 % side` ;
   - largeur ≥ 2 × épaisseur du mur ;
   - chaque mur encadrant ≥ 1,5 × la largeur de l'ouverture ;
   - aucun autre segment de la même ligne ne recouvre l'ouverture ;
   - aucun mur perpendiculaire ne traverse l'ouverture ni n'y aboutit (hors bords) : c'est une
     jonction de couloir ou une cloison entre deux pièces, pas une porte ;
   - à plus de 2 % de `side` du bord de l'image ;
   - murs dessinés en double trait : la même baie vue dans les deux traits est fusionnée.
3. **Vérification sur l'image** (`detectDoors`, OpenCV, `withMats`) : même binarisation que les
   murs ; on mesure la fraction de la bande du mur (épaisseur + 1 px de part et d'autre) qui
   contient un pixel sombre dans l'ouverture. Au-delà de 0,65, c'est un mur manqué ou une
   fenêtre en trait fin : rejeté.
4. **Sortie** : `door` avec `position` = centre de l'ouverture (px), `width` = longueur (px),
   `angle` = 0 (mur horizontal) ou π/2 (mur vertical), `swing: "unknown"`, confiance entre 0,3
   et 0,6.

### Comment les seuils ont été choisis

Largeurs mesurées sur les superpositions (px de l'image redressée) :

| Image (side)                      | Ouverture                        | Largeur      | % de side   | Vraie porte ?    |
| --------------------------------- | -------------------------------- | ------------ | ----------- | ---------------- |
| plan-evacuation-incendie-2 (1291) | porte cuisine / salle de réunion | 30 px        | 2,3 %       | oui              |
| plan-evacuation-incendie-2 (1291) | porte bureau compta              | ≈ 35 px      | 2,7 %       | oui              |
| plan-evacuation-incendie-2 (1291) | sortie vers l'escalier           | ≈ 70 px      | 5,4 %       | oui (baie large) |
| R.jpg (2000)                      | « DOOR #520 »                    | 37 px        | 1,85 %      | oui              |
| R.jpg (2000)                      | « DOOR #635 »                    | 38 px        | 1,9 %       | oui              |
| R.jpg (2000)                      | « DOOR #505 » (double)           | 55 px        | 2,75 %      | oui              |
| R.jpg (2000)                      | allées entre rayonnages          | 33 à 35 px   | 1,7 %       | **non**          |
| Building-graphics-08 (1293)       | portes de chambres               | ≈ 13 à 16 px | 1,0 à 1,2 % | oui              |

D'où la plage 0,8 % à 3,5 %. Le seuil « murs encadrants ≥ 1,5 × largeur » (au lieu de 0,5) a
réduit incendie-2 de 9 à 5 détections sans perdre la porte de la cuisine (les lettres du titre
et les cadres de légende ont des encadrants de 34 à 38 px). Le seuil de fraction sombre (0,65 au
lieu de 0,35) a récupéré les portes #635 et #505 de R.jpg (fractions 0,61 et 0,54, pictogrammes
dessinés contre la baie) au prix d'une fausse détection de plus. **Ces seuils ont été réglés sur
les mêmes images que celles évaluées** : il n'y a pas de jeu de test séparé.

### Arcs de battant

Non implémentés. Sur `plan-issue-de-secours.jpg`, le seul plan où les arcs sont nets, une porte
fait 5 à 6 px dans l'image redressée (side 807) : l'arc est effacé avec le texte par la
binarisation, et une détection de quarts de cercle (Hough) à cette taille n'aurait pas été
fiable dans la timebox d'une journée. Sur les autres plans, les portes ne sont pas dessinées
avec un battant.

## Résultats

### Comptages et temps (`pnpm engine:run`)

Temps mesurés sous Node (tsx) sur le Mac de développement, pas sur la tablette. Premier de trois
passages avec les réglages finaux ; les deux autres donnent les mêmes comptages, les temps
varient (R.jpg : total 452,7 à 465,5 ms, étape portes 24,6 à 25,9 ms ;
Building-graphics : étape portes 12,3 à 16,9 ms).

| Image                          | Image redressée | Portes | Murs (ms) | Portes (ms) | Total pipeline (ms) |
| ------------------------------ | --------------- | ------ | --------- | ----------- | ------------------- |
| Building-graphics-…-08.jpg     | 1293 × 1023     | 3      | 84,3      | 16,9        | 348,5               |
| OIP.webp                       | 446 × 317       | 2      | 9,4       | 1,8         | 29,7                |
| R.jpg                          | 2000 × 1344     | 15     | 114,3     | 25,9        | 465,5               |
| plan-evacuation-300x170.jpg    | 299 × 167       | 3      | 2,3       | 0,6         | 8,8                 |
| plan-evacuation-incendie-2.jpg | 1291 × 958      | 5      | 45,6      | 11,1        | 144,9               |
| plan-issue-de-secours.jpg      | 807 × 560       | 0      | 14,7      | 0,1         | 59,6                |
| plan_de_secours_1.jpg          | 559 × 276       | 3      | 6,6       | 1,5         | 25,4                |

L'étape `doors` coûte au plus 25,9 ms ; le total le plus long est 465,5 ms, loin de l'objectif
de 10 s.

### `pnpm eval`

`cd ml && uv run python -m eval.evaluate` (uv 0.10.10) : 7 prédictions évaluées, **0 avec
vérité terrain** (`data/annotations/` est vide). Le rapport (`ml/eval/reports/latest.md`) ne
donne donc que les comptages et les temps ci-dessus, aucune précision ni rappel.

### Contrôle visuel par l'agent, pas une vérité terrain

Comptage fait à l'œil sur les superpositions `debug-overlay` (portes entourées et numérotées),
avec zoom sur les photos d'origine. VP = vraie porte détectée, FP = fausse détection, FN = porte
visible sur le plan mais non détectée.

| Image                      | Détections | VP  | FP  | FN         | Commentaire                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ---------- | --- | --- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| plan-evacuation-incendie-2 | 5          | 1   | 4   | 2          | VP : porte de la cuisine. FP : lettre du titre « PLAN », trait au-dessus du pictogramme de sortie, bureaux de l'open space, légende. FN : porte du bureau compta (le mur au-dessus est sous le cheminement vert, blanchi par le masque couleur, donc pas de mur encadrant), sortie vers l'escalier (≈ 70 px, au-delà de 3,5 %). La porte du bureau direction n'est pas lisible sur la photo : non comptée. |
| plan-issue-de-secours      | 0          | 0   | 0   | ≈ 20       | Une vingtaine d'arcs de battant visibles (comptage approximatif). Portes de 5 à 6 px dans l'image redressée, sous le minimum de 6,5 px ; couloirs grisés binarisés comme des murs.                                                                                                                                                                                                                         |
| R.jpg                      | 15         | 3   | 9   | ≈ 10       | VP : portes extérieures #635, #520, #505. 2 détections plausibles non comptées en VP (ouvertures dans la cloison intérieure x ≈ 864, avec jambages), 1 indéterminée. FP : 5 allées entre rayonnages, 1 bout de rayonnage, cadre, légende, cartouche. FN : environ 10 portes étiquetées « DOOR #… » non détectées (étiquettes en partie illisibles).                                                        |
| Building-graphics-08       | 3          | 0   | 3   | ≈ 20       | FP : un trait dans la chambre 2112, cadre de la légende, cadre de l'image. Les portes des chambres (≈ 20) ne sont pas trouvées : à cette taille (≈ 13 px), les murs du couloir sont détectés comme des traits continus.                                                                                                                                                                                    |
| plan_de_secours_1          | 3          | 0   | 3   | non compté | Les 3 détections sont sur les cadres des panneaux, hors du plan (plan de ≈ 220 px de large).                                                                                                                                                                                                                                                                                                               |

**Total sur ces 5 images : 26 détections, 4 vraies portes, 19 fausses, 2 plausibles,
1 indéterminée.** Précision visuelle ≈ 15 % (23 % en comptant les plausibles). Le rappel est
très faible (≈ 4 portes trouvées sur plus de 50 visibles).

Autres constats :

- 10 des 19 fausses détections sont **hors du bâtiment** (titre, légende, cadres, cartouche).
- La confiance n'est **pas** discriminante : les vraies portes d'issue de R.jpg ont 0,38 à 0,48,
  les allées entre rayonnages 0,60 (pictogramme contre la baie → fraction sombre plus élevée).
  Elle sert seulement à ordonner la file « à vérifier ».

Superpositions réduites : [`docs/demo/portes-plan-evacuation-incendie-2.png`](demo/portes-plan-evacuation-incendie-2.png)
et [`docs/demo/portes-R.png`](demo/portes-R.png) (cercles magenta numérotés = portes détectées).

Reproduire :

```sh
pnpm engine:run                      # comptages et temps par image
pnpm --filter @reperage/plan-engine debug-overlay "$PWD/plans/R.jpg" /tmp/R.png
cd ml && uv run python -m eval.evaluate
```

## Limites

- Dépend entièrement des murs détectés : un mur manqué (sous un aplat coloré, trop fin, grisé)
  supprime la porte, un trait de mobilier ou de légende pris pour un mur crée une fausse porte.
- Seuls les murs horizontaux et verticaux sont exploités (pas de porte dans un mur oblique).
- Bornes relatives à la taille de l'image et non au bâtiment : un plan qui n'occupe qu'un tiers
  de la photo a des portes sous le minimum.
- Pas de sens d'ouverture (`swing: "unknown"`), pas de distinction porte / baie libre / issue.
- Seuils réglés sur les images évaluées, sans vérité terrain : les chiffres ci-dessus sont
  optimistes par construction.

## Ce qui l'améliorerait (par gain attendu)

1. **Restreindre à l'emprise du bâtiment** (plus grande composante du réseau de murs, ou zone
   indiquée par l'utilisateur au recadrage) : supprimerait 10 des 19 fausses détections
   mesurées.
2. **Bornes en mètres une fois l'échelle connue** (lot A1) : ne garder que 0,7 à 1,0 m (1,8 m
   pour une double porte) au lieu d'une plage relative à l'image.
3. **Murs sous les aplats colorés** : ne pas blanchir les pixels sombres d'un cheminement vert
   (porte du bureau compta manquée).
4. **Vérité terrain** : annoter 3 ou 4 plans dans `data/annotations/` pour que `pnpm eval`
   donne précision et rappel, puis régler les seuils sur un jeu séparé.
5. **Arcs de battant** sur des photos plus résolues (plans de l'école) ; à mesurer avant d'y
   investir.

## Effet sur l'échelle par les portes (A1)

L'estimation « Estimer avec les portes » prend la médiane des largeurs des portes détectées.
Vu la précision mesurée ci-dessus (≈ 15 %), elle ne revendique ±10 % qu'avec **au moins 3
portes confirmées** par l'opérateur (seules les confirmées sont alors utilisées). Avec des portes
non vérifiées, l'incertitude enregistrée est ±30 % et le bouton indique combien restent « à
vérifier » ; avec moins de 3 portes, toutes confirmées, ±20 %. Ces seuils sont une proposition,
**à valider par l'équipe**. Une nouvelle analyse (coins ou prétraitement modifiés) remplace les
portes « auto » au lieu de les dupliquer ; les portes confirmées ou manuelles sont conservées.
