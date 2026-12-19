# Arquitectura del Proyecto · Parallax (Laboratorio 2R)

Documento vivo que resume qué hace el proyecto, su arquitectura, stack tecnológico, contratos clave y el registro evolutivo de cada fase. Se actualiza al finalizar cada fase de desarrollo.

---

## 1. Propósito y estado actual

**Parallax** es un laboratorio educativo web en 3D y Realidad Aumentada (RA) orientado a la enseñanza de robótica plana (brazo 2R de 2 grados de libertad), nacido como piloto independiente propuesto para la UNC.

### Capacidades implementadas (v1.6 — Multi-Lab Holográfico + Realidad Mediada + Hardening)
- **Práctica 01 · Reto (Cinemática directa):** selector de posturas `A (0°/90°)`, `B (90°/−90°)`, `C (0°/0°)` y comparación simultánea `A+B` (postura B translúcida con `alphaMode: "BLEND"`), seguimiento de progreso (`0/2 → 2/2`) con botón de reinicio, **mini-evaluación de cierre** conectada automáticamente al campo `explica_codo` del registro CSV y leyenda de colores.
- **Práctica 02 · Ángulos (Espacio de trabajo):** sliders continuos de `a` y `b`, diagrama 2D SVG en tiempo real con alcance máximo $R = 40\text{ cm}$ y generación dinámica de `.glb` en el navegador (`Blob` URL).
- **Práctica 03 · Cinemática inversa:** selección interactiva de cualquier objetivo `(x, y)` tocando el tablero 2D o con sliders; cálculo analítico de 2 soluciones (codo abajo / codo arriba), comparación dual 3D con objetivo móvil, detección de singularidades (`r = 40 cm`, `r = 0 cm`) y puntos fuera de alcance.
- **Plataforma Multi-Lab Holográfica (`web/holo.html` + `web/labs/`):** motor compartido en **Three.js 0.170.0** (`UnrealBloomPass`), **WebXR `immersive-ar` + `XRHand`** y **MediaPipe Hands** con selector modular en vivo (`?lab=arm|atom|network`):
  - **🦾 Brazo 2R:** arrastre 3D acotado al tablero (`Límite tablero: ON`), arcos luminosos de $\theta_1$/$\theta_2$, estela fiel al efector real, brazo fantasma, trayectorias automáticas y $L_1, L_2 \in [10, 30]\text{ cm}$.
  - **⚛️ Átomo 3D (`web/labs/atom.js`):** elementos `H`, `He`, `C`, `O`, `Ne` con núcleo Fibonacci, Bohr 3D y nube de probabilidad orbital ($s/p$), excitación cuántica por arrastre/pellizco y emisión de pulso fotónico ($\Delta E$, $\lambda$).
  - **🕸️ Red 3D (`web/labs/network.js`):** topología espacial maleable con nodos arrastrables en 3D, enrutamiento óptimo **Dijkstra** en vivo con paquetes luminosos y simulación de fallos de nodo + submodo **Red Neuronal 3D** (`3→4→4→2`) con propagación por capas.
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
| Laboratorio Holográfico | **Three.js 0.170.0** (`UnrealBloomPass`) + **WebXR Device API** + **MediaPipe Tasks Vision 0.10.14** (`HandLandmarker`) | Escena articulada en metros reales (`workspaceRoot`), resplandor neón Stark, manipulación 3D, WebXR `XRHand` y control por gestos con cámara 100% local (`web/holo.html`). |
| Realidad Mediada y Diagnóstico | **ES Modules puros** (`shared/kinematics.js`, `mediated/homography.js`, `mediated/hsv.js`), Canvas 2D, WebGL 2 + GLSL `ShaderMaterial` | Calibración plana DLT de 4 esquinas, segmentación HSV sobre cuadro original, modos Natural/Focus (DR), diagnóstico `parallax.diagnostic.v1` y percepción `parallax.perception.v1`. |
| Pruebas automatizadas | **Python 3** + **Node.js 22** (`tests/verificar.mjs` — 17 checks) | Validación binaria glTF 2.0, sintaxis JS, FK/IK, DLT/homografía, HSV + oclusión, CSV + CWE-1236, QR, auditoría estática XSS/CSP, cabeceras/CI, transiciones atómicas y Dijkstra/Red Neuronal. |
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
├── tests/verificar.mjs              # 17 pruebas automatizadas (lógica, CV, labs y seguridad)
├── hardware/PV-00/                  # Evidencia real de diagnóstico (iPhone 8 Plus JSON)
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
        ├── holo.html                # Plataforma Multi-Lab Holográfica (3D/WebXR/Manos)
        ├── labs/atom.js             # Laboratorio ⚛️ Átomo 3D (Bohr, nube s/p, fotones)
        ├── labs/network.js          # Laboratorio 🕸️ Red 3D (Dijkstra + Red Neuronal)
        ├── mediated.html            # Piloto de mesa AR + DR (Natural/Focus + ficha HSV)
        ├── diagnostic.html          # Diagnóstico técnico PV-00.1 (Safari iPhone 8 Plus)
        ├── shared/kinematics.js     # Fuente única de FK/IK 2R y labToWorld (cm -> m)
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
| **Siguiente (Validación 10 min + Ficha física)** | En progreso | Corrida térmica/batería de 10 min en 8 Plus (`charge_end_pct`, `thermal_warning_observed`) y validación de 5 puntos (≤ 1 cm) con ficha física en `web/mediated.html`. |
