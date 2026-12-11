/*
 * MODULE CEINTURE - DFR1195 (ESP32-S3 + SX1262) + MPU-6050 + LED rouge + buzzer + bouton
 * - recoit SON pied en ESP-NOW (meme numero)
 * - alarme d'immobilite : pied ET torse immobiles 20 s -> pre-alarme, +10 s -> alarme
 * - bouton : 1 clic = je vais bien (arrete l'alarme), 2 clics = victime, appui 3 s = detresse
 * - emet en LoRa (869,525 MHz, SF7, 16 dBm) toutes les 2 s ; alarmes et victimes envoyees 3 fois
 * - RELAIS : renvoie les messages des autres ceintures (3 sauts max, anti-doublon)
 * - sans MPU branche : continue en mode relais seul (pas d'alarme d'immobilite)
 *
 * Carte Arduino : DFRobot LoRaWAN ESP32-S3 - antenne LoRa obligatoire
 * Cablage : voir docs/cablage.md
 */
#include <Wire.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include "DFRobot_LoRaRadio.h"

struct __attribute__((packed)) MsgLoRa {       // doit rester tout en haut (prototypes Arduino)
  uint8_t  magic, type, id, seq, ttl, etat;
  int8_t   etage;
  uint8_t  bat;
  int16_t  x_dm, y_dm, z_dm;
  uint16_t pas;
  uint8_t  piedOK;
};

struct __attribute__((packed)) MessagePied {
  uint8_t  id;
  uint16_t pas;
  float cap;
  float x;
  float y;
  float z;
  uint8_t bouge;
};

struct RecuLoRa { MsgLoRa m; int16_t rssi; };
struct Envoi { MsgLoRa m; unsigned long quand; bool actif; };

// ===== IDENTITE : 1 sur la ceinture du pompier 1, 2 sur celle du pompier 2 =====
const uint8_t ID_BALISE = 1;

const int PIN_BUZZER = 11, PIN_LED = 12, PIN_BOUTON = 13;

// ===== REGLAGES ALARME =====
const float SEUIL_GYRO = 0.5;             // rad/s
const float TOL_ACC    = 1.5;             // m/s2 autour de 9,81
const unsigned long T_PREALARME  = 20000;
const unsigned long T_ALARME     = 10000;
const unsigned long T_APPUI_LONG = 3000;
const unsigned long T_DOUBLE     = 600;
const unsigned long T_PIED_PERDU = 3000;

// ===== REGLAGES LORA =====
#define LORA_FREQ  869525000
#define LORA_EIRP  16
#define LORA_SF    7
#define TTL_DEPART 3
const unsigned long PERIODE_LORA = 2000;

enum Etat { NORMAL, PREALARME, ALARME, DETRESSE };
const char* NOM[] = {"NORMAL", "PRE-ALARME", "ALARME", "DETRESSE"};
Etat etat = NORMAL;

// ----- pied (ESP-NOW) -----
volatile bool nouveauPied = false;
MessagePied pied = {0, 0, 0, 0, 0, 0, 0};
const float HAUTEUR_ETAGE_M = 3.0f;
MessagePied recu;
unsigned long dernierPied = 0;
int rssiPied = 0;

void receptionPied(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (len != sizeof(MessagePied)) return;
  MessagePied tmp;
  memcpy(&tmp, data, sizeof(tmp));
  if (tmp.id != ID_BALISE) return;     // ce n'est pas MON pied
  recu = tmp;
  rssiPied = info->rx_ctrl->rssi;
  nouveauPied = true;
}

// ----- capteurs, bouton -----
Adafruit_MPU6050 mpu;
bool mpuOK = false;
unsigned long debutImmobile = 0, debutEtat = 0, dernierAffichage = 0;
float gyrN = 0, accN = 9.81;
bool torseImmobile = false, piedImmobile = false, piedPerdu = true;

bool boutonPrec = false, longDeclenche = false;
unsigned long debutAppui = 0, dernierRelache = 0;
int nbClics = 0;

// ----- LoRa : envoi + reception (relais) -----
DFRobot_LoRaRadio radio;
uint8_t seqLoRa = 0;
volatile bool txBusy = false, relancerRx = false;
unsigned long debutTx = 0, prochainLoRa = 0;
uint32_t nbEnvois = 0, nbRelayes = 0;
Envoi fileLoRa[12];

RecuLoRa fileRx[8];
volatile uint8_t teteRx = 0, queueRx = 0;

int16_t histoSeq[256][8];
uint8_t posHisto[256];

bool dejaVu(uint8_t id, uint8_t seq) {
  for (int i = 0; i < 8; i++) if (histoSeq[id][i] == seq) return true;
  histoSeq[id][posHisto[id]] = seq;
  posHisto[id] = (posHisto[id] + 1) % 8;
  return false;
}

void loraTxDone(void) { txBusy = false; relancerRx = true; }
void loraRxError(void) {}
void loraRxDone(uint8_t *payload, uint16_t size, int16_t rssi, int8_t snr) {
  if (size != sizeof(MsgLoRa)) return;
  uint8_t suivant = (teteRx + 1) % 8;
  if (suivant == queueRx) return;
  memcpy(&fileRx[teteRx].m, payload, sizeof(MsgLoRa));
  fileRx[teteRx].rssi = rssi;
  teteRx = suivant;
}

MsgLoRa creerMsg(uint8_t type) {
  MsgLoRa m;
  m.magic = 0xB5; m.type = type; m.id = ID_BALISE; m.seq = seqLoRa++; m.ttl = TTL_DEPART;
  m.etat = etat;
  m.etage = (int8_t)(pied.z >= 0 ? floor(pied.z / HAUTEUR_ETAGE_M) : -floor((-pied.z) / HAUTEUR_ETAGE_M));
  m.bat = 100;        // batterie : a venir
  m.x_dm = (int16_t)round(pied.x * 10); m.y_dm = (int16_t)round(pied.y * 10);
  m.z_dm = (int16_t)round(pied.z * 10);
  m.pas = pied.pas; m.piedOK = piedPerdu ? 0 : 1;
  return m;
}

void planifier(const MsgLoRa &m, unsigned long quand) {
  for (int i = 0; i < 12; i++)
    if (!fileLoRa[i].actif) { fileLoRa[i].m = m; fileLoRa[i].quand = quand; fileLoRa[i].actif = true; return; }
}

void envoyerImportant(uint8_t type) {
  unsigned long t = millis();
  MsgLoRa m = creerMsg(type);
  planifier(m, t);
  planifier(m, t + 300 + random(200));
  planifier(m, t + 800 + random(300));
}

void gererRelais(unsigned long t) {
  while (queueRx != teteRx) {
    RecuLoRa r = fileRx[queueRx];
    queueRx = (queueRx + 1) % 8;
    MsgLoRa m = r.m;
    if (m.magic != 0xB5) continue;
    if (m.id == ID_BALISE) continue;        // mon propre message renvoye par l'autre
    if (dejaVu(m.id, m.seq)) continue;
    if (m.ttl == 0) continue;
    m.ttl--;
    planifier(m, t + 50 + random(250));
    nbRelayes++;
    Serial.printf("Relais : B%u seq=%u RSSI=%d -> renvoye (sauts restants %u)\n", m.id, m.seq, r.rssi, m.ttl);
  }
}

void gererEnvoiLoRa(unsigned long t) {
  if (relancerRx) { relancerRx = false; radio.startRx(); }
  if (txBusy && t - debutTx > 1000) { txBusy = false; radio.startRx(); }
  if (txBusy) return;
  int best = -1;
  for (int i = 0; i < 12; i++)
    if (fileLoRa[i].actif && (long)(t - fileLoRa[i].quand) >= 0 && (best < 0 || fileLoRa[i].quand < fileLoRa[best].quand)) best = i;
  if (best < 0) return;
  txBusy = true; debutTx = t;
  radio.sendData((uint8_t*)&fileLoRa[best].m, sizeof(MsgLoRa));
  fileLoRa[best].actif = false;
  nbEnvois++;
}

// ----- alarme -----
void changerEtat(Etat e) {
  etat = e;
  debutEtat = millis();
  Serial.printf(">>> ETAT : %s\n", NOM[e]);
  if (e == NORMAL) planifier(creerMsg(1), millis());
  else envoyerImportant(1);
}

void bip(int n) {
  for (int i = 0; i < n; i++) {
    digitalWrite(PIN_BUZZER, HIGH); digitalWrite(PIN_LED, HIGH); delay(120);
    digitalWrite(PIN_BUZZER, LOW);  digitalWrite(PIN_LED, LOW);  delay(150);
  }
}

void toutVaBien(unsigned long t) {
  Serial.println("Je vais bien (clic) -> alarme arretee");
  changerEtat(NORMAL);
  debutImmobile = t;
  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_LED, LOW);
  bip(1);
}

void gererBouton(unsigned long t) {
  bool appuye = (digitalRead(PIN_BOUTON) == LOW);
  if (appuye && !boutonPrec) { debutAppui = t; longDeclenche = false; debutImmobile = t; }
  if (appuye && !longDeclenche && t - debutAppui >= T_APPUI_LONG) {
    longDeclenche = true;
    nbClics = 0;
    if (etat != DETRESSE) changerEtat(DETRESSE);
  }
  if (!appuye && boutonPrec && !longDeclenche) {
    unsigned long d = t - debutAppui;
    if (d > 30 && d < 1000) {
      if (etat != NORMAL) { toutVaBien(t); nbClics = 0; }
      else { nbClics++; dernierRelache = t; }
    }
  }
  boutonPrec = appuye;
  if (nbClics > 0 && !appuye && t - dernierRelache > T_DOUBLE) {
    if (nbClics >= 2) {
      Serial.printf("*** VICTIME SIGNALEE *** en x=%.1f m  y=%.1f m\n", pied.x, pied.y);
      envoyerImportant(2);
      bip(2);
    }
    nbClics = 0;
  }
}

void gererImmobilite(unsigned long t) {
  if (mpuOK) {
    sensors_event_t a, g, temp;
    mpu.getEvent(&a, &g, &temp);
    accN = sqrt(a.acceleration.x * a.acceleration.x + a.acceleration.y * a.acceleration.y + a.acceleration.z * a.acceleration.z);
    gyrN = sqrt(g.gyro.x * g.gyro.x + g.gyro.y * g.gyro.y + g.gyro.z * g.gyro.z);
    torseImmobile = (gyrN < SEUIL_GYRO) && (fabs(accN - 9.81) < TOL_ACC);
  } else {
    torseImmobile = false;
  }
  piedPerdu = (t - dernierPied > T_PIED_PERDU);
  piedImmobile = piedPerdu || (pied.bouge == 0);
  bool immobile = torseImmobile && piedImmobile;
  if (!immobile) debutImmobile = t;
  if (etat == NORMAL && t - debutImmobile >= T_PREALARME) changerEtat(PREALARME);
  else if (etat == PREALARME) {
    if (!immobile) { Serial.println("Mouvement detecte"); changerEtat(NORMAL); }
    else if (t - debutEtat >= T_ALARME) changerEtat(ALARME);
  }
}

void signaux(unsigned long t) {
  bool led = false, buz = false;
  switch (etat) {
    case NORMAL:    break;
    case PREALARME: led = (t / 500) % 2; buz = (t % 2000) < 100; break;
    case ALARME:    led = (t / 150) % 2; buz = (t / 300) % 2;    break;
    case DETRESSE:  led = (t / 80) % 2;  buz = (t / 150) % 2;    break;
  }
  digitalWrite(PIN_LED, led);
  digitalWrite(PIN_BUZZER, buz);
}

void setup() {
  Serial.begin(115200);
  delay(2000);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BOUTON, INPUT_PULLUP);
  for (int i = 0; i < 256; i++) { posHisto[i] = 0; for (int j = 0; j < 8; j++) histoSeq[i][j] = -1; }

  Wire.begin(8, 9);
  mpuOK = mpu.begin(0x68, &Wire);
  Serial.println(mpuOK ? "MPU-6050 OK" : "MPU-6050 NON DETECTE -> mode relais seul (pas d'alarme d'immobilite)");

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);
  if (esp_now_init() != ESP_OK) Serial.println("Erreur ESP-NOW");
  esp_now_register_recv_cb(receptionPied);

  radio.init();
  radio.setTxCB(loraTxDone);
  radio.setRxCB(loraRxDone);
  radio.setRxErrorCB(loraRxError);
  radio.setFreq(LORA_FREQ);
  radio.setEIRP(LORA_EIRP);
  radio.setSF(LORA_SF);
  radio.setBW(BW_125);
  radio.startRx();
  randomSeed(esp_random());
  prochainLoRa = millis() + 1000 + ID_BALISE * 300;

  debutImmobile = millis();
  bip(3);
  Serial.printf("Ceinture B%u prete (emission + relais)\n", ID_BALISE);
  changerEtat(NORMAL);
}

void loop() {
  unsigned long t = millis();
  if (nouveauPied) {
    nouveauPied = false;
    if (recu.pas != pied.pas) Serial.printf("PAS %u  cap=%5.1f  x=%6.2f  y=%6.2f  z=%5.2f\n", recu.pas, recu.cap, recu.x, recu.y, recu.z);
    pied = recu;
    dernierPied = t;
  }
  gererBouton(t);
  gererImmobilite(t);
  signaux(t);
  if ((long)(t - prochainLoRa) >= 0) {
    planifier(creerMsg(1), t);
    prochainLoRa = t + PERIODE_LORA + random(-150, 150);
  }
  gererRelais(t);
  gererEnvoiLoRa(t);
  if (t - dernierAffichage > 1000) {
    dernierAffichage = t;
    Serial.printf("B%u Etat=%-10s | immobile %2lu s | torse=%s pied=%s | pas=%u | LoRa envoyes=%lu dont relayes=%lu\n",
                  ID_BALISE, NOM[etat], (t - debutImmobile) / 1000,
                  mpuOK ? (torseImmobile ? "immobile" : "bouge") : "SANS MPU",
                  piedPerdu ? "PERDU" : (pied.bouge ? "bouge" : "immobile"),
                  pied.pas, nbEnvois, nbRelayes);
  }
  delay(5);
}
