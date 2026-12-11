# ADR 0026 — Murs des plans E1 : tirets, cloisons fines et veto de la zone

Date : 2026-12-11. Statut : proposé (à valider par l'équipe).

## Contexte

Sur les photos du bâtiment E1 (plans Sicli), la détection ne gardait presque aucun mur du plan :

- les façades sont dessinées en **tirets épais** : chaque tiret est une petite composante,
  effacée par le filtre des petites composantes ;
- les **cloisons intérieures sont fines** : écartées comme « trait fin et court », et les
  rangées de bureaux identiques écartées comme un « peigne » (escalier) ;
- la **zone du dessin** s'arrêtait parfois sur l'encadré de la légende : `keepInZone` retirait
  alors tous les murs du plan (4e étage : 7 murs gardés).

Le reste du moteur ne change pas (demande de Vianney). Aucun apprentissage, aucune dépendance.

## Décision

1. **Tirets raccordés** (`steps/dashes.ts`) : avant le filtre des petites composantes, les
   taches allongées et courtes (≤ L), alignées sur leur axe, de taille voisine, en chaîne d'au
   moins 3, sont reliées en trait continu. Seulement pour les murs : la zone et les portes
   gardent la binarisation d'origine. Un tiret vu par les deux passes de
   recherche n'est compté qu'une fois : il faut bien 3 tirets distincts.
2. **Cloisons accrochées** (`wall-clean.ts`) : un trait fin et court dont une extrémité touche un
   mur gardé est une cloison (le mobilier flotte dans la pièce). Il est rendu, de proche en
   proche, après un test d'isolement s'il est court (< 1,5 L). C'est la piste de Vianney :
   juger un trait fin par rapport aux murs épais qu'il prolonge.
3. **Peigne resserré** : écart entre dents < 1 L (au lieu de 1,6 L). Marches, hachures et
   cabines restent des peignes ; des bureaux espacés d'une pièce non.
4. **Veto de la zone** (`steps/routes.ts`) : les cheminements vert pâle ne sont que dans le
   dessin. Une zone qui en contient moins de la moitié est refusée (toute l'affiche est alors
   analysée). La couleur est jugée par rapport au papier ; les bandeaux de titre sont ignorés.

## Mesure (chemin de l'appli, 12 photos, comptages sans vérité terrain)

| Photo                         | Murs avant | Murs après |
| ----------------------------- | ---------- | ---------- |
| E1 2e étage (20261210_162725) | 29         | 113        |
| E1 4e étage (photo 8)         | 2          | 133        |
| E1 4e étage (photo 2)         | 32         | 101        |
| E1 1er étage (photo 1)        | 66         | 100        |
| E3 photo 11 / 16 (même zone)  | 76 / 78    | 93 / 97    |

Contrôle visuel : façades en tirets et cloisons des ailes retrouvées sur le 2e étage. Les
traits en travers des couloirs (portes coupe-feu) existaient déjà avant.

## Limites

- Pas de précision mesurée : aucune annotation des plans E1.
- Sans zone, les consignes et la légende des côtés restent analysées (traits parasites).
  Une zone guidée par les cheminements a été essayée : elle coupait des ailes au couloir pâle,
  écartée pour l'instant.
- Sur l'affiche des six niveaux, chaque plan est trop petit pour être exploitable.
