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

  const liveDom = {
    contextBanner: null,
    spectrumNote: null,
  };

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
    density3D.group.visible = viewMode === 'quantum';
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
    if (liveDom.spectrumNote) {
      liveDom.spectrumNote.textContent = `${line.label} · ΔE = ${line.deltaEv} eV · λ = ${line.wavelengthNm} nm · ${line.regionLabel}\nFuente: ${line.modelLabel}`;
    }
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
    nucleus3D.setHighlight(region === 'nucleus');
    density3D.setOptions({ highlight: region === 'cloud' });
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
    targetNuclearZoom = 0;
    isolation = 'all';
    clipEnabled = false;
    clipZ = 0;
    state.reconstructInitial();
    lastTransition = null;
    const sum = state.getSummary();
    lastEvent = { text: `${sum.name.toUpperCase()} (${sum.isotopeLabel}) RECONSTRUIDO`, kind: 'ok' };
    rebuildVisuals();
    if (rerenderControls) rerenderControls();
  }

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

    handleInteraction(ev = {}) {
      if (ev.type === 'pointerdown' && ev.raycaster) return this.onPointerDown(ev.raycaster, ev.isPrimary !== false);
      if (ev.type === 'grab') return this.onGrab(ev.xCm || 0, ev.yCm || 0, Boolean(ev.active));
      return { handled: false, captured: false };
    },

    applyProfile(nextProfile) {
      activeProfile = nextProfile || activeProfile;
      density3D.setProfile(activeProfile, state.electrons);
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
      if (raycaster.intersectObject(nucleus3D.hitMesh, false).length > 0) {
        updateContextualHover('nucleus');
        return { handled: true, captured: false };
      }
      if (state.electrons > 0 && raycaster.intersectObject(density3D.hitMesh, false).length > 0) {
        updateContextualHover('cloud');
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
      density3D.group.visible = viewMode === 'quantum' && state.electrons > 0;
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

      // Actualizar modo Bohr pedagógico cuando esté activo
      bohrGroup.visible = viewMode === 'bohr';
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
