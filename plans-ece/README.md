# Jeu de test « plans de l'école » (T-01, T-02)

Photos de plans d'évacuation **réels** prises à l'ECE, pour mesurer la numérisation sur notre
terrain de démonstration (PRD lot A4, cahier des charges §8.2 « jeu de test » et §8.5). Ce
dossier est séparé de `plans/`, qui ne doit jamais être modifié (voir ADR 0008).

> **État (10 décembre 2026) :** 21 photos d'un même plan (Eiffel 3, niveau 1), sans EXIF,
> versionnées avec l'accord de l'école (point 4 du protocole).

## Protocole de prise de vue (5 à 10 photos)

1. Choisir 2 à 4 plans différents (rez-de-chaussée, étage, sous-sol si possible).
2. Pour chaque plan, au moins : une photo **de face**, une **de biais (~30°)**, une **de biais
   (~45°)** ; si le plan est sous plexiglas, une avec **reflet** marqué (fenêtre, néons).
3. Téléphone tenu comme le ferait un chef d'agrès : debout, sans trépied, plan entier dans le
   cadre, flash désactivé (une photo avec flash en plus si reflets).
4. Pas de personne ni de visage dans le cadre (dépôt public). Demander l'accord de l'école.
5. Format JPEG d'origine (pas de capture d'écran ni de recadrage), **géolocalisation désactivée**
   dans l'appareil photo (les métadonnées EXIF partent dans un dépôt public).

## Nommage

`ece-<bâtiment>-<niveau>-<angle>-<condition>.jpg`, en minuscules sans accents, par exemple :

- `ece-e1-rdc-face-normal.jpg`
- `ece-e1-rdc-biais30-normal.jpg`
- `ece-e1-r1-biais45-reflet.jpg`

## Mesurer

```bash
pnpm engine:run:ece   # pipeline sur plans-ece/ (coins AUTOMATIQUES) → data/predictions-ece/
pnpm eval:ece         # + rapport Markdown dans ml/eval/reports/ece/ (temps, comptages)
pnpm test             # le test « jeu de test ECE » vérifie < 10 s par photo dès qu'il y a des photos
```

`engine:run:ece` détecte toujours les coins lui-même, même si une annotation existe : c'est ce
que mesure T-01 (temps jusqu'au premier plan, coins trouvés sans correction). Seuls les fichiers
`ece-*.jpg|png|webp` sont pris en compte ; le dossier de sortie est vidé à chaque passage.

Les **métriques de détection (T-02)** demandent une vérité terrain : annoter chaque plan dans
l'application, « Plus → Exporter comme annotation », copier le fichier dans `data/annotations/`
(voir `CONTRIBUTING.md`), puis `pnpm eval` (qui, lui, réutilise les coins annotés pour comparer
les éléments dans le même repère).

L'**écart d'échelle (T-02)** ne sort pas d'`eval:ece` (le moteur ne fixe pas l'échelle) : il se
mesure dans l'application et se note dans [`resultats.md`](resultats.md).
