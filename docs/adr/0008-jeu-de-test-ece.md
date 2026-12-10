# ADR 0008 — Jeu de test « plans de l'école » dans `plans-ece/`

- Statut : proposé (à valider avec l'équipe : Vianney pour le dépôt, Joseph pour le protocole)
- Date : 2026-12-04
- Décideurs : Paul Clark (software), proposition de l'assistant

## Contexte

Le PRD (lot A4) et le cahier des charges (§8.2, T-01, T-02) demandent un jeu de 5 à 10 photos
de plans d'évacuation de l'école, sous plusieurs angles et avec reflets. `plans/` contient les
photos d'origine du dépôt et ne doit **jamais** être modifié (règle absolue de `CLAUDE.md`) ;
les tests de non-régression en dépendent.

## Décision

- Nouveau dossier **`plans-ece/`** à la racine, avec son protocole de prise de vue et de nommage
  (`plans-ece/README.md`).
- Commandes dédiées : `pnpm engine:run:ece` (prédictions dans `data/predictions-ece/`, ignoré
  par git) et `pnpm eval:ece` (rapport dans `ml/eval/reports/ece/`). Les annotations restent
  dans `data/annotations/` (un fichier par nom d'image).
- Un test de `packages/plan-engine/test/pipeline.test.ts` exécute le pipeline sur chaque photo
  de `plans-ece/` (ignoré tant que le dossier est vide) et vérifie l'objectif ENF-2 (< 10 s).

## Alternatives écartées

- Ajouter les photos dans `plans/` : interdit, et casserait la comparaison avec les mesures
  existantes.
- Stockage hors dépôt (Drive) : la mesure ne serait plus reproductible par la CI ni par un
  autre groupe (dépôt public).

## Conséquences

- Le dépôt grossit de quelques Mo (photos de téléphone) : acceptable ; réduire à 3000 px de
  côté si besoin.
- Les photos doivent être exemptes de personnes (dépôt public).
