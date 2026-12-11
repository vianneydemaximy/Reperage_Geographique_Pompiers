# ADR 0027 — Panneaux à colonnes, piliers entre fenêtres et issues de secours

Date : 2026-12-11. Statut : proposé (à valider par l'équipe). Complète 0025 et 0026.

## Contexte

Sur les plans E1, la zone du dessin n'est pas isolée : légende et consignes recevaient des murs.
Sur les photos de faible définition, les piliers entre deux fenêtres disparaissaient. Tout
carré ou flèche vert devenait une « issue » dessinée par une flèche, flèches de couloir comprises.

## Décision

1. **Recentrage sur les couloirs** (`steps/focus.ts`), seulement si la zone n'est pas trouvée
   et que le panneau est découpé en colonnes par un long trait vertical : on garde ce qui est
   proche des aplats vert pâle, puis les murs raccordés. Les façades en biais ont une portée
   plus grande.
2. **Piliers** : la recherche des tirets épais utilise un noyau d'au moins 3 px.
3. **Issues** : seul un panneau carré (coins verts) est retenu. Non vérifiée, l'issue est un
   cadre en pointillés qui laisse voir la photo ; confirmée ou ajoutée à la main, elle porte le
   pictogramme ISO 7010 E001.

## Mesure (comptages, contrôle visuel, sans vérité terrain)

Photos de l'école, ligne de commande avec cadrage automatique : E1 (38 photos d'appareil) 4 207 → 2 999 murs, E3
2 518 → 2 515. Sur les photos contrôlées, la baisse E1 vient de la légende et des consignes.

## Limites

- Un panneau sans trait de colonne garde sa légende (le filtre ne s'applique pas).
- Un cheminement dessiné en traits fins (pas en aplat) ne déclenche pas le filtre.
- La détection ne distingue pas l'issue des autres panneaux verts carrés (espace d'attente,
  défibrillateur), et des tirets verts épais sont encore pris pour des panneaux.
- Beaucoup d'issues réelles ne sont pas détectées (fondues dans le couloir vert, ou trop
  petites) : elles se placent à la main.
- Les murs à fenêtres ne sont retrouvés qu'en partie.
