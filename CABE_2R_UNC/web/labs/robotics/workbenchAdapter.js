/**
 * Adaptador oficial Parallax Workbench para el Laboratorio de Robótica Industrial 2R (Entrega 2).
 *
 * Reglas de rigor físico y seguridad mecánica (Sección 5.3):
 * - Los pivotes cinemáticos y los cálculos de `shared/kinematics.js` + `kinematicsAdv.js`
 *   permanecen intactos durante la inspección visual (cero deriva tras N ciclos de inspección).
 * - Pausar trayectorias y Pick & Place antes de cualquier desmontaje funcional.
 * - Si la pinza sostiene un objeto, rechazar su desmontaje (`REQUIRES_EMPTY_GRIPPER`)
 *   solicitando depositarlo primero.
 * - Bloquear nuevos movimientos mientras falte una pieza crítica (`CRITICAL_PART_MISSING`).
 * - Al recomponer, recalcular la postura desde el estado articular validando límites y colisiones;
 *   reanudar movimiento automático únicamente por decisión explícita del usuario.
 * - No inventa mediciones de torque, fuerza ni consumo eléctrico sin modelo dinámico.
 */

import { fk } from '../../shared/kinematics.js';
import {
  DEFAULT_JOINT_LIMITS,
  checkArmCollisions,
  computeEndEffectorVelocity,
  computeJacobian2R,
  solveIKWithLimits,
} from './kinematicsAdv.js';
import { AssemblyRegistry, validatePartRequirements } from '../../workbench/assembly.js';

export const ROBOT_WORKBENCH_SCHEMA = 'parallax.workbench.robotics.v1';

export function createRoboticsWorkbenchAdapter(host) {
  const assembly = new AssemblyRegistry();
  let boundSession = null;
  let wbPresentation = {
    selectedPartId: null,
    isolatedPartId: null,
    inspectionFactors: {},
  };
  let lastValidationNote = 'Cinemática validada · sin piezas críticas faltantes.';
  let lastObservedHeldId = null;
  const wbDom = {
    badge: null,
    readout: null,
    gripBtn: null,
    pickBtn: null,
  };

  assembly.setDescriptors([
    {
      id: 'robot',
      parentId: null,
      label: 'Manipulador Industrial 2R',
      alias: '2R',
      kind: 'robot',
      home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
    },
    {
      id: 'robot.base',
      parentId: 'robot',
      label: 'Base Pedestal y Servo J1',
      alias: 'BASE',
      kind: 'base',
      home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
    },
    {
      id: 'robot.joint1',
      parentId: 'robot.base',
      label: 'Articulación Rotacional J1 (θ₁)',
      alias: 'J1',
      kind: 'joint',
      home: { positionM: [0, 0.062, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.042, 0],
      separableVisual: true,
    },
    {
      id: 'robot.j1_cover',
      parentId: 'robot.joint1',
      label: 'Carcasa Encoder J1',
      alias: 'ENC1',
      kind: 'cover',
      home: { positionM: [0, 0.0165, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.042, 0],
      removalAxisLocal: [0, 1, 0],
      separableVisual: true,
      removableFunctional: true,
      critical: false,
    },
    {
      id: 'robot.link1',
      parentId: 'robot.joint1',
      label: 'Eslabón Mecanizado L₁',
      alias: 'L1',
      kind: 'link',
      home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.055, 0],
      separableVisual: true,
    },
    {
      id: 'robot.joint2',
      parentId: 'robot.link1',
      label: 'Articulación de Codo J2 (θ₂)',
      alias: 'J2',
      kind: 'joint',
      home: { positionM: [0.20, 0.034, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.048, 0],
      separableVisual: true,
    },
    {
      id: 'robot.j2_cover',
      parentId: 'robot.joint2',
      label: 'Carcasa Encoder J2',
      alias: 'ENC2',
      kind: 'cover',
      home: { positionM: [0, 0.0155, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.042, 0],
      removalAxisLocal: [0, 1, 0],
      separableVisual: true,
      removableFunctional: true,
      critical: false,
    },
    {
      id: 'robot.link2',
      parentId: 'robot.joint2',
      label: 'Eslabón Distal L₂',
      alias: 'L2',
      kind: 'link',
      home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, 0.052, 0],
      separableVisual: true,
    },
    {
      id: 'robot.gripper',
      parentId: 'robot.link2',
      label: 'Efector Final (Pinza / Punta)',
      alias: 'GRIP',
      kind: 'gripper',
      home: { positionM: [0.20, 0, 0], quaternion: [0, 0, 0, 1] },
      inspectionOffsetM: [0, -0.044, 0],
      removalAxisLocal: [0, -1, 0],
      requires: ['gripper_empty'],
      separableVisual: true,
      removableFunctional: true,
      critical: true,
    },
  ]);

  function getMissingCriticalParts() {
    const missing = [];
    for (const d of assembly.list()) {
      if (d.critical && !d.installed) missing.push(d);
    }
    return missing;
  }

  function isMotionBlocked() {
    const missing = getMissingCriticalParts();
    if (missing.length > 0) {
      return {
        blocked: true,
        code: 'CRITICAL_PART_MISSING',
        missingIds: missing.map((m) => m.id),
        message: `Movimiento bloqueado: falta pieza crítica (${missing.map((m) => m.label).join(', ')}).`,
        hint: 'Reinstala la pieza crítica desde el inspector o pulsa Deshacer para rehabilitar el movimiento.',
      };
    }
    return { blocked: false, code: 'OK', missingIds: [], message: '' };
  }

  function getKinematicMetrics() {
    const st = host.getState();
    const pos = fk(st.aDeg, st.bDeg, st.L1, st.L2);
    const ik = solveIKWithLimits(
      st.targetX,
      st.targetY,
      st.L1,
      st.L2,
      st.useElbowUp,
      st.jointLimitsEnabled ? DEFAULT_JOINT_LIMITS : null,
    );
    const jac = computeJacobian2R(st.aDeg, st.bDeg, st.L1, st.L2);
    const vel = computeEndEffectorVelocity(jac, st.velA || 0, st.velB || 0);
    const col = checkArmCollisions(st.aDeg, st.bDeg, st.L1, st.L2, st.safetyObstacle ? [st.safetyObstacle] : []);
    return { st, pos, ik, jac, vel, col };
  }

  function applyVisualsToModel() {
    const model = host.getModel();
    if (!model || typeof model.applyWorkbenchVisuals !== 'function') return;
    const isolatedIds = wbPresentation.isolatedPartId
      ? assembly.getSubtreeIds(wbPresentation.isolatedPartId)
      : null;
    const installedMap = {};
    for (const d of assembly.list()) installedMap[d.id] = d.installed;
    model.applyWorkbenchVisuals({
      isolatedIds,
      inspectionFactors: wbPresentation.inspectionFactors,
      installedMap,
    });
  }

  function updateLiveReadout() {
    const lock = isMotionBlocked();
    const { st, pos, ik, jac, vel, col } = getKinematicMetrics();
    // Si Pick & Place atrapó o soltó una pieza automáticamente mientras está seleccionado el efector,
    // refrescar el inspector una sola vez para mantener coherentes los botones de pinza/carga.
    if (boundSession && st.heldPayloadId !== lastObservedHeldId) {
      lastObservedHeldId = st.heldPayloadId || null;
      if (wbPresentation.selectedPartId === 'robot.gripper') {
        boundSession.emit();
        return;
      }
    }
    if (!wbDom.badge || !wbDom.readout) return;
    const badgeTxt = lock.blocked
      ? 'BLOQUEADO'
      : (col.colliding ? 'COLISIÓN' : (ik.limited ? 'LÍMITE' : (jac.nearSingularity ? 'SINGULAR' : 'OK')));
    wbDom.badge.textContent = badgeTxt;
    wbDom.badge.className = 'net-badge ' + (badgeTxt === 'OK' ? 'ok' : 'err');
    wbDom.readout.textContent = [
      `FK punta: (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) cm · θ₁=${st.aDeg.toFixed(1)}° · θ₂=${st.bDeg.toFixed(1)}°`,
      `Jacobiano w=${jac.manipulability.toFixed(2)} · det(J)=${jac.det.toFixed(1)} · |v|=${vel.speed.toFixed(1)} cm/s`,
      `Pick&Place: ${st.completedCount}/${st.payloadCount} (${st.pickPhase}) · Pinza: ${st.heldPayloadId ? `Sostiene ${st.heldPayloadId}` : (st.gripperClosed ? 'Cerrada' : 'Abierta')}`,
      lock.blocked ? lock.message : lastValidationNote,
    ].join('\n');
    if (wbDom.gripBtn) {
      wbDom.gripBtn.textContent = st.gripperClosed ? 'Pinza: Cerrada' : 'Pinza: Abierta';
      wbDom.gripBtn.setAttribute('aria-pressed', String(Boolean(st.gripperClosed)));
      wbDom.gripBtn.disabled = lock.blocked;
    }
    if (wbDom.pickBtn) {
      wbDom.pickBtn.textContent = st.pickActive ? '⏸ Pausar Pick&Place' : '▶ Pick & Place';
      wbDom.pickBtn.setAttribute('aria-pressed', String(Boolean(st.pickActive)));
      wbDom.pickBtn.disabled = lock.blocked;
    }
  }

  function pauseAllAutoMotion() {
    if (typeof host.pauseAutoMotion === 'function') host.pauseAutoMotion();
  }

  function revalidatePostureFromJoints() {
    const { st, pos, ik, col } = getKinematicMetrics();
    if (typeof host.syncTargetToFk === 'function') {
      host.syncTargetToFk(pos.x, pos.y);
    }
    const statusParts = [`Postura FK (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) cm`];
    if (ik.limited) statusParts.push('tope articular activo');
    if (col.colliding) statusParts.push(`colisión en ${col.hits[0].link}`);
    else statusParts.push('sin colisiones');
    lastValidationNote = `Rearmado validado: ${statusParts.join(' · ')}. Reanuda trayectorias manualmente.`;
    return { pos, ik, col };
  }

  return {
    bindSession(session) {
      boundSession = session || null;
      if (!boundSession) {
        wbDom.badge = null;
        wbDom.readout = null;
        wbDom.gripBtn = null;
        wbDom.pickBtn = null;
        wbPresentation = { selectedPartId: null, isolatedPartId: null, inspectionFactors: {} };
        applyVisualsToModel();
      } else {
        lastObservedHeldId = host.getState().heldPayloadId || null;
        applyVisualsToModel();
      }
    },

    isMotionBlocked,
    updateLiveReadout,

    listParts() {
      const { st } = getKinematicMetrics();
      return assembly.list().map((p) => {
        let statusTag = '';
        if (p.id === 'robot') statusTag = isMotionBlocked().blocked ? 'BLOQUEADO' : 'LISTO';
        else if (p.id === 'robot.joint1') statusTag = `${st.aDeg.toFixed(0)}°`;
        else if (p.id === 'robot.joint2') statusTag = `${st.bDeg.toFixed(0)}°`;
        else if (p.id === 'robot.link1') statusTag = `${st.L1} cm`;
        else if (p.id === 'robot.link2') statusTag = `${st.L2} cm`;
        else if (p.id === 'robot.gripper') {
          if (!p.installed) statusTag = 'CRÍTICA';
          else statusTag = st.heldPayloadId ? `CON ${st.heldPayloadId}` : (st.gripperClosed ? 'CERRADA' : 'ABIERTA');
        }
        return { ...p, statusTag };
      });
    },

    inspect(partId) {
      const desc = assembly.get(partId);
      if (!desc) return null;
      const installed = assembly.isInstalled(partId);
      const { st, pos, ik, jac, col } = getKinematicMetrics();
      const lock = isMotionBlocked();
      const properties = [];
      const actions = [];

      if (desc.id === 'robot' || desc.id === 'robot.base') {
        properties.push(['Configuración', `Brazo 2R planar · L₁=${st.L1} cm · L₂=${st.L2} cm`]);
        properties.push(['Postura FK real', `(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}) cm · θ₁=${st.aDeg.toFixed(1)}° · θ₂=${st.bDeg.toFixed(1)}°`]);
        properties.push(['Jacobiano 2×2', `w=${jac.manipulability.toFixed(3)} · det(J)=${jac.det.toFixed(1)}`]);
        properties.push(['Colisiones', col.colliding ? `COLISIÓN (${col.hits[0].link})` : 'Despejado']);
        properties.push(['Estado operativo', lock.blocked ? lock.message : 'Operativo (solo magnitudes cinemáticas reales)']);
        actions.push({
          label: 'Postura (20, 20) cm',
          command: { type: 'move_target', x: 20, y: 20 },
          disabled: lock.blocked,
        });
        actions.push({
          label: st.useElbowUp ? 'Codo: Arriba → Abajo' : 'Codo: Abajo → Arriba',
          command: { type: 'flip_elbow' },
          disabled: lock.blocked,
        });
      } else if (desc.kind === 'joint') {
        const isJ1 = desc.id === 'robot.joint1';
        properties.push(['Ángulo articular', isJ1 ? `θ₁ = ${st.aDeg.toFixed(2)}°` : `θ₂ = ${st.bDeg.toFixed(2)}°`]);
        properties.push(['Velocidad angular', isJ1 ? `ω₁ = ${(st.velA || 0).toFixed(1)} °/s` : `ω₂ = ${(st.velB || 0).toFixed(1)} °/s`]);
        properties.push(['Límites articulares', st.jointLimitsEnabled ? (isJ1 ? '±150° (ACTIVOS)' : '±155° (ACTIVOS)') : 'Desactivados']);
        properties.push(['Pivote matemático', 'Fijo durante inspección visual (0 deriva)']);
        actions.push({
          label: st.jointLimitsEnabled ? 'Límites ±150°: ON' : 'Límites ±150°: OFF',
          command: { type: 'toggle_limits' },
          pressed: st.jointLimitsEnabled,
        });
      } else if (desc.kind === 'cover') {
        properties.push(['Estado mecánico', installed ? 'Instalada sobre encoder' : 'Desmontada en bandeja']);
        properties.push(['Pieza crítica', 'No (desmontar pausa trayectorias, no bloquea movimiento)']);
        properties.push(['Rigor cinemático', 'Retirar la carcasa no modifica θ₁, θ₂ ni puntos de colisión.']);
        if (installed) {
          const curF = wbPresentation.inspectionFactors[desc.id] || 0;
          actions.push({
            label: curF > 0.5 ? 'Recomponer tapa (visual)' : 'Separar tapa (visual)',
            visualFactor: curF > 0.5 ? 0 : 1,
            pressed: curF > 0.5,
          });
          actions.push({
            label: 'Desmontar tapa (funcional)',
            command: { type: 'remove_part', partId: desc.id },
          });
        } else {
          actions.push({
            label: 'Reinstalar tapa',
            command: { type: 'install_part', partId: desc.id },
          });
        }
      } else if (desc.kind === 'link') {
        const isL1 = desc.id === 'robot.link1';
        properties.push(['Longitud real', isL1 ? `${st.L1} cm (${(st.L1 * 0.01).toFixed(2)} m)` : `${st.L2} cm (${(st.L2 * 0.01).toFixed(2)} m)`]);
        properties.push(['Colisión segmento-círculo', col.hits.some((h) => h.link === (isL1 ? 'link1' : 'link2')) ? 'EN COLISIÓN' : 'Libre']);
        properties.push(['Marco matemático', 'Hijo de representación separado del pivote cinemático']);
        actions.push({
          label: st.safetyObstacle && st.safetyObstacle.enabled ? 'Obstáculo: ON' : 'Obstáculo: OFF',
          command: { type: 'toggle_obstacle' },
          pressed: Boolean(st.safetyObstacle && st.safetyObstacle.enabled),
        });
      } else if (desc.id === 'robot.gripper') {
        properties.push(['Estado mecánico', installed ? 'Instalada en muñeca' : 'DESMONTADA (pieza crítica faltante)']);
        properties.push(['Efector activo', st.toolMode === 'stylus' ? 'Punta trazadora CNC' : 'Pinza paralela 2 dedos']);
        properties.push(['Carga sostenida', st.heldPayloadId ? `${st.heldPayloadId} (depositar antes de desmontar)` : 'Vacía (gripper_empty cumplido)']);
        properties.push(['Requisito funcional', 'gripper_empty + pausa de trayectoria']);
        if (installed) {
          actions.push({
            label: st.gripperClosed ? 'Abrir pinza / soltar' : 'Cerrar pinza',
            command: { type: 'toggle_gripper' },
            pressed: st.gripperClosed,
          });
          actions.push({
            label: 'Desmontar pinza (funcional)',
            command: { type: 'remove_part', partId: desc.id },
          });
        } else {
          actions.push({
            label: 'Reinstalar pinza (rearmar)',
            command: { type: 'install_part', partId: desc.id },
          });
        }
      }

      return {
        ...desc,
        installed,
        visualSliderLabel: 'Separación visual (sin alterar cinemática)',
        properties,
        actions,
      };
    },

    preview(presentation = {}) {
      wbPresentation = {
        selectedPartId: presentation.selectedPartId ?? wbPresentation.selectedPartId,
        isolatedPartId: presentation.isolatedPartId !== undefined ? presentation.isolatedPartId : wbPresentation.isolatedPartId,
        inspectionFactors: presentation.inspectionFactors ? { ...presentation.inspectionFactors } : wbPresentation.inspectionFactors,
      };
      applyVisualsToModel();
    },

    recoverVisuals() {
      wbPresentation.isolatedPartId = null;
      wbPresentation.inspectionFactors = {};
      const model = host.getModel();
      if (model && typeof model.setExplode === 'function') model.setExplode(0);
      if (typeof host.onResetExplodeUi === 'function') host.onResetExplodeUi();
      applyVisualsToModel();
    },

    cancelPreview() {
      return false;
    },

    commit(command) {
      if (!command || typeof command !== 'object') {
        return { ok: false, code: 'INVALID_COMMAND', message: 'Comando robótico inválido.' };
      }

      if (command.type === 'remove_part') {
        const desc = assembly.get(command.partId);
        if (!desc || !desc.removableFunctional) {
          return { ok: false, code: 'NOT_REMOVABLE', message: 'Esta pieza solo admite inspección visual.' };
        }
        if (!assembly.isInstalled(desc.id)) {
          return { ok: false, code: 'ALREADY_REMOVED', noop: true, message: `"${desc.label}" ya está en la bandeja.` };
        }

        // Regla 5.3: pausar trayectoria / Pick & Place antes del desmontaje
        pauseAllAutoMotion();

        const st = host.getState();
        const req = validatePartRequirements(desc, {
          holdingObject: Boolean(st.heldPayloadId),
        });
        if (!req.ok) return req;

        assembly.setInstalled(desc.id, false);
        applyVisualsToModel();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: desc.critical ? 'CRITICAL_PART_REMOVED' : 'PART_REMOVED',
          message: desc.critical
            ? `"${desc.label}" desmontada. Movimiento bloqueado hasta rearmar.`
            : `"${desc.label}" desmontada (trayectoria pausada).`,
        };
      }

      if (command.type === 'install_part') {
        const desc = assembly.get(command.partId);
        if (!desc) return { ok: false, code: 'UNKNOWN_PART', message: 'Pieza inexistente.' };
        if (assembly.isInstalled(desc.id)) {
          return { ok: false, code: 'ALREADY_INSTALLED', noop: true, message: `"${desc.label}" ya está instalada.` };
        }

        assembly.setInstalled(desc.id, true);
        pauseAllAutoMotion();
        const check = revalidatePostureFromJoints();
        applyVisualsToModel();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: 'PART_REASSEMBLED',
          message: `"${desc.label}" reinstalada · FK (${check.pos.x.toFixed(1)}, ${check.pos.y.toFixed(1)}) cm validada.`,
          hint: 'Trayectorias permanecen en pausa hasta que decidas reanudarlas.',
        };
      }

      if (command.type === 'toggle_gripper') {
        const lock = isMotionBlocked();
        if (lock.blocked) return { ok: false, ...lock };
        const res = host.toggleGripper();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: 'GRIPPER_UPDATED',
          message: res.message || 'Estado de pinza actualizado.',
        };
      }

      if (command.type === 'move_target') {
        const lock = isMotionBlocked();
        if (lock.blocked) return { ok: false, ...lock };
        const tx = Number(command.x);
        const ty = Number(command.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
          return { ok: false, code: 'INVALID_TARGET', message: 'Coordenadas objetivo no finitas.' };
        }
        pauseAllAutoMotion();
        const res = host.setTarget(tx, ty, Boolean(command.instant));
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: res.ik.status === 'out-max' || res.ik.status === 'out-min' ? 'TARGET_OUT_OF_RANGE' : 'TARGET_UPDATED',
          message: `Objetivo (${tx.toFixed(1)}, ${ty.toFixed(1)}) cm → IK ${res.ik.status} (θ₁=${res.ik.active.a.toFixed(1)}°, θ₂=${res.ik.active.b.toFixed(1)}°).`,
          ik: res.ik,
        };
      }

      if (command.type === 'flip_elbow') {
        const lock = isMotionBlocked();
        if (lock.blocked) return { ok: false, ...lock };
        const res = host.flipElbow(Boolean(command.instant));
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: 'ELBOW_FLIPPED',
          message: `Configuración cambiada a ${res.useElbowUp ? 'codo arriba' : 'codo abajo'}.`,
        };
      }

      if (command.type === 'start_pick_place') {
        const lock = isMotionBlocked();
        if (lock.blocked) return { ok: false, ...lock };
        const started = host.togglePickPlace();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return {
          ok: true,
          code: started ? 'PICK_PLACE_STARTED' : 'PICK_PLACE_PAUSED',
          recordHistory: false,
          message: started ? 'Ciclo Pick & Place iniciado manualmente.' : 'Ciclo Pick & Place pausado.',
        };
      }

      if (command.type === 'toggle_limits') {
        const enabled = host.toggleLimits();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return { ok: true, code: 'LIMITS_UPDATED', message: `Límites articulares ${enabled ? 'activados (±150°/±155°)' : 'desactivados'}.` };
      }

      if (command.type === 'toggle_obstacle') {
        const enabled = host.toggleObstacle();
        if (typeof host.onSyncUi === 'function') host.onSyncUi();
        updateLiveReadout();
        return { ok: true, code: 'OBSTACLE_UPDATED', message: `Obstáculo de seguridad ${enabled ? 'activado' : 'oculto'}.` };
      }

      return { ok: false, code: 'UNSUPPORTED_COMMAND', message: `Comando no soportado: ${command.type}` };
    },

    snapshot() {
      return {
        schema: ROBOT_WORKBENCH_SCHEMA,
        assembly: assembly.snapshot(),
        host: host.serialize(),
      };
    },

    restore(snap) {
      if (!snap || snap.schema !== ROBOT_WORKBENCH_SCHEMA || !snap.assembly || !snap.host) return false;
      pauseAllAutoMotion();
      if (!assembly.restore(snap.assembly)) return false;
      if (!host.restore(snap.host)) return false;
      applyVisualsToModel();
      if (typeof host.onSyncUi === 'function') host.onSyncUi();
      updateLiveReadout();
      return true;
    },

    reset() {
      pauseAllAutoMotion();
      for (const d of assembly.list()) assembly.setInstalled(d.id, true);
      host.resetAll();
      lastValidationNote = 'Experimento robótico reiniciado en postura (20, 20) cm.';
      applyVisualsToModel();
      if (typeof host.onSyncUi === 'function') host.onSyncUi();
      updateLiveReadout();
    },

    getDiagnostics() {
      const { st, pos, ik, jac, vel, col } = getKinematicMetrics();
      const model = host.getModel();
      return {
        fk: pos,
        ik,
        jacobian: jac,
        vel,
        collisions: col,
        motionLock: isMotionBlocked(),
        kinematicFrames: model && typeof model.getKinematicFrames === 'function' ? model.getKinematicFrames() : null,
        state: st,
      };
    },

    renderWorkbenchShortcuts(frag, mkTitle, mkBtn) {
      const { st } = getKinematicMetrics();
      const lock = isMotionBlocked();

      frag.appendChild(mkTitle('Control cinemático y Pick & Place'));
      const g = document.createElement('div');
      g.className = 'btn-grid';
      const gripBtn = mkBtn(st.gripperClosed ? 'Pinza: Cerrada' : 'Pinza: Abierta', () => boundSession && boundSession.commitCommand({ type: 'toggle_gripper' }), st.gripperClosed, lock.blocked);
      const pickBtn = mkBtn(st.pickActive ? '⏸ Pausar Pick&Place' : '▶ Pick & Place', () => boundSession && boundSession.commitCommand({ type: 'start_pick_place' }), st.pickActive, lock.blocked);
      g.append(
        mkBtn('Postura (20, 20)', () => boundSession && boundSession.commitCommand({ type: 'move_target', x: 20, y: 20 }), null, lock.blocked),
        mkBtn('Invertir codo', () => boundSession && boundSession.commitCommand({ type: 'flip_elbow' }), st.useElbowUp, lock.blocked),
        gripBtn,
        pickBtn,
        mkBtn(st.jointLimitsEnabled ? 'Límites ±150°: ON' : 'Límites ±150°: OFF', () => boundSession && boundSession.commitCommand({ type: 'toggle_limits' }), st.jointLimitsEnabled),
        mkBtn(st.safetyObstacle && st.safetyObstacle.enabled ? 'Obstáculo: ON' : 'Obstáculo: OFF', () => boundSession && boundSession.commitCommand({ type: 'toggle_obstacle' }), Boolean(st.safetyObstacle && st.safetyObstacle.enabled)),
      );
      frag.appendChild(g);

      const box = document.createElement('div');
      box.className = 'net-card';
      const head = document.createElement('div');
      head.className = 'net-card-head';
      const bdg = document.createElement('span');
      const ttl = document.createElement('span');
      ttl.className = 'net-step-title';
      ttl.textContent = 'Cinemática & Validación 2R';
      head.append(bdg, ttl);
      const pre = document.createElement('pre');
      pre.className = 'net-headers';
      box.append(head, pre);
      frag.appendChild(box);

      wbDom.badge = bdg;
      wbDom.readout = pre;
      wbDom.gripBtn = gripBtn;
      wbDom.pickBtn = pickBtn;
      updateLiveReadout();
    },

    dispose() {
      boundSession = null;
      wbDom.badge = null;
      wbDom.readout = null;
      wbDom.gripBtn = null;
      wbDom.pickBtn = null;
    },
  };
}
