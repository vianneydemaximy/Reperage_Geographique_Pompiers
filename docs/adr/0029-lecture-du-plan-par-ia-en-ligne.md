# ADR 0029 — Lecture du plan par une IA en ligne (Claude Haiku + Opus), optionnelle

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

1. **Partage des rôles.** Le modèle en ligne donne la zone du dessin **et les murs** (segments,
   façades / cloisons). Le moteur local garde les portes, issues, cheminements et pictogrammes ;
   les murs du modèle sont ouverts aux portes détectées localement (sinon pièces fermées, ce qui
   bloquerait recalage et trajets).
2. **Deux passes, recadrage en pleine résolution.** Claude Haiku trouve le dessin du plan
   sur la photo réduite (≈ 2 s), puis le dessin est recadré dans l'image de travail (3000 px)
   et envoyé seul au modèle des murs : ≈ 2 fois plus de détail que la photo entière réduite.
   Essai du 11/12 : sur la photo entière, Sonnet 5.5 dessinait une grille de cloisons
   inventée sur E1 ; sur le recadrage, les murs suivent le dessin (photo 11 d'E3 quasi
   complète).
   **Modèle des murs : Claude Opus 5.5** (effort `high`). Sur E1, il suit les façades en
   biais là où Sonnet 5.5 trace une diagonale fausse (`docs/demo/lecture-ia-e1-2e-sonnet-vs-opus.jpg`).
   Sonnet reste possible (une constante, `WALLS_MODEL`) : 2 fois plus rapide et moins cher.
3. **Optionnelle et désactivée par défaut.** Activée en saisissant une clé d'API Anthropic dans
   le menu (« Lecture IA »), stockée dans le navigateur de la tablette uniquement.
4. **Jamais bloquante.** Sans clé, sans réseau, après 90 s, refus ou réponse invraisemblable,
   l'application garde la détection locale et le signale par un message. L'appel part en
   parallèle de la détection locale.
5. **Portes lues aussi par le modèle** (montants de chaque baie). Avant, seules les portes de
   l'algorithme ouvraient les murs du modèle : 1 porte sur E1 2e étage, pièces fermées. Avec
   la lecture : 21 portes sur E1 2e étage, 18 sur la photo 11. Les portes locales qui ne
   doublent pas une porte lue sont gardées.
6. **Coût et durée :** ≈ 0,08 $ et 35 à 45 s par photo (Haiku ≈ 0,001 $ + Opus ≈ 0,07 $),
   sortie JSON contrainte, repli serveur en cas de refus (`fallbacks: "default"`) pour Opus.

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
- **Haiku pour la zone seule** (première version) : zone correcte mais murs inchangés, donc
  peu de différence visible.
- **Modèle de vision local (Qwen3-VL 8B)** : bon sur la zone, mais ≈ 3 min par photo sur un
  Mac et plus de 5 Go : trop lourd pour une tablette aujourd'hui.

## Conséquences

- Nouvelle dépendance `@anthropic-ai/sdk` (Apache-2.0), appelée depuis le navigateur
  (`dangerouslyAllowBrowser`) : la clé est visible par qui a la tablette. Pour un déploiement
  réel, passer par un relais du SDIS qui garde la clé.
- La zone et les murs lus ne sont pas enregistrés à part : après redémarrage, une nouvelle
  analyse (« Ajuster les coins », prétraitements) repart des murs détectés localement.
- Les portes restent celles du moteur : là où il n'en trouve pas, les pièces restent fermées
  (ex. E1 2e étage : 1 porte détectée) ; le COS les ajoute à l'étape Vérification.
- Code : `apps/tablet/src/domain/planReading.ts` (pur, testé), `src/services/planReader.ts`
  (appel), branchement dans `importFile` et `processLevel`. Captures :
  `docs/demo/lecture-ia-photo11.png`, `docs/demo/lecture-ia-e1-2e.png`.
