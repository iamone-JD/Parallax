/**
 * Parallax Workbench — Proyección y sincronización de Aula HTTP/SSE (Entrega 3).
 *
 * Implementa el contrato `parallax.workbench.classroom.v1` definido en la Sección 6:
 * - El docente publica únicamente cambios confirmados (estado científico/mecánico, deshacer
 *   como nueva revisión, foco visual explícito y consigna breve) sin emitir matrices 3D, video
 *   ni 21 puntos de mano por SSE.
 * - Los alumnos validan esquema, sesión, tipos finitos e IDs seguros, descartan duplicados
 *   (`revision <= localRevision`) y mensajes de otra sesión, recuperan huecos de revisión
 *   pidiendo instantánea autoritativa y mantienen su cámara/inspector locales independientes.
 * - Ante desconexión, la réplica queda marcada como desactualizada conservando el último estado
 *   coherente, y permite práctica local separada sin reenviarla automáticamente al reconectar.
 *
 * Módulo ES puro sin dependencias externas ni acceso DOM.
 */

export const WORKBENCH_CLASSROOM_SCHEMA = 'parallax.workbench.classroom.v1';
export const WORKBENCH_RESOURCE_VERSION = 'v2.6';

const VALID_LABS = new Set(['arm', 'atom', 'network']);
const VALID_TYPES = new Set(['snapshot', 'delta']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SESSION_RE = /^[A-Za-z0-9_-]{1,48}$/;
const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const STATUS_RE = /^[A-Za-z0-9_-]{1,48}$/;
const CTRL_CHARS_RE = /[\x00-\x1f\x7f]/;
const SCHEME_PREFIX_RE = /^([A-Za-z][A-Za-z0-9+.-]{1,15}):/;
const BLOCKED_SCHEMES = new Set(['data', 'vbscript', 'file', 'http', 'javas' + 'cript']);
const MAX_TREE_DEPTH = 10;
const MAX_PAYLOAD_BYTES = 32 * 1024;
const RESYNC_COALESCE_MS = 2500;

function hasUnsafeUriScheme(str) {
  const m = SCHEME_PREFIX_RE.exec(str.trim());
  if (!m) return false;
  return BLOCKED_SCHEMES.has(m[1].toLowerCase());
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validateJsonTree(val, depth = 0) {
  if (depth > MAX_TREE_DEPTH) return false;
  if (val === null || val === undefined || typeof val === 'boolean') return true;
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string') {
    if (val.length > 512 || CTRL_CHARS_RE.test(val)) return false;
    if (hasUnsafeUriScheme(val)) return false;
    return true;
  }
  if (Array.isArray(val)) {
    if (val.length > 256) return false;
    for (let i = 0; i < val.length; i++) {
      if (!validateJsonTree(val[i], depth + 1)) return false;
    }
    return true;
  }
  if (isPlainObject(val)) {
    const keys = Object.keys(val);
    if (keys.length > 128) return false;
    for (const k of keys) {
      if (!k || k.length > 96 || FORBIDDEN_KEYS.has(k) || CTRL_CHARS_RE.test(k)) return false;
      if (!validateJsonTree(val[k], depth + 1)) return false;
    }
    return true;
  }
  return false;
}

function deepCloneSafe(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(deepCloneSafe);
  const out = {};
  for (const k of Object.keys(val)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = deepCloneSafe(val[k]);
  }
  return out;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Calcula un delta compacto entre dos instantáneas del mismo laboratorio.
 * Si desaparecen claves en un sub-objeto (p. ej. caché ARP limpiada), marca `__replace__: true`
 * para asegurar consistencia exacta al reconstruir tanto en Python como en JS.
 */
export function computeSnapshotDelta(prevSnap, nextSnap) {
  if (!isPlainObject(nextSnap)) return null;
  if (!isPlainObject(prevSnap) || prevSnap.schema !== nextSnap.schema) {
    return { ...deepCloneSafe(nextSnap), __replace__: true };
  }

  const diff = {};
  let changedCount = 0;
  const prevKeys = Object.keys(prevSnap);
  const nextKeys = Object.keys(nextSnap);
  const hasRemovedKeys = prevKeys.some((k) => !Object.prototype.hasOwnProperty.call(nextSnap, k));

  if (hasRemovedKeys) {
    return { ...deepCloneSafe(nextSnap), __replace__: true };
  }

  for (const k of nextKeys) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    const pv = prevSnap[k];
    const nv = nextSnap[k];
    if (deepEqual(pv, nv)) continue;
    if (isPlainObject(pv) && isPlainObject(nv)) {
      const sub = computeSnapshotDelta(pv, nv);
      if (sub && Object.keys(sub).length > 0) {
        diff[k] = sub;
        changedCount++;
      }
    } else {
      diff[k] = deepCloneSafe(nv);
      changedCount++;
    }
  }
  return changedCount > 0 ? diff : null;
}

/**
 * Aplica un delta compacto sobre la instantánea actual devolviendo un objeto nuevo validado.
 */
export function applySnapshotDelta(baseSnap, delta) {
  if (!isPlainObject(delta)) return isPlainObject(baseSnap) ? deepCloneSafe(baseSnap) : null;
  if (delta.__replace__) {
    const clean = {};
    for (const k of Object.keys(delta)) {
      if (k === '__replace__' || FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = deepCloneSafe(delta[k]);
    }
    return clean;
  }
  const merged = isPlainObject(baseSnap) ? deepCloneSafe(baseSnap) : {};
  for (const k of Object.keys(delta)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    const dv = delta[k];
    if (isPlainObject(dv) && dv.__replace__) {
      const clean = {};
      for (const ck of Object.keys(dv)) {
        if (ck === '__replace__' || FORBIDDEN_KEYS.has(ck)) continue;
        clean[ck] = deepCloneSafe(dv[ck]);
      }
      merged[k] = clean;
    } else if (isPlainObject(dv) && isPlainObject(merged[k])) {
      merged[k] = applySnapshotDelta(merged[k], dv);
    } else {
      merged[k] = deepCloneSafe(dv);
    }
  }
  return merged;
}

/**
 * Valida estrictamente un sobre de aula recibido por SSE o GET /api/workbench/snapshot.
 */
export function validateClassroomEnvelope(msg) {
  if (!isPlainObject(msg)) return { ok: false, reason: 'NOT_OBJECT' };
  if (msg.schema !== WORKBENCH_CLASSROOM_SCHEMA) return { ok: false, reason: 'BAD_SCHEMA' };
  if (typeof msg.session !== 'string' || !SESSION_RE.test(msg.session)) return { ok: false, reason: 'BAD_SESSION' };
  if (!VALID_LABS.has(msg.lab)) return { ok: false, reason: 'BAD_LAB' };
  if (!VALID_TYPES.has(msg.type)) return { ok: false, reason: 'BAD_TYPE' };
  if (!Number.isInteger(msg.revision) || msg.revision < 0) return { ok: false, reason: 'BAD_REVISION' };
  if (!Number.isInteger(msg.baseRevision) || msg.baseRevision < 0) return { ok: false, reason: 'BAD_BASE_REVISION' };
  if (!isPlainObject(msg.payload)) return { ok: false, reason: 'BAD_PAYLOAD' };

  const p = msg.payload;
  if (p.focusId !== undefined && p.focusId !== null) {
    if (typeof p.focusId !== 'string' || !ID_RE.test(p.focusId) || p.focusId.includes('..')) {
      return { ok: false, reason: 'BAD_FOCUS_ID' };
    }
  }
  if (p.instruction !== undefined && p.instruction !== null) {
    if (typeof p.instruction !== 'string' || p.instruction.length > 240 || CTRL_CHARS_RE.test(p.instruction) || hasUnsafeUriScheme(p.instruction)) {
      return { ok: false, reason: 'BAD_INSTRUCTION' };
    }
  }
  if (p.status !== undefined && p.status !== null) {
    if (typeof p.status !== 'string' || !STATUS_RE.test(p.status)) {
      return { ok: false, reason: 'BAD_STATUS' };
    }
  }
  if (msg.type === 'snapshot' && msg.revision > 0 && !isPlainObject(p.snapshot)) {
    return { ok: false, reason: 'BAD_SNAPSHOT' };
  }
  if (!validateJsonTree(p)) return { ok: false, reason: 'UNSAFE_PAYLOAD_TREE' };

  const sizeBytes = JSON.stringify(msg).length;
  if (sizeBytes > MAX_PAYLOAD_BYTES) return { ok: false, reason: 'PAYLOAD_TOO_LARGE' };

  return { ok: true, reason: 'OK', sizeBytes };
}

/**
 * Máquina de estados de sincronización del Aula Workbench (docente o alumno).
 * Mantiene separación estricta entre estado confirmado del aula y vista/práctica local.
 */
export class WorkbenchClassroomSync {
  constructor(opts = {}) {
    this.role = opts.role || 'solo'; // 'solo' | 'master' | 'student'
    this.sessionId = (typeof opts.sessionId === 'string' && SESSION_RE.test(opts.sessionId))
      ? opts.sessionId
      : 'aula-demo-01';
    this.onApplyState = typeof opts.onApplyState === 'function' ? opts.onApplyState : null;
    this.onRequestSnapshot = typeof opts.onRequestSnapshot === 'function' ? opts.onRequestSnapshot : null;
    this.onStatusChange = typeof opts.onStatusChange === 'function' ? opts.onStatusChange : null;

    this.reset();
  }

  reset() {
    this.localRevision = 0;
    this.pendingRemoteRevision = 0;
    this.syncStatus = this.role === 'solo' ? 'idle' : 'disconnected';
    this.connected = false;
    this.teacherToken = null;
    this.lastLab = null;
    this.lastSnapshot = null;
    this.lastFocusId = null;
    this.lastInstruction = '';
    this.lastStatusCode = 'READY';
    this.applyingRemote = false;
    this._resyncInFlight = false;
    this._resyncStartedMs = 0;
    this.metrics = {
      snapshotsApplied: 0,
      deltasApplied: 0,
      duplicatesIgnored: 0,
      foreignSessionIgnored: 0,
      gapRecoveries: 0,
      invalidRejected: 0,
      commitsPublished: 0,
      bytesReceived: 0,
      bytesSent: 0,
    };
  }

  setRole(nextRole, sessionId = null) {
    if (['solo', 'master', 'student'].includes(nextRole)) {
      this.role = nextRole;
    }
    if (typeof sessionId === 'string' && SESSION_RE.test(sessionId)) {
      this.sessionId = sessionId;
    }
    if (this.role === 'solo') {
      this.syncStatus = 'idle';
      this.connected = false;
      this.teacherToken = null;
    } else if (this.syncStatus === 'idle') {
      this.syncStatus = 'disconnected';
    }
    this._notify();
  }

  setTeacherAuth(sessionId, revision, teacherToken) {
    if (typeof sessionId === 'string' && SESSION_RE.test(sessionId)) {
      this.sessionId = sessionId;
    }
    if (Number.isInteger(revision) && revision >= 0) {
      this.localRevision = revision;
    }
    this.teacherToken = typeof teacherToken === 'string' ? teacherToken : null;
    this.connected = Boolean(this.teacherToken);
    this.syncStatus = this.connected ? 'synced' : 'disconnected';
    this._notify();
  }

  setConnected(isConn) {
    this.connected = Boolean(isConn);
    if (!this.connected) {
      this.handleDisconnect();
      return;
    }
    if (this.syncStatus === 'disconnected') {
      this.syncStatus = 'synced';
    }
    // Si estaba en `local_practice`, permanecer en práctica local y JAMÁS reenviar cambios locales
    this._notify();
  }

  /**
   * Ante desconexión, marca la réplica desactualizada conservando el último estado coherente.
   */
  handleDisconnect() {
    this.connected = false;
    if (this.role === 'student' && this.syncStatus !== 'local_practice') {
      this.syncStatus = 'stale';
    } else if (this.role === 'master') {
      this.syncStatus = 'disconnected';
    }
    this._notify();
  }

  /**
   * Permite al alumno practicar localmente sin alterar la sesión del docente ni reenviar al reconectar.
   */
  enterLocalPractice() {
    if (this.role !== 'student') return false;
    this.syncStatus = 'local_practice';
    this._notify();
    return true;
  }

  _triggerSnapshotRequest(reason) {
    const now = Date.now();
    if (this._resyncInFlight && (now - this._resyncStartedMs) < RESYNC_COALESCE_MS) {
      return false;
    }
    this._resyncInFlight = true;
    this._resyncStartedMs = now;
    if (this.onRequestSnapshot) {
      this.onRequestSnapshot(this.sessionId, reason);
    }
    return true;
  }

  completeSnapshotRequest() {
    this._resyncInFlight = false;
    this._resyncStartedMs = 0;
  }

  /**
   * Reincorpora al alumno a la sesión compartida solicitando una instantánea autoritativa.
   */
  resyncFromClassroom() {
    if (this.role !== 'student') return false;
    this.syncStatus = 'stale';
    this.localRevision = 0;
    this.pendingRemoteRevision = 0;
    this._resyncInFlight = false;
    this._notify();
    this._triggerSnapshotRequest('manual_resync');
    return true;
  }

  /**
   * Procesa confirmación `workbench_ack` tras reconexión SSE cuando el alumno ya estaba al día.
   */
  receiveAck(ack) {
    if (!isPlainObject(ack) || ack.schema !== WORKBENCH_CLASSROOM_SCHEMA) return { action: 'rejected_invalid' };
    if (ack.session !== this.sessionId) {
      this.metrics.foreignSessionIgnored++;
      return { action: 'ignored_foreign_session' };
    }
    if (!Number.isInteger(ack.revision) || ack.revision < 0) return { action: 'rejected_invalid' };
    if (this.syncStatus === 'local_practice') {
      this.pendingRemoteRevision = Math.max(this.pendingRemoteRevision, ack.revision);
      this._notify();
      return { action: 'deferred_local_practice' };
    }
    if (ack.revision === this.localRevision) {
      this.syncStatus = 'synced';
      this._resyncInFlight = false;
      this._notify();
      return { action: 'ack_synced', revision: ack.revision };
    }
    if (ack.revision > this.localRevision) {
      this.syncStatus = 'stale';
      this.metrics.gapRecoveries++;
      this._notify();
      this._triggerSnapshotRequest('ack_behind');
      return { action: 'ack_behind_resync', revision: ack.revision };
    }
    return { action: 'ack_ignored', revision: ack.revision };
  }

  /**
   * Construye un sobre compacto confirmado del docente listo para `POST /api/workbench/commit`.
   */
  buildTeacherCommit({ lab, snapshot, focusId = null, instruction = '', status = 'OK', action = null, forceSnapshot = false }) {
    if (!VALID_LABS.has(lab) || !isPlainObject(snapshot)) return null;
    const cleanFocus = (typeof focusId === 'string' && ID_RE.test(focusId)) ? focusId : null;
    const cleanInstr = typeof instruction === 'string' ? instruction.trim().slice(0, 240) : '';
    const cleanStatus = (typeof status === 'string' && STATUS_RE.test(status)) ? status : 'OK';

    const labChanged = this.lastLab !== lab;
    const useSnapshot = forceSnapshot || labChanged || !this.lastSnapshot || this.localRevision === 0;

    let msgType = useSnapshot ? 'snapshot' : 'delta';
    const payload = {
      focusId: cleanFocus,
      instruction: cleanInstr,
      status: cleanStatus,
    };

    if (msgType === 'snapshot') {
      payload.snapshot = deepCloneSafe(snapshot);
    } else {
      const delta = computeSnapshotDelta(this.lastSnapshot, snapshot);
      if (delta) {
        payload.delta = delta;
      }
      if (action && isPlainObject(action)) {
        payload.action = deepCloneSafe(action);
      }
    }

    const envelope = {
      schema: WORKBENCH_CLASSROOM_SCHEMA,
      session: this.sessionId,
      baseRevision: this.localRevision,
      resourceVersion: WORKBENCH_RESOURCE_VERSION,
      lab,
      type: msgType,
      payload,
    };
    return envelope;
  }

  markTeacherCommitAccepted(envelope, snapshotUsed) {
    if (!envelope || !Number.isInteger(envelope.revision)) return;
    this.localRevision = envelope.revision;
    this.lastLab = envelope.lab;
    if (snapshotUsed) this.lastSnapshot = deepCloneSafe(snapshotUsed);
    if (envelope.payload) {
      this.lastFocusId = envelope.payload.focusId ?? null;
      this.lastInstruction = envelope.payload.instruction ?? '';
      this.lastStatusCode = envelope.payload.status ?? 'OK';
    }
    this.syncStatus = 'synced';
    this.metrics.commitsPublished++;
    this.metrics.bytesSent += JSON.stringify(envelope).length;
    this._notify();
  }

  /**
   * Procesa un sobre entrante (SSE o instantánea HTTP) con deduplicación y recuperación ante huecos.
   */
  receiveEnvelope(msg) {
    const check = validateClassroomEnvelope(msg);
    if (!check.ok) {
      this.metrics.invalidRejected++;
      return { action: 'rejected_invalid', reason: check.reason };
    }
    this.metrics.bytesReceived += check.sizeBytes;

    // 1. Descartar mensajes de otra sesión
    if (msg.session !== this.sessionId) {
      this.metrics.foreignSessionIgnored++;
      return { action: 'ignored_foreign_session', session: msg.session };
    }

    // 2. Descartar duplicados o revisiones antiguas ya aplicadas
    if (msg.revision <= this.localRevision && !(msg.type === 'snapshot' && msg.revision === 0 && this.localRevision === 0)) {
      if (msg.revision > 0 || this.localRevision > 0) {
        this.metrics.duplicatesIgnored++;
        return { action: 'duplicate_ignored', revision: msg.revision };
      }
    }

    // 3. Si el alumno está en práctica local separada, no sobreescribir su experimento
    if (this.syncStatus === 'local_practice') {
      this.pendingRemoteRevision = Math.max(this.pendingRemoteRevision, msg.revision);
      this._notify();
      return { action: 'deferred_local_practice', revision: msg.revision };
    }

    // 4. Detectar hueco de revisión en deltas -> solicitar instantánea autoritativa (coalescida)
    if (msg.type === 'delta') {
      const expectedBase = this.localRevision;
      if (msg.baseRevision !== expectedBase || (this.lastLab && this.lastLab !== msg.lab && !msg.payload.snapshot)) {
        this.syncStatus = 'stale';
        const requested = this._triggerSnapshotRequest('revision_gap');
        if (requested) this.metrics.gapRecoveries++;
        this._notify();
        return {
          action: 'gap_detected_resync',
          expectedBase,
          receivedBase: msg.baseRevision,
          revision: msg.revision,
          coalesced: !requested,
        };
      }
    }

    // 5. Reconstruir instantánea objetivo sin alterar presentación local del alumno
    let targetSnap = null;
    let hasStateChange = false;
    if (msg.type === 'snapshot') {
      targetSnap = msg.payload.snapshot ? deepCloneSafe(msg.payload.snapshot) : null;
      hasStateChange = Boolean(targetSnap);
      this._resyncInFlight = false;
      this.metrics.snapshotsApplied++;
    } else {
      if (msg.payload.snapshot) {
        targetSnap = deepCloneSafe(msg.payload.snapshot);
        hasStateChange = true;
      } else if (msg.payload.delta) {
        if (!this.lastSnapshot) {
          this.syncStatus = 'stale';
          const requested = this._triggerSnapshotRequest('missing_base_snapshot');
          if (requested) this.metrics.gapRecoveries++;
          this._notify();
          return { action: 'gap_detected_resync', reason: 'missing_base_snapshot', revision: msg.revision, coalesced: !requested };
        }
        targetSnap = applySnapshotDelta(this.lastSnapshot, msg.payload.delta);
        hasStateChange = true;
      } else {
        // Cambio solo de foco/consigna: conservar snapshot y evitar reiniciar Packet Journey local
        targetSnap = this.lastSnapshot ? deepCloneSafe(this.lastSnapshot) : null;
        hasStateChange = false;
      }
      this.metrics.deltasApplied++;
    }

    this.localRevision = msg.revision;
    this.pendingRemoteRevision = msg.revision;
    this.lastLab = msg.lab;
    if (targetSnap) this.lastSnapshot = deepCloneSafe(targetSnap);
    this.lastFocusId = msg.payload.focusId ?? null;
    this.lastInstruction = msg.payload.instruction ?? '';
    this.lastStatusCode = msg.payload.status ?? 'OK';
    this.syncStatus = 'synced';

    if (this.onApplyState && msg.revision > 0) {
      this.applyingRemote = true;
      try {
        this.onApplyState({
          lab: msg.lab,
          snapshot: targetSnap,
          hasStateChange,
          focusId: this.lastFocusId,
          instruction: this.lastInstruction,
          status: this.lastStatusCode,
          revision: msg.revision,
          type: msg.type,
        });
      } finally {
        this.applyingRemote = false;
      }
    }

    this._notify();
    return { action: 'applied', revision: msg.revision, type: msg.type };
  }

  getSummary() {
    return {
      role: this.role,
      sessionId: this.sessionId,
      localRevision: this.localRevision,
      pendingRemoteRevision: this.pendingRemoteRevision,
      syncStatus: this.syncStatus,
      connected: this.connected,
      hasTeacherToken: Boolean(this.teacherToken),
      focusId: this.lastFocusId,
      instruction: this.lastInstruction,
      statusCode: this.lastStatusCode,
      metrics: { ...this.metrics },
    };
  }

  _notify() {
    if (this.onStatusChange) this.onStatusChange(this.getSummary());
  }
}
