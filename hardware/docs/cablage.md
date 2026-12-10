# Câblage

## Module pied : XIAO ESP32-C3 + BNO055

Fermer d'abord le pont « Comms option link » du BNO055 (goutte d'étain), pour passer en I2C.

| BNO055   | XIAO ESP32-C3 |
| -------- | ------------- |
| VCC      | 3V3           |
| Gnd      | GND           |
| Tx (SDA) | D4            |
| Rx (SCL) | D5            |

Antenne du XIAO clipsée. Batterie LiPo 400 mAh sur les pastilles BAT+ / BAT− au dos du XIAO (montage final).

## Module ceinture : DFR1195

Chaque rangée de broches de la DFR1195 a son signal (vert), son + (rouge, 3,3 V) et son − (noir).

| Élément                | Broches DFR1195                        | Montage                                                                                                  |
| ---------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| MPU-6050               | 8/D → SDA, 9/C → SCL, − → GND, + → VCC | Direct                                                                                                   |
| LED rouge 10 mm        | Rangée 12                              | IO12 → 60 Ω (2 × 120 Ω en parallèle) → patte longue ; patte courte → −                                   |
| Bouton BP16039         | Rangée 13                              | IO13 → vis 1 ; − → vis 2 (pull-up interne)                                                               |
| Buzzer SV4             | Rangée 11                              | IO11 → 1 kΩ → base du 2N2222A ; émetteur → − ; collecteur → fil noir du buzzer ; fil rouge du buzzer → + |
| Batterie LiPo 2000 mAh | Bornier vert « 3.7V Li-ion »           | + sur +, − sur −                                                                                         |
| Antenne LoRa           | Connecteur doré                        | Obligatoire avant toute émission                                                                         |

2N2222A : face plate vers soi, pattes en bas → E – B – C de gauche à droite.

## Passerelle : DFR1195

Antenne LoRa et câble USB-C vers le PC ou la tablette. Rien d'autre.
