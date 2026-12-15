# ADR 0028 — Adresse, vue satellite et fiche bâtiment

- Statut : accepté
- Date : 2026-12-13

## Contexte

Un plan peut être préparé à la caserne (cas le plus fréquent), pendant le trajet, ou numérisé
sur intervention. Quand l'adresse est connue, le chef gagne à voir le bâtiment et ses
caractéristiques, et à retrouver le tout sans réseau.

## Décision

1. **Facultatif** : « Ce plan est-il associé à une adresse ? ». Sans adresse, rien ne change et
   la chaîne photo → plan reste entièrement hors ligne.
2. **Sources** : IGN Géoplateforme (géocodage, BD TOPO, orthophoto, plan) et BDNB. Sans clé,
   gratuites, sous Licence Ouverte 2.0 ; sources citées à l'écran (« IGN », « BDNB - CSTB »).
3. **Hors ligne** : à l'enregistrement, la fiche et deux images (satellite, plan de rue) sont
   stockées dans IndexedDB. La recherche, elle, demande une connexion.
4. **Format** : champ facultatif `site` sur le bâtiment. Ajout sans rupture : `schemaVersion`
   reste `0.2.0`.
5. **Fiabilité** : chaque information porte sa source et se corrige à la main ; les désaccords
   entre bases (nombre de niveaux) sont affichés.
6. **Carte** : Leaflet (BSD-2-Clause).

## Alternatives écartées

- Google Maps : facturation au-delà d'un quota, stockage des contenus interdit en principe,
  clé à protéger dans un dépôt public.
- Interface `PlanSource` de `plan-engine` : prévue pour l'emprise seule, pas pour une fiche
  sourcée ni des images ; la logique est dans `apps/tablet/src/domain/site.ts`.

## Limites et suites

- France uniquement.
- L'export JSON contient la fiche mais pas les images de carte.
- BDNB ouverte : quota annoncé de 10 000 appels par mois.
- Points d'eau incendie : pas de base nationale trouvée.
- Suite prévue : calage du plan sur le satellite en 2 points (échelle, orientation, position),
  échelle par la surface, entrée des secours sur la carte.
