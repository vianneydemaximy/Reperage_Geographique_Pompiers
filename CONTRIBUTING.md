# Contribuer

## Lancer le projet

```bash
corepack enable && pnpm install
pnpm dev                     # application sur http://localhost:5173
pnpm test                    # tous les tests TS
cd ml && python -m uv sync && python -m uv run pytest
```

Sur Windows, `uv` s'installe avec `python -m pip install --user uv` et s'appelle via
`python -m uv`.

## Branches et commits

- `main` est protégée : toujours passer par une **pull request** relue par au moins une
  autre personne.
- Une branche par fonctionnalité : `feat/engine-doors`, `fix/ocr-merge`, `docs/adr-scale`…
- Messages au format **Conventional Commits** :
  `feat(engine): detect stairs by hatching`, `fix(tablet): keep selection after undo`,
  `docs(adr): 0007 door width scale`, `test(schema): …`, `chore: …`.
  Portées usuelles : `schema`, `engine`, `tablet`, `ml`, `ci`, `docs`.
- Petites PR (< 400 lignes si possible), description : quoi, pourquoi, comment tester,
  captures d'écran pour l'UI, résultats de `pnpm eval` pour le moteur.

## Répartition conseillée (modules indépendants)

| Module                       | Contrat à respecter                                            |
| ---------------------------- | -------------------------------------------------------------- |
| `packages/plan-schema`       | Versionner (`SCHEMA_VERSION`) + migration pour tout changement |
| `packages/plan-engine/steps` | Fonctions pures `(cv, image, options) → éléments en px`        |
| `apps/tablet/src/domain`     | Fonctions pures testées, sans React                            |
| `apps/tablet/src/components` | Affichage seulement ; appelle `src/app/actions.ts`             |
| `ml/eval`                    | Lit `data/annotations` et `data/predictions`                   |

## Avant d'ouvrir une PR

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm format:check
cd ml && python -m uv run ruff check . && python -m uv run ruff format --check . && python -m uv run pytest
```

La CI (`.github/workflows/ci.yml`) exécute les mêmes commandes.

## Annoter un plan (vérité terrain)

1. Dans l'application, importer l'image de `plans/` et corriger soigneusement le plan
   (coins, murs, issues, équipements avec leur type, pièces et textes, échelle si connue).
2. **Plus → Exporter comme annotation** : le fichier porte le nom de l'image
   (`R.json` pour `R.jpg`).
3. Le copier dans `data/annotations/`, puis `pnpm eval` et joindre le rapport à la PR.

## Décisions d'architecture

Toute décision structurante fait l'objet d'une ADR dans `docs/adr/` (copier
`0000-modele.md`). Une ADR acceptée n'est pas modifiée : on en écrit une nouvelle qui la
remplace.

## Règles

- Ne jamais modifier ni déplacer les fichiers de `plans/`.
- Pas de dépendance réseau dans la chaîne de traitement, pas d'API payante.
- Vérifier les licences (dépôt public).
