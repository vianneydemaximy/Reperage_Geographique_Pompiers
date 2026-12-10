# Légende : classes détectées et pictogrammes

Les plans d'évacuation français suivent la norme **NF X 08-070** et utilisent les
pictogrammes **ISO 7010** : **vert** = évacuation et secours, **rouge** = matériel et
alarme incendie, **bleu** = consignes / « Vous êtes ici » (usage courant, non normatif),
**jaune** = danger.

## Priorités de détection

Ordre validé : 1. murs, 2. issues de secours et cheminements, 3. portes, 4. extincteurs, 5. escaliers. Ensuite, **ordre à faire valider par un sapeur-pompier** : ascenseurs,
« Vous êtes ici », RIA et colonnes sèches/humides, coupures d'énergie, désenfumage, locaux à
risques, point de rassemblement, alarme et déclencheurs manuels.

## Éléments géométriques

| Classe (`kind`)   | Rendu dans l'application                  | Détection automatique (v0.1)                      |
| ----------------- | ----------------------------------------- | ------------------------------------------------- |
| `wall`            | trait gris foncé                          | ✅ morphologie (H/V) + Hough (obliques)           |
| `emergencyExit`   | carré vert + flèche blanche               | ✅ pictogramme vert compact                       |
| `evacuationRoute` | bande / ligne verte (tirets = alternatif) | ✅ zone verte allongée ou étendue                 |
| `door`            | trait marron                              | ❌ manuel (arcs d'ouverture rarement dessinés)    |
| `stair`           | surface violette                          | ❌ manuel                                         |
| `elevator`        | surface bleue                             | ❌ manuel                                         |
| `room`            | surface grise + nom                       | ❌ manuel (nom rattaché par OCR)                  |
| `label`           | texte                                     | ✅ OCR Tesseract                                  |
| `youAreHere`      | rond bleu « Vous êtes ici »               | ⚠️ candidat bleu, confiance faible                |
| `equipment`       | carré rouge (ou vert) + abréviation       | ⚠️ pictogramme rouge compact, type « à préciser » |

## Types d'équipement (`equipmentType`) et ISO 7010

| `equipmentType`           | Libellé                       | Abrév. | ISO 7010 | Couleur |
| ------------------------- | ----------------------------- | ------ | -------- | ------- |
| `fireExtinguisher`        | Extincteur                    | E      | F001     | rouge   |
| `fireHoseReel`            | RIA (robinet d'incendie armé) | RIA    | F002     | rouge   |
| `fireLadder`              | Échelle incendie              | Éch    | F003     | rouge   |
| `fireEquipmentCollection` | Matériel incendie             | MI     | F004     | rouge   |
| `manualCallPoint`         | Déclencheur manuel d'alarme   | DM     | F005     | rouge   |
| `fireEmergencyPhone`      | Téléphone d'urgence incendie  | Tél    | F006     | rouge   |
| `dryRiser`                | Colonne sèche                 | CS     | —        | rouge   |
| `wetRiser`                | Colonne humide                | CH     | —        | rouge   |
| `sprinklerValve`          | Vanne / poste sprinkler       | SPK    | —        | rouge   |
| `fireAlarmPanel`          | Tableau / centrale SSI        | SSI    | —        | rouge   |
| `smokeVent`               | Commande de désenfumage       | DF     | —        | rouge   |
| `gasShutoff`              | Coupure gaz                   | Gaz    | —        | jaune   |
| `electricShutoff`         | Coupure électricité           | Élec   | —        | jaune   |
| `waterShutoff`            | Coupure eau                   | Eau    | —        | bleu    |
| `riskRoom`                | Local à risques               | !      | W001…    | jaune   |
| `assemblyPoint`           | Point de rassemblement        | PR     | E007     | vert    |
| `firstAid`                | Premiers secours              | +      | E003     | vert    |
| `defibrillator`           | Défibrillateur (DAE)          | DAE    | E010     | vert    |
| `unknownFire`             | Matériel incendie à préciser  | ?      | —        | rouge   |
| `unknownSafety`           | Signal de sécurité à préciser | ?      | —        | vert    |
| `other`                   | Autre                         | •      | —        | —       |

Les issues de secours elles-mêmes (E001/E002, « sortie de secours » avec flèche) sont des
éléments `emergencyExit`, pas des `equipment`.

Les abréviations et couleurs sont définies dans `packages/plan-schema/src/style.ts`
(`EQUIPMENT_SHORT`, `PLAN_COLORS`), partagées par l'application et l'export SVG.

## Remarques sur les plans de `plans/`

- Plans belges, italiens et canadiens : mêmes codes couleur, pictogrammes proches, mais
  légendes multilingues ; ils restent dans le jeu d'évaluation (marqués hors NF X 08-070).
- Les panneaux de consignes à côté du plan contiennent beaucoup de pictogrammes : placer
  les coins autour du **dessin du plan** seul pour éviter les faux positifs.
