# ADR 0030 — Direction de départ fixée sur les premiers pas

- Statut : accepté, à valider sur le matériel
- Date : 2026-12-14

## Contexte

Le pied calcule sa position avec un cap dont le zéro est son orientation à l'allumage. La
trame de la passerelle ne contient pas ce cap. Le tracé partait donc dans une direction
quelconque (+170° à corriger lors d'un essai).

## Décision

Avec la passerelle, après chaque engagement (connexion, point de départ, « Engager »), les
premiers 2 m marchés (`headingInitMinM`) sont pris comme le sens de la flèche d'entrée. La
jauge « Orientation » est réglée en conséquence. Si une trame contient `cap`, il est utilisé
dès l'engagement. La simulation n'est pas concernée.

## Conséquences

- Le pompier doit faire ses premiers pas dans le sens de la flèche. Sinon : jauge
  « Orientation », ou « Engager » à nouveau.
- Aucun engagement automatique tant que le pied n'est pas relié à sa ceinture.

## Alternative à étudier

Transmettre le cap du pied dans la trame LoRa (ceinture et passerelle à reflasher) : la
direction serait connue à l'arrêt, pompier tourné dans le sens de la flèche.
