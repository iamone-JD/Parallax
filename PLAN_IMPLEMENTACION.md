# Parallax XR y Parallax Vision · Plan de implementación

**Continuidad de [`ARQUITECTURA.md`](ARQUITECTURA.md) v1.4 · 16 de diciembre de 2026**  
Equipo de desarrollo del laboratorio 2R · Propuesta independiente para la Universidad Nacional de las Ciencias Dr. Humberto Fernández Morán (UNC).

> **Primera entrega.** Diagnosticar el iPhone 8 Plus en Safari (`web/diagnostic.html`) y exportar los resultados (`parallax.diagnostic.v1`). En paralelo, comprobar con una webcam que una ficha física mueve el brazo virtual (`web/mediated.html`). Posponer la carcasa definitiva y las compras hasta tener evidencia de ambas pruebas.

*(El historial completo de las etapas 1–3 y fases A–D se mantiene actualizado en [`ARQUITECTURA.md`](ARQUITECTURA.md).)*

## 1. Resultado que buscamos

Un estudiante mueve una ficha sobre la mesa. Parallax reconoce el tablero, calcula la posición de la ficha en centímetros y muestra dos maneras de alcanzarla con el brazo virtual. El usuario atenúa el fondo (**Focus**), alterna la posición del codo y comprueba cuándo la meta deja de ser alcanzable. El docente puede mostrar la misma práctica en una pantalla aunque el visor siga en construcción.

| Componente | Responsabilidad | Primer resultado |
|---|---|---|
| Parallax XR | Plataforma educativa e interacción espacial | Mantener las tres prácticas y el laboratorio holográfico |
| Parallax Mediated | Cámara, calibración, percepción y composición | Natural, Focus y seguimiento de una ficha |
| Parallax Vision | Visor experimental de video y adaptación al dispositivo | PV-00 de mesa y después PV-01 portátil |
| Parallax Lite | Perfil de rendimiento para el iPhone 8 Plus | Efectos opcionales y análisis de menor resolución |
| Parallax Intelligence | Procesamiento en la laptop y futuro asistente | Servicio de análisis opcional en red local |
| Parallax OS | Nombre provisional para menús y controles del visor | Interfaz sobre Safari o futura app iOS |

### Decisiones de trabajo
- **Principal:** iPhone 8 Plus de 256 GB (enciende, pantalla en buen estado, cámaras funcionales, iOS actualizado; salud de batería pendiente de medición).
- **Comparación:** iPhone 14 Pro Max personal (solo ensayos puntuales, LiDAR, ARKit y comparaciones).
- **Procesamiento:** laptop Intel Core i5 13.ª gen, 16 GB RAM, RTX 3050 6 GB; Mac reservado para Xcode si se abre la vía nativa.
- **Tope de planificación:** USD 100 con posible batería incluida (confirmar antes de gastar).
- **Alcance:** simulación educativa supervisada; no controla un robot físico ni depende de gafas comerciales, VPS o IA generativa en la primera entrega.

## 2. Contratos de integración con v1.4
1. Preservar en `web/index.html` la secuencia literal `src="view.js">` y los tokens `'A.glb'`, `'B.glb'`, `'C.glb'` y `'AB.glb'` que sustituye `empaquetar.py`. Mantener `web/index.html` autocontenido para que `Respaldo_3D.html` funcione en `file://` sin imports ES externos.
2. Mantener las diez columnas de `buildCsv()` y `registro.csv`, incluido `explica_codo`. Guardar el diagnóstico técnico (`parallax.diagnostic.v1`) por separado.
3. Mantener metros en glTF y `workspaceRoot`: convertir `(x, y, z)` en cm a `(x/100, z/100, -y/100)` en Three.js desde un único módulo (`web/shared/kinematics.js`).
4. Excluir futuros pesos pesados (`models/`) de `CABE_2R_UNC.zip` en `construir.py` para conservar la ligereza del paquete de aula.
5. Conservar `CABE_2R_UNC/` y `CABE_2R_UNC.zip` mientras scripts y CI dependan de ellos.

## 3. Arquitectura de realidad mediada y contratos JSON
- **Regla de pipeline:** analizar siempre el cuadro original de cámara antes de aplicar filtros visuales (`Focus`), y nunca bloquear el video esperando un servidor externo. Si se pierde la ficha, devolver `state: "lost"`, `center_px: null` y nunca mandar el brazo al origen por defecto.
- **Perfil Lite (iPhone 8 Plus / iOS 16 / 3 GB RAM):** no cargar MediaPipe + OpenCV + shaders pesados simultáneamente; probar `CPU` vs `GPU` en `diagnostic.html` y usar resolución reducida (`320×180`) para análisis HSV local.
- **Contratos JSON:**
  - Diagnóstico: `parallax.diagnostic.v1` (exportable desde `web/diagnostic.html`).
  - Percepción: `parallax.perception.v1` (coordenadas en píxeles de captura original con origen superior izquierdo).

## 4. Hitos y criterios de aceptación

| Hito | Entrega verificable | Estado |
|---|---|---|
| **PV-00.1** | `web/diagnostic.html` (cámara, WebGL 2, sensores, MediaPipe CPU/GPU, vista dividida, benchmark, JSON `parallax.diagnostic.v1`) | Primera entrega |
| **PV-00.2** | Vista simple y pantalla dividida conservando proporciones | Integrado en `diagnostic.html` |
| **PV-00.3** | Perfil óptico y patrón de prueba | Pendiente tras medir lentes |
| **PV-00.4** | `web/mediated.html` (Natural y Focus, homografía 4 esquinas, validación 5 puntos ≤ 1 cm mediana, ficha HSV, brazo 2R) | Primera entrega |
| **PV-00.5** | Comunicación opcional con laptop (`FastAPI` + TLS confiable) y recuperación sin red | Posterior a validar navegador |
| **PV-01.1–01.4** | CAD modular, carcasa, seguimiento de pose móvil (ArUco/ChArUco o ARKit) y presentación UNC (10 min) | Tras evidencia de PV-00 |

### Casos matemáticos obligatorios (Sección 6)
- `L1 = L2 = 20`, meta `(20, 20)` → `A (0°, 90°)` y `B (90°, −90°)`.
- `L1 = L2 = 20`, meta `(40, 0)` → `C (0°, 0°)` singularidad exterior.
- `L1 = L2 = 20`, meta `(0, 0)` → singularidad interior sin `NaN`.
- `L1 = 30, L2 = 10`, meta `(10, 0)` → zona muerta interior (`r_min = 20 cm`).
- `L1 = 12, L2 = 12`, meta `(20, 20)` → fuera de alcance (`28,28 cm > 24 cm`).
- Pérdida/oclusión de ficha → estado `lost`, mantener brazo estable y permitir volver a `Natural`.

### Seguridad, batería y presupuesto
- Tope de planificación: **USD 100** (batería 30, lentes 15, impresión 3D 15, correas 10, apoyos 5, tornillería 5, tablero 3, reserva 17).
- Suspender inmediatamente ante hinchazón, calor anormal, mareo o cuadro congelado (un cuadro congelado nunca se muestra como vista en vivo).
