# ADR 0012 — Numérisation en un parcours fixe de cinq étapes

- Statut : proposé (à valider par l'équipe)
- Date : 2026-12-09

## Contexte

Le mode « Modifier » présentait tout en même temps : dix outils, l'échelle, l'entrée,
la vérification, les prétraitements et l'OCR. Un utilisateur qui découvre l'écran ne
savait ni ce que représentaient les couleurs du plan, ni par quoi commencer, ni quand il
avait fini. L'analyse enchaînait aussi directement après l'import, sans montrer le cadre
retenu : c'est ce qui avait laissé passer la légende comme des murs.

## Décision

La numérisation d'un niveau suit toujours les mêmes étapes, dans le même ordre, avec un
indicateur en haut de l'écran :

1. **Photo** : photographier ou importer le plan.
2. **Cadrage** : le cadre détecté est montré, l'extérieur assombri ; une question
   (« Le cadre entoure-t-il bien le dessin du plan ? »), une touche pour continuer.
3. **Vérification** : légende couleur par couleur avec les nombres trouvés, puis les
   symboles non reconnus un par un (« Quel est ce symbole ? », réponses limitées à la
   famille de couleur du pictogramme). Les outils d'ajout sont repliés.
4. **Repères** : échelle (par porte) et entrée des secours, chacune avec son état.
5. **Prêt** : récapitulatif fait / à revoir, puis « Valider le plan ».

Chaque panneau a la même structure : « Étape n sur 5 », une question en titre, une phrase,
le contenu, et l'action principale toujours en bas. L'état du parcours est dérivé
(`domain/wizard.ts`, testé) ; une étape franchie se rouvre depuis l'indicateur.

## Conséquences

- Une touche de plus à l'import (confirmer le cadre). Le temps « photo → plan » mesuré
  part désormais de cette confirmation : il ne compte que le calcul.
- Les tests de bout en bout suivent le parcours (`e2e/helpers.ts`).
- Les niveaux n'apparaissent en onglets que s'il y en a plusieurs ; ajouter, renommer ou
  supprimer un niveau passe par « Plus ».
- La qualité de la détection ne change pas : le parcours rend seulement ses erreurs
  visibles et rapides à corriger.
