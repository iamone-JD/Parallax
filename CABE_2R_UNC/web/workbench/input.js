/**
 * Parallax Workbench — Traductor unificado de entrada espacial (ratón, táctil, MediaPipe y XRHand).
 * Traduce entradas heterogéneas a un ciclo de vida determinista de gestos:
 *   idle -> active (select / grab / inspect) -> commit | cancel
 * Garantiza cancelación limpia con Escape, pérdida de seguimiento o cambio de laboratorio.
 */

export class WorkbenchInputController {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.activeGesture = null; // { kind, source, partId, meta, startedAt }
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) fn(this.activeGesture);
  }

  isBusy() {
    return this.activeGesture !== null;
  }

  getActiveGesture() {
    return this.activeGesture ? { ...this.activeGesture } : null;
  }

  begin(kind, source, partId = null, meta = {}) {
    if (this.activeGesture) {
      this.cancel('preempted');
    }
    this.activeGesture = {
      kind: String(kind || 'grab'),
      source: String(source || 'pointer'),
      partId: partId ? String(partId) : null,
      meta: { ...meta },
      startedAt: Date.now(),
    };
    if (this.callbacks.onBegin) this.callbacks.onBegin(this.activeGesture);
    this._emit();
    return this.activeGesture;
  }

  update(payload = {}) {
    if (!this.activeGesture) return false;
    this.activeGesture.meta = { ...this.activeGesture.meta, ...payload };
    if (this.callbacks.onUpdate) this.callbacks.onUpdate(this.activeGesture, payload);
    return true;
  }

  commit(payload = {}) {
    if (!this.activeGesture) return null;
    const finished = { ...this.activeGesture, meta: { ...this.activeGesture.meta, ...payload } };
    this.activeGesture = null;
    let result = null;
    if (this.callbacks.onCommit) result = this.callbacks.onCommit(finished);
    this._emit();
    return result;
  }

  cancel(reason = 'user_cancel') {
    if (!this.activeGesture) return false;
    const cancelled = { ...this.activeGesture, reason: String(reason) };
    this.activeGesture = null;
    if (this.callbacks.onCancel) this.callbacks.onCancel(cancelled);
    this._emit();
    return true;
  }

  dispose() {
    this.cancel('dispose');
    this.listeners.clear();
  }
}
