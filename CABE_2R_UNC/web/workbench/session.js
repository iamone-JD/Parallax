/**
 * Parallax Workbench — Sesión local de banco de trabajo.
 * Coordina el adaptador del laboratorio activo, la presentación local (selección, búsqueda,
 * aislamiento, factores de inspección visual desde pose home), el historial atómico undo/redo
 * de comandos científicos/mecánicos confirmados y la cancelación segura al cambiar de laboratorio.
 */

import { WorkbenchInputController } from './input.js';

export const WORKBENCH_SESSION_SCHEMA = 'parallax.workbench.session.v1';

export class WorkbenchSession {
  constructor(opts = {}) {
    this.onRecoverCamera = typeof opts.onRecoverCamera === 'function' ? opts.onRecoverCamera : null;
    this.onCancelGesture = typeof opts.onCancelGesture === 'function' ? opts.onCancelGesture : null;
    this.onConfirmedChange = typeof opts.onConfirmedChange === 'function' ? opts.onConfirmedChange : null;
    this.adapter = null;
    this.labId = null;

    // Estado de presentación local (nunca contamina el motor científico)
    this.selectedPartId = null;
    this.isolatedPartId = null;
    this.searchQuery = '';
    this.inspectionFactors = new Map(); // partId -> number in [0, 1]

    // Estado proyectado del Aula Workbench (Entrega 3 — solo informativo en el inspector)
    this.classroomState = null;
    this.classroomActions = null;
    this._applyingRemote = false;

    // Historial atómico de estados confirmados (undo/redo con nueva rama tras deshacer)
    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 30;

    this.lastFeedback = {
      level: 'info',
      code: 'READY',
      message: 'Selecciona una pieza en 3D o en el árbol para inspeccionar sin interrumpir la simulación.',
      hint: '',
    };

    this.input = new WorkbenchInputController({
      onCancel: (cancelled) => {
        if (this.adapter && typeof this.adapter.cancelPreview === 'function') {
          this.adapter.cancelPreview(cancelled.reason);
        }
        this._setFeedback('warn', 'GESTURE_CANCELLED', `Gesto cancelado (${cancelled.reason}). Estado confirmado preservado.`);
      },
    });

    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(meta = null) {
    for (const fn of this.listeners) fn(this, meta);
  }

  _setFeedback(level, code, message, hint = '', meta = null) {
    this.lastFeedback = { level, code, message, hint };
    this.emit(meta);
  }

  notifyFeedback(level, code, message, hint = '') {
    this._setFeedback(level || 'info', code || 'INFO', message || '', hint || '');
  }

  setClassroomContext(summary, actions = null) {
    this.classroomState = summary ? { ...summary } : null;
    if (actions !== null) this.classroomActions = actions;
    this.emit();
  }

  _notifyConfirmedChange(kind, code, message, extra = null) {
    if (this._applyingRemote || !this.onConfirmedChange || !this.adapter || typeof this.adapter.snapshot !== 'function') {
      return;
    }
    this.onConfirmedChange({
      kind,
      labId: this.labId,
      code: code || 'OK',
      message: message || '',
      snapshot: this.adapter.snapshot(),
      selectedPartId: this.selectedPartId,
      extra,
    });
  }

  /**
   * Aplica una instantánea autoritativa recibida del aula sin alterar la cámara ni la
   * presentación local del alumno y sin disparar publicación de vuelta.
   */
  applyRemoteSnapshot(snapshot, meta = {}) {
    if (!this.adapter || typeof this.adapter.restore !== 'function') return false;
    this.cancelActiveGesture('remote_sync');
    this._applyingRemote = true;
    let ok = true;
    try {
      if (snapshot) {
        ok = Boolean(this.adapter.restore(snapshot));
      }
      if (ok) {
        this._pushPresentationToAdapter();
        const revTag = Number.isInteger(meta.revision) ? `rev. #${meta.revision}` : 'aula';
        const instr = meta.instruction ? ` — ${meta.instruction}` : '';
        this._setFeedback(
          'info',
          meta.status || 'CLASSROOM_SYNC',
          `Aula sincronizada (${revTag})${instr}`,
          meta.focusId ? `Foco sugerido por docente: ${meta.focusId} (tu cámara sigue siendo local).` : '',
        );
      }
    } finally {
      this._applyingRemote = false;
    }
    return ok;
  }

  attachAdapter(labId, adapter) {
    // Cancelar cualquier gesto pendiente antes de soltar el laboratorio previo
    this.cancelActiveGesture('lab_switch');
    this.adapter = adapter || null;
    this.labId = labId || null;
    this.selectedPartId = null;
    this.isolatedPartId = null;
    this.searchQuery = '';
    this.inspectionFactors.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;

    if (this.adapter) {
      const parts = this.listParts();
      if (parts.length > 0) this.selectedPartId = parts[0].id;
      this._pushPresentationToAdapter();
      this._setFeedback(
        'info',
        'READY',
        'Banco Workbench activo: inspecciona piezas visualmente o confirma cambios funcionales.',
      );
    } else {
      this.emit();
    }
  }

  detachAdapter(reason = 'detach') {
    this.cancelActiveGesture(reason);
    if (this.adapter) {
      this.isolatedPartId = null;
      this.inspectionFactors.clear();
      this._pushPresentationToAdapter();
    }
    this.adapter = null;
    this.labId = null;
    this.emit();
  }

  listParts() {
    if (!this.adapter || typeof this.adapter.listParts !== 'function') return [];
    return this.adapter.listParts();
  }

  getFilteredParts() {
    const all = this.listParts();
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((p) => (
      p.id.toLowerCase().includes(q) ||
      p.label.toLowerCase().includes(q) ||
      (p.alias && p.alias.toLowerCase().includes(q)) ||
      (p.kind && p.kind.toLowerCase().includes(q))
    ));
  }

  setSearchQuery(q) {
    this.searchQuery = String(q || '').slice(0, 64);
    this.emit();
  }

  selectPart(partId) {
    const parts = this.listParts();
    if (partId && !parts.some((p) => p.id === partId)) return false;
    this.selectedPartId = partId || null;
    this._pushPresentationToAdapter();
    this.emit();
    return true;
  }

  isolatePart(partId) {
    const next = (!partId || this.isolatedPartId === partId) ? null : partId;
    if (next && !this.listParts().some((p) => p.id === next)) return false;
    this.isolatedPartId = next;
    if (next) this.selectedPartId = next;
    this._pushPresentationToAdapter();
    this._setFeedback(
      'info',
      next ? 'ISOLATED' : 'VIEW_ALL',
      next ? `Pieza aislada visualmente (${next}). El estado científico no cambia.` : 'Vista completa restaurada.',
    );
    return true;
  }

  /**
   * Separación visual local (0..1 desde pose `home`).
   * NUNCA muta el motor científico ni interrumpe tráfico / LEDs.
   */
  setInspectionFactor(partId, factor01, opts = {}) {
    if (!partId || !this.adapter) return false;
    const clamped = Math.max(0, Math.min(1, Number(factor01) || 0));
    this.inspectionFactors.set(partId, clamped);
    this._pushPresentationToAdapter();
    this._setFeedback(
      'info',
      'VISUAL_INSPECT',
      clamped > 0.01
        ? `Inspección visual de "${partId}" (${Math.round(clamped * 100)}%). La pieza sigue instalada y el experimento continúa.`
        : `Vista de "${partId}" recompuesta en su posición original.`,
      '',
      opts && opts.live ? { live: true, partId, factor: clamped } : null,
    );
    return true;
  }

  getInspectionFactor(partId) {
    return this.inspectionFactors.get(partId) || 0;
  }

  inspectSelected() {
    if (!this.adapter || !this.selectedPartId || typeof this.adapter.inspect !== 'function') return null;
    return this.adapter.inspect(this.selectedPartId);
  }

  /**
   * Ejecuta un comando funcional atómico sobre el adaptador del laboratorio.
   * Valida precondiciones y solo registra historial si el cambio fue confirmado.
   */
  commitCommand(command) {
    if (!this.adapter || typeof this.adapter.commit !== 'function') {
      return { ok: false, code: 'NO_ADAPTER', message: 'No hay laboratorio conectado.' };
    }

    const beforeSnap = typeof this.adapter.snapshot === 'function'
      ? JSON.stringify(this.adapter.snapshot())
      : null;

    const res = this.adapter.commit(command);
    if (!res || !res.ok) {
      this._setFeedback(
        'warn',
        (res && res.code) || 'REJECTED',
        (res && res.message) || 'Operación rechazada por el motor del laboratorio.',
        (res && res.hint) || '',
      );
      return res || { ok: false, code: 'REJECTED' };
    }

    if (beforeSnap !== null && !res.noop && res.recordHistory !== false) {
      const afterSnap = JSON.stringify(this.adapter.snapshot());
      if (afterSnap !== beforeSnap) {
        this.undoStack.push(beforeSnap);
        if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
        // Una acción confirmada después de deshacer abre una rama nueva del historial
        this.redoStack.length = 0;
      }
    }

    // Si una pieza desmontada tenía separación visual previa, poner su offset visual en 0
    if (command && command.type === 'remove_part' && command.partId) {
      this.inspectionFactors.set(command.partId, 0);
    }

    this._pushPresentationToAdapter();
    this._setFeedback(
      'ok',
      res.code || 'OK',
      res.message || 'Cambio confirmado.',
      res.hint || '',
    );
    if (!res.noop) {
      this._notifyConfirmedChange('commit', res.code || 'OK', res.message || '', { command });
    }
    return res;
  }

  /**
   * Registra en el historial un cambio que ocurrió directamente por manipulación 3D confirmada
   * (p. ej. arrastrar y soltar un cable RJ45) para que Deshacer/Rehacer sea unificado.
   */
  recordExternalCommit(beforeSnapObj, feedbackMsg = 'Conexión actualizada.') {
    if (!beforeSnapObj || !this.adapter || typeof this.adapter.snapshot !== 'function') return;
    const beforeStr = typeof beforeSnapObj === 'string' ? beforeSnapObj : JSON.stringify(beforeSnapObj);
    const afterStr = JSON.stringify(this.adapter.snapshot());
    if (beforeStr === afterStr) return;
    this.undoStack.push(beforeStr);
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.redoStack.length = 0;
    this._pushPresentationToAdapter();
    this._setFeedback('ok', 'COMMITTED', feedbackMsg);
    this._notifyConfirmedChange('external_commit', 'COMMITTED', feedbackMsg);
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    if (!this.adapter || !this.undoStack.length || typeof this.adapter.restore !== 'function') {
      return false;
    }
    this.cancelActiveGesture('undo');
    const curSnap = JSON.stringify(this.adapter.snapshot());
    const prevSnap = this.undoStack.pop();
    const ok = this.adapter.restore(JSON.parse(prevSnap));
    if (!ok) {
      this.undoStack.push(prevSnap);
      return false;
    }
    this.redoStack.push(curSnap);
    this._pushPresentationToAdapter();
    this._setFeedback('info', 'UNDO', 'Última acción deshecha. Estado confirmado restaurado.');
    this._notifyConfirmedChange('undo', 'UNDO', 'Acción deshecha por el docente.');
    return true;
  }

  redo() {
    if (!this.adapter || !this.redoStack.length || typeof this.adapter.restore !== 'function') {
      return false;
    }
    this.cancelActiveGesture('redo');
    const curSnap = JSON.stringify(this.adapter.snapshot());
    const nextSnap = this.redoStack.pop();
    const ok = this.adapter.restore(JSON.parse(nextSnap));
    if (!ok) {
      this.redoStack.push(nextSnap);
      return false;
    }
    this.undoStack.push(curSnap);
    this._pushPresentationToAdapter();
    this._setFeedback('info', 'REDO', 'Acción rehecha.');
    this._notifyConfirmedChange('redo', 'REDO', 'Acción rehecha por el docente.');
    return true;
  }

  /**
   * Recuperar vista local: recompone separaciones visuales, quita aislamiento y centra cámara.
   * NUNCA modifica cables, energía, IPs ni estado científico.
   */
  recoverView() {
    this.cancelActiveGesture('recover_view');
    this.isolatedPartId = null;
    this.inspectionFactors.clear();
    if (this.adapter && typeof this.adapter.recoverVisuals === 'function') {
      this.adapter.recoverVisuals();
    }
    this._pushPresentationToAdapter();
    if (this.onRecoverCamera) this.onRecoverCamera();
    this._setFeedback('info', 'VIEW_RECOVERED', 'Vista local recuperada sin modificar el estado científico.');
  }

  /**
   * Reiniciar experimento: delega al adaptador manteniendo separación clara frente a `recoverView()`.
   */
  resetExperiment() {
    this.cancelActiveGesture('reset');
    if (!this.adapter) return false;
    this.isolatedPartId = null;
    this.inspectionFactors.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    if (typeof this.adapter.reset === 'function') this.adapter.reset();
    const parts = this.listParts();
    this.selectedPartId = parts.length ? parts[0].id : null;
    this._pushPresentationToAdapter();
    this._setFeedback('info', 'EXPERIMENT_RESET', 'Experimento reiniciado a su estado base.');
    this._notifyConfirmedChange('reset', 'EXPERIMENT_RESET', 'Experimento reiniciado a su estado base.');
    return true;
  }

  cancelActiveGesture(reason = 'user_cancel') {
    const hadInput = this.input.cancel(reason);
    let hadAdapterPreview = false;
    if (!hadInput && this.adapter && typeof this.adapter.cancelPreview === 'function') {
      hadAdapterPreview = Boolean(this.adapter.cancelPreview(reason));
      if (hadAdapterPreview) {
        this._setFeedback('warn', 'GESTURE_CANCELLED', 'Arrastre cancelado. Se restauró la pose confirmada.');
      }
    }
    if (this.onCancelGesture) this.onCancelGesture(reason);
    return hadInput || hadAdapterPreview;
  }

  _pushPresentationToAdapter() {
    if (!this.adapter || typeof this.adapter.preview !== 'function') return;
    const factorsObj = {};
    for (const [k, v] of this.inspectionFactors.entries()) factorsObj[k] = v;
    this.adapter.preview({
      selectedPartId: this.selectedPartId,
      isolatedPartId: this.isolatedPartId,
      inspectionFactors: factorsObj,
    });
  }

  dispose() {
    this.detachAdapter('dispose');
    this.input.dispose();
    this.listeners.clear();
  }
}
