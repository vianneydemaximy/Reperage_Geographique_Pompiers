# Piste pour la suite : numériser plusieurs étages d'un coup

**Statut :** idée à explorer, rien n'est développé.

## Le besoin

Certains « plans d'intervention » montrent tout un bâtiment sur une seule feuille. Une photo
suffirait alors à créer tous les niveaux, au lieu d'une photo par étage.

Exemples : `plans-ece/E1/E1-all-levels-1.jpeg` à `-4.jpeg` (campus Eiffel, 2-10 rue Sextius
Michel) : terrasse, 4 étages, rez-de-chaussée, rez-de-jardin, entresol et 2 sous-sols, avec une
légende commune.

## Ce que ce type de plan apporte

- **Une seule légende** pour tous les étages, plus riche que celle d'un plan d'évacuation
  (désenfumage, coupures d'urgence, risques) : utile au COS, à garder à l'écran.
- **La même échelle** pour les étages (à vérifier sur chaque feuille) : une échelle réglée une
  fois servirait à tous.
- **Des escaliers au même endroit** d'un étage à l'autre : ils permettraient de superposer les
  niveaux et de suivre un binôme qui change d'étage.
- **Un titre sous chaque étage** (« 1er Étage », « Rez-de-Jardin ») pour nommer les niveaux.

## Étapes envisagées

1. Découper la feuille : un cadre par étage, proposé automatiquement et ajustable au doigt.
2. Créer un niveau par cadre ; choisir son nom en un toucher.
3. Analyser chaque cadre comme un plan seul.
4. Aligner les niveaux sur une cage d'escalier commune.

La première version utile se limiterait aux étapes 1 à 3, avec des cadres tracés à la main.

## Ce qui bloque aujourd'hui

- **Définition des photos :** 1200 × 1600 pixels pour toute la feuille, soit environ 500 pixels
  par étage et des pictogrammes d'environ 14 pixels. Il faut des photos originales, ou une photo
  par partie de la feuille.
- **Murs en pointillés :** mal détectés sur les plans de ce bâtiment, comme sur ses plans d'étage.
- **Zone du dessin :** l'application n'en cherche qu'une ; ici il y en a une dizaine.
