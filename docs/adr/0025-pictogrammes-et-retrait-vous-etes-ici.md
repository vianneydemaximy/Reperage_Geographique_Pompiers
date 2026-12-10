# ADR 0025 — Pictogrammes des équipements et retrait de « Vous êtes ici »

Date : 2026-12-10. Statut : accepté.

## Décision

1. Chaque type d'équipement a un pictogramme (`assets/pictograms/`, origines dans
   `assets/CREDITS.md`) : ISO 7010 quand la norme en a un, dessin maison sinon. L'extincteur vient
   de Flaticon (choix de l'équipe, source à mentionner).
2. « Vous êtes ici » ne sert pas au COS : l'élément quitte le format (schéma **0.2.0**, les plans
   0.1.0 sont migrés à la lecture). Le moteur repère toujours la pastille bleue, uniquement pour
   retirer des murs le trait qui la relie au dessin.

## Reste à faire

- L'export SVG écrit encore les abréviations (E, RIA…).
