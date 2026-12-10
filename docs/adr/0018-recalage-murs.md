# ADR 0018 — Recalage de la position des binômes sur les murs du plan

- Statut : accepté
- Date : 2026-12-09

## Contexte

La navigation à l'estime du pied dérive (≈ 3–5 % de la distance) : le point affiché finit par
traverser des murs, ce qui n'est pas réaliste. Le plan, lui, peut être obsolète (nouvelle porte)
ou mal analysé (murs détectés automatiquement avec une confiance médiane ≈ 0,5, aucune porte
détectée sur `plan-evacuation-incendie-2.jpg`). On fait donc plus confiance aux mesures qu'au
plan, qui ne doit servir que de contrainte souple.

## Décision

- **Le point affiché ne traverse pas un mur**, sauf par une porte, une issue ou une ouverture
  déjà apprise : il glisse le long du mur (`domain/mapMatching.ts`).
- **Le plan ne peut déplacer le point que dans la marge d'erreur des mesures** (le halo
  d'incertitude, au moins 1 m). Si la mesure va au-delà du mur de plus que cette marge, **la
  mesure gagne** : le point passe et une **ouverture non prévue par le plan** est signalée
  (journal, symbole orange sur le plan). On la franchit ensuite librement ; le chef peut
  l'**ajouter au plan comme porte**.
- « Clairement passé à travers » est donc décidé par une quantité (correction nécessaire contre
  marge d'erreur) plutôt que par la direction de marche, bruitée et déduite du déplacement tant
  que le firmware n'envoie pas le cap.
- **Les mesures ne sont jamais modifiées** : on garde une correction (position affichée −
  position mesurée), réinitialisée par « Engager », « Recaler » ou un changement d'étage. Le
  chef peut désactiver le recalage pour comparer avec les mesures brutes.
- **Inactif si l'échelle du plan n'est pas étalonnée** (incertitude > 30 %) : sans échelle, les
  mètres du pied ne correspondent pas aux mètres du plan.
- Murs retenus : confiance ≥ 0,4, ou vérifiés / ajoutés à la main. Réglages dans
  `config/tracking.ts`.

## Alternatives écartées

- **Filtre particulaire** (des centaines d'hypothèses de position éliminées par les murs) :
  plus puissant (choix entre deux couloirs, correction du cap), mais aléatoire, plus coûteux,
  difficile à régler et à expliquer. Piste pour une version ultérieure.
- **Murs infranchissables** : contredirait le principe « mesures d'abord » ; le point resterait
  bloqué derrière une porte que le plan ignore.
- **Décider par la direction de marche** seule : trop bruitée sans cap transmis.

## Conséquences

- Positions plus réalistes le long des couloirs, et détection des écarts entre le plan et le
  terrain (portes manquantes, murs mal détectés).
- Quand une porte manque au plan, le point s'arrête d'abord contre le mur, puis saute de
  l'autre côté dès que la mesure dépasse la marge d'erreur : saut visible mais honnête.
- La simulation ne connaît pas le plan : sur un plan étalonné, ses trajets traversent des murs
  et font apparaître des ouvertures. C'est attendu.
