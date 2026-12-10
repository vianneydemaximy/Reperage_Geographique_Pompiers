# ADR 0019 — Direction d'entrée alignée sur les murs, jauge d'orientation, réinitialisations

- Statut : accepté
- Date : 2026-12-09
- Complète : ADR 0017 (suivi des binômes), ADR 0018 (recalage sur les murs)

## Contexte

La position d'un binôme sur le plan dépend de la direction « droit devant » à l'entrée de
secours (ADR 0017). Jusqu'ici elle visait le centre du plan, ce qui donnait un trajet de biais
dès que l'entrée n'était pas en face du centre. Une erreur de quelques degrés sur cette
direction déplace le point de plusieurs mètres après quelques dizaines de mètres de marche.
Le chef doit aussi pouvoir repartir de zéro pendant une démonstration ou une intervention.

## Décision

- **Direction d'entrée alignée sur les murs** (`dominantWallAxis`, `planFrameFor` dans
  `domain/beaconFrame.ts`) :
  - on prend les murs à moins de `entryWallRadiusM` (4 m, puis 8 m) de l'entrée ;
  - on calcule leur orientation dominante modulo 90°, par une moyenne des angles × 4 pondérée par
    longueur, confiance et proximité ;
  - parmi les quatre directions de cette grille, on garde celle qui est la plus proche de
    « entrée → centre du plan », pour que la flèche vise bien l'intérieur ;
  - si les murs ne sont pas assez cohérents (indice < 0,3), on revient à la visée du centre ;
  - une direction fixée dans la config (`entryHeadingDeg`) reste prioritaire.

  Le panneau indique la source retenue et une flèche orange la montre sur le plan.

- **Jauge d'orientation par binôme** (`TeamCalibration.rotationDeg`) : la jauge fait tourner tout
  le trajet du binôme autour de son point de départ, de −180° à +180°, avec des pas de 1° et 5°.
  Ce réglage corrige l'axage propre à chaque binôme sans toucher à la config commune, et
  « Engager » le conserve.
- **« Réinitialiser le tracé »** : efface les traînées (brutes et recalées). Positions,
  réglages, alarmes et entrée sont conservés.
- **« Réinitialiser l'opération »** (avec confirmation) :
  - remet le suivi à zéro et supprime l'entrée de secours du plan, ce qui est une modification
    annulable par Ctrl+Z ;
  - le prochain toucher en mode Suivi place le nouveau point de départ ;
  - les binômes encore actifs sont engagés à leur première trame suivante, sans avoir à
    rallumer les pieds.

## Alternatives écartées

- Demander au chef de saisir l'angle d'entrée à chaque opération : lent et source d'erreur.
- Une transformée de Hough sur l'image autour de l'entrée : redondante, puisque les murs sont
  déjà vectorisés.
- Garder l'entrée lors de la réinitialisation de l'opération et proposer seulement de la
  déplacer : la demande était de la replacer explicitement à chaque nouvelle opération.

## Conséquences

- Sur un bâtiment orthogonal, le trajet part parallèle aux couloirs sans aucun réglage.
- Si les murs près de l'entrée sont faux (mauvaise détection), la flèche orange le montre :
  corriger avec la jauge ou fixer `entryHeadingDeg`.
- La réinitialisation de l'opération modifie le plan (entrée supprimée). C'est voulu, et
  annulable.
