# ADR 0020 — Enregistrement de la passerelle et test de récupération de données

Date : 2026-12-10 · Statut : accepté

## Contexte

La passerelle n'a pas encore été testée avec l'application. Les essais avec le matériel
seront courts : il faut savoir sur place ce qui ne va pas, et garder les données reçues
pour corriger le code ensuite.

## Décision

- Chaque connexion à la passerelle est enregistrée dans IndexedDB, une écriture par
  seconde. On garde le **texte brut** (avant découpage en lignes), horodaté, avec les
  changements d'état du port : même des données illisibles sont conservées.
- L'export est un fichier JSON local (aucun envoi réseau) contenant le flux brut, les
  lignes reconstituées, la configuration et le bilan du test. La fonction `replay`
  (`domain/dataCheck.ts`) le rejoue.
- Le test compare le flux au format des firmwares, étape par étape. Il est séparé du
  lecteur de trames (`domain/telemetry.ts`), qui reste tolérant : le suivi affiche tout
  ce qui est exploitable, le test signale tout écart.

## Conséquences

- Un changement du format dans `passerelle.ino` doit être reporté dans
  `domain/dataCheck.ts` (champs et bornes), sinon le test le signale.
- Les enregistrements restent sur le PC jusqu'à leur suppression par l'utilisateur.
- La simulation alimente le test mais n'est pas enregistrée.
