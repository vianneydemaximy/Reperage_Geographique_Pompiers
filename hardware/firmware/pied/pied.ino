/*
 * MODULE PIED - XIAO ESP32-C3 + BNO055 (Devantech, I2C 0x28)
 * Detecte les pas, mesure le cap, calcule la position (longueur de pas fixe)
 * et envoie tout a SA ceinture par ESP-NOW (canal 1), 2 fois par seconde.
 *
 * Carte Arduino : XIAO_ESP32C3 (USB CDC On Boot : Enabled)
 * Cablage : BNO055 VCC->3V3, Gnd->GND, Tx(SDA)->D4, Rx(SCL)->D5
 *           (pont "Comms option link" du BNO055 ferme = mode I2C)
 */
#include <Wire.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>

struct __attribute__((packed)) MessagePied {
  uint8_t  id;        // numero du pied = numero de sa ceinture
  uint16_t pas;
  float cap;          // degres
  float x;            // metres
  float y;            // metres
  uint8_t bouge;      // 1 = le pied a bouge dans la derniere seconde
};

// ===== 1 = pied du pompier 1, 2 = pied du pompier 2 (meme numero que sa ceinture) =====
const uint8_t ID_PIED = 1;

Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28, &Wire);
uint8_t diffusion[] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
MessagePied msg = {ID_PIED, 0, 0, 0, 0, 0};

const float FOULEE = 1.3;                         // m par pas de CE pied (a calibrer)
const float SEUIL_ACC = 1.5, SEUIL_GYRO = 60.0;   // detection d'un pas
const float BOUGE_ACC = 0.6, BOUGE_GYRO = 15.0;   // detection d'un petit mouvement
const unsigned long PIED_POSE_MS = 80;

bool enMouvement = false;
unsigned long debutMouvement = 0, debutImmobile = 0, dernierEnvoi = 0, dernierBouge = 0;
float picGyro = 0;

void envoyer() {
  esp_now_send(diffusion, (uint8_t*)&msg, sizeof(msg));
  dernierEnvoi = millis();
}

void setup() {
  Serial.begin(115200);
  delay(2000);
  Wire.begin();
  if (!bno.begin(OPERATION_MODE_IMUPLUS)) {
    Serial.println("BNO055 non detecte");
    while (1) delay(100);
  }
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);
  esp_now_init();
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, diffusion, 6);
  peer.channel = 0;
  peer.encrypt = false;
  esp_now_add_peer(&peer);
  delay(1000);
  Serial.printf("Pied P%u pret\n", ID_PIED);
}

void loop() {
  imu::Vector<3> acc   = bno.getVector(Adafruit_BNO055::VECTOR_LINEARACCEL);
  imu::Vector<3> gyr   = bno.getVector(Adafruit_BNO055::VECTOR_GYROSCOPE);
  imu::Vector<3> euler = bno.getVector(Adafruit_BNO055::VECTOR_EULER);
  float accN = acc.magnitude(), gyrN = gyr.magnitude();
  if (!(euler.x() == 0.0 && euler.y() == 0.0 && euler.z() == 0.0)) msg.cap = euler.x();  // lecture ratee : cap precedent
  unsigned long t = millis();

  if (accN > BOUGE_ACC || gyrN > BOUGE_GYRO) dernierBouge = t;
  msg.bouge = (t - dernierBouge < 1000) ? 1 : 0;

  bool bouge = (accN > SEUIL_ACC) || (gyrN > SEUIL_GYRO);
  if (bouge) {
    debutImmobile = t;
    if (!enMouvement) { enMouvement = true; debutMouvement = t; picGyro = 0; }
    if (gyrN > picGyro) picGyro = gyrN;
  } else if (enMouvement && t - debutImmobile > PIED_POSE_MS) {
    enMouvement = false;                           // le pied vient de se poser
    unsigned long duree = t - debutMouvement;
    if (duree > 200 && duree < 2000 && picGyro > 100) {
      msg.pas++;
      float rad = msg.cap * PI / 180.0;
      msg.x += FOULEE * cos(rad);
      msg.y += FOULEE * sin(rad);
      envoyer();
      Serial.printf("PAS %d  cap=%5.1f  x=%6.2f  y=%6.2f\n", msg.pas, msg.cap, msg.x, msg.y);
    }
  }
  if (t - dernierEnvoi > 500) envoyer();           // message de vie toutes les 0,5 s
  delay(10);
}
