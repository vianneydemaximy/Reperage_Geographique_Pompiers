# ADR 0028 — Murs inclinés, peigne relatif et pastille « Vous êtes ici » exigeante

Date : 2026-12-11. Statut : proposé (à valider par l'équipe).

## Contexte

Après l'ADR 0026, sur la photo du 2e étage d'E1 (`E1/20261210_162725`), il manquait encore
beaucoup de murs, et quelques-uns sur l'E3 (photo 11). En reprenant chaque mur manquant, on a
trouvé trois causes :

- **Façades légèrement inclinées** (perspective) : un trait décrit comme horizontal occupe en
  travers plus que son épaisseur. Le test d'encombrement des abords (`flankDensity`)
  comptait alors le mur lui-même comme de l'encombrement : façades écartées en
  `notIsolated`.
- **Peigne en valeur absolue** : l'écart maximal entre dents (1 L) ne dépend pas de la taille
  des traits. Sur une affiche où le plan est petit, des rangées de bureaux tombent sous 1 L
  et sont écartées comme un escalier.
- **Fausse pastille « Vous êtes ici »** : la plus grande forme bleue compacte était prise
  pour la pastille. Sur E1, la pastille est un bandeau (non compact) et la plus grande forme
  bleue est un pictogramme (sanitaires, PMR). Le retrait du « trait de rappel » effaçait
  alors la façade voisine (le triangle de l'aile est).

## Décision

1. **Largeur occupée** (`span`, `walls.ts`) : chaque segment axial garde sa largeur en
   travers (bornée à épaisseur + 12 % de la longueur), conservée à la fusion. Le nettoyage
   juge les abords au-delà de cette largeur.
2. **Peigne relatif** (`wall-clean.ts`, `COMB_RATIO = 0,7`) : en plus de l'écart < 1 L, les
   dents doivent être serrées par rapport à leur longueur (écart ≤ 0,7 × longueur médiane).
   Marches et hachures le sont, des bureaux (à peu près aussi larges que profonds) non.
3. **Obliques** : Hough sur le résidu avec un seuil de L (au lieu de 1,5 L) et une longueur
   minimale de 2 L (au lieu de 3 L), pour les façades en biais plus courtes.
4. **Pastille exigeante** (`colors.ts`, `pickMarker`) : la plus grande forme bleue compacte
   n'est la pastille que si sa surface fait au moins 1,8 fois celle de la suivante. Sinon,
   pas de pastille, donc pas de retrait de trait de rappel.

Essais écartés, mesurés sur la photo 162725 :

- **Blanchir l'aplat vert pâle des couloirs** avant binarisation : masque plus propre, mais
  moins de murs gardés sur toutes les photos (145 → 122 sur 162725). Les cloisons perdent
  leurs points d'accroche.
- **Redresser la trame du plan** (direction dominante par Hough) : l'estimation est faussée
  par le cadre de l'affiche, et le gain est nul (117 contre 115 murs gardés).
- **Choisir la zone du dessin par les couloirs** quand le cadrage échoue : aucun gain sur E1,
  et la photo 11 prend alors le panneau de gauche pour le plan.

## Conséquences

Nombre de murs sur le chemin de l'appli, avant → après (sans vérité terrain : c'est un
comptage, contrôlé à l'image) :

| Photo                  | Avant | Après |
| ---------------------- | ----- | ----- |
| E1 2e étage (162725)   | 113   | 145   |
| E1 4e étage, photo 2   | 101   | 121   |
| E1 3e étage, photo 5   | 48    | 68    |
| E1 1er étage, photo 1  | 100   | 104   |
| E1 toutes les affiches | 81    | 100   |
| E3 photo 11            | 93    | 104   |
| E3 photo 02            | 171   | 183   |

Limites :

- Sans annotation, on ne sait pas combien de ces murs sont justes. Une partie du gain vient
  aussi des cadres de légende, déjà présents avant.
- Les façades en tirets **courbes** (aile nord-ouest et coin sud-ouest d'E1) et une partie
  des tirets obliques restent manquées.
- Quand la pastille est un bandeau (E1), le trait de rappel n'est plus retiré : il peut rester
  un faux mur court près de « Vous êtes ici ».
