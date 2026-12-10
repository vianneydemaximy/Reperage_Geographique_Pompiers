# ADR 0011 — Coins du dessin, pas du panneau

- Statut : proposé (à valider par l'équipe)
- Date : 2026-12-09

## Contexte

`detectCorners` vise le contour du **panneau** (cadre ou feuille). Un plan d'évacuation
contient aussi un titre, une légende et des encadrés de consignes : leurs cadres et leur
texte étaient lus comme des murs et des équipements. Sur les 21 photos de l'école
(Eiffel 3, niveau 1), les 6 où le panneau entier est retenu comptaient 13 à 22 équipements
au lieu de 5 à 12 une fois la légende écartée. Les 13 autres photos étaient propres par
hasard : le repli « plus grand contour » tombait sur le dessin.

## Décision

Ajouter une étape `detectDrawingCorners` (`steps/zone.ts`), sans apprentissage :

1. détection du panneau comme avant ;
2. redressement du panneau, binarisation des traits comme pour les murs, fermeture
   morphologique, puis composante connexe qui porte le plus de traits (les murs forment le
   plus gros réseau ; les encadrés de la légende sont des rectangles fins) ;
3. écart du **cadre** : composante qui couvre presque toute l'image et dont l'essentiel du
   poids est dans la bande de bord ;
4. les 4 coins de la zone sont ramenés dans la photo par l'homographie inverse.

Si le dessin n'est pas isolé (zone trop grande, trop petite ou non dominante), on garde le
résultat précédent. Les coins restent ajustables à la main.

## Conséquences

- La tablette, la CLI et l'export en profitent sans autre changement : l'image redressée,
  l'OCR, l'affichage et les détections ne portent plus que sur le dessin.
- Limite connue : photos 12 et 13 (gradient de lumière, aucun coin trouvé) restent à
  l'image entière ; le recadrage de la zone n'y change presque rien. Cause : détection du
  panneau, pas la zone du dessin.
- Limite connue : à fort angle (≈ 45°), le repli `minAreaRect` ne modélise pas la
  perspective ; le dessin est recadré mais reste déformé.
- Pas de vérité terrain sur ce plan : la qualité est mesurée par le nombre d'équipements
  hors légende et par contrôle visuel (`scripts/zone-diag.ts`), pas par une précision.
