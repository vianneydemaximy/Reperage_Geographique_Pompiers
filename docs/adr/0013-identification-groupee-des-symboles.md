# ADR 0013 — Identification groupée des symboles

- Statut : proposé, **à valider par l'équipe**
- Date : 9 décembre 2026

## Contexte

L'analyse repère les pictogrammes rouges et verts par leur couleur, mais ne sait pas dire
lequel est lequel : ils deviennent des symboles « à préciser » (« ? »). Sur la photo
`ece-eiffel3-n1-photo11.jpg`, il y en a 12 ; l'étape Vérification (ADR 0012) posait donc
12 questions, une par symbole. Les portes coupe-feu et les baies accessibles, très fréquentes
sur les plans français, n'étaient pas dans les réponses proposées.

Aucun jeu de données de pictogrammes ISO 7010 sur des plans n'est disponible sous licence
compatible (voir la recherche du 9 décembre), et la qualité des photos (flou, reflets) rend
une bibliothèque de référence peu fiable.

## Décision

1. **Comparer les symboles entre eux plutôt qu'à une bibliothèque.** Sur un même plan, tous
   les pictogrammes d'un type sont imprimés à l'identique. `steps/symbols.ts` découpe chaque
   pictogramme coloré, le compare aux autres (corrélation normalisée, tolérante à un décalage
   d'un pixel, aux rotations et aux miroirs), puis regroupe les symboles identiques.
2. **Une question par groupe.** « Quel est ce symbole ? » s'applique à tout le groupe, montré
   sur le plan (anneaux jaunes) et en vignette agrandie dans le panneau.
3. **Deux types ajoutés au format** : `fireDoor` (porte coupe-feu) et `firefighterAccess`
   (baie accessible). Ajout seulement : les anciens fichiers restent valides.

Fonctions pures, sans OpenCV ni modèle : rien à télécharger, rien d'entraîné, hors ligne.

## Mesure (comptage, pas de vérité terrain)

| Photo   | Symboles « ? » | Questions                              |
| ------- | -------------- | -------------------------------------- |
| photo02 | 5              | 1                                      |
| photo06 | 10             | 3                                      |
| photo09 | 9              | 2                                      |
| photo11 | 12             | 3 (4 dans l'appli, écart non expliqué) |
| photo16 | 11             | 4                                      |
| photo21 | 12             | 4                                      |

Contrôle visuel des groupes (`scripts/symbols-diag.ts`) : sur photo11, les 7 premières portes
coupe-feu sont groupées sans erreur ; il reste des portes isolées (pictogramme flou ou collé à
un mur rouge). Sur photo21, un groupe mélange des portes et des pictogrammes illisibles.

## Conséquences

- Moins de questions, et la réponse fausse sur un groupe se corrige en une fois (Annuler).
- Un groupe peut mélanger deux types sur une photo floue : la vignette et les anneaux jaunes
  laissent l'utilisateur le voir avant de répondre.
- Plan rouvert sans la photo en mémoire : une question par symbole, comme avant.
- Suite possible : utiliser la légende du plan (pictogramme + libellé) pour proposer la
  réponse d'office ; puis un détecteur entraîné (ADR 0004).
- Un ancien client qui lit un plan contenant `fireDoor` le refusera : version du format
  inchangée, à reconsidérer si des tablettes déjà déployées doivent relire les nouveaux plans.
