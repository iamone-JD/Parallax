/**
 * Calibración plana por homografía 2D (DLT de 4 puntos) en JS puro sin dependencias.
 * Mapea píxeles originales de captura (u, v) <-> plano métrico del tablero (x, y) en cm.
 */

function cross2(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/**
 * Rechaza cuadriláteros con puntos repetidos o 3 puntos colineales.
 */
export function isValidQuad(pts, minDist = 1e-3, minArea = 1e-2) {
  if (!Array.isArray(pts) || pts.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const p = pts[i];
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
    for (let j = i + 1; j < 4; j++) {
      if (Math.hypot(p[0] - pts[j][0], p[1] - pts[j][1]) < minDist) return false;
    }
  }
  const triples = [
    [0, 1, 2],
    [0, 1, 3],
    [0, 2, 3],
    [1, 2, 3],
  ];
  for (const [i, j, k] of triples) {
    if (Math.abs(cross2(pts[i], pts[j], pts[k])) < minArea) return false;
  }
  return true;
}

function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Calcula matriz homografía 3x3 (h8 = 1) que lleva srcPts -> dstPts.
 * Devuelve arreglo plano de 9 números o null si la geometría es degenerada.
 */
export function computeHomography(srcPts, dstPts) {
  if (!isValidQuad(srcPts) || !isValidQuad(dstPts)) return null;
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = srcPts[i];
    const [x, y] = dstPts[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear8(A, b);
  if (!h || h.some((val) => !Number.isFinite(val))) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H, u, v) {
  const w = H[6] * u + H[7] * v + H[8];
  if (Math.abs(w) < 1e-12) return null;
  return {
    x: (H[0] * u + H[1] * v + H[2]) / w,
    y: (H[3] * u + H[4] * v + H[5]) / w,
  };
}

export function invertHomography(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const Hc = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = [A, D, G, B, E, Hc, C, F, I].map((v) => v / det);
  const scale = Math.abs(inv[8]) > 1e-12 ? inv[8] : 1;
  return inv.map((v) => v / scale);
}

/**
 * Evalúa pares de validación [{ pixel: [u, v], expectedCm: [x, y] }].
 * Criterio del plan: mediana <= 1.0 cm y reporte del máximo.
 */
export function evaluateCalibration(H, pairs, thresholdCm = 1.0) {
  const errors = pairs.map(({ pixel, expectedCm }) => {
    const est = applyHomography(H, pixel[0], pixel[1]);
    if (!est) return Infinity;
    return Math.hypot(est.x - expectedCm[0], est.y - expectedCm[1]);
  });
  const sorted = [...errors].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianCm = sorted.length
    ? sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2
    : Infinity;
  const maxCm = sorted.length ? sorted[sorted.length - 1] : Infinity;
  return {
    errors,
    medianCm,
    maxCm,
    pass: Number.isFinite(medianCm) && medianCm <= thresholdCm,
  };
}

export function pointInQuad(u, v, quad) {
  if (!quad || quad.length !== 4) return true;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]);
    if (c > 0) pos++;
    else if (c < 0) neg++;
  }
  return pos === 0 || neg === 0;
}
