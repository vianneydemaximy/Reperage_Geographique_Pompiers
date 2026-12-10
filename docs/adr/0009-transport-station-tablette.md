# ADR 0009 — Transport station → tablette : PositionSource, simulateur puis WebSocket

- Statut : **abandonné** (remplacé par l'ADR 0021)
- Date : 2026-12-04
- Décideurs : Paul Clark (lot software) ; à valider avec Vianney de Maximy et Mahmoud Mounaji
  (lots intégration et hardware)

## Contexte

La vue « suivi en direct » (PRD §B, cdc §8.4) doit afficher 1 à 2 fois par seconde la position
de chaque pompier, reçue par la station LoRa. Le matériel n'est pas prêt, le cdc demande un
simulateur (démo de secours), et la tablette n'est pas choisie (iPad ou Android). Safari sur
iPad n'a ni Web Bluetooth ni Web Serial ; un Wi-Fi local créé par la station marche avec toutes
les tablettes (cdc §8.4, points d'attention). L'application doit rester hors ligne (pas
d'Internet, pas de cloud).

## Décision

- L'application ne dépend que d'une interface **`PositionSource`**
  (`start(onMessage, onStatus?)`, `stop()`, `kind`), dans le paquet `@reperage/tracking`.
- **`SimulatedSource` d'abord** : scénarios JSON rejoués en temps réel (bruit, dérive, pertes
  de paquets, silences), déterministe pour les tests.
- **`WebSocketSource` ensuite** : la station crée un Wi-Fi local sans Internet et pousse des
  **trames texte JSON** (un `StationMessage` ou un tableau). URL proposée
  `ws://192.168.4.1:8080` (IP par défaut d'un ESP32 en point d'accès). Reconnexion automatique
  (2 s → 10 s). Chien de garde : connexion abandonnée si elle ne s'établit pas en 5 s, et
  liaison ouverte considérée morte après 15 s sans aucune trame (station redémarrée, Wi-Fi
  décroché : la socket reste « ouverte » côté tablette). **À valider avec l'intégration** : la
  station doit donc émettre au moins une trame toutes les 15 s, même sans pompier (tableau vide
  `[]` accepté).
- Message : **positions cumulées** en mètres dans le repère pompier (pas de dx/dy), cap en
  degrés, étage relatif, statut, batterie ; `receivedAt` ajouté par la tablette. Validation Zod
  à la réception, message invalide ignoré et compté.
- Une **fausse station** (`pnpm station:sim`, serveur `ws`) sert d'outil de démo et de
  comportement de référence pour la vraie station.

## Alternatives écartées

- Web Bluetooth / Web Serial directement : indisponibles sur Safari iPad. Si une tablette
  Chrome/Android est retenue, une `WebSerialSource` peut être ajoutée plus tard derrière la même
  interface, sans toucher à l'affichage.
- HTTP en interrogation périodique : latence et charge plus élevées, pas de poussée.
- MQTT : demande un broker sur la station et un client plus lourd pour un seul consommateur.
- Trames binaires compactes : inutiles sur le Wi-Fi local (le binaire reste réservé au lien
  LoRa, décodé par la station) ; le JSON se lit et se débogue à l'œil.
- Écarts dx/dy : un paquet perdu décalerait toute la trajectoire (cdc §8.4).

## Conséquences

- Le développement et la démo du mode Suivi ne dépendent plus du matériel.
- La station doit embarquer un serveur WebSocket et un point d'accès Wi-Fi (charge côté lot
  intégration) ; la page de la tablette doit être servie en `http://` ou en local pour ouvrir une
  `ws://` non chiffrée (contenu mixte interdit depuis une page `https://`) : à vérifier avec le
  déploiement de la PWA.
- À valider avec l'équipe : format exact, URL et port, seuil de perte de liaison (5 s proposé).
