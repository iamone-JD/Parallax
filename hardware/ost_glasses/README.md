# Hardware de Referencia · Lentes AR Ópticos Parallax (OST 45°)

Documentación técnica, lista de materiales (Fase 1, \$35–\$85 USD) y guía de calibración óptica para conectar lentes **Optical See-Through (Beam Splitter a 45°)** a la Estación Maestra offline de Parallax (`station/server.py`).

## 1. Arquitectura óptica y calibración mecánica
- **Divisor de haz (45°):** vidrio semitransparente 50/50 o película reflector asimétrica **70/30** (60–70% reflexión interna) + visera superior para bloquear luz cenital y lámina solar desmontable (15–25% transmisión exterior).
- **Lente colimadora:** lupa biconvexa de focal corta o prisma óptico de 90° entre la micro-pantalla y el combinador, montada en **riel deslizante con tornillo** y **bisagra regulable a 45°**.
- **Reglas de renderizado OST en `holo.html`:**
  1. Activa el panel **👓 Lentes OST & Salón** y selecciona el preset (`OLED 0.96" 128×64`, `LCD 0.71" 160×160`, `IPS 1.28" 240×240` o `Micro-OLED 720p`).
  2. Mantén **Espejo 45° (Mirror X)** y **Fondo OLED `#000`** activos (negro = píxel apagado = transparente).
  3. Activa **Mira focal** para enfocar el riel deslizante y centrar la bisagra antes de fijar medidas.
  4. Usa paleta **OST Cian** u **OST Verde fotópico** para máximo contraste sobre entornos iluminados.

## 2. BOM de referencia (Fase 1)
| Componente | Opción MVP (\$35–\$50) | Opción Intermedia (\$65–\$85) |
|---|---|---|
| Cómputo + Cámara | ESP32-S3 + OV2640 | Raspberry Pi Zero 2 W + Pi Camera |
| Micro-pantalla | OLED 0.96" SSD1306 (128×64) | Waveshare 0.71" (160×160) o IPS 1.28" (240×240) |
| IMU | MPU6050 (6 ejes, filtro complementario) | BNO085 (9 ejes con fusión interna) |
| Profundidad (alternativa LiDAR) | VL53L0X (ToF 1 punto) | VL53L5CX (ToF multizona 8×8) |
| Óptica y Montura | Acrílico 45° + lupa + lentes de seguridad | Beam splitter 70/30 + prisma 90° + PLA 3D |

## 3. Arranque rápido en aula (100% Offline, 0 Mbps Internet)
1. Conecta la PC del profesor por **Ethernet Gigabit** a un router Wi-Fi 5/6 (5 GHz con **IGMP Snooping** activo).
2. Inicia la Estación Maestra:
   ```bash
   python3 station/server.py --port 8080 --udp-imu 5005 --udp-video 5006
   ```
3. Abre la vista del docente en la PC:
   `http://127.0.0.1:8080/holo.html?lab=network&role=master`
4. Abre clientes alumnos (teléfonos, laptops o Raspberry Pi Zero 2 W) en **Estrategia Híbrida**:
   `http://<IP_PC>:8080/holo.html?lab=network&role=student&zone=left&ost=ips_240x240&mirror=1&profile=LITE`
5. Para probar sin hardware físico, lanza el simulador UDP IMU a 100 Hz:
   ```bash
   python3 station/imu_simulator.py --host 127.0.0.1 --port 5005 --hz 100 --seconds 20
   ```
6. Clientes de hardware incluidos:
   - ESP32-S3: `hardware/ost_glasses/esp32_s3_client/parallax_ost_esp32s3.ino`
   - Raspberry Pi Zero 2 W: `hardware/ost_glasses/pi_zero_client/client_pi.py`
