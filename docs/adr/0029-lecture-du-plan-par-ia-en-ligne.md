# ADR 0029 — Lecture du plan par une IA en ligne (Claude Haiku), optionnelle

**Statut :** proposé (11 décembre 2026), à valider par l'équipe. Assouplit la règle « hors ligne
d'abord » de `CLAUDE.md` pour une seule étape, sans la supprimer.

## Contexte

Le défaut le plus visible de la numérisation : la légende, les consignes et le titre sont pris
pour des murs ou des symboles, parce que la zone du dessin est mal trouvée (ADR 0011, 0022,
0026, 0027). Banc d'essai sur 6 photos réelles (E1, E3, un plan du web), vérité terrain faite
à la main :

| Méthode                           | Zone du dessin (IoU moyen) | Étage lu | Pièces lues | Hors ligne | Temps / photo    |
| --------------------------------- | -------------------------- | -------- | ----------- | ---------- | ---------------- |
| Claude Opus 5.5                   | 0,98                       | 6/6      | 21/21       | non        | quelques s       |
| Claude Haiku 5.5                  | 0,98                       | 6/6      | 21/21       | non        | quelques s       |
| Qwen3-VL 8B en local (Apache 2.0) | 0,97                       | 6/6      | 14/21       | oui        | ≈ 3 min (Mac M4) |
| Règles + Tesseract (actuel)       | 0,73                       | 3/6      | 4/21        | oui        | < 2 s            |

Les grands modèles comprennent la page ; nos règles tracent les murs plus précisément qu'eux
(murs des modèles approximatifs, ceux de Qwen inutilisables). Limites : 6 photos, vérité terrain
faite par une seule personne, Claude évalué via Claude Code et non via l'API.

## Décision

1. **Partage des rôles.** Le modèle en ligne ne donne que le rectangle du dessin (sans titre,
   légende, consignes ni logos). Les murs, portes et issues restent tracés par le moteur local,
   uniquement dans ce rectangle (mécanisme existant `drawing` → `zone`).
2. **Optionnelle et désactivée par défaut.** Activée en saisissant une clé d'API Anthropic dans
   le menu (« Lecture IA »), stockée dans le navigateur de la tablette uniquement.
3. **Jamais bloquante.** Sans clé, sans réseau, après 20 s, refus ou réponse invraisemblable
   (moins de 4 % ou plus de 95 % de l'image), l'application garde la détection locale et le
   signale par un message.
4. **Modèle :** `claude-haiku-5-5`, effort bas, sortie JSON contrainte. Coût ≈ 0,002 $ par
   photo (image réduite à 1568 px), un plan étant numérisé une fois par bâtiment.

## Pourquoi en ligne est acceptable ici

- **La tablette est à l'extérieur**, dans l'engin ou à l'entrée, où la 4G est en général
  disponible. Le réseau écarté par le MoSCoW est celui **à l'intérieur** du bâtiment (binôme →
  tablette, d'où LoRa) ; cette décision n'y touche pas.
- **La numérisation n'est pas sur le chemin critique** : elle peut se faire en prévision
  (plans d'ERP numérisés à l'avance par le SDIS) ou pendant l'approche ; le suivi du binôme
  reste entièrement hors ligne.
- **Le COS valide toujours** le résultat (parcours en 5 étapes, ADR 0012) : le modèle propose,
  il ne décide pas. Aucun chiffre de sécurité ne vient du modèle.
- **Données peu sensibles** : un plan d'évacuation est affiché publiquement dans le bâtiment.
  À vérifier par un SDIS : hébergement et conservation des données chez le fournisseur.

## Pas retenu (pour l'instant)

- **Entraîner un détecteur maison** : aucune donnée annotée, plusieurs semaines, résultat
  incertain avant l'échéance. Les plans validés par le COS avec l'aide du modèle sont en revanche
  des annotations : ils pourront servir à entraîner plus tard un petit modèle local, qui
  remplacerait l'appel en ligne (voie vers le tout hors ligne).
- **Modèle de vision local (Qwen3-VL 8B)** : bon sur la zone, mais ≈ 3 min par photo sur un
  Mac et plus de 5 Go : trop lourd pour une tablette aujourd'hui.

## Conséquences

- Nouvelle dépendance `@anthropic-ai/sdk` (Apache-2.0), appelée depuis le navigateur
  (`dangerouslyAllowBrowser`) : la clé est visible par qui a la tablette. Pour un déploiement
  réel, passer par un relais du SDIS qui garde la clé.
- La zone lue n'est pas enregistrée : après redémarrage, « Ajuster les coins » repart de la
  détection locale.
- Code : `apps/tablet/src/domain/planReading.ts` (pur, testé), `src/services/planReader.ts`
  (appel), branchement dans `importFile`.
