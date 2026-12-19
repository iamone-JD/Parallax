/**
 * Laboratorio Holográfico: Átomo 3D Interactivo (Física / Química).
 * Soporta elementos H, He, C, O, Ne, modo Bohr 3D y nube orbital s/p,
 * excitación cuántica por arrastre/pellizco y emisión de pulso fotónico.
 * Construcción DOM segura (solo nodos); unidades en metros dentro de workspaceRoot.
 */

export const ELEMENTS = [
  { symbol: 'H', name: 'Hidrógeno', z: 1, neutrons: 0, mass: '1.008 u', config: '1s¹', shells: [1] },
  { symbol: 'He', name: 'Helio', z: 2, neutrons: 2, mass: '4.003 u', config: '1s²', shells: [2] },
  { symbol: 'C', name: 'Carbono', z: 6, neutrons: 6, mass: '12.011 u', config: '1s² 2s² 2p²', shells: [2, 4] },
  { symbol: 'O', name: 'Oxígeno', z: 8, neutrons: 8, mass: '15.999 u', config: '1s² 2s² 2p⁴', shells: [2, 6] },
  { symbol: 'Ne', name: 'Neón', z: 10, neutrons: 10, mass: '20.180 u', config: '1s² 2s² 2p⁶', shells: [2, 8] },
];

/**
 * Calcula energía (eV), longitud de onda (nm) y color espectral de una transición nFrom -> nTo.
 * Modelo hidrogenoide educativo: E_n = -13.6 / n^2 eV.
 */
export function computeTransition(nFrom, nTo) {
  if (!Number.isInteger(nFrom) || !Number.isInteger(nTo) || nFrom < 1 || nTo < 1 || nFrom === nTo) {
    return { deltaEv: 0, wavelengthNm: null, type: 'none', colorHex: 0x22d3ee };
  }
  const eFrom = -13.6 / (nFrom * nFrom);
  const eTo = -13.6 / (nTo * nTo);
  const deltaEv = Math.abs(eTo - eFrom);
  const wavelengthNm = Math.round(1239.84 / deltaEv);
  const type = nTo < nFrom ? 'emission' : 'absorption';

  let colorHex = 0x22d3ee;
  if (wavelengthNm >= 620) colorHex = 0xff4d3d;      // Balmer H-alfa (rojo-naranja, 656 nm)
  else if (wavelengthNm >= 480) colorHex = 0x22d3ee; // Balmer H-beta (cian)
  else if (wavelengthNm >= 380) colorHex = 0x818cf8; // Violeta visible
  else colorHex = 0xc084fc;                          // Lyman UV (representado en violeta luminoso)

  return {
    deltaEv: Math.round(deltaEv * 100) / 100,
    wavelengthNm,
    type,
    colorHex,
  };
}

export function createAtomLab(THREE) {
  const CENTER = new THREE.Vector3(0.18, 0.14, -0.09);
  const SHELL_RADII = [0.088, 0.148, 0.205]; // n=1, n=2, n=3 (en metros)
  const root = new THREE.Group();
  root.position.copy(CENTER);

  const atomGroup = new THREE.Group();
  const cloudGroup = new THREE.Group();
  const photonGroup = new THREE.Group();
  root.add(atomGroup, cloudGroup, photonGroup);

  let elemIdx = 2; // Carbono (C) por defecto: visualmente rico con 2 capas
  let viewMode = 'bohr'; // 'bohr' | 'cloud'
  let excitedLevel = 0;  // 0 = fundamental, 1 = n+1, 2 = n+2 (hasta n=3)
  let speedMul = 1.0;
  let lastEvent = { text: 'ESTADO FUNDAMENTAL · ARRASTRA PARA EXCITAR', kind: 'ok' };
  let lastTransition = { deltaEv: 0, wavelengthNm: null };
  let wasGrabbing = false;

  // Materiales reutilizables
  const protonMat = new THREE.MeshStandardMaterial({
    color: 0xff6a1a,
    emissive: 0x9a2c04,
    emissiveIntensity: 0.65,
    metalness: 0.25,
    roughness: 0.35,
  });
  const neutronMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.45,
    metalness: 0.3,
    roughness: 0.4,
  });
  const electronMat = new THREE.MeshStandardMaterial({
    color: 0x67e8f9,
    emissive: 0x22d3ee,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  const valenceMat = new THREE.MeshStandardMaterial({
    color: 0xffdd57,
    emissive: 0xffaa00,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });

  const nucleonGeo = new THREE.SphereGeometry(0.013, 16, 16);
  const electronGeo = new THREE.SphereGeometry(0.0095, 16, 16);

  // Anillo holográfico interactivo de agarre (rodea el nivel excitado o capa de valencia)
  const grabHalo = new THREE.Mesh(
    new THREE.TorusGeometry(0.148, 0.002, 10, 64),
    new THREE.MeshBasicMaterial({ color: 0xffcc1a, transparent: true, opacity: 0.42 }),
  );
  grabHalo.rotation.x = Math.PI / 2;
  root.add(grabHalo);

  // Estructuras activas por elemento
  let nucleons = [];
  let electrons = []; // { mesh, baseShell, radius, phase, speed, tiltX, tiltZ, isValence }
  let photons = [];   // { mesh, age, maxAge }
  let cloudPoints = null;

  function clearGroup(grp) {
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      if (child.geometry && child.geometry !== nucleonGeo && child.geometry !== electronGeo) {
        child.geometry.dispose();
      }
      if (child.material && child.material !== protonMat && child.material !== neutronMat && child.material !== electronMat && child.material !== valenceMat) {
        child.material.dispose();
      }
    }
  }

  function buildCloud(elem) {
    clearGroup(cloudGroup);
    const count = 900;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const hasP = elem.z >= 5;
    const c1 = new THREE.Color(0x22d3ee);
    const c2 = new THREE.Color(0xff7b29);

    // Distribución determinista (PRNG ligero) para reproducibilidad y 0 jitter
    let seed = elem.z * 9973 + 17;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    for (let i = 0; i < count; i++) {
      let x = 0, y = 0, z = 0;
      const useP = hasP && i > count * 0.42;
      if (!useP) {
        // Orbital 1s / 2s esférico con densidad radial decreciente
        const u = rand() * 2 - 1;
        const th = rand() * Math.PI * 2;
        const r = 0.025 + Math.pow(rand(), 0.55) * 0.095;
        const s = Math.sqrt(1 - u * u);
        x = r * s * Math.cos(th);
        y = r * u;
        z = r * s * Math.sin(th);
      } else {
        // Lóbulos 2p (x, y, z)
        const axis = i % 3;
        const sign = (i % 2 === 0) ? 1 : -1;
        const lobeDist = 0.065 + rand() * 0.075;
        const spread = 0.042 * Math.sqrt(rand());
        const ang = rand() * Math.PI * 2;
        const a = sign * lobeDist;
        const b = spread * Math.cos(ang);
        const c = spread * Math.sin(ang);
        if (axis === 0) { x = a; y = b; z = c; }
        else if (axis === 1) { x = b; y = a; z = c; }
        else { x = b; y = c; z = a; }
      }
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      const col = useP ? c2 : c1;
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.006,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    cloudPoints = new THREE.Points(geo, mat);
    cloudGroup.add(cloudPoints);
    cloudGroup.visible = viewMode === 'cloud';
  }

  function buildElement() {
    clearGroup(atomGroup);
    nucleons = [];
    electrons = [];
    excitedLevel = 0;

    const elem = ELEMENTS[elemIdx];
    const totalNuc = elem.z + elem.neutrons;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    // Núcleo empaquetado sobre esfera de Fibonacci
    for (let i = 0; i < totalNuc; i++) {
      const isProton = i % 2 === 0 ? (Math.floor(i / 2) < elem.z) : (elem.z > elem.neutrons);
      const mesh = new THREE.Mesh(nucleonGeo, isProton ? protonMat : neutronMat);
      const r = totalNuc === 1 ? 0 : 0.016 * Math.cbrt(totalNuc) * (0.65 + 0.35 * ((i % 3) / 2));
      const y = totalNuc === 1 ? 0 : 1 - (i / Math.max(1, totalNuc - 1)) * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      const th = goldenAngle * i;
      const basePos = new THREE.Vector3(Math.cos(th) * rad * r, y * r, Math.sin(th) * rad * r);
      mesh.position.copy(basePos);
      atomGroup.add(mesh);
      nucleons.push({ mesh, basePos, phase: i * 1.1 });
    }

    // Órbitas 3D (capas K, L + anillo punteado/tenue M de excitación)
    const tilts = [
      [Math.PI * 0.42, 0.25],
      [Math.PI * 0.56, -0.45],
      [Math.PI * 0.5, 0.0],
    ];
    for (let s = 0; s < 3; s++) {
      const activeShell = s < elem.shells.length;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(SHELL_RADII[s], activeShell ? 0.0016 : 0.001, 8, 72),
        new THREE.MeshBasicMaterial({
          color: activeShell ? 0x22d3ee : 0x4f7490,
          transparent: true,
          opacity: activeShell ? 0.55 : 0.25,
        }),
      );
      ring.rotation.x = tilts[s][0];
      ring.rotation.z = tilts[s][1];
      atomGroup.add(ring);
    }

    // Electrones por capa (el último de la capa externa es el electrón excitable)
    let valenceAssigned = false;
    for (let s = elem.shells.length - 1; s >= 0; s--) {
      const count = elem.shells[s];
      for (let k = 0; k < count; k++) {
        const isValence = !valenceAssigned;
        valenceAssigned = true;
        const mesh = new THREE.Mesh(electronGeo, isValence ? valenceMat : electronMat);
        atomGroup.add(mesh);
        electrons.push({
          mesh,
          baseShell: s,
          radius: SHELL_RADII[s],
          phase: (k / count) * Math.PI * 2 + s * 0.7,
          speed: (2.3 - s * 0.55) * (s % 2 === 0 ? 1 : -1),
          tiltX: tilts[s][0] - Math.PI / 2,
          tiltZ: tilts[s][1],
          isValence,
        });
      }
    }

    buildCloud(elem);
    lastEvent = { text: `${elem.name.toUpperCase()} (${elem.symbol}) · ESTADO FUNDAMENTAL`, kind: 'ok' };
    lastTransition = { deltaEv: 0, wavelengthNm: null };
  }

  function spawnPhoton(colorHex) {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.05, 0.0038, 12, 48),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 }),
    );
    mesh.rotation.x = Math.PI / 2;
    photonGroup.add(mesh);
    photons.push({ mesh, age: 0, maxAge: 1.15 });
  }

  function baseN() {
    return ELEMENTS[elemIdx].shells.length; // 1 para H/He, 2 para C/O/Ne
  }

  function currentN() {
    return Math.min(3, baseN() + excitedLevel);
  }

  function setExcitedTarget(nextLevel) {
    const maxExtra = 3 - baseN();
    const clamped = Math.max(0, Math.min(maxExtra, nextLevel));
    if (clamped === excitedLevel) return;
    const prevN = currentN();
    excitedLevel = clamped;
    const nextN = currentN();
    const tr = computeTransition(prevN, nextN);
    lastTransition = tr;
    if (tr.type === 'emission') {
      spawnPhoton(tr.colorHex);
      lastEvent = {
        text: `FOTÓN EMITIDO · n=${prevN}→${nextN} (${tr.deltaEv} eV · ${tr.wavelengthNm} nm)`,
        kind: 'ok',
      };
    } else if (tr.type === 'absorption') {
      lastEvent = {
        text: `ENERGÍA ABSORBIDA · n=${prevN}→${nextN} (+${tr.deltaEv} eV)`,
        kind: 'warn',
      };
    }
  }

  function decayToGround() {
    if (excitedLevel > 0) setExcitedTarget(0);
    else {
      // Si ya está en fundamental, hacer pulso demostrativo 1->2->1 o 2->3->2
      const nLow = baseN();
      const tr = computeTransition(Math.min(3, nLow + 1), nLow);
      lastTransition = tr;
      spawnPhoton(tr.colorHex);
      lastEvent = {
        text: `PULSO FOTÓNICO · ΔE=${tr.deltaEv} eV (${tr.wavelengthNm} nm)`,
        kind: 'ok',
      };
    }
  }

  buildElement();

  // --- Interfaz estándar de Lab Module ---
  return {
    id: 'atom',
    name: 'Átomo 3D',
    root,
    defaultCamera: { pos: [0.18, 0.34, 0.42], target: [0.18, 0.14, -0.09] },
    topCamera: { pos: [0.18, 0.64, -0.089], target: [0.18, 0.14, -0.09] },
    hintText: 'Arrastra o pellizca hacia afuera del núcleo para excitar el electrón de valencia; suelta para emitir un fotón. Gesto ✌️ cambia de elemento.',

    onGrab(localXCm, localYCm, active) {
      if (active) {
        wasGrabbing = true;
        const dx = localXCm * 0.01 - CENTER.x;
        const dz = -localYCm * 0.01 - CENTER.z;
        const dist = Math.hypot(dx, dz);
        const bN = baseN();
        let targetN = bN;
        if (dist > 0.175) targetN = 3;
        else if (dist > 0.118) targetN = Math.max(bN, 2);
        setExcitedTarget(targetN - bN);
      } else if (wasGrabbing) {
        wasGrabbing = false;
        if (excitedLevel > 0) setExcitedTarget(0);
      }
    },

    onPeaceGesture() {
      elemIdx = (elemIdx + 1) % ELEMENTS.length;
      buildElement();
      if (this._refreshControls) this._refreshControls();
      return `⚛️ ${ELEMENTS[elemIdx].symbol} (${ELEMENTS[elemIdx].name})`;
    },

    update(dt, elapsed) {
      // Vibración suave del núcleo
      for (const n of nucleons) {
        const j = 0.0012;
        n.mesh.position.set(
          n.basePos.x + Math.sin(elapsed * 5.2 + n.phase) * j,
          n.basePos.y + Math.cos(elapsed * 4.7 + n.phase) * j,
          n.basePos.z + Math.sin(elapsed * 5.9 + n.phase * 0.7) * j,
        );
      }

      // Órbita de electrones
      const nCur = currentN();
      const targetValenceR = SHELL_RADII[nCur - 1];
      const haloScale = targetValenceR / 0.148;
      grabHalo.scale.setScalar(haloScale);
      grabHalo.rotation.z += dt * 0.8;

      for (const e of electrons) {
        e.phase += dt * e.speed * speedMul;
        const desiredR = e.isValence ? targetValenceR : SHELL_RADII[e.baseShell];
        e.radius += (desiredR - e.radius) * Math.min(1, dt * 10);
        const cx = Math.cos(e.phase) * e.radius;
        const cz = Math.sin(e.phase) * e.radius;
        // Aplicar inclinación orbital 3D
        const y1 = -cz * Math.sin(e.tiltX);
        const z1 = cz * Math.cos(e.tiltX);
        const x2 = cx * Math.cos(e.tiltZ) - y1 * Math.sin(e.tiltZ);
        const y2 = cx * Math.sin(e.tiltZ) + y1 * Math.cos(e.tiltZ);
        e.mesh.position.set(x2, y2, z1);
      }

      if (cloudPoints) {
        cloudPoints.rotation.y += dt * 0.25 * speedMul;
        cloudGroup.visible = viewMode === 'cloud';
      }

      // Ondas de fotones emitidos
      for (let i = photons.length - 1; i >= 0; i--) {
        const p = photons[i];
        p.age += dt;
        const u = p.age / p.maxAge;
        if (u >= 1) {
          photonGroup.remove(p.mesh);
          p.mesh.geometry.dispose();
          p.mesh.material.dispose();
          photons.splice(i, 1);
        } else {
          p.mesh.scale.setScalar(1 + u * 6.5);
          p.mesh.material.opacity = (1 - u) * 0.9;
        }
      }
    },

    getTelemetry() {
      const elem = ELEMENTS[elemIdx];
      return {
        metrics: [
          ['Elemento', `${elem.symbol} (Z=${elem.z})`],
          ['Config.', elem.config],
          ['Nivel n', `n = ${currentN()}`],
          ['Protones', String(elem.z)],
          ['Neutrones', String(elem.neutrons)],
          ['Fotón ΔE', lastTransition.deltaEv ? `${lastTransition.deltaEv} eV` : '0.0 eV'],
        ],
        status: lastEvent.text,
        statusKind: lastEvent.kind,
      };
    },

    renderControls(container) {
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
        const frag = document.createDocumentFragment();
        frag.appendChild(mkTitle('Elemento químico'));

        const elGrid = document.createElement('div');
        elGrid.className = 'lab-chips';
        ELEMENTS.forEach((el, idx) => {
          elGrid.appendChild(mkBtn(`${el.symbol} (${el.z})`, () => {
            elemIdx = idx;
            buildElement();
            render();
          }, idx === elemIdx));
        });
        frag.appendChild(elGrid);

        frag.appendChild(mkTitle('Transición cuántica y modelo'));
        const actGrid = document.createElement('div');
        actGrid.className = 'btn-grid';
        actGrid.appendChild(mkBtn('Excitar (n + 1)', () => {
          setExcitedTarget(excitedLevel + 1);
        }));
        actGrid.appendChild(mkBtn('Emitir fotón', decayToGround));
        actGrid.appendChild(mkBtn(viewMode === 'bohr' ? 'Modelo: Bohr 3D' : 'Modelo: Nube s/p', () => {
          viewMode = viewMode === 'bohr' ? 'cloud' : 'bohr';
          render();
        }, viewMode === 'cloud'));
        actGrid.appendChild(mkBtn('Siguiente elemento', () => {
          elemIdx = (elemIdx + 1) % ELEMENTS.length;
          buildElement();
          render();
        }));
        frag.appendChild(actGrid);

        const slBlock = document.createElement('div');
        slBlock.className = 'slider-block';
        const head = document.createElement('div');
        head.className = 'slider-head';
        const lbl = document.createElement('label');
        lbl.textContent = 'Velocidad orbital';
        const val = document.createElement('strong');
        val.textContent = speedMul.toFixed(1) + '×';
        head.append(lbl, val);
        const inp = document.createElement('input');
        inp.type = 'range';
        inp.min = '0.2';
        inp.max = '2.5';
        inp.step = '0.1';
        inp.value = String(speedMul);
        inp.oninput = () => {
          speedMul = Number(inp.value);
          val.textContent = speedMul.toFixed(1) + '×';
        };
        slBlock.append(head, inp);
        frag.appendChild(slBlock);

        container.replaceChildren(frag);
      };
      this._refreshControls = render;
      render();
    },

    dispose() {
      clearGroup(atomGroup);
      clearGroup(cloudGroup);
      clearGroup(photonGroup);
      nucleonGeo.dispose();
      electronGeo.dispose();
      grabHalo.geometry.dispose();
      grabHalo.material.dispose();
      protonMat.dispose();
      neutronMat.dispose();
      electronMat.dispose();
      valenceMat.dispose();
    },
  };
}
