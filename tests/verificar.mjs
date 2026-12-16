/**
 * Suite de pruebas automatizadas para Parallax (Laboratorio 2R).
 * Verifica sintaxis JS, cinemática directa (fk), cinemática inversa (solveIK),
 * generador GLB binario dinámico, exportación CSV y codificador QR ISO/IEC 18004.
 *
 * Uso: node tests/verificar.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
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
const { sampleTrajectory, isPeaceGesture } = new Function(
  holoHtml.slice(trajStart, trajEnd) + '\nreturn { sampleTrajectory, isPeaceGesture };',
)();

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
