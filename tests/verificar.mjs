/**
 * Suite de pruebas automatizadas para Parallax (Laboratorio 2R).
 * Verifica sintaxis JS, cinemática directa (fk), cinemática inversa (solveIK),
 * generador GLB binario dinámico, exportación CSV y codificador QR ISO/IEC 18004.
 *
 * Uso: node tests/verificar.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/index.html'), 'utf8');
const csvHeader = fs.readFileSync(path.join(root, 'CABE_2R_UNC/registro.csv'), 'utf8').trim();
const scriptMatch = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
if (!scriptMatch) throw new Error('No se encontró bloque <script> inline en web/index.html');
const script = scriptMatch[1];

// 1. Sintaxis JS completa
new Function(script);
console.log('[PASS] 1. Sintaxis JS de web/index.html válida');

// 2. Cinemática directa fk() e inversa solveIK()
const mathStart = script.indexOf('function normDeg');
const mathEnd = script.indexOf('function fmt(');
const { fk, solveIK } = new Function(script.slice(mathStart, mathEnd) + '\nreturn { fk, solveIK };')();

for (const [a, b, ex, ey] of [
  [0, 90, 20, 20],
  [90, -90, 20, 20],
  [0, 0, 40, 0],
  [45, -45, 20 * Math.SQRT1_2 + 20, 20 * Math.SQRT1_2],
  [180, 0, -40, 0],
  [0, 180, 0, 0],
]) {
  const res = fk(a, b);
  if (Math.hypot(res.x - ex, res.y - ey) > 1e-9) {
    throw new Error(`FK error en (${a}, ${b}): ${JSON.stringify(res)}`);
  }
}

const ik20 = solveIK(20, 20);
if (
  ik20.status !== 'two' ||
  Math.abs(ik20.sol1.a) > 1e-6 ||
  Math.abs(ik20.sol1.b - 90) > 1e-6 ||
  Math.abs(ik20.sol2.a - 90) > 1e-6 ||
  Math.abs(ik20.sol2.b + 90) > 1e-6
) {
  throw new Error(`IK (20, 20) inesperado: ${JSON.stringify(ik20)}`);
}

for (const [tx, ty] of [[30, 10], [15, 22], [10, 5], [-5, 20], [35, 0]]) {
  const s = solveIK(tx, ty);
  if (s.status !== 'two') throw new Error(`Se esperaban 2 soluciones en (${tx}, ${ty})`);
  for (const sol of [s.sol1, s.sol2]) {
    const p = fk(sol.a, sol.b);
    if (Math.hypot(p.x - tx, p.y - ty) > 1e-6) {
      throw new Error(`Round-trip FK(IK) falló en (${tx}, ${ty})`);
    }
  }
}
if (solveIK(40, 0).status !== 'singular-max') throw new Error('Esperada singular-max en (40, 0)');
if (solveIK(0, 0).status !== 'singular-zero') throw new Error('Esperada singular-zero en (0, 0)');
if (solveIK(38, 22).status !== 'out') throw new Error('Esperada out en (38, 22)');
console.log('[PASS] 2. Cinemática directa fk() e inversa solveIK() exactas');

// 3. Generador GLB dinámico (sólido + fantasma + objetivo móvil + normales)
const glbStart = script.indexOf('function buildDynamicGlb');
const glbEnd = script.indexOf('function pushDynamic3D');
const glbSrc = script
  .slice(glbStart, glbEnd)
  .replace("return new Blob([out], { type: 'model/gltf-binary' });", 'return out;');
const buildGlb = new Function('APP_NAME', 'arms', 'targetXY', glbSrc + '\nreturn buildDynamicGlb(arms, targetXY);');

const s30 = solveIK(30, 10);
const ab = buildGlb(
  'Parallax',
  [
    { a: s30.sol1.a, b: s30.sol1.b, ghost: false },
    { a: s30.sol2.a, b: s30.sol2.b, ghost: true },
  ],
  [30, 10],
);
const buf = Buffer.from(ab);
if (buf.subarray(0, 4).toString('ascii') !== 'glTF' || buf.readUInt32LE(8) !== buf.length) {
  throw new Error('Cabecera GLB dinámica inválida');
}
const jlen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jlen).toString('utf8'));
const blendCount = gltf.materials.filter((m) => m.alphaMode === 'BLEND').length;
if (blendCount !== 3) throw new Error(`Esperados 3 materiales BLEND, hallados ${blendCount}`);
const binLen = buf.readUInt32LE(20 + jlen);
const f32 = new Float32Array(ab, 28 + jlen, binLen / 4);
for (let i = 0; i < f32.length; i++) {
  if (!Number.isFinite(f32[i])) throw new Error('NaN/Inf detectado en GLB dinámico');
}
console.log('[PASS] 3. buildDynamicGlb() validado con 2 brazos y objetivo móvil');

// 4. Exportación CSV RFC 4180
const csvStart = script.indexOf('function csvEscape');
const csvEnd = script.indexOf('btnTimer.onclick');
const buildCsv = new Function('rows', script.slice(csvStart, csvEnd) + '\nreturn buildCsv(rows);');
const outCsv = buildCsv([
  {
    sesion: 1,
    equipo: 'Pixel',
    navegador: 'Chrome',
    modo: 'ra_web',
    abre_3d: 'si',
    abre_ra: 'si',
    colocacion_segundos: '4.2',
    identifica_posturas: 'si',
    explica_codo: 'si',
    observacion: 'Mesa con luz, "ok"',
  },
]);
if (outCsv.split('\n')[0] !== csvHeader) throw new Error('Cabecera CSV no coincide con registro.csv');
if (!outCsv.includes('"Mesa con luz, ""ok"""')) throw new Error('Escape RFC 4180 incorrecto');
console.log('[PASS] 4. buildCsv() coincide con registro.csv (RFC 4180)');

// 5. Generador QR ISO/IEC 18004 (Versiones 1..6)
const qrStart = script.indexOf('function generateQrMatrix');
const qrEnd = script.indexOf('function qrMatrixToSvg');
const genQr = new Function('text', script.slice(qrStart, qrEnd) + '\nreturn generateQrMatrix(text);');

for (const [txt, expectedSize] of [
  ['https://a.co', 21],
  ['https://parallax-2r.pages.dev/', 25],
  ['https://iamone-jd.github.io/Parallax/', 29],
  ['https://iamone-jd.github.io/Parallax/CABE_2R_UNC/web/index.html?v=3', 33],
  ['https://ejemplo.unc.edu.ar/laboratorio-robotica/parallax-2r/piloto-2026/practica-completa-01-02', 37],
  ['https://ejemplo.unc.edu.ar/laboratorio-robotica/parallax-2r/piloto-2026/practica-completa-01-02-03?modo=inversa&clase=robotica-a', 41],
]) {
  const mat = genQr(txt);
  if (mat.length !== expectedSize) throw new Error(`Tamaño QR inesperado para ${txt}: ${mat.length}`);
  for (let r = 0; r < mat.length; r++) {
    for (let c = 0; c < mat.length; c++) {
      if (mat[r][c] !== 0 && mat[r][c] !== 1) throw new Error(`Celda QR vacía en (${r}, ${c})`);
    }
  }
  if (mat[mat.length - 8][8] !== 1 || mat[0][0] !== 1 || mat[3][3] !== 1) {
    throw new Error(`Estructura QR inválida para ${txt}`);
  }
}
console.log('[PASS] 5. generateQrMatrix() validado en Versiones 1..6');

// 6. Validar holo.html: cinemática inversa general (L1 != L2, zona muerta interior y round-trip)
const holoHtml = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/holo.html'), 'utf8');
const holoStart = holoHtml.indexOf('function normDeg');
const holoEnd = holoHtml.indexOf('function lerpAngleRad');
if (holoStart === -1 || holoEnd === -1) throw new Error('No se encontró solveIKGeneral en holo.html');
const solveIKGeneral = new Function(
  holoHtml.slice(holoStart, holoEnd) + '\nreturn solveIKGeneral;',
)();

// Caso L1 = 25, L2 = 15 -> R_min = 10, R_max = 40
const fkGen = (a, b, l1, l2) => {
  const ar = (a * Math.PI) / 180;
  const abr = ((a + b) * Math.PI) / 180;
  return { x: l1 * Math.cos(ar) + l2 * Math.cos(abr), y: l1 * Math.sin(ar) + l2 * Math.sin(abr) };
};
const gTwo = solveIKGeneral(20, 15, 25, 15);
if (gTwo.status !== 'two') throw new Error(`Esperadas 2 soluciones en holo.html: ${JSON.stringify(gTwo)}`);
for (const sol of [gTwo.sol1, gTwo.sol2]) {
  const pt = fkGen(sol.a, sol.b, 25, 15);
  if (Math.hypot(pt.x - 20, pt.y - 15) > 1e-6) throw new Error('Round-trip IK general falló en holo.html');
}
if (solveIKGeneral(5, 0, 25, 15).status !== 'out-min') throw new Error('Esperada zona muerta out-min en r=5 < 10');
if (solveIKGeneral(45, 0, 25, 15).status !== 'out-max') throw new Error('Esperada out-max en r=45 > 40');
if (solveIKGeneral(40, 0, 25, 15).status !== 'singular-max') throw new Error('Esperada singular-max en r=40');
if (solveIKGeneral(10, 0, 25, 15).status !== 'singular-min') throw new Error('Esperada singular-min en r=10');
for (const token of [
  'immersive-ar',
  'hand-tracking',
  'hit-test',
  'thumb-tip',
  'index-finger-tip',
  'setAnimationLoop',
  'UnrealBloomPass',
  'EffectComposer',
  'HandLandmarker',
  'getUserMedia',
  'stopCamControl',
  'btn-toggle-hud',
  'camCursorRing',
  'createAngleArc',
  'sampleTrajectory',
  'isPeaceGesture',
]) {
  if (!holoHtml.includes(token)) throw new Error(`Falta integración Fase B/C/D (${token}) en holo.html`);
}
console.log('[PASS] 6. holo.html solveIKGeneral() + WebXR/XRHand + MediaPipe + Bloom + Fase D validados');

// 7. Validar trayectorias automáticas y gesto ✌️ de holo.html
const trajStart = holoHtml.indexOf('function sampleTrajectory');
const trajEnd = holoHtml.indexOf('// --- Estado de la escena ---');
if (trajStart === -1 || trajEnd === -1) throw new Error('No se encontraron sampleTrajectory/isPeaceGesture');
const { sampleTrajectory, isPeaceGesture, clampTargetToArea } = new Function(
  holoHtml.slice(trajStart, trajEnd) + '\nreturn { sampleTrajectory, isPeaceGesture, clampTargetToArea };',
)();

// Validar que clampTargetToArea acota estrictamente al tablero físico (52x32 cm: X[-6,46], Y[-6,26])
const clampedOut = clampTargetToArea(80, -30, true);
if (clampedOut.x !== 46 || clampedOut.y !== -6) {
  throw new Error(`clampTargetToArea (restrict=true) falló: ${JSON.stringify(clampedOut)}`);
}
const clampedTop = clampTargetToArea(-20, 50, true);
if (clampedTop.x !== -6 || clampedTop.y !== 26) {
  throw new Error(`clampTargetToArea superior falló: ${JSON.stringify(clampedTop)}`);
}
if (!holoHtml.includes('pushTrailPoint(tipX, tipY)') || holoHtml.includes('pushTrailPoint(targetX, targetY)')) {
  throw new Error('La estela 3D debe trazar únicamente tipX/tipY (efector real), nunca targetX/targetY');
}

for (const [l1, l2] of [[20, 20], [25, 15], [14, 24]]) {
  const rMin = Math.abs(l1 - l2);
  const rMax = l1 + l2;
  for (const kind of ['circle', 'square', 'line', 'infinity']) {
    for (let i = 0; i <= 20; i++) {
      const pt = sampleTrajectory(kind, i / 20, l1, l2);
      const r = Math.hypot(pt.x, pt.y);
      if (r < rMin || r > rMax) {
        throw new Error(`Trayectoria ${kind} salió del anillo [${rMin}, ${rMax}] en (${l1},${l2}): r=${r}`);
      }
    }
  }
}

const peaceLm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
peaceLm[6] = { x: 0.45, y: 0.5 }; peaceLm[8] = { x: 0.42, y: 0.3 };
peaceLm[10] = { x: 0.55, y: 0.5 }; peaceLm[12] = { x: 0.58, y: 0.3 };
peaceLm[14] = { x: 0.60, y: 0.5 }; peaceLm[16] = { x: 0.60, y: 0.65 };
peaceLm[18] = { x: 0.65, y: 0.5 }; peaceLm[20] = { x: 0.65, y: 0.65 };
if (!isPeaceGesture(peaceLm)) throw new Error('isPeaceGesture() debería detectar gesto ✌️');
peaceLm[16].y = 0.3; // anular levantado -> ya no es ✌️
if (isPeaceGesture(peaceLm)) throw new Error('isPeaceGesture() dio falso positivo con anular levantado');
console.log('[PASS] 7. Trayectorias (4 figuras × 3 geometrías) y detector ✌️ validados');

// 8. Validar PWA (favicon.svg, manifest.webmanifest) y mini-evaluación en index.html
const faviconSvg = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/favicon.svg'), 'utf8');
if (!faviconSvg.includes('<svg')) throw new Error('favicon.svg inválido');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/manifest.webmanifest'), 'utf8'));
if (!manifest.name || !manifest.start_url || !Array.isArray(manifest.icons) || manifest.icons.length === 0) {
  throw new Error('manifest.webmanifest incompleto');
}
for (const page of [html, holoHtml]) {
  if (!page.includes('manifest.webmanifest') || !page.includes('favicon.svg')) {
    throw new Error('Faltan referencias PWA en HTML');
  }
}
if (!html.includes('id="quiz-box"') || !html.includes('id="btn-reset-reto"')) {
  throw new Error('Faltan elementos de mini-evaluación/reinicio en index.html');
}
console.log('[PASS] 8. PWA (favicon + manifest) y mini-evaluación de cierre validados');

// 9. Módulo shared/kinematics.js: todos los casos de la Sección 6 del plan + labToWorld
const kin = await import('../CABE_2R_UNC/web/shared/kinematics.js');
const wPt = kin.labToWorld(20, 10, 6);
if (Math.hypot(wPt[0] - 0.2, wPt[1] - 0.06, wPt[2] + 0.1) > 1e-9) {
  throw new Error(`labToWorld inválido: ${JSON.stringify(wPt)}`);
}
const c1 = kin.solveIKGeneral(20, 20, 20, 20);
if (c1.status !== 'two' || Math.abs(c1.sol1.a) > 1e-6 || Math.abs(c1.sol1.b - 90) > 1e-6 || Math.abs(c1.sol2.a - 90) > 1e-6 || Math.abs(c1.sol2.b + 90) > 1e-6) {
  throw new Error('Caso (20,20) falló en shared/kinematics.js');
}
if (kin.solveIKGeneral(40, 0, 20, 20).status !== 'singular-max') throw new Error('Caso (40,0) falló');
const cZero = kin.solveIKGeneral(0, 0, 20, 20);
if (cZero.status !== 'singular-min' || !Number.isFinite(cZero.sol1.a) || !Number.isFinite(cZero.sol1.b)) {
  throw new Error('Caso (0,0) plegado falló');
}
const cDead = kin.solveIKGeneral(10, 0, 30, 10);
if (cDead.status !== 'out-min' || cDead.reachable !== false || cDead.rMin !== 20) {
  throw new Error('Caso zona interior L=30/10 en (10,0) falló');
}
const cShort = kin.solveIKGeneral(20, 20, 12, 12);
if (cShort.status !== 'out-max' || cShort.reachable !== false || Math.abs(cShort.r - Math.hypot(20, 20)) > 1e-6 || cShort.rMax !== 24) {
  throw new Error('Caso cambio de alcance L=12/12 en (20,20) falló');
}
console.log('[PASS] 9. shared/kinematics.js validado (6 casos Sección 6 + labToWorld)');

// 10. Módulo mediated/homography.js: DLT proyectiva, rechazo degenerado, inversa y validación 5 puntos
const hom = await import('../CABE_2R_UNC/web/mediated/homography.js');
const boardQuad = [[0, 0], [40, 0], [40, 20], [0, 20]];
const imgQuad = [[140, 440], [820, 430], [740, 130], [220, 140]];
const H = hom.computeHomography(imgQuad, boardQuad);
const Hinv = hom.invertHomography(H);
if (!H || !Hinv) throw new Error('computeHomography / invertHomography falló');
for (let i = 0; i < 4; i++) {
  const cm = hom.applyHomography(H, imgQuad[i][0], imgQuad[i][1]);
  if (Math.hypot(cm.x - boardQuad[i][0], cm.y - boardQuad[i][1]) > 1e-6) {
    throw new Error(`Error de homografía en esquina ${i}`);
  }
  const pxBack = hom.applyHomography(Hinv, cm.x, cm.y);
  if (Math.hypot(pxBack.x - imgQuad[i][0], pxBack.y - imgQuad[i][1]) > 1e-5) {
    throw new Error(`Error de homografía inversa en esquina ${i}`);
  }
}
// Rechazo de puntos colineales o duplicados
if (hom.computeHomography([[0, 0], [10, 0], [20, 0], [30, 10]], boardQuad) !== null) {
  throw new Error('Homografía debería rechazar 3 puntos colineales');
}
if (hom.computeHomography([[0, 0], [0, 0], [40, 20], [0, 20]], boardQuad) !== null) {
  throw new Error('Homografía debería rechazar puntos duplicados');
}
// Validación de 5 puntos independientes proyectados con ruido <= 0.3 cm
const valPairs = [[10, 5], [20, 10], [20, 20], [30, 15], [35, 5]].map(([x, y]) => {
  const p = hom.applyHomography(Hinv, x + 0.15, y - 0.1);
  return { pixel: [p.x, p.y], expectedCm: [x, y] };
});
const evalRes = hom.evaluateCalibration(H, valPairs, 1.0);
if (!evalRes.pass || evalRes.medianCm > 0.25) {
  throw new Error(`evaluateCalibration inesperado: ${JSON.stringify(evalRes)}`);
}
console.log('[PASS] 10. mediated/homography.js validado (DLT, inversa, rechazo colineal y 5 puntos)');

// 11. Módulo mediated/hsv.js: detección de ficha con escala original y pérdida por oclusión
const hsv = await import('../CABE_2R_UNC/web/mediated/hsv.js');
const aw = 320;
const ah = 180;
const rgba = new Uint8ClampedArray(aw * ah * 4);
for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 24; rgba[i + 1] = 32; rgba[i + 2] = 44; rgba[i + 3] = 255; }
// Dibujar ficha naranja centrada en (160, 90) de análisis -> (640, 360) en captura 1280x720
for (let y = 78; y <= 102; y++) {
  for (let x = 148; x <= 172; x++) {
    if (Math.hypot(x - 160, y - 90) <= 10) {
      const idx = (y * aw + x) * 4;
      rgba[idx] = 250; rgba[idx + 1] = 105; rgba[idx + 2] = 20; rgba[idx + 3] = 255;
    }
  }
}
const detOk = hsv.detectTokenHSV({ width: aw, height: ah, data: rgba }, { ...hsv.COLOR_PRESETS.orange, origWidth: 1280, origHeight: 720 });
if (detOk.state !== 'tracked' || Math.hypot(detOk.center_px[0] - 640, detOk.center_px[1] - 360) > 4.5) {
  throw new Error(`Detección HSV inexacta: ${JSON.stringify(detOk)}`);
}
const emptyRgba = new Uint8ClampedArray(aw * ah * 4);
const detLost = hsv.detectTokenHSV({ width: aw, height: ah, data: emptyRgba }, { ...hsv.COLOR_PRESETS.orange, origWidth: 1280, origHeight: 720 });
if (detLost.state !== 'lost' || detLost.center_px !== null) {
  throw new Error(`Oclusión HSV debe devolver lost/null: ${JSON.stringify(detLost)}`);
}
console.log('[PASS] 11. mediated/hsv.js validado (centro en escala 1280×720 y pérdida por oclusión)');

// 12. Contratos de web/diagnostic.html (PV-00.1) y web/mediated.html (PV-00.4)
const diagHtml = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/diagnostic.html'), 'utf8');
for (const key of [
  'parallax.diagnostic.v1',
  'battery_health_pct_manual',
  'camera_requested',
  'camera_actual',
  'orientation_events',
  'motion_events',
  'hands_available',
  'render_fps_median',
  'capture_fps',
  'analysis_fps',
  'latency_ms_p50',
  'latency_ms_p95',
  'tracking_losses',
  'thermal_warning_observed',
  'requestPermission',
  'uTexAspect',
  'uViewAspect',
]) {
  if (!diagHtml.includes(key)) throw new Error(`Falta campo/API de diagnóstico (${key}) en diagnostic.html`);
}
const medHtml = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/mediated.html'), 'utf8');
for (const key of [
  'parallax.perception.v1',
  'computeHomography',
  'detectTokenHSV',
  'evaluateCalibration',
  'Volver a Natural',
  'Calibrar 4 esquinas',
  'syncCanvasAspect',
  'supportsCanvasFilter',
]) {
  if (!medHtml.includes(key)) throw new Error(`Falta elemento de realidad mediada (${key}) en mediated.html`);
}
const pv00Evidence = JSON.parse(
  fs.readFileSync(path.join(root, 'hardware/PV-00/diagnostico_iphone8plus_2026-12-18.json'), 'utf8'),
);
if (!Array.isArray(pv00Evidence.records) || pv00Evidence.records.length < 4) {
  throw new Error('Evidencia PV-00.1 incompleta en hardware/PV-00/');
}
console.log('[PASS] 12. Contratos PV-00.1 (diagnostic.html), PV-00.4 (mediated.html) y evidencia JSON validados');

// 13. Auditoría estática de seguridad en CABE_2R_UNC/web/ (0 innerHTML, 0 eval, CSP + no-referrer)
const webRoot = path.join(root, 'CABE_2R_UNC/web');
function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}
const ownWebFiles = walkFiles(webRoot).filter(
  (f) => /\.(html|js|mjs)$/.test(f) && path.basename(f) !== 'view.js',
);
const forbiddenPatterns = [
  [/\binnerHTML\b/, 'innerHTML'],
  [/\bouterHTML\b/, 'outerHTML'],
  [/\bdocument\.write\s*\(/, 'document.write'],
  [/\beval\s*\(/, 'eval('],
  [/\bnew\s+Function\s*\(/, 'new Function('],
  [/javascript\s*:/i, 'javascript:'],
];
for (const file of ownWebFiles) {
  const txt = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file);
  for (const [re, label] of forbiddenPatterns) {
    if (re.test(txt)) throw new Error(`Patrón inseguro (${label}) detectado en ${rel}`);
  }
  // Verificar que no haya URLs http:// inseguras (solo se permite el namespace XML de SVG)
  const httpUrls = txt.match(/http:\/\/[^\s'"<>)]+/g) || [];
  for (const u of httpUrls) {
    if (u !== 'http://www.w3.org/2000/svg') {
      throw new Error(`URL HTTP no cifrada detectada en ${rel}: ${u}`);
    }
  }
}
for (const pageName of ['index.html', 'holo.html', 'mediated.html', 'diagnostic.html']) {
  const pageTxt = fs.readFileSync(path.join(webRoot, pageName), 'utf8');
  if (!pageTxt.includes('http-equiv="Content-Security-Policy"')) {
    throw new Error(`Falta meta Content-Security-Policy en web/${pageName}`);
  }
  if (!pageTxt.includes('name="referrer" content="no-referrer"')) {
    throw new Error(`Falta meta referrer no-referrer en web/${pageName}`);
  }
}
console.log('[PASS] 13. Auditoría estática web/ limpia (0 innerHTML/eval/http inseguro, CSP y no-referrer en las 4 páginas)');

// 14. Defensa contra CSV Formula Injection (CWE-1236) y esquema de URLs en QR
const formulaCsv = buildCsv([
  {
    sesion: 1,
    equipo: '=CMD|calc',
    navegador: '+1+1',
    modo: 'https_3d',
    abre_3d: 'si',
    abre_ra: 'no',
    colocacion_segundos: '3.5',
    identifica_posturas: 'si',
    explica_codo: 'si',
    observacion: '@SUM(A1:A2)',
  },
]);
if (!formulaCsv.includes("'=CMD|calc,'+1+1") || !formulaCsv.includes("'@SUM(A1:A2)")) {
  throw new Error(`CSV Formula Injection no neutralizada: ${formulaCsv}`);
}
const qrSanStart = script.indexOf('function sanitizeQrUrl');
const qrSanEnd = script.indexOf('const qrUrl =');
const sanitizeQrUrl = new Function(
  'APP_DEFAULT_URL',
  script.slice(qrSanStart, qrSanEnd) + '\nreturn sanitizeQrUrl;',
)('https://iamone-jd.github.io/Parallax/');
if (sanitizeQrUrl('https://iamone-jd.github.io/Parallax/') !== 'https://iamone-jd.github.io/Parallax/') {
  throw new Error('sanitizeQrUrl debería aceptar https://');
}
for (const bad of ['javascript:alert(1)', 'data:text/html,<svg>', 'file:///etc/passwd']) {
  let rejected = false;
  try { sanitizeQrUrl(bad); } catch { rejected = true; }
  if (!rejected) throw new Error(`sanitizeQrUrl debería rechazar ${bad}`);
}
console.log('[PASS] 14. Defensa CSV Formula Injection (CWE-1236) y filtro de esquema QR validados');

// 15. Cabeceras OWASP en _headers, mínimo privilegio en CI y SECURITY.md
const headersTxt = fs.readFileSync(path.join(webRoot, '_headers'), 'utf8');
for (const h of [
  'X-Content-Type-Options: nosniff',
  'X-Frame-Options: DENY',
  'Referrer-Policy: no-referrer',
  'Cross-Origin-Opener-Policy: same-origin',
  'Permissions-Policy:',
  'microphone=()',
]) {
  if (!headersTxt.includes(h)) throw new Error(`Falta cabecera de seguridad (${h}) en web/_headers`);
}
const ciTxt = fs.readFileSync(path.join(root, '.github/workflows/ci-pages.yml'), 'utf8');
if (!ciTxt.includes('permissions: {}') || !ciTxt.includes('persist-credentials: false')) {
  throw new Error('ci-pages.yml debe mantener permissions: {} en raíz y persist-credentials: false');
}
const secDoc = fs.readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
if (!secDoc.includes('CWE-1236') || !secDoc.includes('Content-Security-Policy')) {
  throw new Error('SECURITY.md incompleto');
}
console.log('[PASS] 15. Cabeceras OWASP (_headers), mínimo privilegio CI y SECURITY.md validados');

// 16. Laboratorio Átomo 3D (web/labs/atom.js): elementos, capas y transiciones cuánticas
const atomMod = await import('../CABE_2R_UNC/web/labs/atom.js');
if (atomMod.ELEMENTS.length < 5) throw new Error('Se esperaban al menos 5 elementos en atom.js');
for (const el of atomMod.ELEMENTS) {
  const sum = el.shells.reduce((a, b) => a + b, 0);
  if (sum !== el.z) throw new Error(`Suma de electrones de capas != Z en ${el.symbol}`);
}
const balmer = atomMod.computeTransition(3, 2);
if (balmer.type !== 'emission' || Math.abs(balmer.deltaEv - 1.89) > 0.02 || Math.abs(balmer.wavelengthNm - 656) > 3) {
  throw new Error(`Transición Balmer H-alfa inesperada: ${JSON.stringify(balmer)}`);
}
const lyman = atomMod.computeTransition(2, 1);
if (lyman.type !== 'emission' || Math.abs(lyman.deltaEv - 10.2) > 0.02) {
  throw new Error(`Transición Lyman inesperada: ${JSON.stringify(lyman)}`);
}
const abs13 = atomMod.computeTransition(1, 3);
if (abs13.type !== 'absorption' || Math.abs(abs13.deltaEv - 12.09) > 0.02) {
  throw new Error(`Transición absorción 1->3 inesperada: ${JSON.stringify(abs13)}`);
}
console.log('[PASS] 16. web/labs/atom.js validado (5 elementos, capas y transiciones Balmer/Lyman)');

// 17. Laboratorio Red 3D (web/labs/network.js): Dijkstra, re-enrutamiento por fallo, partición y Red Neuronal
const netMod = await import('../CABE_2R_UNC/web/labs/network.js');
const gNodes = [
  { id: 0, x: 0, y: 0, z: 0, failed: false },
  { id: 1, x: 1, y: 0, z: 0, failed: false },
  { id: 2, x: 1, y: 2, z: 0, failed: false },
  { id: 3, x: 2, y: 0, z: 0, failed: false },
];
const gEdges = [[0, 1], [1, 3], [0, 2], [2, 3]];
const r1 = netMod.dijkstraShortestPath(gNodes, gEdges, 0, 3);
if (!r1.reachable || r1.path.join(',') !== '0,1,3' || Math.abs(r1.totalDistance - 2) > 1e-6) {
  throw new Error(`Dijkstra ruta óptima inesperada: ${JSON.stringify(r1)}`);
}
// Simular fallo en nodo 1 -> debe re-enrutar por nodo 2
gNodes[1].failed = true;
const r2 = netMod.dijkstraShortestPath(gNodes, gEdges, 0, 3);
if (!r2.reachable || r2.path.join(',') !== '0,2,3') {
  throw new Error(`Dijkstra re-enrutamiento tras fallo falló: ${JSON.stringify(r2)}`);
}
// Simular fallo también en nodo 2 -> red particionada
gNodes[2].failed = true;
const r3 = netMod.dijkstraShortestPath(gNodes, gEdges, 0, 3);
if (r3.reachable || r3.path.length !== 0) {
  throw new Error(`Dijkstra debería reportar red particionada: ${JSON.stringify(r3)}`);
}
// Verificar propagación neuronal
const nnOut = netMod.forwardNeuralNet([0.8, 0.2, 0.9], [
  [{ w: [1, -1, 0.5], bias: 0 }, { w: [-0.5, 1, 1], bias: 0.2 }],
  [{ w: [1.2, -0.8], bias: -0.1 }, { w: [-0.7, 1.4], bias: 0.1 }],
]);
if (nnOut.length !== 3 || nnOut[2].length !== 2 || nnOut[2].some((v) => !(v > 0 && v < 1))) {
  throw new Error(`forwardNeuralNet inválido: ${JSON.stringify(nnOut)}`);
}
console.log('[PASS] 17. web/labs/network.js validado (Dijkstra, re-enrutamiento, partición y Red Neuronal)');

// 18. Parallax Rendering Engine: perfiles gráficos (LITE/BALANCED/ULTRA) y monitor GPU
const perfMod = await import('../CABE_2R_UNC/web/engine/performance.js');
if (!perfMod.GRAPHICS_PROFILES.LITE || !perfMod.GRAPHICS_PROFILES.BALANCED || !perfMod.GRAPHICS_PROFILES.ULTRA) {
  throw new Error('Faltan perfiles gráficos LITE/BALANCED/ULTRA');
}
if (perfMod.GRAPHICS_PROFILES.LITE.shadows || perfMod.GRAPHICS_PROFILES.LITE.bloom || perfMod.GRAPHICS_PROFILES.LITE.physicalGlass) {
  throw new Error('Perfil LITE no debe activar sombras, bloom ni vidrio physical');
}
const iphone8Profile = perfMod.detectRecommendedProfile({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7_16 like Mac OS X) AppleWebKit/605.1.15',
  hardwareConcurrency: 6,
});
if (iphone8Profile !== 'LITE') throw new Error(`iPhone 8 Plus / iOS 16 debe mapear a LITE, devolvió ${iphone8Profile}`);
const desktopProfile = perfMod.detectRecommendedProfile({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0',
  hardwareConcurrency: 12,
  deviceMemory: 16,
});
if (desktopProfile !== 'ULTRA') throw new Error(`Escritorio 12 hilos / 16 GB debe mapear a ULTRA, devolvió ${desktopProfile}`);
const pm = new perfMod.PerformanceMonitor(20);
pm.recordLoadTime(124.5);
for (const ms of [16.5, 16.7, 16.6, 17.0, 22.0, 16.6, 16.8, 16.5, 16.7, 16.9]) pm.recordFrame(ms);
pm.recordContextLoss();
const snap = pm.getSnapshot({ info: { render: { calls: 42, triangles: 3800 }, memory: { geometries: 28, textures: 8 } } });
if (snap.fps < 50 || snap.frameMsP95 < 17 || snap.drawCalls !== 42 || snap.contextLosses !== 1) {
  throw new Error(`Snapshot PerformanceMonitor inesperado: ${JSON.stringify(snap)}`);
}
console.log('[PASS] 18. Parallax Rendering Engine validado (LITE/BALANCED/ULTRA, detección iPhone 8 Plus y PerformanceMonitor)');

// 19. Simulador físico-lógico de red (L1-L3): cableado, puerto ocupado, ARP, MAC learning, VLAN, fallos y recuperación
const netStateMod = await import('../CABE_2R_UNC/web/labs/networking/networkState.js');
if (netStateMod.parseIpv4('192.168.10.10') === null || netStateMod.parseIpv4('999.1.1.1') !== null) {
  throw new Error('parseIpv4 falló validación básica');
}
if (!netStateMod.isValidSubnetMask('255.255.255.0') || netStateMod.isValidSubnetMask('255.0.255.0')) {
  throw new Error('isValidSubnetMask falló validación');
}
const ns = new netStateMod.NetworkSimulationState();
ns.installSwitch('sw1', { label: 'SW-CORE-01' });
ns.installWorkstation('pc1', { label: 'PC-LAB-01', ip: '192.168.10.10', mask: '255.255.255.0' });
ns.installWorkstation('pc2', { label: 'PC-LAB-02', ip: '192.168.10.20', mask: '255.255.255.0' });
const cab1 = ns.addCable({ label: 'Cat6a Cyan' });
const cab2 = ns.addCable({ label: 'Cat6a Amber' });
const cab3 = ns.addCable({ label: 'Cat6a Extra' });

// Ping sin cables debe fallar con LINK_DOWN (nunca éxito artificial)
if (ns.simulatePing('pc1', '192.168.10.20').code !== 'LINK_DOWN') {
  throw new Error('Ping sin cables debe fallar con LINK_DOWN');
}
// Conectar cables físicamente a puertos individuales
ns.connectCableEnd(cab1.id, 'endA', 'pc1:eth0');
ns.connectCableEnd(cab1.id, 'endB', 'sw1:eth1');
ns.connectCableEnd(cab2.id, 'endA', 'pc2:eth0');
ns.connectCableEnd(cab2.id, 'endB', 'sw1:eth2');
if (!ns.ports.get('pc1:eth0').linkUp || !ns.ports.get('sw1:eth1').linkUp || !ns.ports.get('sw1:eth2').linkUp) {
  throw new Error('Los enlaces deberían subir tras conectar ambos extremos');
}
// Puerto ocupado debe rechazar un segundo conector
const occRes = ns.connectCableEnd(cab3.id, 'endA', 'sw1:eth1');
if (occRes.ok || occRes.code !== 'PORT_OCCUPIED') {
  throw new Error(`Puerto ocupado debe devolver PORT_OCCUPIED: ${JSON.stringify(occRes)}`);
}
// Primer Ping: debe ejecutar ARP + aprendizaje MAC + ICMP Echo Request/Reply
const ping1 = ns.simulatePing('pc1', '192.168.10.20');
if (!ping1.ok || !ping1.usedArp || ping1.steps.length < 8) {
  throw new Error(`Primer ping debería resolver ARP y completar 8 saltos: ${JSON.stringify(ping1)}`);
}
if (Object.keys(ns.devices.get('sw1').macTable).length !== 2) {
  throw new Error('El switch debe aprender las 2 direcciones MAC tras el tráfico');
}
// Segundo Ping: ARP en caché
const ping2 = ns.simulatePing('pc1', '192.168.10.20');
if (!ping2.ok || ping2.usedArp || ping2.steps.length !== 4) {
  throw new Error(`Segundo ping debe usar caché ARP (4 saltos): ${JSON.stringify(ping2)}`);
}
// Fallo de subred
ns.configureHostIp('pc2', '192.168.99.20', '255.255.255.0');
if (ns.simulatePing('pc1', '192.168.99.20').code !== 'SUBNET_MISMATCH') {
  throw new Error('Ping a otra subred sin router debe devolver SUBNET_MISMATCH');
}
// Fallo de IP duplicada
ns.configureHostIp('pc2', '192.168.10.10', '255.255.255.0');
if (ns.simulatePing('pc1', '192.168.10.10').code !== 'IP_CONFLICT') {
  throw new Error('IP duplicada debe devolver IP_CONFLICT');
}
ns.configureHostIp('pc2', '192.168.10.20', '255.255.255.0');
// Fallo de VLAN incompatible
ns.setPortVlan('sw1:eth2', 10);
if (ns.simulatePing('pc1', '192.168.10.20').code !== 'VLAN_MISMATCH') {
  throw new Error('VLAN incompatible debe devolver VLAN_MISMATCH');
}
ns.setPortVlan('sw1:eth2', 1);
// Fallo de puerto deshabilitado
ns.setPortAdmin('sw1:eth1', false);
if (ns.simulatePing('pc1', '192.168.10.20').code !== 'PORT_ADMIN_DOWN') {
  throw new Error('Puerto deshabilitado debe devolver PORT_ADMIN_DOWN');
}
ns.setPortAdmin('sw1:eth1', true);
// Fallo de switch apagado
ns.setDevicePower('sw1', false);
if (ns.simulatePing('pc1', '192.168.10.20').code !== 'DEVICE_OFF') {
  throw new Error('Switch apagado debe devolver DEVICE_OFF');
}
ns.setDevicePower('sw1', true);
// Desconectar cable, verificar pérdida de enlace y reconectar en otro puerto del switch
ns.disconnectCableEnd(cab1.id, 'endB');
if (ns.ports.get('pc1:eth0').linkUp || ns.simulatePing('pc1', '192.168.10.20').code !== 'LINK_DOWN') {
  throw new Error('Desconectar cable debe tumbar el enlace y devolver LINK_DOWN');
}
ns.connectCableEnd(cab1.id, 'endB', 'sw1:eth3');
if (!ns.simulatePing('pc1', '192.168.10.20').ok) {
  throw new Error('Reconectar el cable en sw1:eth3 debe recuperar conectividad');
}
// Undo/Redo + serialización
const snapJson = ns.serialize();
ns.undo();
if (ns.ports.get('sw1:eth3').occupiedBy !== null) throw new Error('undo() debería revertir la conexión en sw1:eth3');
ns.redo();
if (ns.ports.get('sw1:eth3').occupiedBy === null) throw new Error('redo() debería restaurar la conexión en sw1:eth3');
if (snapJson.schema !== 'parallax.network.v2' || snapJson.devices.length !== 3) {
  throw new Error('serialize() devolvió esquema inesperado');
}
console.log('[PASS] 19. web/labs/networking/networkState.js validado (L1-L3, ARP, MAC learning, VLAN, fallos y undo/redo)');

// 20. Integración ESM de módulos PBR (engine/*, devices.js, cables.js) y contrato de holo.html / network.js
await import('../CABE_2R_UNC/web/engine/environment.js');
await import('../CABE_2R_UNC/web/engine/lighting.js');
await import('../CABE_2R_UNC/web/engine/materials.js');
await import('../CABE_2R_UNC/web/labs/networking/devices.js');
await import('../CABE_2R_UNC/web/labs/networking/cables.js');
for (const tok of [
  'createLabEnvironment',
  'createMaterialLibrary',
  'createStudioLighting',
  'configureRenderer',
  'GRAPHICS_PROFILES',
  'PerformanceMonitor',
  'webglcontextlost',
  'applyGraphicsProfile',
  'onPointerDown',
]) {
  if (!holoHtml.includes(tok)) throw new Error(`Falta integración Fase 1/2 (${tok}) en holo.html`);
}
const netSrc = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/labs/network.js'), 'utf8');
for (const tok of [
  'NetworkSimulationState',
  'buildWorkbench3D',
  'buildSwitch3D',
  'buildWorkstation3D',
  'createCableSystem3D',
  'applyProfile',
  'onPointerDown',
  'onPointerMove',
  'onPointerUp',
]) {
  if (!netSrc.includes(tok)) throw new Error(`Falta integración Network Lab físico (${tok}) en network.js`);
}
console.log('[PASS] 20. Integración PBR (engine/*, networking/*, holo.html y network.js) validada sin errores ESM');

// 21. Sintaxis completa del módulo inline de holo.html + auditoría runtime de ciclo de vida GPU (0 fugas)
const holoModMatch = holoHtml.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!holoModMatch) throw new Error('No se encontró <script type="module"> en holo.html');
const holoModBody = holoModMatch[1].replace(/^\s*import\s+[\s\S]*?;\s*$/gm, '');
new vm.Script(holoModBody);

{
  let geoAlive = 0;
  let matAlive = 0;
  let texAlive = 0;
  const makeCanvas = () => {
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
      fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
      stroke() {}, arc() {}, fill() {}, fillText() {},
      createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
      putImageData() {},
    };
    return { width: 0, height: 0, getContext: () => ctx };
  };
  const makeEl = (tag) => (tag === 'canvas' ? makeCanvas() : {
    tagName: tag.toUpperCase(), className: '', textContent: '', value: '', type: '',
    min: '', max: '', step: '', placeholder: '', disabled: false, style: {}, children: [],
    setAttribute() {}, addEventListener() {}, removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { this.children.push(...cs); }, replaceChildren(...cs) { this.children = [...cs]; },
  });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {
    createElement: makeEl,
    createDocumentFragment: () => ({ children: [], appendChild(c) { this.children.push(c); return c; }, append(...cs) { this.children.push(...cs); } }),
  };
  globalThis.window = { devicePixelRatio: 2 };

  try {
    class Vec3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new Vec3(this.x, this.y, this.z); }
      add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
      addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
      negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
      normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
      lerp(v, a) { this.x += (v.x - this.x) * a; this.y += (v.y - this.y) * a; this.z += (v.z - this.z) * a; return this; }
      distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
      lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
      setScalar(s) { this.x = s; this.y = s; this.z = s; return this; }
      setFromMatrixPosition(m) { this.x = m.e[12]; this.y = m.e[13]; this.z = m.e[14]; return this; }
      applyMatrix4(m) { this.x += m.e[12]; this.y += m.e[13]; this.z += m.e[14]; return this; }
      applyQuaternion() { return this; }
    }
    class Mat4 {
      constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; this.e = this.elements; }
      copy(m) { this.elements = [...m.elements]; this.e = this.elements; return this; }
      clone() { return new Mat4().copy(this); }
      invert() { const m = new Mat4(); m.e[12] = -this.e[12]; m.e[13] = -this.e[13]; m.e[14] = -this.e[14]; return m; }
      premultiply(m) { this.e[12] += m.e[12]; this.e[13] += m.e[13]; this.e[14] += m.e[14]; return this; }
    }
    class Color { setHex() { return this; } setRGB() { return this; } multiplyScalar() { return this; } }
    class Geo {
      constructor() { geoAlive++; this._d = false; this.attributes = {}; }
      setAttribute(k, v) { this.attributes[k] = v; }
      setFromPoints() { return this; }
      setDrawRange() {}
      dispose() { if (!this._d) { this._d = true; geoAlive--; } }
    }
    class Mat {
      constructor(o = {}) { matAlive++; this._d = false; Object.assign(this, o); this.color = new Color(); this.emissive = new Color(); }
      dispose() { if (!this._d) { this._d = true; matAlive--; } }
    }
    class Tex {
      constructor() { texAlive++; this._d = false; this.repeat = { set() {} }; }
      dispose() { if (!this._d) { this._d = true; texAlive--; } }
    }
    class Obj3D {
      constructor() { this.children = []; this.position = new Vec3(); this.rotation = new Vec3(); this.scale = new Vec3(1, 1, 1); this.userData = {}; this.visible = true; this.parent = null; this.matrix = new Mat4(); this.matrixWorld = new Mat4(); }
      add(...os) { for (const o of os) { o.parent = this; this.children.push(o); } }
      remove(...os) { for (const o of os) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } } }
      lookAt() {}
      updateMatrix() {}
      updateWorldMatrix() {
        let x = this.position.x, y = this.position.y, z = this.position.z, p = this.parent;
        while (p) { x += p.position.x; y += p.position.y; z += p.position.z; p = p.parent; }
        this.matrixWorld.e[12] = x; this.matrixWorld.e[13] = y; this.matrixWorld.e[14] = z;
      }
    }
    class Mesh extends Obj3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
    class InstMesh extends Mesh {
      constructor(g, m, count) { super(g, m); this.count = count; this.instanceMatrix = { needsUpdate: false }; this.instanceColor = { needsUpdate: false }; }
      setMatrixAt() {}
      setColorAt() {}
      dispose() {}
    }
    const THREE_MOCK = {
      SRGBColorSpace: 'srgb', ACESFilmicToneMapping: 4, PCFSoftShadowMap: 2, RepeatWrapping: 1000, DoubleSide: 2, BackSide: 1, AdditiveBlending: 2,
      Vector3: Vec3, Matrix4: Mat4, Quaternion: class { setFromRotationMatrix() {} }, Color,
      Ray: class { constructor() { this.origin = new Vec3(); this.direction = new Vec3(0, -1, 0); } copy() { return this; } applyMatrix4() { return this; } intersectPlane(_p, out) { out.set(0.16, 0.054, -0.06); return out; } },
      Plane: class {}, Object3D: Obj3D, Group: Obj3D, Scene: Obj3D, Mesh, Line: Mesh, LineSegments: Mesh, Points: Mesh, InstancedMesh: InstMesh,
      BufferGeometry: Geo, BoxGeometry: Geo, CylinderGeometry: Geo, ConeGeometry: Geo, PlaneGeometry: Geo, RingGeometry: Geo,
      SphereGeometry: Geo, TorusGeometry: Geo, EdgesGeometry: Geo, TubeGeometry: Geo,
      BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; } },
      MeshStandardMaterial: Mat, MeshPhysicalMaterial: Mat, MeshBasicMaterial: Mat, LineBasicMaterial: Mat, ShaderMaterial: Mat, CanvasTexture: Tex,
      CatmullRomCurve3: class { constructor(pts) { this.pts = pts; } getPoint(u) { return this.pts[Math.min(this.pts.length - 1, Math.floor(u * this.pts.length))].clone(); } },
      HemisphereLight: class extends Obj3D { constructor() { super(); this.intensity = 1; } },
      DirectionalLight: class extends Obj3D { constructor() { super(); this.intensity = 1; this.shadow = { mapSize: { x: 512, set(a) { this.x = a; } }, camera: {}, map: null }; } },
      PMREMGenerator: class { compileEquirectangularShader() {} fromScene() { texAlive++; return { texture: {}, dispose() { texAlive--; } }; } dispose() {} },
    };

    const envMod = await import('../CABE_2R_UNC/web/engine/environment.js');
    const lightMod = await import('../CABE_2R_UNC/web/engine/lighting.js');
    const matMod = await import('../CABE_2R_UNC/web/engine/materials.js');
    const robotMod = await import('../CABE_2R_UNC/web/labs/robotics/robotModel.js');
    const wbSessionMod = await import('../CABE_2R_UNC/web/workbench/session.js');
    const wbInspMod = await import('../CABE_2R_UNC/web/workbench/inspector.js');

    const rMock = { shadowMap: {}, setPixelRatio() {}, getPixelRatio: () => 1 };
    const sMock = new THREE_MOCK.Scene();
    const pBal = perfMod.getProfileConfig('BALANCED');
    const pLite = perfMod.getProfileConfig('LITE');
    const pUltra = perfMod.getProfileConfig('ULTRA');

    lightMod.configureRenderer(THREE_MOCK, rMock, pBal);
    const env = envMod.createLabEnvironment(THREE_MOCK, rMock);
    const lights = lightMod.createStudioLighting(THREE_MOCK, sMock, pBal);
    let mats = matMod.createMaterialLibrary(THREE_MOCK, pBal);
    const baseGeo = geoAlive;
    const baseMat = matAlive;
    const baseTex = texAlive;

    for (let cycle = 1; cycle <= 2; cycle++) {
      const lab = netMod.createNetworkLab(THREE_MOCK, { mats, profile: pBal });
      lab.init();
      lab.mount();
      lab.renderControls(makeEl('div'));
      lab.update(0.016, 1.0);
      for (const prof of [pLite, pUltra, pBal]) {
        const nextMats = matMod.createMaterialLibrary(THREE_MOCK, prof);
        lab.applyProfile(prof, nextMats);
        mats.dispose();
        mats = nextMats;
        lab.update(0.016, 2.0);
      }
      lab.onGrab(-2, -11.5, true);
      lab.onGrab(16, 6.5, true);
      lab.onGrab(16, 6.5, false);
      lab.onPeaceGesture();
      // Probar ciclo Workbench completo (aislamiento, separación de tapa, inspector y cancelación al salir)
      const wbSess = new wbSessionMod.WorkbenchSession();
      const wbAdapt = lab.getWorkbenchAdapter();
      wbAdapt.bindSession(wbSess);
      wbSess.attachAdapter('network', wbAdapt);
      const wbInsp = wbInspMod.createWorkbenchInspector(makeEl('div'), wbSess, {
        renderLabShortcuts: wbAdapt.renderWorkbenchShortcuts,
      });
      wbSess.setInspectionFactor('sw1.cover', 1.0);
      wbSess.isolatePart('sw1.pcb');
      lab.update(0.05, 2.5);
      // Simular cambio de laboratorio en medio de un arrastre activo
      lab.onGrab(-2, -11.5, true);
      wbInsp.dispose();
      wbSess.dispose();
      lab.update(0.25, 3.0);
      lab.reset();
      lab.dispose();
      if (geoAlive !== baseGeo || matAlive !== baseMat || texAlive !== baseTex) {
        throw new Error(`Fuga GPU en Network Lab ciclo ${cycle}: geo=${geoAlive - baseGeo}, mat=${matAlive - baseMat}, tex=${texAlive - baseTex}`);
      }

      // Ciclo paralelo completo de Atomic Lab (Fase 3): densidad GLSL, núcleo instanciado, fotones, perfiles y dispose
      const atomLab = atomMod.createAtomLab(THREE_MOCK, { mats, profile: pBal });
      atomLab.init();
      atomLab.mount();
      atomLab.renderControls(makeEl('div'));
      atomLab.update(0.016, 1.0);
      atomLab.applyProfile(pLite);
      atomLab.applyProfile(pUltra);
      atomLab.applyProfile(pBal);
      atomLab.onGrab(36, 9, true);
      atomLab.onGrab(36, 9, false);
      atomLab.onPeaceGesture();
      const atomWbSess = new wbSessionMod.WorkbenchSession();
      const atomWbAdapt = atomLab.getWorkbenchAdapter();
      atomWbAdapt.bindSession(atomWbSess);
      atomWbSess.attachAdapter('atom', atomWbAdapt);
      const atomWbInsp = wbInspMod.createWorkbenchInspector(makeEl('div'), atomWbSess, {
        renderLabShortcuts: atomWbAdapt.renderWorkbenchShortcuts,
      });
      atomWbSess.setInspectionFactor('atom.cloud', 1.0);
      atomWbSess.isolatePart('atom.protons');
      atomWbSess.commitCommand({ type: 'change_electrons', delta: -1 });
      atomWbSess.undo();
      atomLab.update(0.2, 2.0);
      atomWbInsp.dispose();
      atomWbSess.dispose();
      atomLab.reset();
      atomLab.dispose();
      if (geoAlive !== baseGeo || matAlive !== baseMat || texAlive !== baseTex) {
        throw new Error(`Fuga GPU en Atomic Lab ciclo ${cycle}: geo=${geoAlive - baseGeo}, mat=${matAlive - baseMat}, tex=${texAlive - baseTex}`);
      }

      // Ciclo completo de Robotics Lab Industrial PBR + Workbench (Fase 4 + Entrega 2): perfiles, aislamiento, vista explosionada y dispose
      const rob = robotMod.createIndustrialRobot2R(THREE_MOCK, { mats, profile: pBal });
      rob.applyLengths(24, 16);
      rob.setToolMode('stylus');
      rob.setToolMode('gripper');
      rob.setGripperClosed(true);
      rob.setExplode(0.8);
      rob.applyWorkbenchVisuals({
        isolatedIds: new Set(['robot.joint2', 'robot.j2_cover']),
        inspectionFactors: { 'robot.link1': 1.0, 'robot.j2_cover': 0.8 },
        installedMap: { 'robot.j1_cover': true, 'robot.j2_cover': false, 'robot.gripper': true },
      });
      rob.updateVisuals(0.016, {
        tipX: 20,
        tipY: 20,
        vel: { vx: 12, vy: -8, speed: 14.4 },
        colliding: true,
        nearSingularity: false,
        limited: false,
        payloads: [{ id: 'Al-01', x: 14, y: 16, dropX: 30, dropY: 6, placed: false, colorHex: 0x00e5ff }],
        heldPayloadId: 'Al-01',
        obstacle: { id: 'obs-1', x: 22, y: 14, enabled: true },
      });
      rob.applyProfile(pLite, mats);
      rob.dispose();
      if (geoAlive !== baseGeo || matAlive !== baseMat || texAlive !== baseTex) {
        throw new Error(`Fuga GPU en Robotics Lab ciclo ${cycle}: geo=${geoAlive - baseGeo}, mat=${matAlive - baseMat}, tex=${texAlive - baseTex}`);
      }
    }
    mats.dispose();
    lights.dispose();
    env.dispose();
    if (geoAlive !== 0 || matAlive !== 0 || texAlive !== 0) {
      throw new Error(`Recursos residuales tras dispose total: geo=${geoAlive}, mat=${matAlive}, tex=${texAlive}`);
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
}
console.log('[PASS] 21. Sintaxis módulo holo.html y auditoría runtime de ciclo de vida GPU validados (0 fugas geo/mat/tex)');

// 22. Módulo Optical See-Through (web/ost/optics.js) y Salón de Clases + IMU (web/ost/classroom.js)
const ostOpt = await import('../CABE_2R_UNC/web/ost/optics.js');
const ostClass = await import('../CABE_2R_UNC/web/ost/classroom.js');
for (const key of ['off', 'oled_128x64', 'lcd_160x160', 'ips_240x240', 'micro_oled_720p']) {
  if (!ostOpt.OST_PRESETS[key]) throw new Error(`Falta preset OST ${key}`);
}
const cfgIps = ostOpt.createOstConfig({ presetId: 'ips_240x240' });
if (!cfgIps.active || !cfgIps.mirrorX || !cfgIps.blackBg) {
  throw new Error(`Preset IPS 240x240 debe activar mirrorX y fondo OLED negro: ${JSON.stringify(cfgIps)}`);
}
const mockCanvasStyle = { style: { transform: '', filter: '' } };
const mockSceneBg = { background: { hex: 0x0B0D10 } };
ostOpt.applyOstVisuals(mockCanvasStyle, mockSceneBg, { Color: class { constructor(h) { this.hex = h; } } }, cfgIps);
if (!mockCanvasStyle.style.transform.includes('scale(-1, 1)') || mockSceneBg.background.hex !== 0x000000) {
  throw new Error('applyOstVisuals debe espejar horizontalmente y fijar fondo #000000');
}
const zFront = ostClass.computeZoneCameraPose([0, 0, 0], 1, 'front');
const zBack = ostClass.computeZoneCameraPose([0, 0, 0], 1, 'back');
if (!(zFront.pos[2] > 0 && zBack.pos[2] < 0)) {
  throw new Error('Las zonas B1 Frente y Atrás deben oponerse en el eje Z');
}
const imuF = new ostClass.ImuOrientationFilter(0.5);
imuF.update({ yaw: 170, pitch: 0, roll: 0, tof_mm: 400 });
const pWrap = imuF.update({ yaw: -170, pitch: 0, roll: 0, tof_mm: 400 });
if (Math.abs(pWrap.yawDeg - 180) > 1e-3 && Math.abs(pWrap.yawDeg + 180) > 1e-3) {
  throw new Error(`ImuOrientationFilter no manejó correctamente el cruce ±180°: ${JSON.stringify(pWrap)}`);
}
for (const tok of ['OST_PRESETS', 'applyOstVisuals', 'CLASSROOM_ZONES', 'ImuOrientationFilter', 'createClassroomClient', 'ost-reticle']) {
  if (!holoHtml.includes(tok)) throw new Error(`Falta integración OST/Aula (${tok}) en holo.html`);
}
console.log('[PASS] 22. web/ost/optics.js y web/ost/classroom.js validados (Beam Splitter 45°, B1 4 zonas, IMU ±180°)');

// 23. Estación Maestra Python (station/server.py, protocol.py, hand_bridge.py y clientes ESP32-S3/Pi)
execFileSync('python3', [path.join(root, 'tests/test_station.py')], { stdio: 'inherit' });
if (!fs.existsSync(path.join(root, 'hardware/ost_glasses/esp32_s3_client/parallax_ost_esp32s3.ino'))) {
  throw new Error('Falta cliente de referencia ESP32-S3');
}
console.log('[PASS] 23. Estación Maestra Python LAN/UDP, simulador IMU y clientes ESP32-S3/Pi Zero 2 W validados');

// 24. Fase 3 Atomic Lab: datos IUPAC/NIST, iones, isótopos, constructor Z y espectroscopía honesta
const atomicModel = await import('../CABE_2R_UNC/web/labs/atomic/atomicModel.js');
const atomicSpec = await import('../CABE_2R_UNC/web/labs/atomic/spectroscopy.js');
if (atomicModel.ATOMIC_ELEMENTS.length < 9) throw new Error('Se esperaban 9 elementos IUPAC/NIST en atomicModel.js');
const scCfg = atomicModel.buildElectronConfiguration(21);
if (!scCfg.notation.includes('3d¹') || !scCfg.notation.includes('4s²')) {
  throw new Error(`Configuración de Escandio inesperada: ${scCfg.notation}`);
}
const aState = new atomicModel.AtomicSystemState('H');
const hSum = aState.getSummary();
if (hSum.symbol !== 'H' || hSum.charge !== 0 || !hSum.isHydrogenic || hSum.massNumber !== 1) {
  throw new Error(`Estado inicial H inesperado: ${JSON.stringify(hSum)}`);
}
// Espectroscopía analítica exacta para Hidrógeno: Lyman (UV), Balmer H-alfa (656.3 nm Visible), Paschen (IR)
const hSpec = atomicSpec.getAvailableSpectralLines(hSum);
const lymanLine = hSpec.lines.find((l) => l.series === 'Lyman');
const balmerAlpha = hSpec.lines.find((l) => l.series === 'Balmer' && l.nFrom === 3 && l.nTo === 2);
const paschenLine = hSpec.lines.find((l) => l.series === 'Paschen');
if (!lymanLine || lymanLine.region !== 'UV') throw new Error('Lyman debe clasificarse como UV');
if (!balmerAlpha || balmerAlpha.region !== 'Visible' || Math.abs(balmerAlpha.wavelengthNm - 656.3) > 0.5) {
  throw new Error(`Balmer H-alfa inexacta: ${JSON.stringify(balmerAlpha)}`);
}
if (!paschenLine || paschenLine.region !== 'IR') throw new Error('Paschen debe clasificarse como IR');

// Ionización (H -> H+): sin electrones ligados -> 0 líneas espectrales
aState.changeElectrons(-1);
const hPlus = aState.getSummary();
if (hPlus.charge !== 1 || hPlus.lastChangeKind !== 'IONIZATION' || atomicSpec.getAvailableSpectralLines(hPlus).lines.length !== 0) {
  throw new Error(`Ion H+ inválido: ${JSON.stringify(hPlus)}`);
}
aState.reconstructInitial();
if (!aState.getSummary().comparison.matchesInitial) throw new Error('reconstructInitial() debe igualar el estado inicial');

// Cambio de isótopo (¹H -> ²H Deuterio)
aState.changeNeutrons(1);
const deut = aState.getSummary();
if (deut.massNumber !== 2 || deut.lastChangeKind !== 'ISOTOPE_CHANGE' || !deut.isotopeLabel.includes('Deuterio')) {
  throw new Error(`Isótopo Deuterio inesperado: ${JSON.stringify(deut)}`);
}
// Constructor de protones + líneas NIST tabuladas para átomo multielectrónico (Na doblete D 589 nm)
aState.selectElement('Na');
const naSpec = atomicSpec.getAvailableSpectralLines(aState.getSummary());
if (!naSpec.modelLabel.includes('NIST') || !naSpec.lines.some((l) => Math.abs(l.wavelengthNm - 589.0) < 0.2 && l.region === 'Visible')) {
  throw new Error(`Sodio multielectrónico debe usar líneas NIST tabuladas (589.0 nm): ${JSON.stringify(naSpec)}`);
}
aState.undo();
aState.redo();
if (aState.serialize().schema !== 'parallax.atomic.v2') throw new Error('Esquema serialize() atómico inválido');
console.log('[PASS] 24. Atomic Lab modelo IUPAC/NIST, iones, isótopos y espectroscopía (UV/Visible/IR) validados');

// 25. Fase 3 Densidad Electrónica y Funciones de Onda (1s, 2s, 2p, 3d): nodos radiales, fase y muestreo |ψ|²
const densityMod = await import('../CABE_2R_UNC/web/labs/atomic/electronDensity.js');
// Nodo radial 2s: signo cambia de + (r < 2) a - (r > 2)
if (!(densityMod.evaluateOrbitalPsi('2s', 0, 0.5, 0) > 0 && densityMod.evaluateOrbitalPsi('2s', 0, 3.5, 0) < 0)) {
  throw new Error('Orbital 2s debe presentar cambio de signo en el nodo radial r=2');
}
// Lóbulos 2p_z: signos opuestos arriba/abajo
if (!(densityMod.evaluateOrbitalPsi('2p_z', 0, 2.0, 0) > 0 && densityMod.evaluateOrbitalPsi('2p_z', 0, -2.0, 0) < 0)) {
  throw new Error('Orbital 2p_z debe tener fases opuestas + / -');
}
// 3d_z2: lóbulos polares positivos y anillo ecuatorial negativo
if (!(densityMod.evaluateOrbitalPsi('3d_z2', 0, 4.0, 0) > 0 && densityMod.evaluateOrbitalPsi('3d_z2', 4.0, 0, 0) < 0)) {
  throw new Error('Orbital 3d_z2 debe tener lóbulos polares (+) y anillo ecuatorial (-)');
}
for (const orbId of ['1s', '2s', '2p_z', '3d_z2', '3d_xz']) {
  const smp = densityMod.sampleOrbitalDensity(orbId, 320, 42);
  if (smp.count < 250) throw new Error(`Muestreo insuficiente en orbital ${orbId}: ${smp.count}`);
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < smp.count; i++) {
    if (!Number.isFinite(smp.positions[i * 3]) || !Number.isFinite(smp.densities[i])) {
      throw new Error(`NaN/Inf en muestreo del orbital ${orbId}`);
    }
    if (smp.phases[i] > 0) hasPos = true;
    if (smp.phases[i] < 0) hasNeg = true;
  }
  if (orbId !== '1s' && (!hasPos || !hasNeg)) {
    throw new Error(`Orbital ${orbId} debe contener muestras de ambas fases (+/-)`);
  }
}
console.log('[PASS] 25. Funciones de onda reales (1s/2s/2p/3d), nodos radiales, fase ψ y muestreo |ψ|² validados');

// 26. Fase 4 Robotics Lab: Jacobiano 2R, singularidades, velocidad lineal, límites, colisiones y Pick & Place
const kinAdv = await import('../CABE_2R_UNC/web/labs/robotics/kinematicsAdv.js');
const jacOpt = kinAdv.computeJacobian2R(0, 90, 20, 20);
if (Math.abs(jacOpt.det - 400) > 1e-4 || Math.abs(jacOpt.manipulability - 1) > 1e-4 || jacOpt.nearSingularity) {
  throw new Error(`Jacobiano en (0°, 90°) inexacto: ${JSON.stringify(jacOpt)}`);
}
const jacSing = kinAdv.computeJacobian2R(25, 0, 20, 20);
if (Math.abs(jacSing.det) > 1e-4 || !jacSing.nearSingularity) {
  throw new Error(`Singularidad extendida no detectada: ${JSON.stringify(jacSing)}`);
}
const vTip = kinAdv.computeEndEffectorVelocity(jacOpt, 90, 0);
const expectedV = 20 * (Math.PI / 2);
if (Math.abs(vTip.vx + expectedV) > 0.05 || Math.abs(vTip.vy - expectedV) > 0.05) {
  throw new Error(`Velocidad lineal J·ω inexacta: ${JSON.stringify(vTip)}`);
}
const limRes = kinAdv.clampJointAngles(175, -170, kinAdv.DEFAULT_JOINT_LIMITS);
if (!limRes.limited || limRes.a !== 150 || limRes.b !== -155) {
  throw new Error(`Límites articulares fallaron: ${JSON.stringify(limRes)}`);
}
const mot = new kinAdv.JointMotionController(0, 0);
for (let i = 0; i < 60; i++) mot.step(45, 90, 0.02);
if (Math.abs(mot.aDeg - 45) > 0.5 || Math.abs(mot.bDeg - 90) > 0.5) {
  throw new Error(`JointMotionController no convergió suavemente: a=${mot.aDeg}, b=${mot.bDeg}`);
}
// Colisión geométrica: brazo extendido sobre eje X (0°, 0°) atraviesa obstáculo en (25, 0)
const colHit = kinAdv.checkArmCollisions(0, 0, 20, 20, [{ id: 'obs-1', x: 25, y: 0, radiusCm: 2.5, enabled: true }]);
if (!colHit.colliding || colHit.hits[0].link !== 'link2') {
  throw new Error(`Detección de colisión esperada en link2: ${JSON.stringify(colHit)}`);
}
const colClear = kinAdv.checkArmCollisions(0, 90, 20, 20, [{ id: 'obs-1', x: 5, y: 20, radiusCm: 2.0, enabled: true }]);
if (colClear.colliding) throw new Error('No debería haber colisión con obstáculo alejado');

// Pick & Place manual y ciclo automático completo
const pp = new kinAdv.PickAndPlaceExperiment();
const g1 = pp.toggleManualGrip(14, 16, true);
if (g1.action !== 'grasped' || pp.heldPayloadId !== 'Al-01') throw new Error('Agarre manual de Al-01 falló');
pp.update(0.05, 30, 6);
const r1p = pp.toggleManualGrip(30, 6, false);
if (r1p.action !== 'released' || pp.completedCount !== 1) throw new Error('Colocación manual de Al-01 falló');

pp.resetPayloads();
pp.startAutoCycle();
let curX = 20;
let curY = 20;
for (let step = 0; step < 120 && pp.active; step++) {
  const cmd = pp.update(0.1, curX, curY);
  if (cmd) { curX = cmd.targetX; curY = cmd.targetY; }
}
if (pp.phase !== 'DONE' || pp.completedCount !== 2) {
  throw new Error(`Ciclo automático Pick & Place incompleto: phase=${pp.phase}, placed=${pp.completedCount}`);
}
console.log('[PASS] 26. Robotics Lab cinemática diferencial (Jacobiano, límites, colisiones y Pick & Place) validados');

// 27. Integración Robotics Lab PBR en holo.html
for (const tok of [
  'createIndustrialRobot2R',
  'solveIKWithLimits',
  'computeJacobian2R',
  'computeEndEffectorVelocity',
  'checkArmCollisions',
  'JointMotionController',
  'PickAndPlaceExperiment',
  's-robot-explode',
  'btn-pickplace',
  'btn-grip',
]) {
  if (!holoHtml.includes(tok)) throw new Error(`Falta integración Fase 4 Robotics (${tok}) en holo.html`);
}
console.log('[PASS] 27. Integración Robotics Lab industrial PBR en holo.html validada');

// 28. Parallax Workbench core: AssemblyRegistry (jerarquía, ciclos, pose desde home, requisitos) e InputController
const wbAsmMod = await import('../CABE_2R_UNC/web/workbench/assembly.js');
const wbInpMod = await import('../CABE_2R_UNC/web/workbench/input.js');
const asm = new wbAsmMod.AssemblyRegistry();
asm.setDescriptors([
  { id: 'sw1', parentId: null, label: 'Switch', kind: 'switch' },
  {
    id: 'sw1.cover',
    parentId: 'sw1',
    label: 'Tapa',
    kind: 'cover',
    home: { positionM: [0, 0.044, 0], quaternion: [0, 0, 0, 1] },
    inspectionOffsetM: [0, 0.095, 0],
    requires: ['power_off'],
    separableVisual: true,
    removableFunctional: true,
  },
]);
// Cero deriva: calcular 50 veces desde home da exactamente el mismo valor
const covDesc = asm.get('sw1.cover');
for (let k = 0; k < 50; k++) {
  const pos = wbAsmMod.computeInspectionPosition(covDesc, 1.0);
  if (Math.abs(pos[1] - 0.139) > 1e-9) throw new Error(`Deriva detectada en computeInspectionPosition: ${pos}`);
}
// Validar rechazo de ciclo jerárquico y padre inexistente
let cycleRejected = false;
try {
  asm.setDescriptors([
    { id: 'a', parentId: 'b' },
    { id: 'b', parentId: 'a' },
  ]);
} catch { cycleRejected = true; }
if (!cycleRejected) throw new Error('AssemblyRegistry debe rechazar ciclos jerárquicos');
// Validar power_off
if (wbAsmMod.validatePartRequirements(covDesc, { powerOn: true }).code !== 'REQUIRES_POWER_OFF') {
  throw new Error('validatePartRequirements debe exigir power_off cuando el equipo está encendido');
}
if (!wbAsmMod.validatePartRequirements(covDesc, { powerOn: false }).ok) {
  throw new Error('validatePartRequirements debe permitir desmontaje cuando el equipo está apagado');
}
// InputController: begin -> update -> cancel
let cancelledReason = null;
const inpCtrl = new wbInpMod.WorkbenchInputController({ onCancel: (c) => { cancelledReason = c.reason; } });
inpCtrl.begin('grab', 'pointer', 'cable-1');
if (!inpCtrl.isBusy()) throw new Error('InputController debería estar ocupado tras begin()');
inpCtrl.cancel('escape');
if (inpCtrl.isBusy() || cancelledReason !== 'escape') throw new Error('InputController cancel(escape) falló');
console.log('[PASS] 28. web/workbench/{assembly,input}.js validados (jerarquía, 0 deriva, power_off y cancelación)');

// 29. Entrega 1 Workbench sobre Network Lab: inspección de tapa sin cortar tráfico vs desconexión P02 + deshacer + matriz de fallos
const wbSessMod2 = await import('../CABE_2R_UNC/web/workbench/session.js');
{
  const makeCanvas = () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {}, fillText() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) });
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: (t) => (t === 'canvas' ? makeCanvas() : { style: {}, children: [], setAttribute() {}, appendChild() {}, append() {}, replaceChildren() {} }), createDocumentFragment: () => ({ appendChild() {}, append() {} }) };
  try {
    class V3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } clone() { return new V3(this.x, this.y, this.z); } add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; } addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; } negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; } normalize() { return this; } lerp() { return this; } distanceTo() { return 0.1; } setScalar() { return this; } setFromMatrixPosition(m) { this.x = m.e[12]; this.y = m.e[13]; this.z = m.e[14]; return this; } applyMatrix4() { return this; } applyQuaternion() { return this; } }
    class M4 { constructor() { this.e = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; } copy(m) { this.e = [...m.e]; return this; } clone() { return new M4().copy(this); } invert() { return new M4(); } premultiply() { return this; } }
    class Col { setHex() { return this; } }
    class G { constructor() { this.attributes = {}; } setAttribute(k, v) { this.attributes[k] = v; } setFromPoints() { return this; } setDrawRange() {} dispose() {} }
    class M { constructor(o = {}) { Object.assign(this, o); this.color = new Col(); this.emissive = new Col(); } dispose() {} }
    class T { constructor() { this.repeat = { set() {} }; } dispose() {} }
    class O { constructor() { this.children = []; this.position = new V3(); this.rotation = new V3(); this.scale = new V3(1, 1, 1); this.userData = {}; this.visible = true; this.parent = null; this.matrixWorld = new M4(); } add(...os) { for (const o of os) { o.parent = this; this.children.push(o); } } remove(...os) { for (const o of os) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } } lookAt() {} updateWorldMatrix() { let x = this.position.x, y = this.position.y, z = this.position.z, p = this.parent; while (p) { x += p.position.x; y += p.position.y; z += p.position.z; p = p.parent; } this.matrixWorld.e[12] = x; this.matrixWorld.e[13] = y; this.matrixWorld.e[14] = z; } }
    class Ms extends O { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
    const TM = { SRGBColorSpace: 'srgb', RepeatWrapping: 1000, DoubleSide: 2, Vector3: V3, Matrix4: M4, Quaternion: class { setFromRotationMatrix() {} }, Color: Col, Ray: class {}, Plane: class {}, Object3D: O, Group: O, Scene: O, Mesh: Ms, Line: Ms, LineSegments: Ms, BufferGeometry: G, BoxGeometry: G, CylinderGeometry: G, PlaneGeometry: G, RingGeometry: G, SphereGeometry: G, TorusGeometry: G, EdgesGeometry: G, TubeGeometry: G, BufferAttribute: class {}, MeshStandardMaterial: M, MeshPhysicalMaterial: M, MeshBasicMaterial: M, LineBasicMaterial: M, CanvasTexture: T, CatmullRomCurve3: class { constructor(p) { this.p = p; } getPoint() { return new V3(); } } };

    const lab = netMod.createNetworkLab(TM);
    const adapter = lab.getWorkbenchAdapter();
    const session = new wbSessMod2.WorkbenchSession();
    adapter.bindSession(session);
    session.attachAdapter('network', adapter);

    // 1. Pre-cablear banco y verificar identificación de estación conectada en P01 (sw1:eth1)
    const loadRes = session.commitCommand({ type: 'load_bench', prewired: true });
    if (!loadRes.ok) throw new Error('Pre-cableado Workbench falló');
    session.selectPart('sw1:eth1');
    const p1Details = session.inspectSelected();
    const peerProp = p1Details.properties.find(([k]) => k.includes('Estación'));
    if (!peerProp || !peerProp[1].includes('PC-LAB-01')) {
      throw new Error(`Inspección de sw1:eth1 debe mostrar PC-LAB-01 conectada: ${JSON.stringify(p1Details.properties)}`);
    }

    // 2. Iniciar Packet Journey y separar visualmente la tapa del switch SIN cortar el tráfico
    const pingOk1 = session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' });
    if (!pingOk1.ok || !adapter.getJourneyState().playing) {
      throw new Error(`Ping inicial debería iniciar Packet Journey: ${JSON.stringify(pingOk1)}`);
    }
    const undoDepthBeforeInspect = session.undoStack.length;
    session.setInspectionFactor('sw1.cover', 1.0);
    lab.update(0.05, 1.0);
    if (!adapter.getJourneyState().playing) {
      throw new Error('Separar visualmente la tapa NO debe interrumpir Packet Journey');
    }
    if (session.undoStack.length !== undoDepthBeforeInspect) {
      throw new Error('La inspección visual no debe alterar el historial científico');
    }

    // 3. Intentar desmontar funcionalmente la tapa con switch encendido -> REQUIRES_POWER_OFF
    const remFail = session.commitCommand({ type: 'remove_part', partId: 'sw1.cover' });
    if (remFail.ok || remFail.code !== 'REQUIRES_POWER_OFF') {
      throw new Error(`Desmontar tapa con switch encendido debe devolver REQUIRES_POWER_OFF: ${JSON.stringify(remFail)}`);
    }

    // 4. Recomponer tapa visualmente: Packet Journey sigue activo sin reiniciarse
    session.setInspectionFactor('sw1.cover', 0.0);
    if (!adapter.getJourneyState().playing) {
      throw new Error('Recomponer visualmente la tapa no debe detener Packet Journey');
    }

    // 5. Desconectar P02 (sw1:eth2) durante tráfico -> Packet Journey se detiene y nuevo ping da LINK_DOWN
    const discRes = session.commitCommand({ type: 'disconnect_port', portId: 'sw1:eth2' });
    if (!discRes.ok || adapter.getJourneyState().playing) {
      throw new Error('Desconectar sw1:eth2 debe detener Packet Journey inmediatamente');
    }
    // Operación repetida (idempotencia)
    const discAgain = session.commitCommand({ type: 'disconnect_port', portId: 'sw1:eth2' });
    if (discAgain.ok || discAgain.code !== 'ALREADY_DISCONNECTED') {
      throw new Error('Repetir desconexión en puerto libre debe devolver ALREADY_DISCONNECTED');
    }
    const pingDown = session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' });
    if (pingDown.ok || pingDown.code !== 'LINK_DOWN') {
      throw new Error(`Ping tras desconectar P02 debe devolver LINK_DOWN: ${JSON.stringify(pingDown)}`);
    }

    // 6. Deshacer debe restaurar P02 y recuperar conectividad OK
    if (!session.undo()) throw new Error('session.undo() debería restaurar sw1:eth2');
    const pingRecovered = session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' });
    if (!pingRecovered.ok) {
      throw new Error(`Ping tras Deshacer debe recuperarse (OK): ${JSON.stringify(pingRecovered)}`);
    }

    // 7. Matriz de fallos (PORT_OCCUPIED, VLAN_MISMATCH, IP_CONFLICT, SUBNET_MISMATCH) y recuperación con Undo
    const occWb = session.commitCommand({ type: 'connect_cable_end', cableId: 'cable-2', endKey: 'endB', portId: 'sw1:eth1' });
    if (occWb.ok || occWb.code !== 'PORT_OCCUPIED') {
      throw new Error(`Conectar en sw1:eth1 ocupado vía Workbench debe devolver PORT_OCCUPIED: ${JSON.stringify(occWb)}`);
    }
    session.commitCommand({ type: 'set_port_vlan', portId: 'sw1:eth2', vlan: 10 });
    if (session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' }).code !== 'VLAN_MISMATCH') {
      throw new Error('Esperado VLAN_MISMATCH tras cambiar VLAN de sw1:eth2');
    }
    session.undo();

    session.commitCommand({ type: 'configure_ip', deviceId: 'pc2', ip: '192.168.10.10', mask: '255.255.255.0' });
    if (session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' }).code !== 'IP_CONFLICT') {
      throw new Error('Esperado IP_CONFLICT con IP duplicada');
    }
    session.undo();

    session.commitCommand({ type: 'configure_ip', deviceId: 'pc2', ip: '192.168.99.20', mask: '255.255.255.0' });
    if (session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' }).code !== 'SUBNET_MISMATCH') {
      throw new Error('Esperado SUBNET_MISMATCH con subred distinta');
    }
    session.undo();

    // 8. Apagar switch -> desmontar tapa funcionalmente -> Deshacer la reinstala
    session.commitCommand({ type: 'toggle_power', deviceId: 'sw1' });
    const remOk = session.commitCommand({ type: 'remove_part', partId: 'sw1.cover' });
    if (!remOk.ok || adapter.inspect('sw1.cover').installed) {
      throw new Error('Con switch apagado se debe poder desmontar sw1.cover');
    }
    session.undo();
    if (!adapter.inspect('sw1.cover').installed) {
      throw new Error('Deshacer debe reinstalar sw1.cover');
    }
    session.undo(); // encender switch de nuevo

    // 9b. Deslizador continuo en modo live NO reconstruye el árbol DOM (evita cortar arrastre)
    let liveEvents = 0;
    const unsubLive = session.subscribe((_s, meta) => {
      if (meta && meta.live) liveEvents++;
    });
    session.setInspectionFactor('sw1.cover', 0.55, { live: true });
    unsubLive();
    if (liveEvents !== 1 || session.getInspectionFactor('sw1.cover') !== 0.55) {
      throw new Error('setInspectionFactor con { live: true } debe emitir evento ligero en sitio');
    }

    // 9c. Notificación explícita de rechazo 3D (PORT_OCCUPIED) actualiza lastFeedback del Workbench
    session.notifyFeedback('warn', 'PORT_OCCUPIED', 'Puerto ocupado en prueba 3D');
    if (session.lastFeedback.code !== 'PORT_OCCUPIED') {
      throw new Error('notifyFeedback debe reflejar PORT_OCCUPIED en el inspector Workbench');
    }

    // 9. Recuperar vista limpia aislamiento/inspección sin perder conectividad
    session.isolatePart('sw1.pcb');
    session.setInspectionFactor('sw1.cover', 0.8);
    session.recoverView();
    if (session.isolatedPartId !== null || session.getInspectionFactor('sw1.cover') !== 0) {
      throw new Error('recoverView() debe limpiar aislamiento y separación visual');
    }
    if (!session.commitCommand({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' }).ok) {
      throw new Error('recoverView() jamás debe afectar la conectividad científica');
    }

    // 10. Rango de pellizco extendido (cubre PC-LAB-01 izquierdo en x=-12.2cm y cables frontales en y=-11.5cm)
    if (!lab.grabBounds || lab.grabBounds.minX > -15 || lab.grabBounds.maxX < 50 || lab.grabBounds.minY > -15) {
      throw new Error(`grabBounds de Network Lab no cubre el banco ESD completo: ${JSON.stringify(lab.grabBounds)}`);
    }
    if (!lab.onAimHover(-12.2, -4.6)) {
      throw new Error('onAimHover debe detectar el conector RJ45 izquierdo en pc1:eth0 (-12.2, -4.6 cm)');
    }

    // 11. Cancelación de arrastre 3D emite GESTURE_CANCELLED y al cambiar de laboratorio preserva la conexión intacta
    lab.onGrab(-12.2, -4.6, true); // agarra conector izquierdo en pc1:eth0
    if (!session.cancelActiveGesture('escape') || session.lastFeedback.code !== 'GESTURE_CANCELLED') {
      throw new Error('cancelActiveGesture en Workbench debe cancelar arrastre izquierdo y marcar GESTURE_CANCELLED');
    }
    lab.onGrab(15.8, 6.5, true);
    session.detachAdapter('lab_switch');
    if (!adapter.commit({ type: 'run_ping', srcId: 'pc1', dstId: 'pc2' }).ok) {
      throw new Error('Cancelar arrastre al cambiar de laboratorio debe conservar la conexión intacta');
    }

    session.dispose();
    lab.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}
console.log('[PASS] 29. Entrega 1 Parallax Workbench validada (tapa sin cortar tráfico, power_off, P02 LINK_DOWN, Undo, matriz de fallos y cancelación)');

// 30. Integración Workbench en holo.html y sub-ensamblajes switch (tapa/PCB/chasis) en devices.js
for (const tok of [
  'WorkbenchSession',
  'createWorkbenchInspector',
  'btn-workbench',
  'workbench-panel',
  'cancelActiveDragAndGestures',
  "urlParams.get('view') === 'workbench'",
]) {
  if (!holoHtml.includes(tok)) throw new Error(`Falta integración Workbench (${tok}) en holo.html`);
}
if (holoHtml.indexOf('id="btn-workbench"') > holoHtml.indexOf('id="custom-lab-controls"')) {
  throw new Error('btn-workbench debe estar visible por encima de custom-lab-controls en holo.html');
}
const devSrc = fs.readFileSync(path.join(root, 'CABE_2R_UNC/web/labs/networking/devices.js'), 'utf8');
for (const tok of ['.cover', '.pcb', '.chassis', 'applyWorkbenchVisuals', 'COVER_HOME_Y']) {
  if (!devSrc.includes(tok)) throw new Error(`Falta sub-ensamblaje Workbench (${tok}) en devices.js`);
}
console.log('[PASS] 30. Integración Workbench en holo.html y sub-ensamblajes del switch en devices.js validados');

// 31. Entrega 2 Atomic Lab Workbench (Sección 5.2): explorar sin alterar ciencia, H -> H+, Undo y corte Z
{
  const wbSessMod = await import('../CABE_2R_UNC/web/workbench/session.js');
  const wbInspMod = await import('../CABE_2R_UNC/web/workbench/inspector.js');

  const prevDoc = globalThis.document;
  const makeEl = (tag) => {
    const el = {
      tagName: tag, className: '', textContent: '', value: '', type: '', hidden: false, disabled: false,
      style: {}, attrs: {}, children: [], scrollTop: 0,
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener() {}, removeEventListener() {},
      append(...xs) { this.children.push(...xs); },
      appendChild(x) { this.children.push(x); return x; },
      replaceChildren(...xs) { this.children = [...xs]; },
    };
    return el;
  };
  globalThis.document = {
    createElement: (t) => makeEl(t),
    createDocumentFragment: () => makeEl('frag'),
  };

  try {
    class Vec3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new Vec3(this.x, this.y, this.z); }
      addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
      normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
      lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
      setScalar(s) { this.x = s; this.y = s; this.z = s; return this; }
    }
    class Color { setHex() { return this; } setRGB() { return this; } }
    class Geo { constructor() { this.attributes = {}; } setAttribute(k, v) { this.attributes[k] = v; } dispose() {} }
    class Mat { constructor(o = {}) { Object.assign(this, o); this.color = new Color(); this.emissive = new Color(); } dispose() {} }
    class Obj3D {
      constructor() { this.children = []; this.position = new Vec3(); this.rotation = new Vec3(); this.scale = new Vec3(1, 1, 1); this.userData = {}; this.visible = true; this.parent = null; }
      add(...os) { for (const o of os) { o.parent = this; this.children.push(o); } }
      remove(...os) { for (const o of os) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } } }
      updateMatrix() {}
    }
    class Mesh extends Obj3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
    class InstMesh extends Mesh {
      constructor(g, m, count) { super(g, m); this.count = count; this.instanceMatrix = { needsUpdate: false }; this.instanceColor = { needsUpdate: false }; }
      setMatrixAt() {}
      setColorAt() {}
      dispose() {}
    }
    const THREE_M = {
      DoubleSide: 2, AdditiveBlending: 2, Vector3: Vec3, Color, Object3D: Obj3D, Group: Obj3D, Mesh, Points: Mesh, InstancedMesh: InstMesh,
      BufferGeometry: Geo, SphereGeometry: Geo, TorusGeometry: Geo, RingGeometry: Geo,
      BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; } },
      MeshStandardMaterial: Mat, MeshBasicMaterial: Mat, ShaderMaterial: Mat,
    };

    const atomLab = atomMod.createAtomLab(THREE_M, { profile: perfMod.getProfileConfig('BALANCED') });
    const adapter = atomLab.getWorkbenchAdapter();
    const session = new wbSessMod.WorkbenchSession();
    adapter.bindSession(session);
    session.attachAdapter('atom', adapter);
    const insp = wbInspMod.createWorkbenchInspector(makeEl('div'), session, {
      renderLabShortcuts: adapter.renderWorkbenchShortcuts,
    });

    // 1. Verificar árbol de piezas atómico y 9 elementos
    if (atomMod.ELEMENTS.length !== 9) throw new Error(`Se esperaban 9 elementos IUPAC/NIST, encontrados ${atomMod.ELEMENTS.length}`);
    const ids = session.listParts().map((p) => p.id);
    for (const reqId of ['atom', 'atom.nucleus', 'atom.protons', 'atom.neutrons', 'atom.cloud', 'atom.density', 'atom.isosurface', 'atom.clip_z', 'atom.bohr']) {
      if (!ids.includes(reqId)) throw new Error(`Falta pieza atómica ${reqId} en Workbench`);
    }

    // 2. Vista explosionada + corte Z + cambio a Bohr sobre H neutro: conserva Z=1, N=0, e-=1 y 0 fotones
    session.setInspectionFactor('atom.cloud', 1.0);
    session.isolatePart('atom.nucleus');
    const clipInspect = adapter.inspect('atom.clip_z');
    clipInspect.actions[0].onVisualAction(); // activar corte Z
    const bohrInspect = adapter.inspect('atom.bohr');
    bohrInspect.actions[0].onVisualAction(); // cambiar a Bohr pedagógico
    atomLab.update(0.05, 1.0);

    const stExploded = adapter.getScientificState();
    if (stExploded.z !== 1 || stExploded.neutrons !== 0 || stExploded.electrons !== 1 || stExploded.charge !== 0) {
      throw new Error(`Explorar/vista explosionada no debe alterar composición de H neutro: ${JSON.stringify(stExploded)}`);
    }
    if (stExploded.photonCount !== 0 || session.canUndo()) {
      throw new Error('Cambiar representación o inspeccionar no debe generar fotones ni ensuciar historial Undo');
    }

    // 3. Recuperar vista restaura corte Z, aislamiento y separación visual sin alterar H neutro
    session.recoverView();
    bohrInspect.actions[0].onVisualAction(); // regresar a cuántico para probar nube ligada
    const stRec = adapter.getScientificState();
    if (stRec.clipEnabled !== false || stRec.curExplode !== 0 || session.isolatedPartId !== null || stRec.electrons !== 1) {
      throw new Error(`recoverView() debe restaurar corte y opacidad preservando H neutro: ${JSON.stringify(stRec)}`);
    }

    // 4. Ionizar H neutro -> H+ sin nube ligada y sin líneas espectrales disponibles
    const ionRes = session.commitCommand({ type: 'change_electrons', delta: -1 });
    if (!ionRes.ok) throw new Error('Falló ionización H -> H+');
    const stIon = adapter.getScientificState();
    if (stIon.ionSymbol !== 'H⁺' || stIon.electrons !== 0 || stIon.charge !== 1 || stIon.hasBoundCloud !== false) {
      throw new Error(`Ion H+ esperado sin nube ligada: ${JSON.stringify(stIon)}`);
    }
    const noSpec = session.commitCommand({ type: 'emit_spectral_line' });
    if (noSpec.ok || noSpec.code !== 'NO_SPECTRAL_LINE') {
      throw new Error(`H+ no debe emitir líneas espectrales: ${JSON.stringify(noSpec)}`);
    }

    // 5. Deshacer restaura H neutro con nube ligada y espectro válido
    if (!session.undo()) throw new Error('Undo tras ionización debe restaurar H neutro');
    const stRestored = adapter.getScientificState();
    if (stRestored.ionSymbol !== 'H' || stRestored.electrons !== 1 || stRestored.hasBoundCloud !== true) {
      throw new Error(`Undo debe restaurar H neutro con nube ligada: ${JSON.stringify(stRestored)}`);
    }
    const specOk = session.commitCommand({ type: 'emit_spectral_line' });
    if (!specOk.ok || specOk.code !== 'PHOTON_EMITTED') {
      throw new Error(`H neutro restaurado debe emitir transición válida: ${JSON.stringify(specOk)}`);
    }

    // 6. Isótopo (Deuterio) + Constructor didáctico Z (He) + Undo atómicos
    session.commitCommand({ type: 'change_neutrons', delta: 1 });
    if (adapter.getScientificState().massNumber !== 2) throw new Error('Esperado Deuterio A=2');
    session.undo();
    session.commitCommand({ type: 'step_protons', direction: 1 });
    if (adapter.getScientificState().symbol !== 'He') throw new Error('Esperado He tras p+ +1');
    session.undo();
    if (adapter.getScientificState().symbol !== 'H') throw new Error('Undo tras constructor Z debe restaurar H');

    insp.dispose();
    session.dispose();
    atomLab.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}
console.log('[PASS] 31. Entrega 2 Atomic Lab Workbench validada (explorar sin alterar Z/N/e-, 0 fotones, H->H+, Undo y corte Z)');

// 32. Entrega 2 Robotics Lab Workbench (Sección 5.3): 3 ciclos sin deriva, gripper_empty, bloqueo crítico y Pick & Place
{
  const kinMod = await import('../CABE_2R_UNC/web/shared/kinematics.js');
  const robModelMod = await import('../CABE_2R_UNC/web/labs/robotics/robotModel.js');
  const robAdvMod = await import('../CABE_2R_UNC/web/labs/robotics/kinematicsAdv.js');
  const robWbMod = await import('../CABE_2R_UNC/web/labs/robotics/workbenchAdapter.js');
  const wbSessMod = await import('../CABE_2R_UNC/web/workbench/session.js');
  const wbInspMod = await import('../CABE_2R_UNC/web/workbench/inspector.js');

  const prevDoc = globalThis.document;
  const makeEl = (tag) => {
    const el = {
      tagName: tag, className: '', textContent: '', value: '', type: '', hidden: false, disabled: false,
      style: {}, attrs: {}, children: [], scrollTop: 0, width: 256, height: 256,
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener() {}, removeEventListener() {},
      append(...xs) { this.children.push(...xs); },
      appendChild(x) { this.children.push(x); return x; },
      replaceChildren(...xs) { this.children = [...xs]; },
      getContext: () => ({
        fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '',
        fillRect() {}, strokeRect() {}, beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, fillText() {},
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
        createLinearGradient: () => ({ addColorStop() {} }),
      }),
    };
    return el;
  };
  globalThis.document = {
    createElement: (t) => makeEl(t),
    createDocumentFragment: () => makeEl('frag'),
  };

  try {
    class Vec3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      setScalar(s) { this.x = s; this.y = s; this.z = s; return this; }
    }
    class Color { setHex() { return this; } }
    class Geo { constructor() { this.attributes = {}; } setAttribute(k, v) { this.attributes[k] = v; } dispose() {} }
    class Mat { constructor(o = {}) { Object.assign(this, o); this.color = new Color(); this.emissive = new Color(); } dispose() {} }
    class Tex { constructor() { this.repeat = { set() {} }; } dispose() {} }
    class Obj3D {
      constructor() { this.children = []; this.position = new Vec3(); this.rotation = new Vec3(); this.scale = new Vec3(1, 1, 1); this.userData = {}; this.visible = true; this.parent = null; }
      add(...os) { for (const o of os) { o.parent = this; this.children.push(o); } }
      remove(...os) { for (const o of os) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } } }
    }
    class Mesh extends Obj3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
    const THREE_M = {
      SRGBColorSpace: 'srgb', DoubleSide: 2, RepeatWrapping: 1000, Vector3: Vec3, Color, Object3D: Obj3D, Group: Obj3D, Mesh, Line: Mesh,
      BufferGeometry: Geo, BoxGeometry: Geo, CylinderGeometry: Geo, ConeGeometry: Geo, RingGeometry: Geo, TorusGeometry: Geo,
      BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; } },
      MeshStandardMaterial: Mat, MeshPhysicalMaterial: Mat, MeshBasicMaterial: Mat, LineBasicMaterial: Mat, CanvasTexture: Tex,
    };

    const robotModel = robModelMod.createIndustrialRobot2R(THREE_M, { profile: perfMod.getProfileConfig('BALANCED') });
    const motion = new robAdvMod.JointMotionController(0, 90);
    const pp = new robAdvMod.PickAndPlaceExperiment();
    const obs = { id: 'obs-1', x: 22, y: 14, radiusCm: 2.6, enabled: false };
    let L1 = 20, L2 = 20, targetX = 20, targetY = 20, useElbowUp = false, jointLimitsEnabled = true, gripperClosed = false, toolMode = 'gripper';
    let trajPausedCalls = 0;

    const adapter = robWbMod.createRoboticsWorkbenchAdapter({
      getModel: () => robotModel,
      getState: () => ({
        L1, L2, targetX, targetY, useElbowUp, jointLimitsEnabled, gripperClosed, toolMode, safetyObstacle: obs,
        aDeg: motion.aDeg, bDeg: motion.bDeg, velA: motion.velA, velB: motion.velB,
        heldPayloadId: pp.heldPayloadId, completedCount: pp.completedCount, payloadCount: pp.payloads.length,
        pickActive: pp.active, pickPhase: pp.phase,
      }),
      pauseAutoMotion() { trajPausedCalls++; pp.stopAutoCycle(); },
      syncTargetToFk(x, y) { targetX = x; targetY = y; },
      setTarget(tx, ty, instant) {
        targetX = tx; targetY = ty;
        const ik = robAdvMod.solveIKWithLimits(tx, ty, L1, L2, useElbowUp, jointLimitsEnabled ? robAdvMod.DEFAULT_JOINT_LIMITS : null);
        if (instant) { motion.aDeg = ik.active.a; motion.bDeg = ik.active.b; motion.velA = 0; motion.velB = 0; }
        return { ik };
      },
      flipElbow(instant) {
        useElbowUp = !useElbowUp;
        if (instant) {
          const ik = robAdvMod.solveIKWithLimits(targetX, targetY, L1, L2, useElbowUp, jointLimitsEnabled ? robAdvMod.DEFAULT_JOINT_LIMITS : null);
          motion.aDeg = ik.active.a; motion.bDeg = ik.active.b;
        }
        return { useElbowUp };
      },
      toggleGripper() {
        pp.stopAutoCycle();
        gripperClosed = !gripperClosed;
        const pos = kinMod.fk(motion.aDeg, motion.bDeg, L1, L2);
        pp.toggleManualGrip(pos.x, pos.y, gripperClosed);
        robotModel.setGripperClosed(gripperClosed);
        return { gripperClosed, message: gripperClosed ? 'Cerrada' : 'Abierta' };
      },
      togglePickPlace() {
        if (pp.active) pp.stopAutoCycle();
        else pp.startAutoCycle();
        return pp.active;
      },
      toggleLimits() { jointLimitsEnabled = !jointLimitsEnabled; return jointLimitsEnabled; },
      toggleObstacle() { obs.enabled = !obs.enabled; return obs.enabled; },
      serialize: () => ({ L1, L2, targetX, targetY, useElbowUp, jointLimitsEnabled, gripperClosed, toolMode, obstacleEnabled: obs.enabled, aDeg: motion.aDeg, bDeg: motion.bDeg, heldPayloadId: pp.heldPayloadId, completedCount: pp.completedCount, payloads: pp.payloads.map((p) => ({ ...p })) }),
      restore(s) {
        L1 = s.L1; L2 = s.L2; targetX = s.targetX; targetY = s.targetY; useElbowUp = s.useElbowUp; jointLimitsEnabled = s.jointLimitsEnabled;
        gripperClosed = s.gripperClosed; toolMode = s.toolMode; obs.enabled = s.obstacleEnabled;
        motion.aDeg = s.aDeg; motion.bDeg = s.bDeg; motion.velA = 0; motion.velB = 0;
        pp.payloads = s.payloads.map((p) => ({ ...p })); pp.heldPayloadId = s.heldPayloadId; pp.completedCount = s.completedCount; pp.stopAutoCycle();
        return true;
      },
      resetAll() { pp.resetPayloads(); L1 = 20; L2 = 20; targetX = 20; targetY = 20; useElbowUp = false; motion.aDeg = 0; motion.bDeg = 90; gripperClosed = false; },
    });

    const session = new wbSessMod.WorkbenchSession();
    adapter.bindSession(session);
    session.attachAdapter('arm', adapter);
    const insp = wbInspMod.createWorkbenchInspector(makeEl('div'), session, {
      renderLabShortcuts: adapter.renderWorkbenchShortcuts,
    });

    // 1. Verificar posturas (0°, 90°) y (90°, -90°) alcanzan (20, 20) cm ANTES de inspección
    const baseFrames = JSON.stringify(robotModel.getKinematicFrames());
    const pDownBefore = kinMod.fk(0, 90, 20, 20);
    const pUpBefore = kinMod.fk(90, -90, 20, 20);
    if (Math.hypot(pDownBefore.x - 20, pDownBefore.y - 20) > 1e-6 || Math.hypot(pUpBefore.x - 20, pUpBefore.y - 20) > 1e-6) {
      throw new Error('Posturas base (0°,90°) y (90°,-90°) deben alcanzar (20,20) cm');
    }

    // 2. Ejecutar 3 ciclos completos de inspección visual (separar + aislar + recuperar) y verificar 0 deriva en pivotes y FK
    for (let c = 1; c <= 3; c++) {
      session.setInspectionFactor('robot.link1', 1.0);
      session.setInspectionFactor('robot.j2_cover', 1.0);
      session.setInspectionFactor('robot.gripper', 0.9);
      session.isolatePart('robot.joint2');
      robotModel.updateVisuals(0.05, { tipX: 20, tipY: 20 });
      if (JSON.stringify(robotModel.getKinematicFrames()) !== baseFrames) {
        throw new Error(`Pivote matemático alterado durante ciclo de inspección ${c}`);
      }
      session.recoverView();
      robotModel.updateVisuals(0.05, { tipX: 20, tipY: 20 });
      if (JSON.stringify(robotModel.getKinematicFrames()) !== baseFrames) {
        throw new Error(`Deriva detectada en pivotes tras recoverView() ciclo ${c}`);
      }
    }
    session.commitCommand({ type: 'move_target', x: 20, y: 20, instant: true });
    const dDownAfter = adapter.getDiagnostics().fk;
    session.commitCommand({ type: 'flip_elbow', instant: true });
    const dUpAfter = adapter.getDiagnostics().fk;
    if (Math.hypot(dDownAfter.x - 20, dDownAfter.y - 20) > 1e-4 || Math.hypot(dUpAfter.x - 20, dUpAfter.y - 20) > 1e-4) {
      throw new Error(`Posturas tras 3 ciclos deben seguir alcanzando (20,20): ${JSON.stringify({ dDownAfter, dUpAfter })}`);
    }

    // 3. Extensión completa (40, 0) y objetivo inalcanzable (50, 0)
    const extRes = session.commitCommand({ type: 'move_target', x: 40, y: 0, instant: true });
    if (!extRes.ok || extRes.ik.status !== 'singular-max') throw new Error(`Extensión completa (40,0) esperada singular-max: ${JSON.stringify(extRes)}`);
    const unreachRes = session.commitCommand({ type: 'move_target', x: 50, y: 0, instant: true });
    if (!unreachRes.ok || unreachRes.code !== 'TARGET_OUT_OF_RANGE' || unreachRes.ik.status !== 'out-max') {
      throw new Error(`Objetivo (50,0) esperado TARGET_OUT_OF_RANGE / out-max: ${JSON.stringify(unreachRes)}`);
    }

    // 4. Si la pinza sostiene objeto (Al-01 en 14,16), desmontarla se bloquea con REQUIRES_EMPTY_GRIPPER
    session.commitCommand({ type: 'move_target', x: 14, y: 16, instant: true });
    session.commitCommand({ type: 'toggle_gripper' });
    if (pp.heldPayloadId !== 'Al-01') throw new Error('La pinza debería sostener Al-01 antes de probar gripper_empty');
    const remWhileHold = session.commitCommand({ type: 'remove_part', partId: 'robot.gripper' });
    if (remWhileHold.ok || remWhileHold.code !== 'REQUIRES_EMPTY_GRIPPER') {
      throw new Error(`Desmontar pinza con carga debe devolver REQUIRES_EMPTY_GRIPPER: ${JSON.stringify(remWhileHold)}`);
    }

    // 5. Depositar carga -> desmontar pieza crítica (pinza) -> bloquea nuevos movimientos con CRITICAL_PART_MISSING
    session.commitCommand({ type: 'toggle_gripper' }); // soltar Al-01
    const remGripOk = session.commitCommand({ type: 'remove_part', partId: 'robot.gripper' });
    if (!remGripOk.ok || remGripOk.code !== 'CRITICAL_PART_REMOVED' || !adapter.isMotionBlocked().blocked) {
      throw new Error(`Desmontar pinza vacía debe activar bloqueo crítico: ${JSON.stringify(remGripOk)}`);
    }
    const blockedMove = session.commitCommand({ type: 'move_target', x: 20, y: 20 });
    const blockedPP = session.commitCommand({ type: 'start_pick_place' });
    if (blockedMove.ok || blockedMove.code !== 'CRITICAL_PART_MISSING' || blockedPP.ok || blockedPP.code !== 'CRITICAL_PART_MISSING') {
      throw new Error('Nuevos movimientos y Pick&Place deben bloquearse mientras falte pieza crítica');
    }

    // 6. Reinstalar pinza -> valida postura FK, mantiene pausa hasta decisión explícita y permite Pick & Place
    const rearm = session.commitCommand({ type: 'install_part', partId: 'robot.gripper' });
    if (!rearm.ok || adapter.isMotionBlocked().blocked || pp.active) {
      throw new Error('Al rearmar debe desbloquearse y permanecer en pausa hasta decisión explícita');
    }
    const ppStart = session.commitCommand({ type: 'start_pick_place' });
    if (!ppStart.ok || !pp.active) throw new Error('Pick & Place debe arrancar tras rearmar por decisión del usuario');
    for (let step = 0; step < 300 && pp.active; step++) {
      const cmd = pp.update(0.05, kinMod.fk(motion.aDeg, motion.bDeg, L1, L2).x, kinMod.fk(motion.aDeg, motion.bDeg, L1, L2).y);
      if (cmd) {
        const ikStep = robAdvMod.solveIKWithLimits(cmd.targetX, cmd.targetY, L1, L2, false, robAdvMod.DEFAULT_JOINT_LIMITS);
        motion.step(ikStep.active.a, ikStep.active.b, 0.05);
      }
    }
    if (pp.completedCount < 1) throw new Error('Pick & Place tras rearme debería completar al menos 1 pieza');

    // Verificar integración Robotics Workbench en holo.html
    for (const tok of ['createRoboticsWorkbenchAdapter', 'armWorkbenchAdapter', 'getActiveWorkbenchAdapter']) {
      if (!holoHtml.includes(tok)) throw new Error(`Falta integración Robotics Workbench (${tok}) en holo.html`);
    }

    insp.dispose();
    session.dispose();
    robotModel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}
console.log('[PASS] 32. Entrega 2 Robotics Lab Workbench validada (3 ciclos sin deriva, gripper_empty, bloqueo crítico y Pick & Place)');

// 33. Estabilizador y validador anatómico de palma (shared/handTracking.js + integración holo.html)
{
  const htMod = await import('../CABE_2R_UNC/web/shared/handTracking.js');

  // Helper: construye una mano anatómicamente realista centrada en (cx, cy) con tamaño de palma `s`
  function makeHand(cx = 0.5, cy = 0.6, s = 0.16, { pinch = false, peace = false, closed = false, aspect = 4 / 3 } = {}) {
    const sx = s / aspect;
    const sy = s;
    const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
    // Muñeca y base de los 4 dedos (palma)
    lm[0] = { x: cx, y: cy + sy * 0.65, z: 0 };
    lm[1] = { x: cx - sx * 0.32, y: cy + sy * 0.38, z: 0 };
    lm[2] = { x: cx - sx * 0.52, y: cy + sy * 0.12, z: 0 };
    lm[3] = { x: cx - sx * 0.62, y: cy - sy * 0.10, z: 0 };
    lm[4] = { x: cx - sx * 0.66, y: cy - sy * 0.32, z: 0 };

    lm[5] = { x: cx - sx * 0.36, y: cy - sy * 0.25, z: 0 };
    lm[6] = { x: cx - sx * 0.38, y: cy - sy * 0.62, z: 0 };
    lm[7] = { x: cx - sx * 0.39, y: cy - sy * 0.90, z: 0 };
    lm[8] = { x: cx - sx * 0.40, y: cy - sy * 1.12, z: 0 };

    lm[9] = { x: cx - sx * 0.08, y: cy - sy * 0.35, z: 0 };
    lm[10] = { x: cx - sx * 0.08, y: cy - sy * 0.74, z: 0 };
    lm[11] = { x: cx - sx * 0.08, y: cy - sy * 1.04, z: 0 };
    lm[12] = { x: cx - sx * 0.08, y: cy - sy * 1.26, z: 0 };

    lm[13] = { x: cx + sx * 0.18, y: cy - sy * 0.28, z: 0 };
    lm[14] = { x: cx + sx * 0.20, y: cy - sy * 0.62, z: 0 };
    lm[15] = { x: cx + sx * 0.21, y: cy - sy * 0.90, z: 0 };
    lm[16] = { x: cx + sx * 0.22, y: cy - sy * 1.10, z: 0 };

    lm[17] = { x: cx + sx * 0.42, y: cy - sy * 0.15, z: 0 };
    lm[18] = { x: cx + sx * 0.46, y: cy - sy * 0.42, z: 0 };
    lm[19] = { x: cx + sx * 0.48, y: cy - sy * 0.64, z: 0 };
    lm[20] = { x: cx + sx * 0.50, y: cy - sy * 0.82, z: 0 };

    if (closed) {
      // Dedos curvados hacia la palma (típica mano sosteniendo un teléfono)
      lm[8] = { x: cx - sx * 0.30, y: cy - sy * 0.18, z: 0 };
      lm[12] = { x: cx - sx * 0.06, y: cy - sy * 0.22, z: 0 };
      lm[16] = { x: cx + sx * 0.16, y: cy - sy * 0.16, z: 0 };
      lm[20] = { x: cx + sx * 0.36, y: cy - sy * 0.08, z: 0 };
    }
    if (pinch) {
      // Acercar pulgar #4 e índice #8 a ~0.16 * palmScale
      lm[4] = { x: cx - sx * 0.44, y: cy - sy * 0.48, z: 0 };
      lm[8] = { x: cx - sx * 0.34, y: cy - sy * 0.52, z: 0 };
      lm[7] = { x: cx - sx * 0.36, y: cy - sy * 0.42, z: 0 };
    }
    if (peace) {
      // Índice y medio arriba y separados; anular y meñique plegados
      lm[8] = { x: cx - sx * 0.46, y: cy - sy * 1.18, z: 0 };
      lm[12] = { x: cx + sx * 0.04, y: cy - sy * 1.24, z: 0 };
      lm[16] = { x: cx + sx * 0.20, y: cy - sy * 0.24, z: 0 };
      lm[20] = { x: cx + sx * 0.44, y: cy - sy * 0.12, z: 0 };
    }
    return lm;
  }

  // 1. Validación anatómica: acepta manos reales cerca y lejos; rechaza anomalías
  const validClose = htMod.validateHandLandmarks(makeHand(0.5, 0.6, 0.26), { aspect: 16 / 9, handednessScore: 0.93 });
  const validFar = htMod.validateHandLandmarks(makeHand(0.5, 0.6, 0.09), { aspect: 4 / 3, handednessScore: 0.88 });
  if (!validClose.valid || !validFar.valid) {
    throw new Error(`Manos válidas rechazadas: ${JSON.stringify({ validClose, validFar })}`);
  }

  // Micro-mano fantasma en fondo
  const tiny = htMod.validateHandLandmarks(makeHand(0.2, 0.2, 0.025), { aspect: 4 / 3, handednessScore: 0.9 });
  if (tiny.valid || tiny.reason !== 'BAD_PALM_SCALE') throw new Error(`Micro-mano fantasma debía ser rechazada: ${JSON.stringify(tiny)}`);

  // Baja confianza de lateralidad (falso positivo sobre rostro/objeto)
  const lowConf = htMod.validateHandLandmarks(makeHand(0.5, 0.6, 0.16), { aspect: 4 / 3, handednessScore: 0.42 });
  if (lowConf.valid || lowConf.reason !== 'LOW_CONFIDENCE') throw new Error(`Baja confianza debía ser rechazada: ${JSON.stringify(lowConf)}`);

  // "Dedo araña" disparado hacia una esquina (punto extraño)
  const spider = makeHand(0.5, 0.6, 0.16);
  spider[20] = { x: 0.99, y: 0.02, z: 0 };
  const spiderCheck = htMod.validateHandLandmarks(spider, { aspect: 4 / 3, handednessScore: 0.95 });
  if (spiderCheck.valid) throw new Error('Glitch de dedo estirado hacia esquina debía ser rechazado');

  // Colapso lineal 1D (p. ej. borde de monitor o cable): área del triángulo de palma = 0
  const flatLine = Array.from({ length: 21 }, (_, i) => ({ x: 0.5, y: 0.3 + i * 0.015, z: 0 }));
  const lineCheck = htMod.validateHandLandmarks(flatLine, { aspect: 4 / 3, handednessScore: 0.9 });
  if (lineCheck.valid || lineCheck.reason !== 'COLLAPSED_PALM') throw new Error(`Línea colapsada debía ser rechazada: ${JSON.stringify(lineCheck)}`);

  // Coordenada NaN
  const nanHand = makeHand(0.5, 0.6, 0.16);
  nanHand[8] = { x: Number.NaN, y: 0.4, z: 0 };
  if (htMod.validateHandLandmarks(nanHand).valid) throw new Error('NaN debía ser rechazado');

  // 2. Confirmación multi-cuadro: 1 cuadro aislado no dispara tracking; 2 seguidos sí
  const stab = new htMod.HandTrackingStabilizer();
  const hOpen = makeHand(0.5, 0.6, 0.16);
  const f1 = stab.process({ landmarks: [hOpen], handednesses: [[{ score: 0.91 }]] }, 100, 4 / 3);
  if (f1.valid || f1.state !== 'acquiring') throw new Error(`Cuadro 1 debía estar en acquiring: ${JSON.stringify(f1)}`);
  const f2 = stab.process({ landmarks: [hOpen], handednesses: [[{ score: 0.92 }]] }, 133, 4 / 3);
  if (!f2.valid || f2.state !== 'tracking' || f2.pinching) throw new Error(`Cuadro 2 debía activar tracking: ${JSON.stringify(f2)}`);

  // 3. Pellizco invariante a distancia (lejos s=0.09 y cerca s=0.26) con confirmación e histéresis
  for (const sVal of [0.09, 0.26]) {
    const stScale = new htMod.HandTrackingStabilizer();
    const openH = makeHand(0.5, 0.6, sVal, { pinch: false, aspect: 16 / 9 });
    const pinchH = makeHand(0.5, 0.6, sVal, { pinch: true, aspect: 16 / 9 });
    stScale.process({ landmarks: [openH], handednesses: [[{ score: 0.9 }]] }, 0, 16 / 9);
    const rOpen = stScale.process({ landmarks: [openH], handednesses: [[{ score: 0.9 }]] }, 33, 16 / 9);
    if (!rOpen.valid || rOpen.pinching) throw new Error(`Mano abierta a escala ${sVal} no debe pellizcar`);
    stScale.process({ landmarks: [pinchH], handednesses: [[{ score: 0.9 }]] }, 66, 16 / 9);
    const rPinch = stScale.process({ landmarks: [pinchH], handednesses: [[{ score: 0.9 }]] }, 99, 16 / 9);
    if (!rPinch.valid || !rPinch.pinching) throw new Error(`Mano pellizcando a escala ${sVal} debe activar pinch`);
    const rRel = stScale.process({ landmarks: [openH], handednesses: [[{ score: 0.9 }]] }, 132, 16 / 9);
    if (rRel.pinching) throw new Error(`Al abrir mano a escala ${sVal} debe soltar pinch`);
  }

  // 4. Reducción de temblor (One-Euro) en reposo > 55% y recorte de pico / ventana de gracia
  const stJit = new htMod.HandTrackingStabilizer();
  let rawSpread = 0;
  let filtSpread = 0;
  let tMs = 0;
  for (let i = 0; i < 24; i++) {
    tMs += 33;
    const noise = (i % 2 === 0 ? 1 : -1) * 0.012;
    const noisy = makeHand(0.5 + noise, 0.6 - noise, 0.16);
    const out = stJit.process({ landmarks: [noisy], handednesses: [[{ score: 0.95 }]] }, tMs, 4 / 3);
    if (i >= 6 && out.valid) {
      rawSpread += Math.abs(noise);
      filtSpread += Math.abs(out.palmCenter.x - 0.5);
    }
  }
  if (filtSpread >= rawSpread * 0.45) {
    throw new Error(`One-Euro debería reducir el temblor >55% (raw=${rawSpread.toFixed(4)}, filt=${filtSpread.toFixed(4)})`);
  }

  // Pérdida breve (50 ms <= graceMs) sostiene tracking; pérdida larga (> 130 ms) suelta limpio
  const graceOut = stJit.process({ landmarks: [] }, tMs + 50, 4 / 3);
  if (graceOut.state !== 'grace' || !graceOut.valid) throw new Error('Pérdida de 50 ms debe sostener ventana de gracia');
  const lostOut = stJit.process({ landmarks: [] }, tMs + 220, 4 / 3);
  if (lostOut.state !== 'lost' || lostOut.valid) throw new Error('Pérdida >130 ms debe transicionar a lost');

  // 5. Gesto ✌️ invariante a escala
  if (!htMod.detectPeaceGesture(makeHand(0.5, 0.6, 0.10, { peace: true }), 4 / 3)) {
    throw new Error('detectPeaceGesture debe detectar ✌️ incluso con mano alejada');
  }
  if (htMod.detectPeaceGesture(makeHand(0.5, 0.6, 0.22, { peace: false }), 4 / 3)) {
    throw new Error('detectPeaceGesture dio falso positivo con mano abierta');
  }

  // 6. Seguimiento multi-mano (caso real: mano pasiva sosteniendo teléfono + mano activa probando)
  {
    const multi = new htMod.HandTrackingStabilizer();
    // 6a. Si landmarks[0] es inválida/ocluida y landmarks[1] es válida, debe adoptar landmarks[1]
    const badHand = makeHand(0.12, 0.72, 0.025);
    const goodHand = makeHand(0.56, 0.58, 0.16);
    multi.process({ landmarks: [badHand, goodHand], handednesses: [[{ score: 0.9, categoryName: 'Left' }], [{ score: 0.92, categoryName: 'Right' }]] }, 100, 16 / 9);
    const rFallback = multi.process({ landmarks: [badHand, goodHand], handednesses: [[{ score: 0.9, categoryName: 'Left' }], [{ score: 0.92, categoryName: 'Right' }]] }, 133, 16 / 9);
    if (!rFallback.valid || Math.abs(rFallback.palmCenter.x - 0.56) > 0.06) {
      throw new Error(`Debía adoptar landmarks[1] válida cuando landmarks[0] es inválida: ${JSON.stringify(rFallback)}`);
    }

    // 6b. Mano sosteniendo teléfono entra primero (quieta, borde izquierdo, cerrada y hasta pellizcada estática)
    // y luego entra la mano de pruebas abierta y en movimiento en el centro -> debe transferir control automáticamente
    const dual = new htMod.HandTrackingStabilizer();
    const phoneHand = makeHand(0.14, 0.72, 0.18, { closed: true, pinch: true, aspect: 16 / 9 });
    let tDual = 0;
    for (let i = 0; i < 28; i++) {
      tDual += 33; // ~924 ms quieta (supera staticReleaseMs)
      dual.process({ landmarks: [phoneHand], handednesses: [[{ score: 0.88, categoryName: 'Left' }]] }, tDual, 16 / 9);
    }
    let transferred = false;
    let lastDual = null;
    for (let i = 0; i < 12; i++) {
      tDual += 33;
      const testHand = makeHand(0.46 + i * 0.02, 0.54 - i * 0.008, 0.16, { closed: false, aspect: 16 / 9 });
      // Invertimos el orden de los índices a la mitad para validar que el emparejamiento 2x2 no mezcla identidades
      const pair = i % 2 === 0 ? [phoneHand, testHand] : [testHand, phoneHand];
      const meta = i % 2 === 0
        ? [[{ score: 0.88, categoryName: 'Left' }], [{ score: 0.93, categoryName: 'Right' }]]
        : [[{ score: 0.93, categoryName: 'Right' }], [{ score: 0.88, categoryName: 'Left' }]];
      lastDual = dual.process({ landmarks: pair, handednesses: meta }, tDual, 16 / 9);
      if (lastDual.switchedHand) transferred = true;
    }
    if (!transferred || !lastDual || lastDual.activeHandCount !== 2 || lastDual.palmCenter.x < 0.42) {
      throw new Error(`Debía transferir control de la mano pasiva del teléfono a la mano activa: ${JSON.stringify({ transferred, count: lastDual?.activeHandCount, cx: lastDual?.palmCenter?.x })}`);
    }

    // 6c. Mientras la mano activa pellizca y se mueve, la mano pasiva no puede robarle el control
    const activeBeforeDrag = lastDual.activeSlotId;
    for (let i = 0; i < 6; i++) {
      tDual += 33;
      const draggingHand = makeHand(0.66 - i * 0.018, 0.46 + i * 0.01, 0.16, { pinch: true, aspect: 16 / 9 });
      const phoneMovedSlightly = makeHand(0.16 + i * 0.004, 0.70, 0.18, { closed: false, aspect: 16 / 9 });
      lastDual = dual.process(
        { landmarks: [phoneMovedSlightly, draggingHand], handednesses: [[{ score: 0.9, categoryName: 'Left' }], [{ score: 0.93, categoryName: 'Right' }]] },
        tDual,
        16 / 9,
      );
    }
    if (lastDual.activeSlotId !== activeBeforeDrag || !lastDual.pinching) {
      throw new Error('Arrastre activo con pellizco no debe ser interrumpido por la mano secundaria');
    }

    // 6d. Cambio manual 1-clic (swapActiveHand) transfiere a la otra mano y se libera si esa mano sale
    const sw = dual.swapActiveHand();
    if (!sw.switched || !sw.manualLocked || sw.activeSlotId === activeBeforeDrag) {
      throw new Error(`swapActiveHand() debía cambiar a la otra mano: ${JSON.stringify(sw)}`);
    }
    tDual += 33;
    const afterSwap = dual.process(
      { landmarks: [phoneHand, makeHand(0.55, 0.50, 0.16, { aspect: 16 / 9 })], handednesses: [[{ score: 0.88, categoryName: 'Left' }], [{ score: 0.93, categoryName: 'Right' }]] },
      tDual,
      16 / 9,
    );
    if (!afterSwap.manualLocked || afterSwap.palmCenter.x > 0.30) {
      throw new Error(`Tras swapActiveHand() debía fijarse la otra mano: ${JSON.stringify(afterSwap.palmCenter)}`);
    }
  }

  for (const tok of [
    'HandTrackingStabilizer',
    'HAND_TRACKING_DEFAULTS',
    'numHands: HAND_TRACKING_DEFAULTS.numHands',
    'minHandDetectionConfidence',
    'camOverlay.width !== camVideo.videoWidth',
    'btn-cam-swap',
    'swapActiveHand',
    'hand.allHands',
  ]) {
    if (!holoHtml.includes(tok)) throw new Error(`Falta integración handTracking (${tok}) en holo.html`);
  }
}
console.log('[PASS] 33. Estabilizador anatómico multi-mano validado (2 manos, arbitraje activo vs teléfono, 0 puntos extraños, One-Euro y pellizco invariante)');

// 34. Entrega 3 — Aula Workbench HTTP/SSE (web/workbench/classroom.js + integración holo.html y ost/classroom.js)
{
  const wbClsMod = await import('../CABE_2R_UNC/web/workbench/classroom.js');

  // 1. Validación estricta de sobres: rechaza esquema inválido, NaN, __proto__, rutas '..' y URIs peligrosas
  const baseValidEnv = {
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-demo-01',
    revision: 1,
    baseRevision: 0,
    resourceVersion: wbClsMod.WORKBENCH_RESOURCE_VERSION,
    lab: 'network',
    type: 'snapshot',
    payload: {
      snapshot: { schema: 'parallax.workbench.network.v1', ports: { 'sw1:eth1': 'c1' } },
      focusId: 'sw1:eth1',
      instruction: 'Inspecciona el puerto P01',
      status: 'LINK_UP',
    },
  };
  if (!wbClsMod.validateClassroomEnvelope(baseValidEnv).ok) {
    throw new Error('Sobre válido de aula fue rechazado');
  }
  const badProto = JSON.parse('{"schema":"parallax.workbench.classroom.v1","session":"aula-demo-01","revision":1,"baseRevision":0,"lab":"network","type":"delta","payload":{"delta":{"__proto__":{"polluted":true}}}}');
  if (wbClsMod.validateClassroomEnvelope(badProto).ok) {
    throw new Error('validateClassroomEnvelope debe rechazar __proto__');
  }
  const badNaN = { ...baseValidEnv, payload: { ...baseValidEnv.payload, snapshot: { x: Number.NaN } } };
  if (wbClsMod.validateClassroomEnvelope(badNaN).ok) throw new Error('validateClassroomEnvelope debe rechazar NaN');
  const badFocus = { ...baseValidEnv, payload: { ...baseValidEnv.payload, focusId: '../secret' } };
  if (wbClsMod.validateClassroomEnvelope(badFocus).ok) throw new Error('validateClassroomEnvelope debe rechazar focusId con ..');
  const badUri = { ...baseValidEnv, payload: { ...baseValidEnv.payload, instruction: 'javascript:alert(1)' } };
  if (wbClsMod.validateClassroomEnvelope(badUri).ok) throw new Error('validateClassroomEnvelope debe rechazar URI javascript:');

  // 2. Delta compacto y reconstrucción exacta (incluyendo eliminación de claves con __replace__)
  const snapA = { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1', p2: 'c2' }, arp: { '192.0.2.20': '02:aa' } };
  const snapB = { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1', p2: null }, arp: {} };
  const deltaAB = wbClsMod.computeSnapshotDelta(snapA, snapB);
  const rebuiltB = wbClsMod.applySnapshotDelta(snapA, deltaAB);
  if (rebuiltB.ports.p2 !== null || Object.keys(rebuiltB.arp).length !== 0 || rebuiltB.ports.p1 !== 'c1') {
    throw new Error(`applySnapshotDelta no reconstruyó estado exacto: ${JSON.stringify(rebuiltB)}`);
  }

  // 3. Dos alumnos sincronizados + duplicado ignorado + sesión ajena ignorada + hueco recuperado + práctica local aislada
  const teacher = new wbClsMod.WorkbenchClassroomSync({ role: 'master', sessionId: 'aula-unc-01' });
  teacher.setTeacherAuth('aula-unc-01', 0, 'tok-local');

  const appliedA = [];
  const appliedB = [];
  let resyncRequestsB = 0;
  let serverCanonical = null;
  const studentA = new wbClsMod.WorkbenchClassroomSync({
    role: 'student',
    sessionId: 'aula-unc-01',
    onApplyState: (s) => appliedA.push(s),
  });
  const studentB = new wbClsMod.WorkbenchClassroomSync({
    role: 'student',
    sessionId: 'aula-unc-01',
    onApplyState: (s) => appliedB.push(s),
    onRequestSnapshot: () => {
      resyncRequestsB++;
      if (serverCanonical) studentB.receiveEnvelope(serverCanonical);
    },
  });

  // Rev 1 (snapshot)
  const commit1 = teacher.buildTeacherCommit({ lab: 'network', snapshot: snapA, focusId: 'sw1:eth2', instruction: 'Paso 1', status: 'LINK_UP' });
  const env1 = { ...commit1, revision: 1 };
  teacher.markTeacherCommitAccepted(env1, snapA);
  serverCanonical = env1;
  studentA.receiveEnvelope(env1);
  studentB.receiveEnvelope(env1);

  // Rev 2 (delta: desconectar p2)
  const commit2 = teacher.buildTeacherCommit({ lab: 'network', snapshot: snapB, focusId: 'sw1:eth2', instruction: 'P02 desconectado', status: 'LINK_DOWN' });
  if (commit2.type !== 'delta') throw new Error(`Rev 2 debía ser delta compacto, fue ${commit2.type}`);
  const env2 = { ...commit2, revision: 2 };
  teacher.markTeacherCommitAccepted(env2, snapB);
  serverCanonical = { ...env2, type: 'snapshot', payload: { snapshot: snapB, focusId: 'sw1:eth2', instruction: 'P02 desconectado', status: 'LINK_DOWN' } };
  studentA.receiveEnvelope(env2);
  studentB.receiveEnvelope(env2);

  if (studentA.localRevision !== 2 || studentB.localRevision !== 2) {
    throw new Error('Ambos alumnos deben estar sincronizados en rev 2');
  }
  if (appliedA[appliedA.length - 1].snapshot.ports.p2 !== null || appliedB[appliedB.length - 1].snapshot.ports.p2 !== null) {
    throw new Error('Delta rev 2 no replicó desconexión en ambos alumnos');
  }

  // Duplicado rev 2 y sesión ajena -> ignorados sin reaplicar
  const dupRes = studentA.receiveEnvelope(env2);
  const forRes = studentA.receiveEnvelope({ ...env2, session: 'aula-ajena', revision: 99 });
  if (dupRes.action !== 'duplicate_ignored' || forRes.action !== 'ignored_foreign_session') {
    throw new Error(`Deduplicación/sesión falló: ${JSON.stringify({ dupRes, forRes })}`);
  }
  if (studentA.metrics.duplicatesIgnored !== 1 || studentA.metrics.foreignSessionIgnored !== 1) {
    throw new Error('Contadores de duplicado/sesión ajena inconsistentes');
  }

  // Simular pérdida de rev 3 en alumno B y entrega de rev 4 (baseRevision: 3) -> detecta hueco y recupera por instantánea
  const snapC = { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1', p2: 'c2' }, arp: {} };
  const commit3 = teacher.buildTeacherCommit({ lab: 'network', snapshot: snapC, focusId: 'sw1:eth2', instruction: 'Deshacer', status: 'UNDO' });
  const env3 = { ...commit3, revision: 3 };
  teacher.markTeacherCommitAccepted(env3, snapC);
  studentA.receiveEnvelope(env3); // A recibe rev 3, B la pierde

  const snapD = { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1', p2: 'c2' }, arp: { '192.0.2.20': '02:bb' } };
  const commit4 = teacher.buildTeacherCommit({ lab: 'network', snapshot: snapD, focusId: 'sw1:eth1', instruction: 'Ping OK', status: 'OK' });
  const env4 = { ...commit4, revision: 4 };
  teacher.markTeacherCommitAccepted(env4, snapD);
  serverCanonical = { ...env4, type: 'snapshot', payload: { snapshot: snapD, focusId: 'sw1:eth1', instruction: 'Ping OK', status: 'OK' } };
  studentA.receiveEnvelope(env4);
  const gapRes = studentB.receiveEnvelope(env4);
  if (gapRes.action !== 'gap_detected_resync' || resyncRequestsB !== 1 || studentB.localRevision !== 4) {
    throw new Error(`Recuperación de hueco en alumno B falló: ${JSON.stringify({ gapRes, resyncRequestsB, revB: studentB.localRevision })}`);
  }

  // Desconexión marca réplica desactualizada conservando último estado coherente; práctica local no se sobreescribe ni reenvía
  studentA.handleDisconnect();
  if (studentA.syncStatus !== 'stale' || studentA.localRevision !== 4) {
    throw new Error('Desconexión debía marcar stale conservando rev 4');
  }
  studentA.enterLocalPractice();
  const commit5 = teacher.buildTeacherCommit({ lab: 'atom', snapshot: { schema: 'parallax.workbench.atom.v1', atomic: { z: 6, n: 6, e: 6 } }, focusId: 'atom.nucleus', status: 'LAB_SWITCH' });
  const env5 = { ...commit5, revision: 5 };
  teacher.markTeacherCommitAccepted(env5, commit5.payload.snapshot);
  const defRes = studentA.receiveEnvelope(env5);
  if (defRes.action !== 'deferred_local_practice' || studentA.localRevision !== 4 || studentA.pendingRemoteRevision !== 5) {
    throw new Error(`Práctica local no debía sobreescribirse: ${JSON.stringify({ defRes, rev: studentA.localRevision, pend: studentA.pendingRemoteRevision })}`);
  }
  studentA.setConnected(true);
  if (studentA.syncStatus !== 'local_practice') {
    throw new Error('Al reconectar en práctica local no debe auto-reenviar ni sobrescribir sin acción del alumno');
  }

  // Integración en holo.html y ost/classroom.js
  const ostClsTxt = fs.readFileSync(path.join(webRoot, 'ost/classroom.js'), 'utf8');
  for (const tok of ['onWorkbench', 'onWorkbenchAck', 'X-Parallax-Client', 'claimTeacherSession', 'fetchWorkbenchSnapshot', 'commitWorkbenchEnvelope', '/api/workbench/commit']) {
    if (!ostClsTxt.includes(tok)) throw new Error(`Falta extensión Entrega 3 (${tok}) en web/ost/classroom.js`);
  }
  for (const tok of ['WorkbenchClassroomSync', 'applyRemoteSnapshot', 'publishMasterWorkbenchCommit', 'enterLocalPractice', 'resyncClassroom', 'inp-wb-session', 'onWorkbenchAck', 'completeSnapshotRequest', "searchParams.delete('token')"]) {
    if (!holoHtml.includes(tok)) throw new Error(`Falta integración Entrega 3 (${tok}) en web/holo.html`);
  }
}
console.log('[PASS] 34. Entrega 3 Aula Workbench HTTP/SSE validada (2 clientes, deduplicación, sesión ajena, hueco→instantánea, stale y práctica local)');

// 35. Auditoría adversaria: seguridad, casos límite de Aula SSE, Packet Journey preservado y fuzzing multi-mano
{
  const wbClsMod = await import('../CABE_2R_UNC/web/workbench/classroom.js');
  const htMod = await import('../CABE_2R_UNC/web/shared/handTracking.js');

  // 1. Rechazar caracteres de control, ANSI escape y snapshot corrupto con revision > 0
  const ctrlEnv = {
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-demo-01',
    revision: 1,
    baseRevision: 0,
    lab: 'network',
    type: 'snapshot',
    payload: { snapshot: { ok: true }, instruction: 'Linea1\nInyectada' },
  };
  if (wbClsMod.validateClassroomEnvelope(ctrlEnv).ok) throw new Error('Debe rechazar saltos de línea/control en instruction');
  const nullSnapEnv = {
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-demo-01',
    revision: 2,
    baseRevision: 1,
    lab: 'network',
    type: 'snapshot',
    payload: { snapshot: null, status: 'OK' },
  };
  if (wbClsMod.validateClassroomEnvelope(nullSnapEnv).reason !== 'BAD_SNAPSHOT') {
    throw new Error('Debe rechazar snapshot null con revision > 0');
  }

  // 2. Coalescencia de huecos concurrentes (ráfaga de deltas faltantes -> 1 sola petición de instantánea) + ACK stale->synced
  let snapRequests = 0;
  const appliedMeta = [];
  const stuEdge = new wbClsMod.WorkbenchClassroomSync({
    role: 'student',
    sessionId: 'aula-edge-01',
    onApplyState: (s) => appliedMeta.push(s),
    onRequestSnapshot: () => { snapRequests++; },
  });
  stuEdge.receiveEnvelope({
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-edge-01',
    revision: 1,
    baseRevision: 0,
    lab: 'network',
    type: 'snapshot',
    payload: { snapshot: { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1' } }, status: 'OK' },
  });
  // Cambio solo de foco/consigna -> hasStateChange === false (NO interrumpe Packet Journey local)
  stuEdge.receiveEnvelope({
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-edge-01',
    revision: 2,
    baseRevision: 1,
    lab: 'network',
    type: 'delta',
    payload: { focusId: 'sw1:eth2', instruction: 'Observa LED', status: 'FOCUS_SHARED' },
  });
  if (appliedMeta[appliedMeta.length - 1].hasStateChange !== false) {
    throw new Error('Commit solo de foco/consigna debe marcar hasStateChange=false para no detener Packet Journey');
  }

  // Ráfaga de 3 huecos antes de recibir snapshot -> debe coalescerse en 1 sola solicitud
  const g1 = stuEdge.receiveEnvelope({
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-edge-01',
    revision: 5,
    baseRevision: 4,
    lab: 'network',
    type: 'delta',
    payload: { delta: { ports: { p1: null } }, status: 'LINK_DOWN' },
  });
  const g2 = stuEdge.receiveEnvelope({
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-edge-01',
    revision: 6,
    baseRevision: 5,
    lab: 'network',
    type: 'delta',
    payload: { delta: { ports: { p1: 'c1' } }, status: 'LINK_UP' },
  });
  if (snapRequests !== 1 || g1.coalesced !== false || g2.coalesced !== true) {
    throw new Error(`Coalescencia de huecos falló: snapRequests=${snapRequests}, g1=${JSON.stringify(g1)}, g2=${JSON.stringify(g2)}`);
  }
  stuEdge.completeSnapshotRequest();
  stuEdge.receiveEnvelope({
    schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA,
    session: 'aula-edge-01',
    revision: 6,
    baseRevision: 5,
    lab: 'network',
    type: 'snapshot',
    payload: { snapshot: { schema: 'parallax.workbench.network.v1', ports: { p1: 'c1' } }, status: 'OK' },
  });

  // Desconexión + reconexión al día con workbench_ack -> sale de stale hacia synced sin duplicar estado
  stuEdge.handleDisconnect();
  if (stuEdge.syncStatus !== 'stale') throw new Error('Esperado stale tras desconexión');
  const ackRes = stuEdge.receiveAck({ schema: wbClsMod.WORKBENCH_CLASSROOM_SCHEMA, session: 'aula-edge-01', revision: 6 });
  if (ackRes.action !== 'ack_synced' || stuEdge.syncStatus !== 'synced') {
    throw new Error(`workbench_ack debía recuperar stale -> synced: ${JSON.stringify(ackRes)}`);
  }

  // 3. Fuzzing adversario de handTracking.js (entradas corruptas, timestamps regresivos, 3 manos, NaN) -> 0 excepciones
  const fuzzStab = new htMod.HandTrackingStabilizer();
  const hostileInputs = [
    [null, 10, 4 / 3],
    [undefined, 20, Number.NaN],
    [{}, 30, 0],
    [{ landmarks: [null, undefined] }, 40, -1],
    [{ landmarks: [[], [{ x: Number.NaN, y: Infinity }]] }, 50, 16 / 9],
    [{ landmarks: [Array(21).fill({ x: 0.5, y: 0.5 }), Array(21).fill({ x: 0.1, y: 0.1 }), Array(21).fill({ x: 0.9, y: 0.9 })], handednesses: [[{ score: Number.NaN }]] }, 25, 4 / 3],
    [{ landmarks: [] }, 25, 4 / 3],
    [{ landmarks: [] }, 999999, 4 / 3],
  ];
  for (const [det, ts, asp] of hostileInputs) {
    const out = fuzzStab.process(det, ts, asp);
    if (!out || typeof out.state !== 'string') throw new Error('Fuzzing handTracking devolvió estado inválido');
  }
  const swEmpty = fuzzStab.swapActiveHand();
  if (swEmpty.switched) throw new Error('swapActiveHand sin manos no debe reportar switched=true');
}
console.log('[PASS] 35. Auditoría adversaria validada (control chars, coalescencia de huecos, foco sin cortar tráfico, workbench_ack y fuzzing multi-mano)');

// 36. Opción 1 — Fiduciales 4x4 (ParallaxTag) + Pose 6-DoF + Hoja SVG imprimible (web/mediated/fiducials.js)
{
  const fidMod = await import('../CABE_2R_UNC/web/mediated/fiducials.js');

  // 1. Verificar distancia de Hamming >= 4 entre los 8 tags y sus 4 rotaciones (32 estados)
  const states = [];
  for (const tag of fidMod.PARALLAX_TAGS) {
    let cur = tag.code;
    for (let r = 0; r < 4; r++) {
      states.push({ id: tag.id, r, code: cur });
      cur = fidMod.rotateCode90CW(cur);
    }
  }
  for (let i = 0; i < states.length; i++) {
    for (let j = i + 1; j < states.length; j++) {
      const d = fidMod.hamming16(states[i].code, states[j].code);
      if (d < 4) {
        throw new Error(`Diccionario fiducial con Hamming < 4 entre (${states[i].id},${states[i].r}) y (${states[j].id},${states[j].r}): d=${d}`);
      }
    }
  }
  // Corrección de 1 bit
  const corrupted = fidMod.PARALLAX_TAGS[2].code ^ (1 << 7);
  const dec1 = fidMod.decodeFiducialBits(corrupted, 1);
  if (!dec1 || dec1.tag.id !== 2 || dec1.hamming !== 1) {
    throw new Error(`Corrección de 1 bit falló: ${JSON.stringify(dec1)}`);
  }

  // 2. Detección sintética frontal (Z=50 cm exacto), rotada 90° y en perspectiva con ruido
  const q0 = [[285.44, 145.44], [354.56, 145.44], [354.56, 214.56], [285.44, 214.56]];
  const d0 = fidMod.detectFiducials(fidMod.renderSyntheticFiducialFrame(640, 360, 2, q0, { noiseAmp: 6 }), { markerSizeM: 0.06 });
  if (d0.length !== 1 || d0[0].id !== 2 || !d0[0].pose || Math.abs(d0[0].pose.distanceCm - 50.0) > 1.2 || Math.abs(d0[0].pose.rollDeg) > 3) {
    throw new Error(`Detección fiducial frontal / 6-DoF inesperada: ${JSON.stringify(d0)}`);
  }

  const q90 = [q0[1], q0[2], q0[3], q0[0]];
  const d90 = fidMod.detectFiducials(fidMod.renderSyntheticFiducialFrame(640, 360, 2, q90, { noiseAmp: 4 }), { markerSizeM: 0.06 });
  if (d90.length !== 1 || d90[0].id !== 2 || d90[0].rotationDeg !== 90 || Math.abs(d90[0].pose.rollDeg - 90) > 3) {
    throw new Error(`Detección fiducial rotada 90° inesperada: ${JSON.stringify(d90)}`);
  }

  const qp = [[220, 90], [390, 108], [415, 275], [195, 260]];
  const dp = fidMod.detectFiducials(fidMod.renderSyntheticFiducialFrame(640, 360, 1, qp, { noiseAmp: 8 }), { markerSizeM: 0.06 });
  if (dp.length !== 1 || dp[0].id !== 1 || dp[0].lab !== 'atom' || !dp[0].pose || !(dp[0].pose.distanceCm > 10 && dp[0].pose.distanceCm < 40)) {
    throw new Error(`Detección fiducial en perspectiva inesperada: ${JSON.stringify(dp)}`);
  }

  // Cuadro vacío -> 0 falsos positivos
  const emptyFrame = { width: 160, height: 120, data: new Uint8ClampedArray(160 * 120 * 4).fill(200) };
  if (fidMod.detectFiducials(emptyFrame).length !== 0) {
    throw new Error('Cuadro uniforme no debe producir falsos positivos fiduciales');
  }

  // Hoja SVG imprimible válida
  const svgSheet = fidMod.buildPrintableFiducialSheetSvg([0, 1, 2, 3], { cellMm: 10 });
  if (!svgSheet.includes('<svg') || !svgSheet.includes('ID #2') || !svgSheet.includes('60x60 mm')) {
    throw new Error('Hoja SVG imprimible de fiduciales incompleta');
  }
}
console.log('[PASS] 36. Opción 1 — Fiduciales 4×4 ParallaxTag validados (Hamming >= 4, 1-bit ECC, 6-DoF Z=50cm±1cm, 90°/perspectiva y SVG)');

// 37. Opción 2 — Reconocimiento de texturas FAST-9 / BRIEF-128 + RANSAC (web/mediated/textureMatcher.js + integración UI)
{
  const texMod = await import('../CABE_2R_UNC/web/mediated/textureMatcher.js');
  const lib = new texMod.TextureLibrary();
  const cardPcb = texMod.renderSyntheticTextureCard(140, 110, 42);
  const cardAtom = texMod.renderSyntheticTextureCard(140, 110, 999);

  // Rechaza superficie lisa sin textura
  const blank = { width: 120, height: 90, data: new Uint8ClampedArray(120 * 90 * 4).fill(180) };
  const badReg = lib.registerTemplate({ id: 'blank', label: 'Mesa lisa', imageData: blank });
  if (badReg.ok || badReg.reason !== 'LOW_TEXTURE_DETAIL') {
    throw new Error(`Superficie lisa debía rechazarse: ${JSON.stringify(badReg)}`);
  }

  // Registrar textura PCB y emparejar bajo perspectiva + cambio de brillo
  const okReg = lib.registerTemplate({ id: 'pcb-sw', label: 'PCB Switch', lab: 'network', imageData: cardPcb });
  if (!okReg.ok || okReg.keypointCount < 20) {
    throw new Error(`Registro de textura PCB falló: ${JSON.stringify(okReg)}`);
  }
  const fPersp = texMod.warpImageIntoFrame(cardPcb, 320, 180, [[90, 32], [234, 38], [228, 146], [84, 140]], { brightnessGain: 0.82, brightnessOffset: -10 });
  const mPersp = lib.matchFrame(fPersp);
  if (!mPersp.matched || mPersp.templateId !== 'pcb-sw' || mPersp.inliers < 10) {
    throw new Error(`Emparejamiento de textura en perspectiva/oscuridad falló: ${JSON.stringify(mPersp)}`);
  }

  // Emparejar bajo rotación 22° + escala 0.85x
  const cx = 165, cy = 92, ang = (22 * Math.PI) / 180, sc = 0.85;
  const rotPt = (x, y) => [cx + (x * Math.cos(ang) - y * Math.sin(ang)) * sc, cy + (x * Math.sin(ang) + y * Math.cos(ang)) * sc];
  const fRot = texMod.warpImageIntoFrame(cardPcb, 320, 180, [rotPt(-70, -55), rotPt(70, -55), rotPt(70, 55), rotPt(-70, 55)]);
  const mRot = lib.matchFrame(fRot);
  if (!mRot.matched || mRot.templateId !== 'pcb-sw' || mRot.inliers < 8) {
    throw new Error(`Emparejamiento de textura rotada 22° falló: ${JSON.stringify(mRot)}`);
  }

  // Otra textura distinta NO debe dar falso positivo
  const fWrong = texMod.warpImageIntoFrame(cardAtom, 320, 180, [[90, 32], [230, 32], [230, 142], [90, 142]]);
  const mWrong = lib.matchFrame(fWrong);
  if (mWrong.matched) {
    throw new Error(`Textura ajena no debía coincidir con pcb-sw: ${JSON.stringify(mWrong)}`);
  }

  // Verificar integración en mediated.html, ost/classroom.js y holo.html
  const medTxt = fs.readFileSync(path.join(webRoot, 'mediated.html'), 'utf8');
  for (const tok of ['detectFiducials', 'buildPrintableFiducialSheetSvg', 'TextureLibrary', 'sel-vision-mode', 'btn-cap-tex', 'btn-dl-tags']) {
    if (!medTxt.includes(tok)) throw new Error(`Falta integración visión (${tok}) en web/mediated.html`);
  }
  const ostCls2 = fs.readFileSync(path.join(webRoot, 'ost/classroom.js'), 'utf8');
  if (!ostCls2.includes('onVision') || !ostCls2.includes('publishVisionEvent')) {
    throw new Error('Falta soporte SSE de visión (Opción 4) en web/ost/classroom.js');
  }
  if (!holoHtml.includes('vision-lan-status') || !holoHtml.includes('onVision(')) {
    throw new Error('Falta receptor SSE de visión (Opción 4) en web/holo.html');
  }
}
console.log('[PASS] 37. Opción 2 — Reconocimiento de texturas FAST/BRIEF-128 + RANSAC validado (perspectiva, rotación 22°, 0 falsos positivos e integración UI)');
