/**
 * Modelo científico verificable de estructura atómica (datos IUPAC 2021 / NIST ASD).
 * Distingue explícitamente entre:
 *  - Cambio de electrones (e-): ionización (catión / anión).
 *  - Cambio de neutrones (N): cambio de isótopo (número másico A = Z + N).
 *  - Cambio de protones (Z): cambio de identidad elemental en el constructor didáctico.
 * Las escalas espaciales reales (~10^-10 m átomo vs ~10^-15 m núcleo) se informan de forma explícita.
 */

export const ATOMIC_ELEMENTS = [
  {
    symbol: 'H', name: 'Hidrógeno', z: 1, neutrons: 0,
    atomicWeightU: 1.008, mass: '1.008 u',
    ionizationEv: [13.5984],
    atomicRadiusPm: 53, nuclearRadiusFm: 0.84,
    config: '1s¹', shells: [1], defaultOrbital: '1s',
    isotopes: [
      { a: 1, n: 0, label: '¹H (Protio)', stable: true, note: '99.98% abundancia natural' },
      { a: 2, n: 1, label: '²H (Deuterio)', stable: true, note: '0.02% abundancia natural' },
      { a: 3, n: 2, label: '³H (Tritio)', stable: false, note: 'Radiactivo β⁻ (t½ = 12.32 años)' },
    ],
  },
  {
    symbol: 'He', name: 'Helio', z: 2, neutrons: 2,
    atomicWeightU: 4.0026, mass: '4.003 u',
    ionizationEv: [24.5874, 54.4178],
    atomicRadiusPm: 31, nuclearRadiusFm: 1.68,
    config: '1s²', shells: [2], defaultOrbital: '1s',
    isotopes: [
      { a: 3, n: 1, label: '³He', stable: true, note: '0.0001% abundancia natural' },
      { a: 4, n: 2, label: '⁴He', stable: true, note: '99.9999% abundancia natural' },
    ],
  },
  {
    symbol: 'C', name: 'Carbono', z: 6, neutrons: 6,
    atomicWeightU: 12.011, mass: '12.011 u',
    ionizationEv: [11.2603, 24.3833],
    atomicRadiusPm: 67, nuclearRadiusFm: 2.47,
    config: '1s² 2s² 2p²', shells: [2, 4], defaultOrbital: '2p_z',
    isotopes: [
      { a: 12, n: 6, label: '¹²C', stable: true, note: '98.93% abundancia natural' },
      { a: 13, n: 7, label: '¹³C', stable: true, note: '1.07% (RMN nuclear)' },
      { a: 14, n: 8, label: '¹⁴C', stable: false, note: 'Radiactivo β⁻ (t½ = 5730 años)' },
    ],
  },
  {
    symbol: 'O', name: 'Oxígeno', z: 8, neutrons: 8,
    atomicWeightU: 15.999, mass: '15.999 u',
    ionizationEv: [13.6181, 35.1211],
    atomicRadiusPm: 48, nuclearRadiusFm: 2.70,
    config: '1s² 2s² 2p⁴', shells: [2, 6], defaultOrbital: '2p_x',
    isotopes: [
      { a: 16, n: 8, label: '¹⁶O', stable: true, note: '99.76% abundancia natural' },
      { a: 17, n: 9, label: '¹⁷O', stable: true, note: '0.04% abundancia natural' },
      { a: 18, n: 10, label: '¹⁸O', stable: true, note: '0.20% trazador paleoclimático' },
    ],
  },
  {
    symbol: 'Ne', name: 'Neón', z: 10, neutrons: 10,
    atomicWeightU: 20.180, mass: '20.180 u',
    ionizationEv: [21.5645, 40.9630],
    atomicRadiusPm: 38, nuclearRadiusFm: 3.01,
    config: '1s² 2s² 2p⁶', shells: [2, 8], defaultOrbital: '2p_z',
    isotopes: [
      { a: 20, n: 10, label: '²⁰Ne', stable: true, note: '90.48% abundancia natural' },
      { a: 21, n: 11, label: '²¹Ne', stable: true, note: '0.27% abundancia natural' },
      { a: 22, n: 12, label: '²²Ne', stable: true, note: '9.25% abundancia natural' },
    ],
  },
  {
    symbol: 'Li', name: 'Litio', z: 3, neutrons: 4,
    atomicWeightU: 6.94, mass: '6.940 u',
    ionizationEv: [5.3917, 75.6401],
    atomicRadiusPm: 167, nuclearRadiusFm: 2.44,
    config: '1s² 2s¹', shells: [2, 1], defaultOrbital: '2s',
    isotopes: [
      { a: 6, n: 3, label: '⁶Li', stable: true, note: '7.59% abundancia natural' },
      { a: 7, n: 4, label: '⁷Li', stable: true, note: '92.41% abundancia natural' },
    ],
  },
  {
    symbol: 'N', name: 'Nitrógeno', z: 7, neutrons: 7,
    atomicWeightU: 14.007, mass: '14.007 u',
    ionizationEv: [14.5341, 29.6013],
    atomicRadiusPm: 56, nuclearRadiusFm: 2.56,
    config: '1s² 2s² 2p³', shells: [2, 5], defaultOrbital: '2p_z',
    isotopes: [
      { a: 14, n: 7, label: '¹⁴N', stable: true, note: '99.63% abundancia natural' },
      { a: 15, n: 8, label: '¹⁵N', stable: true, note: '0.37% trazador isotópico' },
    ],
  },
  {
    symbol: 'Na', name: 'Sodio', z: 11, neutrons: 12,
    atomicWeightU: 22.990, mass: '22.990 u',
    ionizationEv: [5.1391, 47.2864],
    atomicRadiusPm: 190, nuclearRadiusFm: 2.99,
    config: '1s² 2s² 2p⁶ 3s¹', shells: [2, 8, 1], defaultOrbital: '3s',
    isotopes: [
      { a: 23, n: 12, label: '²³Na', stable: true, note: '100% isótopo estable natural' },
      { a: 24, n: 13, label: '²⁴Na', stable: false, note: 'Radiactivo β⁻ (t½ = 14.96 h)' },
    ],
  },
  {
    symbol: 'Sc', name: 'Escandio', z: 21, neutrons: 24,
    atomicWeightU: 44.956, mass: '44.956 u',
    ionizationEv: [6.5615, 12.7998],
    atomicRadiusPm: 184, nuclearRadiusFm: 3.55,
    config: '1s² 2s² 2p⁶ 3s² 3p⁶ 3d¹ 4s²', shells: [2, 8, 9, 2], defaultOrbital: '3d_z2',
    isotopes: [
      { a: 45, n: 24, label: '⁴⁵Sc', stable: true, note: '100% isótopo estable natural' },
    ],
  },
];

const SUPERSCRIPTS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
function toSuperscript(n) {
  return String(n).split('').map((ch) => SUPERSCRIPTS[Number(ch)] || ch).join('');
}

// Orden de llenado Aufbau (suficiente hasta Z=30)
const AUFBAU_SUBSHELLS = [
  { name: '1s', n: 1, l: 0, cap: 2 },
  { name: '2s', n: 2, l: 0, cap: 2 },
  { name: '2p', n: 2, l: 1, cap: 6 },
  { name: '3s', n: 3, l: 0, cap: 2 },
  { name: '3p', n: 3, l: 1, cap: 6 },
  { name: '4s', n: 4, l: 0, cap: 2 },
  { name: '3d', n: 3, l: 2, cap: 10 },
];

/**
 * Calcula configuración electrónica y ocupación por capas principales [n1, n2, ...]
 * para cualquier número de electrones ligados (neutro o ionizado).
 */
export function buildElectronConfiguration(electronCount) {
  let rem = Math.max(0, Math.min(30, Math.round(Number(electronCount) || 0)));
  if (rem === 0) {
    return { notation: 'Sin electrones ligados (núcleo desnudo)', shells: [], maxN: 0, valenceSubshell: null };
  }
  const occ = [];
  const shellCounts = [0, 0, 0, 0];
  let valenceSubshell = '1s';

  for (const sub of AUFBAU_SUBSHELLS) {
    if (rem <= 0) break;
    const put = Math.min(sub.cap, rem);
    rem -= put;
    occ.push({ ...sub, count: put });
    shellCounts[sub.n - 1] += put;
    valenceSubshell = sub.name;
  }

  // Ordenar por n creciente (notación espectroscópica estándar: 3d antes que 4s)
  const ordered = [...occ].sort((a, b) => (a.n - b.n) || (a.l - b.l));
  const notation = ordered.map((o) => `${o.name}${toSuperscript(o.count)}`).join(' ');
  const shells = [];
  let maxN = 0;
  for (let i = 0; i < shellCounts.length; i++) {
    if (shellCounts[i] > 0) maxN = i + 1;
  }
  for (let i = 0; i < maxN; i++) shells.push(shellCounts[i]);

  return { notation, shells, maxN, valenceSubshell };
}

export function formatIonSymbol(symbol, charge) {
  if (charge === 0) return symbol;
  const abs = Math.abs(charge);
  const mag = abs === 1 ? '' : toSuperscript(abs);
  return `${symbol}${mag}${charge > 0 ? '⁺' : '⁻'}`;
}

export function findElementByZ(z) {
  return ATOMIC_ELEMENTS.find((e) => e.z === z) || null;
}

/**
 * Estado científico mutable de un sistema atómico con historial undo/redo y comparación
 * frente a la estructura inicial de referencia.
 */
export class AtomicSystemState {
  constructor(initialSymbol = 'H') {
    this.undoStack = [];
    this.redoStack = [];
    this.initialSnapshot = null;
    this.lastChangeKind = 'INIT';
    this.lastChangeNote = 'Estado inicial de referencia';
    this.selectElement(initialSymbol, { recordUndo: false, setAsInitial: true });
  }

  _snap() {
    return {
      protons: this.protons,
      neutrons: this.neutrons,
      electrons: this.electrons,
      orbitalId: this.orbitalId,
    };
  }

  _pushUndo() {
    this.undoStack.push(this._snap());
    if (this.undoStack.length > 25) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  selectElement(symbolOrIdx, opts = {}) {
    const elem = typeof symbolOrIdx === 'number'
      ? (ATOMIC_ELEMENTS[symbolOrIdx] || ATOMIC_ELEMENTS[0])
      : (ATOMIC_ELEMENTS.find((e) => e.symbol === symbolOrIdx) || ATOMIC_ELEMENTS[0]);
    if (opts.recordUndo !== false && this.initialSnapshot) this._pushUndo();
    this.protons = elem.z;
    this.neutrons = elem.neutrons;
    this.electrons = elem.z;
    this.orbitalId = elem.defaultOrbital;
    this.lastChangeKind = 'ELEMENT_SELECT';
    this.lastChangeNote = `${elem.name} (${elem.symbol}) neutro seleccionado`;
    if (opts.setAsInitial !== false) {
      this.initialSnapshot = this._snap();
    }
    return this.getSummary();
  }

  changeElectrons(delta) {
    const next = Math.max(0, Math.min(this.protons + 2, this.electrons + delta));
    if (next === this.electrons) return { ok: false, reason: 'LIMIT' };
    this._pushUndo();
    this.electrons = next;
    const q = this.protons - this.electrons;
    this.lastChangeKind = 'IONIZATION';
    this.lastChangeNote = q === 0
      ? 'Átomo neutro reconstruido (carga eléctrica = 0)'
      : `Ionización: formación de ${q > 0 ? 'catión' : 'anión'} ${formatIonSymbol(this.getElement().symbol, q)} (carga ${q > 0 ? '+' : ''}${q})`;
    return { ok: true, summary: this.getSummary() };
  }

  changeNeutrons(delta) {
    const minN = this.protons === 1 ? 0 : Math.max(1, this.protons - 2);
    const maxN = this.protons === 1 ? 2 : this.protons + 4;
    const next = Math.max(minN, Math.min(maxN, this.neutrons + delta));
    if (next === this.neutrons) return { ok: false, reason: 'LIMIT' };
    this._pushUndo();
    this.neutrons = next;
    const elem = this.getElement();
    const a = this.protons + this.neutrons;
    const iso = elem.isotopes.find((it) => it.n === this.neutrons);
    this.lastChangeKind = 'ISOTOPE_CHANGE';
    this.lastChangeNote = iso
      ? `Isótopo ${iso.label} (A=${a}): ${iso.note}`
      : `Isótopo didáctico ${toSuperscript(a)}${elem.symbol} (N=${this.neutrons} neutrones)`;
    return { ok: true, summary: this.getSummary() };
  }

  /**
   * Constructor didáctico de protones: salta al siguiente/anterior elemento soportado
   * con aviso explícito de que no simula una transmutación nuclear espontánea.
   */
  stepProtons(direction) {
    const sorted = [...ATOMIC_ELEMENTS].sort((a, b) => a.z - b.z);
    const curIdx = sorted.findIndex((e) => e.z === this.protons);
    const nextIdx = Math.max(0, Math.min(sorted.length - 1, curIdx + (direction >= 0 ? 1 : -1)));
    if (nextIdx === curIdx) return { ok: false, reason: 'LIMIT' };
    this._pushUndo();
    const nextEl = sorted[nextIdx];
    this.protons = nextEl.z;
    this.neutrons = nextEl.neutrons;
    this.electrons = nextEl.z;
    this.orbitalId = nextEl.defaultOrbital;
    this.lastChangeKind = 'ELEMENT_CONSTRUCTOR';
    this.lastChangeNote = `Constructor didáctico (Z=${nextEl.z}): identidad cambiada a ${nextEl.name} (${nextEl.symbol}). No representa una reacción nuclear espontánea.`;
    return { ok: true, summary: this.getSummary() };
  }

  setOrbital(orbitalId) {
    this.orbitalId = orbitalId;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this._snap());
    const prev = this.undoStack.pop();
    this.protons = prev.protons;
    this.neutrons = prev.neutrons;
    this.electrons = prev.electrons;
    this.orbitalId = prev.orbitalId;
    this.lastChangeKind = 'UNDO';
    this.lastChangeNote = 'Cambio deshecho';
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this._snap());
    const next = this.redoStack.pop();
    this.protons = next.protons;
    this.neutrons = next.neutrons;
    this.electrons = next.electrons;
    this.orbitalId = next.orbitalId;
    this.lastChangeKind = 'REDO';
    this.lastChangeNote = 'Cambio rehecho';
    return true;
  }

  reconstructInitial() {
    if (!this.initialSnapshot) return;
    this._pushUndo();
    this.protons = this.initialSnapshot.protons;
    this.neutrons = this.initialSnapshot.neutrons;
    this.electrons = this.initialSnapshot.electrons;
    this.orbitalId = this.initialSnapshot.orbitalId;
    this.lastChangeKind = 'RECONSTRUCT';
    this.lastChangeNote = 'Modelo reconstruido al estado inicial';
  }

  getElement() {
    return findElementByZ(this.protons) || ATOMIC_ELEMENTS[0];
  }

  getSummary() {
    const elem = this.getElement();
    const massNumber = this.protons + this.neutrons;
    const charge = this.protons - this.electrons;
    const cfg = buildElectronConfiguration(this.electrons);
    const iso = elem.isotopes.find((it) => it.n === this.neutrons) || null;
    const isHydrogenic = this.electrons === 1;
    const init = this.initialSnapshot || this._snap();
    const diff = {
      dZ: this.protons - init.protons,
      dN: this.neutrons - init.neutrons,
      dE: this.electrons - init.electrons,
      matchesInitial: (
        this.protons === init.protons &&
        this.neutrons === init.neutrons &&
        this.electrons === init.electrons
      ),
    };

    return {
      name: elem.name,
      symbol: elem.symbol,
      ionSymbol: formatIonSymbol(elem.symbol, charge),
      z: this.protons,
      neutrons: this.neutrons,
      electrons: this.electrons,
      massNumber,
      charge,
      chargeText: charge === 0 ? '0 (Neutro)' : `${charge > 0 ? '+' : ''}${charge} (${charge > 0 ? 'Catión' : 'Anión'})`,
      isotopeLabel: iso ? iso.label : `${toSuperscript(massNumber)}${elem.symbol}`,
      isotopeNote: iso ? iso.note : 'Isótopo didáctico fuera de abundancia estándar',
      atomicWeightU: elem.atomicWeightU,
      ionizationEv: elem.ionizationEv,
      atomicRadiusPm: elem.atomicRadiusPm,
      nuclearRadiusFm: elem.nuclearRadiusFm,
      configNotation: cfg.notation,
      shells: cfg.shells,
      maxN: cfg.maxN,
      orbitalId: this.orbitalId,
      isHydrogenic,
      lastChangeKind: this.lastChangeKind,
      lastChangeNote: this.lastChangeNote,
      comparison: diff,
    };
  }

  serialize() {
    return {
      schema: 'parallax.atomic.v2',
      ...this._snap(),
      initial: this.initialSnapshot ? { ...this.initialSnapshot } : null,
    };
  }

  /**
   * Restaura una instantánea validada de forma atómica (usada por Undo/Redo del Workbench).
   * Rechaza esquemas desconocidos, valores no finitos o elementos fuera del catálogo IUPAC/NIST.
   */
  restore(snap) {
    if (!snap || snap.schema !== 'parallax.atomic.v2') return false;
    const z = Number(snap.protons);
    const n = Number(snap.neutrons);
    const e = Number(snap.electrons);
    if (!Number.isInteger(z) || !Number.isInteger(n) || !Number.isInteger(e)) return false;
    const elem = findElementByZ(z);
    if (!elem) return false;
    const minN = z === 1 ? 0 : Math.max(1, z - 2);
    const maxN = z === 1 ? 2 : z + 4;
    if (n < minN || n > maxN || e < 0 || e > z + 2) return false;

    this.protons = z;
    this.neutrons = n;
    this.electrons = e;
    this.orbitalId = typeof snap.orbitalId === 'string' && snap.orbitalId.length <= 16
      ? snap.orbitalId
      : elem.defaultOrbital;
    if (snap.initial && typeof snap.initial === 'object' && Number.isInteger(snap.initial.protons)) {
      this.initialSnapshot = {
        protons: snap.initial.protons,
        neutrons: snap.initial.neutrons,
        electrons: snap.initial.electrons,
        orbitalId: snap.initial.orbitalId || elem.defaultOrbital,
      };
    }
    this.lastChangeKind = 'RESTORE';
    this.lastChangeNote = `${elem.name} (${formatIonSymbol(elem.symbol, z - e)}) restaurado`;
    return true;
  }
}
