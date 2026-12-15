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
  float z;            // metres (elevation estimee en escaliers)
  uint8_t bouge;      // 1 = le pied a bouge dans la derniere seconde
};

// ===== 1 = pied du pompier 1, 2 = pied du pompier 2 (meme numero que sa ceinture) =====
const uint8_t ID_PIED = 1;

Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28, &Wire);
uint8_t diffusion[] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
MessagePied msg = {ID_PIED, 0, 0, 0, 0, 0, 0};

const float FOULEE = 1.0;                         // m par pas de CE pied (a calibrer)
// Fin d'un pas jugee sur la rotation seule : a l'appui, l'acceleration reste agitee.
const float SEUIL_GYRO = 60.0;                    // deg/s, au-dessus le pied est en mouvement
const float SEUIL_PIC_GYRO = 100.0;               // rotation minimale atteinte pendant un pas
const float BOUGE_ACC = 0.6, BOUGE_GYRO = 15.0;   // detection d'un petit mouvement
const unsigned long PIED_POSE_MS = 40;            // calme qui signale le pied pose
const unsigned long DUREE_MIN_MS = 200;           // plus court : choc, pas un pas
const unsigned long ECART_MIN_PAS_MS = 500;       // evite de compter deux fois un meme pas
// Marche rapide : le pied n'est pas toujours calme entre deux pas. Un nouveau balancement
// (rotation retombee puis repartie) termine alors le pas precedent. A regler sur essais.
const float SEUIL_CREUX = 120.0;                  // deg/s, la rotation retombe
const float SEUIL_REPRISE = 250.0;                // deg/s, nouveau balancement
const unsigned long PERIODE_MIN_PAS_MS = 750;     // duree minimale d'un pas enchaine
const float SEUIL_DZ_ESCALIER = 0.14;             // elevation minimale d'un pas d'escalier (m)
const float MAX_DZ_PAS = 0.50;                    // borne par pas (anti-pic)

bool enMouvement = false, creux = false;
unsigned long debutMouvement = 0, debutImmobile = 0, dernierEnvoi = 0, dernierBouge = 0;
unsigned long dernierImu = 0, finSwing = 0, dernierPas = 0;
float picGyro = 0;
float vzPas = 0, dzPas = 0, vzFin = 0, dzFin = 0;

void envoyer() {
  esp_now_send(diffusion, (uint8_t*)&msg, sizeof(msg));
  dernierEnvoi = millis();
}

// Remet a zero les mesures du mouvement en cours, qui commence a l'instant t.
void demarrerMouvement(unsigned long t) {
  debutMouvement = t;
  finSwing = t;
  creux = false;
  picGyro = 0;
  vzPas = 0;
  dzPas = 0;
  vzFin = 0;
  dzFin = 0;
}

// Ajoute un pas dans la direction du cap, l'envoie et l'affiche.
void compterPas(unsigned long duree, const char* origine) {
  msg.pas++;
  float rad = msg.cap * PI / 180.0;
  msg.x += FOULEE * cos(rad);
  msg.y += FOULEE * sin(rad);

  // Heuristique escaliers : double integration verticale sur le pas avec remise a zero (ZUPT).
  float tSwing = (finSwing > debutMouvement) ? (finSwing - debutMouvement) / 1000.0f : 0.0f;
  if (tSwing > 0.15f && tSwing < 2.0f) {
    float dz = dzFin - 0.5f * vzFin * tSwing;
    if (fabs(dz) >= SEUIL_DZ_ESCALIER) {
      if (dz > MAX_DZ_PAS) dz = MAX_DZ_PAS;
      if (dz < -MAX_DZ_PAS) dz = -MAX_DZ_PAS;
      msg.z += dz;
    }
  }

  envoyer();
  Serial.printf("PAS %d  cap=%5.1f  x=%6.2f  y=%6.2f  z=%5.2f  duree=%lu ms  pic=%.0f %s\n",
                msg.pas, msg.cap, msg.x, msg.y, msg.z, duree, picGyro, origine);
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
  imu::Vector<3> grav  = bno.getVector(Adafruit_BNO055::VECTOR_GRAVITY);
  float accN = acc.magnitude(), gyrN = gyr.magnitude(), gravN = grav.magnitude();
  float accVert = (gravN > 5.0f)
    ? (acc.x() * grav.x() + acc.y() * grav.y() + acc.z() * grav.z()) / gravN
    : 0.0f;
  if (!(euler.x() == 0.0 && euler.y() == 0.0 && euler.z() == 0.0)) msg.cap = euler.x();  // lecture ratee : cap precedent
  unsigned long t = millis();
  float dt = (dernierImu > 0) ? min(0.1f, (t - dernierImu) / 1000.0f) : 0.0f;
  dernierImu = t;

  if (accN > BOUGE_ACC || gyrN > BOUGE_GYRO) dernierBouge = t;
  msg.bouge = (t - dernierBouge < 1000) ? 1 : 0;

  bool bouge = gyrN > SEUIL_GYRO;
  if (bouge) {
    debutImmobile = t;
    if (!enMouvement) {
      enMouvement = true;
      demarrerMouvement(t);
    }
    if (gyrN > picGyro) picGyro = gyrN;
  }
  if (enMouvement) {
    if (gyrN < SEUIL_CREUX) creux = true;
    if (creux && gyrN > SEUIL_REPRISE && t - debutMouvement > PERIODE_MIN_PAS_MS) {
      compterPas(t - debutMouvement, "ENCHAINE");
      demarrerMouvement(t);
      picGyro = gyrN;
    }
    vzPas += accVert * dt;
    dzPas += vzPas * dt;
    if (bouge) {
      vzFin = vzPas;
      dzFin = dzPas;
      finSwing = t;
    } else if (t - debutImmobile > PIED_POSE_MS) {
      enMouvement = false;                           // le pied vient de se poser
      unsigned long duree = t - debutMouvement;
      // Pas de duree maximale : un mouvement long (pas enchaines) compte au moins un pas.
      if (duree > DUREE_MIN_MS && picGyro > SEUIL_PIC_GYRO && t - dernierPas > ECART_MIN_PAS_MS) {
        dernierPas = t;
        compterPas(duree, "");
      } else if (picGyro > SEUIL_PIC_GYRO) {
        // Pour regler les seuils : mouvement franc mais non compte.
        Serial.printf("REJET  duree=%lu ms  pic=%.0f\n", duree, picGyro);
      }
    }
  }
  if (t - dernierEnvoi > 500) envoyer();           // message de vie toutes les 0,5 s
  delay(10);
}
