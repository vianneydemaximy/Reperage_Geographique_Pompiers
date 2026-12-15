# Balise de suivi des binômes de sapeurs-pompiers

Prototype de PFE (ECE Paris, PFE27-P-3513, groupe 1). Chaque pompier porte un **capteur au pied** et un **boîtier à la ceinture**. Le chef suit en direct, sur un écran, la position et l'état de chaque binôme dans le bâtiment, sans GPS ni réseau mobile.

```
PIED (XIAO + BNO055) --ESP-NOW--> CEINTURE (DFR1195) --LoRa maillé 869 MHz--> PASSERELLE (DFR1195) --USB--> SITE DU CHEF
```

## Fonctions

- **Position** : détection des pas au pied, cap du BNO055 et longueur de pas fixe. Le plan se dessine au fil des trajets.
- **Alarme d'immobilité** : si le pied **et** le torse sont immobiles pendant 20 s, la ceinture passe en pré-alarme (LED lente, bip). 10 s plus tard, c'est l'alarme (LED et buzzer rapides), envoyée au chef.
- **Bouton** : 1 clic = « je vais bien » (arrête l'alarme), 2 clics = victime signalée à la position du pompier, appui de 3 s = détresse.
- **Réseau maillé** : chaque ceinture relaie les messages des autres (3 sauts maximum, anti-doublon).
- **Site du chef** : plan par étage, couleurs d'état, bandeau d'alarme, victimes, journal et son.

## Contenu du dépôt

| Dossier                  | Contenu                                                               | Carte               |
| ------------------------ | --------------------------------------------------------------------- | ------------------- |
| `firmware/pied/`         | Détection des pas + position, envoi ESP-NOW                           | Seeed XIAO ESP32-C3 |
| `firmware/ceinture/`     | Alarme, bouton, émission LoRa + relais                                | DFRobot DFR1195     |
| `firmware/passerelle/`   | Réception LoRa → JSON sur USB                                         | DFRobot DFR1195     |
| `legacy-site/index.html` | Ancien site du chef autonome (référence, remplacé par l'app tablette) | Chrome ou Edge      |
| `docs/cablage.md`        | Câblage de chaque module                                              | –                   |

## Installation (Arduino IDE 2)

1. Gestionnaire de cartes : **esp32 by Espressif, version 3.3.6**.
2. Bibliothèques : **Adafruit BNO055**, **Adafruit Unified Sensor**, **Adafruit MPU6050**, **DFRobot_LoRaWAN_ESP32S3**.
3. Cartes : `XIAO_ESP32C3` (USB CDC On Boot : Enabled) pour le pied, `DFRobot LoRaWAN ESP32-S3` pour la ceinture et la passerelle.
4. Avant de téléverser, réglez l'identité de chaque carte :

| Carte                     | Constante                                                                      |
| ------------------------- | ------------------------------------------------------------------------------ |
| Ceinture du pompier 1 / 2 | `ID_BALISE = 1` / `2` dans `ceinture.ino`                                      |
| Pied du pompier 1 / 2     | `ID_PIED = 1` / `2` dans `pied.ino`                                            |
| Passerelle                | `TEST_RELAIS = false` (mettre `true` pour n'afficher que les messages relayés) |

⚠️ Toujours brancher l'antenne LoRa avant d'allumer une DFR1195.

## Utilisation

Le poste du chef est l'**app tablette** (`apps/tablet`, mode **📡 Suivi**) : les binômes y
apparaissent sur le plan numérisé. Voir `docs/adr/0017-suivi-balises.md`.

1. Allumer chaque pied **à l'entrée de secours, tourné vers l'intérieur**, puis les ceintures (3 bips = ceinture prête).
2. Brancher la passerelle en USB sur le PC (fermer le moniteur série de l'IDE Arduino, qui bloque le port).
3. `pnpm dev`, ouvrir `http://localhost:5173` dans **Chrome ou Edge**, ouvrir un plan dont l'entrée de secours est placée.
4. Mode **📡 Suivi** → **« Connecter la passerelle »** → choisir le port.
5. Sans matériel : **« Tester avec de fausses données »** (mêmes trames que la passerelle).
6. Axage une fois pour toutes : `apps/tablet/src/config/tracking.ts`.

## Jour des essais : test de récupération de données

Dans le mode **📡 Suivi**, la partie « Test de récupération de données » coche chaque étape
(✔ validé, ✖ non validé avec une piste de correction, ⚠ incohérence reçue après validation).

1. Connecter la passerelle, puis appuyer sur son bouton RESET (« # Passerelle prete » doit apparaître).
2. Allumer un pied, puis sa ceinture. Attendre une vingtaine de secondes sans rien toucher.
3. Marcher au moins 10 pas.
4. Appui long de 3 s, puis 1 clic ; double clic ; essai avec relais (facultatifs).
5. Recommencer avec le second binôme.
6. Ouvrir « Enregistrements de la passerelle » et télécharger le fichier JSON. Le garder
   (par exemple dans `data/recordings/`) pour corriger le code.

## Format des messages

**LoRa** (17 octets) : `magic 0xB5, type (1 = position, 2 = victime), id, seq, ttl, etat, etage, bat, x_dm, y_dm, z_dm, pas, piedOK`. Envoi toutes les 1 s, et 3 fois pour une alarme ou une victime.

⚠️ Le pied, la ceinture et la passerelle doivent avoir la même version du format : téléversez les trois ensemble après un changement, sinon les messages sont ignorés sans erreur.

**Passerelle → site** (une ligne JSON par message, 115200 bauds) :

```json
{"id":"B1","x":12.4,"y":-3.1,"z":0.0,"etage":0,"etat":"NORMAL","bat":100,"rssi":-41,"snr":12,"pas":48,"pied":1,"seq":57,"sauts":0}
{"id":"B1","type":"VICTIME","x":12.4,"y":-3.1,"z":0.0,"etage":0,"sauts":1}
```

États : `NORMAL`, `PREALARME`, `ALARME`, `DETRESSE`.

## Radio

LoRa 869,525 MHz (sous-bande 869,4–869,65 MHz), SF7, BW 125 kHz, 16 dBm. Environ 50 ms d'émission par message, soit une occupation d'environ 5 % du temps à une émission toutes les 1 s, sous la limite de 10 % de la sous-bande. Attention : chaque ceinture relaie aussi les messages des autres, soit environ 10 % avec deux ceintures (à la limite) et davantage au-delà.

## Limites actuelles

Élévation estimée par les accéléromètres du pied (pas de baromètre), non validée en escaliers ; batterie affichée à 100 % (mesure à venir), longueur de pas à calibrer.
