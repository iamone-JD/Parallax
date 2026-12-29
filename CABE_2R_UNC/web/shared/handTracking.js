/**
 * Módulo de estabilización, validación anatómica, seguimiento multi-mano (hasta 2 manos)
 * y gestos invariantes a escala para Parallax XR.
 *
 * Resuelve dos problemas reales de seguimiento con webcam:
 * 1. Puntos extraños / falsos positivos:
 *    - Valida confianza de lateralidad (handedness) y proporciones anatómicas reales de la palma
 *      (escala, aspecto, área 2D del triángulo de palma #0-#5-#17 y continuidad ósea).
 *    - Aplica filtro One-Euro adaptativo independiente por mano con freno de picos de un cuadro.
 *    - Exige confirmación multi-cuadro para adquirir mano/pellizco y ventana de gracia breve.
 * 2. Bloqueo en mano pasiva (ej. sosteniendo un teléfono para grabar mientras la otra mano prueba):
 *    - Rastrea simultáneamente hasta 2 manos con emparejamiento 2×2 por identidad espacial
 *      (evita cruces de filtros cuando MediaPipe intercambia el orden de sus índices).
 *    - Si la mano #0 es inválida/parcial (ocluida por el teléfono) y la #1 es válida, adopta #1.
 *    - Si ambas son válidas, selecciona automáticamente la mano activa combinando movimiento,
 *      articulación pulgar-índice, apertura de palma, centralidad y área frontal; mantiene
 *      bloqueo anti-parpadeo durante arrastres reales y permite cambio manual 1-clic (`swapActiveHand`).
 *
 * Módulo ES puro sin dependencias externas ni acceso DOM.
 */

export const HAND_TRACKING_DEFAULTS = Object.freeze({
  numHands: 2,
  minHandDetectionConfidence: 0.64,
  minHandPresenceConfidence: 0.62,
  minTrackingConfidence: 0.60,
  minHandednessScore: 0.62,
  minPalmScale: 0.055,
  maxPalmScale: 0.60,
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
  maxMatchDist: 0.48,
  switchMargin: 0.12,
  switchConfirmFrames: 3,
  staticReleaseMs: 650,
});

const PALM_ANCHOR_INDICES = [0, 5, 9, 13, 17];
const FINGER_CHAINS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20],
];
const OPENNESS_PAIRS = [
  [5, 8],
  [9, 12],
  [13, 16],
  [17, 20],
];

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

export function aspectDist(a, b, aspect = 4 / 3) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Estima qué tan abierta/activa está la palma (0 = puño cerrado o agarrando teléfono, 1 = dedos desplegados).
 */
export function computeHandOpenness(lm, aspect = 4 / 3) {
  if (!Array.isArray(lm) || lm.length < 21) return 0;
  const wrist = lm[0];
  let sum = 0;
  for (const [mcpIdx, tipIdx] of OPENNESS_PAIRS) {
    const mcpDist = Math.max(0.02, aspectDist(wrist, lm[mcpIdx], aspect));
    const tipDist = aspectDist(wrist, lm[tipIdx], aspect);
    sum += clamp01((tipDist / mcpDist - 0.95) / 0.85);
  }
  return sum / OPENNESS_PAIRS.length;
}

/**
 * Penaliza manos pegadas a los bordes del encuadre (típica postura sosteniendo un teléfono)
 * y premia manos bien encuadradas dentro del área útil de trabajo.
 */
export function computeHandCentrality(palmCenter, palmScale = 0.16) {
  const cx = palmCenter.x;
  const cy = palmCenter.y;
  const radial = Math.hypot((cx - 0.5) * 1.45, (cy - 0.5) * 1.45);
  const centerScore = clamp01(1 - radial * 0.95);
  const edgeDist = Math.min(cx, 1 - cx, cy, 1 - cy);
  const edgeFactor = clamp01((edgeDist - 0.02) / 0.12) * 0.78 + 0.22;
  const oversizePenalty = palmScale > 0.42 ? clamp01(1 - (palmScale - 0.42) * 2.2) : 1.0;
  return clamp01(centerScore * edgeFactor * oversizePenalty);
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
  const palmAreaNorm = palmTriArea / Math.max(palmScale * palmScale, 1e-5);
  if (palmAreaNorm < cfg.minPalmAreaRatio) {
    return { valid: false, reason: 'COLLAPSED_PALM', palmTriArea, palmAreaNorm, palmScale };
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
    palmAreaNorm,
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

class HandSlot {
  constructor(id, cfg) {
    this.id = id;
    this.cfg = cfg;
    this.filtersX = Array.from(
      { length: 21 },
      () => new OneEuroFilter1D(cfg.oneEuroMinCutoff, cfg.oneEuroBeta, cfg.oneEuroDCutoff),
    );
    this.filtersY = Array.from(
      { length: 21 },
      () => new OneEuroFilter1D(cfg.oneEuroMinCutoff, cfg.oneEuroBeta, cfg.oneEuroDCutoff),
    );
    this.reset();
  }

  reset() {
    for (let i = 0; i < 21; i++) {
      this.filtersX[i].reset();
      this.filtersY[i].reset();
    }
    this.state = 'lost';
    this.tracking = false;
    this.validStreak = 0;
    this.pinchStreak = 0;
    this.pinching = false;
    this.pinchStartTs = -Infinity;
    this.lastPinchTransitionTs = -Infinity;
    this.lastValidTs = -Infinity;
    this.lastFrameTs = -Infinity;
    this.lastLandmarks = null;
    this.lastRawCenter = null;
    this.lastPalmScale = 0.16;
    this.lastPalmCenter = { x: 0.5, y: 0.5 };
    this.lastConfidence = 0;
    this.lastPinchRatio = 1.0;
    this.category = null;
    this.activity = 0;
    this.openness = 0;
    this.centrality = 0;
    this.clarity = 0;
    this.score = 0;
    this.staticDurationMs = 0;
    this.clampedSpikes = 0;
    this.lastResult = null;
  }

  isLive() {
    return this.tracking || this.validStreak > 0;
  }

  updateValid(rawLm, check, category, nowMs, aspect) {
    const prevRawCenter = this.lastRawCenter;
    const prevPinchRatio = this.lastPinchRatio;
    const rawPinchDist = aspectDist(rawLm[4], rawLm[8], aspect);
    const pinchRatio = rawPinchDist / Math.max(0.04, check.palmScale);

    this.validStreak++;
    this.category = category || this.category;

    if (!this.tracking && this.validStreak < this.cfg.acquireFrames) {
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
      this.lastPalmCenter = { ...check.palmCenter };
      this.lastRawCenter = { ...check.palmCenter };
      this.lastPinchRatio = pinchRatio;
      this.state = 'acquiring';
      this.lastResult = {
        slotId: this.id,
        state: 'acquiring',
        valid: false,
        reason: 'ACQUIRING',
        pinching: false,
        landmarks: null,
        confidence: check.handednessScore,
      };
      return this.lastResult;
    }

    const dt = Number.isFinite(this.lastFrameTs)
      ? Math.max(1 / 240, Math.min(0.25, (nowMs - this.lastFrameTs) / 1000))
      : (1 / 30);
    this.lastFrameTs = nowMs;
    this.lastValidTs = nowMs;
    this.tracking = true;
    this.state = 'tracking';

    const maxJump = Math.max(0.08, this.lastPalmScale * this.cfg.maxSingleFrameJumpMul);
    const filtered = [];
    let spikeCountThisFrame = 0;
    for (let i = 0; i < 21; i++) {
      let rx = rawLm[i].x;
      let ry = rawLm[i].y;
      if (this.lastLandmarks && dt < 0.12) {
        const prev = this.lastLandmarks[i];
        const jump = aspectDist({ x: rx, y: ry }, prev, aspect);
        if (jump > maxJump) {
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

    const palmLen = aspectDist(filtered[0], filtered[9], aspect);
    const palmWidth = aspectDist(filtered[5], filtered[17], aspect);
    const palmScale = Math.max(0.04, palmLen, palmWidth);

    const wasPinching = this.pinching;
    if (!this.pinching) {
      if (pinchRatio < this.cfg.pinchEngageRatio) {
        this.pinchStreak++;
        if (this.pinchStreak >= this.cfg.pinchConfirmFrames) {
          this.pinching = true;
          this.pinchStartTs = nowMs;
          if (!wasPinching) this.lastPinchTransitionTs = nowMs;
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

    // Métricas de actividad e intención para distinguir la mano de trabajo de una mano pasiva grabando
    let instantActivity = 0;
    if (prevRawCenter) {
      const palmSpeed = aspectDist(check.palmCenter, prevRawCenter, aspect) / (Math.max(0.05, check.palmScale) * dt);
      const motionAct = clamp01((palmSpeed - 0.38) / 2.4);
      const pinchSpeed = Math.abs(pinchRatio - prevPinchRatio) / dt;
      const artAct = clamp01((pinchSpeed - 0.35) / 1.8);
      instantActivity = Math.max(motionAct, artAct);
    }
    const alphaAct = instantActivity > this.activity
      ? (1 - Math.exp(-dt / 0.14))
      : (1 - Math.exp(-dt / 1.4));
    this.activity += (instantActivity - this.activity) * alphaAct;
    if (instantActivity < 0.06) {
      this.staticDurationMs += dt * 1000;
    } else {
      this.staticDurationMs = 0;
    }

    this.openness = computeHandOpenness(rawLm, aspect);
    this.centrality = computeHandCentrality(check.palmCenter, check.palmScale);
    const areaClarity = clamp01((check.palmAreaNorm - 0.08) / 0.22);
    this.clarity = clamp01(0.55 * check.handednessScore + 0.45 * areaClarity);

    const pinchBurst = (nowMs - this.lastPinchTransitionTs) <= 450 ? 0.28 : 0;
    const activePinchBonus = (this.pinching && this.activity > 0.10) ? 0.18 : 0;
    this.score =
      0.42 * this.activity +
      0.24 * this.openness +
      0.18 * this.clarity +
      0.16 * this.centrality +
      pinchBurst +
      activePinchBonus;

    const thumb = filtered[4];
    const index = filtered[8];
    const midX = 1 - (thumb.x + index.x) * 0.5;
    const midY = 1 - (thumb.y + index.y) * 0.5;

    this.lastLandmarks = filtered;
    this.lastRawCenter = { ...check.palmCenter };
    this.lastPalmScale = palmScale;
    this.lastPalmCenter = { x: pcx, y: pcy };
    this.lastConfidence = check.handednessScore;
    this.lastPinchRatio = pinchRatio;

    this.lastResult = {
      slotId: this.id,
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
      peace: !this.pinching && detectPeaceGesture(filtered, aspect, palmScale),
      confidence: check.handednessScore,
      clampedSpikes: spikeCountThisFrame,
      activity: this.activity,
      openness: this.openness,
      centrality: this.centrality,
      score: this.score,
      category: this.category,
    };
    return this.lastResult;
  }

  updateMissing(nowMs, reason) {
    this.validStreak = 0;
    this.pinchStreak = 0;
    if (this.tracking && this.lastLandmarks && (nowMs - this.lastValidTs) <= this.cfg.graceMs) {
      this.state = 'grace';
      const thumb = this.lastLandmarks[4];
      const index = this.lastLandmarks[8];
      this.lastResult = {
        slotId: this.id,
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
        activity: this.activity,
        openness: this.openness,
        centrality: this.centrality,
        score: this.score * 0.85,
        category: this.category,
      };
      return this.lastResult;
    }

    const wasTracking = this.tracking;
    const wasPinching = this.pinching;
    this.reset();
    this.lastResult = {
      slotId: this.id,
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
    return this.lastResult;
  }
}

/**
 * Estabilizador temporal multi-mano (hasta 2 manos) con arbitraje inteligente de mano activa.
 * Evita que una mano pasiva (p. ej. sosteniendo el teléfono para grabar) bloquee a la mano
 * con la que el usuario está interactuando.
 */
export class HandTrackingStabilizer {
  constructor(opts = {}) {
    this.cfg = { ...HAND_TRACKING_DEFAULTS, ...opts };
    this.slots = [new HandSlot(0, this.cfg), new HandSlot(1, this.cfg)];
    this.reset();
  }

  reset() {
    for (const slot of this.slots) slot.reset();
    this.activeSlotId = null;
    this.manualLockSlotId = null;
    this.challengerSlotId = null;
    this.challengerStreak = 0;
    this.rejectedFrames = 0;
  }

  get clampedSpikes() {
    return this.slots[0].clampedSpikes + this.slots[1].clampedSpikes;
  }

  /**
   * Cambia inmediatamente la mano activa hacia la otra mano visible (si hay 2 manos rastreadas)
   * y fija esa preferencia mientras dicha mano permanezca en cuadro.
   */
  swapActiveHand() {
    const validSlots = this.slots.filter((s) => s.state === 'tracking' || s.state === 'grace');
    if (validSlots.length < 2) {
      this.manualLockSlotId = null;
      return { switched: false, activeSlotId: this.activeSlotId, manualLocked: false };
    }
    const other = validSlots.find((s) => s.id !== this.activeSlotId) || validSlots[0];
    this.activeSlotId = other.id;
    this.manualLockSlotId = other.id;
    this.challengerSlotId = null;
    this.challengerStreak = 0;
    return { switched: true, activeSlotId: other.id, manualLocked: true };
  }

  clearManualLock() {
    this.manualLockSlotId = null;
    this.challengerSlotId = null;
    this.challengerStreak = 0;
  }

  _matchCandidatesToSlots(candidates, aspect) {
    const assignments = new Map(); // slotIdx -> candidate
    if (candidates.length === 0) return assignments;

    const cost = (slot, cand) => {
      if (!slot.isLive()) return 1.5;
      const dist = aspectDist(slot.lastPalmCenter, cand.check.palmCenter, aspect);
      const catPen = (slot.category && cand.category && slot.category !== cand.category) ? 0.16 : 0;
      return dist + catPen;
    };

    if (candidates.length === 1) {
      const cand = candidates[0];
      const liveSlots = this.slots.filter((s) => s.isLive());
      let bestSlot = null;
      let bestCost = this.cfg.maxMatchDist;
      for (const s of liveSlots) {
        const c = cost(s, cand);
        if (c < bestCost) {
          bestCost = c;
          bestSlot = s;
        }
      }
      if (!bestSlot) {
        bestSlot = this.slots.find((s) => !s.isLive()) || this.slots[0];
      }
      assignments.set(bestSlot.id, cand);
      return assignments;
    }

    // 2 candidatos válidos vs 2 slots: emparejamiento óptimo 2×2
    const c00 = cost(this.slots[0], candidates[0]);
    const c11 = cost(this.slots[1], candidates[1]);
    const c01 = cost(this.slots[0], candidates[1]);
    const c10 = cost(this.slots[1], candidates[0]);
    if (c00 + c11 <= c01 + c10) {
      assignments.set(0, candidates[0]);
      assignments.set(1, candidates[1]);
    } else {
      assignments.set(0, candidates[1]);
      assignments.set(1, candidates[0]);
    }
    return assignments;
  }

  /**
   * Procesa el resultado crudo de MediaPipe HandLandmarker (soporta 1 o 2 manos simultáneas).
   * @param {object|null} detection - Resultado de `detectForVideo()` o `{ landmarks, handednesses }`
   * @param {number} nowMs - Timestamp monotónico en milisegundos
   * @param {number} aspect - Relación de aspecto videoWidth / videoHeight
   */
  process(detection, nowMs, aspect = 4 / 3) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : (4 / 3);
    const rawList = detection && Array.isArray(detection.landmarks) ? detection.landmarks : [];
    const maxCandidates = Math.min(rawList.length, this.slots.length);

    const validCandidates = [];
    let firstRejectReason = null;

    for (let i = 0; i < maxCandidates; i++) {
      const rawLm = rawList[i];
      const handMeta = (
        detection &&
        Array.isArray(detection.handednesses) &&
        Array.isArray(detection.handednesses[i]) &&
        detection.handednesses[i][0]
      ) ? detection.handednesses[i][0] : null;
      const handednessScore = (handMeta && Number.isFinite(handMeta.score)) ? handMeta.score : 1.0;
      const category = (handMeta && typeof handMeta.categoryName === 'string') ? handMeta.categoryName : null;

      const check = validateHandLandmarks(rawLm, {
        aspect: safeAspect,
        handednessScore,
        cfg: this.cfg,
      });
      if (!check.valid) {
        this.rejectedFrames++;
        if (!firstRejectReason) firstRejectReason = check.reason;
      } else {
        validCandidates.push({ rawLm, check, category });
      }
    }

    const assignments = this._matchCandidatesToSlots(validCandidates, safeAspect);
    const missingReason = firstRejectReason || 'NO_HAND';
    const slotResults = [];
    for (const slot of this.slots) {
      const cand = assignments.get(slot.id);
      if (cand) {
        slotResults.push(slot.updateValid(cand.rawLm, cand.check, cand.category, nowMs, safeAspect));
      } else {
        slotResults.push(slot.updateMissing(nowMs, missingReason));
      }
    }

    const validSlots = this.slots.filter((s) => s.state === 'tracking' || s.state === 'grace');
    if (this.manualLockSlotId !== null && !validSlots.some((s) => s.id === this.manualLockSlotId)) {
      this.manualLockSlotId = null;
    }

    const prevActiveId = this.activeSlotId;

    if (validSlots.length === 0) {
      const acquiringSlot = this.slots.find((s) => s.state === 'acquiring');
      if (acquiringSlot) {
        return {
          ...acquiringSlot.lastResult,
          activeSlotId: null,
          activeHandCount: 0,
          allHands: [],
          switchedHand: false,
          manualLocked: false,
        };
      }
      const prevSlotRes = prevActiveId !== null ? slotResults[prevActiveId] : slotResults[0];
      this.activeSlotId = null;
      this.challengerSlotId = null;
      this.challengerStreak = 0;
      return {
        state: 'lost',
        valid: false,
        reason: missingReason,
        wasTracking: Boolean(prevSlotRes && prevSlotRes.wasTracking),
        wasPinching: Boolean(prevSlotRes && prevSlotRes.wasPinching),
        landmarks: null,
        pinching: false,
        peace: false,
        confidence: 0,
        activeSlotId: null,
        activeHandCount: 0,
        allHands: [],
        switchedHand: false,
        manualLocked: false,
      };
    }

    let nextActiveId = prevActiveId;
    if (validSlots.length === 1) {
      nextActiveId = validSlots[0].id;
      this.challengerSlotId = null;
      this.challengerStreak = 0;
    } else if (this.manualLockSlotId !== null) {
      nextActiveId = this.manualLockSlotId;
      this.challengerSlotId = null;
      this.challengerStreak = 0;
    } else if (prevActiveId === null || !validSlots.some((s) => s.id === prevActiveId)) {
      nextActiveId = validSlots[0].score >= validSlots[1].score ? validSlots[0].id : validSlots[1].id;
      this.challengerSlotId = null;
      this.challengerStreak = 0;
    } else {
      const activeSlot = this.slots[prevActiveId];
      const otherSlot = validSlots.find((s) => s.id !== prevActiveId);
      const activeDragLocked = (
        activeSlot.pinching &&
        (activeSlot.activity >= 0.08 || (nowMs - activeSlot.pinchStartTs) < 900) &&
        activeSlot.staticDurationMs < this.cfg.staticReleaseMs
      );
      if (!activeDragLocked && otherSlot.score > activeSlot.score + this.cfg.switchMargin) {
        if (this.challengerSlotId === otherSlot.id) {
          this.challengerStreak++;
        } else {
          this.challengerSlotId = otherSlot.id;
          this.challengerStreak = 1;
        }
        if (this.challengerStreak >= this.cfg.switchConfirmFrames) {
          nextActiveId = otherSlot.id;
          this.challengerSlotId = null;
          this.challengerStreak = 0;
        }
      } else {
        this.challengerSlotId = null;
        this.challengerStreak = 0;
      }
    }

    this.activeSlotId = nextActiveId;
    const switchedHand = prevActiveId !== null && prevActiveId !== nextActiveId;
    const activeRes = this.slots[nextActiveId].lastResult;
    const allHands = validSlots.map((s) => ({
      slotId: s.id,
      active: s.id === nextActiveId,
      state: s.state,
      landmarks: s.lastLandmarks,
      palmCenter: { ...s.lastPalmCenter },
      palmScale: s.lastPalmScale,
      pinching: s.pinching,
      confidence: s.lastConfidence,
      activity: s.activity,
      openness: s.openness,
      score: s.score,
      category: s.category,
    }));

    return {
      ...activeRes,
      activeSlotId: nextActiveId,
      activeHandCount: validSlots.length,
      allHands,
      switchedHand,
      manualLocked: this.manualLockSlotId !== null,
    };
  }
}
