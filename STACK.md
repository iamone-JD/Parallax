# Stack Tecnológico · Parallax XR

Documento de referencia del stack tecnológico actualmente implementado en **Parallax XR (v2.7 — Parallax Vision Fiduciales 6-DoF + Texturas ORB + Puente OpenCV + Workbench Entregas 1–3)** — plataforma universitaria de experimentación científica en 3D, Realidad Aumentada (RA), Realidad Mediada (DR) y Lentes AR Ópticos (OST 45°).

> **Principios de diseño del stack:** 100% código abierto, **sin bundlers ni frameworks pesados**, **cero APIs comerciales de pago**, operación **offline-first** en aulas universitarias y cumplimiento estricto de seguridad y privacidad (`0 innerHTML`, `0 eval`, CSP por página).

---

## 1. Mapa general de capas

```mermaid
flowchart TB
    subgraph CLIENT["Capa Cliente (Navegador / Móvil / Visor / Lentes OST)"]
        WEB["HTML5 + CSS3 + ES Modules (Vanilla JS)"]
        GFX["Parallax Rendering Engine\nThree.js 0.170.0 · WebGL 2 · GLSL · PBR · PMREM"]
        XR["WebXR immersive-ar + XRHand\nQuick Look (iOS) · Scene Viewer (Android)"]
        CV["Visión y Mediada en cliente\nMediaPipe 0.10.14 (2 manos) · HSV · Homografía DLT\nFiduciales 6-DoF · Texturas FAST/BRIEF-128 + RANSAC"]
        LABS["Motores científicos propios\nRobotics 2R · Network L1–L3 · Atomic IUPAC/NIST"]
        OST["Modo Óptico OST 45°\nMirror X · OLED #000 · Modos A/B1/B2"]
    end

    subgraph LAN["Estación Maestra LAN Offline (Python 3 stdlib)"]
        HTTP["HTTP/1.1 + SSE (TCP_NODELAY)\nEstrategia Híbrida JSON"]
        UDP_IMU["Receptor UDP IMU PXIM (5005)\n100–200 Hz · MPU6050 / BNO085"]
        UDP_VID["Difusor UDP/Multicast PXF1 (5006)\nMJPEG anti-lag · 239.255.42.1"]
        HB["Puentes opcionales cámara fija\nOpenCV + MediaPipe (Manos) · ORB + ArUco (Visión)"]
    end

    subgraph HW["Hardware de Lentes OST (Fase 1 · $35–$85 USD)"]
        ESP["ESP32-S3 + OV2640 + MPU6050\nOLED 0.96\" / IPS 1.28\""]
        PI["Raspberry Pi Zero 2 W + BNO085\nKiosk Híbrido / RX PXF1"]
    end

    subgraph DEVOPS["Build, Pruebas y Despliegue"]
        PY["Python 3 (generar.py · empaquetar.py · construir.py)\nglTF 2.0 (.glb) + Respaldo_3D.html + ZIP"]
        TEST["Node.js 22+ + Python 3\n37 pruebas automatizadas (verificar.mjs + 9 unittest)"]
        CI["GitHub Actions (mínimo privilegio)\nGitHub Pages HTTPS + _headers OWASP"]
    end

    CLIENT <--> LAN
    LAN <--> HW
    DEVOPS --> CLIENT
```

---

## 2. Frontend Web y Motor Gráfico 3D

| Tecnología | Versión / Estándar | Uso en Parallax | Archivos clave |
|---|---|---|---|
| **HTML5 / CSS3 / JavaScript ES6+** | ES Modules nativos (sin Webpack/Vite/React) | UI espacial sobria, DOM 100% seguro (`createElement`/`textContent`), cero compilación en cliente. | `CABE_2R_UNC/web/*.html` |
| **Three.js** | `0.170.0` (fijada vía `importmap`) | Escena 3D en metros reales (`1 u = 1 m`), `OrbitControls`, `InstancedMesh`, `CatmullRomCurve3`, `TubeGeometry`, `EffectComposer`, `UnrealBloomPass` selectivo. | `web/holo.html`, `web/engine/*`, `web/labs/*` |
| **WebGL 2 + GLSL** | Shaders personalizados (`ShaderMaterial`) | Densidad electrónica volumétrica de sprites gaussianos, isosuperficies Fresnel con corte transversal Z, y shader de Realidad Disminuida (Focus DR). | `web/labs/atomic/electronDensity.js`, `web/diagnostic.html` |
| **Pipeline PBR propio** | `ACESFilmicToneMapping`, `sRGB`, `PMREM`, `PCFSoftShadowMap` | Entorno IBL procedural sin HDRIs externos, iluminación de 3 puntos, biblioteca PBR con microtexturas procedurales en `CanvasTexture` y perfiles adaptativos `LITE` / `BALANCED` / `ULTRA`. | `web/engine/{environment,lighting,materials,performance}.js` |
| **`@google/model-viewer`** | `4.x` (empaquetado localmente en `web/view.js`) | Visor 3D/RA de las Prácticas 01–03 (WebXR DOM Overlay, Scene Viewer y Quick Look) con 0 tráfico externo y respaldo 100% offline. | `web/index.html`, `web/view.js`, `Respaldo_3D.html` |
| **Canvas 2D + SVG + PWA** | Web Standards (`manifest.webmanifest`) | Texturas dinámicas (monitores de PC, encoders graduados, tapete ESD), diagramas 2D, generador QR ISO/IEC 18004 offline, captura MJPEG e instalación en iOS/Android. | `web/index.html`, `web/mediated.html`, `web/manifest.webmanifest` |

---

## 3. Realidad Aumentada, Realidad Mediada y Visión por Computadora

| Tecnología | Alcance | Rol exacto |
|---|---|---|
| **WebXR Device API** | `immersive-ar`, `local-floor`, `hit-test`, `hand-tracking` (`XRHand`), `dom-overlay` | Anclaje espacial sobre mesa y manipulación directa por pellizco (*pinch-to-grab*) en visores MR/RA y Android compatible. |
| **AR Quick Look (iOS) / Scene Viewer (Android)** | Integrado vía `@google/model-viewer` + `.glb` dinámicos | Visualización RA móvil en iPhone/iPad (Safari) y Android sin instalar apps. |
| **MediaPipe Tasks Vision** | `0.10.14` (WASM + `hand_landmarker.task`, carga diferida bajo demanda) | Seguimiento local simultáneo de hasta **2 manos** (21 puntos c/u) vía webcam para pellizco y gesto ✌️ en `holo.html` (estabilizado por `web/shared/handTracking.js`: validación anatómica + área 2D de palma, emparejamiento 2×2, filtro One-Euro, arbitraje automático de mano activa vs mano pasiva + botón `⇄ CAMBIAR (2)` y pellizco invariante a escala) y benchmark en `diagnostic.html` (descartado en perfil `LITE` CPU por 6.3 FPS en iPhone 8 Plus). |
| **Visión por Computadora propia (JS puro)** | Sin OpenCV en navegador (`web/mediated/`) | Calibración plana por **homografía DLT** de 4 esquinas (`homography.js`), **segmentación HSV** (`hsv.js`), **marcadores fiduciales 4×4 ParallaxTag con pose 6-DoF y hoja SVG imprimible** (`fiducials.js`) y **reconocimiento de texturas/láminas FAST-9 + BRIEF-128 rotado + RANSAC** (`textureMatcher.js`, ~2–5 ms/cuadro). |
| **Realidad Disminuida (Focus DR)** | Canvas 2D / WebGL 2 (`web/mediated.html`, `web/diagnostic.html`) | Atenuación visual del entorno distractor aplicada *después* del análisis de visión para no degradar el tracking. |
| **Sensores de dispositivo** | `DeviceOrientationEvent`, `DeviceMotionEvent` (`requestPermission()` en iOS) | Diagnóstico de sensores inerciales en Safari iOS (`web/diagnostic.html`). |

---

## 4. Motores Científicos y de Simulación (100% código propio en JS puro)

| Laboratorio | Módulos | Fundamento técnico / científico |
|---|---|---|
| **Parallax Workbench (Entregas 1–3)** | `web/workbench/{assembly,input,session,inspector,classroom}.js`, `web/labs/robotics/workbenchAdapter.js` | Capa modular de inspección, montaje y aula para los 3 laboratorios (`?lab=arm\|atom\|network&view=workbench`): árbol jerárquico con búsqueda y aislamiento no destructivo, separación visual continua desde `home` (`0` deriva), requisitos (`power_off`, `gripper_empty`), arrastre cancelable, historial `undo`/`redo` y sincronización de aula HTTP/SSE (`parallax.workbench.classroom.v1` con revisiones monotónicas, deltas compactos, recuperación ante huecos/clientes lentos, deduplicación y práctica local separada). |
| **🦾 Robotics Lab Industrial PBR** | `web/shared/kinematics.js`, `web/labs/robotics/{kinematicsAdv,robotModel,workbenchAdapter}.js` | Cinemática directa e inversa general ($L_1, L_2 \in [10, 30]\text{ cm}$), límites articulares, controlador temporal suave en velocidad/aceleración, **Jacobiano analítico 2×2** ($\det(J)$, manipulabilidad $w = |\sin\theta_2|$, $\mathbf{v}=J\dot{\mathbf{q}}$), colisiones segmento-círculo, **Pick & Place** e inspección/desmontaje Workbench sobre hijos de representación sin deriva (sin datos inventados de torque). |
| **🔌 Network Lab Físico PBR** | `web/labs/network.js`, `web/labs/networking/{networkState,devices,cables}.js` | Simulador educativo aislado en memoria **L1–L3** (IPv4, máscaras, ARP, aprendizaje MAC en switch, VLAN, ICMP Ping, fallos reales `LINK_DOWN`/`PORT_OCCUPIED`/`VLAN_MISMATCH`/`IP_CONFLICT`/`SUBNET_MISMATCH`), **Packet Journey** paso a paso, cables Cat6a con snap magnético + vistas complementarias **Dijkstra** y **Red Neuronal 3D** (`3→4→4→2`). |
| **⚛️ Atomic Lab Inmersivo** | `web/labs/atom.js`, `web/labs/atomic/{atomicModel,spectroscopy,nucleus,electronDensity}.js` | 9 elementos con datos **IUPAC 2021 / NIST ASD**, configuración Aufbau, diferenciación explícita ionización ($e^-$) / isótopos ($N$) / constructor ($Z$), funciones de onda reales $\psi_{n,\ell,m}$ (`1s`..`3d`), muestreo $|\psi|^2$, espectroscopía analítica ($\Delta E = h\nu$, $\lambda = hc/|\Delta E|$) para `1 e⁻` y líneas tabuladas **NIST ASD** para multielectrónicos, núcleo `InstancedMesh` y **Atomic Disassembly**. |

---

## 5. Stack de Lentes AR Ópticos (OST 45°) y Estación Maestra LAN Offline

| Componente | Tecnología / Protocolo | Función |
|---|---|---|
| **Capa Óptica Web OST** | `web/ost/optics.js` + `web/ost/classroom.js` | Presets `OLED 128×64`, `LCD 160×160`, `IPS 240×240`, `Micro-OLED 720p`; espejo horizontal 45° (`mirrorX`), fondo negro `#000000`, paletas fotópicas (cian/verde), mira focal, **Modos A / B1 (4 zonas) / B2 (IMU)** y filtro IMU sin salto en ±180°. |
| **Estación Maestra Offline** | **Python 3** (100% biblioteca estándar: `http.server`, `socket`, `threading`, `struct`, `json`, `queue`, `hmac`, `secrets`) | Servidor LAN 0 Mbps Internet (`station/server.py`, `station/protocol.py`): HTTP/SSE con `TCP_NODELAY` y `Last-Event-ID` para **Estrategia Híbrida** + **Aula Workbench** (`/api/workbench/{claim,commit,snapshot}` con revisiones monotónicas y recuperación de clientes lentos; verificado a 2 y 25 clientes SSE en loopback), receptor **UDP IMU** (puerto `5005`) y difusor **UDP/Multicast** (puerto `5006`, `239.255.42.1`). |
| **Protocolo IMU `PXIM`** | Binario little-endian 24 B (`<4sIffff`) o JSON sobre UDP (100–200 Hz) | Transmisión de baja latencia de orientación (`yaw, pitch, roll`) + distancia ToF (`tof_mm`) desde MPU6050 (con `ComplementaryImuFilter`) o BNO085. |
| **Protocolo Video `PXF1`** | MJPEG fragmentado sobre UDP/Multicast (cabecera 14 B `<4sIHBBH`, MTU ≤ 1150 B) | Política de descarte inmediato de cuadros incompletos/atrasados para evitar latencia acumulativa (`< 30–40 ms`). |
| **Simulador y Puentes Visión** | `station/imu_simulator.py` (stdlib) + `station/hand_bridge.py` + `station/vision_bridge.py` (**opcional:** `opencv-python` / `mediapipe`) | Emulación de lentes IMU a 100 Hz sin hardware físico, puente opcional de manos (2 manos) y puente avanzado **OpenCV ORB + RANSAC + ArUco** en la PC Maestra enviando detecciones `parallax.vision.v1` por `/api/vision/event` → SSE con `0%` carga en móvil. |
| **Clientes Hardware (Referencia)** | **C++ / Arduino ESP32** (`parallax_ost_esp32s3.ino`) y **Python 3 Linux** (`client_pi.py`) | Firmware base para **ESP32-S3 + MPU6050 + OLED/IPS** y cliente **Raspberry Pi Zero 2 W + BNO085** (Kiosk Híbrido o RX `PXF1`). |

---

## 6. Hardware Objetivo y Dispositivos de Referencia

- **Estación Maestra / Desarrollo:** PC Intel Core i5 13ª gen · NVIDIA RTX 3050 (6 GB) · 16 GB RAM (perfil `ULTRA`, meta 60 FPS).
- **Dispositivos móviles de validación:**
  - **iPhone 8 Plus** (256 GB, iOS 16.7.16, batería 100% — perfil `LITE`, línea base PV-00.1 medida: 29.4–35.7 FPS).
  - **iPhone 14 Pro Max** (dispositivo secundario, perfil `BALANCED`).
- **Lentes AR OST Fase 1 (\$35–\$85 USD):**
  - *MVP:* ESP32-S3 + OV2640 + OLED 0.96" SSD1306 (o IPS 1.28" 240×240) + MPU6050 + VL53L0X + acrílico/beam splitter 45° + lupa colimadora.
  - *Intermedio:* Raspberry Pi Zero 2 W + Pi Camera + Waveshare 0.71"/1.28" + BNO085 + VL53L5CX + cristal beam splitter 70/30 + prisma 90° + montura PLA 3D.
- **Red de aula offline:** PC por Ethernet Gigabit (1 Gbps) + router Wi-Fi 5/6 (5 GHz) con **IGMP Snooping** habilitado para Multicast.

---

## 7. Build, Empaquetado Offline, Pruebas y CI/CD

| Capa | Herramienta / Runtime | Qué hace |
|---|---|---|
| **Generación 3D offline** | **Python 3** stdlib (`CABE_2R_UNC/generar.py`) | Genera binarios **glTF 2.0 (`.glb`)** (`A.glb`, `B.glb`, `C.glb`, `AB.glb`) con validación de cabeceras, alineación, normales y dimensiones. |
| **Empaquetado offline** | **Python 3** stdlib (`empaquetar.py`, `construir.py`) | Inyecta `view.js` y los 4 `.glb` en base64 para producir `Respaldo_3D.html` (100% autónomo) y construye `CABE_2R_UNC.zip` (52 archivos, con filtro anti-symlink y exclusión de secretos). |
| **Suite de pruebas** | **Node.js 22+** (`tests/verificar.mjs`) + **Python 3.12+** (`tests/test_station.py` `unittest`) | **37 pruebas automatizadas**: sintaxis JS y módulo `holo.html`, FK/IK, Jacobiano/colisiones/Pick&Place, GLB dinámico, CSV + CWE-1236, QR ISO 18004, DLT/HSV, **fiduciales 4×4 6-DoF**, **texturas FAST/BRIEF-128 + RANSAC**, seguridad XSS/CSP/OWASP, perfiles PBR, simulador L1–L3, modelo atómico + ondas `1s..3d`, **0 fugas GPU (`geo=0, mat=0, tex=0`) en los 3 laboratorios + Workbench**, óptica OST, loopback HTTP+UDP + ensayo de escala 2/25 clientes SSE + visión SSE + pruebas adversarias CSRF/DNS-rebinding/concurrencia/fuzzing (`9` casos `unittest discover`), Entregas 1–3 de Parallax Workbench y estabilizador multi-mano (`handTracking.js`). |
| **CI / CD y Hosting** | **GitHub Actions** (`.github/workflows/ci-pages.yml`) + **GitHub Pages** | Ejecuta build + 37 pruebas en `main`, `dev` y `feat/**` con privilegios mínimos (`permissions: {}`, `persist-credentials: false`) y despliega `CABE_2R_UNC/web/` en HTTPS (`https://iamone-jd.github.io/Parallax/`). Incluye `web/_headers` listo para Cloudflare Pages. |

---

## 8. Dependencias Externas Exactas y Seguridad

| Dependencia externa | Versión | Origen autorizado (CSP) | Carga |
|---|---|---|---|
| `three` | `0.170.0` | `https://cdn.jsdelivr.net` | Solo en `holo.html` y `diagnostic.html` |
| `@mediapipe/tasks-vision` + `hand_landmarker.task` | `0.10.14` | `https://cdn.jsdelivr.net` y `https://storage.googleapis.com` | Diferida bajo demanda (solo al activar manos) |
| `@google/model-viewer` | `4.x` | **Local (`web/view.js`)** — 0 tráfico externo | `index.html` y `Respaldo_3D.html` |
| Paquetes `pip` / `npm` requeridos | **0** | Ninguno (solo stdlib Python 3 y Node.js) | `opencv-python` y `mediapipe` son estrictamente opcionales en `station/hand_bridge.py` |

Controles de seguridad activos (ver [SECURITY.md](./SECURITY.md)):
- CSP estricta vía `<meta>` en las 4 páginas HTML (`index.html` y `mediated.html` bloquean 100% de orígenes externos).
- `0` usos de `innerHTML`, `outerHTML`, `document.write`, `eval`, `new Function` o URLs `http://` inseguras en `CABE_2R_UNC/web/`.
- Protección contra **CSV Formula Injection (CWE-1236)**, validación de esquema en QR, `Referrer-Policy: no-referrer`, `Permissions-Policy: microphone=()` y protección anti path-traversal en `station/server.py`.
