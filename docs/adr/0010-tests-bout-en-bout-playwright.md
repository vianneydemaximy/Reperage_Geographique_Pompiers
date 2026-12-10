# ADR 0010 — Tests de bout en bout avec Playwright

- Statut : proposé
- Date : 2026-12-04
- Décideurs : Paul Clark (software), proposition de l'assistant

## Contexte

Les critères de fin du PRD sont des parcours d'interface (« l'échelle est fixée en 2
touchers », « 4 pastilles bougent », « une détresse s'affiche en < 1 s »). Les tests Vitest
couvrent la logique pure, pas l'application réelle (OpenCV en Web Worker, IndexedDB, SVG).

## Décision

- `@playwright/test` (Apache-2.0), Chromium headless, sur la version **construite**
  (`vite preview`), fenêtre tablette 1180 × 820 tactile, thème sombre, service worker bloqué.
- Fichiers `apps/tablet/e2e/*.e2e.ts` (suffixe distinct pour que Vitest ne les prenne pas).
  Commande : `pnpm e2e` (construit puis teste). Job CI dédié.
- Les tests écrivent les **captures de démonstration** dans `docs/demo/` : elles sont
  régénérées à chaque exécution et versionnées (preuve visuelle jointe aux PR).

## Alternatives écartées

- Cypress : plus lourd, pas de vrai tactile ni de multi-onglets utile ici.
- Tests de composants React seuls : ne valident ni le Worker OpenCV ni le stockage.

## Conséquences

- ~150 Mo de navigateur à installer (`npx playwright install chromium`) en local et en CI.
- Les captures changent à chaque exécution : ne les committer qu'avec le lot concerné.
