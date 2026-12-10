# ADR 0022 — Textes non lus, légende non annotée mais affichée

**Statut :** accepté (10 décembre 2026), après essai sur une photo réelle d'Eiffel 3.

## Contexte

- Les textes lus par OCR encombraient le plan (lignes fusionnées affichées en très grand) ; ils
  restent lisibles sur la photo, affichée par transparence.
- La légende et les encadrés de consignes recevaient des murs, des portes et des « ? ».
- L'écran de vérification se bloquait : regroupement des symboles recalculé à chaque rendu
  (≈ 0,8 s pour 20 symboles) et halo de sélection en `drop-shadow`, dont le flou est compté en
  mètres du plan.

## Décision

1. L'application ne lance plus l'OCR. Le moteur le garde (CLI, évaluation).
2. Les détections hors de la zone du dessin sont écartées (`keepInZone`), sauf « Vous êtes ici ».
3. La légende est affichée à côté de la question « Quel est ce symbole ? » ; la réponse
   s'applique au groupe, dont on peut retirer un intrus.
4. Le regroupement est mis en cache ; le halo est remplacé par un contour jaune.

## Pas retenu : reconnaître les symboles automatiquement d'après la légende

Essayé sur la photo 11 (comparaison des vignettes, extincteur / déclencheur / porte coupe-feu) :
les scores des trois sont presque égaux ou proches de zéro. Les pictogrammes de la légende font
environ 13 px et sont plus flous que ceux du plan. À revoir avec des photos mieux résolues.

## Conséquences

- Plus de noms de pièces automatiques (donc rien à rechercher en consultation sauf saisie
  manuelle), ni de nom de niveau lu sur le plan.
- Un bâtiment dont une aile n'est pas reliée au dessin principal pourrait perdre les détections
  de cette aile : à vérifier à l'étape « Vérification ».
- Le regroupement confond encore extincteurs et portes coupe-feu à cette résolution.
