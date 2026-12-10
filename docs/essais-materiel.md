# Essais sur le matériel réel

## 10 décembre 2026 : passerelle seule en USB

**Montage** : passerelle DFR1195 sur le port USB d'un PC, écoute de 30 s à 115200 bauds sans rien
écrire. Une ceinture B1 émettait à proximité. **Distance, obstacles, antennes et montage de la
ceinture non relevés.**

**Enregistrement** : `apps/tablet/test/fixtures/gateway-2026-12-10.log` (non horodaté).

### Observé

| Mesure                    | Résultat                                                            |
| ------------------------- | ------------------------------------------------------------------- |
| Trames complètes          | 16, toutes de B1, numéros 113 à 129                                 |
| Après redémarrage         | 14 trames consécutives (116 à 129), aucune manquante                |
| Trame manquante           | 115, probablement pendant le redémarrage                            |
| RSSI                      | −51 à −42 dBm (moyenne −46)                                         |
| SNR                       | 9 à 13 dB (moyenne 11)                                              |
| Relais                    | aucun (`sauts: 0`)                                                  |
| Format des trames         | identique à celui du simulateur (champs et ordre)                   |
| Autres lignes sur le port | messages ROM de l'ESP32-S3, `SyncWord = 2414`, `# Passerelle prete` |

### Conclusions pour le projet

- La chaîne ceinture → LoRa → passerelle → USB fonctionne à courte distance, et l'application sait
  lire ces lignes.
- **L'ouverture du port a redémarré la passerelle.** Elle perd alors sa mémoire des doublons et ne
  lit rien pendant environ 2 s. À vérifier avec Web Serial dans l'application.
- **La batterie affichée est fausse par construction** : `ceinture.ino` envoie toujours `bat: 100`
  (et `etage: 0`). L'application ne devrait pas la présenter comme une mesure.
- **`etat: NORMAL` ne garantit pas que l'alarme d'immobilité est active** : sans MPU-6050, la
  ceinture passe en mode relais, et la trame ne le dit pas. Piste : ajouter le champ `mpu` (déjà
  accepté par l'application) à la trame LoRa, ce qui demande de reflasher ceinture et passerelle.
- `pied: 0` : la ceinture ne recevait pas de module pied (aucun disponible).

### Réserves

Un seul essai court, avec une seule ceinture. Il ne dit **rien** sur la portée, les murs, les
pertes en conditions réelles, le maillage, les alarmes, les victimes, le suivi de position ni la
cadence exacte (pas d'horodatage).

### Effet sur le simulateur

Seule la dispersion du RSSI et du SNR à courte distance a été ajustée
(`apps/tablet/src/domain/simulation.ts`). La décroissance avec la distance, le taux de pertes et le
taux de relais restent des hypothèses.

### À mesurer ensuite

Portée à distances connues (avec et sans murs), pertes sur plusieurs minutes avec horodatage, puis
pied, alarme et relais quand le matériel sera disponible.
