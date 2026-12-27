/**
 * Densidad electrónica volumétrica 3D mediante funciones de onda hidrogenoides reales ψ(n,l,m),
 * muestreo probabilístico |ψ|², shaders GLSL de sprites gaussianos + isosuperficies Fresnel,
 * visualización de fase (+/-) y sección transversal interactiva (corte Z).
 */

export const ORBITAL_CATALOG = {
  '1s': { id: '1s', label: '1s (Esférico · n=1, l=0)', n: 1, l: 0, m: 0, maxR: 4.8, scaleM: 0.025 },
  '2s': { id: '2s', label: '2s (1 nodo radial · n=2, l=0)', n: 2, l: 0, m: 0, maxR: 11.5, scaleM: 0.015 },
  '2p_z': { id: '2p_z', label: '2p_z (Lóbulos axiales · n=2, l=1)', n: 2, l: 1, m: 0, maxR: 10.8, scaleM: 0.0155 },
  '2p_x': { id: '2p_x', label: '2p_x (Lóbulos en X · n=2, l=1)', n: 2, l: 1, m: 1, maxR: 10.8, scaleM: 0.0155 },
  '3s': { id: '3s', label: '3s (2 nodos radiales · n=3, l=0)', n: 3, l: 0, m: 0, maxR: 20.0, scaleM: 0.0092 },
  '3p_z': { id: '3p_z', label: '3p_z (Nodo radial + lóbulos)', n: 3, l: 1, m: 0, maxR: 19.5, scaleM: 0.0095 },
  '3d_z2': { id: '3d_z2', label: '3d_z² (Lóbulos + anillo ecuatorial)', n: 3, l: 2, m: 0, maxR: 19.0, scaleM: 0.0098 },
  '3d_xz': { id: '3d_xz', label: '3d_xz (Trébol 4 lóbulos · l=2)', n: 3, l: 2, m: 1, maxR: 19.0, scaleM: 0.0098 },
};

/**
 * Evalúa la función de onda real normalizada (hasta factor constante) ψ(orbitalId; x, y, z)
 * en coordenadas atómicas adimensionales (en Three.js Y es el eje polar z cuántico).
 */
export function evaluateOrbitalPsi(orbitalId, x, y, z) {
  const r = Math.hypot(x, y, z);
  if (r < 1e-6) {
    if (orbitalId === '1s') return 1.0;
    if (orbitalId === '2s') return 2.0;
    if (orbitalId === '3s') return 27.0;
    return 0.0;
  }
  switch (orbitalId) {
    case '1s':
      return Math.exp(-r);
    case '2s':
      return (2.0 - r) * Math.exp(-r * 0.5);
    case '2p_z':
      return y * Math.exp(-r * 0.5);
    case '2p_x':
      return x * Math.exp(-r * 0.5);
    case '3s':
      return (27.0 - 18.0 * r + 2.0 * r * r) * Math.exp(-r / 3.0);
    case '3p_z':
      return (6.0 - r) * y * Math.exp(-r / 3.0);
    case '3d_z2':
      return (3.0 * y * y - r * r) * Math.exp(-r / 3.0);
    case '3d_xz':
      return (x * y) * Math.exp(-r / 3.0);
    default:
      return Math.exp(-r);
  }
}

function makeSeededPrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/**
 * Muestreo determinista por rechazo proporcional a |ψ(r,θ,φ)|² (densidad de probabilidad real).
 * Devuelve buffers precalculados (posición en metros, densidad normalizada, signo de fase y capa).
 */
export function sampleOrbitalDensity(orbitalId, count = 900, seed = 1337) {
  const meta = ORBITAL_CATALOG[orbitalId] || ORBITAL_CATALOG['1s'];
  const nPts = Math.max(120, Math.min(3000, Math.round(count)));
  const rand = makeSeededPrng(seed);
  const maxR = meta.maxR;

  // Estimar máximo de |ψ|² sobre una malla rápida para normalizar el rechazo
  let maxProb = 1e-6;
  for (let i = 0; i < 650; i++) {
    const x = (rand() * 2 - 1) * maxR;
    const y = (rand() * 2 - 1) * maxR;
    const z = (rand() * 2 - 1) * maxR;
    if (x * x + y * y + z * z > maxR * maxR) continue;
    const p = evaluateOrbitalPsi(meta.id, x, y, z);
    const p2 = p * p;
    if (p2 > maxProb) maxProb = p2;
  }

  const positions = new Float32Array(nPts * 3);
  const densities = new Float32Array(nPts);
  const phases = new Float32Array(nPts);
  const sizes = new Float32Array(nPts);
  const layers = new Float32Array(nPts);

  let accepted = 0;
  let guard = 0;
  const maxAttempts = nPts * 85;
  while (accepted < nPts && guard < maxAttempts) {
    guard++;
    const x = (rand() * 2 - 1) * maxR;
    const y = (rand() * 2 - 1) * maxR;
    const z = (rand() * 2 - 1) * maxR;
    const r = Math.hypot(x, y, z);
    if (r > maxR) continue;

    const psi = evaluateOrbitalPsi(meta.id, x, y, z);
    const probNorm = Math.min(1.0, (psi * psi) / maxProb);
    // Compresión suave gamma=0.72 para que tanto el núcleo denso como los lóbulos exteriores se lean en 3D
    if (rand() <= Math.pow(probNorm, 0.72)) {
      positions[accepted * 3] = x * meta.scaleM;
      positions[accepted * 3 + 1] = y * meta.scaleM;
      positions[accepted * 3 + 2] = z * meta.scaleM;
      densities[accepted] = probNorm;
      phases[accepted] = psi >= 0 ? 1.0 : -1.0;
      sizes[accepted] = 0.65 + 0.95 * Math.pow(probNorm, 0.4);
      layers[accepted] = Math.min(1.0, r / maxR);
      accepted++;
    }
  }

  return {
    orbital: meta,
    count: accepted,
    positions,
    densities,
    phases,
    sizes,
    layers,
  };
}

const CLOUD_VERT_SHADER = `
  attribute float aDensity;
  attribute float aPhase;
  attribute float aSize;
  attribute float aLayer;

  uniform float uTime;
  uniform float uExplode;
  uniform float uSizeScale;
  uniform float uExciteScale;

  varying float vDensity;
  varying float vPhase;
  varying vec3 vLocalPos;

  void main() {
    vec3 dir = length(position) > 0.0001 ? normalize(position) : vec3(0.0, 1.0, 0.0);
    float radialBoost = uExplode * (0.045 + aLayer * 0.095);
    float breathe = sin(uTime * 1.4 + aLayer * 6.2831) * 0.0022;
    vec3 pos = position * uExciteScale + dir * (radialBoost + breathe);

    vLocalPos = pos;
    vDensity = aDensity;
    vPhase = aPhase;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float dist = max(0.18, -mvPosition.z);
    gl_PointSize = clamp(aSize * uSizeScale / dist, 2.0, 24.0);
  }
`;

const CLOUD_FRAG_SHADER = `
  uniform float uOpacity;
  uniform float uShowPhase;
  uniform float uClipEnabled;
  uniform float uClipZ;
  uniform float uHighlight;

  varying float vDensity;
  varying float vPhase;
  varying vec3 vLocalPos;

  void main() {
    if (uClipEnabled > 0.5 && vLocalPos.z > uClipZ) discard;

    vec2 c = gl_PointCoord - vec2(0.5);
    float d2 = dot(c, c);
    if (d2 > 0.25) discard;
    float radialGlow = exp(-d2 * 14.0);

    vec3 colPos = mix(vec3(0.02, 0.58, 0.88), vec3(0.55, 0.96, 1.0), clamp(vDensity * 1.35, 0.0, 1.0));
    vec3 colNeg = mix(vec3(0.85, 0.32, 0.14), vec3(1.0, 0.74, 0.35), clamp(vDensity * 1.35, 0.0, 1.0));
    vec3 colUni = mix(vec3(0.04, 0.45, 0.82), vec3(0.35, 0.95, 1.0), clamp(vDensity * 1.4, 0.0, 1.0));

    vec3 baseCol = uShowPhase > 0.5 ? (vPhase >= 0.0 ? colPos : colNeg) : colUni;
    baseCol += vec3(0.12, 0.22, 0.26) * uHighlight;

    float alpha = radialGlow * (0.28 + 0.62 * sqrt(vDensity)) * uOpacity;
    gl_FragColor = vec4(baseCol, alpha);
  }
`;

const ISO_VERT_SHADER = `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ISO_FRAG_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uClipEnabled;
  uniform float uClipWorldZ;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    if (uClipEnabled > 0.5 && vLocalPos.z > uClipWorldZ) discard;
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float fresnel = pow(1.0 - ndotv, 2.2);
    float alpha = (0.04 + 0.34 * fresnel) * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/**
 * Construye el visualizador volumétrico de densidad electrónica (nube probabilística GLSL
 * + isosuperficies analíticas Fresnel + esfera de detección de proximidad).
 */
export function createElectronDensity3D(THREE, profile) {
  const group = new THREE.Group();
  group.name = 'AtomicElectronDensity3D';

  const isoGroup = new THREE.Group();
  isoGroup.name = 'AtomicIsosurfaceGroup';
  group.add(isoGroup);

  const hitGeo = new THREE.SphereGeometry(0.175, 14, 14);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.userData = { region: 'cloud' };
  group.add(hitMesh);

  let pointsMesh = null;
  let pointsGeo = null;
  let pointsMat = null;
  const isoDisposables = [];
  const isoMaterials = [];

  let activeProfile = profile || { particleBudget: 750, id: 'BALANCED' };
  let activeOrbitalId = '1s';
  let showPhase = true;
  let showIsosurface = true;
  let clipEnabled = false;
  let clipZ = 0.0;
  let curOpacity = 1.0;
  let pointsOpacityMul = 1.0;
  let isoOpacityMul = 1.0;
  let highlightAmount = 0.0;
  let exciteScale = 1.0;
  let explodeAmount = 0.0;

  function clearIsosurfaces() {
    while (isoGroup.children.length > 0) isoGroup.remove(isoGroup.children[0]);
    for (const d of isoDisposables) d.dispose();
    isoDisposables.length = 0;
    isoMaterials.length = 0;
  }

  function makeIsoMat(colorHex) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: ISO_VERT_SHADER,
      fragmentShader: ISO_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: curOpacity },
        uClipEnabled: { value: clipEnabled ? 1.0 : 0.0 },
        uClipWorldZ: { value: -0.09 + clipZ },
      },
    });
    isoDisposables.push(mat);
    isoMaterials.push(mat);
    return mat;
  }

  function buildIsosurfaces(orbitalId) {
    clearIsosurfaces();
    const posCol = 0x00e5ff;
    const negCol = showPhase ? 0xff8a3d : 0x00e5ff;

    const addLobe = (geo, mat, px, py, pz, sx = 1, sy = 1, sz = 1, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.scale.set(sx, sy, sz);
      m.rotation.z = rz;
      isoGroup.add(m);
    };

    if (orbitalId === '1s' || orbitalId === '2s' || orbitalId === '3s') {
      const rOuter = orbitalId === '1s' ? 0.095 : (orbitalId === '2s' ? 0.145 : 0.172);
      const geo = new THREE.SphereGeometry(rOuter, 28, 20);
      isoDisposables.push(geo);
      addLobe(geo, makeIsoMat(orbitalId === '2s' ? negCol : posCol), 0, 0, 0);
      if (orbitalId !== '1s') {
        const innerGeo = new THREE.SphereGeometry(rOuter * 0.42, 20, 16);
        isoDisposables.push(innerGeo);
        addLobe(innerGeo, makeIsoMat(posCol), 0, 0, 0);
      }
    } else if (orbitalId === '2p_z' || orbitalId === '3p_z') {
      const lobeGeo = new THREE.SphereGeometry(0.062, 24, 18);
      isoDisposables.push(lobeGeo);
      addLobe(lobeGeo, makeIsoMat(posCol), 0, 0.072, 0, 0.85, 1.25, 0.85);
      addLobe(lobeGeo, makeIsoMat(negCol), 0, -0.072, 0, 0.85, 1.25, 0.85);
    } else if (orbitalId === '2p_x') {
      const lobeGeo = new THREE.SphereGeometry(0.062, 24, 18);
      isoDisposables.push(lobeGeo);
      addLobe(lobeGeo, makeIsoMat(posCol), 0.072, 0, 0, 1.25, 0.85, 0.85);
      addLobe(lobeGeo, makeIsoMat(negCol), -0.072, 0, 0, 1.25, 0.85, 0.85);
    } else if (orbitalId === '3d_z2') {
      const lobeGeo = new THREE.SphereGeometry(0.052, 22, 16);
      const torusGeo = new THREE.TorusGeometry(0.078, 0.022, 14, 36);
      isoDisposables.push(lobeGeo, torusGeo);
      addLobe(lobeGeo, makeIsoMat(posCol), 0, 0.088, 0, 0.78, 1.32, 0.78);
      addLobe(lobeGeo, makeIsoMat(posCol), 0, -0.088, 0, 0.78, 1.32, 0.78);
      const ring = new THREE.Mesh(torusGeo, makeIsoMat(negCol));
      ring.rotation.x = Math.PI / 2;
      isoGroup.add(ring);
    } else if (orbitalId === '3d_xz') {
      const lobeGeo = new THREE.SphereGeometry(0.048, 20, 14);
      isoDisposables.push(lobeGeo);
      const mPos = makeIsoMat(posCol);
      const mNeg = makeIsoMat(negCol);
      addLobe(lobeGeo, mPos, 0.065, 0.065, 0, 0.72, 1.28, 0.72, -Math.PI / 4);
      addLobe(lobeGeo, mPos, -0.065, -0.065, 0, 0.72, 1.28, 0.72, -Math.PI / 4);
      addLobe(lobeGeo, mNeg, -0.065, 0.065, 0, 0.72, 1.28, 0.72, Math.PI / 4);
      addLobe(lobeGeo, mNeg, 0.065, -0.065, 0, 0.72, 1.28, 0.72, Math.PI / 4);
    }
    isoGroup.visible = showIsosurface && activeProfile.id !== 'LITE';
  }

  function clearPoints() {
    if (pointsMesh) {
      group.remove(pointsMesh);
      pointsMesh = null;
    }
    if (pointsGeo) {
      pointsGeo.dispose();
      pointsGeo = null;
    }
    if (pointsMat) {
      pointsMat.dispose();
      pointsMat = null;
    }
  }

  function rebuild(orbitalId, electronCount, seedOffset = 1) {
    activeOrbitalId = ORBITAL_CATALOG[orbitalId] ? orbitalId : '1s';
    clearPoints();
    clearIsosurfaces();

    if (electronCount <= 0) return;

    const baseBudget = activeProfile.particleBudget || 750;
    const count = activeProfile.id === 'ULTRA'
      ? Math.round(baseBudget * 1.65)
      : (activeProfile.id === 'LITE' ? Math.round(baseBudget * 1.1) : Math.round(baseBudget * 1.35));

    const sampled = sampleOrbitalDensity(activeOrbitalId, count, seedOffset * 977 + activeOrbitalId.length * 31);
    pointsGeo = new THREE.BufferGeometry();
    pointsGeo.setAttribute('position', new THREE.BufferAttribute(sampled.positions.subarray(0, sampled.count * 3), 3));
    pointsGeo.setAttribute('aDensity', new THREE.BufferAttribute(sampled.densities.subarray(0, sampled.count), 1));
    pointsGeo.setAttribute('aPhase', new THREE.BufferAttribute(sampled.phases.subarray(0, sampled.count), 1));
    pointsGeo.setAttribute('aSize', new THREE.BufferAttribute(sampled.sizes.subarray(0, sampled.count), 1));
    pointsGeo.setAttribute('aLayer', new THREE.BufferAttribute(sampled.layers.subarray(0, sampled.count), 1));

    pointsMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT_SHADER,
      fragmentShader: CLOUD_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uExplode: { value: explodeAmount },
        uSizeScale: { value: activeProfile.id === 'LITE' ? 8.5 : 10.5 },
        uExciteScale: { value: exciteScale },
        uOpacity: { value: curOpacity },
        uShowPhase: { value: showPhase ? 1.0 : 0.0 },
        uClipEnabled: { value: clipEnabled ? 1.0 : 0.0 },
        uClipZ: { value: clipZ },
        uHighlight: { value: highlightAmount },
      },
    });

    pointsMesh = new THREE.Points(pointsGeo, pointsMat);
    pointsMesh.userData = { region: 'cloud' };
    group.add(pointsMesh);

    buildIsosurfaces(activeOrbitalId);
  }

  function update(dt, elapsed, speedMul = 1.0, rootCenterZ = -0.09) {
    if (pointsMesh && pointsMat) {
      pointsMesh.rotation.y += dt * 0.18 * speedMul;
      isoGroup.rotation.y = pointsMesh.rotation.y;
      pointsMat.uniforms.uTime.value = elapsed;
      pointsMat.uniforms.uExplode.value = explodeAmount;
      pointsMat.uniforms.uExciteScale.value = exciteScale;
      pointsMat.uniforms.uOpacity.value = curOpacity * pointsOpacityMul;
      pointsMat.uniforms.uShowPhase.value = showPhase ? 1.0 : 0.0;
      pointsMat.uniforms.uClipEnabled.value = clipEnabled ? 1.0 : 0.0;
      pointsMat.uniforms.uClipZ.value = clipZ;
      pointsMat.uniforms.uHighlight.value = highlightAmount;
    }

    const isoScale = exciteScale * (1 + explodeAmount * 0.35);
    isoGroup.scale.setScalar(isoScale);
    const effIsoOpacity = curOpacity * isoOpacityMul;
    isoGroup.visible = showIsosurface && activeProfile.id !== 'LITE' && effIsoOpacity > 0.05;
    const worldCenterZ = (group.matrixWorld && group.matrixWorld.elements)
      ? group.matrixWorld.elements[14]
      : rootCenterZ;
    for (const m of isoMaterials) {
      m.uniforms.uOpacity.value = effIsoOpacity;
      m.uniforms.uClipEnabled.value = clipEnabled ? 1.0 : 0.0;
      m.uniforms.uClipWorldZ.value = worldCenterZ + clipZ;
    }
  }

  return {
    group,
    hitMesh,
    rebuild,
    update,
    setProfile(nextProfile, electronCount) {
      activeProfile = nextProfile || activeProfile;
      rebuild(activeOrbitalId, electronCount);
    },
    setOptions(opts = {}) {
      let needIsoRebuild = false;
      if (opts.showPhase !== undefined && opts.showPhase !== showPhase) {
        showPhase = Boolean(opts.showPhase);
        needIsoRebuild = true;
      }
      if (opts.showIsosurface !== undefined) showIsosurface = Boolean(opts.showIsosurface);
      if (opts.clipEnabled !== undefined) clipEnabled = Boolean(opts.clipEnabled);
      if (opts.clipZ !== undefined) clipZ = Number(opts.clipZ) || 0;
      if (opts.opacity !== undefined) curOpacity = Math.max(0.05, Math.min(1, opts.opacity));
      if (opts.pointsOpacityMul !== undefined) pointsOpacityMul = Math.max(0.05, Math.min(1, opts.pointsOpacityMul));
      if (opts.isoOpacityMul !== undefined) isoOpacityMul = Math.max(0.05, Math.min(1, opts.isoOpacityMul));
      if (opts.highlight !== undefined) highlightAmount = opts.highlight ? 1.0 : 0.0;
      if (opts.exciteScale !== undefined) exciteScale = Math.max(0.85, Math.min(1.5, opts.exciteScale));
      if (opts.explode !== undefined) explodeAmount = Math.max(0, Math.min(1, opts.explode));
      if (needIsoRebuild && pointsMesh) buildIsosurfaces(activeOrbitalId);
    },
    dispose() {
      clearPoints();
      clearIsosurfaces();
      hitGeo.dispose();
      hitMat.dispose();
    },
  };
}
