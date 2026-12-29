/**
 * Módulo de estabilización, validación anatómica y gestos invariantes a escala para Parallax XR.
 *
 * Resuelve los falsos positivos y "puntos extraños" frecuentes en MediaPipe Hands:
 * - Valida confianza de lateralidad (handedness) y proporciones anatómicas reales de la palma
 *   (descarta micro-manos fantasma en fondos/rostros, colapsos lineales y "dedos estirados").
 * - Aplica filtro One-Euro adaptativo (bajo temblor en reposo, baja latencia al mover rápido)
 *   sobre los 21 landmarks con recorte de picos por fotograma (outlier guard).
 * - Exige confirmación multi-cuadro para adquirir mano/pellizco y ofrece ventana de gracia breve
 *   ante 1–3 fotogramas perdidos para no soltar objetos bruscamente.
 * - Normaliza el pellizco (pulgar #4 – índice #8) y el gesto ✌️ por el tamaño real de la palma
 *   corregido por relación de aspecto del video (funciona igual cerca o lejos de la cámara).
 *
 * Módulo ES puro sin dependencias externas ni acceso DOM.
 */

export const HAND_TRACKING_DEFAULTS = Object.freeze({
  minHandDetectionConfidence: 0.72,
  minHandPresenceConfidence: 0.70,
  minTrackingConfidence: 0.68,
  minHandednessScore: 0.65,
  minPalmScale: 0.055,
  maxPalmScale: 0.62,
  minPalmAspect: 0.25,
  maxPalmAspect: 1.95,
  minPalmAreaRatio: 0.08,
  maxReachMultiplier: 3.8,
  maxSegmentMultiplier: 1.45,
  pinchEngageRatio: 0.34,
  pinchReleaseRatio: 0.46,
  acquireFrames: 2,
  pinchConfirmFrames: 2,
  graceMs: 130,
  maxSingleFrameJumpMul: 1.65,
  oneEuroMinCutoff: 1.4,
  oneEuroBeta: 6.0,
  oneEuroDCutoff: 1.0,
});

const PALM_ANCHOR_INDICES = [0, 5, 9, 13, 17];
const FINGER_CHAINS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20],
];

export function aspectDist(a, b, aspect = 4 / 3) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Valida la coherencia anatómica y numérica de 21 landmarks de MediaPipe Hands.
 * Rechaza falsos positivos sobre rostros, ropa, fondos o picos de un solo fotograma.
 */
export function validateHandLandmarks(rawLm, opts = {}) {
  const cfg = { ...HAND_TRACKING_DEFAULTS, ...(opts.cfg || {}) };
  const aspect = Number.isFinite(opts.aspect) && opts.aspect > 0.2 ? opts.aspect : (4 / 3);
  const handednessScore = opts.handednessScore === undefined || opts.handednessScore === null
    ? 1.0
    : Number(opts.handednessScore);

  if (!Array.isArray(rawLm) || rawLm.length < 21) {
    return { valid: false, reason: 'INCOMPLETE_LANDMARKS' };
  }
  if (!Number.isFinite(handednessScore) || handednessScore < cfg.minHandednessScore) {
    return { valid: false, reason: 'LOW_CONFIDENCE', handednessScore };
  }

  for (let i = 0; i < 21; i++) {
    const pt = rawLm[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      return { valid: false, reason: 'NON_FINITE' };
    }
    if (pt.x < -0.12 || pt.x > 1.12 || pt.y < -0.12 || pt.y > 1.12) {
      return { valid: false, reason: 'OUT_OF_FRAME' };
    }
  }

  const wrist = rawLm[0];
  const indexMcp = rawLm[5];
  const middleMcp = rawLm[9];
  const pinkyMcp = rawLm[17];

  const palmLen = aspectDist(wrist, middleMcp, aspect);
  const palmWidth = aspectDist(indexMcp, pinkyMcp, aspect);
  const palmScale = Math.max(palmLen, palmWidth);

  if (palmLen < 0.025 || palmScale < cfg.minPalmScale || palmScale > cfg.maxPalmScale) {
    return { valid: false, reason: 'BAD_PALM_SCALE', palmScale, palmLen, palmWidth };
  }

  const palmAspect = palmWidth / Math.max(palmLen, 1e-4);
  if (palmAspect < cfg.minPalmAspect || palmAspect > cfg.maxPalmAspect) {
    return { valid: false, reason: 'BAD_PALM_ASPECT', palmAspect, palmScale };
  }

  // Área 2D del triángulo de palma (#0, #5, #17): descarta falsos positivos colineales sobre bordes/cables
  const v1x = (indexMcp.x - wrist.x) * aspect;
  const v1y = indexMcp.y - wrist.y;
  const v2x = (pinkyMcp.x - wrist.x) * aspect;
  const v2y = pinkyMcp.y - wrist.y;
  const palmTriArea = Math.abs(v1x * v2y - v1y * v2x) * 0.5;
  if (palmTriArea < palmScale * palmScale * cfg.minPalmAreaRatio) {
    return { valid: false, reason: 'COLLAPSED_PALM', palmTriArea, palmScale };
  }

  // Verificar alcance máximo desde muñeca y continuidad de segmentos óseos
  const maxReach = palmScale * cfg.maxReachMultiplier;
  for (let i = 1; i < 21; i++) {
    if (aspectDist(wrist, rawLm[i], aspect) > maxReach) {
      return { valid: false, reason: 'ANATOMICAL_SPIKE', landmarkIndex: i };
    }
  }

  const maxSeg = palmScale * cfg.maxSegmentMultiplier;
  for (const chain of FINGER_CHAINS) {
    for (let k = 1; k < chain.length; k++) {
      const a = rawLm[chain[k - 1]];
      const b = rawLm[chain[k]];
      if (aspectDist(a, b, aspect) > maxSeg) {
        return { valid: false, reason: 'BROKEN_BONE', pair: [chain[k - 1], chain[k]] };
      }
    }
  }

  let cx = 0;
  let cy = 0;
  for (const idx of PALM_ANCHOR_INDICES) {
    cx += rawLm[idx].x;
    cy += rawLm[idx].y;
  }
  cx /= PALM_ANCHOR_INDICES.length;
  cy /= PALM_ANCHOR_INDICES.length;

  return {
    valid: true,
    reason: 'OK',
    palmScale,
    palmLen,
    palmWidth,
    palmAspect,
    palmCenter: { x: cx, y: cy },
    handednessScore,
  };
}

/**
 * Detector de gesto ✌️ invariante a escala y relación de aspecto.
 */
export function detectPeaceGesture(lm, aspect = 4 / 3, palmScaleOpt = null) {
  if (!Array.isArray(lm) || lm.length < 21) return false;
  const palmScale = palmScaleOpt && palmScaleOpt > 0.02
    ? palmScaleOpt
    : Math.max(aspectDist(lm[0], lm[9], aspect), aspectDist(lm[5], lm[17], aspect), 0.14);

  const extMargin = Math.max(0.02, palmScale * 0.18);
  const indexUp = lm[8].y < lm[6].y - extMargin && lm[6].y < lm[5].y + extMargin * 0.4;
  const middleUp = lm[12].y < lm[10].y - extMargin && lm[10].y < lm[9].y + extMargin * 0.4;
  const ringDown = lm[16].y > lm[14].y;
  const pinkyDown = lm[20].y > lm[18].y;
  const spread = aspectDist(lm[8], lm[12], aspect) > Math.max(0.038, palmScale * 0.24);
  return indexUp && middleUp && ringDown && pinkyDown && spread;
}

function smoothingAlpha(dt, cutoff) {
  const tau = 1 / (2 * Math.PI * Math.max(1e-4, cutoff));
  return 1 / (1 + tau / Math.max(1e-4, dt));
}

class OneEuroFilter1D {
  constructor(minCutoff, beta, dCutoff) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
  }

  reset() {
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
  }

  filter(x, dt) {
    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = x;
      this.dxPrev = 0;
      return x;
    }
    const safeDt = Math.max(1 / 240, Math.min(0.12, dt));
    const dx = (x - this.xPrev) / safeDt;
    const aD = smoothingAlpha(safeDt, this.dCutoff);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingAlpha(safeDt, cutoff);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

/**
 * Estabilizador temporal completo para seguimiento de mano con webcam.
 * Filtra los 21 landmarks con One-Euro, bloquea picos atípicos de un fotograma,
 * requiere confirmación al adquirir una nueva mano y calcula pellizco invariante a distancia.
 */
export class HandTrackingStabilizer {
  constructor(opts = {}) {
    this.cfg = { ...HAND_TRACKING_DEFAULTS, ...opts };
    this.filtersX = Array.from(
      { length: 21 },
      () => new OneEuroFilter1D(this.cfg.oneEuroMinCutoff, this.cfg.oneEuroBeta, this.cfg.oneEuroDCutoff),
    );
    this.filtersY = Array.from(
      { length: 21 },
      () => new OneEuroFilter1D(this.cfg.oneEuroMinCutoff, this.cfg.oneEuroBeta, this.cfg.oneEuroDCutoff),
    );
    this.reset();
  }

  reset() {
    for (let i = 0; i < 21; i++) {
      this.filtersX[i].reset();
      this.filtersY[i].reset();
    }
    this.tracking = false;
    this.validStreak = 0;
    this.pinchStreak = 0;
    this.pinching = false;
    this.lastValidTs = -Infinity;
    this.lastFrameTs = -Infinity;
    this.lastLandmarks = null;
    this.lastPalmScale = 0.16;
    this.lastPalmCenter = { x: 0.5, y: 0.5 };
    this.lastConfidence = 0;
    this.lastPinchRatio = 1.0;
    this.rejectedFrames = 0;
    this.clampedSpikes = 0;
  }

  /**
   * Procesa el resultado crudo de MediaPipe HandLandmarker (o landmarks directos).
   * @param {object|null} detection - Resultado de `detectForVideo()` o `{ landmarks, handednesses }`
   * @param {number} nowMs - Timestamp monotónico en milisegundos
   * @param {number} aspect - Relación de aspecto videoWidth / videoHeight
   */
  process(detection, nowMs, aspect = 4 / 3) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : (4 / 3);
    const rawLm = detection && Array.isArray(detection.landmarks) && detection.landmarks.length > 0
      ? detection.landmarks[0]
      : null;
    const handednessScore = (
      detection &&
      Array.isArray(detection.handednesses) &&
      Array.isArray(detection.handednesses[0]) &&
      detection.handednesses[0][0] &&
      Number.isFinite(detection.handednesses[0][0].score)
    ) ? detection.handednesses[0][0].score : 1.0;

    if (!rawLm) {
      return this._handleInvalid(nowMs, 'NO_HAND');
    }

    const check = validateHandLandmarks(rawLm, {
      aspect: safeAspect,
      handednessScore,
      cfg: this.cfg,
    });
    if (!check.valid) {
      this.rejectedFrames++;
      return this._handleInvalid(nowMs, check.reason);
    }

    this.validStreak++;
    if (!this.tracking && this.validStreak < this.cfg.acquireFrames) {
      // Pre-alimentar filtros sin exponer todavía la mano hasta confirmar estabilidad
      const dtPre = Number.isFinite(this.lastFrameTs) ? (nowMs - this.lastFrameTs) / 1000 : (1 / 30);
      this.lastFrameTs = nowMs;
      const preLm = [];
      for (let i = 0; i < 21; i++) {
        preLm.push({
          x: this.filtersX[i].filter(rawLm[i].x, dtPre),
          y: this.filtersY[i].filter(rawLm[i].y, dtPre),
          z: rawLm[i].z || 0,
        });
      }
      this.lastLandmarks = preLm;
      this.lastPalmScale = check.palmScale;
      return {
        state: 'acquiring',
        valid: false,
        reason: 'ACQUIRING',
        pinching: false,
        landmarks: null,
        confidence: handednessScore,
      };
    }

    const dt = Number.isFinite(this.lastFrameTs) ? (nowMs - this.lastFrameTs) / 1000 : (1 / 30);
    this.lastFrameTs = nowMs;
    this.lastValidTs = nowMs;
    this.tracking = true;

    const maxJump = Math.max(0.08, this.lastPalmScale * this.cfg.maxSingleFrameJumpMul);
    const filtered = [];
    let spikeCountThisFrame = 0;
    for (let i = 0; i < 21; i++) {
      let rx = rawLm[i].x;
      let ry = rawLm[i].y;
      if (this.lastLandmarks && dt < 0.12) {
        const prev = this.lastLandmarks[i];
        const jump = aspectDist({ x: rx, y: ry }, prev, safeAspect);
        if (jump > maxJump) {
          // Recortar pico atípico de un solo punto (evita dedos disparados a una esquina)
          const clampAlpha = 0.18;
          rx = prev.x + (rx - prev.x) * clampAlpha;
          ry = prev.y + (ry - prev.y) * clampAlpha;
          spikeCountThisFrame++;
          this.clampedSpikes++;
        }
      }
      filtered.push({
        x: this.filtersX[i].filter(rx, dt),
        y: this.filtersY[i].filter(ry, dt),
        z: rawLm[i].z || 0,
      });
    }

    const palmLen = aspectDist(filtered[0], filtered[9], safeAspect);
    const palmWidth = aspectDist(filtered[5], filtered[17], safeAspect);
    const palmScale = Math.max(0.04, palmLen, palmWidth);
    // Evaluar el ratio de pellizco sobre los landmarks validados (sin retardo de filtro dependiente de distancia)
    // respaldado por confirmación multi-cuadro (pinchConfirmFrames) e histéresis (0.34 / 0.46).
    const rawPinchDist = aspectDist(rawLm[4], rawLm[8], safeAspect);
    const pinchRatio = rawPinchDist / Math.max(0.04, check.palmScale);

    if (!this.pinching) {
      if (pinchRatio < this.cfg.pinchEngageRatio) {
        this.pinchStreak++;
        if (this.pinchStreak >= this.cfg.pinchConfirmFrames) {
          this.pinching = true;
        }
      } else {
        this.pinchStreak = 0;
      }
    } else if (pinchRatio > this.cfg.pinchReleaseRatio) {
      this.pinching = false;
      this.pinchStreak = 0;
    }

    let pcx = 0;
    let pcy = 0;
    for (const idx of PALM_ANCHOR_INDICES) {
      pcx += filtered[idx].x;
      pcy += filtered[idx].y;
    }
    pcx /= PALM_ANCHOR_INDICES.length;
    pcy /= PALM_ANCHOR_INDICES.length;

    const thumb = filtered[4];
    const index = filtered[8];
    const midX = 1 - (thumb.x + index.x) * 0.5;
    const midY = 1 - (thumb.y + index.y) * 0.5;

    this.lastLandmarks = filtered;
    this.lastPalmScale = palmScale;
    this.lastPalmCenter = { x: pcx, y: pcy };
    this.lastConfidence = handednessScore;
    this.lastPinchRatio = pinchRatio;

    return {
      state: 'tracking',
      valid: true,
      reason: spikeCountThisFrame > 0 ? 'SPIKE_CLAMPED' : 'OK',
      landmarks: filtered,
      palmScale,
      palmCenter: { x: pcx, y: pcy },
      palmMirror: { x: 1 - pcx, y: 1 - pcy },
      pinchMirror: { x: midX, y: midY },
      pinchRatio,
      pinching: this.pinching,
      peace: !this.pinching && detectPeaceGesture(filtered, safeAspect, palmScale),
      confidence: handednessScore,
      clampedSpikes: spikeCountThisFrame,
    };
  }

  _handleInvalid(nowMs, reason) {
    this.validStreak = 0;
    this.pinchStreak = 0;
    if (this.tracking && this.lastLandmarks && (nowMs - this.lastValidTs) <= this.cfg.graceMs) {
      const thumb = this.lastLandmarks[4];
      const index = this.lastLandmarks[8];
      return {
        state: 'grace',
        valid: true,
        reason,
        landmarks: this.lastLandmarks,
        palmScale: this.lastPalmScale,
        palmCenter: { ...this.lastPalmCenter },
        palmMirror: { x: 1 - this.lastPalmCenter.x, y: 1 - this.lastPalmCenter.y },
        pinchMirror: { x: 1 - (thumb.x + index.x) * 0.5, y: 1 - (thumb.y + index.y) * 0.5 },
        pinchRatio: this.lastPinchRatio,
        pinching: this.pinching,
        peace: false,
        confidence: this.lastConfidence,
        clampedSpikes: 0,
      };
    }

    const wasTracking = this.tracking;
    const wasPinching = this.pinching;
    this.tracking = false;
    this.pinching = false;
    this.lastLandmarks = null;
    for (let i = 0; i < 21; i++) {
      this.filtersX[i].reset();
      this.filtersY[i].reset();
    }
    return {
      state: 'lost',
      valid: false,
      reason,
      wasTracking,
      wasPinching,
      landmarks: null,
      pinching: false,
      peace: false,
      confidence: 0,
    };
  }
}
