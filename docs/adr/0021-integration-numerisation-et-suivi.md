# ADR 0021 — Intégration : numérisation de Paul, suivi des balises

- Statut : accepté
- Date : 2026-12-10
- Remplace : ADR 0009 « transport station → tablette ». Complète 0016, 0018 et 0019.

## Contexte

Deux suivis ont été développés en parallèle : l'un sur notre montage (passerelle LoRa en USB,
ADR 0017 à 0020), l'autre sur une station WebSocket qui n'existe pas (ADR 0009, 0015, 0016).

## Décision

- **Numérisation et interface** : celles de Paul (ADR 0011 à 0014).
- **Suivi** : le nôtre. La station WebSocket, son paquet `@reperage/tracking`, son journal et
  ses alertes sont retirés (ils restent dans l'historique git, commit `3f989c6`).
- **Recalage** : les deux méthodes, au choix dans l'interface (Aucun / Murs / Particules), pour
  les comparer sur les mêmes mesures. Les deux sont calculées en parallèle. Défaut : Murs.
  Le choix définitif se fera après essais.
- **Ouvertures non prévues** : proposées par la méthode « Murs », quel que soit le mode affiché.
  Seuils (`minSnapBudgetM`, `driftRatio`) à ajuster avec les essais sur le matériel.
- **Direction d'entrée** : le réglage fait à la numérisation est prioritaire ; la valeur
  proposée est alignée sur les murs de l'entrée.
- **Portes détectées** : franchissables par le recalage seulement une fois confirmées ou
  ajoutées à la main (précision de détection ≈ 15 %).
- **Trajets simulés** : calculés sur le plan (planificateur de l'ADR 0015) quand l'échelle et
  l'entrée sont définies, sinon trajets fixes. En attendant les vraies données.

## Conséquences

- Le filtre particulaire reprend nos règles (confiance minimale des murs, portes confirmées).
  Les mesures de l'ADR 0016 n'ont pas été refaites avec ces règles ni avec nos trames
  (une toutes les 2 s au lieu de 2 Hz).
- Plus de journal RETEX ni de rejeu dans l'application ; restent l'export de session et les
  enregistrements de la passerelle (ADR 0020).
- Base locale en version 3 (migration depuis la branche de Paul testée dans `db.test.ts`).
