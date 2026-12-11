/*
 * PASSERELLE - DFR1195 (ESP32-S3 + SX1262) branchee en USB au PC / a la tablette du chef
 * Recoit les messages LoRa des ceintures (869,525 MHz, SF7, BW125), supprime les doublons
 * (8 derniers numeros par balise) et ecrit une ligne JSON par message sur l'USB (115200 bauds).
 * Le site (application/index.html) lit ces lignes avec Web Serial (Chrome / Edge).
 *
 * Carte Arduino : DFRobot LoRaWAN ESP32-S3 - antenne LoRa obligatoire
 */
#include "DFRobot_LoRaRadio.h"

struct __attribute__((packed)) MsgLoRa {
  uint8_t  magic, type, id, seq, ttl, etat;
  int8_t   etage;
  uint8_t  bat;
  int16_t  x_dm, y_dm, z_dm;
  uint16_t pas;
  uint8_t  piedOK;
};

struct Recu { MsgLoRa m; int16_t rssi; int8_t snr; };

#define LORA_FREQ  869525000
#define LORA_SF    7
#define TTL_DEPART 3

// ===== true = n'affiche QUE les messages passes par un relais (pour prouver le maillage) =====
const bool TEST_RELAIS = false;

const char* ETAT_JSON[] = {"NORMAL", "PREALARME", "ALARME", "DETRESSE"};

DFRobot_LoRaRadio radio;

Recu fileRx[8];
volatile uint8_t teteRx = 0, queueRx = 0;
volatile uint32_t nbErreurs = 0;

int16_t histoSeq[256][8];
uint8_t posHisto[256];
uint32_t nbMessages = 0, nbDirectsIgnores = 0;

bool dejaRecu(uint8_t id, uint8_t seq) {
  for (int i = 0; i < 8; i++) if (histoSeq[id][i] == seq) return true;
  histoSeq[id][posHisto[id]] = seq;
  posHisto[id] = (posHisto[id] + 1) % 8;
  return false;
}

void loraRxDone(uint8_t *payload, uint16_t size, int16_t rssi, int8_t snr) {
  if (size != sizeof(MsgLoRa)) return;
  uint8_t suivant = (teteRx + 1) % 8;
  if (suivant == queueRx) return;
  memcpy(&fileRx[teteRx].m, payload, sizeof(MsgLoRa));
  fileRx[teteRx].rssi = rssi;
  fileRx[teteRx].snr = snr;
  teteRx = suivant;
}

void loraRxError(void) { nbErreurs++; }

void setup() {
  Serial.begin(115200);
  delay(2000);
  for (int i = 0; i < 256; i++) { posHisto[i] = 0; for (int j = 0; j < 8; j++) histoSeq[i][j] = -1; }

  radio.init();
  radio.setRxCB(loraRxDone);
  radio.setRxErrorCB(loraRxError);
  radio.setFreq(LORA_FREQ);
  radio.setSF(LORA_SF);
  radio.setBW(BW_125);
  radio.startRx();

  Serial.println(TEST_RELAIS ? "# Passerelle prete - MODE TEST RELAIS (messages directs ignores)"
                             : "# Passerelle prete - 869.525 MHz SF7");
}

void loop() {
  while (queueRx != teteRx) {
    Recu r = fileRx[queueRx];
    queueRx = (queueRx + 1) % 8;
    MsgLoRa &m = r.m;

    if (m.magic != 0xB5) continue;                         // pas notre reseau
    uint8_t sauts = TTL_DEPART - m.ttl;
    if (TEST_RELAIS && sauts == 0) { nbDirectsIgnores++; continue; }
    if (dejaRecu(m.id, m.seq)) continue;                   // doublon (repetition ou relais)
    nbMessages++;

    if (m.type == 2) {
      Serial.printf("{\"id\":\"B%u\",\"type\":\"VICTIME\",\"x\":%.1f,\"y\":%.1f,\"z\":%.1f,\"etage\":%d,\"sauts\":%u}\n",
                    m.id, m.x_dm / 10.0, m.y_dm / 10.0, m.z_dm / 10.0, m.etage, sauts);
    } else {
      Serial.printf("{\"id\":\"B%u\",\"x\":%.1f,\"y\":%.1f,\"z\":%.1f,\"etage\":%d,\"etat\":\"%s\",\"bat\":%u,\"rssi\":%d,\"snr\":%d,\"pas\":%u,\"pied\":%u,\"seq\":%u,\"sauts\":%u}\n",
                    m.id, m.x_dm / 10.0, m.y_dm / 10.0, m.z_dm / 10.0, m.etage, ETAT_JSON[m.etat & 3],
                    m.bat, r.rssi, r.snr, m.pas, m.piedOK, m.seq, sauts);
    }
  }
  delay(5);
}
