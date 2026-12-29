/**
 * Parallax Vision — Opción 2: Reconocimiento de texturas y láminas impresas en JS puro
 * (FAST-9 + Orientación IC + Descriptor BRIEF-128 rotado + Lowe Ratio Test + RANSAC DLT).
 *
 * Reutiliza `computeHomography`, `applyHomography` e `isValidQuad` de `./homography.js`.
 * Permite registrar texturas/láminas en vivo desde la cámara (sin códigos binarios) y localizarlas
 * bajo traslación, rotación, cambios moderados de escala/iluminación y perspectiva.
 *
 * Módulo ES puro sin dependencias externas ni acceso DOM.
 */

import { computeHomography, applyHomography, isValidQuad } from './homography.js';

const CIRCLE16 = [
  [0, -3], [1, -3], [2, -2], [3, -1],
  [3, 0], [3, 1], [2, 2], [1, 3],
  [0, 3], [-1, 3], [-2, 2], [-3, 1],
  [-3, 0], [-3, -1], [-2, -2], [-1, -3],
];

// Patrón determinista de 128 pares de muestreo binario (radio máx. 9 px) para descriptor BRIEF-128 rotado
const BRIEF_PAIRS = (() => {
  const pairs = new Int8Array(128 * 4);
  let s = 0x51a7c3d1;
  const nextRand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const gauss = () => {
    // Aproximación Irwin-Hall (suma de 3 uniformes) acotada en [-9, 9]
    const v = (nextRand() + nextRand() + nextRand() - 1.5) * 6.0;
    return Math.max(-9, Math.min(9, Math.round(v)));
  };
  for (let i = 0; i < 128; i++) {
    let x1 = gauss(), y1 = gauss(), x2 = gauss(), y2 = gauss();
    if (x1 === x2 && y1 === y2) x2 = Math.max(-9, Math.min(9, x2 + 2));
    pairs[i * 4] = x1;
    pairs[i * 4 + 1] = y1;
    pairs[i * 4 + 2] = x2;
    pairs[i * 4 + 3] = y2;
  }
  return pairs;
})();

function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function hamming128(descA, offA, descB, offB) {
  return (
    popcount32(descA[offA] ^ descB[offB]) +
    popcount32(descA[offA + 1] ^ descB[offB + 1]) +
    popcount32(descA[offA + 2] ^ descB[offB + 2]) +
    popcount32(descA[offA + 3] ^ descB[offB + 3])
  );
}

function toBlurredGray(imageData) {
  const { width, height, data } = imageData;
  const raw = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < raw.length; p++, i += 4) {
    raw[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  const out = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      out[p] = (
        raw[p - width - 1] + (raw[p - width] << 1) + raw[p - width + 1] +
        (raw[p - 1] << 1) + (raw[p] << 2) + (raw[p + 1] << 1) +
        raw[p + width - 1] + (raw[p + width] << 1) + raw[p + width + 1]
      ) >> 4;
    }
  }
  return out;
}

function downsampleGray(gray, width, height, scale) {
  const nw = Math.max(32, Math.round(width * scale));
  const nh = Math.max(32, Math.round(height * scale));
  const dst = new Uint8Array(nw * nh);
  const invX = width / nw;
  const invY = height / nh;
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(height - 1, Math.floor(y * invY));
    const sRow = sy * width;
    const dRow = y * nw;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.floor(x * invX));
      dst[dRow + x] = gray[sRow + sx];
    }
  }
  return { gray: dst, width: nw, height: nh };
}

/**
 * Detector de esquinas FAST-9 con supresión de no-máximos 3×3 y distribución uniforme por celdas.
 */
export function detectFastKeypoints(gray, width, height, opts = {}) {
  const threshold = opts.threshold ?? 20;
  const maxKeypoints = opts.maxKeypoints ?? 140;
  const border = 11; // margen seguro para descriptor BRIEF de radio 9 + rotación
  if (width < border * 2 + 4 || height < border * 2 + 4) return [];

  const offsets = CIRCLE16.map(([dx, dy]) => dy * width + dx);
  const scores = new Int16Array(width * height);
  const rawPts = [];

  for (let y = border; y < height - border; y++) {
    const row = y * width;
    for (let x = border; x < width - border; x++) {
      const p = row + x;
      const c = gray[p];
      const hi = c + threshold;
      const lo = c - threshold;

      // Rechazo rápido en 4 puntos cardinales (0, 4, 8, 12)
      let bright4 = 0;
      let dark4 = 0;
      const v0 = gray[p + offsets[0]];
      const v4 = gray[p + offsets[4]];
      const v8 = gray[p + offsets[8]];
      const v12 = gray[p + offsets[12]];
      if (v0 > hi) bright4++; else if (v0 < lo) dark4++;
      if (v4 > hi) bright4++; else if (v4 < lo) dark4++;
      if (v8 > hi) bright4++; else if (v8 < lo) dark4++;
      if (v12 > hi) bright4++; else if (v12 < lo) dark4++;
      if (bright4 < 3 && dark4 < 3) continue;

      // Verificar arco contiguo >= 9 píxeles más claros o más oscuros
      let runB = 0;
      let runD = 0;
      let maxB = 0;
      let maxD = 0;
      let sadB = 0;
      let sadD = 0;
      for (let i = 0; i < 25; i++) {
        const v = gray[p + offsets[i & 15]];
        if (v > hi) {
          runB++;
          if (runB > maxB) maxB = runB;
          if (i < 16) sadB += v - hi;
          runD = 0;
        } else if (v < lo) {
          runD++;
          if (runD > maxD) maxD = runD;
          if (i < 16) sadD += lo - v;
          runB = 0;
        } else {
          runB = 0;
          runD = 0;
        }
      }

      if (maxB >= 9 || maxD >= 9) {
        const sc = Math.max(maxB >= 9 ? sadB : 0, maxD >= 9 ? sadD : 0);
        scores[p] = sc;
        rawPts.push({ x, y, p, score: sc });
      }
    }
  }

  // Supresión de no-máximos 3×3
  const nms = [];
  for (const pt of rawPts) {
    const p = pt.p;
    const sc = pt.score;
    if (
      sc >= scores[p - 1] && sc > scores[p + 1] &&
      sc >= scores[p - width] && sc > scores[p + width] &&
      sc >= scores[p - width - 1] && sc >= scores[p - width + 1] &&
      sc > scores[p + width - 1] && sc > scores[p + width + 1]
    ) {
      nms.push(pt);
    }
  }

  // Reparto equilibrado en grilla 4×3 para evitar concentración en una sola zona
  const cols = 4;
  const rows = 3;
  const buckets = Array.from({ length: cols * rows }, () => []);
  for (const pt of nms) {
    const bx = Math.min(cols - 1, Math.floor((pt.x / width) * cols));
    const by = Math.min(rows - 1, Math.floor((pt.y / height) * rows));
    buckets[by * cols + bx].push(pt);
  }
  const perBucket = Math.max(4, Math.ceil((maxKeypoints * 1.15) / (cols * rows)));
  const selected = [];
  for (const b of buckets) {
    b.sort((a, c) => c.score - a.score);
    for (let i = 0; i < Math.min(b.length, perBucket); i++) selected.push(b[i]);
  }
  selected.sort((a, b) => b.score - a.score);
  return selected.slice(0, maxKeypoints);
}

/**
 * Calcula orientación por centroide de intensidad (IC Angle) y descriptor binario BRIEF-128 rotado.
 */
export function computeOrbDescriptors(gray, width, height, keypoints, coordScale = 1.0) {
  const count = keypoints.length;
  const descriptors = new Uint32Array(count * 4);
  const outKps = new Array(count);

  for (let k = 0; k < count; k++) {
    const kp = keypoints[k];
    const cx = kp.x;
    const cy = kp.y;

    // Orientación IC en ventana circular de radio 6
    let m10 = 0;
    let m01 = 0;
    for (let dy = -6; dy <= 6; dy++) {
      const row = (cy + dy) * width;
      const dxMax = Math.floor(Math.sqrt(36 - dy * dy));
      for (let dx = -dxMax; dx <= dxMax; dx++) {
        const lum = gray[row + cx + dx];
        m10 += dx * lum;
        m01 += dy * lum;
      }
    }
    const angle = Math.atan2(m01, m10);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const baseOff = k * 4;
    for (let word = 0; word < 4; word++) {
      let bits = 0;
      const startBit = word * 32;
      for (let b = 0; b < 32; b++) {
        const pi = (startBit + b) * 4;
        const x1 = BRIEF_PAIRS[pi];
        const y1 = BRIEF_PAIRS[pi + 1];
        const x2 = BRIEF_PAIRS[pi + 2];
        const y2 = BRIEF_PAIRS[pi + 3];

        const sx1 = Math.max(1, Math.min(width - 2, cx + Math.round(x1 * cosA - y1 * sinA)));
        const sy1 = Math.max(1, Math.min(height - 2, cy + Math.round(x1 * sinA + y1 * cosA)));
        const sx2 = Math.max(1, Math.min(width - 2, cx + Math.round(x2 * cosA - y2 * sinA)));
        const sy2 = Math.max(1, Math.min(height - 2, cy + Math.round(x2 * sinA + y2 * cosA)));

        // Suavizado local de 5 puntos en cada extremo del par BRIEF (estabilidad ante rotación y escala)
        const o1 = sy1 * width + sx1;
        const o2 = sy2 * width + sx2;
        const p1 = gray[o1] + gray[o1 - 1] + gray[o1 + 1] + gray[o1 - width] + gray[o1 + width];
        const p2 = gray[o2] + gray[o2 - 1] + gray[o2 + 1] + gray[o2 - width] + gray[o2 + width];
        if (p1 < p2) bits |= (1 << b);
      }
      descriptors[baseOff + word] = bits >>> 0;
    }

    outKps[k] = {
      x: cx * coordScale,
      y: cy * coordScale,
      score: kp.score,
      angle,
    };
  }
  return { keypoints: outKps, descriptors };
}

/**
 * Emparejador Hamming con Lowe's Ratio Test (rechaza patrones repetitivos ambiguos).
 */
export function matchDescriptors(tplDesc, tplCount, qryDesc, qryCount, opts = {}) {
  const maxHamming = opts.maxHamming ?? 36;
  const ratio = opts.ratio ?? 0.80;
  const matches = [];

  for (let qi = 0; qi < qryCount; qi++) {
    const qOff = qi * 4;
    let bestD = 129;
    let secondD = 129;
    let bestTi = -1;

    for (let ti = 0; ti < tplCount; ti++) {
      const d = hamming128(qryDesc, qOff, tplDesc, ti * 4);
      if (d < bestD) {
        secondD = bestD;
        bestD = d;
        bestTi = ti;
      } else if (d < secondD) {
        secondD = d;
      }
    }

    if (bestTi >= 0 && bestD <= maxHamming && bestD <= secondD * ratio) {
      matches.push({ tplIdx: bestTi, qryIdx: qi, dist: bestD });
    }
  }
  matches.sort((a, b) => a.dist - b.dist);
  return matches;
}

function isConvexPositiveQuad(pts) {
  if (!isValidQuad(pts, 10, 120)) return false;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cr > 0) pos++;
    else if (cr < 0) neg++;
  }
  return pos === 4 || neg === 4;
}

/**
 * Verificación geométrica RANSAC usando `computeHomography` de `homography.js`.
 * Garantiza que los inliers forman una proyección planar físicamente coherente.
 */
export function verifyMatchesRansac(tplKps, qryKps, matches, tplW, tplH, qryW, qryH, opts = {}) {
  const iterations = opts.iterations ?? 90;
  const reprojThresh = opts.reprojThresh ?? 5.5;
  const minInliers = opts.minInliers ?? 10;
  if (matches.length < Math.max(6, minInliers)) return null;

  const poolSize = Math.min(matches.length, 64);
  const threshSq = reprojThresh * reprojThresh;
  const tplCorners = [[0, 0], [tplW, 0], [tplW, tplH], [0, tplH]];

  let seed = 0x1a2b3c4d;
  const nextInt = (max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };

  let bestH = null;
  let bestInliers = 0;
  let bestCorners = null;

  for (let it = 0; it < iterations; it++) {
    // Elegir 4 índices distintos dentro de los mejores emparejamientos
    const chosen = [];
    let tries = 0;
    while (chosen.length < 4 && tries < 24) {
      tries++;
      const idx = nextInt(poolSize);
      if (!chosen.includes(idx)) chosen.push(idx);
    }
    if (chosen.length < 4) continue;

    const src4 = chosen.map((i) => {
      const k = tplKps[matches[i].tplIdx];
      return [k.x, k.y];
    });
    const dst4 = chosen.map((i) => {
      const k = qryKps[matches[i].qryIdx];
      return [k.x, k.y];
    });
    const H = computeHomography(src4, dst4);
    if (!H) continue;

    // Comprobar coherencia geométrica de las 4 esquinas proyectadas
    const proj = [];
    let okProj = true;
    for (const [cx, cy] of tplCorners) {
      const p = applyHomography(H, cx, cy);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) { okProj = false; break; }
      if (p.x < -qryW * 0.45 || p.x > qryW * 1.45 || p.y < -qryH * 0.45 || p.y > qryH * 1.45) {
        okProj = false;
        break;
      }
      proj.push([p.x, p.y]);
    }
    if (!okProj || !isConvexPositiveQuad(proj)) continue;

    // Contar inliers sobre todos los emparejamientos candidatos
    let inliers = 0;
    for (let i = 0; i < matches.length; i++) {
      const tk = tplKps[matches[i].tplIdx];
      const qk = qryKps[matches[i].qryIdx];
      const est = applyHomography(H, tk.x, tk.y);
      if (!est) continue;
      const dx = est.x - qk.x;
      const dy = est.y - qk.y;
      if (dx * dx + dy * dy <= threshSq) inliers++;
    }

    if (inliers > bestInliers) {
      bestInliers = inliers;
      bestH = H;
      bestCorners = proj;
      if (bestInliers >= Math.max(minInliers + 12, Math.floor(matches.length * 0.72))) break;
    }
  }

  if (!bestH || bestInliers < minInliers) return null;
  const inlierRatio = bestInliers / Math.max(1, matches.length);
  if (inlierRatio < 0.28 && bestInliers < minInliers + 4) return null;

  return {
    H: bestH,
    inliers: bestInliers,
    totalMatches: matches.length,
    inlierRatio: Math.round(inlierRatio * 1000) / 1000,
    cornersPx: bestCorners,
  };
}

/**
 * Extrae características multi-escala (1.0× y 0.72×) para una plantilla de referencia.
 */
export function buildTextureTemplate(imageData, meta = {}) {
  const { width, height } = imageData;
  const gray = toBlurredGray(imageData);
  const kps1 = detectFastKeypoints(gray, width, height, { threshold: meta.threshold ?? 18, maxKeypoints: 120 });
  const orb1 = computeOrbDescriptors(gray, width, height, kps1, 1.0);

  let allKps = orb1.keypoints;
  let allDesc = orb1.descriptors;

  if (width >= 88 && height >= 88) {
    const ds = downsampleGray(gray, width, height, 0.80);
    const kps2 = detectFastKeypoints(ds.gray, ds.width, ds.height, { threshold: meta.threshold ?? 16, maxKeypoints: 65 });
    if (kps2.length > 0) {
      const orb2 = computeOrbDescriptors(ds.gray, ds.width, ds.height, kps2, width / ds.width);
      allKps = orb1.keypoints.concat(orb2.keypoints);
      allDesc = new Uint32Array((orb1.keypoints.length + orb2.keypoints.length) * 4);
      allDesc.set(orb1.descriptors, 0);
      allDesc.set(orb2.descriptors, orb1.descriptors.length);
    }
  }

  return {
    id: String(meta.id || `tex-${Date.now().toString(36)}`).slice(0, 48),
    label: String(meta.label || 'Textura registrada').slice(0, 64),
    lab: ['arm', 'atom', 'network'].includes(meta.lab) ? meta.lab : null,
    width,
    height,
    keypoints: allKps,
    descriptors: allDesc,
    keypointCount: allKps.length,
  };
}

/**
 * Biblioteca de texturas registradas en memoria con emparejamiento rápido por fotograma.
 */
export class TextureLibrary {
  constructor(opts = {}) {
    this.minTemplateKeypoints = opts.minTemplateKeypoints ?? 12;
    this.minInliers = opts.minInliers ?? 8;
    this.templates = new Map();
  }

  registerTemplate({ id, label, lab = null, imageData, threshold = 18 }) {
    if (!imageData || !imageData.data || imageData.width < 32 || imageData.height < 32) {
      return { ok: false, reason: 'INVALID_IMAGE' };
    }
    const tpl = buildTextureTemplate(imageData, { id, label, lab, threshold });
    if (tpl.keypointCount < this.minTemplateKeypoints) {
      return {
        ok: false,
        reason: 'LOW_TEXTURE_DETAIL',
        keypointCount: tpl.keypointCount,
        message: `Muy pocos detalles visuales (${tpl.keypointCount} < ${this.minTemplateKeypoints}). Apunta a una lámina o superficie con más contraste.`,
      };
    }
    this.templates.set(tpl.id, tpl);
    return {
      ok: true,
      id: tpl.id,
      label: tpl.label,
      lab: tpl.lab,
      keypointCount: tpl.keypointCount,
    };
  }

  removeTemplate(id) {
    return this.templates.delete(id);
  }

  clear() {
    this.templates.clear();
  }

  listTemplates() {
    return [...this.templates.values()].map((t) => ({
      id: t.id,
      label: t.label,
      lab: t.lab,
      width: t.width,
      height: t.height,
      keypointCount: t.keypointCount,
    }));
  }

  /**
   * Busca cualquiera de las texturas registradas en un cuadro de cámara.
   */
  matchFrame(imageData, opts = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const { width, height } = imageData;
    const origWidth = opts.origWidth || width;
    const origHeight = opts.origHeight || height;
    const scaleX = origWidth / width;
    const scaleY = origHeight / height;

    if (this.templates.size === 0) {
      return { matched: false, reason: 'NO_TEMPLATES', keypointCount: 0, processingMs: 0 };
    }

    const gray = toBlurredGray(imageData);
    const qryKpsRaw = detectFastKeypoints(gray, width, height, {
      threshold: opts.threshold ?? 16,
      maxKeypoints: opts.maxKeypoints ?? 150,
    });
    if (qryKpsRaw.length < 8) {
      const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      return { matched: false, reason: 'LOW_FRAME_FEATURES', keypointCount: qryKpsRaw.length, processingMs: Math.round(ms * 10) / 10 };
    }

    const qryOrb = computeOrbDescriptors(gray, width, height, qryKpsRaw, 1.0);
    let bestResult = null;

    for (const tpl of this.templates.values()) {
      const matches = matchDescriptors(
        tpl.descriptors,
        tpl.keypointCount,
        qryOrb.descriptors,
        qryOrb.keypoints.length,
        { maxHamming: opts.maxHamming ?? 42, ratio: opts.ratio ?? 0.84 },
      );
      const ransac = verifyMatchesRansac(
        tpl.keypoints,
        qryOrb.keypoints,
        matches,
        tpl.width,
        tpl.height,
        width,
        height,
        { minInliers: opts.minInliers ?? this.minInliers, reprojThresh: opts.reprojThresh ?? 5.5 },
      );
      if (!ransac) continue;
      if (!bestResult || ransac.inliers > bestResult.inliers) {
        bestResult = { tpl, ransac };
      }
    }

    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    if (!bestResult) {
      return {
        matched: false,
        reason: 'NO_MATCH',
        keypointCount: qryOrb.keypoints.length,
        processingMs: Math.round(ms * 10) / 10,
      };
    }

    const { tpl, ransac } = bestResult;
    const cornersPx = ransac.cornersPx.map(([x, y]) => [
      Math.round(x * scaleX * 10) / 10,
      Math.round(y * scaleY * 10) / 10,
    ]);
    const centerPx = [
      Math.round((cornersPx[0][0] + cornersPx[1][0] + cornersPx[2][0] + cornersPx[3][0]) * 2.5) / 10,
      Math.round((cornersPx[0][1] + cornersPx[1][1] + cornersPx[2][1] + cornersPx[3][1]) * 2.5) / 10,
    ];
    const confidence = Math.max(
      0.5,
      Math.min(0.99, (ransac.inliers / 26) * 0.65 + ransac.inlierRatio * 0.35),
    );

    return {
      matched: true,
      templateId: tpl.id,
      label: tpl.label,
      lab: tpl.lab,
      inliers: ransac.inliers,
      totalMatches: ransac.totalMatches,
      inlierRatio: ransac.inlierRatio,
      confidence: Math.round(confidence * 1000) / 1000,
      cornersPx,
      centerPx,
      H: ransac.H,
      keypointCount: qryOrb.keypoints.length,
      processingMs: Math.round(ms * 10) / 10,
    };
  }
}

/**
 * Genera una tarjeta con textura geométrica/circuito rica en esquinas para pruebas deterministas.
 */
export function renderSyntheticTextureCard(width, height, seed = 42) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 235;
    data[i + 1] = 238;
    data[i + 2] = 242;
    data[i + 3] = 255;
  }
  let s = (seed * 2654435761) >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const drawRect = (x0, y0, rw, rh, lum) => {
    const xa = Math.max(0, Math.floor(x0));
    const ya = Math.max(0, Math.floor(y0));
    const xb = Math.min(width, Math.ceil(x0 + rw));
    const yb = Math.min(height, Math.ceil(y0 + rh));
    for (let y = ya; y < yb; y++) {
      for (let x = xa; x < xb; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = lum;
        data[idx + 1] = lum;
        data[idx + 2] = lum;
      }
    }
  };
  // Borde tipo ficha técnica + bloques asimétricos tipo trazas PCB / esquema científico
  drawRect(4, 4, width - 8, 4, 24);
  drawRect(4, height - 8, width - 8, 4, 24);
  drawRect(4, 4, 4, height - 8, 24);
  drawRect(width - 8, 4, 4, height - 8, 24);
  for (let k = 0; k < 28; k++) {
    const rx = 14 + rand() * (width - 44);
    const ry = 14 + rand() * (height - 44);
    const rw = 8 + rand() * 18;
    const rh = 8 + rand() * 18;
    const lum = k % 3 === 0 ? 20 : (k % 3 === 1 ? 65 : 245);
    drawRect(rx, ry, rw, rh, lum);
    if (k % 2 === 0) drawRect(rx + 3, ry + 3, Math.max(3, rw - 6), Math.max(3, rh - 6), lum < 100 ? 235 : 25);
  }
  return { width, height, data };
}

/**
 * Proyecta una imagen fuente dentro de una escena destino usando homografía (para pruebas de rotación/escala/perspectiva).
 */
export function warpImageIntoFrame(srcImg, dstWidth, dstHeight, dstQuad, opts = {}) {
  const bg = opts.bgLevel ?? 160;
  const gain = opts.brightnessGain ?? 1.0;
  const offset = opts.brightnessOffset ?? 0;
  const data = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg;
    data[i + 1] = bg;
    data[i + 2] = bg;
    data[i + 3] = 255;
  }
  const HdstToSrc = computeHomography(
    dstQuad,
    [[0, 0], [srcImg.width, 0], [srcImg.width, srcImg.height], [0, srcImg.height]],
  );
  if (!HdstToSrc) return { width: dstWidth, height: dstHeight, data };

  const minX = Math.max(0, Math.floor(Math.min(...dstQuad.map((p) => p[0])) - 1));
  const maxX = Math.min(dstWidth - 1, Math.ceil(Math.max(...dstQuad.map((p) => p[0])) + 1));
  const minY = Math.max(0, Math.floor(Math.min(...dstQuad.map((p) => p[1])) - 1));
  const maxY = Math.min(dstHeight - 1, Math.ceil(Math.max(...dstQuad.map((p) => p[1])) + 1));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const sp = applyHomography(HdstToSrc, x + 0.5, y + 0.5);
      if (!sp || sp.x < 0 || sp.x >= srcImg.width - 1 || sp.y < 0 || sp.y >= srcImg.height - 1) continue;
      const sx0 = Math.floor(sp.x);
      const sy0 = Math.floor(sp.y);
      const fx = sp.x - sx0;
      const fy = sp.y - sy0;
      const i00 = (sy0 * srcImg.width + sx0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcImg.width * 4;
      const i11 = i01 + 4;
      const dIdx = (y * dstWidth + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v0 = srcImg.data[i00 + c] * (1 - fx) + srcImg.data[i10 + c] * fx;
        const v1 = srcImg.data[i01 + c] * (1 - fx) + srcImg.data[i11 + c] * fx;
        const val = (v0 * (1 - fy) + v1 * fy) * gain + offset;
        data[dIdx + c] = Math.max(0, Math.min(255, val));
      }
    }
  }
  return { width: dstWidth, height: dstHeight, data };
}
