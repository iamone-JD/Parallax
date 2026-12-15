# Arquitectura del Proyecto · Parallax (Laboratorio 2R)

Documento vivo que resume qué hace el proyecto, su arquitectura, stack tecnológico, contratos clave y el registro evolutivo de cada fase. Se actualiza al finalizar cada fase de desarrollo.

---

## 1. Propósito y estado actual

**Parallax** es un laboratorio educativo web en 3D y Realidad Aumentada (RA) orientado a la enseñanza de robótica plana (brazo 2R de 2 grados de libertad), nacido como piloto independiente propuesto para la UNC.

### Capacidades implementadas (v1.2 — Etapas 1 a 3 + Fases A y B Holográficas)
- **Práctica 01 · Reto (Cinemática directa):** selector de posturas `A (0°/90°)`, `B (90°/−90°)`, `C (0°/0°)` y comparación simultánea `A+B` (postura B translúcida con `alphaMode: "BLEND"`), seguimiento de progreso (`0/2 → 2/2`) y leyenda de colores.
- **Práctica 02 · Ángulos (Espacio de trabajo):** sliders continuos de `a` y `b`, diagrama 2D SVG en tiempo real con alcance máximo $R = 40\text{ cm}$ y generación dinámica de `.glb` en el navegador (`Blob` URL).
- **Práctica 03 · Cinemática inversa:** selección interactiva de cualquier objetivo `(x, y)` tocando el tablero 2D o con sliders; cálculo analítico de 2 soluciones (codo abajo / codo arriba), comparación dual 3D con objetivo móvil, detección de singularidades (`r = 40 cm`, `r = 0 cm`) y puntos fuera de alcance.
- **Modo Holograma 3D y WebXR (`web/holo.html` — Fases A y B):** escena articulada en **Three.js 0.170.0** a 60–90 fps con estética Stark/HUD, arrastre directo en 3D (raycasting), cinemática inversa general con $L_1, L_2 \in [10, 30]\text{ cm}$ (anillo $R_{\max}$ y zona muerta interior $R_{\min}$), brazo fantasma sincronizado, estela 3D, sesión **WebXR `immersive-ar`** con retícula `hit-test` para anclar sobre una mesa real, y **Hand Tracking `XRHand`** (*pinch-to-grab* entre `thumb-tip` e `index-finger-tip` para gafas MR/RA).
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
    WEB --> CI
    CI --> PAGES["GitHub Pages\n(HTTPS + RA + Holo)"]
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
| Laboratorio Holográfico | **Three.js 0.170.0** + **WebXR Device API** (`immersive-ar`, `hit-test`, `hand-tracking`, `dom-overlay`) | Escena articulada jerárquica en metros reales (`workspaceRoot`), manipulación directa 3D y por pellizco `XRHand`, IK general ($L_1, L_2$), brazo fantasma y estela 3D (`web/holo.html`). |
| Pruebas automatizadas | **Python 3** + **Node.js 22** (`tests/verificar.mjs`) | Validación binaria glTF 2.0, sintaxis JS, exactitud FK/IK (fija y general), GLB dinámico, CSV RFC 4180 y matriz QR. |
| CI / CD y Hosting | **GitHub Actions** + **GitHub Pages** (`_headers` para Cloudflare Pages) | Verificación automática en `dev`/`main` y publicación HTTPS en `https://iamone-jd.github.io/Parallax/`. |

---

## 4. Estructura de directorios

```text
.
├── ARQUITECTURA.md                  # Este documento (vivo por fase)
├── README.md                        # Documentación general del repositorio
├── .github/workflows/ci-pages.yml   # CI + despliegue a GitHub Pages
├── tests/verificar.mjs              # Pruebas automatizadas de lógica JS
├── CABE_2R_UNC.zip                  # Paquete distribuible completo
└── CABE_2R_UNC/
    ├── generar.py                   # Generador glTF 2.0 (.glb)
    ├── empaquetar.py                # Empaquetador offline -> Respaldo_3D.html
    ├── construir.py                 # Pipeline build + validación + ZIP
    ├── Respaldo_3D.html             # Visor offline autocontenido
    ├── registro.csv                 # Esquema oficial de medición del piloto
    ├── LEEME.txt                    # Instrucciones rápidas de aula
    └── web/                         # Carpeta pública desplegada en HTTPS
        ├── index.html               # Prácticas 01, 02 y 03 + CSV + QR
        ├── holo.html                # Laboratorio Holográfico 3D manipulable (Three.js)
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
| **Fase C (Gestos con webcam)** | Siguiente | Control opcional sin gafas usando MediaPipe Hand Landmarker desde la cámara de laptop/PC. |
