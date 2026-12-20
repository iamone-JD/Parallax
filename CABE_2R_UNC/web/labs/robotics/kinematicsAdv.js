/**
 * Cinemática diferencial, límites articulares, perfil temporal suave, colisiones geométricas
 * y máquina de estados Pick & Place para el brazo robótico industrial 2R de Parallax XR.
 *
 * Fuente matemática principal: `shared/kinematics.js` (fk, solveIKGeneral, normDeg).
 * Nota de rigor físico: calcula únicamente magnitudes cinemáticas/geométricas reales
 * (ángulos, velocidades, aceleraciones, Jacobiano, manipulabilidad y colisiones);
 * no inventa mediciones de torque, fuerza ni consumo eléctrico sin modelo dinámico.
 */

import { fk, normDeg, solveIKGeneral } from '../../shared/kinematics.js';

export const DEFAULT_JOINT_LIMITS = {
  minA: -150,
  maxA: 150,
  minB: -155,
  maxB: 155,
};

/**
 * Aplica límites articulares configurables en grados y reporta si algún eje tocó tope.
 */
export function clampJointAngles(aDeg, bDeg, limits = DEFAULT_JOINT_LIMITS) {
  const aN = normDeg(aDeg);
  const bN = normDeg(bDeg);
  const a = Math.max(limits.minA, Math.min(limits.maxA, aN));
  const b = Math.max(limits.minB, Math.min(limits.maxB, bN));
  return {
    a,
    b,
    clampedA: Math.abs(a - aN) > 1e-4,
    clampedB: Math.abs(b - bN) > 1e-4,
    limited: Math.abs(a - aN) > 1e-4 || Math.abs(b - bN) > 1e-4,
  };
}

/**
 * Resuelve la cinemática inversa seleccionando automáticamente una postura dentro de límites
 * cuando la opción preferida viola topes articulares pero la alternativa sí es válida.
 */
export function solveIKWithLimits(tx, ty, L1, L2, useElbowUp = false, limits = null) {
  const ik = solveIKGeneral(tx, ty, L1, L2);
  let active = (ik.status === 'two' && useElbowUp) ? ik.sol2 : ik.sol1;
  let alt = ik.status === 'two' ? (useElbowUp ? ik.sol1 : ik.sol2) : null;
  let limited = false;
  let autoSwitched = false;

  if (limits) {
    const cAct = clampJointAngles(active.a, active.b, limits);
    if (cAct.limited && alt) {
      const cAlt = clampJointAngles(alt.a, alt.b, limits);
      if (!cAlt.limited) {
        const tmp = active;
        active = alt;
        alt = tmp;
        autoSwitched = true;
      } else {
        active = { a: cAct.a, b: cAct.b };
        limited = true;
      }
    } else if (cAct.limited) {
      active = { a: cAct.a, b: cAct.b };
      limited = true;
    }
  }

  return {
    ...ik,
    active,
    alt,
    limited,
    autoSwitched,
  };
}

/**
 * Calcula el Jacobiano analítico 2×2 del manipulador plano 2R:
 *   v = J(θ₁, θ₂) · [ω₁, ω₂]^T   (en cm/s cuando L1, L2 están en cm y ω en rad/s)
 * Determinante exacto: det(J) = L1 * L2 * sin(θ₂).
 * Índice de manipulabilidad normalizado de Yoshikawa: w = |sin(θ₂)| ∈ [0, 1].
 */
export function computeJacobian2R(aDeg, bDeg, L1 = 20, L2 = 20) {
  const a = (aDeg * Math.PI) / 180;
  const ab = ((aDeg + bDeg) * Math.PI) / 180;
  const b = (bDeg * Math.PI) / 180;

  const j11 = -L1 * Math.sin(a) - L2 * Math.sin(ab);
  const j12 = -L2 * Math.sin(ab);
  const j21 = L1 * Math.cos(a) + L2 * Math.cos(ab);
  const j22 = L2 * Math.cos(ab);

  const det = j11 * j22 - j12 * j21; // = L1 * L2 * sin(b)
  const manipulability = Math.abs(Math.sin(b));
  const nearSingularity = manipulability < 0.085;

  return {
    matrix: [[j11, j12], [j21, j22]],
    det: Math.round(det * 100) / 100,
    manipulability: Math.round(manipulability * 1000) / 1000,
    nearSingularity,
  };
}

/**
 * Calcula la velocidad lineal del efector final [vx, vy] en cm/s a partir de ω₁, ω₂ en °/s.
 */
export function computeEndEffectorVelocity(jacobian, omega1DegS, omega2DegS) {
  const w1 = (omega1DegS * Math.PI) / 180;
  const w2 = (omega2DegS * Math.PI) / 180;
  const [[j11, j12], [j21, j22]] = jacobian.matrix;
  const vx = j11 * w1 + j12 * w2;
  const vy = j21 * w1 + j22 * w2;
  return {
    vx: Math.round(vx * 100) / 100,
    vy: Math.round(vy * 100) / 100,
    speed: Math.round(Math.hypot(vx, vy) * 100) / 100,
  };
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Detección geométrica básica de colisiones (segmento-círculo en el plano de trabajo cm)
 * entre los eslabones L1/L2 (con semiancho 1.5 cm) y obstáculos cilíndricos configurados.
 */
export function checkArmCollisions(aDeg, bDeg, L1, L2, obstacles = []) {
  const pos = fk(aDeg, bDeg, L1, L2);
  const armHalfWidthCm = 1.5;
  const hits = [];

  for (const obs of obstacles) {
    if (!obs || obs.enabled === false) continue;
    const minClear = (obs.radiusCm || 2.5) + armHalfWidthCm;
    const d1 = pointToSegmentDist(obs.x, obs.y, 0, 0, pos.ex, pos.ey);
    const d2 = pointToSegmentDist(obs.x, obs.y, pos.ex, pos.ey, pos.x, pos.y);
    if (d1 < minClear) {
      hits.push({ obstacleId: obs.id, link: 'link1', clearanceCm: Math.round((d1 - minClear) * 10) / 10 });
    }
    if (d2 < minClear) {
      hits.push({ obstacleId: obs.id, link: 'link2', clearanceCm: Math.round((d2 - minClear) * 10) / 10 });
    }
  }
  return {
    colliding: hits.length > 0,
    hits,
  };
}

/**
 * Controlador de movimiento articular con límites reales de velocidad (°/s) y aceleración (°/s²),
 * produciendo trayectorias suaves sin saltos instantáneos.
 */
export class JointMotionController {
  constructor(initA = 0, initB = 90, opts = {}) {
    this.aDeg = initA;
    this.bDeg = initB;
    this.velA = 0;
    this.velB = 0;
    this.accA = 0;
    this.accB = 0;
    this.maxVelDegS = opts.maxVelDegS || 210;
    this.maxAccDegS2 = opts.maxAccDegS2 || 720;
  }

  _stepAxis(cur, vel, target, dt) {
    const err = normDeg(target - cur);
    const desiredVel = Math.max(-this.maxVelDegS, Math.min(this.maxVelDegS, err * 10.5));
    const maxDv = this.maxAccDegS2 * dt;
    const dv = Math.max(-maxDv, Math.min(maxDv, desiredVel - vel));
    const nextVel = vel + dv;
    const nextPos = normDeg(cur + nextVel * dt);
    const acc = dt > 1e-6 ? dv / dt : 0;
    return { pos: nextPos, vel: nextVel, acc };
  }

  step(targetADeg, targetBDeg, dt) {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    const rA = this._stepAxis(this.aDeg, this.velA, targetADeg, safeDt);
    const rB = this._stepAxis(this.bDeg, this.velB, targetBDeg, safeDt);
    this.aDeg = rA.pos;
    this.velA = rA.vel;
    this.accA = rA.acc;
    this.bDeg = rB.pos;
    this.velB = rB.vel;
    this.accB = rB.acc;
    return {
      aDeg: this.aDeg,
      bDeg: this.bDeg,
      velA: Math.round(this.velA * 10) / 10,
      velB: Math.round(this.velB * 10) / 10,
      accA: Math.round(this.accA),
      accB: Math.round(this.accB),
    };
  }
}

/**
 * Máquina de estados Pick & Place para manipular piezas virtuales sobre el banco robótico.
 */
export class PickAndPlaceExperiment {
  constructor() {
    this.resetPayloads();
    this.active = false;
    this.phase = 'IDLE'; // IDLE | MOVE_PICK | GRASP | MOVE_PLACE | RELEASE | DONE
    this.phaseTimer = 0;
    this.targetPayloadId = null;
    this.heldPayloadId = null;
    this.completedCount = 0;
  }

  resetPayloads() {
    this.payloads = [
      { id: 'Al-01', label: 'Bloque Al-01', x: 14, y: 16, homeX: 14, homeY: 16, dropX: 30, dropY: 6, placed: false, colorHex: 0x00e5ff },
      { id: 'Cu-02', label: 'Módulo Cu-02', x: 10, y: 10, homeX: 10, homeY: 10, dropX: 34, dropY: 12, placed: false, colorHex: 0xd9a14a },
    ];
    this.heldPayloadId = null;
    this.active = false;
    this.phase = 'IDLE';
    this.phaseTimer = 0;
    this.completedCount = 0;
  }

  toggleManualGrip(tipX, tipY, closeGripper) {
    if (!closeGripper) {
      if (this.heldPayloadId) {
        const p = this.payloads.find((it) => it.id === this.heldPayloadId);
        if (p) {
          p.x = tipX;
          p.y = tipY;
          p.placed = Math.hypot(p.x - p.dropX, p.y - p.dropY) < 3.5;
        }
        this.heldPayloadId = null;
        this.completedCount = this.payloads.filter((it) => it.placed).length;
        return { action: 'released', payload: p || null };
      }
      return { action: 'opened', payload: null };
    }

    if (this.heldPayloadId) return { action: 'holding', payload: null };
    let best = null;
    let bestD = 3.6; // radio de captura de la pinza en cm
    for (const p of this.payloads) {
      const d = Math.hypot(p.x - tipX, p.y - tipY);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) {
      this.heldPayloadId = best.id;
      best.placed = false;
      return { action: 'grasped', payload: best };
    }
    return { action: 'closed_empty', payload: null };
  }

  startAutoCycle() {
    const next = this.payloads.find((p) => !p.placed) || this.payloads[0];
    if (this.payloads.every((p) => p.placed)) this.resetPayloads();
    const target = this.payloads.find((p) => !p.placed);
    this.targetPayloadId = target.id;
    this.active = true;
    this.phase = 'MOVE_PICK';
    this.phaseTimer = 0;
  }

  stopAutoCycle() {
    this.active = false;
    this.phase = 'IDLE';
  }

  update(dt, tipX, tipY) {
    if (this.heldPayloadId) {
      const held = this.payloads.find((p) => p.id === this.heldPayloadId);
      if (held) {
        held.x = tipX;
        held.y = tipY;
      }
    }
    if (!this.active) return null;

    const p = this.payloads.find((it) => it.id === this.targetPayloadId);
    if (!p) {
      this.stopAutoCycle();
      return null;
    }

    this.phaseTimer += dt;
    if (this.phase === 'MOVE_PICK') {
      const d = Math.hypot(tipX - p.x, tipY - p.y);
      if (d < 1.2 && this.phaseTimer > 0.35) {
        this.phase = 'GRASP';
        this.phaseTimer = 0;
      }
      return { targetX: p.x, targetY: p.y, gripperClosed: false, phase: this.phase };
    }
    if (this.phase === 'GRASP') {
      if (this.phaseTimer > 0.35) {
        this.heldPayloadId = p.id;
        this.phase = 'MOVE_PLACE';
        this.phaseTimer = 0;
      }
      return { targetX: p.x, targetY: p.y, gripperClosed: true, phase: this.phase };
    }
    if (this.phase === 'MOVE_PLACE') {
      const d = Math.hypot(tipX - p.dropX, tipY - p.dropY);
      if (d < 1.2 && this.phaseTimer > 0.35) {
        this.phase = 'RELEASE';
        this.phaseTimer = 0;
      }
      return { targetX: p.dropX, targetY: p.dropY, gripperClosed: true, phase: this.phase };
    }
    if (this.phase === 'RELEASE') {
      if (this.phaseTimer > 0.3) {
        p.x = p.dropX;
        p.y = p.dropY;
        p.placed = true;
        this.heldPayloadId = null;
        this.completedCount = this.payloads.filter((it) => it.placed).length;
        const more = this.payloads.find((it) => !it.placed);
        if (more) {
          this.targetPayloadId = more.id;
          this.phase = 'MOVE_PICK';
          this.phaseTimer = 0;
        } else {
          this.active = false;
          this.phase = 'DONE';
        }
      }
      return { targetX: p.dropX, targetY: p.dropY, gripperClosed: false, phase: this.phase };
    }
    return null;
  }
}
