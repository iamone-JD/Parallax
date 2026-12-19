# Política de Seguridad y Privacidad · Parallax (Laboratorio 2R)

Este documento describe los controles de seguridad, privacidad y cadena de suministro aplicados en el repositorio **Parallax** (`iamone-JD/Parallax`), así como el canal para reportar vulnerabilidades.

---

## 1. Privacidad por diseño

- **Procesamiento 100% local en el navegador:** la cámara (`getUserMedia`), el seguimiento de manos (MediaPipe Hand Landmarker), la detección HSV de fichas, los sensores de movimiento y el renderizado 3D corren íntegramente en el dispositivo del usuario.
- **Sin backend, sin telemetría, sin analítica ni cookies de terceros:** la aplicación estática no envía video, audio, métricas ni identificadores personales a servidores externos.
- **Micrófono bloqueado por política:** todas las capturas solicitan `audio: false` y la cabecera `Permissions-Policy` bloquea explícitamente `microphone=()`, `geolocation=()`, `payment=()` y `usb=()`.
- **Exportaciones limpias (`registro.csv` y `parallax.diagnostic.v1` JSON):** excluyen video, audio y datos personales; el usuario controla explícitamente cuándo guardar o limpiar los registros locales.
- **Liberación de hardware al salir:** todas las vistas de cámara detienen los *tracks* de video (`track.stop()`), inferencias y bucles de animación en `pagehide` y `beforeunload`.

---

## 2. Controles de seguridad implementados

| Capa | Control aplicado | Verificación |
|---|---|---|
| **Anti-XSS (DOM)** | **Cero usos de `innerHTML`, `outerHTML`, `document.write`, `eval` o `new Function`** en todo el código propio de `CABE_2R_UNC/web/`. Toda actualización de UI y SVG usa nodos DOM (`createElement`, `createElementNS`, `textContent`, `replaceChildren`). | `tests/verificar.mjs` #13 |
| **Content-Security-Policy (CSP)** | Política CSP estricta vía `<meta>` en cada página (efectiva incluso en GitHub Pages). `index.html` y `mediated.html` bloquean **100% de orígenes externos**; `holo.html` y `diagnostic.html` solo autorizan `https://cdn.jsdelivr.net` y `https://storage.googleapis.com` con `'wasm-unsafe-eval'` para MediaPipe WASM. `object-src 'none'`, `form-action 'none'`, `base-uri 'self'`. | `tests/verificar.mjs` #13 |
| **Cabeceras HTTP OWASP (`_headers`)** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin` y `Permissions-Policy` restrictiva. | `tests/verificar.mjs` #15 |
| **CSV Formula Injection (CWE-1236)** | `csvEscape()` neutraliza valores que comiencen por `=`, `+`, `-`, `@`, `\t` o `\r` anteponiendo `'`, además del escapado RFC 4180 y límites `maxlength` en formularios. | `tests/verificar.mjs` #14 |
| **Validación de URLs en QR** | `sanitizeQrUrl()` restringe el generador QR exclusivamente a esquemas `https://` y `http://`, rechazando `javascript:`, `data:` o `file:`. | `tests/verificar.mjs` #14 |
| **Almacenamiento defensivo** | `localStorage` valida estructura de arreglo y acota el máximo de sesiones almacenadas (`≤ 500`). | `web/index.html` |
| **Empaquetado seguro (`construir.py`)** | Ignora enlaces simbólicos (`is_symlink()`), verifica contención de rutas (`is_relative_to`) y excluye archivos sensibles (`.env*`, `.pem`, `.key`, `.crt`, `.p12`, `.pfx`, `models/`, `.git`). | `construir.py` |
| **CI/CD mínimo privilegio** | `.github/workflows/ci-pages.yml` define `permissions: {}` en raíz, solo `contents: read` en el job `verify` (PRs y ramas), `pages: write` + `id-token: write` aislados exclusivamente en `deploy` (`main`), y `persist-credentials: false` en todos los checkouts. | `tests/verificar.mjs` #15 |

---

## 3. Inventario de dependencias externas (versiones fijas)

| Recurso | Versión | Ubicación / Uso |
|---|---|---|
| `@google/model-viewer` | Empaquetado localmente (`web/view.js`) | `web/index.html` y `Respaldo_3D.html` (0 tráfico externo) |
| `three` | `0.170.0` (fijada en `importmap` desde `cdn.jsdelivr.net`) | `web/holo.html`, `web/diagnostic.html` |
| `@mediapipe/tasks-vision` + `hand_landmarker.task` | `0.10.14` (carga diferida bajo demanda desde `cdn.jsdelivr.net` / `storage.googleapis.com`) | `web/holo.html`, `web/diagnostic.html` (solo si el usuario pulsa activar manos) |
| Python estándar (`generar.py`, `empaquetar.py`, `construir.py`) | Biblioteca estándar Python 3 (0 paquetes pip) | Build y validación |

---

## 4. Reporte de vulnerabilidades

Si encuentras un problema de seguridad, privacidad o exposición accidental de datos en este repositorio:
1. **No publiques detalles explotables en un issue público.**
2. Reporta el hallazgo de forma privada al mantenedor del repositorio (`iamone-JD`) o mediante **GitHub Security Advisories** (`Security → Advisories → Report a vulnerability`), indicando la página o archivo afectado, los pasos de reproducción y el impacto observado.
