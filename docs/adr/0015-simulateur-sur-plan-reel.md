# ADR 0015 — Simulateur sur le plan réel

- Statut : proposé, **à valider par l'équipe**
- Date : 10 décembre 2026

## Contexte

Le simulateur rejouait quatre trajets écrits à la main pour un bâtiment fictif de 24 × 16 m,
placés à partir de l'entrée des secours. Sur un vrai plan numérisé, les pompiers faisaient
donc toujours les mêmes mouvements et traversaient les murs : la démonstration ne montrait
rien du plan et ne permettait pas de juger si les murs détectés sont exploitables.

## Décision

Calculer les trajets sur le plan affiché (`apps/tablet/src/domain/planRoutes.ts` et
`planScenario.ts`, fonctions pures) :

1. **Grille d'occupation** (cases de 25 cm) : murs détectés épaissis de 30 cm de marge,
   portes et issues dégagées. Une case est « intérieure » si un mur l'entoure dans les quatre
   directions.
2. **Pièces à fouiller** : cases intérieures accessibles depuis l'entrée, loin des murs
   (milieu de pièce plutôt que couloir), éloignées les unes des autres. Une graine différente
   à chaque départ : d'autres pièces à chaque simulation.
3. **Plus court chemin** (Dijkstra sur la grille, sans raser les coins) puis lissage en lignes
   droites libres.
4. **Scénario** : deux binômes (chef et équipier 1,5 s derrière), deux pièces chacun avec 6 s
   de fouille, retour à l'entrée ; variante « pompier immobile » (pré-alarme puis immobilité
   dans la seconde pièce). Trajets convertis dans le repère du pompier et joués par le
   simulateur existant, qui ajoute bruit, dérive du cap (2°/min) et pertes de paquets (3 %).

Ces deux scénarios sont proposés en premier (« Sur ce plan »), celui de fouille par défaut ;
les scénarios écrits à la main restent disponibles (« Scénarios de test »).

## Conséquences

- Les trajets dépendent du plan : murs mal détectés = trajets qui passent par un trou ou
  pièces inaccessibles. C'est voulu : la simulation sert aussi de contrôle des murs.
- Message explicite si l'entrée est dans un mur ou s'il n'y a pas assez de pièces accessibles.
- La dérive simulée fait sortir la trace des couloirs avec le temps : c'est ce que le
  recalage sur les murs (étape suivante) devra corriger.
- Trajets à un seul niveau (pas d'escalier entre étages) pour l'instant.
