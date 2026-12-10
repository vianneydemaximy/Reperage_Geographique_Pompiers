# ADR 0017 — Suivi des binômes en temps réel sur le plan

- Statut : accepté
- Date : 2026-12-09

## Contexte

Le montage électronique (`hardware/`) localise chaque pompier par navigation à l'estime : le pied
(XIAO ESP32-C3 + BNO055) compte les pas et intègre le cap, la ceinture (DFR1195 + MPU-6050)
gère l'alarme d'immobilité et le bouton, et une passerelle LoRa (DFR1195) écrit une ligne JSON
par trame sur l'USB, toutes les 2 s par binôme. Le chef doit voir chaque binôme se déplacer sur
le plan numérisé, avec son état, sans réseau.

Contraintes : hors ligne, pas de nouvelle dépendance, démonstration possible sans le matériel,
et aucune régression quand le matériel est branché.

## Décision

- **Lecture de la passerelle par Web Serial** (Chrome / Edge sur ordinateur, `localhost` ou
  https). Reconnexion automatique au même port après un débranchement.
- **Une seule chaîne de traitement** : `ligne JSON → domain/telemetry.ts (validation) →
domain/tracking.ts (réducteur pur) → trackingStore → calque SVG`. La **simulation**
  (« Tester avec de fausses données ») produit les **mêmes lignes** que `passerelle.ino` et
  reproduit la logique des firmwares ; elle exerce donc le chemin des vraies données.
- **Positions gardées dans le repère du pied**, converties à l'affichage
  (`domain/beaconFrame.ts`) : `plan = entrée + R(angle) · miroir · échelle · (pied − origine) +
décalage`. Un recalage ou un changement d'axage s'applique aussi au trajet passé.
- **Axage** dans `apps/tablet/src/config/tracking.ts` (direction d'entrée, miroir, échelle des
  distances), réglé une fois ; par binôme, « Engager » (remise à zéro à l'entrée) et « Recaler »
  (toucher la vraie position).
- **Orientation façon GPS** : cap du pied s'il est transmis, sinon direction déduite du
  déplacement (le firmware actuel n'envoie pas le cap).
- **État éphémère** (`trackingStore`), hors de `planStore` : pas d'annuler/rétablir, rien dans
  le plan versionné. Export de la session (lignes brutes horodatées) en JSON.
- **Étage choisi à la main** par le chef (le firmware envoie toujours 0) ; **batterie affichée
  « non mesurée »** (le firmware envoie toujours 100). Les deux se basculent dans la config.

## Alternatives écartées

- Garder la page autonome `hardware/legacy-site/index.html` : pas de plan réel, repère dessiné
  avec y vers le haut (virages vraisemblablement inversés), code dupliqué.
- Stocker les positions dans `Building.layers` : mélangerait une intervention éphémère avec le
  plan versionné et validé.
- Émettre plus souvent pour fluidifier : à 1 trame/s, chaque ceinture (émission + relais)
  approcherait la limite de 10 % d'occupation de la sous-bande 869,4–869,65 MHz. Le point
  glisse plutôt entre deux positions (`smoothingMs`).
- Paquet `@types/w3c-web-serial` : remplacé par une déclaration minimale
  (`src/types/web-serial.d.ts`), sans dépendance.

## Conséquences

- La démonstration ne dépend plus du matériel ; brancher la passerelle suffit à passer aux
  vraies données.
- Web Serial n'existe ni sur Firefox, ni sur Safari, ni sur iPad : le suivi en direct demande
  Chrome ou Edge sur ordinateur.
- Limites de la navigation à l'estime (dérive ≈ 3–5 % de la distance, ramper non détecté,
  longueur de pas fixe) : le halo d'incertitude grandit avec la distance, le recalage manuel
  les corrige.
- À faire côté firmware : transmettre le cap, la durée d'immobilité, l'état du capteur de torse
  et une vraie mesure de batterie (champs déjà acceptés par `telemetry.ts`).
