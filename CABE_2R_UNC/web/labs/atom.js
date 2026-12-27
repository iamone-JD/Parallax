/**
 * Laboratorio Atómico Inmersivo Parallax XR (Fase 3):
 * - Representación cuántica volumétrica (densidad electrónica |ψ|² mediante shaders GLSL,
 *   isosuperficies Fresnel, fase de función de onda +/- y sección transversal Z).
 * - Modo pedagógico Bohr 3D opcional.
 * - Núcleo 3D PBR instanciado (protones/neutrones), Atomic Disassembly continuo (didáctico),
 *   aislamiento de capas y zoom multiescala nuclear sin movimiento forzado de cámara.
 * - Datos científicos verificables (IUPAC 2021 / NIST ASD): iones, isótopos, constructor Z
 *   y espectroscopía exacta (analítica para hidrogenoides, tabulada NIST para multielectrónicos).
 * Construcción DOM segura (solo nodos); unidades en metros dentro de workspaceRoot.
 */

import { ATOMIC_ELEMENTS, AtomicSystemState } from './atomic/atomicModel.js';
import { computeHydrogenicTransition, getAvailableSpectralLines } from './atomic/spectroscopy.js';
import { createNucleus3D } from './atomic/nucleus.js';
import { ORBITAL_CATALOG, createElectronDensity3D } from './atomic/electronDensity.js';
import { getProfileConfig } from '../engine/performance.js';
import { AssemblyRegistry } from '../workbench/assembly.js';

export const ELEMENTS = ATOMIC_ELEMENTS;

/**
 * Calcula energía (eV), longitud de onda (nm) y color espectral de una transición hidrogenoide nFrom -> nTo.
 * Conserva contrato de compatibilidad para la suite automatizada (Balmer H-alfa, Lyman, absorción).
 */
export function computeTransition(nFrom, nTo, z = 1) {
  const tr = computeHydrogenicTransition(nFrom, nTo, z);
  if (!tr.valid) {
    return { deltaEv: 0, wavelengthNm: null, type: 'none', colorHex: 0x00e5ff, region: 'none' };
  }
  return {
    deltaEv: Math.round(tr.deltaEv * 100) / 100,
    wavelengthNm: Math.round(tr.wavelengthNm),
    type: tr.type,
    colorHex: tr.colorHex,
    region: tr.region,
    regionLabel: tr.regionLabel,
    series: tr.series,
  };
}

export function createAtomLab(THREE, engineCtx = {}) {
  const CENTER = new THREE.Vector3(0.18, 0.14, -0.09);
  const SHELL_RADII = [0.072, 0.122, 0.168, 0.206];

  const root = new THREE.Group();
  root.name = 'ParallaxAtomicLab';
  root.position.copy(CENTER);

  // Grupo escalable para Zoom Multiescala al núcleo (sin forzar movimiento de cámara en RA)
  const scaleGroup = new THREE.Group();
  scaleGroup.name = 'AtomicMultiscaleRoot';
  root.add(scaleGroup);

  const bohrGroup = new THREE.Group();
  bohrGroup.name = 'AtomicBohrPedagogical';
  const photonGroup = new THREE.Group();
  photonGroup.name = 'AtomicPhotons';
  scaleGroup.add(bohrGroup, photonGroup);

  let activeProfile = engineCtx.profile || getProfileConfig('BALANCED');
  const state = new AtomicSystemState('H');

  const nucleus3D = createNucleus3D(THREE);
  const density3D = createElectronDensity3D(THREE, activeProfile);
  scaleGroup.add(nucleus3D.group, density3D.group);

  // Anillo de referencia discreto para escala atómica e interacción por arrastre/pellizco
  const ringHaloGeo = new THREE.TorusGeometry(0.162, 0.0014, 8, 64);
  const ringHaloMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.24 });
  const grabHalo = new THREE.Mesh(ringHaloGeo, ringHaloMat);
  grabHalo.rotation.x = Math.PI / 2;
  scaleGroup.add(grabHalo);

  // Geometrías/materiales compartidos del modo Bohr pedagógico
  const bohrElectronGeo = new THREE.SphereGeometry(0.0078, 14, 14);
  const bohrCoreMat = new THREE.MeshStandardMaterial({
    color: 0x00e5ff,
    emissive: 0x0088aa,
    emissiveIntensity: 0.65,
    roughness: 0.25,
    transparent: true,
    opacity: 0.92,
  });
  const bohrValenceMat = new THREE.MeshStandardMaterial({
    color: 0xffb020,
    emissive: 0xb45309,
    emissiveIntensity: 0.78,
    roughness: 0.22,
    transparent: true,
    opacity: 0.95,
  });

  // Estado visual e interactivo (transiciones continuas interpoladas)
  let viewMode = 'quantum'; // 'quantum' | 'bohr'
  let isolation = 'all';    // 'all' | 'cloud' | 'nucleus'
  let showPhase = true;
  let showIsosurface = true;
  let clipEnabled = false;
  let clipZ = 0.0;
  let speedMul = 1.0;

  let targetExplode = 0.0;
  let curExplode = 0.0;
  let targetNuclearZoom = 0.0;
  let curNuclearZoom = 0.0;
  let excitedN = 1;
  let hoveredRegion = null; // 'nucleus' | 'cloud' | null
  let wasGrabbing = false;

  let bohrShellMeshes = [];
  let bohrElectrons = [];
  let photons = []; // { ring, core, age, maxAge }
  let lastTransition = null;
  let lastEvent = { text: 'HIDRÓGENO (¹H) · DENSIDAD PROBABILÍSTICA 1s', kind: 'ok' };
  let controlsContainer = null;
  let rerenderControls = null;

  // Estado del adaptador Parallax Workbench (separación estricta explorar vs construir)
  const assembly = new AssemblyRegistry();
  let boundSession = null;
  let selectedNucleon = null; // { particle: 'proton' | 'neutron', index: number } | null
  let isolateNucleon = false;
  let wbPresentation = {
    selectedPartId: null,
    isolatedPartId: null,
    inspectionFactors: {},
  };

  const liveDom = {
    contextBanner: null,
    spectrumNote: null,
  };
  const wbDom = {
    spectrumNote: null,
  };

  function syncAssemblyDescriptors() {
    const sum = state.getSummary();
    assembly.setDescriptors([
      {
        id: 'atom',
        parentId: null,
        label: `Átomo ${sum.name} (${sum.ionSymbol})`,
        alias: sum.symbol,
        kind: 'atom',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      },
      {
        id: 'atom.nucleus',
        parentId: 'atom',
        label: `Núcleo (${sum.z} p⁺ + ${sum.neutrons} n⁰)`,
        alias: 'NUC',
        kind: 'nucleus',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        inspectionOffsetM: [0, 0.04, 0],
        separableVisual: true,
      },
      {
        id: 'atom.protons',
        parentId: 'atom.nucleus',
        label: `Protones (${sum.z} p⁺ · Z=${sum.z})`,
        alias: 'P+',
        kind: 'protons',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        inspectionOffsetM: [0, 0.03, 0],
        separableVisual: true,
      },
      {
        id: 'atom.neutrons',
        parentId: 'atom.nucleus',
        label: `Neutrones (${sum.neutrons} n⁰ · N=${sum.neutrons})`,
        alias: 'N0',
        kind: 'neutrons',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        inspectionOffsetM: [0, -0.03, 0],
        separableVisual: true,
      },
      {
        id: 'atom.cloud',
        parentId: 'atom',
        label: `Envoltura electrónica (${sum.electrons} e⁻)`,
        alias: 'CLOUD',
        kind: 'cloud',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        inspectionOffsetM: [0, 0.06, 0],
        separableVisual: true,
      },
      {
        id: 'atom.density',
        parentId: 'atom.cloud',
        label: `Densidad |ψ|² (${sum.orbitalId})`,
        alias: 'PSI2',
        kind: 'density',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        inspectionOffsetM: [0, 0.06, 0],
        separableVisual: true,
      },
      {
        id: 'atom.isosurface',
        parentId: 'atom.cloud',
        label: 'Isosuperficies Fresnel',
        alias: 'ISO',
        kind: 'isosurface',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      },
      {
        id: 'atom.clip_z',
        parentId: 'atom.cloud',
        label: 'Sección corte transversal Z',
        alias: 'CLIPZ',
        kind: 'clip_z',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      },
      {
        id: 'atom.bohr',
        parentId: 'atom.cloud',
        label: 'Capas Bohr (pedagógico)',
        alias: 'BOHR',
        kind: 'bohr',
        home: { positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      },
    ]);
  }

  function applyWorkbenchPresentation() {
    const factors = wbPresentation.inspectionFactors || {};
    if (boundSession) {
      let maxExp = 0;
      for (const k of ['atom.nucleus', 'atom.protons', 'atom.neutrons', 'atom.cloud', 'atom.density']) {
        const v = Number(factors[k]) || 0;
        if (v > maxExp) maxExp = v;
      }
      targetExplode = Math.max(0, Math.min(1, maxExp));
      // Mantener sincronía inmediata en pruebas deterministas sin deriva
      curExplode = targetExplode;
    }

    const isoId = wbPresentation.isolatedPartId;
    const isolatedIds = isoId ? assembly.getSubtreeIds(isoId) : null;

    if (!isolatedIds) {
      if (boundSession) isolation = 'all';
      nucleus3D.setParticleVisibility({ protonAlpha: 1.0, neutronAlpha: 1.0 });
      density3D.setOptions({ pointsOpacityMul: 1.0, isoOpacityMul: 1.0 });
    } else {
      const wantNucleus = isolatedIds.has('atom.nucleus') || isolatedIds.has('atom.protons') || isolatedIds.has('atom.neutrons');
      const wantCloud = isolatedIds.has('atom.cloud') || isolatedIds.has('atom.density') || isolatedIds.has('atom.isosurface') || isolatedIds.has('atom.bohr');
      if (wantNucleus && !wantCloud) isolation = 'nucleus';
      else if (wantCloud && !wantNucleus) isolation = 'cloud';
      else isolation = 'all';

      const wantProtons = isolatedIds.has('atom.protons');
      const wantNeutrons = isolatedIds.has('atom.neutrons');
      nucleus3D.setParticleVisibility({
        protonAlpha: (!wantNucleus || wantProtons) ? 1.0 : 0.14,
        neutronAlpha: (!wantNucleus || wantNeutrons) ? 1.0 : 0.14,
      });

      const wantPoints = isolatedIds.has('atom.density') || isolatedIds.has('atom.cloud');
      const wantIso = isolatedIds.has('atom.isosurface') || isolatedIds.has('atom.cloud');
      density3D.setOptions({
        pointsOpacityMul: (!wantCloud || wantPoints) ? 1.0 : 0.10,
        isoOpacityMul: (!wantCloud || wantIso) ? 1.0 : 0.10,
      });
    }

    const selId = wbPresentation.selectedPartId;
    const keepNucleonSel = selId === 'atom.protons' || selId === 'atom.neutrons' ||
      wbPresentation.isolatedPartId === 'atom.protons' || wbPresentation.isolatedPartId === 'atom.neutrons';
    if (!keepNucleonSel && selectedNucleon) {
      selectedNucleon = null;
      isolateNucleon = false;
    }
    const selNuc = selId === 'atom.nucleus' || selId === 'atom.protons' || selId === 'atom.neutrons';
    const selCloud = selId === 'atom.cloud' || selId === 'atom.density' || selId === 'atom.isosurface';
    nucleus3D.setHighlight(selNuc || hoveredRegion === 'nucleus');
    nucleus3D.setInstanceFocus(selectedNucleon, isolateNucleon);
    density3D.setOptions({
      highlight: selCloud || hoveredRegion === 'cloud',
      explode: curExplode,
      clipEnabled,
      clipZ,
      showPhase,
      showIsosurface,
    });
    nucleus3D.update(0, curExplode);
  }

  function clearBohrGroup() {
    while (bohrGroup.children.length > 0) {
      const ch = bohrGroup.children[0];
      bohrGroup.remove(ch);
      if (ch.geometry && ch.geometry !== bohrElectronGeo) ch.geometry.dispose();
      if (ch.material && ch.material !== bohrCoreMat && ch.material !== bohrValenceMat) ch.material.dispose();
    }
    bohrShellMeshes = [];
    bohrElectrons = [];
  }

  function clearPhotons() {
    for (const p of photons) {
      photonGroup.remove(p.ring, p.core);
      p.ring.geometry.dispose();
      p.ring.material.dispose();
      p.core.geometry.dispose();
      p.core.material.dispose();
    }
    photons = [];
  }

  function rebuildVisuals() {
    const sum = state.getSummary();
    nucleus3D.rebuild(sum.z, sum.neutrons);
    density3D.rebuild(sum.orbitalId, sum.electrons, sum.z * 37 + sum.electrons * 7);
    density3D.setOptions({
      showPhase,
      showIsosurface,
      clipEnabled,
      clipZ,
      explode: curExplode,
    });

    // Reconstruir capas y electrones del modo Bohr pedagógico (opcional)
    clearBohrGroup();
    const tilts = [
      [Math.PI * 0.44, 0.22],
      [Math.PI * 0.56, -0.38],
      [Math.PI * 0.48, 0.52],
      [Math.PI * 0.52, -0.15],
    ];
    const shellCount = Math.max(sum.shells.length, sum.electrons > 0 ? 1 : 0);
    for (let s = 0; s < Math.min(4, Math.max(shellCount, 3)); s++) {
      const occupied = s < sum.shells.length && sum.shells[s] > 0;
      const rGeo = new THREE.TorusGeometry(SHELL_RADII[s], occupied ? 0.0014 : 0.0008, 8, 64);
      const rMat = new THREE.MeshBasicMaterial({
        color: occupied ? 0x00e5ff : 0x4b6377,
        transparent: true,
        opacity: occupied ? 0.46 : 0.16,
      });
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.rotation.x = tilts[s][0];
      ring.rotation.z = tilts[s][1];
      bohrGroup.add(ring);
      bohrShellMeshes.push({ mesh: ring, baseRadius: SHELL_RADII[s], shellIdx: s });
    }

    let valenceAssigned = false;
    for (let s = sum.shells.length - 1; s >= 0; s--) {
      const cnt = sum.shells[s];
      for (let k = 0; k < cnt; k++) {
        const isValence = !valenceAssigned;
        valenceAssigned = true;
        const mesh = new THREE.Mesh(bohrElectronGeo, isValence ? bohrValenceMat : bohrCoreMat);
        bohrGroup.add(mesh);
        bohrElectrons.push({
          mesh,
          baseShell: s,
          radius: SHELL_RADII[s],
          phase: (k / Math.max(1, cnt)) * Math.PI * 2 + s * 0.8,
          speed: (2.2 - s * 0.42) * (s % 2 === 0 ? 1 : -1),
          tiltX: tilts[s][0] - Math.PI / 2,
          tiltZ: tilts[s][1],
          isValence,
        });
      }
    }

    excitedN = Math.max(1, sum.maxN);
    bohrGroup.visible = viewMode === 'bohr';
    density3D.group.visible = viewMode === 'quantum' && sum.electrons > 0;
    syncAssemblyDescriptors();
    applyWorkbenchPresentation();
  }

  function spawnPhotonWave(tr) {
    if (!tr || !tr.valid) return;
    const colorHex = tr.colorHex || 0x00e5ff;
    const ringGeo = new THREE.TorusGeometry(0.036, 0.0032, 12, 48);
    const ringMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;

    const coreGeo = new THREE.SphereGeometry(0.0085, 14, 14);
    const coreMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0.04, 0.02, 0);

    photonGroup.add(ring, core);
    photons.push({ ring, core, age: 0, maxAge: 1.35, dirSign: tr.type === 'absorption' ? -1 : 1 });
  }

  function triggerSpectralLine(line) {
    if (!line || !line.valid) return;
    lastTransition = line;
    spawnPhotonWave(line);
    const verb = line.type === 'absorption' ? 'ABSORCIÓN' : 'EMISIÓN';
    lastEvent = {
      text: `${verb} · ${line.label} · ΔE=${line.deltaEv} eV · λ=${line.wavelengthNm} nm (${line.region})`,
      kind: line.type === 'absorption' ? 'warn' : 'ok',
    };
    const specMsg = `${line.label} · ΔE = ${line.deltaEv} eV · λ = ${line.wavelengthNm} nm · ${line.regionLabel}\nFuente: ${line.modelLabel}`;
    if (liveDom.spectrumNote) liveDom.spectrumNote.textContent = specMsg;
    if (wbDom.spectrumNote) wbDom.spectrumNote.textContent = specMsg;
  }

  function triggerHydrogenicStep(nextN) {
    const sum = state.getSummary();
    if (sum.electrons <= 0) {
      lastEvent = { text: 'SIN ELECTRONES LIGADOS · AGREGA UN ELECTRÓN', kind: 'warn' };
      return;
    }
    const clamped = Math.max(1, Math.min(4, nextN));
    if (clamped === excitedN) return;
    const prevN = excitedN;
    excitedN = clamped;

    if (sum.isHydrogenic) {
      const tr = computeHydrogenicTransition(prevN, clamped, sum.z);
      triggerSpectralLine(tr);
      // Ajustar orbital representativo automáticamente al nivel cuántico en Hidrógeno
      if (clamped === 1) state.setOrbital('1s');
      else if (clamped === 2) state.setOrbital('2p_z');
      else if (clamped === 3) state.setOrbital('3d_z2');
      else state.setOrbital('3s');
      density3D.rebuild(state.orbitalId, sum.electrons, sum.z * 37 + clamped);
    } else {
      const avail = getAvailableSpectralLines(sum);
      if (clamped < prevN && avail.lines.length > 0) {
        triggerSpectralLine(avail.lines[0]);
      } else {
        lastEvent = {
          text: `EXCITACIÓN DIDÁCTICA (${sum.ionSymbol}) · VER LÍNEAS NIST TABULADAS`,
          kind: 'warn',
        };
      }
    }
  }

  function updateContextualHover(region) {
    if (region === hoveredRegion) return;
    hoveredRegion = region;
    const selId = wbPresentation.selectedPartId;
    const selNuc = selId === 'atom.nucleus' || selId === 'atom.protons' || selId === 'atom.neutrons';
    const selCloud = selId === 'atom.cloud' || selId === 'atom.density' || selId === 'atom.isosurface';
    nucleus3D.setHighlight(region === 'nucleus' || selNuc);
    density3D.setOptions({ highlight: region === 'cloud' || selCloud });
    if (liveDom.contextBanner) {
      const sum = state.getSummary();
      if (region === 'nucleus') {
        liveDom.contextBanner.textContent = `Región Nuclear: ${sum.z} p⁺ + ${sum.neutrons} n⁰ (A=${sum.massNumber}) · Radio real ≈ ${sum.nuclearRadiusFm} fm (ampliado ×10⁵ para inspección).`;
      } else if (region === 'cloud') {
        const orb = ORBITAL_CATALOG[sum.orbitalId] || ORBITAL_CATALOG['1s'];
        liveDom.contextBanner.textContent = `Nube Electrónica (${orb.label}): ${sum.electrons} e⁻ · ${sum.configNotation} · Radio real ≈ ${sum.atomicRadiusPm} pm.`;
      } else {
        liveDom.contextBanner.textContent = 'Acerca el puntero o la mano a la nube o al núcleo para inspeccionar regiones.';
      }
    }
  }

  function resetLab() {
    targetExplode = 0;
    curExplode = 0;
    targetNuclearZoom = 0;
    curNuclearZoom = 0;
    isolation = 'all';
    clipEnabled = false;
    clipZ = 0;
    showPhase = true;
    showIsosurface = true;
    selectedNucleon = null;
    isolateNucleon = false;
    state.reconstructInitial();
    lastTransition = null;
    const sum = state.getSummary();
    lastEvent = { text: `${sum.name.toUpperCase()} (${sum.isotopeLabel}) RECONSTRUIDO`, kind: 'ok' };
    rebuildVisuals();
    if (rerenderControls) rerenderControls();
  }

  // --- Adaptador oficial Parallax Workbench (autoridad científica: atomicModel.js) ---
  const wbAdapter = {
    bindSession(session) {
      boundSession = session || null;
      if (!boundSession) {
        wbDom.spectrumNote = null;
        wbPresentation = { selectedPartId: null, isolatedPartId: null, inspectionFactors: {} };
        selectedNucleon = null;
        isolateNucleon = false;
        applyWorkbenchPresentation();
      } else {
        syncAssemblyDescriptors();
        applyWorkbenchPresentation();
      }
    },

    listParts() {
      syncAssemblyDescriptors();
      const sum = state.getSummary();
      return assembly.list().map((p) => {
        let statusTag = '';
        if (p.id === 'atom') statusTag = sum.charge === 0 ? 'NEUTRO' : sum.ionSymbol;
        else if (p.id === 'atom.protons') statusTag = `Z=${sum.z}`;
        else if (p.id === 'atom.neutrons') statusTag = `N=${sum.neutrons}`;
        else if (p.id === 'atom.cloud' || p.id === 'atom.density') {
          statusTag = sum.electrons > 0 ? `${sum.electrons} e⁻` : 'SIN NUBE';
        } else if (p.id === 'atom.isosurface') statusTag = showIsosurface ? 'ON' : 'OFF';
        else if (p.id === 'atom.clip_z') statusTag = clipEnabled ? `Z=${(clipZ * 100).toFixed(0)}cm` : 'OFF';
        else if (p.id === 'atom.bohr') statusTag = viewMode === 'bohr' ? 'ACTIVO' : 'OPCIONAL';
        return { ...p, statusTag };
      });
    },

    inspect(partId) {
      syncAssemblyDescriptors();
      const desc = assembly.get(partId);
      if (!desc) return null;
      const sum = state.getSummary();
      const properties = [];
      const actions = [];

      if (desc.id === 'atom') {
        properties.push(['Elemento (IUPAC 2021)', `${sum.name} (${sum.symbol}) · Z=${sum.z}`]);
        properties.push(['Isótopo / Masa ref.', `${sum.isotopeLabel} (A=${sum.massNumber}) · ${sum.atomicWeightU} u`]);
        properties.push(['Composición', `${sum.z} p⁺ · ${sum.neutrons} n⁰ · ${sum.electrons} e⁻`]);
        properties.push(['Carga eléctrica', sum.chargeText]);
        properties.push(['Configuración', sum.configNotation]);
        properties.push(['IE₁ (NIST)', `${sum.ionizationEv[0]} eV`]);
        properties.push(['Escalas reales', `r_átomo ≈ ${sum.atomicRadiusPm} pm · r_núcleo ≈ ${sum.nuclearRadiusFm} fm (ampliado ×10⁵)`]);
        actions.push({
          label: 'e⁻ −1 (Ionizar +)',
          command: { type: 'change_electrons', delta: -1 },
          disabled: sum.electrons <= 0,
        });
        actions.push({
          label: 'e⁻ +1 (Añadir e⁻)',
          command: { type: 'change_electrons', delta: 1 },
          disabled: sum.electrons >= sum.z + 2,
        });
      } else if (desc.id === 'atom.nucleus') {
        properties.push(['Nucleones', `${sum.z} protones + ${sum.neutrons} neutrones (A=${sum.massNumber})`]);
        properties.push(['Isótopo', `${sum.isotopeLabel} · ${sum.isotopeNote}`]);
        properties.push(['Radio nuclear real', `≈ ${sum.nuclearRadiusFm} fm (ampliado ×10⁵ para inspección)`]);
        properties.push(['Nota didáctica', 'Separar nucleones es herramienta visual de conteo, no reacción nuclear.']);
        actions.push({
          label: targetNuclearZoom > 0.5 ? 'Escala atómica' : 'Zoom núcleo (visual)',
          pressed: targetNuclearZoom > 0.5,
          onVisualAction: () => {
            targetNuclearZoom = targetNuclearZoom > 0.5 ? 0 : 1;
            curNuclearZoom = targetNuclearZoom;
            if (boundSession) {
              boundSession.notifyFeedback('info', 'VISUAL_ZOOM', targetNuclearZoom > 0.5 ? 'Zoom multiescala nuclear activo (solo vista).' : 'Escala atómica restaurada.');
            }
          },
        });
        const curF = wbPresentation.inspectionFactors[desc.id] || 0;
        actions.push({
          label: curF > 0.5 ? 'Recomponer núcleo' : 'Explosión didáctica',
          visualFactor: curF > 0.5 ? 0 : 1,
          pressed: curF > 0.5,
        });
      } else if (desc.id === 'atom.protons') {
        properties.push(['Número atómico (Z)', `${sum.z} protones (${sum.name})`]);
        properties.push(['Efecto de cambiar p⁺', 'Cambia identidad elemental (constructor didáctico, no fisión/fusión).']);
        if (selectedNucleon && selectedNucleon.particle === 'proton') {
          properties.push(['Instancia enfocada', `Protón #${selectedNucleon.index + 1} de ${sum.z}`]);
          actions.push({
            label: isolateNucleon ? 'Mostrar todo el núcleo' : `Aislar p⁺ #${selectedNucleon.index + 1}`,
            pressed: isolateNucleon,
            onVisualAction: () => {
              isolateNucleon = !isolateNucleon;
              applyWorkbenchPresentation();
              if (boundSession) boundSession.emit();
            },
          });
        }
        actions.push({ label: 'p⁺ −1 (Z anterior)', command: { type: 'step_protons', direction: -1 } });
        actions.push({ label: 'p⁺ +1 (Z siguiente)', command: { type: 'step_protons', direction: 1 } });
      } else if (desc.id === 'atom.neutrons') {
        properties.push(['Neutrones (N)', `${sum.neutrons} · Número másico A=${sum.massNumber}`]);
        properties.push(['Isótopo activo', `${sum.isotopeLabel} · ${sum.isotopeNote}`]);
        if (selectedNucleon && selectedNucleon.particle === 'neutron') {
          properties.push(['Instancia enfocada', `Neutrón #${selectedNucleon.index + 1} de ${sum.neutrons}`]);
          actions.push({
            label: isolateNucleon ? 'Mostrar todo el núcleo' : `Aislar n⁰ #${selectedNucleon.index + 1}`,
            pressed: isolateNucleon,
            onVisualAction: () => {
              isolateNucleon = !isolateNucleon;
              applyWorkbenchPresentation();
              if (boundSession) boundSession.emit();
            },
          });
        }
        actions.push({ label: 'n⁰ −1 (Isótopo)', command: { type: 'change_neutrons', delta: -1 } });
        actions.push({ label: 'n⁰ +1 (Isótopo)', command: { type: 'change_neutrons', delta: 1 } });
      } else if (desc.id === 'atom.cloud' || desc.id === 'atom.density') {
        const orb = ORBITAL_CATALOG[sum.orbitalId] || ORBITAL_CATALOG['1s'];
        properties.push(['Electrones ligados', sum.electrons > 0 ? `${sum.electrons} e⁻ (${sum.chargeText})` : '0 e⁻ (núcleo desnudo, sin nube ligada)']);
        properties.push(['Configuración', sum.configNotation]);
        properties.push(['Orbital mostrado', orb.label]);
        properties.push(['Modelo', viewMode === 'quantum' ? 'Densidad |ψ|² (sprites GLSL)' : 'Capas Bohr (pedagógico)']);
        properties.push(['Radio atómico real', `≈ ${sum.atomicRadiusPm} pm (escala representativa)`]);
        actions.push({
          label: 'e⁻ −1 (Ionizar +)',
          command: { type: 'change_electrons', delta: -1 },
          disabled: sum.electrons <= 0,
        });
        actions.push({
          label: 'e⁻ +1 (Añadir e⁻)',
          command: { type: 'change_electrons', delta: 1 },
          disabled: sum.electrons >= sum.z + 2,
        });
        actions.push({
          label: showPhase ? 'Fase ψ (+/-): ON' : 'Fase ψ (+/-): OFF',
          pressed: showPhase,
          onVisualAction: () => {
            showPhase = !showPhase;
            density3D.setOptions({ showPhase });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_PHASE', `Coloración de fase ψ ${showPhase ? 'activada' : 'desactivada'} (solo vista).`);
          },
        });
        const curF = wbPresentation.inspectionFactors[desc.id] || 0;
        actions.push({
          label: curF > 0.5 ? 'Recomponer nube' : 'Separar nube (visual)',
          visualFactor: curF > 0.5 ? 0 : 1,
          pressed: curF > 0.5,
        });
      } else if (desc.id === 'atom.isosurface') {
        properties.push(['Estado', showIsosurface ? 'Visible (Fresnel GLSL)' : 'Oculta']);
        properties.push(['Perfil gráfico', activeProfile.id === 'LITE' ? 'LITE (desactivada por presupuesto)' : activeProfile.id]);
        actions.push({
          label: showIsosurface ? 'Ocultar isosuperficie' : 'Mostrar isosuperficie',
          pressed: showIsosurface,
          onVisualAction: () => {
            showIsosurface = !showIsosurface;
            density3D.setOptions({ showIsosurface });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_ISO', `Isosuperficies ${showIsosurface ? 'visibles' : 'ocultas'} (no altera composición).`);
          },
        });
      } else if (desc.id === 'atom.clip_z') {
        properties.push(['Sección transversal', clipEnabled ? `Activa en Z = ${(clipZ * 100).toFixed(1)} cm` : 'Desactivada']);
        properties.push(['Efecto científico', 'Ninguno (corte puramente visual; Recuperar vista lo restaura).']);
        actions.push({
          label: clipEnabled ? 'Desactivar corte Z' : 'Activar corte Z',
          pressed: clipEnabled,
          onVisualAction: () => {
            clipEnabled = !clipEnabled;
            density3D.setOptions({ clipEnabled, clipZ });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_CLIP', clipEnabled ? 'Corte transversal Z activo (solo vista).' : 'Corte transversal Z desactivado.');
          },
        });
        actions.push({
          label: 'Centrar corte (Z=0)',
          onVisualAction: () => {
            clipEnabled = true;
            clipZ = 0;
            density3D.setOptions({ clipEnabled, clipZ });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_CLIP', 'Plano de corte centrado en Z = 0 cm.');
          },
        });
        actions.push({
          label: 'Corte Z = −4 cm',
          onVisualAction: () => {
            clipEnabled = true;
            clipZ = -0.04;
            density3D.setOptions({ clipEnabled, clipZ });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_CLIP', 'Plano de corte movido a Z = −4.0 cm (solo vista).');
          },
        });
        actions.push({
          label: 'Corte Z = +4 cm',
          onVisualAction: () => {
            clipEnabled = true;
            clipZ = 0.04;
            density3D.setOptions({ clipEnabled, clipZ });
            if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_CLIP', 'Plano de corte movido a Z = +4.0 cm (solo vista).');
          },
        });
      } else if (desc.id === 'atom.bohr') {
        properties.push(['Representación activa', viewMode === 'bohr' ? 'Bohr (pedagógico)' : 'Densidad cuántica |ψ|²']);
        properties.push(['Regla científica', 'Cambiar de vista jamás genera fotones ni modifica Z, N o e⁻.']);
        actions.push({
          label: viewMode === 'bohr' ? 'Cambiar a Densidad |ψ|²' : 'Cambiar a Bohr (pedagógico)',
          pressed: viewMode === 'bohr',
          onVisualAction: () => {
            viewMode = viewMode === 'bohr' ? 'quantum' : 'bohr';
            bohrGroup.visible = viewMode === 'bohr';
            density3D.group.visible = viewMode === 'quantum' && state.electrons > 0;
            if (boundSession) {
              boundSession.notifyFeedback('info', 'VISUAL_MODE', `Vista cambiada a ${viewMode === 'bohr' ? 'Bohr pedagógico' : 'Densidad cuántica |ψ|²'} sin generar eventos científicos.`);
            }
          },
        });
      }

      return {
        ...desc,
        installed: true,
        visualSliderLabel: 'Separación visual (sin alterar Z/N/e⁻)',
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
      applyWorkbenchPresentation();
    },

    recoverVisuals() {
      clipEnabled = false;
      clipZ = 0;
      targetNuclearZoom = 0;
      curNuclearZoom = 0;
      targetExplode = 0;
      curExplode = 0;
      isolation = 'all';
      showPhase = true;
      showIsosurface = true;
      selectedNucleon = null;
      isolateNucleon = false;
      wbPresentation.isolatedPartId = null;
      wbPresentation.inspectionFactors = {};
      applyWorkbenchPresentation();
    },

    cancelPreview() {
      return false;
    },

    commit(command) {
      if (!command || typeof command !== 'object') {
        return { ok: false, code: 'INVALID_COMMAND', message: 'Comando atómico inválido.' };
      }

      if (command.type === 'select_element') {
        const s = state.selectElement(command.symbol, { recordUndo: false });
        lastTransition = null;
        selectedNucleon = null;
        isolateNucleon = false;
        lastEvent = { text: `${s.name.toUpperCase()} (${s.isotopeLabel}) · ${s.orbitalId}`, kind: 'ok' };
        rebuildVisuals();
        return { ok: true, code: 'ELEMENT_SELECTED', message: `${s.name} (${s.isotopeLabel}) neutro cargado.` };
      }

      if (command.type === 'change_electrons') {
        const r = state.changeElectrons(Number(command.delta) || 0);
        if (!r.ok) {
          return { ok: false, code: 'ELECTRON_LIMIT', noop: true, message: 'Límite de ionización alcanzado para este elemento.' };
        }
        lastTransition = null;
        lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: r.summary.charge === 0 ? 'ok' : 'warn' };
        rebuildVisuals();
        return { ok: true, code: 'IONIZED', message: r.summary.lastChangeNote };
      }

      if (command.type === 'change_neutrons') {
        const r = state.changeNeutrons(Number(command.delta) || 0);
        if (!r.ok) {
          return { ok: false, code: 'NEUTRON_LIMIT', noop: true, message: 'Límite de neutrones del catálogo alcanzado.' };
        }
        selectedNucleon = null;
        isolateNucleon = false;
        lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: 'ok' };
        rebuildVisuals();
        return { ok: true, code: 'ISOTOPE_CHANGED', message: r.summary.lastChangeNote };
      }

      if (command.type === 'step_protons') {
        const r = state.stepProtons(Number(command.direction) || 0);
        if (!r.ok) {
          return { ok: false, code: 'PROTON_LIMIT', noop: true, message: 'Límite del catálogo IUPAC/NIST alcanzado.' };
        }
        lastTransition = null;
        selectedNucleon = null;
        isolateNucleon = false;
        lastEvent = { text: r.summary.lastChangeNote, kind: 'warn' };
        rebuildVisuals();
        return { ok: true, code: 'ELEMENT_CONSTRUCTOR', message: r.summary.lastChangeNote };
      }

      if (command.type === 'set_orbital') {
        if (!ORBITAL_CATALOG[command.orbitalId]) {
          return { ok: false, code: 'UNKNOWN_ORBITAL', message: 'Orbital no reconocido.' };
        }
        if (state.orbitalId === command.orbitalId) {
          return { ok: false, code: 'NOOP', noop: true, message: `Orbital ${command.orbitalId} ya activo.` };
        }
        state.setOrbital(command.orbitalId);
        density3D.rebuild(command.orbitalId, state.electrons, state.protons * 37);
        applyWorkbenchPresentation();
        return { ok: true, code: 'ORBITAL_CHANGED', message: `Orbital ${command.orbitalId} seleccionado.` };
      }

      if (command.type === 'emit_spectral_line') {
        const sum = state.getSummary();
        const avail = getAvailableSpectralLines(sum);
        if (sum.electrons <= 0 || avail.lines.length === 0) {
          return {
            ok: false,
            code: 'NO_SPECTRAL_LINE',
            recordHistory: false,
            message: 'Dato espectral no disponible: el ion no tiene electrones ligados o sin línea tabulada.',
          };
        }
        const line = command.label
          ? avail.lines.find((l) => l.label === command.label)
          : (avail.lines.find((l) => l.visible) || avail.lines[0]);
        if (!line) {
          return { ok: false, code: 'LINE_NOT_AVAILABLE', recordHistory: false, message: 'Línea espectral no disponible para esta especie.' };
        }
        triggerSpectralLine(line);
        return {
          ok: true,
          code: 'PHOTON_EMITTED',
          recordHistory: false,
          message: `${line.label}: ΔE=${line.deltaEv} eV · λ=${line.wavelengthNm} nm (${line.region}).`,
          line,
        };
      }

      return { ok: false, code: 'UNSUPPORTED_COMMAND', message: `Comando no soportado: ${command.type}` };
    },

    snapshot() {
      return {
        schema: 'parallax.workbench.atom.v1',
        atomic: state.serialize(),
      };
    },

    restore(snap) {
      if (!snap || snap.schema !== 'parallax.workbench.atom.v1' || !snap.atomic) return false;
      if (!state.restore(snap.atomic)) return false;
      lastTransition = null;
      selectedNucleon = null;
      isolateNucleon = false;
      const sum = state.getSummary();
      lastEvent = { text: `${sum.name.toUpperCase()} (${sum.ionSymbol}) RESTAURADO`, kind: 'ok' };
      rebuildVisuals();
      return true;
    },

    reset() {
      resetLab();
    },

    getScientificState() {
      const sum = state.getSummary();
      return {
        ...sum,
        viewMode,
        clipEnabled,
        clipZ,
        showPhase,
        showIsosurface,
        curExplode,
        targetExplode,
        curNuclearZoom,
        photonCount: photons.length,
        hasBoundCloud: density3D.group.visible && sum.electrons > 0,
        lastTransition,
      };
    },

    renderWorkbenchShortcuts(frag, mkTitle, mkBtn) {
      const sum = state.getSummary();
      const availSpec = getAvailableSpectralLines(sum);

      frag.appendChild(mkTitle('Elementos IUPAC / NIST (9)'));
      const elChips = document.createElement('div');
      elChips.className = 'lab-chips';
      for (const el of ATOMIC_ELEMENTS) {
        elChips.appendChild(mkBtn(`${el.symbol} ${el.z}`, () => {
          if (boundSession) boundSession.commitCommand({ type: 'select_element', symbol: el.symbol });
        }, el.z === sum.z));
      }
      frag.appendChild(elChips);

      frag.appendChild(mkTitle('Explorar (visual) vs Construir'));
      const mixGrid = document.createElement('div');
      mixGrid.className = 'btn-grid';
      mixGrid.append(
        mkBtn('e⁻ −1 (Ionizar +)', () => boundSession && boundSession.commitCommand({ type: 'change_electrons', delta: -1 }), null, sum.electrons <= 0),
        mkBtn('e⁻ +1 (Añadir e⁻)', () => boundSession && boundSession.commitCommand({ type: 'change_electrons', delta: 1 }), null, sum.electrons >= sum.z + 2),
        mkBtn(viewMode === 'quantum' ? 'Vista: Cuántica' : 'Vista: Bohr', () => {
          viewMode = viewMode === 'quantum' ? 'bohr' : 'quantum';
          bohrGroup.visible = viewMode === 'bohr';
          density3D.group.visible = viewMode === 'quantum' && state.electrons > 0;
          if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_MODE', `Representación ${viewMode === 'bohr' ? 'Bohr pedagógico' : 'Cuántica |ψ|²'} activa (0 eventos científicos).`);
        }, viewMode === 'bohr'),
        mkBtn(clipEnabled ? 'Corte Z: ON' : 'Corte Z: OFF', () => {
          clipEnabled = !clipEnabled;
          density3D.setOptions({ clipEnabled, clipZ });
          if (boundSession) boundSession.notifyFeedback('info', 'VISUAL_CLIP', clipEnabled ? 'Corte transversal Z activo.' : 'Corte transversal Z desactivado.');
        }, clipEnabled),
      );
      frag.appendChild(mixGrid);

      if (viewMode === 'quantum') {
        const orbSel = document.createElement('select');
        orbSel.className = 'ost-select';
        orbSel.setAttribute('aria-label', 'Selector de orbital cuántico en Workbench');
        for (const orb of Object.values(ORBITAL_CATALOG)) {
          const opt = document.createElement('option');
          opt.value = orb.id;
          opt.textContent = orb.label;
          opt.selected = orb.id === sum.orbitalId;
          orbSel.appendChild(opt);
        }
        orbSel.onchange = () => {
          if (boundSession) boundSession.commitCommand({ type: 'set_orbital', orbitalId: orbSel.value });
        };
        frag.appendChild(orbSel);
      }

      frag.appendChild(mkTitle('Espectroscopía (ΔE = hν)'));
      const specBox = document.createElement('div');
      specBox.className = 'net-card';
      const specModel = document.createElement('div');
      specModel.className = 'net-msg';
      specModel.textContent = availSpec.modelLabel;
      specBox.appendChild(specModel);

      if (sum.electrons > 0 && availSpec.lines.length > 0) {
        const lineGrid = document.createElement('div');
        lineGrid.className = 'btn-grid';
        for (const ln of availSpec.lines) {
          const b = mkBtn(`${ln.label} · ${ln.wavelengthNm} nm`, () => {
            if (boundSession) boundSession.commitCommand({ type: 'emit_spectral_line', label: ln.label });
          });
          b.style.borderLeft = `3px solid ${ln.cssColor}`;
          lineGrid.appendChild(b);
        }
        specBox.appendChild(lineGrid);
      }

      const specPre = document.createElement('pre');
      specPre.className = 'net-headers';
      specPre.textContent = sum.electrons <= 0
        ? 'Dato espectral no disponible: ion sin electrones ligados (núcleo desnudo).'
        : (lastTransition
          ? `${lastTransition.label} · ΔE = ${lastTransition.deltaEv} eV · λ = ${lastTransition.wavelengthNm} nm\nBanda: ${lastTransition.regionLabel}`
          : 'Selecciona una transición válida para observar el fotón (UV / Visible / IR).');
      wbDom.spectrumNote = specPre;
      specBox.appendChild(specPre);
      frag.appendChild(specBox);
    },

    dispose() {
      boundSession = null;
      wbDom.spectrumNote = null;
    },
  };

  rebuildVisuals();

  return {
    id: 'atom',
    name: 'Atomic Lab',
    root,
    defaultCamera: { pos: [0.18, 0.30, 0.44], target: [0.18, 0.14, -0.09] },
    topCamera: { pos: [0.18, 0.62, -0.089], target: [0.18, 0.14, -0.09] },
    hintText: 'Atomic Lab Cuántico: pasa sobre la nube o el núcleo para inspeccionar, usa Vista Explosionada / Corte Z / Zoom Núcleo o pellizca hacia afuera para excitar y emitir un fotón.',

    init() { return this; },
    mount() { rebuildVisuals(); },
    getWorkbenchAdapter() { return wbAdapter; },
    cancelActiveGesture() { return false; },

    handleInteraction(ev = {}) {
      if (ev.type === 'pointerdown' && ev.raycaster) return this.onPointerDown(ev.raycaster, ev.isPrimary !== false);
      if (ev.type === 'grab') return this.onGrab(ev.xCm || 0, ev.yCm || 0, Boolean(ev.active));
      return { handled: false, captured: false };
    },

    applyProfile(nextProfile) {
      activeProfile = nextProfile || activeProfile;
      density3D.setProfile(activeProfile, state.electrons);
      applyWorkbenchPresentation();
    },

    reset: resetLab,

    serialize() {
      return {
        viewMode,
        isolation,
        showPhase,
        showIsosurface,
        clipEnabled,
        clipZ,
        explode: targetExplode,
        nuclearZoom: targetNuclearZoom,
        atomic: state.serialize(),
      };
    },

    onPointerHover(raycaster) {
      if (raycaster.intersectObject(nucleus3D.hitMesh, false).length > 0) {
        updateContextualHover('nucleus');
        return 'pointer';
      }
      if (state.electrons > 0 && raycaster.intersectObject(density3D.hitMesh, false).length > 0) {
        updateContextualHover('cloud');
        return 'pointer';
      }
      updateContextualHover(null);
      return 'default';
    },

    onPointerDown(raycaster, isPrimary = true) {
      if (!isPrimary) return { handled: true, captured: false };
      if (boundSession) {
        const instMeshes = nucleus3D.getInteractiveInstancedMeshes();
        const instHits = raycaster.intersectObjects(instMeshes, false);
        if (instHits.length > 0 && instHits[0].instanceId !== undefined) {
          const particle = instHits[0].object.userData.particle === 'neutron' ? 'neutron' : 'proton';
          selectedNucleon = { particle, index: instHits[0].instanceId };
          isolateNucleon = false;
          nucleus3D.setInstanceFocus(selectedNucleon, false);
          updateContextualHover('nucleus');
          boundSession.selectPart(particle === 'neutron' ? 'atom.neutrons' : 'atom.protons');
          return { handled: true, captured: false };
        }
      }
      if (raycaster.intersectObject(nucleus3D.hitMesh, false).length > 0) {
        updateContextualHover('nucleus');
        if (boundSession) boundSession.selectPart('atom.nucleus');
        return { handled: true, captured: false };
      }
      if (state.electrons > 0 && raycaster.intersectObject(density3D.hitMesh, false).length > 0) {
        updateContextualHover('cloud');
        if (boundSession) boundSession.selectPart('atom.density');
        return { handled: true, captured: false };
      }
      return { handled: false, captured: false };
    },

    onGrab(localXCm, localYCm, active) {
      const dx = localXCm * 0.01 - CENTER.x;
      const dz = -localYCm * 0.01 - CENTER.z;
      const dist = Math.hypot(dx, dz);

      if (active) {
        wasGrabbing = true;
        if (dist < 0.055) {
          updateContextualHover('nucleus');
        } else {
          updateContextualHover('cloud');
          const sum = state.getSummary();
          const bN = Math.max(1, sum.maxN);
          let nextN = bN;
          if (dist > 0.175) nextN = Math.min(4, Math.max(bN, 3));
          else if (dist > 0.115) nextN = Math.min(4, Math.max(bN, 2));
          triggerHydrogenicStep(nextN);
        }
      } else if (wasGrabbing) {
        wasGrabbing = false;
        const bN = Math.max(1, state.getSummary().maxN);
        if (excitedN > bN) {
          triggerHydrogenicStep(bN);
          if (rerenderControls) rerenderControls();
        }
      }
    },

    onPeaceGesture() {
      const sum = state.getSummary();
      const avail = getAvailableSpectralLines(sum);
      if (avail.lines.length > 0) {
        const line = avail.lines.find((l) => l.visible) || avail.lines[0];
        triggerSpectralLine(line);
        if (rerenderControls) rerenderControls();
        return `Fotón ${line.wavelengthNm} nm (${line.region})`;
      }
      return 'Sin electrones ligados';
    },

    update(dt, elapsed) {
      const alpha = 1 - Math.exp(-8.5 * dt);
      curExplode += (targetExplode - curExplode) * alpha;
      curNuclearZoom += (targetNuclearZoom - curNuclearZoom) * alpha;

      // Zoom multiescala continuo sobre el modelo sin forzar cámara
      const zoomScale = 1.0 + curNuclearZoom * 1.55;
      scaleGroup.scale.setScalar(zoomScale);

      // Opacidad dinámica según aislamiento de capas y zoom nuclear
      const cloudOpacity = isolation === 'nucleus'
        ? 0.09
        : (curNuclearZoom > 0.2 ? Math.max(0.12, 1.0 - curNuclearZoom * 0.85) : 1.0);
      const nucOpacity = isolation === 'cloud' ? 0.16 : 1.0;

      nucleus3D.setOpacity(nucOpacity);
      nucleus3D.update(elapsed, curExplode);

      const exciteFactor = 1.0 + Math.max(0, excitedN - Math.max(1, state.getSummary().maxN)) * 0.18;
      const isolatingBohr = wbPresentation.isolatedPartId === 'atom.bohr';
      density3D.group.visible = !isolatingBohr && viewMode === 'quantum' && state.electrons > 0;
      density3D.setOptions({
        opacity: cloudOpacity,
        explode: curExplode,
        exciteScale: exciteFactor,
        clipEnabled,
        clipZ,
        showPhase,
        showIsosurface,
      });
      density3D.update(dt, elapsed, speedMul, CENTER.z);

      // Actualizar modo Bohr pedagógico cuando esté activo o aislado en Workbench
      bohrGroup.visible = viewMode === 'bohr' || isolatingBohr;
      if (bohrGroup.visible) {
        bohrCoreMat.opacity = cloudOpacity * 0.92;
        bohrValenceMat.opacity = cloudOpacity * 0.96;
        for (const sh of bohrShellMeshes) {
          sh.mesh.scale.setScalar(1 + curExplode * (0.15 + sh.shellIdx * 0.14));
          sh.mesh.material.opacity = (sh.shellIdx < state.getSummary().shells.length ? 0.45 : 0.15) * cloudOpacity;
        }
        const targetValR = SHELL_RADII[Math.min(3, Math.max(0, excitedN - 1))];
        for (const e of bohrElectrons) {
          e.phase += dt * e.speed * speedMul;
          const desiredR = (e.isValence ? targetValR : SHELL_RADII[e.baseShell]) * (1 + curExplode * (0.15 + e.baseShell * 0.14));
          e.radius += (desiredR - e.radius) * Math.min(1, dt * 10);
          const cx = Math.cos(e.phase) * e.radius;
          const cz = Math.sin(e.phase) * e.radius;
          const y1 = -cz * Math.sin(e.tiltX);
          const z1 = cz * Math.cos(e.tiltX);
          const x2 = cx * Math.cos(e.tiltZ) - y1 * Math.sin(e.tiltZ);
          const y2 = cx * Math.sin(e.tiltZ) + y1 * Math.cos(e.tiltZ);
          e.mesh.position.set(x2, y2, z1);
        }
      }

      grabHalo.rotation.z += dt * 0.45;
      ringHaloMat.opacity = (isolation === 'nucleus' ? 0.08 : 0.22);

      // Animación de fotones emitidos / absorbidos
      for (let i = photons.length - 1; i >= 0; i--) {
        const p = photons[i];
        p.age += dt;
        const u = p.age / p.maxAge;
        if (u >= 1) {
          photonGroup.remove(p.ring, p.core);
          p.ring.geometry.dispose();
          p.ring.material.dispose();
          p.core.geometry.dispose();
          p.core.material.dispose();
          photons.splice(i, 1);
        } else {
          const prog = p.dirSign > 0 ? u : (1 - u);
          p.ring.scale.setScalar(1 + prog * 6.0);
          p.ring.material.opacity = (1 - u) * 0.88;
          p.core.position.set(0.03 + prog * 0.24, Math.sin(u * 26) * 0.018, 0.02 + prog * 0.08);
          p.core.material.opacity = (1 - u) * 0.95;
        }
      }
    },

    getTelemetry() {
      const sum = state.getSummary();
      return {
        metrics: [
          ['Especie', `${sum.isotopeLabel} (${sum.ionSymbol})`],
          ['p⁺ / n⁰ / e⁻', `${sum.z}/${sum.neutrons}/${sum.electrons}`],
          ['Carga', sum.charge === 0 ? '0' : `${sum.charge > 0 ? '+' : ''}${sum.charge}`],
          ['Masa ref.', `${sum.atomicWeightU} u`],
          ['IE₁ (NIST)', `${sum.ionizationEv[0]} eV`],
          ['Fotón λ', lastTransition ? `${lastTransition.wavelengthNm} nm` : '—'],
        ],
        status: lastEvent.text,
        statusKind: lastEvent.kind,
      };
    },

    renderControls(container) {
      controlsContainer = container;
      const mkTitle = (text) => {
        const p = document.createElement('p');
        p.className = 'hud-title';
        p.textContent = text;
        return p;
      };
      const mkBtn = (label, onClick, pressed = null) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
        b.onclick = onClick;
        return b;
      };

      const render = () => {
        if (!controlsContainer) return;
        const sum = state.getSummary();
        const availSpec = getAvailableSpectralLines(sum);
        const frag = document.createDocumentFragment();

        // 1. Selector de elemento (datos IUPAC/NIST)
        frag.appendChild(mkTitle('Elemento (IUPAC / NIST)'));
        const elGrid = document.createElement('div');
        elGrid.className = 'lab-chips';
        for (const el of ATOMIC_ELEMENTS) {
          elGrid.appendChild(mkBtn(`${el.symbol} ${el.z}`, () => {
            state.selectElement(el.symbol);
            lastTransition = null;
            const s = state.getSummary();
            lastEvent = { text: `${s.name.toUpperCase()} (${s.isotopeLabel}) · ${s.orbitalId}`, kind: 'ok' };
            rebuildVisuals();
            render();
          }, el.z === sum.z));
        }
        frag.appendChild(elGrid);

        // Panel científico dinámico (propiedades + comparativa inicial vs actual)
        const infoCard = document.createElement('div');
        infoCard.className = 'net-card';
        const infoHead = document.createElement('div');
        infoHead.className = 'net-card-head';
        const bdg = document.createElement('span');
        bdg.className = 'net-badge ' + (sum.charge === 0 ? 'ok' : 'err');
        bdg.textContent = sum.ionSymbol;
        const titleSp = document.createElement('span');
        titleSp.className = 'net-step-title';
        titleSp.textContent = `${sum.name} · ${sum.isotopeLabel} (A=${sum.massNumber})`;
        infoHead.append(bdg, titleSp);

        const pre = document.createElement('pre');
        pre.className = 'net-headers';
        const cmpTxt = sum.comparison.matchesInitial
          ? 'Estado = Inicial de referencia'
          : `Δ vs inicial: Z(${sum.comparison.dZ >= 0 ? '+' : ''}${sum.comparison.dZ}), N(${sum.comparison.dN >= 0 ? '+' : ''}${sum.comparison.dN}), e⁻(${sum.comparison.dE >= 0 ? '+' : ''}${sum.comparison.dE})`;
        pre.textContent = [
          `Config: ${sum.configNotation}`,
          `Carga: ${sum.chargeText} · IE₁: ${sum.ionizationEv[0]} eV`,
          `Isótopo: ${sum.isotopeNote}`,
          `Escala real: r_átomo ≈ ${sum.atomicRadiusPm} pm | r_núcleo ≈ ${sum.nuclearRadiusFm} fm (ampliado ×10⁵)`,
          cmpTxt,
        ].join('\n');
        infoCard.append(infoHead, pre);
        frag.appendChild(infoCard);

        // Banner contextual al acercar puntero/mano
        const ctxNote = document.createElement('div');
        ctxNote.className = 'net-hint';
        ctxNote.textContent = 'Acerca el puntero o la mano a la nube o al núcleo para inspeccionar regiones.';
        liveDom.contextBanner = ctxNote;
        frag.appendChild(ctxNote);

        // 2. Representación cuántica vs Bohr + orbitales + corte transversal
        frag.appendChild(mkTitle('Modelo cuántico y orbitales'));
        const modeGrid = document.createElement('div');
        modeGrid.className = 'btn-grid';
        modeGrid.append(
          mkBtn('Densidad Cuántica', () => { viewMode = 'quantum'; rebuildVisuals(); render(); }, viewMode === 'quantum'),
          mkBtn('Bohr (Pedagógico)', () => { viewMode = 'bohr'; rebuildVisuals(); render(); }, viewMode === 'bohr'),
          mkBtn(showPhase ? 'Fase ψ (+/-): ON' : 'Fase ψ (+/-): OFF', () => {
            showPhase = !showPhase;
            density3D.setOptions({ showPhase });
            render();
          }, showPhase),
          mkBtn(showIsosurface ? 'Isosuperficie: ON' : 'Isosuperficie: OFF', () => {
            showIsosurface = !showIsosurface;
            density3D.setOptions({ showIsosurface });
            render();
          }, showIsosurface),
        );
        frag.appendChild(modeGrid);

        if (viewMode === 'quantum') {
          const orbSel = document.createElement('select');
          orbSel.className = 'ost-select';
          orbSel.setAttribute('aria-label', 'Selector de orbital cuántico');
          for (const orb of Object.values(ORBITAL_CATALOG)) {
            const opt = document.createElement('option');
            opt.value = orb.id;
            opt.textContent = orb.label;
            opt.selected = orb.id === sum.orbitalId;
            orbSel.appendChild(opt);
          }
          orbSel.onchange = () => {
            state.setOrbital(orbSel.value);
            density3D.rebuild(orbSel.value, state.electrons, sum.z * 37);
            lastEvent = { text: `ORBITAL ${orbSel.value} · DISTRIBUCIÓN |ψ|²`, kind: 'ok' };
          };
          frag.appendChild(orbSel);

          const clipRow = document.createElement('div');
          clipRow.className = 'btn-grid';
          clipRow.append(
            mkBtn(clipEnabled ? 'Sección corte Z: ON' : 'Sección corte Z: OFF', () => {
              clipEnabled = !clipEnabled;
              density3D.setOptions({ clipEnabled, clipZ });
              render();
            }, clipEnabled),
            mkBtn('Centrar corte (Z=0)', () => {
              clipZ = 0;
              clipEnabled = true;
              density3D.setOptions({ clipEnabled, clipZ });
              render();
            }),
          );
          frag.appendChild(clipRow);

          if (clipEnabled) {
            const slClip = document.createElement('div');
            slClip.className = 'slider-block';
            const hd = document.createElement('div');
            hd.className = 'slider-head';
            const l = document.createElement('label');
            l.textContent = 'Plano de corte Z';
            const v = document.createElement('strong');
            v.textContent = `${(clipZ * 100).toFixed(1)} cm`;
            hd.append(l, v);
            const inp = document.createElement('input');
            inp.type = 'range'; inp.min = '-0.12'; inp.max = '0.12'; inp.step = '0.005'; inp.value = String(clipZ);
            inp.oninput = () => {
              clipZ = Number(inp.value);
              v.textContent = `${(clipZ * 100).toFixed(1)} cm`;
              density3D.setOptions({ clipZ });
            };
            slClip.append(hd, inp);
            frag.appendChild(slClip);
          }
        }

        // 3. Atomic Disassembly + Aislamiento de capas + Zoom Multiescala
        frag.appendChild(mkTitle('Atomic Disassembly (Inspección)'));
        const isoTabs = document.createElement('div');
        isoTabs.className = 'lab-chips';
        isoTabs.append(
          mkBtn('Todo', () => { isolation = 'all'; render(); }, isolation === 'all'),
          mkBtn('Aislar Nube', () => { isolation = 'cloud'; render(); }, isolation === 'cloud'),
          mkBtn('Aislar Núcleo', () => { isolation = 'nucleus'; render(); }, isolation === 'nucleus'),
        );
        frag.appendChild(isoTabs);

        const disGrid = document.createElement('div');
        disGrid.className = 'btn-grid';
        disGrid.append(
          mkBtn(targetExplode > 0.5 ? 'Reconstruir capas' : 'Vista explosionada', () => {
            targetExplode = targetExplode > 0.5 ? 0 : 1;
            lastEvent = {
              text: targetExplode > 0.5
                ? 'VISTA EXPLOSIONADA DIDÁCTICA (HERRAMIENTA DE INSPECCIÓN)'
                : 'CAPAS RECONSTRUIDAS',
              kind: 'ok',
            };
            render();
          }, targetExplode > 0.5),
          mkBtn(targetNuclearZoom > 0.5 ? 'Escala Atómica' : 'Zoom Núcleo', () => {
            targetNuclearZoom = targetNuclearZoom > 0.5 ? 0 : 1;
            lastEvent = {
              text: targetNuclearZoom > 0.5
                ? `INSPECCIÓN NUCLEAR · ${sum.z} p⁺ + ${sum.neutrons} n⁰`
                : 'ESCALA ATÓMICA RESTAURADA',
              kind: 'ok',
            };
            render();
          }, targetNuclearZoom > 0.5),
        );
        frag.appendChild(disGrid);

        const slExp = document.createElement('div');
        slExp.className = 'slider-block';
        const hdExp = document.createElement('div');
        hdExp.className = 'slider-head';
        const lExp = document.createElement('label');
        lExp.textContent = 'Separación didáctica';
        const vExp = document.createElement('strong');
        vExp.textContent = `${Math.round(targetExplode * 100)}%`;
        hdExp.append(lExp, vExp);
        const inpExp = document.createElement('input');
        inpExp.type = 'range'; inpExp.min = '0'; inpExp.max = '1'; inpExp.step = '0.05'; inpExp.value = String(targetExplode);
        inpExp.oninput = () => {
          targetExplode = Number(inpExp.value);
          vExp.textContent = `${Math.round(targetExplode * 100)}%`;
        };
        slExp.append(hdExp, inpExp);
        frag.appendChild(slExp);

        // 4. Constructor didáctico: Iones (e-), Isótopos (N) y Elemento (Z)
        frag.appendChild(mkTitle('Iones, Isótopos y Constructor'));
        const buildGrid = document.createElement('div');
        buildGrid.className = 'btn-grid';
        buildGrid.append(
          mkBtn('e⁻ −1 (Ionizar +)', () => {
            const r = state.changeElectrons(-1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: 'warn' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('e⁻ +1 (Añadir e⁻)', () => {
            const r = state.changeElectrons(1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: 'ok' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('n⁰ −1 (Isótopo)', () => {
            const r = state.changeNeutrons(-1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: 'ok' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('n⁰ +1 (Isótopo)', () => {
            const r = state.changeNeutrons(1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote.toUpperCase(), kind: 'ok' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('p⁺ −1 (Z anterior)', () => {
            const r = state.stepProtons(-1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote, kind: 'warn' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('p⁺ +1 (Z siguiente)', () => {
            const r = state.stepProtons(1);
            if (r.ok) {
              lastEvent = { text: r.summary.lastChangeNote, kind: 'warn' };
              rebuildVisuals();
              render();
            }
          }),
          mkBtn('↶ Deshacer', () => { if (state.undo()) { rebuildVisuals(); render(); } }),
          mkBtn('Reconstruir inicial', resetLab),
        );
        frag.appendChild(buildGrid);

        // 5. Espectroscopía y emisión/absorción de fotones
        frag.appendChild(mkTitle('Espectroscopía (ΔE = hν)'));
        const specCard = document.createElement('div');
        specCard.className = 'net-card';
        const specModel = document.createElement('div');
        specModel.className = 'net-msg';
        specModel.textContent = availSpec.modelLabel;
        specCard.appendChild(specModel);

        if (availSpec.lines.length > 0) {
          const lineGrid = document.createElement('div');
          lineGrid.className = 'btn-grid';
          for (const ln of availSpec.lines) {
            const b = mkBtn(`${ln.label} · ${ln.wavelengthNm} nm`, () => {
              triggerSpectralLine(ln);
            });
            b.style.borderLeft = `3px solid ${ln.cssColor}`;
            lineGrid.appendChild(b);
          }
          specCard.appendChild(lineGrid);
        }

        const specPre = document.createElement('pre');
        specPre.className = 'net-headers';
        specPre.textContent = lastTransition
          ? `${lastTransition.label} · ΔE = ${lastTransition.deltaEv} eV · λ = ${lastTransition.wavelengthNm} nm\nBanda: ${lastTransition.regionLabel}`
          : 'Selecciona una transición válida para observar el fotón (UV / Visible / IR).';
        liveDom.spectrumNote = specPre;
        specCard.appendChild(specPre);
        frag.appendChild(specCard);

        controlsContainer.replaceChildren(frag);
      };

      rerenderControls = render;
      render();
    },

    dispose() {
      wbAdapter.dispose();
      clearBohrGroup();
      clearPhotons();
      nucleus3D.dispose();
      density3D.dispose();
      ringHaloGeo.dispose();
      ringHaloMat.dispose();
      bohrElectronGeo.dispose();
      bohrCoreMat.dispose();
      bohrValenceMat.dispose();
    },
  };
}
