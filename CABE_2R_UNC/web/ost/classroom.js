/**
 * Arquitectura de Salón de Clases Parallax (Modo A, Modo B1 Zonas Fijas, Modo B2 Espacio Libre IMU)
 * y cliente LAN 100% offline (SSE + fetch en el mismo origen, cero dependencias externas).
 */

export const CLASSROOM_MODES = {
  solo: {
    id: 'solo',
    label: 'Individual',
    description: 'Uso autónomo sin sincronización de aula.',
  },
  A: {
    id: 'A',
    label: 'Modo A · Guiado',
    description: 'Vista magistral compartida por el docente (IMUs de alumnos inactivos).',
  },
  B1: {
    id: 'B1',
    label: 'Modo B1 · Zonas Fijas',
    description: '4 perspectivas fijas del aula (Frente, Izquierda, Derecha, Atrás) sin tráfico IMU continuo.',
  },
  B2: {
    id: 'B2',
    label: 'Modo B2 · Espacio Libre',
    description: 'Orientación en vivo por IMU (MPU6050/BNO085 o simulador) para 1–4 flujos o 20+ en modo híbrido.',
  },
};

export const CLASSROOM_ZONES = {
  front: { id: 'front', index: 0, label: 'Frente', azimuthDeg: 0, elevDeg: 28 },
  right: { id: 'right', index: 1, label: 'Derecha', azimuthDeg: 90, elevDeg: 28 },
  back: { id: 'back', index: 2, label: 'Atrás', azimuthDeg: 180, elevDeg: 28 },
  left: { id: 'left', index: 3, label: 'Izquierda', azimuthDeg: -90, elevDeg: 28 },
};

/**
 * Calcula la posición orbital exacta de cámara para una zona fija B1 o para un ángulo IMU B2.
 */
export function computeOrbitalCameraPose(target, distanceM, yawDeg, pitchDeg) {
  const clampedPitch = Math.max(6, Math.min(78, Number(pitchDeg) || 28));
  const yawRad = ((Number(yawDeg) || 0) * Math.PI) / 180;
  const pitchRad = (clampedPitch * Math.PI) / 180;
  const rHoriz = distanceM * Math.cos(pitchRad);
  const y = target[1] + distanceM * Math.sin(pitchRad);
  const x = target[0] + rHoriz * Math.sin(yawRad);
  const z = target[2] + rHoriz * Math.cos(yawRad);
  return {
    pos: [
      Math.round(x * 10000) / 10000,
      Math.round(y * 10000) / 10000,
      Math.round(z * 10000) / 10000,
    ],
    target: [target[0], target[1], target[2]],
  };
}

export function computeZoneCameraPose(target, distanceM, zoneId) {
  const z = CLASSROOM_ZONES[zoneId] || CLASSROOM_ZONES.front;
  return computeOrbitalCameraPose(target, distanceM, z.azimuthDeg, z.elevDeg);
}

/**
 * Filtro de suavizado exponencial para orientación de cabeza (IMU MPU6050/BNO085)
 * evitando salto angular en ±180° y reduciendo vibración en la montura.
 */
export class ImuOrientationFilter {
  constructor(alpha = 0.22) {
    this.alpha = alpha;
    this.yawDeg = 0;
    this.pitchDeg = 28;
    this.rollDeg = 0;
    this.tofMm = 450;
    this.initialized = false;
  }

  reset() {
    this.yawDeg = 0;
    this.pitchDeg = 28;
    this.rollDeg = 0;
    this.tofMm = 450;
    this.initialized = false;
  }

  update(sample) {
    const rawYaw = Number(sample.yaw ?? sample.yawDeg ?? 0);
    const rawPitch = Number(sample.pitch ?? sample.pitchDeg ?? 0);
    const rawRoll = Number(sample.roll ?? sample.rollDeg ?? 0);
    const rawTof = Number(sample.tof_mm ?? sample.tofMm ?? this.tofMm);

    // Pitch de usuario (0 horizontal) mapeado alrededor de 28° de elevación cómoda de laboratorio
    const targetPitch = Math.max(8, Math.min(76, 28 - rawPitch));

    if (!this.initialized) {
      this.yawDeg = rawYaw;
      this.pitchDeg = targetPitch;
      this.rollDeg = rawRoll;
      this.tofMm = rawTof;
      this.initialized = true;
      return this.getPose();
    }

    let dYaw = ((rawYaw - this.yawDeg + 180) % 360 + 360) % 360 - 180;
    this.yawDeg += dYaw * this.alpha;
    this.pitchDeg += (targetPitch - this.pitchDeg) * this.alpha;
    this.rollDeg += (rawRoll - this.rollDeg) * this.alpha;
    if (Number.isFinite(rawTof) && rawTof > 30 && rawTof < 3000) {
      this.tofMm += (rawTof - this.tofMm) * 0.25;
    }
    return this.getPose();
  }

  getPose() {
    return {
      yawDeg: Math.round(this.yawDeg * 100) / 100,
      pitchDeg: Math.round(this.pitchDeg * 100) / 100,
      rollDeg: Math.round(this.rollDeg * 100) / 100,
      tofMm: Math.round(this.tofMm),
    };
  }
}

/**
 * Cliente LAN opcional de la Estación Maestra Python (mismo origen: /api/status, /api/events, /api/state, /api/frame).
 * Si la app corre en hosting estático (GitHub Pages) sin servidor LAN, permanece silenciosamente en modo local.
 */
export function createClassroomClient(callbacks = {}) {
  let eventSource = null;
  let connected = false;
  let lanAvailable = false;
  let clientId = 'web-' + Math.random().toString(36).slice(2, 8);
  let role = 'solo'; // 'solo' | 'master' | 'student'
  let zone = 'front';
  let sessionId = 'aula-demo-01';
  let lastStatus = null;

  async function probeLan() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      if (data && data.schema === 'parallax.station.v1') {
        lanAvailable = true;
        lastStatus = data;
        if (callbacks.onStatus) callbacks.onStatus(data);
        return true;
      }
    } catch {
      // Hosting estático (GitHub Pages / archivo local): modo autónomo sin errores
    }
    lanAvailable = false;
    return false;
  }

  function disconnect() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    connected = false;
    if (callbacks.onConnectionChange) callbacks.onConnectionChange(false, lanAvailable);
  }

  async function connect(nextRole, nextZone = 'front', opts = {}) {
    disconnect();
    role = nextRole;
    zone = nextZone;
    if (opts && typeof opts.session === 'string' && opts.session) {
      sessionId = opts.session;
    }
    if (role === 'solo') return false;

    const ok = await probeLan();
    if (!ok || typeof EventSource === 'undefined') {
      if (callbacks.onConnectionChange) callbacks.onConnectionChange(false, false);
      return false;
    }

    const q = new URLSearchParams({ role, zone, id: clientId, session: sessionId });
    if (opts && Number.isInteger(opts.since) && opts.since >= 0) {
      q.set('since', String(opts.since));
    }
    eventSource = new EventSource(`/api/events?${q.toString()}`);
    eventSource.onopen = () => {
      connected = true;
      if (callbacks.onConnectionChange) callbacks.onConnectionChange(true, true);
    };
    eventSource.onerror = () => {
      connected = false;
      if (callbacks.onConnectionChange) callbacks.onConnectionChange(false, lanAvailable);
    };
    eventSource.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'workbench' && callbacks.onWorkbench) callbacks.onWorkbench(msg.payload);
        else if (msg.type === 'workbench_ack' && callbacks.onWorkbenchAck) callbacks.onWorkbenchAck(msg.payload);
        else if (msg.type === 'vision' && callbacks.onVision) callbacks.onVision(msg.payload);
        else if (msg.type === 'state' && callbacks.onState) callbacks.onState(msg.payload);
        else if (msg.type === 'imu' && callbacks.onImu) callbacks.onImu(msg.payload);
        else if (msg.type === 'status' && callbacks.onStatus) callbacks.onStatus(msg.payload);
      } catch {
        // Ignorar trama malformada sin interrumpir flujo
      }
    };
    return true;
  }

  async function claimTeacherSession(tokenHint = null) {
    if (!lanAvailable) {
      const ok = await probeLan();
      if (!ok) return { ok: false, error: 'lan_unavailable' };
    }
    try {
      const headers = { 'X-Parallax-Client': 'workbench' };
      if (typeof tokenHint === 'string' && tokenHint.trim()) {
        headers['X-Parallax-Teacher-Token'] = tokenHint.trim();
      }
      const res = await fetch('/api/workbench/claim', { method: 'POST', headers });
      const data = await res.json();
      if (res.ok && data && data.ok) {
        if (data.session) sessionId = data.session;
        return data;
      }
      return { ok: false, status: res.status, error: (data && data.error) || 'claim_failed' };
    } catch {
      return { ok: false, error: 'network_error' };
    }
  }

  async function fetchWorkbenchSnapshot(reqSession = null) {
    if (!lanAvailable) return null;
    try {
      const sid = reqSession || sessionId;
      const q = new URLSearchParams({ session: sid });
      const res = await fetch(`/api/workbench/snapshot?${q.toString()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function commitWorkbenchEnvelope(envelope, teacherToken) {
    if (!lanAvailable || role !== 'master' || !teacherToken) {
      return { ok: false, error: 'not_authorized_master' };
    }
    try {
      const res = await fetch('/api/workbench/commit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Parallax-Teacher-Token': teacherToken,
        },
        body: JSON.stringify(envelope),
      });
      const data = await res.json();
      return { status: res.status, ...data };
    } catch {
      return { ok: false, error: 'network_error' };
    }
  }

  async function publishState(payload) {
    if (!lanAvailable || role !== 'master') return false;
    try {
      const res = await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function publishImu(sample) {
    if (!lanAvailable) return false;
    try {
      const res = await fetch('/api/imu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: clientId, ...sample }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function publishFrame(jpegBlob, zoneIndex = 0) {
    if (!lanAvailable || role !== 'master' || !jpegBlob) return false;
    try {
      const res = await fetch(`/api/frame?zone=${encodeURIComponent(String(zoneIndex))}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpegBlob,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function publishVisionEvent(eventObj, teacherToken = null) {
    if (!lanAvailable || !eventObj) return false;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (teacherToken) headers['X-Parallax-Teacher-Token'] = teacherToken;
      const res = await fetch('/api/vision/event', {
        method: 'POST',
        headers,
        body: JSON.stringify(eventObj),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  return {
    getClientId: () => clientId,
    getSessionId: () => sessionId,
    isConnected: () => connected,
    isLanAvailable: () => lanAvailable,
    getLastStatus: () => lastStatus,
    probeLan,
    connect,
    disconnect,
    publishState,
    publishImu,
    publishFrame,
    publishVisionEvent,
    claimTeacherSession,
    fetchWorkbenchSnapshot,
    commitWorkbenchEnvelope,
  };
}
