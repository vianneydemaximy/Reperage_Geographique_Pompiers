# ADR 0029 — Plusieurs étages et changement d'étage en suivi

- Statut : accepté
- Date : 2026-12-14

## Contexte

Un bâtiment a un plan par étage, chacun avec sa photo, donc son repère et son échelle. La
balise ne détecte pas encore l'étage de façon fiable : c'est le COS qui l'indique.

## Décision

1. Barre d'étages toujours visible, avec « + Étage ».
2. En suivi, un bouton par étage sur la fiche du binôme.
3. Le binôme réapparaît **à la même place relative** dans le rectangle englobant les murs
   (à défaut, dans l'image entière). « Recaler » corrige.
4. Direction d'entrée commune à tous les étages : le cap ne change pas en montant.
5. Le trajet et les victimes de l'étage quitté sont **figés** : un recalage ultérieur ne les
   déplace pas.
6. L'incertitude n'est pas remise à zéro par un changement d'étage.

## Limites

- Suppose des plans de même orientation et de même contour.
- Des murs détectés à tort (cadres de légende) faussent le contour : les supprimer à l'étape
  Vérification. Observé sur `plan-evacuation-incendie-2.jpg` avec `plan_de_secours_1.jpg`
  (deux bâtiments différents, utilisés pour l'essai).
- Le trajet figé est celui affiché au moment du départ de l'étage.

## Suite possible

Aligner les étages sur une cage d'escalier touchée sur les deux plans (plus fiable que le
contour).
