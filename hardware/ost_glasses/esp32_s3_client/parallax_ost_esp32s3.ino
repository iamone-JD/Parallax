/*
 * Parallax XR — Cliente de referencia ESP32-S3 para Lentes AR Ópticos (OST 45°).
 *
 * Protocolos compatibles 100% con `station/server.py`:
 *   1. TX UDP puerto 5005 (100 Hz): Paquete binario `PXIM` (24 bytes little-endian)
 *      con orientación del IMU (MPU6050 / BNO085) y distancia ToF (VL53L0X).
 *   2. RX UDP / Multicast 239.255.42.1:5006: Fotogramas MJPEG fragmentados `PXF1`
 *      con descarte inmediato de cuadros atrasados (< 30-40 ms sin lag acumulativo).
 *
 * Bibliotecas sugeridas (Arduino IDE / PlatformIO):
 *   - WiFi / WiFiUdp (incluidas en ESP32 Core)
 *   - Wire (I2C para MPU6050 en 0x68 y VL53L0X en 0x29)
 *   - TFT_eSPI + TJpg_Decoder (para 1.28" IPS 240x240 o 0.71" Round LCD 160x160)
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <Wire.h>

// --- Configuración de intranet offline del aula (ajustar antes de flashear) ---
static const char* WIFI_SSID   = "PARALLAX_LAB_5G";
static const char* WIFI_PASS   = "CAMBIAR_CLAVE_AULA";
static const char* MASTER_IP   = "192.168.1.10";
static const uint16_t IMU_PORT = 5005;
static const uint16_t VID_PORT = 5006;
static const IPAddress MCAST_IP(239, 255, 42, 1);

static const uint32_t DEVICE_ID = 1;
static const uint8_t  MY_ZONE   = 0;  // 0=Frente, 1=Derecha, 2=Atrás, 3=Izquierda
static const uint8_t  MPU_ADDR  = 0x68;

// Paquete binario IMU `PXIM` (24 bytes exactos, coincide con station/protocol.py)
struct __attribute__((packed)) ParallaxImuPacket {
  char     magic[4];   // "PXIM"
  uint32_t device_id;
  float    yaw;
  float    pitch;
  float    roll;
  float    tof_mm;
};

// Cabecera UDP MJPEG `PXF1` (14 bytes exactos, coincide con station/protocol.py)
struct __attribute__((packed)) ParallaxFrameHeader {
  char     magic[4];   // "PXF1"
  uint32_t frame_id;
  uint16_t chunk_idx;
  uint8_t  chunk_total;
  uint8_t  zone_id;
  uint16_t payload_len;
};

WiFiUDP udpImu;
WiFiUDP udpVideo;

// Buffer de reensamblado para 1 cuadro MJPEG compacto (240x240 ~8-18 KB)
static const size_t MAX_JPEG_SIZE = 32768;
static uint8_t  jpegBuf[MAX_JPEG_SIZE];
static uint8_t  rxPacket[1460];
static uint32_t curFrameId    = 0;
static uint16_t expectedMask  = 0;
static uint16_t receivedCount = 0;
static uint8_t  expectedTotal = 0;
static size_t   curFrameBytes = 0;

// Estado del filtro complementario 6 ejes (MPU6050)
static float fYaw = 0.0f, fPitch = 0.0f, fRoll = 0.0f;
static uint32_t lastImuUs = 0;

static void initMpu6050() {
  Wire.begin();
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B);  // PWR_MGMT_1
  Wire.write(0x00);  // Despertar sensor
  Wire.endTransmission(true);
}

static bool readMpu6050(float dtSec) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, (uint8_t)14, (uint8_t)true) != 14) return false;

  int16_t axRaw = (Wire.read() << 8) | Wire.read();
  int16_t ayRaw = (Wire.read() << 8) | Wire.read();
  int16_t azRaw = (Wire.read() << 8) | Wire.read();
  (void)((Wire.read() << 8) | Wire.read());  // Temperatura
  int16_t gxRaw = (Wire.read() << 8) | Wire.read();
  int16_t gyRaw = (Wire.read() << 8) | Wire.read();
  int16_t gzRaw = (Wire.read() << 8) | Wire.read();

  float ax = axRaw / 16384.0f;
  float ay = ayRaw / 16384.0f;
  float az = azRaw / 16384.0f;
  float gx = gxRaw / 131.0f;
  float gy = gyRaw / 131.0f;
  float gz = gzRaw / 131.0f;

  float accelPitch = atan2f(-ax, sqrtf(ay * ay + az * az) + 1e-6f) * 57.29578f;
  float accelRoll  = atan2f(ay, az + 1e-6f) * 57.29578f;

  const float alpha = 0.96f;
  fPitch = alpha * (fPitch + gy * dtSec) + (1.0f - alpha) * accelPitch;
  fRoll  = alpha * (fRoll  + gx * dtSec) + (1.0f - alpha) * accelRoll;
  fYaw  += gz * dtSec;
  if (fYaw > 180.0f) fYaw -= 360.0f;
  if (fYaw < -180.0f) fYaw += 360.0f;
  return true;
}

static void onCompleteJpegFrame(const uint8_t* data, size_t len, uint32_t frameId) {
  // Hook de renderizado en micro-pantalla (conectar TJpgDec.drawJpg(0, 0, data, len) con TFT_eSPI)
  (void)data;
  static uint32_t lastLogMs = 0;
  uint32_t now = millis();
  if (now - lastLogMs > 1000) {
    lastLogMs = now;
    Serial.printf("[PXF1] Frame #%lu recibido (%u bytes)\n", (unsigned long)frameId, (unsigned)len);
  }
}

static void pollUdpVideo() {
  int pktLen = udpVideo.parsePacket();
  if (pktLen < (int)sizeof(ParallaxFrameHeader) || pktLen > (int)sizeof(rxPacket)) return;

  int n = udpVideo.read(rxPacket, pktLen);
  if (n < (int)sizeof(ParallaxFrameHeader)) return;

  ParallaxFrameHeader hdr;
  memcpy(&hdr, rxPacket, sizeof(hdr));
  if (memcmp(hdr.magic, "PXF1", 4) != 0) return;
  if (hdr.zone_id != MY_ZONE) return;
  if (hdr.frame_id < curFrameId) return;  // Descartar paquetes viejos (anti-lag)

  if (hdr.frame_id > curFrameId) {
    curFrameId    = hdr.frame_id;
    expectedTotal = hdr.chunk_total;
    receivedCount = 0;
    curFrameBytes = 0;
    expectedMask  = 0;
  }

  size_t offset = (size_t)hdr.chunk_idx * 1150;
  if (offset + hdr.payload_len > MAX_JPEG_SIZE) return;
  memcpy(jpegBuf + offset, rxPacket + sizeof(hdr), hdr.payload_len);
  if (offset + hdr.payload_len > curFrameBytes) curFrameBytes = offset + hdr.payload_len;
  receivedCount++;

  if (expectedTotal > 0 && receivedCount >= expectedTotal) {
    onCompleteJpegFrame(jpegBuf, curFrameBytes, curFrameId);
    receivedCount = 0;
    expectedTotal = 0;
  }
}

void setup() {
  Serial.begin(115200);
  initMpu6050();

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // Mantener latencia Wi-Fi mínima (< 10 ms)
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
  }

  udpVideo.beginMulticast(MCAST_IP, VID_PORT);
  lastImuUs = micros();
  Serial.printf("Parallax ESP32-S3 OST listo (IP=%s, Zona=%u)\n", WiFi.localIP().toString().c_str(), MY_ZONE);
}

void loop() {
  pollUdpVideo();

  uint32_t nowUs = micros();
  if (nowUs - lastImuUs >= 10000) {  // 100 Hz
    float dt = (nowUs - lastImuUs) * 1e-6f;
    lastImuUs = nowUs;
    readMpu6050(dt);

    ParallaxImuPacket pkt;
    memcpy(pkt.magic, "PXIM", 4);
    pkt.device_id = DEVICE_ID;
    pkt.yaw       = fYaw;
    pkt.pitch     = fPitch;
    pkt.roll      = fRoll;
    pkt.tof_mm    = 420.0f;  // Reemplazar con lectura VL53L0X cuando esté conectado

    udpImu.beginPacket(MASTER_IP, IMU_PORT);
    udpImu.write(reinterpret_cast<const uint8_t*>(&pkt), sizeof(pkt));
    udpImu.endPacket();
  }
}
