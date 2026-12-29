# Arquitectura del Proyecto · Parallax (Laboratorio 2R)

Documento vivo que resume qué hace el proyecto, su arquitectura, stack tecnológico, contratos clave y el registro evolutivo de cada fase. Se actualiza al finalizar cada fase de desarrollo.

---

## 1. Propósito y estado actual

**Parallax** es un laboratorio educativo web en 3D y Realidad Aumentada (RA) orientado a la enseñanza de robótica plana (brazo 2R de 2 grados de libertad), nacido como piloto independiente propuesto para la UNC.

### Capacidades implementadas (v2.6 — Parallax Workbench Entregas 1–3 + Multi-Mano + PBR + Network + OST/LAN + Atomic + Robotics)
- **Parallax Workbench · Entrega 3 — Aula sin Internet HTTP/SSE (`web/workbench/classroom.js`, `web/ost/classroom.js`, `station/{protocol,server}.py`, `web/workbench/{session,inspector}.js`, `holo.html`):**
  - **Contrato versionado `parallax.workbench.classroom.v1`:** el docente autenticado (`POST /api/workbench/claim` automático en loopback o `X-Parallax-Teacher-Token` con `hmac.compare_digest` en LAN) publica únicamente cambios confirmados (`POST /api/workbench/commit`) con revisión monotónica (`baseRevision` verificada con `409 Conflict`, deshacer genera nueva revisión y los rechazos nunca se publican), foco visual explícito (`focusId`) y consigna breve — sin emitir matrices 3D, video ni 21 puntos de mano por SSE.
  - **Replicación segura y recuperación ante fallos:** los alumnos validan esquema, sesión, tipos finitos, profundidad y claves (anti prototype-pollution y esquemas URI inseguros), descartan duplicados (`revision <= localRevision`) y mensajes de otra sesión, resuelven la carrera instantánea/suscripción dentro del lock del servidor (`since` / `Last-Event-ID` + `GET /api/workbench/snapshot`), recuperan clientes lentos con cola acotada (`maxsize=24`) sustituyendo deltas atrasados por 1 instantánea autoritativa, marcan réplicas desactualizadas (`stale`) ante desconexión conservando el último estado coherente y ofrecen **Práctica local separada** sin reenvío automático al reconectar (cámara e inspector siempre locales).
  - **Ensayo de escala verificado en loopback (2 y 25 alumnos SSE concurrentes, 12 revisiones):** 2 clientes → promedio `307.5 B/msg` (máx. `359 B`), `0` revisiones perdidas, recuperación `1.8–2.7 ms`, pico `912 KB`; 25 clientes → promedio `308.4 B/msg` (máx. `360 B`), `0` revisiones perdidas, recuperación `3.0–3.6 ms`, pico `7.85 MB` (`tracemalloc`). Pendiente validación sobre Wi-Fi físico de aula con router real.
- **Seguimiento multi-mano y validación anatómica de palma (`web/shared/handTracking.js`, `holo.html`, `diagnostic.html`, `station/hand_bridge.py`):** seguimiento simultáneo de hasta **2 manos** (`numHands: 2`, `detection 0.64`, `presence 0.62`, `tracking 0.60`, `handedness ≥ 0.62`) con emparejamiento espacial 2×2 por identidad, validación geométrica de los 21 puntos (escala, aspecto, área 2D de palma `#0-#5-#17` contra falsos positivos 1D y continuidad ósea), filtro temporal **One-Euro** independiente por mano, **arbitraje automático de mano activa** (prioriza movimiento, articulación pulgar-índice, apertura y centralidad frente a una mano pasiva sosteniendo un teléfono, manteniendo bloqueo durante arrastres reales + botón `⇄ CAMBIAR (2)` en el PiP con render atenuado de la mano secundaria), pellizco y ✌️ invariantes a escala/aspecto y sincronización dinámica `camOverlay` ↔ `camVideo` (16:9).
- **Parallax Workbench · Entregas 1 y 2 (`web/workbench/` + `?lab=arm|atom|network&view=workbench`):**
  - **Capa de ensamblaje e inspección (`workbench/{assembly,input,session,inspector}.js`):** árbol jerárquico de piezas con búsqueda (sin pérdida de foco ni salto de scroll) y aislamiento visual no destructivo (sin mutar materiales compartidos de `materialLib`), separación visual continua en sitio calculada desde la pose `home` (`0` deriva), entrada unificada cancelable (`Escape`, botón táctil, pérdida de seguimiento o cambio de laboratorio en medio de un arrastre), historial atómico `undo`/`redo` con ramificación limpia y separación estricta entre **Recuperar vista** (solo presentación local) y **Reiniciar experimento**.
  - **Integración sobre Network Lab PBR (`devices.js`, `cables.js`, `network.js`):** switch 1U dividido en chasis + 8 puertos anclados (`sw1.chassis`, `sw1:eth1..eth8` / `P01..P08`), placa interna PCB con ASIC/disipador y transformadores magnéticos (`sw1.pcb`) y tapa superior desmontable (`sw1.cover`); rango de pellizco extendido al banco ESD completo con margen ergonómico de cámara y `onAimHover`. Separar visualmente la tapa permite inspeccionar el interior sin interrumpir `Packet Journey` ni LEDs; el desmontaje funcional exige `power_off`; retirar un cable Ethernet tumba el enlace (`LINK_DOWN`), invalida `Packet Journey` y se revierte limpiamente con `Deshacer`.
  - **Integración sobre Atomic Lab (`atom.js`, `atomic/{atomicModel,nucleus,electronDensity}.js`):** árbol jerárquico de 9 nodos (átomo, núcleo, protones, neutrones, envoltura, densidad $|\psi|^2$, isosuperficies Fresnel, corte transversal Z y capas Bohr), selección/aislamiento por instancia de nucleón sin teñir todo el núcleo, separación estricta entre **Explorar** (vista explosionada, corte Z, Bohr o aislamiento conservan $Z, N, e^-$, carga y generan `0` fotones; `Recuperar vista` restaura corte y opacidad) y **Construir** (ionización `H → H⁺` sin nube ligada, isótopos, constructor $Z$ y espectroscopía IUPAC/NIST con `restore()` validado y `Deshacer` atómico).
  - **Integración sobre Robotics Lab (`robotics/workbenchAdapter.js`, `robotics/robotModel.js`, `holo.html`):** árbol mecánico completo (`base`, `joint1`, `j1_cover`, `link1`, `joint2`, `j2_cover`, `link2`, `gripper`) con toda separación visual aplicada a hijos de representación sin alterar jamás los pivotes matemáticos (`link1Pivot`, `elbowPivot`, `tipGroup` con `0` deriva tras 3 ciclos completos de inspección); pausa automática antes de desmontar, regla `gripper_empty` (`REQUIRES_EMPTY_GRIPPER` si sostiene una pieza), bloqueo de movimiento al retirar pieza crítica (`CRITICAL_PART_MISSING`) y revalidación FK/límites/colisiones al rearmar con reanudación manual. Sin `?view=workbench` se preserva la vista clásica exacta en los 3 laboratorios.
- **Robotics Lab Industrial PBR (`web/labs/robotics/` + `web/holo.html`):**
  - **Modelo mecánico PBR (`robotics/robotModel.js`):** base pedestal de acero cepillado con 6 pernos hexagonales de titanio, carcasa de servo anodizada, anillo LED de estado, ejes y pistas de rodamiento de cobre, diales de encoder graduados (`CanvasTexture`), vigas CNC mecanizadas (`L₁` y `L₂`) con ductos de cableado fieles a las longitudes configuradas (`10–30 cm`), efector final configurable (**Pinza paralela industrial de 2 dedos** con almohadillas de goma o **Punta trazadora CNC**), **vista explosionada continua**, brazo fantasma dual, vector 3D de velocidad lineal ($\mathbf{v} = J\dot{\mathbf{q}}$) e inspección de componentes al pasar o hacer clic en cada articulación.
  - **Cinemática diferencial, límites, colisiones y Pick & Place (`robotics/kinematicsAdv.js`):** construido sobre `shared/kinematics.js` como fuente matemática única; incluye límites articulares configurables (`±150°` / `±155°`) con cambio automático a postura alternativa válida, controlador temporal suave acotado en velocidad (°/s) y aceleración (°/s²), **Jacobiano analítico 2×2** ($\det(J) = L_1 L_2 \sin\theta_2$, manipulabilidad $w = |\sin\theta_2|$ y alertas de singularidad), detección geométrica segmento-círculo de colisiones contra obstáculo industrial conmutable y experimento **Pick & Place** manual y automático con 2 piezas virtuales (`Bloque Al-01`, `Módulo Cu-02`) — sin simular valores inventados de torque o consumo eléctrico.
- **Atomic Lab Inmersivo (`web/labs/atom.js` + `web/labs/atomic/`):**
  - **Densidad electrónica volumétrica y shaders GLSL (`atomic/electronDensity.js`):** funciones de onda hidrogenoides reales $\psi_{n,\ell,m}$ (`1s`, `2s`, `2p_z`, `2p_x`, `3s`, `3p_z`, `3d_z2`, `3d_xz`) muestreadas proporcionalmente a $|\psi|^2$, renderizadas con sprites gaussianos volumétricos e isosuperficies Fresnel translúcidas, visualización opcional de fase de función de onda (`+` cian / `-` ámbar) y **sección transversal interactiva (corte Z)** que revela nodos radiales internos; conserva el **modo Bohr 3D** como alternativa pedagógica explícita.
  - **Núcleo 3D PBR instanciado y Atomic Disassembly (`atomic/nucleus.js`):** protones y neutrones diferenciados en 2 draw calls (`InstancedMesh`), **vista explosionada didáctica continua** (herramienta de inspección con aviso explícito), aislamiento de capas (`Todo` / `Aislar Nube` / `Aislar Núcleo`), **Zoom Multiescala Nuclear** sin movimiento forzado de cámara e inspección contextual al acercar puntero/mano.
  - **Datos científicos verificables y espectroscopía honesta (`atomic/atomicModel.js` + `atomic/spectroscopy.js`):** 9 elementos con datos **IUPAC 2021 / NIST ASD** (`H`, `He`, `Li`, `C`, `N`, `O`, `Ne`, `Na`, `Sc`), constructor didáctico diferenciando explícitamente **ionización** ($e^-$), **isótopos** ($N$, número másico $A$) y cambio elemental ($Z$), comparativa inicial vs actual, `undo`/`redo` y transiciones fotónicas 3D ($\Delta E = h\nu$, $\lambda = hc/|\Delta E|$, clasificación **UV / Visible / IR**): fórmula analítica exacta solo para Hidrógeno e iones hidrogenoides (`1 e⁻`) y líneas experimentales tabuladas **NIST ASD** para átomos multielectrónicos.
- **Lentes AR Ópticos (OST 45°) y Salón de Clases (`web/ost/` + `station/` + `hardware/ost_glasses/`):**
  - **Modo Óptico OST (`web/ost/optics.js`):** presets de micro-pantalla (`OLED 0.96" 128×64`, `LCD 0.71" 160×160`, `IPS 1.28" 240×240 ESP32-S3`, `Micro-OLED 720p HDMI`), fondo negro puro `#000000` (píxeles apagados = transparente en OLED), espejo horizontal (`mirrorX`) para divisor de haz a 45°, paletas fotópicas de alto contraste (cian 70/30 y verde brillante), mira de calibración focal para el riel colimador y codificador MJPEG compacto.
  - **Salón de Clases Offline (`web/ost/classroom.js` + `station/server.py` + `station/protocol.py`):** Estación Maestra en Python 3 stdlib (0 dependencias externas, 0 Mbps Internet) con 3 canales asíncronos: HTTP/SSE (`TCP_NODELAY`) para **Estrategia Híbrida** (sincronización de estado JSON en KB para 20+ alumnos), receptor **UDP IMU `PXIM`** (24 B a 100–200 Hz, MPU6050 con filtro complementario o BNO085 + ToF) y difusor **UDP/Multicast `PXF1`** de fotogramas MJPEG con descarte inmediato de cuadros atrasados (sin latencia acumulativa). Soporta **Modo A (Guiado)**, **Modo B1 (4 Zonas Fijas)** y **Modo B2 (Espacio Libre IMU, tope de 4 flujos en video puro)** + simulador IMU por software (`station/imu_simulator.py`), puente opcional de cámara fija (`station/hand_bridge.py`) y clientes de referencia para **ESP32-S3** y **Raspberry Pi Zero 2 W**.
- **Parallax Rendering Engine (`web/engine/`):** capa gráfica PBR compartida sobre Three.js 0.170.0 con **ACES Filmic Tone Mapping**, espacio de color sRGB, entorno IBL procedural vía **PMREM** (`environment.js`, sin HDRI externos, 100% CSP/offline), rig de iluminación de estudio de 3 puntos con sombras suaves `PCFSoftShadowMap` (`lighting.js`), biblioteca reutilizable de materiales PBR con microtexturas procedurales (`materials.js`: aluminio anodizado, acero industrial y cepillado, titanio, ABS técnico, goma, cobre, PCB, vidrio físico con transmisión en BALANCED/ULTRA y alternativa ligera en LITE, tapete ESD), perfiles adaptativos **`LITE` / `BALANCED` / `ULTRA`** con autodetección segura para iPhone 8 Plus / iOS 16 → `LITE`, postprocesamiento selectivo (`UnrealBloomPass` calibrado sin saturación neón), manejo de `webglcontextlost`/`restored` y monitor de métricas GPU en vivo (`FPS`, `p95`, draw calls, triángulos, geometrías y texturas).
- **Network Lab Físico PBR (`web/labs/network.js` + `web/labs/networking/`):**
  - **Vista Física PBR (por defecto):** banco antiestático ESD (`0.78 × 0.44 m`), **Switch Gigabit gestionado 1U de 8 puertos RJ45** (`SW-CORE-01` con orejas de rack, tornillería hexagonal, rejillas, pines de cobre y LEDs Link/Act independientes por puerto), **dos estaciones de trabajo** (`PC-LAB-01` y `PC-LAB-02` con chasis metálico, ventana de vidrio mostrando PCB interior, monitor con pantalla dinámica de estado y puerto NIC RJ45) y **cables Ethernet Cat6a** manipulables en 3D (`CatmullRomCurve3` + `TubeGeometry` reconstruida únicamente al mover extremos) con restricciones físicas de longitud y snap magnético inteligente (resaltado cian si libre, rojo si ocupado).
  - **Motor lógico aislado L1–L3 (`networking/networkState.js`):** 100% en memoria sin llamadas a redes reales; soporta instalación/retiro de equipos, energía ON/OFF, puertos Admin UP/DOWN, VLAN educativas, direcciones IPv4/máscara, aprendizaje de tablas MAC en el switch, caché ARP, rechazo real de puertos ocupados (`PORT_OCCUPIED`), detección real de fallos (`LINK_DOWN`, `DEVICE_OFF`, `PORT_ADMIN_DOWN`, `SUBNET_MISMATCH`, `IP_CONFLICT`, `VLAN_MISMATCH`), deshacer/rehacer y serialización.
  - **Packet Journey paso a paso:** animación 3D de tramas sobre el cableado físico con pausa/reanudación, avance evento por evento e inspección de cabeceras educativas L1 (1000BASE-T), L2 (Ethernet/ARP) y L3 (IPv4/ICMP), conservando la **Vista Lógica (Dijkstra)** y el submódulo **Red Neuronal 3D** (`3→4→4→2`).
- **Práctica 01 · Reto (Cinemática directa):** selector de posturas `A (0°/90°)`, `B (90°/−90°)`, `C (0°/0°)` y comparación simultánea `A+B` (postura B translúcida con `alphaMode: "BLEND"`), seguimiento de progreso (`0/2 → 2/2`) con botón de reinicio, **mini-evaluación de cierre** conectada automáticamente al campo `explica_codo` del registro CSV y leyenda de colores.
- **Práctica 02 · Ángulos (Espacio de trabajo):** sliders continuos de `a` y `b`, diagrama 2D SVG en tiempo real con alcance máximo $R = 40\text{ cm}$ y generación dinámica de `.glb` en el navegador (`Blob` URL).
- **Práctica 03 · Cinemática inversa:** selección interactiva de cualquier objetivo `(x, y)` tocando el tablero 2D o con sliders; cálculo analítico de 2 soluciones (codo abajo / codo arriba), comparación dual 3D con objetivo móvil, detección de singularidades (`r = 40 cm`, `r = 0 cm`) y puntos fuera de alcance.
- **Plataforma Multi-Lab (`web/holo.html` + `web/labs/`):** paleta técnica Parallax (`#0B0D10`, `#222831`, `#00E5FF`, `#E8EDF2`, `#FFB020`), **WebXR `immersive-ar` + `XRHand`** y **MediaPipe Hands** con selector modular en vivo (`?lab=arm|atom|network&profile=LITE|BALANCED|ULTRA`) y liberación completa de recursos GPU al cambiar de laboratorio (`dispose()`):
  - **🦾 Robotics Lab PBR (`web/labs/robotics/`):** manipulador industrial 2R con base atornillada, encoders, rodamientos, pinza 2 dedos / punta CNC, Pick & Place, Jacobiano 2×2, límites articulares, detección de colisiones, vista explosionada, arcos luminosos de $\theta_1$/$\theta_2$, estela fiel al efector real y $L_1, L_2 \in [10, 30]\text{ cm}$.
  - **⚛️ Atomic Lab Cuántico (`web/labs/atom.js` + `web/labs/atomic/`):** 9 elementos IUPAC/NIST, densidad electrónica volumétrica GLSL (`1s/2s/2p/3s/3p/3d`), isosuperficies Fresnel, corte transversal Z, núcleo PBR instanciado, Atomic Disassembly, iones, isótopos y espectroscopía UV/Visible/IR (más Bohr pedagógico opcional).
  - **🔌 Red PBR (`web/labs/network.js`):** vista física PBR + lógica Dijkstra + Red Neuronal 3D.
- **Diagnóstico técnico PV-00.1 (`web/diagnostic.html`):** pruebas en Safari iOS (pensado para iPhone 8 Plus / perfil Lite) de cámara trasera 720p/30fps + valores efectivos, WebGL 2, shader Natural/Focus, Bloom ON/OFF, giroscopio/acelerómetro con `requestPermission()`, MediaPipe CPU/GPU, vista dividida con cuadrícula proporcional, detector de cuadro congelado, benchmarks cronometrados y exportación JSON bajo contrato `parallax.diagnostic.v1`.
- **Piloto de Mesa AR + DR PV-00.4 (`web/mediated.html`):** seguimiento en tiempo real de una ficha física por segmentación HSV (con muestreo táctil de color y alternativa de toque manual), calibración plana por homografía DLT de 4 esquinas (`web/mediated/homography.js`), validación de 5 puntos independientes (meta mediana ≤ 1,0 cm), modos **Natural** y **Focus (Realidad Disminuida)** aplicados *después* del análisis del cuadro original, y proyección en perspectiva del brazo 2R con $L_1, L_2$ configurables y manejo seguro de pérdida/oclusión (`state: "lost"` sin volver al origen).
- **PWA ligera (iOS / Android):** icono vectorial `favicon.svg`, `manifest.webmanifest` y metadatos `apple-mobile-web-app-capable` para instalar en pantalla de inicio a pantalla completa.
- **Realidad Aumentada móvil:** soporte para WebXR (con barra HUD flotante dentro de cámara en Android Chrome para alternar `A`, `B`, `C` y `A+B` sin perder el anclaje), Scene Viewer (Android) y Quick Look (iOS Safari).
- **Herramientas de aula:** panel de registro del piloto con cronómetro, persistencia en `localStorage` y exportación RFC 4180 a `registro.csv`; generador de códigos QR ISO/IEC 18004 (Versiones 1–6) 100% offline en SVG apuntando por defecto a `https://iamone-jd.github.io/Parallax/`.
- **Respaldo 100% offline:** archivo único `Respaldo_3D.html` que funciona con doble clic sin servidor ni Internet.

---

## 2. Arquitectura y flujo de construcción

```mermaid
flowchart LR
    G["generar.py\n(Python 3)"] --> GLB["web/A.glb, B.glb,\nC.glb, AB.glb"]
    GLB --> WEB["web/index.html +\nweb/view.js"]
    WEB --> EMP["empaquetar.py\n(base64 + inline)"]
    EMP --> OFF["Respaldo_3D.html\n(100% offline)"]
    HOLO["web/holo.html\n(Three.js 60 fps)"] --> CI["GitHub Actions\nci-pages.yml"]
    MED["web/mediated.html +\nweb/diagnostic.html"] --> CI
    WEB --> CI
    CI --> PAGES["GitHub Pages\n(HTTPS + RA + Holo + Mediated)"]
    OFF --> ZIP["construir.py ->\nCABE_2R_UNC.zip"]
```

### Contratos internos críticos
- **`empaquetar.py` ↔ `web/index.html`:** `empaquetar.py` reemplaza literalmente `src="view.js">` y los tokens `'A.glb'`, `'B.glb'`, `'C.glb'`, `'AB.glb'` por contenido embebido/base64 para producir `Respaldo_3D.html`. Esos tokens deben preservarse en `web/index.html`.
- **`web/index.html` ↔ `registro.csv`:** la cabecera exportada por `buildCsv()` coincide exactamente con las 10 columnas de `CABE_2R_UNC/registro.csv`.
- **Unidad espacial glTF 2.0:** `1 unidad = 1 metro` (el tablero mide `0.52 × 0.32 m`, eslabones de `0.20 m`), mapeando `(x, y, z)` del plano del usuario a `(x, z, -y)` en coordenadas glTF Y-up.

---

## 3. Stack tecnológico

| Capa | Tecnología | Rol |
|---|---|---|
| Generación 3D offline | **Python 3** (biblioteca estándar) | Genera `.glb` binarios glTF 2.0 válidos sin dependencias externas (`generar.py`), empaqueta offline (`empaquetar.py`) y valida/zipea (`construir.py`). |
| Visor 3D y RA (Piloto) | **HTML5 / CSS3 / JS ES6+**, **`@google/model-viewer` 4.x** (`web/view.js`) | Interfaz de las prácticas 01–03, WebXR DOM Overlay, generación dinámica de `.glb` en JS puro, diagrama 2D SVG y QR offline. |
| Motor Gráfico PBR & Multi-Lab | **Three.js 0.170.0** (`PMREM`, `ACESFilmic`, `PCFSoftShadowMap`, `UnrealBloomPass` selectivo) + **WebXR Device API** + **MediaPipe Tasks Vision 0.10.14** | `web/engine/` (perfiles `LITE`/`BALANCED`/`ULTRA`, IBL procedural, materiales PBR, telemetría GPU), escena en metros reales (`workspaceRoot`), raycasting 3D directo, WebXR `XRHand` y gestos locales (`web/holo.html`). |
| Realidad Mediada y Diagnóstico | **ES Modules puros** (`shared/kinematics.js`, `mediated/homography.js`, `mediated/hsv.js`), Canvas 2D, WebGL 2 + GLSL `ShaderMaterial` | Calibración plana DLT de 4 esquinas, segmentación HSV sobre cuadro original, modos Natural/Focus (DR), diagnóstico `parallax.diagnostic.v1` y percepción `parallax.perception.v1`. |
| Estación Maestra OST & Salón Offline | **Python 3 stdlib** (`station/server.py`, `protocol.py`, `imu_simulator.py`, `hand_bridge.py`) + **UDP `PXIM`/`PXF1`** + **SSE** | Servidor LAN 100% offline (0 Mbps Internet): Modos A, B1 (4 zonas), B2 (IMU 100–200 Hz, tope 4 video / 20+ Híbrido), difusión MJPEG/UDP anti-lag (`239.255.42.1:5006`) y clientes ESP32-S3 / Raspberry Pi Zero 2 W. |
| Pruebas automatizadas | **Python 3** + **Node.js 22/25** (`tests/verificar.mjs` — 35 checks + `tests/test_station.py` 8 casos `unittest`) | Validación binaria glTF 2.0, sintaxis JS y módulo `holo.html`, FK/IK, Jacobiano/colisiones/Pick&Place, DLT/homografía, HSV + oclusión, CSV + CWE-1236, QR, auditoría estática XSS/CSP, cabeceras/CI, perfiles PBR, simulador L1–L3, modelo atómico IUPAC/NIST + ondas `1s/2s/2p/3d`, ciclo de vida GPU (0 fugas en los 3 laboratorios + Workbench), óptica OST, loopback HTTP+UDP + escala 2/25 clientes SSE + auditoría adversaria CSRF/DNS-rebinding/concurrencia/fuzzing (`unittest discover`), Entregas 1–3 de Parallax Workbench y estabilizador multi-mano (`handTracking.js`). |
| Seguridad y Privacidad | **CSP estricta por página**, **`_headers` OWASP**, **0 `innerHTML`**, **`SECURITY.md`** | Aislamiento de orígenes externos, `Referrer-Policy: no-referrer`, `Permissions-Policy` (`microphone=()`), protección anti-symlink en ZIP y CI de mínimo privilegio (`permissions: {}`, `persist-credentials: false`). |
| CI / CD y Hosting | **GitHub Actions** + **GitHub Pages** (`_headers` para Cloudflare Pages) | Verificación automática en `dev`/`main` y publicación HTTPS en `https://iamone-jd.github.io/Parallax/`. |

---

## 4. Estructura de directorios

```text
.
├── ARQUITECTURA.md                  # Este documento (vivo por fase)
├── PLAN_IMPLEMENTACION.md           # Plan maestro Parallax XR y Parallax Vision
├── SECURITY.md                      # Política de seguridad, privacidad e inventario CDN
├── README.md                        # Documentación general del repositorio
├── .github/workflows/ci-pages.yml   # CI mínimo privilegio (main, dev, feat/**) + Pages
├── tests/
│   ├── verificar.mjs                # 35 pruebas automatizadas (web, CV, PBR, L1-L3, cuántica, robótica, Workbench 1-3, GPU, OST, LAN, palma y auditoría adversaria)
│   └── test_station.py              # 8 pruebas unittest discover (PXIM/PXF1, loopback HTTP+UDP, Aula Workbench, escala 2/25 clientes y seguridad/concurrencia)
├── station/                         # Estación Maestra LAN 100% offline (Python 3 stdlib)
│   ├── protocol.py                  # Paquetes PXIM/PXF1, filtro MPU6050 y ClassroomHub (A/B1/B2)
│   ├── server.py                    # Servidor HTTP/SSE + UDP IMU (5005) + UDP/Multicast Video (5006)
│   ├── imu_simulator.py             # Simulador por software de lentes AR (IMU 100 Hz)
│   └── hand_bridge.py               # Puente opcional cámara fija USB (OpenCV + MediaPipe)
├── hardware/
│   ├── PV-00/                       # Evidencia real de diagnóstico (iPhone 8 Plus JSON)
│   └── ost_glasses/                 # Clientes y guía óptica Beam Splitter 45° ($35–$85 USD)
│       ├── README.md                # BOM, calibración de lente colimadora y arranque LAN
│       ├── esp32_s3_client/         # Sketch Arduino/ESP32-S3 (MPU6050 PXIM + MJPEG UDP PXF1)
│       └── pi_zero_client/          # Cliente Raspberry Pi Zero 2 W (Kiosk Híbrido + RX PXF1)
├── CABE_2R_UNC.zip                  # Paquete distribuible completo (excluye models/)
└── CABE_2R_UNC/
    ├── generar.py                   # Generador glTF 2.0 (.glb)
    ├── empaquetar.py                # Empaquetador offline -> Respaldo_3D.html
    ├── construir.py                 # Pipeline build + validación + ZIP
    ├── Respaldo_3D.html             # Visor offline autocontenido
    ├── registro.csv                 # Esquema oficial de medición del piloto
    ├── LEEME.txt                    # Instrucciones rápidas de aula
    └── web/                         # Carpeta pública desplegada en HTTPS
        ├── index.html               # Prácticas 01, 02 y 03 + mini-evaluación + CSV + QR
        ├── holo.html                # Plataforma Multi-Lab PBR (3D/WebXR/Manos + Perfiles)
        ├── engine/
        │   ├── performance.js       # Perfiles LITE/BALANCED/ULTRA y PerformanceMonitor GPU
        │   ├── environment.js       # Entorno IBL procedural de estudio vía PMREM
        │   ├── lighting.js          # ACES Filmic, sombras PCFSoft e iluminación 3 puntos
        │   └── materials.js         # Biblioteca PBR procedural (metales, vidrio, PCB, ESD)
        ├── ost/
        │   ├── optics.js            # Presets micro-display, espejo 45°, fondo #000 y MJPEG
        │   └── classroom.js         # Modos A/B1/B2, filtro IMU ±180° y cliente LAN SSE/fetch
        ├── workbench/
        │   ├── assembly.js          # Registro jerárquico, pose desde home y requisitos (power_off)
        │   ├── input.js             # Ciclo de vida unificado de gestos y cancelación segura
        │   ├── session.js           # Sesión local Workbench, aislamiento, undo/redo y hooks de aula
        │   ├── inspector.js         # Árbol de piezas con búsqueda, barra Aula SSE, propiedades y acciones DOM seguras
        │   └── classroom.js         # Proyección y sincronización `parallax.workbench.classroom.v1` (deltas, huecos y práctica local)
        ├── labs/
        │   ├── atom.js              # Laboratorio ⚛️ Atomic Lab cuántico + Bohr pedagógico
        │   ├── atomic/
        │   │   ├── atomicModel.js   # Datos IUPAC/NIST (9 elementos), iones, isótopos y estado
        │   │   ├── spectroscopy.js  # Analítica hidrogenoide (UV/Vis/IR) + líneas tabuladas NIST
        │   │   ├── nucleus.js       # Núcleo PBR InstancedMesh + Atomic Disassembly continuo
        │   │   └── electronDensity.js # Funciones ψ(1s/2s/2p/3s/3p/3d), shaders GLSL y corte Z
        │   ├── robotics/
        │   │   ├── kinematicsAdv.js # Jacobiano 2R, límites, perfil temporal, colisiones y Pick&Place
        │   │   ├── robotModel.js    # Brazo industrial PBR, hijos de representación sin deriva, encoders y pinza
        │   │   └── workbenchAdapter.js # Adaptador Workbench 2R (gripper_empty, bloqueo crítico y rearmado FK)
        │   ├── network.js           # Laboratorio 🔌 Red PBR + Lógica Dijkstra + Red Neuronal
        │   └── networking/
        │       ├── networkState.js  # Simulador L1–L3 aislado (ARP, MAC, VLAN, IPv4, ICMP)
        │       ├── devices.js       # Modelos PBR 3D (banco ESD, Switch 8P, PC-01/PC-02)
        │       └── cables.js        # Cables Cat6a CatmullRom/Tube + conectores RJ45 + pulsos
        ├── mediated.html            # Piloto de mesa AR + DR (Natural/Focus + ficha HSV)
        ├── diagnostic.html          # Diagnóstico técnico PV-00.1 (Safari iPhone 8 Plus)
        ├── shared/kinematics.js     # Fuente única de FK/IK 2R y labToWorld (cm -> m)
        ├── shared/handTracking.js   # Validación anatómica de palma (21 pts), filtro One-Euro y gestos invariantes a escala
        ├── mediated/homography.js   # Homografía DLT 4 puntos, inversa y validación 5 pts
        ├── mediated/hsv.js          # Segmentación HSV, muestreo táctil y oclusión
        ├── favicon.svg              # Icono vectorial PWA
        ├── manifest.webmanifest     # Manifiesto PWA (instalable en iOS/Android)
        ├── view.js                  # @google/model-viewer empaquetado
        ├── A.glb, B.glb, C.glb, AB.glb
        ├── _headers                 # Cabeceras MIME para Cloudflare Pages
        └── *-LICENSE.txt            # Licencias de terceros
```

---

## 5. Registro de fases

| Fase | Estado | Resumen |
|---|---|---|
| **Etapa 1** | Completada | Corrección de portabilidad en `empaquetar.py` (UTF-8 + `Path(__file__)`), eliminación de Z-fighting en `generar.py`, mejoras UX en `index.html`, creación de `construir.py` e inicialización de Git. |
| **Etapa 2** | Completada | Rotación 2D arbitraria en `generar.py`, modelo de comparación `AB.glb` (`BLEND`), WebXR DOM Overlay en cámara y sliders continuos de ángulos con generador GLB en JS. |
| **Etapa 3** | Completada | Práctica 03 de cinemática inversa interactiva (2D/3D, 2 codos, singularidades), registro del piloto exportable a `registro.csv` y generador QR ISO/IEC 18004 offline. |
| **Infraestructura v1.0** | Completada | Rebranding provisional a **Parallax**, `README.md`, suite `tests/verificar.mjs` y despliegue automático en GitHub Pages (`main`). |
| **Fase A (Holograma 3D)** | Completada | Laboratorio holográfico manipulable en vivo a 60 fps (`web/holo.html` con Three.js): arrastre directo de la punta en 3D, IK general ($L_1, L_2$ configurables + zona muerta interior), brazo fantasma sincronizado, estela 3D, HUD estilo Stark y raíz espacial en metros lista para WebXR. |
| **Fase B (WebXR + Hand Tracking)** | Completada | Sesión `immersive-ar` en `holo.html` con passthrough transparente, retícula `hit-test` para anclar sobre mesa, DOM Overlay y detección de manos `XRHand` (*pinch-to-grab* en gafas MR/RA). |
| **Fase C (Gestos con webcam + Bloom)** | Completada | Control por manos en el aire sin gafas usando MediaPipe Hand Landmarker 100% local (vista PIP espejo, 21 puntos, pellizco con histéresis) + efecto neón `UnrealBloomPass` conmutable en `holo.html`. |
| **Fase D (Pulido Stark + Trayectorias + PWA)** | Completada | HUD colapsable, arcos luminosos 3D de $\theta_1$/$\theta_2$, trayectorias automáticas (`Círculo`, `Cuadrado`, `Línea`, `∞`), cursor de mano abierta + gesto ✌️ para invertir codo, mini-evaluación conectada a `registro.csv` y soporte PWA (`favicon.svg` + `manifest.webmanifest`). |
| **Primera Entrega (PV-00.1 + PV-00.4)** | Validada en 8 Plus | Evidencia real en `hardware/PV-00/diagnostico_iphone8plus_2026-12-18.json` (iPhone 8 Plus iOS 16.7.16, batería 100%): `natural` 35.7 FPS, `focus` 31.3 FPS, `arm` 30.3 FPS, `split` 29.4 FPS (p95 ≤ 4 ms, 0 errores); MediaPipe CPU descartado en perfil Lite (6.3 FPS, p95 202 ms). Corregida preservación de aspecto `720×1280` ↔ `1280×720` y Focus DR compatible con Safari iOS 16. |
| **Hardening de Seguridad (v1.5.2)** | Completada | 0 usos de `innerHTML`/`eval` en `web/`, CSP estricta por página (`<meta>`), cabeceras OWASP en `_headers` (`microphone=()`), defensa CWE-1236 (CSV Formula Injection), validación de esquema en QR, anti-symlink en `construir.py`, CI de mínimo privilegio, `SECURITY.md`, acotamiento del control/estela de `holo.html` al tablero y efector real, y 15/15 pruebas automatizadas en CI. |
| **Multi-Lab Holográfico (v1.6)** | Completada | Arquitectura modular `web/labs/` en `holo.html` (`🦾 Brazo 2R` \| `⚛️ Átomo` \| `🕸️ Red 3D`) compartiendo Bloom, WebXR y MediaPipe manos; añadidos `labs/atom.js` (5 elementos, nube s/p, fotones) y `labs/network.js` (Dijkstra en vivo, fallos de nodo y Red Neuronal 3D) con 17/17 pruebas en verde. |
| **Fase 1 + Fase 2 (v2.0 — Motor PBR + Network Lab Físico)** | Completada (desplegada en `main`) | Creado **Parallax Rendering Engine** (`web/engine/{performance,environment,lighting,materials}.js`) con PMREM IBL procedural, ACES Filmic, sombras suaves, biblioteca PBR, perfiles `LITE`/`BALANCED`/`ULTRA`, manejo de `webglcontextlost` y monitor GPU. Transformado **Network Lab** (`web/labs/networking/{networkState,devices,cables}.js` + `network.js`) en laboratorio físico 3D con banco ESD, Switch 8P RJ45, 2 PCs con pantalla en vivo, cables Cat6a manipulables con snap inteligente, simulador L1–L3 (ARP, MAC learning, VLAN, IPv4, ICMP, fallos reales) y Packet Journey paso a paso. 21/21 pruebas automatizadas (incluyendo 0 fugas GPU geo/mat/tex) + ZIP 35 archivos. |
| **Stack Lentes OST & Salón Offline (v2.1)** | Completada | Integrado sobre Parallax sin romper compatibilidad: **Modo Óptico OST 45°** (`web/ost/optics.js`: presets OLED/LCD/IPS/720p, `mirrorX`, fondo negro puro `#000000`, paletas fotópicas cian/verde y mira focal), **Salón de Clases y filtro IMU** (`web/ost/classroom.js`: Modos A, B1 4 zonas y B2 IMU + simulador), **Estación Maestra Python 3 stdlib** (`station/`: HTTP/SSE + UDP IMU `PXIM` 100–200 Hz + UDP/Multicast MJPEG `PXF1` anti-lag + simulador CLI + puente opcional OpenCV/MediaPipe) y clientes de referencia **ESP32-S3** y **Raspberry Pi Zero 2 W** (`hardware/ost_glasses/`). 23/23 pruebas en verde + ZIP 37 archivos. |
| **Fase 3 — Atomic Lab Inmersivo (v2.2)** | Completada | Reconstruido **Atomic Lab** en `web/labs/atomic/{atomicModel,spectroscopy,nucleus,electronDensity}.js` + `atom.js`: densidad electrónica volumétrica GLSL (`1s/2s/2p/3s/3p/3d`) con fase `+/-`, isosuperficies Fresnel, sección transversal Z, núcleo 3D PBR instanciado (2 draw calls), Atomic Disassembly didáctico, aislamiento de capas, zoom multiescala nuclear sin forzar cámara, 9 elementos IUPAC/NIST, iones/isótopos/constructor Z y espectroscopía científicamente diferenciada (analítica para `1 e⁻`, tabulada NIST para multielectrónicos). 25/25 pruebas en verde (0 fugas GPU en Network y Atomic) + ZIP 41 archivos. |
| **Fase 4 — Robotics Lab Industrial PBR (v2.3)** | Completada | Evolucionado el brazo 2R hacia un manipulador industrial PBR en `web/labs/robotics/{kinematicsAdv,robotModel}.js` + `holo.html`: base metálica atornillada, encoders graduados, rodamientos de cobre, eslabones CNC, pinza paralela de 2 dedos / punta trazadora CNC, experimento Pick & Place manual/automático con 2 piezas virtuales, límites articulares, perfil temporal suave, Jacobiano 2×2 + manipulabilidad + vector de velocidad 3D, detección geométrica de colisiones, inspección por articulación y vista explosionada continua. 27/27 pruebas en verde (0 fugas GPU en los 3 laboratorios) + ZIP 43 archivos. |
| **Parallax Workbench · Entrega 1 (v2.4)** | Completada (en `main`) | Añadida capa modular `web/workbench/{assembly,input,session,inspector}.js` e integración `?lab=network&view=workbench` en `holo.html` (conservando la vista clásica intacta). Switch 1U dividido en `sw1.chassis`, `sw1.pcb` interna y `sw1.cover` desmontable; arrastre de cables indivisible (vista previa + confirmación + cancelación segura con `Escape`/cambio de lab); rango de pellizco extendido al banco ESD completo con `onAimHover`; contraste verificado entre inspección visual de la tapa (sin interrumpir `Packet Journey` ni LEDs), desmontaje funcional con `power_off` y desconexión real de `P02` (`LINK_DOWN` → `Deshacer` → recuperación). `test_station.py` migrado a `unittest.TestCase` (5/5 por `unittest discover`). 30/30 pruebas en verde (0 fugas GPU) + ZIP 47 archivos. |
| **Parallax Workbench · Entrega 2 (v2.5)** | Completada | Integrado Parallax Workbench sobre **Atomic Lab** (`atom.js`, `atomic/{atomicModel,nucleus,electronDensity}.js`) y **Robotics Lab** (`robotics/{robotModel,workbenchAdapter}.js` + `holo.html`, habilitando `?lab=arm|atom|network&view=workbench` sin romper la vista clásica). En Átomo: árbol de 9 piezas, aislamiento por instancia de nucleón sin teñir todo el núcleo, explorar/corte Z/Bohr sin alterar $Z, N, e^-$ ni emitir fotones, ionización `H → H⁺` sin nube ligada y `Undo` atómico validado. En Robótica: separación visual aplicada exclusivamente a hijos de representación (`0` deriva en pivotes tras 3 ciclos completos de inspección, posturas `(0°, 90°)` y `(90°, −90°)` exactas en `(20, 20) cm`), pausa antes de desmontar, requisito `gripper_empty` (`REQUIRES_EMPTY_GRIPPER`), bloqueo crítico (`CRITICAL_PART_MISSING`) y rearmado con revalidación FK y Pick & Place manual. 32/32 pruebas en verde (0 fugas GPU en los 3 labs + Workbench) + ZIP 48 archivos. |
| **Estabilización Multi-Mano de Palma (v2.5.1)** | Completada (en `main`) | Creado `web/shared/handTracking.js` e integrado en `holo.html`, `diagnostic.html` y `station/hand_bridge.py`: seguimiento simultáneo de 2 manos (`numHands: 2`) con emparejamiento 2×2, rechazo anatómico de falsos positivos (escala, aspecto, área 2D de palma `#0-#5-#17` y continuidad ósea), filtro One-Euro independiente por mano, arbitraje automático de mano activa vs mano pasiva (p. ej. sosteniendo teléfono para grabar) con bloqueo anti-parpadeo en arrastres reales y botón `⇄ CAMBIAR (2)` en el PiP, pellizco y ✌️ invariantes a escala/aspecto y sincronización dinámica `camOverlay` ↔ `camVideo`. 33/33 pruebas en verde + ZIP 49 archivos. |
| **Parallax Workbench · Entrega 3 — Aula HTTP/SSE (v2.6)** | Completada (`feat/mediated-reality`) | Implementado contrato `parallax.workbench.classroom.v1` en `station/{protocol,server}.py`, `web/workbench/classroom.js`, `web/ost/classroom.js`, `web/workbench/{session,inspector}.js` y `holo.html`: escritura docente autorizada (`POST /api/workbench/claim` loopback con defensa anti-CSRF/DNS-rebinding o `X-Parallax-Teacher-Token` con `hmac.compare_digest` y limpieza de `?token=` vía `history.replaceState`), revisiones monotónicas (`baseRevision` + `409`, deshacer como nueva revisión), prioridad de `Last-Event-ID` sobre `?since=`, `workbench_ack` para salir de `stale`, instantánea HTTP (`GET /api/workbench/snapshot`), cierre limpio EOF en recargas (`self.close_connection = True`, `unregister_sse` por identidad), tope `MAX_SSE_CLIENTS=64` (`503`), recuperación de clientes lentos, coalescencia de huecos, foco/consigna sin cortar `Packet Journey` y Práctica local separada. Ensayo de escala medido en loopback: 2 clientes (`307.5 B/msg`, `0` pérdidas, recuperación `1.4–2.3 ms`, `898 KB`) y 25 clientes SSE concurrentes (`308.5 B/msg`, `0` pérdidas, recuperación `1.7–2.0 ms`, `7.86 MB`). 35/35 pruebas en verde + 8/8 `unittest` + ZIP 50 archivos (+1 por `workbench/classroom.js`). |
| **Entregas 4–6 Workbench + Texturas + Fases 5–6 (Roadmap)** | Pendiente | **Reconocimiento de texturas específicas** (opciones AprilTag/ArUco, FAST/ORB+DLT, HSV+LBP o puente OpenCV). **Entrega 4:** HUD OST 45° por resolución (`128×64`, `160×160`, `240×240`, `720p`) y retorno seguro a Modo A. **Entrega 5:** importación GLB + manifiesto validado. **Entrega 6 + Fases 5–6:** copias locales de Three.js para arranque LAN con caché vacía, ensayo Wi-Fi físico de aula y mediciones reales/térmicas en iPhone 8 Plus y RTX 3050. |
