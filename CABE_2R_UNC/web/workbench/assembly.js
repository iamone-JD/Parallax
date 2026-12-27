/**
 * Parallax Workbench — Registro jerárquico de piezas, anclajes, poses de inspección
 * y validación de dependencias mecánicas.
 *
 * Reglas de diseño:
 * - Los IDs son estables entre cambios de vista o nivel de detalle (nunca dependen de instanceId).
 * - Toda separación visual se calcula desde la pose `home` y un factor en [0, 1] (cero deriva).
 * - La separación visual (inspección local) nunca altera el estado científico ni mecánico instalado.
 */

export const PART_SCHEMA = 'parallax.workbench.part.v1';
export const ASSEMBLY_SCHEMA = 'parallax.workbench.assembly.v1';

function isFiniteVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function isFiniteQuat(q) {
  return Array.isArray(q) && q.length === 4 && q.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/**
 * Normaliza y valida un descriptor de pieza antes de registrarlo en el ensamblaje.
 */
export function normalizePartDescriptor(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Descriptor de pieza inválido');
  }
  const id = String(raw.id || '').trim();
  if (!id || id.length > 64) {
    throw new Error(`ID de pieza inválido: "${id}"`);
  }
  const homePos = raw.home && isFiniteVec3(raw.home.positionM) ? [...raw.home.positionM] : [0, 0, 0];
  const homeQuat = raw.home && isFiniteQuat(raw.home.quaternion) ? [...raw.home.quaternion] : [0, 0, 0, 1];
  const inspOffset = isFiniteVec3(raw.inspectionOffsetM) ? [...raw.inspectionOffsetM] : [0, 0, 0];
  const remAxis = isFiniteVec3(raw.removalAxisLocal) ? [...raw.removalAxisLocal] : [0, 1, 0];

  return {
    schema: PART_SCHEMA,
    id,
    parentId: raw.parentId ? String(raw.parentId) : null,
    label: String(raw.label || id),
    alias: raw.alias ? String(raw.alias) : '',
    kind: String(raw.kind || 'part'),
    home: {
      positionM: homePos,
      quaternion: homeQuat,
    },
    inspectionOffsetM: inspOffset,
    removalAxisLocal: remAxis,
    requires: Array.isArray(raw.requires) ? raw.requires.map((r) => String(r)) : [],
    inspectable: raw.inspectable !== false,
    separableVisual: Boolean(raw.separableVisual),
    removableFunctional: Boolean(raw.removableFunctional),
    critical: Boolean(raw.critical),
  };
}

/**
 * Calcula la posición local exacta a partir de `home` y el factor de separación visual [0, 1].
 * Nunca acumula desplazamientos sobre el resultado del fotograma anterior.
 */
export function computeInspectionPosition(descriptor, factor01 = 0) {
  const f = Math.max(0, Math.min(1, Number(factor01) || 0));
  const h = descriptor.home.positionM;
  const o = descriptor.inspectionOffsetM;
  return [
    h[0] + o[0] * f,
    h[1] + o[1] * f,
    h[2] + o[2] * f,
  ];
}

/**
 * Evalúa las precondiciones declarativas de una pieza para un desmontaje funcional.
 */
export function validatePartRequirements(descriptor, context = {}) {
  if (!descriptor) {
    return { ok: false, code: 'UNKNOWN_PART', message: 'Pieza no encontrada en el ensamblaje.' };
  }
  for (const req of descriptor.requires || []) {
    if (req === 'power_off' && context.powerOn !== false) {
      const devName = context.deviceLabel || descriptor.parentId || 'el equipo';
      return {
        ok: false,
        code: 'REQUIRES_POWER_OFF',
        requirement: 'power_off',
        message: `Requisito no cumplido: apaga ${devName} antes de desmontar "${descriptor.label}" funcionalmente.`,
        hint: 'Puedes usar "Inspección visual" para levantar la tapa sin apagar ni cortar el tráfico, o apagar el equipo para desmontarla.',
      };
    }
    if (req === 'gripper_empty' && context.holdingObject) {
      return {
        ok: false,
        code: 'REQUIRES_EMPTY_GRIPPER',
        requirement: 'gripper_empty',
        message: 'Deposita primero el objeto sostenido por la pinza antes de desmontar.',
        hint: 'Abre la pinza o suelta la pieza sobre la mesa.',
      };
    }
  }
  return { ok: true, code: 'OK', message: 'Requisitos cumplidos.' };
}

/**
 * Registro jerárquico validado de piezas de un ensamblaje con estado mecánico y serialización.
 */
export class AssemblyRegistry {
  constructor() {
    this.descriptors = new Map();
    this.installed = new Map(); // partId -> boolean
  }

  setDescriptors(rawList = []) {
    const nextMap = new Map();
    for (const raw of rawList) {
      const desc = normalizePartDescriptor(raw);
      if (nextMap.has(desc.id)) {
        throw new Error(`ID de pieza duplicado en ensamblaje: ${desc.id}`);
      }
      nextMap.set(desc.id, desc);
    }

    // Validar padres existentes y ausencia de ciclos jerárquicos
    for (const desc of nextMap.values()) {
      if (desc.parentId && !nextMap.has(desc.parentId)) {
        throw new Error(`Padre inexistente "${desc.parentId}" para pieza "${desc.id}"`);
      }
      const seen = new Set([desc.id]);
      let cur = desc.parentId;
      while (cur) {
        if (seen.has(cur)) throw new Error(`Ciclo jerárquico detectado en pieza "${desc.id}"`);
        seen.add(cur);
        cur = nextMap.get(cur)?.parentId || null;
      }
    }

    this.descriptors = nextMap;
    for (const id of nextMap.keys()) {
      if (!this.installed.has(id)) this.installed.set(id, true);
    }
    for (const id of [...this.installed.keys()]) {
      if (!nextMap.has(id)) this.installed.delete(id);
    }
  }

  get(partId) {
    return this.descriptors.get(partId) || null;
  }

  list() {
    return [...this.descriptors.values()].map((d) => ({
      ...d,
      installed: this.isInstalled(d.id),
    }));
  }

  isInstalled(partId) {
    if (!this.descriptors.has(partId)) return false;
    return this.installed.get(partId) !== false;
  }

  setInstalled(partId, value) {
    if (!this.descriptors.has(partId)) return false;
    this.installed.set(partId, Boolean(value));
    return true;
  }

  /**
   * Devuelve el conjunto de IDs que pertenecen a la rama de una pieza (ella misma, ancestros o hijos)
   * para calcular visibilidad/aislamiento coherente con la jerarquía.
   */
  getSubtreeIds(rootPartId) {
    const out = new Set();
    if (!this.descriptors.has(rootPartId)) return out;
    out.add(rootPartId);
    let added = true;
    while (added) {
      added = false;
      for (const d of this.descriptors.values()) {
        if (d.parentId && out.has(d.parentId) && !out.has(d.id)) {
          out.add(d.id);
          added = true;
        }
      }
    }
    return out;
  }

  snapshot() {
    const installedState = {};
    for (const [id, val] of this.installed.entries()) {
      installedState[id] = Boolean(val);
    }
    return {
      schema: ASSEMBLY_SCHEMA,
      installed: installedState,
    };
  }

  restore(snap) {
    if (!snap || snap.schema !== ASSEMBLY_SCHEMA || !snap.installed || typeof snap.installed !== 'object') {
      return false;
    }
    for (const id of this.descriptors.keys()) {
      if (Object.prototype.hasOwnProperty.call(snap.installed, id)) {
        this.installed.set(id, Boolean(snap.installed[id]));
      } else {
        this.installed.set(id, true);
      }
    }
    return true;
  }
}
