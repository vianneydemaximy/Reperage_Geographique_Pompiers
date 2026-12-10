# ADR 0014 — Nettoyage des murs détectés

- Statut : proposé, **à valider par l'équipe**
- Date : 10 décembre 2026

## Contexte

La détection des murs (ADR 0004, `steps/walls.ts`) garde tout trait sombre, long et droit. Sur
les photos de l'école et sur `plan-evacuation-incendie-2.jpg`, elle prenait pour des murs :
les tables, les cabines de sanitaires, les marches et rampes d'escalier, les zones hachurées,
le texte barré (« CO-WORKING »), le trait qui relie la pastille « Vous êtes ici » au plan.
Ces faux murs gênent la lecture et bloqueraient le futur recalage du suivi sur les murs.

Aucun modèle préentraîné réutilisable tel quel (licences GPL/non commerciales, plans
d'architecte de logements au lieu de photos de plans d'évacuation) : voir la recherche du
10 décembre.

## Décision

Ajouter une étape de nettoyage sans apprentissage, `steps/wall-clean.ts`, après la fusion des
segments :

1. **Isolement** : un mur a du blanc des deux côtés. On mesure la densité de pixels sombres
   dans deux bandes parallèles au trait, au-delà du corps du mur. Les lignes parallèles
   continues (murs doublés) ne comptent pas ; seuls les traits qui croisent la bande (lettres,
   hachures, marches) comptent. Encombré des deux côtés (> 0,22) = écarté. Ne s'applique pas
   aux murs droits longs (≥ 6 L), pour ne pas perdre un mur bordé d'un escalier.
2. **Peigne** : ≥ 3 traits parallèles courts (< 4 L), de longueur voisine, serrés (< 1,6 L)
   et régulièrement espacés = cabines, marches, rangée de tables.
3. **Trait fin et court** : plus fin que 60 % de l'épaisseur dominante du plan et plus court
   que 5 L (les obliques, d'épaisseur conventionnelle, en sont exemptées).
4. **Trait du « Vous êtes ici »** : trait plus fin que les murs qui aboutit à la pastille.

Désactivable (`clean: false`). Diagnostic visuel : `scripts/walls-diag.ts`.

## Mesure (comptage et contrôle visuel, pas de vérité terrain)

| Photo / plan               | Murs avant | Murs après |
| -------------------------- | ---------- | ---------- |
| photo11 (école)            | 140        | 80         |
| photo06 (école, floue)     | 178        | 78         |
| plan-evacuation-incendie-2 | 185        | 53         |

Contrôle visuel : tables, cabines, escaliers, hachures et texte barré écartés sur ces trois
images ; murs de façade et de couloirs gardés. Pertes constatées : de petites cloisons fines
(placards, vestiaires) et, sur photo11, le mur entre la salle de pause et la salle voisine
(fusionné avec le trait du « Vous êtes ici », tout proche). Sur un plan très dense
(`Building-graphics…-08`), quelques bouts de cloison partent avec le mobilier.

Tests de non-régression du pipeline (`pipeline.test.ts`) inchangés et verts.

## Conséquences

- Plan plus lisible, et base utilisable pour le simulateur sur plan réel puis le recalage.
- Les seuils sont réglés sur 4 photos de l'école et 7 plans : à mesurer sur des annotations
  (`pnpm eval:ece:detection`) avant de les retoucher.
- Un modèle entraîné (piste de Vianney) pourra remplacer l'étape ; ce nettoyage reste le repli.
