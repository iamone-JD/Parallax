/**
 * Cinemática directa e inversa 2R y conversión única de unidades del laboratorio.
 * Unidades: centímetros en el plano de trabajo -> metros en glTF / Three.js Y-up.
 */

export const CM_TO_M = 0.01;
export const REACH_TOL_CM = 0.05;

/**
 * Convierte un punto (x, y, z) del laboratorio en cm a coordenadas glTF/Three.js en metros.
 * X derecha, Y arriba en vista superior -> (x/100, z/100, -y/100).
 */
export function labToWorld(xCm, yCm, zCm = 0) {
  return [xCm * CM_TO_M, zCm * CM_TO_M, -yCm * CM_TO_M];
}

export function normDeg(d) {
  let x = (((d + 180) % 360) + 360) % 360 - 180;
  if (Math.abs(x + 180) < 1e-6) x = 180;
  return Math.abs(x) < 1e-6 ? 0 : x;
}

export function fk(aDeg, bDeg, L1 = 20, L2 = 20) {
  const a = (aDeg * Math.PI) / 180;
  const ab = ((aDeg + bDeg) * Math.PI) / 180;
  const ex = L1 * Math.cos(a);
  const ey = L1 * Math.sin(a);
  return {
    ex,
    ey,
    x: ex + L2 * Math.cos(ab),
    y: ey + L2 * Math.sin(ab),
  };
}

/**
 * Resuelve la cinemática inversa 2R para longitudes positivas L1, L2 (cm).
 * Comprueba alcance antes de limitar cos(b) a [-1, 1] por redondeo.
 */
export function solveIKGeneral(tx, ty, L1 = 20, L2 = 20) {
  if (!(L1 > 0 && L2 > 0) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
    throw new Error('Parámetros inválidos en solveIKGeneral');
  }
  const r = Math.hypot(tx, ty);
  const rMax = L1 + L2;
  const rMin = Math.abs(L1 - L2);
  const phi = Math.atan2(ty, tx);

  // 1. Verificar fuera de alcance exterior antes de calcular acos
  if (r > rMax + 1e-4) {
    const a = normDeg((phi * 180) / Math.PI);
    return {
      status: 'out-max',
      reachable: false,
      r,
      rMin,
      rMax,
      sol1: { a, b: 0 },
      sol2: null,
      clamped: { x: (rMax * tx) / r, y: (rMax * ty) / r },
    };
  }

  // 2. Verificar zona muerta interior (cuando L1 != L2 y r < |L1 - L2|)
  if (r < rMin - 1e-4) {
    const a = r < 1e-4 ? 0 : normDeg(((L1 >= L2 ? phi : phi + Math.PI) * 180) / Math.PI);
    const cx = r < 1e-4 ? rMin : (rMin * tx) / r;
    const cy = r < 1e-4 ? 0 : (rMin * ty) / r;
    return {
      status: 'out-min',
      reachable: false,
      r,
      rMin,
      rMax,
      sol1: { a, b: 180 },
      sol2: null,
      clamped: { x: cx, y: cy },
    };
  }

  // 3. Singularidad exacta en origen con L1 == L2 (infinitas orientaciones de a)
  if (r < REACH_TOL_CM && rMin < REACH_TOL_CM) {
    return {
      status: 'singular-min',
      reachable: true,
      indeterminate: true,
      r,
      rMin,
      rMax,
      sol1: { a: 0, b: 180 },
      sol2: null,
      clamped: { x: 0, y: 0 },
    };
  }

  // 4. Ley de cosenos con clamp seguro solo para ruido numérico
  const rawCosB = (r * r - L1 * L1 - L2 * L2) / (2 * L1 * L2);
  const cosB = Math.max(-1, Math.min(1, rawCosB));
  const bRad = Math.acos(cosB);
  const b1 = normDeg((bRad * 180) / Math.PI);

  if (Math.abs(r - rMax) <= REACH_TOL_CM || Math.abs(b1) < 0.4) {
    return {
      status: 'singular-max',
      reachable: true,
      indeterminate: false,
      r,
      rMin,
      rMax,
      sol1: { a: normDeg((phi * 180) / Math.PI), b: 0 },
      sol2: null,
      clamped: { x: tx, y: ty },
    };
  }

  if (Math.abs(r - rMin) <= REACH_TOL_CM || Math.abs(b1 - 180) < 0.4) {
    const a = normDeg(((L1 >= L2 ? phi : phi + Math.PI) * 180) / Math.PI);
    return {
      status: 'singular-min',
      reachable: true,
      indeterminate: false,
      r,
      rMin,
      rMax,
      sol1: { a, b: 180 },
      sol2: null,
      clamped: { x: tx, y: ty },
    };
  }

  const a1 = normDeg(((phi - Math.atan2(L2 * Math.sin(bRad), L1 + L2 * Math.cos(bRad))) * 180) / Math.PI);
  const a2 = normDeg(((phi - Math.atan2(L2 * Math.sin(-bRad), L1 + L2 * Math.cos(-bRad))) * 180) / Math.PI);
  const b2 = normDeg((-bRad * 180) / Math.PI);

  return {
    status: 'two',
    reachable: true,
    indeterminate: false,
    r,
    rMin,
    rMax,
    sol1: { a: a1, b: b1 },
    sol2: { a: a2, b: b2 },
    clamped: { x: tx, y: ty },
  };
}

export function lerpAngleRad(cur, target, alpha) {
  const diff = ((((target - cur + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return cur + diff * alpha;
}
