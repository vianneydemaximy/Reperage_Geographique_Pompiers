# ADR 0002 — Format de données `plan-schema` (JSON versionné, mètres)

- Statut : accepté
- Date : 2026-11-15

## Contexte

Le plan doit être éditable, versionné, superposable plus tard aux positions IoT (donc **à
l'échelle**), et exportable vers des formats ouverts (SVG, GeoJSON, à terme OpenStreetMap).

## Décision

- **JSON maison versionné** (`schemaVersion: "0.1.0"`), inspiré de GeoJSON et d'OSM _Simple
  Indoor Tagging_. Structure : `Building` → `Level[]` → éléments (`wall`, `room`, `door`,
  `emergencyExit`, `evacuationRoute`, `stair`, `elevator`, `equipment`, `label`,
  `youAreHere`), chacun avec `confidence`, `status` (`auto`/`confirmed`/`manual`), `source`.
  Emplacement `layers` réservé aux couches dynamiques (non implémenté).
- **Zod est la source de vérité** : types TS (`z.output`), validation à l'exécution et
  JSON Schema généré (`schema/plan.schema.v0.1.json`, test de cohérence).
- **Repère** : mètres, origine au coin haut-gauche de l'image redressée du niveau, x vers la
  droite, **y vers le bas** (comme l'écran ; l'export GeoJSON inverse y).
- **Échelle provisoire** (validée par l'équipe) : avant étalonnage, 0,02 m/px, méthode
  `provisional`, incertitude 100 %. L'étalonnage ré-échelonne toute la géométrie du niveau
  (`rescaleLevel`) ; méthode, incertitude et points d'étalonnage sont enregistrés.
- L'image source, les coins et l'**homographie source → redressée** sont stockés par niveau :
  on peut toujours revenir à la photo.
- Migrations : `migrateBuilding()` ; on n'écrit jamais dans un ancien format.

## Alternatives écartées

- Stocker la géométrie en pixels + une transformation : plus simple pour l'édition mais ne
  respecte pas l'exigence « coordonnées en mètres » et complique les consommateurs (IoT).
- GeoJSON natif : pas de place naturelle pour niveaux, statuts, homographie ; gardé en export.
- IFC / IndoorGML : trop lourds pour une tablette et pour l'équipe.

## Conséquences

- Les exports SVG/GeoJSON sont triviaux ; l'export OSM demandera un géoréférencement.
- Un changement d'échelle modifie toutes les coordonnées (opération annulable).
