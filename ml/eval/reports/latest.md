# Rapport d'évaluation — 2026-12-04 16:40

- Date : 2026-12-04 16:40
- Version(s) du moteur : 0.1.0
- Outil d'évaluation : reperage-ml 0.1.0
- Prédictions : `data/predictions` (7 fichier(s))
- Annotations : `data/annotations` (0 image(s) avec vérité terrain)
- Tolérance points : 0.015 × diagonale de l'image redressée ; tolérance murs : 3 px

> Aucune vérité terrain disponible : seuls les temps et les comptages sont rapportés.

## Résumé par image

| Image | Vérité terrain | Éléments préd. | Éléments VT | Issues de secours P/R/F1 | Portes P/R/F1 | Matériel P/R/F1 | Vous êtes ici P/R/F1 | Escaliers P/R/F1 | Ascenseurs P/R/F1 | Murs P/R | Cheminements IoU | OCR P/R | Erreur échelle | Erreur coins (px) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Building-graphics-Signaletique-Securite-Plan-Secours-08 | pas de vérité terrain | 200 | — | — | — | — | — | — | — | — | — | — | — | — |
| OIP | pas de vérité terrain | 164 | — | — | — | — | — | — | — | — | — | — | — | — |
| R | pas de vérité terrain | 423 | — | — | — | — | — | — | — | — | — | — | — | — |
| plan-evacuation-300x170 | pas de vérité terrain | 70 | — | — | — | — | — | — | — | — | — | — | — | — |
| plan-evacuation-incendie-2 | pas de vérité terrain | 208 | — | — | — | — | — | — | — | — | — | — | — | — |
| plan-issue-de-secours | pas de vérité terrain | 153 | — | — | — | — | — | — | — | — | — | — | — | — |
| plan_de_secours_1 | pas de vérité terrain | 104 | — | — | — | — | — | — | — | — | — | — | — | — |

## Comptages par classe (prédits / vérité terrain)

| Image | Murs | Pièces | Portes | Issues de secours | Cheminements | Escaliers | Ascenseurs | Matériel | Textes | Vous êtes ici |
|---|---|---|---|---|---|---|---|---|---|---|
| Building-graphics-Signaletique-Securite-Plan-Secours-08 | 180 / — | 0 / — | 3 / — | 10 / — | 6 / — | 0 / — | 0 / — | 0 / — | 0 / — | 1 / — |
| OIP | 151 / — | 0 / — | 2 / — | 1 / — | 4 / — | 0 / — | 0 / — | 6 / — | 0 / — | 0 / — |
| R | 309 / — | 0 / — | 15 / — | 31 / — | 12 / — | 0 / — | 0 / — | 55 / — | 0 / — | 1 / — |
| plan-evacuation-300x170 | 63 / — | 0 / — | 3 / — | 0 / — | 1 / — | 0 / — | 0 / — | 2 / — | 0 / — | 1 / — |
| plan-evacuation-incendie-2 | 185 / — | 0 / — | 5 / — | 4 / — | 3 / — | 0 / — | 0 / — | 10 / — | 0 / — | 1 / — |
| plan-issue-de-secours | 136 / — | 0 / — | 0 / — | 5 / — | 2 / — | 0 / — | 0 / — | 9 / — | 0 / — | 1 / — |
| plan_de_secours_1 | 90 / — | 0 / — | 3 / — | 5 / — | 1 / — | 0 / — | 0 / — | 5 / — | 0 / — | 0 / — |

## Temps de traitement (ms)

Objectif : ≤ 10 000 ms par image ; maximum : 60 000 ms.

| Image | decode | downscale | corners | rectify | whiteBalance | clahe | walls | doors | colors | Total | Statut |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Building-graphics-Signaletique-Securite-Plan-Secours-08 | 8.3 | 0.0 | 59.0 | 21.8 | 7.8 | 109.0 | 84.3 | 16.9 | 41.4 | 348.5 | OK |
| OIP | 4.0 | 0.0 | 3.0 | 1.3 | 3.2 | 2.5 | 9.4 | 1.8 | 4.5 | 29.7 | OK |
| R | 28.4 | 121.8 | 28.9 | 23.8 | 17.1 | 31.8 | 114.3 | 25.9 | 73.5 | 465.5 | OK |
| plan-evacuation-300x170 | 2.0 | 0.0 | 0.8 | 0.4 | 0.4 | 0.7 | 2.3 | 0.6 | 1.6 | 8.8 | OK |
| plan-evacuation-incendie-2 | 3.8 | 0.0 | 20.1 | 10.6 | 7.2 | 15.0 | 45.6 | 11.1 | 31.5 | 144.9 | OK |
| plan-issue-de-secours | 4.3 | 0.0 | 13.8 | 3.9 | 4.6 | 5.3 | 14.7 | 0.1 | 12.9 | 59.6 | OK |
| plan_de_secours_1 | 4.0 | 0.0 | 3.5 | 1.4 | 1.9 | 1.9 | 6.6 | 1.5 | 4.6 | 25.4 | OK |

Moyenne : 154.6 ms ; max : 465.5 ms ; au-delà de l'objectif : 0 ; au-delà du maximum : 0.
