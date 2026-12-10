# ADR 0007 — Direction d'entrée et repère « pompier »

- Statut : proposé (à valider avec l'intégration : Vianney, Mahmoud)
- Date : 2026-12-04
- Décideurs : Paul Clark (software), proposition de l'assistant

## Contexte

Le module pied envoie une position **cumulée** en mètres depuis le point d'entrée, dans le
repère de sa centrale inertielle (cahier des charges §8.4). Pour la dessiner sur le plan, la
tablette doit connaître le point d'entrée **et** la direction dans laquelle le pompier entre
(§8.2 « Direction d'entrée » : « sinon la trajectoire tourne par rapport au plan »).
`referenceEntrance` n'avait qu'une position.

## Décision

1. **Format** : `referenceEntrance.heading` (optionnel, radians, repère du plan : 0 = +x vers la
   droite, π/2 = +y vers le bas) = sens dans lequel le pompier entre. Champ optionnel : pas de
   rupture, `schemaVersion` reste `0.1.0`, JSON Schema régénéré.
2. **Repère pompier** (celui des messages `PositionMessage`) : origine au point d'entrée, où le
   pompier remet la centrale à zéro, debout, **face au bâtiment** ; `+y` = devant lui au départ ;
   `+x` = **à sa droite** au départ ; mètres. Cap (`heading` du message) en degrés, 0 = devant au
   départ, **sens horaire** vu de dessus (90 = à droite).
3. **Passage au plan** (θ = direction d'entrée, E = point d'entrée) :
   `plan = E + y · (cos θ, sin θ) + x · (−sin θ, cos θ)` ; cap sur le plan = θ + cap · π/180.
   Avec y vers le bas, `(−sin θ, cos θ)` est bien la droite du pompier.
4. **Saisie** : en touchant l'entrée, la direction est proposée vers l'intérieur du niveau
   (perpendiculaire à la porte, sinon quart de tour le plus proche du centre), affichée par une
   flèche orange, ajustable (±15°, demi-tour, « Pointer » un point intérieur).
5. **Vue de référence** (⌂) : la direction d'entrée pointe vers le haut de l'écran, l'entrée est en
   bas, comme le plan papier tenu par le chef d'agrès face au bâtiment.

## Alternatives écartées

- Direction déduite seulement de la position de l'entrée par rapport au centre du plan : fausse
  pour une entrée en angle ou un bâtiment en L.
- Repère pompier « x devant, y à gauche » (convention robotique) : moins naturel pour l'équipe
  et pour la lecture du plan ; le cahier des charges parle d'« avant » = +y.
- Cap 0 = nord magnétique : le magnétomètre est perturbé en bâtiment (risque R1) et le plan
  n'est pas géoréférencé.

## Conséquences

- Le firmware doit produire x/y/cap dans ce repère après la procédure de départ (§8.4) : **à
  confirmer** avec l'intégration ; un signe ou un axe inversé se corrige en un seul endroit
  (`toPlanPoint`, lot B2).
- Changer l'échelle d'un niveau déplace aussi la position de l'entrée (corrigé au lot A1).
