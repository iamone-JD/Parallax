/**
 * Parallax Vision — Opción 1: Detector de marcadores fiduciales 4×4 (ParallaxTag) y pose 6-DoF en JS puro.
 *
 * - Diccionario de 8 marcadores 4×4 con borde negro (cuadrícula 6×6), balanceados y con distancia
 *   de Hamming mínima >= 4 entre todos los pares y las 4 rotaciones (corrección de 1 bit garantizada).
 * - Umbral adaptativo por imagen integral O(W·H), extracción de cuadriláteros vía envolvente convexa,
 *   muestreo por homografía (`homography.js`) y estimación real de pose 6-DoF (posición en metros,
 *   orientación yaw/pitch/roll y cuaternión) usando el tamaño físico del marcador.
 * - Generador SVG imprimible 100% offline y renderizador sintético para pruebas y modo demo.
 *
 * Módulo ES puro sin dependencias externas ni acceso DOM.
 */

import { computeHomography, applyHomography, isValidQuad } from './homography.js';

export const FIDUCIAL_GRID_SIZE = 6; // 1 celda de borde negro + 4x4 bits de datos + 1 celda de borde

/**
 * Diccionario ParallaxTag 4×4 verificado matemáticamente:
 * - Cada fila y columna contiene bits negros y blancos (alto contraste en cualquier orientación).
 * - Distancia de Hamming >= 4 entre cualquiera de las 32 combinaciones (8 IDs × 4 rotaciones).
 */
export const PARALLAX_TAGS = Object.freeze([
  { id: 0, code: 0x113e, lab: 'arm', role: 'anchor_origin', label: 'Brazo 2R · Origen (0,0)' },
  { id: 1, code: 0x116b, lab: 'atom', role: 'lab_atom', label: 'Laboratorio Atómico' },
  { id: 2, code: 0x11a7, lab: 'network', role: 'lab_network', label: 'Red PBR · Switch 1U' },
  { id: 3, code: 0x11ce, lab: 'network', role: 'device_pc1', label: 'Estación PC-LAB-01' },
  { id: 4, code: 0x123d, lab: 'network', role: 'device_pc2', label: 'Estación PC-LAB-02' },
  { id: 5, code: 0x125b, lab: 'arm', role: 'cal_x', label: 'Calibración Eje +X' },
  { id: 6, code: 0x126e, lab: 'arm', role: 'cal_xy', label: 'Calibración +XY' },
  { id: 7, code: 0x1297, lab: 'arm', role: 'cal_y', label: 'Calibración Eje +Y' },
]);

export function rotateCode90CW(code16) {
  let out = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if ((code16 >> (r * 4 + c)) & 1) {
        out |= (1 << (c * 4 + (3 - r)));
      }
    }
  }
  return out;
}

export function hamming16(a, b) {
  let x = (a ^ b) & 0xffff;
  let n = 0;
  while (x) {
    x &= x - 1;
    n++;
  }
  return n;
}

// Precalcular las 32 entradas rotadas (8 marcadores × 4 rotaciones)
const ROTATED_DICT = [];
for (const tag of PARALLAX_TAGS) {
  let cur = tag.code;
  for (let rot = 0; rot < 4; rot++) {
    ROTATED_DICT.push({ tag, rot, code: cur });
    cur = rotateCode90CW(cur);
  }
}

/**
 * Decodifica una palabra de 16 bits contra PARALLAX_TAGS con tolerancia de hasta `maxHamming` (1 bit).
 */
export function decodeFiducialBits(bits16, maxHamming = 1) {
  let best = null;
  let bestDist = maxHamming + 1;
  for (const entry of ROTATED_DICT) {
    const d = hamming16(bits16, entry.code);
    if (d < bestDist) {
      bestDist = d;
      best = entry;
      if (d === 0) break;
    }
  }
  if (!best || bestDist > maxHamming) return null;
  return {
    tag: best.tag,
    rotationStepsCW: best.rot,
    hamming: bestDist,
  };
}

/**
 * Devuelve la matriz 6×6 (0 = negro, 1 = blanco) de un ParallaxTag para dibujo o SVG imprimible.
 */
export function getFiducialMatrix(tagId) {
  const tag = PARALLAX_TAGS.find((t) => t.id === tagId);
  if (!tag) return null;
  const grid = Array.from({ length: 6 }, () => new Uint8Array(6));
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      grid[r + 1][c + 1] = (tag.code >> (r * 4 + c)) & 1;
    }
  }
  return { tag, grid };
}

/**
 * Construye una hoja SVG imprimible autocontenida con marcadores ParallaxTag (zona blanca tranquila + etiqueta).
 * Útil para descargar como Blob `image/svg+xml` e imprimir en hoja A4/Carta.
 */
export function buildPrintableFiducialSheetSvg(tagIds = [0, 1, 2, 3], opts = {}) {
  const ids = tagIds.filter((id) => PARALLAX_TAGS.some((t) => t.id === id));
  const cellMm = Math.max(6, Number(opts.cellMm) || 10); // 6 celdas × 10 mm = 60 mm (6 cm) por marcador
  const tagMm = cellMm * 6;
  const quietMm = cellMm * 1.4;
  const cardW = tagMm + quietMm * 2;
  const cardH = cardW + 14;
  const cols = 2;
  const rows = Math.max(1, Math.ceil(ids.length / cols));
  const margin = 12;
  const totalW = cols * cardW + (cols + 1) * margin;
  const totalH = rows * cardH + (rows + 1) * margin + 16;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}mm" height="${totalH}mm" viewBox="0 0 ${totalW} ${totalH}">`,
    `<rect x="0" y="0" width="${totalW}" height="${totalH}" fill="#ffffff"/>`,
    `<text x="${margin}" y="12" font-family="monospace" font-size="4.2" font-weight="bold" fill="#0b0d10">PARALLAX XR · HOJA DE MARCADORES FIDUCIALES (${tagMm}x${tagMm} mm · 100% ESCALA)</text>`,
  ];

  ids.forEach((id, idx) => {
    const info = getFiducialMatrix(id);
    if (!info) return;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = margin + col * (cardW + margin);
    const oy = 18 + margin + row * (cardH + margin);

    parts.push(`<rect x="${ox}" y="${oy}" width="${cardW}" height="${cardH}" fill="#ffffff" stroke="#cbd5e1" stroke-width="0.4" stroke-dasharray="2,2"/>`);
    const gx = ox + quietMm;
    const gy = oy + quietMm;
    // Fondo negro completo del marcador 6×6 y luego celdas blancas interiores
    parts.push(`<rect x="${gx}" y="${gy}" width="${tagMm}" height="${tagMm}" fill="#000000"/>`);
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (info.grid[r][c] === 1) {
          parts.push(`<rect x="${gx + c * cellMm}" y="${gy + r * cellMm}" width="${cellMm}" height="${cellMm}" fill="#ffffff"/>`);
        }
      }
    }
    parts.push(`<text x="${ox + cardW / 2}" y="${oy + cardH - 5.5}" text-anchor="middle" font-family="monospace" font-size="3.6" font-weight="bold" fill="#0b0d10">ID #${info.tag.id} · ${esc(info.tag.label)} (${tagMm} mm)</text>`);
  });

  parts.push('</svg>');
  return parts.join('\n');
}

/**
 * Renderiza un ParallaxTag sobre una imagen RGBA sintética (con rotación/perspectiva opcional)
 * para pruebas automatizadas y modo demo sin impresora.
 */
export function renderSyntheticFiducialFrame(width, height, tagId, quadPx, opts = {}) {
  const info = getFiducialMatrix(tagId);
  if (!info) return null;
  const bg = opts.bgLevel ?? 215;
  const fg = opts.fgLevel ?? 18;
  const white = opts.whiteLevel ?? 245;
  const noiseAmp = opts.noiseAmp ?? 0;

  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg;
    data[i + 1] = bg;
    data[i + 2] = bg;
    data[i + 3] = 255;
  }

  // Homografía inversa: píxel (u,v) -> coordenadas de cuadrícula [0..6, 0..6]
  const HpxToGrid = computeHomography(quadPx, [[0, 0], [6, 0], [6, 6], [0, 6]]);
  if (!HpxToGrid) return { width, height, data };

  const minX = Math.max(0, Math.floor(Math.min(...quadPx.map((p) => p[0])) - 2));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...quadPx.map((p) => p[0])) + 2));
  const minY = Math.max(0, Math.floor(Math.min(...quadPx.map((p) => p[1])) - 2));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...quadPx.map((p) => p[1])) + 2));

  let seed = (tagId + 1) * 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const g = applyHomography(HpxToGrid, x + 0.5, y + 0.5);
      if (!g || g.x < 0 || g.x >= 6 || g.y < 0 || g.y >= 6) continue;
      const c = Math.floor(g.x);
      const r = Math.floor(g.y);
      let lum = info.grid[r][c] === 1 ? white : fg;
      if (noiseAmp > 0) lum += rand() * noiseAmp;
      const idx = (y * width + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function toGrayscale(imageData) {
  const { width, height, data } = imageData;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < gray.length; p++, i += 4) {
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return gray;
}

function adaptiveDarkMask(gray, width, height, radius = 9, delta = 14) {
  const w1 = width + 1;
  const integ = new Int32Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOff = (y + 1) * w1;
    const prevOff = y * w1;
    const gOff = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += gray[gOff + x];
      integ[rowOff + x + 1] = integ[prevOff + x + 1] + rowSum;
    }
  }

  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const r0 = y0 * w1;
    const r1 = y1 * w1;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const area = (x1 - x0) * (y1 - y0);
      const sum = integ[r1 + x1] - integ[r0 + x1] - integ[r1 + x0] + integ[r0 + x0];
      if (gray[y * width + x] * area < sum - delta * area) {
        mask[y * width + x] = 1;
      }
    }
  }
  return mask;
}

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function convexHull(pts) {
  if (pts.length <= 3) return pts;
  const sorted = [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

function fitQuadFromHull(hull) {
  if (hull.length < 4) return null;
  let cx = 0;
  let cy = 0;
  for (const p of hull) { cx += p[0]; cy += p[1]; }
  cx /= hull.length;
  cy /= hull.length;

  // 1. Vértice más lejano al centroide -> diagonal máxima -> extremos perpendiculares
  let c0 = hull[0];
  let bestD = -1;
  for (const p of hull) {
    const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2;
    if (d > bestD) { bestD = d; c0 = p; }
  }
  let c2 = hull[0];
  bestD = -1;
  for (const p of hull) {
    const d = (p[0] - c0[0]) ** 2 + (p[1] - c0[1]) ** 2;
    if (d > bestD) { bestD = d; c2 = p; }
  }

  const pickPerp = (a, b) => {
    let posBest = null;
    let posVal = 0;
    let negBest = null;
    let negVal = 0;
    for (const p of hull) {
      const cr = cross(a, b, p);
      if (cr > posVal) { posVal = cr; posBest = p; }
      if (cr < negVal) { negVal = cr; negBest = p; }
    }
    return [posBest, negBest];
  };

  let [c1, c3] = pickPerp(c0, c2);
  if (!c1 || !c3) return null;
  // Segunda pasada ortogonal para exactitud en trapecios con perspectiva fuerte
  const [r0, r2] = pickPerp(c3, c1);
  if (r0 && r2) {
    const areaOrig = polygonArea([c0, c1, c2, c3]);
    const areaRef = polygonArea([r0, c1, r2, c3]);
    if (areaRef >= areaOrig * 0.99) {
      c0 = r0;
      c2 = r2;
    }
  }

  const quad = [c0, c1, c2, c3];
  // Ordenar en sentido horario en coordenadas de imagen (Y hacia abajo)
  const qcx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) * 0.25;
  const qcy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) * 0.25;
  quad.sort((a, b) => Math.atan2(a[1] - qcy, a[0] - qcx) - Math.atan2(b[1] - qcy, b[0] - qcx));
  return quad;
}

function sampleCellGray(gray, width, height, HgridToPx, col, row) {
  let sum = 0;
  let count = 0;
  for (const dy of [-0.22, 0, 0.22]) {
    for (const dx of [-0.22, 0, 0.22]) {
      const pt = applyHomography(HgridToPx, col + 0.5 + dx, row + 0.5 + dy);
      if (!pt) continue;
      const x = Math.round(pt.x);
      const y = Math.round(pt.y);
      if (x >= 0 && x < width && y >= 0 && y < height) {
        sum += gray[y * width + x];
        count++;
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1e-9;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function rotMatToQuat(r1, r2, r3) {
  // Matriz de rotación 3×3 cuyas columnas son r1, r2, r3
  const m00 = r1[0], m01 = r2[0], m02 = r3[0];
  const m10 = r1[1], m11 = r2[1], m12 = r3[1];
  const m20 = r1[2], m21 = r2[2], m22 = r3[2];
  const tr = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    qw = 0.25 * s;
    qx = (m21 - m12) / s;
    qy = (m02 - m20) / s;
    qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }
  return [
    Math.round(qx * 10000) / 10000,
    Math.round(qy * 10000) / 10000,
    Math.round(qz * 10000) / 10000,
    Math.round(qw * 10000) / 10000,
  ];
}

/**
 * Estima pose 6-DoF real (posición en metros + orientación SO(3)) de un marcador plano
 * a partir de sus 4 esquinas en píxeles [TL, TR, BR, BL], tamaño físico y parámetros intrínsecos.
 */
export function estimateMarkerPose6DoF(cornersPx, markerSizeM = 0.06, intrinsics = {}) {
  const half = Math.max(0.01, Number(markerSizeM) || 0.06) * 0.5;
  const imgW = Number(intrinsics.width) || 960;
  const imgH = Number(intrinsics.height) || 540;
  const fx = Number(intrinsics.fx) || imgW * 0.9;
  const fy = Number(intrinsics.fy) || fx;
  const cx = Number(intrinsics.cx ?? imgW * 0.5);
  const cy = Number(intrinsics.cy ?? imgH * 0.5);

  // Usar plano normalizado [-1, +1] (excelente condicionamiento numérico para DLT) y escalar por `half` al final
  const srcUnit = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const H = computeHomography(srcUnit, cornersPx);
  if (!H) return null;

  // K^-1 * H = [h1, h2, h3] en marco óptico de cámara (+X derecha, +Y abajo, +Z profundidad)
  const col = (c) => [
    (H[0 + c] - cx * H[6 + c]) / fx,
    (H[3 + c] - cy * H[6 + c]) / fy,
    H[6 + c],
  ];
  let h1 = col(0);
  let h2 = col(1);
  let t = col(2);

  // Asegurar que el marcador está delante de la cámara (Z > 0)
  if (t[2] < 0) {
    h1 = h1.map((v) => -v);
    h2 = h2.map((v) => -v);
    t = t.map((v) => -v);
  }
  const n1 = Math.hypot(h1[0], h1[1], h1[2]);
  const n2 = Math.hypot(h2[0], h2[1], h2[2]);
  const scale = (n1 + n2) * 0.5;
  if (!Number.isFinite(scale) || scale < 1e-6) return null;

  const r1 = norm3(h1.map((v) => v / scale));
  const dot12 = r1[0] * (h2[0] / scale) + r1[1] * (h2[1] / scale) + r1[2] * (h2[2] / scale);
  const r2 = norm3([
    h2[0] / scale - dot12 * r1[0],
    h2[1] / scale - dot12 * r1[1],
    h2[2] / scale - dot12 * r1[2],
  ]);
  const r3 = norm3(cross3(r1, r2));
  const posM = [(t[0] / scale) * half, -(t[1] / scale) * half, (t[2] / scale) * half]; // +Y arriba en metros

  if (!posM.every(Number.isFinite) || posM[2] <= 0.02 || posM[2] > 15) return null;

  const yawDeg = Math.atan2(r3[0], r3[2]) * (180 / Math.PI);
  const pitchDeg = Math.asin(Math.max(-1, Math.min(1, -r3[1]))) * (180 / Math.PI);
  const rollDeg = Math.atan2(r1[1], r1[0]) * (180 / Math.PI);

  return {
    positionM: posM.map((v) => Math.round(v * 10000) / 10000),
    distanceCm: Math.round(posM[2] * 1000) / 10,
    yawDeg: Math.round(yawDeg * 10) / 10,
    pitchDeg: Math.round(pitchDeg * 10) / 10,
    rollDeg: Math.round(rollDeg * 10) / 10,
    quaternion: rotMatToQuat(r1, r2, r3),
  };
}

/**
 * Detecta todos los marcadores ParallaxTag visibles en un ImageData (cuadro original sin DR).
 * Devuelve ID, etiqueta, laboratorio asociado, esquinas en píxeles originales y pose 6-DoF.
 */
export function detectFiducials(imageData, opts = {}) {
  const { width, height } = imageData;
  const origWidth = opts.origWidth || width;
  const origHeight = opts.origHeight || height;
  const markerSizeM = opts.markerSizeM || 0.06;
  const maxHamming = opts.maxHamming ?? 1;
  const minContrast = opts.minContrast ?? 28;
  const minAreaPx = opts.minAreaPx ?? Math.max(160, Math.round(width * height * 0.0028));
  const maxAreaPx = opts.maxAreaPx ?? Math.round(width * height * 0.65);

  const gray = toGrayscale(imageData);
  const mask = adaptiveDarkMask(gray, width, height, opts.adaptRadius ?? 9, opts.adaptDelta ?? 12);
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  const detections = [];
  const seenIds = new Set();
  const scaleX = origWidth / width;
  const scaleY = origHeight / height;

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let count = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    const boundary = [];

    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      let isBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (x > 0) {
        if (mask[p - 1]) { if (!visited[p - 1]) { visited[p - 1] = 1; queue[tail++] = p - 1; } }
        else isBorder = true;
      }
      if (x + 1 < width) {
        if (mask[p + 1]) { if (!visited[p + 1]) { visited[p + 1] = 1; queue[tail++] = p + 1; } }
        else isBorder = true;
      }
      if (y > 0) {
        if (mask[p - width]) { if (!visited[p - width]) { visited[p - width] = 1; queue[tail++] = p - width; } }
        else isBorder = true;
      }
      if (y + 1 < height) {
        if (mask[p + width]) { if (!visited[p + width]) { visited[p + width] = 1; queue[tail++] = p + width; } }
        else isBorder = true;
      }
      if (isBorder) boundary.push([x, y]);
    }

    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    const bboxArea = bboxW * bboxH;
    if (bboxW < 14 || bboxH < 14 || bboxArea < minAreaPx || bboxArea > maxAreaPx || count < 48) {
      continue;
    }

    const hull = convexHull(boundary);
    if (hull.length < 4) continue;
    const quad = fitQuadFromHull(hull);
    if (!quad || !isValidQuad(quad, 8, 90)) continue;

    const quadArea = polygonArea(quad);
    const hullArea = polygonArea(hull);
    if (quadArea < minAreaPx || quadArea > maxAreaPx || hullArea > quadArea * 1.24) {
      continue;
    }

    // Verificar relación razonable entre los 4 lados del cuadrilátero
    const edges = [];
    for (let i = 0; i < 4; i++) {
      const a = quad[i];
      const b = quad[(i + 1) % 4];
      edges.push(Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const minEdge = Math.min(...edges);
    const maxEdge = Math.max(...edges);
    if (minEdge < 12 || maxEdge / minEdge > 3.2) continue;

    const HgridToPx = computeHomography([[0, 0], [6, 0], [6, 6], [0, 6]], quad);
    if (!HgridToPx) continue;

    const borderVals = [];
    const innerVals = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const val = sampleCellGray(gray, width, height, HgridToPx, c, r);
        if (r === 0 || r === 5 || c === 0 || c === 5) borderVals.push(val);
        else innerVals.push(val);
      }
    }

    const borderMean = borderVals.reduce((s, v) => s + v, 0) / borderVals.length;
    const sortedInner = [...innerVals].sort((a, b) => a - b);
    const darkInnerMean = sortedInner.slice(0, 6).reduce((s, v) => s + v, 0) / 6;
    const brightInnerMean = sortedInner.slice(-6).reduce((s, v) => s + v, 0) / 6;
    const contrast = brightInnerMean - Math.max(borderMean, darkInnerMean);
    if (contrast < minContrast) continue;

    const thr = (Math.min(borderMean, darkInnerMean) + brightInnerMean) * 0.5;
    let darkBorderCount = 0;
    for (const bv of borderVals) {
      if (bv < thr + 14) darkBorderCount++;
    }
    if (darkBorderCount < 18) continue;

    let bits16 = 0;
    for (let i = 0; i < 16; i++) {
      if (innerVals[i] >= thr) bits16 |= (1 << i);
    }

    const decoded = decodeFiducialBits(bits16, maxHamming);
    if (!decoded || seenIds.has(decoded.tag.id)) continue;
    seenIds.add(decoded.tag.id);

    // Rotar las 4 esquinas a la orientación canónica [TL, TR, BR, BL] del marcador (0°)
    const rot = decoded.rotationStepsCW;
    const canonicalQuad = [0, 1, 2, 3].map((i) => {
      const src = quad[(i + rot) % 4];
      return [
        Math.round(src[0] * scaleX * 10) / 10,
        Math.round(src[1] * scaleY * 10) / 10,
      ];
    });
    const centerPx = [
      Math.round((canonicalQuad[0][0] + canonicalQuad[1][0] + canonicalQuad[2][0] + canonicalQuad[3][0]) * 2.5) / 10,
      Math.round((canonicalQuad[0][1] + canonicalQuad[1][1] + canonicalQuad[2][1] + canonicalQuad[3][1]) * 2.5) / 10,
    ];
    const pose = estimateMarkerPose6DoF(canonicalQuad, markerSizeM, {
      width: origWidth,
      height: origHeight,
      fx: opts.fx,
      fy: opts.fy,
    });
    const confidence = Math.max(0.5, Math.min(0.99, (contrast / 140) * (decoded.hamming === 0 ? 1.0 : 0.86)));

    detections.push({
      id: decoded.tag.id,
      tagKey: `tag-${decoded.tag.id}`,
      label: decoded.tag.label,
      lab: decoded.tag.lab,
      role: decoded.tag.role,
      hamming: decoded.hamming,
      rotationDeg: rot * 90,
      confidence: Math.round(confidence * 1000) / 1000,
      cornersPx: canonicalQuad,
      centerPx,
      pose,
    });
  }

  detections.sort((a, b) => b.confidence - a.confidence);
  return detections;
}
