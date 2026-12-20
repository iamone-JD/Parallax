/**
 * Núcleo atómico 3D PBR con renderizado InstancedMesh (2 draw calls totales: protones y neutrones),
 * diferenciación visual/material clara, detección de proximidad/selección y soporte continuo
 * para Atomic Disassembly (vista explosionada didáctica de inspección).
 */

export function createNucleus3D(THREE) {
  const group = new THREE.Group();
  group.name = 'AtomicNucleus3D';

  const nucleonGeo = new THREE.SphereGeometry(0.0105, 18, 18);

  // Protones (+): cobre-carmesí metálico técnico con brillo interno controlado
  const protonMat = new THREE.MeshStandardMaterial({
    color: 0xd94b3d,
    emissive: 0x5c1810,
    emissiveIntensity: 0.42,
    metalness: 0.36,
    roughness: 0.34,
    transparent: true,
    opacity: 1.0,
  });

  // Neutrones (0): acero-titanio azulado mate distinguible sin depender solo de neón
  const neutronMat = new THREE.MeshStandardMaterial({
    color: 0x5a89b5,
    emissive: 0x102840,
    emissiveIntensity: 0.32,
    metalness: 0.48,
    roughness: 0.38,
    transparent: true,
    opacity: 1.0,
  });

  // Halo sutil de foco al inspeccionar o aislar el núcleo
  const haloGeo = new THREE.RingGeometry(0.036, 0.041, 36);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const haloRing = new THREE.Mesh(haloGeo, haloMat);
  haloRing.rotation.x = Math.PI / 2;
  group.add(haloRing);

  // Esfera invisible de raycasting para detectar acercamiento/clic en la región nuclear
  const hitGeo = new THREE.SphereGeometry(0.044, 12, 12);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.userData = { region: 'nucleus' };
  group.add(hitMesh);

  let protonMesh = null;
  let neutronMesh = null;
  let protonBase = [];
  let neutronBase = [];
  let protonExploded = [];
  let neutronExploded = [];

  const dummy = new THREE.Object3D();
  let curOpacity = 1.0;
  let highlightAmount = 0.0;

  function clearMeshes() {
    if (protonMesh) {
      group.remove(protonMesh);
      if (protonMesh.dispose) protonMesh.dispose();
      protonMesh = null;
    }
    if (neutronMesh) {
      group.remove(neutronMesh);
      if (neutronMesh.dispose) neutronMesh.dispose();
      neutronMesh = null;
    }
  }

  function rebuild(protonCount, neutronCount) {
    clearMeshes();
    const pCount = Math.max(1, protonCount);
    const nCount = Math.max(0, neutronCount);
    const total = pCount + nCount;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    protonBase = [];
    neutronBase = [];
    protonExploded = [];
    neutronExploded = [];

    // Distribuir nucleones en esfera de Fibonacci compacta intercalando protones y neutrones
    const slots = [];
    const baseRadius = total === 1 ? 0 : 0.0115 * Math.cbrt(total);
    for (let i = 0; i < total; i++) {
      const y = total === 1 ? 0 : 1 - (i / Math.max(1, total - 1)) * 2;
      const radial = Math.sqrt(Math.max(0, 1 - y * y));
      const th = goldenAngle * i;
      const shellFactor = total <= 4 ? 0.85 : (0.58 + 0.42 * ((i % 3) / 2));
      const r = baseRadius * shellFactor;
      const pos = new THREE.Vector3(Math.cos(th) * radial * r, y * r, Math.sin(th) * radial * r);
      slots.push(pos);
    }

    let pRem = pCount;
    let nRem = nCount;
    for (let i = 0; i < total; i++) {
      const chooseProton = nRem === 0 || (pRem > 0 && (i % 2 === 0 || pRem > nRem));
      const basePos = slots[i];
      const dir = basePos.lengthSq() > 1e-8 ? basePos.clone().normalize() : new THREE.Vector3(0, 1, 0);
      // En vista explosionada didáctica: separar protones y neutrones ordenadamente para conteo visual
      if (chooseProton) {
        pRem--;
        const idx = protonBase.length;
        const expPos = basePos.clone().addScaledVector(dir, 0.022 + (idx % 4) * 0.005);
        expPos.y += 0.014;
        protonBase.push(basePos);
        protonExploded.push(expPos);
      } else {
        nRem--;
        const idx = neutronBase.length;
        const expPos = basePos.clone().addScaledVector(dir, 0.022 + (idx % 4) * 0.005);
        expPos.y -= 0.014;
        neutronBase.push(basePos);
        neutronExploded.push(expPos);
      }
    }

    protonMesh = new THREE.InstancedMesh(nucleonGeo, protonMat, protonBase.length);
    protonMesh.userData = { region: 'nucleus', particle: 'proton' };
    group.add(protonMesh);

    if (neutronBase.length > 0) {
      neutronMesh = new THREE.InstancedMesh(nucleonGeo, neutronMat, neutronBase.length);
      neutronMesh.userData = { region: 'nucleus', particle: 'neutron' };
      group.add(neutronMesh);
    }

    update(0, 0);
  }

  function update(elapsed, explode01 = 0) {
    const e = Math.max(0, Math.min(1, explode01));
    const jitter = 0.00075 * (1 - e * 0.5);
    const scale = 1 - e * 0.14;

    if (protonMesh) {
      for (let i = 0; i < protonBase.length; i++) {
        const a = protonBase[i];
        const b = protonExploded[i];
        dummy.position.set(
          a.x + (b.x - a.x) * e + Math.sin(elapsed * 4.6 + i * 1.3) * jitter,
          a.y + (b.y - a.y) * e + Math.cos(elapsed * 4.1 + i * 1.1) * jitter,
          a.z + (b.z - a.z) * e + Math.sin(elapsed * 5.0 + i * 0.9) * jitter,
        );
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        protonMesh.setMatrixAt(i, dummy.matrix);
      }
      protonMesh.instanceMatrix.needsUpdate = true;
    }

    if (neutronMesh) {
      for (let i = 0; i < neutronBase.length; i++) {
        const a = neutronBase[i];
        const b = neutronExploded[i];
        dummy.position.set(
          a.x + (b.x - a.x) * e + Math.cos(elapsed * 4.3 + i * 1.5) * jitter,
          a.y + (b.y - a.y) * e + Math.sin(elapsed * 4.8 + i * 0.8) * jitter,
          a.z + (b.z - a.z) * e + Math.cos(elapsed * 4.5 + i * 1.2) * jitter,
        );
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        neutronMesh.setMatrixAt(i, dummy.matrix);
      }
      neutronMesh.instanceMatrix.needsUpdate = true;
    }

    haloRing.rotation.z = elapsed * 0.65;
    const targetHaloScale = 1 + e * 0.85;
    haloRing.scale.setScalar(targetHaloScale);
    haloMat.opacity = highlightAmount * 0.65 * curOpacity;
  }

  function setOpacity(alpha) {
    curOpacity = Math.max(0.08, Math.min(1, alpha));
    protonMat.opacity = curOpacity;
    neutronMat.opacity = curOpacity;
    protonMat.depthWrite = curOpacity > 0.6;
    neutronMat.depthWrite = curOpacity > 0.6;
  }

  function setHighlight(on) {
    highlightAmount = on ? 1.0 : 0.0;
    protonMat.emissiveIntensity = on ? 0.72 : 0.42;
    neutronMat.emissiveIntensity = on ? 0.58 : 0.32;
  }

  return {
    group,
    hitMesh,
    rebuild,
    update,
    setOpacity,
    setHighlight,
    dispose() {
      clearMeshes();
      nucleonGeo.dispose();
      protonMat.dispose();
      neutronMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      hitGeo.dispose();
      hitMat.dispose();
    },
  };
}
