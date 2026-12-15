# Parallax · Laboratorio 2R (3D y Realidad Aumentada)

Piloto educativo independiente (propuesto para la UNC) para enseñar **cinemática directa**, **espacio de trabajo**, **singularidades** y **cinemática inversa** de un brazo robótico plano de 2 grados de libertad (2R) directamente en el navegador y sobre una mesa real mediante Realidad Aumentada (WebXR / Scene Viewer / Quick Look).

> **Sin dependencias de build ni backend:** Python 3 estándar genera los modelos `.glb`, empaqueta un archivo HTML 100% offline (`Respaldo_3D.html`) y construye el paquete distribuible (`CABE_2R_UNC.zip`).

---

## Qué incluye

### Tres prácticas integradas en [`CABE_2R_UNC/web/index.html`](CABE_2R_UNC/web/index.html)
1. **01 · Reto (Cinemática directa):** encontrar las dos posturas que llevan la punta naranja al objetivo amarillo en `(20, 20) cm` (`A: 0° / 90°` y `B: 90° / −90°`), comparar con la postura singular `C (0° / 0°)` y visualizar ambas soluciones a la vez con **A+B** (postura B translúcida).
2. **02 · Ángulos (Espacio de trabajo):** sliders continuos para `a` (base) y `b` (codo), vista superior 2D SVG con arco de alcance máximo ($R = 40\text{ cm}$) y actualización en vivo del modelo 3D.
3. **03 · Inversa (Cinemática inversa):** toca el tablero 2D o mueve `X` e `Y` para elegir cualquier objetivo `(x, y)`, alternar entre **Codo abajo**, **Codo arriba** o **Comparar ambas** en 2D/3D, e identificar **singularidades** (`r = 40 cm`, `r = 0 cm`) y puntos **fuera de alcance** (`r > 40 cm`).

### Realidad Aumentada y herramientas de aula
- **WebXR DOM Overlay (Chrome Android):** barra inferior dentro de la sesión de cámara para alternar `A`, `B`, `C` y `A+B` sin salir de RA ni perder el anclaje en la mesa.
- **iOS Safari (Quick Look) y Scene Viewer:** soporte nativo mediante `@google/model-viewer`.
- **Registro del piloto (`registro.csv`):** cronómetro de colocación en RA, detección automática de equipo/navegador/estado, persistencia local y descarga directa en CSV.
- **Generador de código QR offline (SVG):** genera y descarga el QR de la URL pública sin conexión externa para proyectarlo en clase.

---

## Uso rápido

### 1. Probar en laptop sin servidor ni Internet (3D)
Abre [`CABE_2R_UNC/Respaldo_3D.html`](CABE_2R_UNC/Respaldo_3D.html) con doble clic en Chrome, Brave o Edge.

### 2. Regenerar modelos 3D, respaldo offline y ZIP
Requiere solo Python 3 (sin instalar paquetes):

```bash
python3 CABE_2R_UNC/construir.py
```

Esto ejecuta en orden:
1. `generar.py` → genera `A.glb`, `B.glb`, `C.glb` y `AB.glb` en `CABE_2R_UNC/web/`.
2. Validación binaria glTF 2.0 (cabeceras, alineación, normales, NaN/Inf y dimensiones exactas `52 × 32 cm`).
3. `empaquetar.py` → genera `CABE_2R_UNC/Respaldo_3D.html` autocontenido.
4. Reconstruye `CABE_2R_UNC.zip` y verifica su integridad.

### 3. Correr pruebas de lógica y generadores (Node.js)
```bash
node tests/verificar.mjs
```

---

## Despliegue HTTPS (requerido para Realidad Aumentada)

### Opción A: GitHub Pages automático (incluido)
El workflow [`.github/workflows/ci-pages.yml`](.github/workflows/ci-pages.yml) valida el proyecto en cada push y despliega `CABE_2R_UNC/web/` automáticamente cuando se actualiza `main`.

Solo necesitas activar una vez en GitHub:
**Settings → Pages → Build and deployment → Source: `GitHub Actions`**.

### Opción B: Cloudflare Pages (Direct Upload)
Arrastra únicamente la carpeta `CABE_2R_UNC/web/` en **Workers & Pages → Create → Pages → Direct Upload**. El archivo [`_headers`](CABE_2R_UNC/web/_headers) ya fija `Content-Type: model/gltf-binary` para los `.glb`.

---

## Estructura del repositorio

```text
.
├── .github/workflows/ci-pages.yml   # CI (Python + Node) y despliegue a GitHub Pages
├── tests/verificar.mjs              # Suite de pruebas (FK, IK, GLB dinámico, CSV y QR)
├── CABE_2R_UNC.zip                  # Paquete listo para distribuir/descomprimir
└── CABE_2R_UNC/
    ├── generar.py                   # Generador glTF 2.0 (.glb) sin dependencias
    ├── empaquetar.py                # Empaquetador offline -> Respaldo_3D.html
    ├── construir.py                 # Build + validación glTF/HTML/ZIP en un paso
    ├── Respaldo_3D.html             # Visor 3D autocontenido (sin servidor/Internet)
    ├── registro.csv                 # Plantilla de medición del piloto
    ├── LEEME.txt                    # Guía rápida operativa para aula
    └── web/                         # Carpeta pública para despliegue HTTPS
        ├── index.html               # Aplicación web (Prácticas 01, 02 y 03)
        ├── view.js                  # @google/model-viewer empaquetado
        ├── A.glb, B.glb, C.glb, AB.glb
        ├── _headers                 # Cabecera MIME para Cloudflare Pages
        └── *-LICENSE.txt            # Licencias de terceros
```

---

## Licencias y avisos
El visor 3D/RA embebido (`CABE_2R_UNC/web/view.js`) corresponde a `@google/model-viewer` y conserva todos los archivos de licencia requeridos en `CABE_2R_UNC/web/`. El modelo en RA es demostrativo y no debe interpretarse como instrumento de medición.
