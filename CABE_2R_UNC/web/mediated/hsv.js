/**
 * Segmentación HSV y componentes conexos para seguimiento de ficha física en mesa.
 * Analiza siempre el cuadro original reducido y devuelve píxeles en escala original
 * compatibles con el contrato `parallax.perception.v1`.
 */

export const COLOR_PRESETS = {
  orange: { label: 'Naranja', hCenter: 22, hTol: 18, sMin: 0.45, vMin: 0.32 },
  yellow: { label: 'Amarillo', hCenter: 54, hTol: 18, sMin: 0.42, vMin: 0.40 },
  green: { label: 'Verde', hCenter: 132, hTol: 26, sMin: 0.35, vMin: 0.25 },
  cyan: { label: 'Cian', hCenter: 192, hTol: 22, sMin: 0.40, vMin: 0.30 },
  magenta: { label: 'Magenta', hCenter: 325, hTol: 24, sMin: 0.38, vMin: 0.28 },
};

export function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function hueDistanceDeg(h1, h2) {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Muestrea un parche 5x5 alrededor de (px, py) en la imagen de análisis
 * para calibrar automáticamente el color HSV de la ficha bajo la iluminación real.
 */
export function sampleColorAt(imageData, px, py, radius = 2) {
  const { width, height, data } = imageData;
  let sinSum = 0;
  let cosSum = 0;
  let sSum = 0;
  let vSum = 0;
  let count = 0;
  const cx = Math.max(0, Math.min(width - 1, Math.round(px)));
  const cy = Math.max(0, Math.min(height - 1, Math.round(py)));

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const idx = (y * width + x) * 4;
      const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
      const rad = (h * Math.PI) / 180;
      sinSum += Math.sin(rad);
      cosSum += Math.cos(rad);
      sSum += s;
      vSum += v;
      count++;
    }
  }
  if (!count) return { ...COLOR_PRESETS.orange };
  let hMean = (Math.atan2(sinSum / count, cosSum / count) * 180) / Math.PI;
  if (hMean < 0) hMean += 360;
  const sMean = sSum / count;
  const vMean = vSum / count;
  return {
    label: 'Muestreado',
    hCenter: Math.round(hMean),
    hTol: 20,
    sMin: Math.max(0.22, Number((sMean * 0.58).toFixed(2))),
    vMin: Math.max(0.18, Number((vMean * 0.52).toFixed(2))),
  };
}

/**
 * Detecta la ficha física por umbral HSV + componente conexo mayor.
 * Revierte escala/recorte de análisis a píxeles de captura original (origWidth x origHeight).
 * Ante ausencia u oclusión devuelve { state: 'lost', center_px: null }.
 */
export function detectTokenHSV(imageData, opts = {}) {
  const { width, height, data } = imageData;
  const origWidth = opts.origWidth || width;
  const origHeight = opts.origHeight || height;
  const cropX = opts.cropX || 0;
  const cropY = opts.cropY || 0;
  const hCenter = opts.hCenter ?? 22;
  const hTol = opts.hTol ?? 18;
  const sMin = opts.sMin ?? 0.45;
  const vMin = opts.vMin ?? 0.32;
  const minAreaPx = opts.minAreaPx ?? Math.max(18, Math.round(width * height * 0.00045));
  const maxAreaPx = opts.maxAreaPx ?? Math.round(width * height * 0.25);
  const roiFn = typeof opts.roiFn === 'function' ? opts.roiFn : null;

  const total = width * height;
  const mask = new Uint8Array(total);
  const visited = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (roiFn && !roiFn(x, y)) continue;
      const idx = p * 4;
      const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
      if (s >= sMin && v >= vMin && hueDistanceDeg(h, hCenter) <= hTol) {
        mask[p] = 1;
      }
    }
  }

  let best = null;
  let secondArea = 0;
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;

    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;
      area++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0 && mask[p - 1] && !visited[p - 1]) { visited[p - 1] = 1; queue[tail++] = p - 1; }
      if (x + 1 < width && mask[p + 1] && !visited[p + 1]) { visited[p + 1] = 1; queue[tail++] = p + 1; }
      if (y > 0 && mask[p - width] && !visited[p - width]) { visited[p - width] = 1; queue[tail++] = p - width; }
      if (y + 1 < height && mask[p + width] && !visited[p + width]) { visited[p + width] = 1; queue[tail++] = p + width; }
    }

    if (area < minAreaPx || area > maxAreaPx) continue;
    if (!best || area > best.area) {
      if (best && best.area > secondArea) secondArea = best.area;
      best = { area, cx: sumX / area, cy: sumY / area, minX, minY, maxX, maxY };
    } else if (area > secondArea) {
      secondArea = area;
    }
  }

  if (!best) {
    return {
      state: 'lost',
      center_px: null,
      area_px: 0,
      bbox_px: null,
      ambiguous: false,
    };
  }

  const scaleX = origWidth / width;
  const scaleY = origHeight / height;
  const ambiguous = secondArea > best.area * 0.78;
  return {
    state: 'tracked',
    center_px: [
      Math.round((best.cx * scaleX + cropX) * 10) / 10,
      Math.round((best.cy * scaleY + cropY) * 10) / 10,
    ],
    area_px: best.area,
    bbox_px: [
      Math.round(best.minX * scaleX + cropX),
      Math.round(best.minY * scaleY + cropY),
      Math.round((best.maxX - best.minX + 1) * scaleX),
      Math.round((best.maxY - best.minY + 1) * scaleY),
    ],
    ambiguous,
  };
}
