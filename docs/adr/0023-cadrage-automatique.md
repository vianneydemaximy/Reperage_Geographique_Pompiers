# ADR 0023 — Cadrage automatique, sans confirmation

**Statut :** accepté (10 décembre 2026). Modifie l'ADR 0012 (parcours en cinq étapes).

## Contexte

Chaque import s'arrêtait à l'étape « Cadrage » pour confirmer le cadre, souvent avec « Cadre
incertain » alors qu'il était bon. En intervention, chaque seconde compte.

## Décision

L'analyse part dès l'import. L'étape « Cadrage » reste accessible (barre d'étapes, « Recadrer
le plan ») et ne s'impose que si le plan n'a pas été repéré sur la photo.

## Conséquences

- Un cadre faux n'est vu qu'après l'analyse : il faut alors recadrer, ce qui relance celle-ci.
