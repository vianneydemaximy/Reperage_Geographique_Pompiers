# ADR 0016 — Recalage des positions sur les murs (filtre particulaire)

- Statut : proposé, **à valider par l'équipe**
- Date : 10 décembre 2026

## Contexte

Le boîtier estime sa position en comptant ses pas (PDR). Les erreurs de cap (gyroscope) et de
longueur de pas s'accumulent : au bout de quelques minutes, la trace est décalée de plusieurs
mètres et traverse des murs (risque n°1 du projet). Le MoSCoW prévoit un recalage sur le plan
par filtre particulaire.

## Décision

`apps/tablet/src/domain/mapMatch.ts` (pur, testé), appliqué à chaque position reçue dans
`reduceMessage` quand le recalage est actif :

1. Chaque pompier est suivi par 200 hypothèses (position, biais de cap, vitesse de dérive du
   cap, facteur de longueur de pas).
2. À chaque position reçue, chaque hypothèse avance du déplacement mesuré, corrigé de son propre
   biais, avec un peu de bruit.
3. Les hypothèses qui traversent un mur (grille de 20 cm, murs détectés + 10 cm, portes et
   issues ouvertes) sont éliminées ; les survivantes sont dupliquées.
4. Position affichée = moyenne des survivantes (ou du groupe le plus lourd si la moyenne tombe
   dans un mur). Le cap affiché est corrigé du biais moyen.
5. Si toutes les hypothèses traversent un mur (nuage égaré, ou plan faux : mur fantôme, porte
   manquée), le nuage est relancé à ~1 m autour de la position attendue ; le pompier n'est
   jamais bloqué.

Déterministe (graine tirée de l'identifiant du boîtier) : le rejeu et l'export RETEX retrouvent
les mêmes positions. La position brute et sa trace restent stockées à côté.

Interface (panneau Suivi) : « Corriger la dérive des boîtiers avec les murs du plan » (actif
par défaut) et « Montrer aussi la trace brute (gris) » pour comparer.

## Mesures

Pompiers simulés sur le plan (ADR 0015), dont on connaît le vrai trajet ; bruit 15 cm, 3 % de
paquets perdus, 2 Hz, 5 tirages par ligne. Écart moyen à la vraie position et nombre de
déplacements affichés qui traversent un mur.

**Photo 11 de l'école** (murs détectés automatiquement, échelle supposée : 60 m de large) :

| Dérive du cap | Brut : écart moyen / max | Recalé : écart moyen / max | Traversées brut → recalé |
| ------------- | ------------------------ | -------------------------- | ------------------------ |
| 0°/min        | 0,19 m / 0,6 m           | 0,49 m / 2,0 m             | 34 → 28                  |
| 2°/min        | 0,69 m / 3,4 m           | 0,50 m / 2,0 m             | 644 → 33                 |
| 5°/min        | 1,62 m / 7,9 m           | 0,89 m / 10,4 m            | 754 → 90                 |
| 8°/min        | 2,56 m / 12,6 m          | 1,51 m / 9,5 m             | 867 → 157                |

**Bâtiment de test** (30 × 14 m, murs exacts) : écart moyen 0,19 → 0,31 m sans dérive,
0,69 → 0,38 m à 5°/min, 1,06 → 0,47 m à 8°/min.

Capture : `docs/demo/recalage-photo11-derive5.png` (vert = vrai trajet, rouge = brut, bleu =
recalé, dérive 5°/min).

## Conséquences et limites

- Gain net dès qu'il y a de la dérive : l'écart moyen baisse d'environ 30 à 50 % et la trace ne
  traverse presque plus les murs. **Sans dérive, le recalage dégrade un peu** la position
  (+0,1 à +0,3 m : le nuage se décale au passage des portes).
- Sur forte dérive, le nuage peut partir dans le mauvais couloir : l'écart maximal n'est pas
  toujours meilleur (10,4 m contre 7,9 m à 5°/min sur la photo 11).
- Dépend des murs détectés : un mur manquant ne corrige rien, un faux mur repousse le pompier.
  Dans un grand espace ouvert, peu de correction.
- Mesures limitées : un seul plan réel, échelle supposée, dérive simulée comme une rotation
  autour de l'entrée, pas d'erreur de longueur de pas simulée. À refaire avec de vraies traces
  du boîtier.
- Changement d'étage : le filtre repart de la position brute corrigée de l'écart déjà mesuré.
  Les niveaux viennent de photos non recalées entre elles : le recalage y est approximatif.
