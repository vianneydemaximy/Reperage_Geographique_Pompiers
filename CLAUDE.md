# Conventions du projet (pour Claude Code et les humains)

## Règles absolues

- **Ne jamais modifier, déplacer ni renommer les fichiers de `plans/`.**
- Hors ligne d'abord : la chaîne photo → plan doit fonctionner sans réseau. Seule exception :
  la lecture optionnelle du plan (zone, murs et portes) par une IA en ligne (ADR 0029), jamais bloquante.
- Vérifier la licence de toute nouvelle dépendance, modèle ou jeu de données (dépôt public).
  Interdits sans ADR : AGPL/GPL (ex. Ultralytics YOLO), données non commerciales (CubiCasa5K
  seulement pour la recherche).
- Interface et documentation **en français** ; identifiants de code **en anglais**.
- Toute décision structurante → une ADR courte dans `docs/adr/` (numérotée).

## Architecture

- `packages/plan-schema` : **source de vérité** du format. Modifier `src/schema.ts` (Zod), puis
  `pnpm --filter @reperage/plan-schema generate-schema` (un test vérifie que le JSON Schema est à
  jour). Toute rupture de format → incrémenter `SCHEMA_VERSION` et ajouter une migration dans
  `validate.ts`.
- `packages/plan-engine` : fonctions pures prenant `cv` en paramètre (`src/steps/*`), orchestrées
  dans `pipeline.ts`. Géométries produites **en pixels de l'image redressée** ; la conversion en
  mètres est faite par l'appelant (`pixelsToMeters`). Points d'entrée : `.` (commun),
  `./browser` (Web Worker, décodage, PDF, OCR), `./node` (CLI, tests).
- `apps/tablet` : React sans logique métier. Logique pure dans `src/domain` (testée), cas
  d'usage dans `src/app/actions.ts`, services (IndexedDB, pipeline) dans `src/services`, état
  dans `src/store` (zustand ; `planStore` = historique annuler/rétablir).
- Repère du plan : mètres, origine coin haut-gauche de l'image redressée, **y vers le bas**.

## Pièges connus

- OpenCV.js (`@techstark/opencv-js`) exporte `then` : ne jamais `await import()` le module
  directement. Navigateur : `cv/opencv-box.ts` ; Node/vitest : `src/node.ts` (`require`).
- Toujours libérer les `cv.Mat` (`withMats`), sinon fuite de mémoire WASM.
- Ne jamais ajouter de propriété à un proxy Comlink (DataCloneError).
- OCR : Tesseract en mode PSM 11 (texte épars) sur l'image redressée **brute** (le CLAHE
  dégrade la lecture, mesuré).

## Qualité

- TypeScript strict, ESLint, Prettier (`pnpm lint`, `pnpm typecheck`, `pnpm format:check`).
- Tests : `pnpm test` (Vitest) ; `cd ml && python -m uv run pytest` ; `ruff check` / `ruff format`.
- Tests de non-régression du pipeline sur les vraies photos dans
  `packages/plan-engine/test/pipeline.test.ts` : ajuster les seuils seulement en le justifiant.
- Mesurer avant d'affirmer : `pnpm engine:run`, `pnpm eval`, outil `debug-overlay`.

## Git

- Une branche et une PR par fonctionnalité (`feat/…`, `fix/…`, `docs/…`), Conventional Commits
  en anglais ou en français (`feat(engine): …`).
- Pas de push direct sur `main`.
