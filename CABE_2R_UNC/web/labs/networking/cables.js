/**
 * Sistema físico visual de cables Ethernet Cat6a con conectores RJ45 independientes,
 * curvatura natural CatmullRomCurve3 con caída sobre el banco de trabajo,
 * restricciones de longitud, snap inteligente a puertos compatibles y pulsos de tráfico.
 */

function buildRj45PlugMesh(THREE, mats, jacketMat, cableId, endKey) {
  const group = new THREE.Group();
  group.name = `plug-${cableId}-${endKey}`;
  group.userData = { cableId, endKey, isPlug: true };
  const disposables = [];

  // Cuerpo translúcido de policarbonato del conector RJ45 (+Z entra hacia el puerto)
  const headGeo = new THREE.BoxGeometry(0.0115, 0.009, 0.014);
  const head = new THREE.Mesh(headGeo, mats.acrylicClear);
  head.position.set(0, 0, 0.007);
  head.castShadow = true;
  head.userData = { cableId, endKey, isPlug: true };
  group.add(head);
  disposables.push(headGeo);

  // Láminas de cobre internas
  const bladeGeo = new THREE.BoxGeometry(0.008, 0.0018, 0.007);
  const blades = new THREE.Mesh(bladeGeo, mats.copper);
  blades.position.set(0, 0.0032, 0.0095);
  group.add(blades);
  disposables.push(bladeGeo);

  // Pestaña de retención superior
  const latchGeo = new THREE.BoxGeometry(0.0045, 0.0032, 0.011);
  const latch = new THREE.Mesh(latchGeo, mats.acrylicClear);
  latch.position.set(0, 0.006, 0.003);
  latch.rotation.x = 0.22;
  group.add(latch);
  disposables.push(latchGeo);

  // Capuchón de alivio de tensión en goma + collar del color del cable
  const bootGeo = new THREE.CylinderGeometry(0.0048, 0.0062, 0.018, 12);
  const boot = new THREE.Mesh(bootGeo, mats.rubber);
  boot.rotation.x = Math.PI / 2;
  boot.position.set(0, 0, -0.009);
  boot.castShadow = true;
  boot.userData = { cableId, endKey, isPlug: true };
  group.add(boot);
  disposables.push(bootGeo);

  const collarGeo = new THREE.CylinderGeometry(0.0052, 0.0052, 0.006, 12);
  const collar = new THREE.Mesh(collarGeo, jacketMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0, -0.019);
  group.add(collar);
  disposables.push(collarGeo);

  // Anillo indicador discreto al agarrar o seleccionar
  const grabRingGeo = new THREE.TorusGeometry(0.016, 0.0016, 8, 28);
  const grabRingMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.85 });
  const grabRing = new THREE.Mesh(grabRingGeo, grabRingMat);
  grabRing.rotation.x = Math.PI / 2;
  grabRing.visible = false;
  group.add(grabRing);
  disposables.push(grabRingGeo, grabRingMat);

  // Volumen de agarre cómodo para ratón, táctil y manos (invisible)
  const hitGeo = new THREE.SphereGeometry(0.025, 10, 10);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.userData = { cableId, endKey, isPlug: true };
  group.add(hitMesh);
  disposables.push(hitGeo, hitMat);

  return {
    group,
    hitMesh,
    grabRing,
    grabRingMat,
    setGrabState(mode) {
      // 'idle' | 'hover' | 'grab' | 'limit'
      if (mode === 'idle') {
        grabRing.visible = false;
      } else {
        grabRing.visible = true;
        grabRingMat.color.setHex(mode === 'limit' ? 0xffb020 : (mode === 'grab' ? 0x34d399 : 0x00e5ff));
      }
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Administra las instancias 3D de cables Cat6a, sus curvas físicas y los pulsos de paquetes.
 * Solo reconstruye la TubeGeometry cuando cambian los extremos (0 trabajo extra en reposo).
 */
export function createCableSystem3D(THREE, mats, profile, surfaceY = 0.024) {
  const group = new THREE.Group();
  group.name = 'ParallaxEthernetCables';
  const cableViews = new Map(); // cableId -> view
  const packetGroup = new THREE.Group();
  group.add(packetGroup);

  const packetGeo = new THREE.SphereGeometry(0.0085, 14, 14);
  const activePacketMesh = new THREE.Mesh(
    packetGeo,
    new THREE.MeshBasicMaterial({ color: 0x00e5ff }),
  );
  activePacketMesh.visible = false;
  packetGroup.add(activePacketMesh);

  let tubularSegs = profile.cableTubularSegments || 24;
  let radialSegs = profile.cableRadialSegments || 8;
  const tmpPosA = new THREE.Vector3();
  const tmpPosB = new THREE.Vector3();
  const tmpDirA = new THREE.Vector3();
  const tmpDirB = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

  function getPortWorldPose(portAsm, rootObj, outPos, outOutwardDir) {
    portAsm.snapAnchor.updateWorldMatrix(true, false);
    rootObj.updateWorldMatrix(true, false);
    const invRoot = rootObj.matrixWorld.clone().invert();
    const localMat = portAsm.snapAnchor.matrixWorld.clone().premultiply(invRoot);
    outPos.setFromMatrixPosition(localMat);
    tmpQuat.setFromRotationMatrix(localMat);
    outOutwardDir.set(0, 0, 1).applyQuaternion(tmpQuat).normalize();
  }

  function ensureCableView(cable) {
    if (cableViews.has(cable.id)) return cableViews.get(cable.id);
    const jacketMat = mats.createCableJacket(cable.colorHex);
    const plugA = buildRj45PlugMesh(THREE, mats, jacketMat, cable.id, 'endA');
    const plugB = buildRj45PlugMesh(THREE, mats, jacketMat, cable.id, 'endB');

    const tubeMesh = new THREE.Mesh(new THREE.BufferGeometry(), jacketMat);
    tubeMesh.castShadow = true;
    tubeMesh.receiveShadow = true;
    group.add(tubeMesh, plugA.group, plugB.group);

    const view = {
      id: cable.id,
      jacketMat,
      plugA,
      plugB,
      tubeMesh,
      curve: null,
      lastGeomKey: '',
      dispose() {
        group.remove(tubeMesh, plugA.group, plugB.group);
        tubeMesh.geometry.dispose();
        jacketMat.dispose();
        plugA.dispose();
        plugB.dispose();
      },
    };
    cableViews.set(cable.id, view);
    return view;
  }

  function orientPlug(plugGroup, pos, insertDir) {
    plugGroup.position.copy(pos);
    const lookTarget = pos.clone().add(insertDir);
    plugGroup.lookAt(lookTarget);
  }

  function syncAll(netState, portAssemblyMap, rootObj, dragPreview = null) {
    // Limpiar cables eliminados
    for (const [cid, view] of cableViews) {
      if (!netState.cables.has(cid)) {
        view.dispose();
        cableViews.delete(cid);
      }
    }

    for (const cable of netState.cables.values()) {
      const view = ensureCableView(cable);

      // Posición y dirección de salida del extremo A (soporta vista previa transitoria sin mutar netState)
      const prevA = dragPreview && dragPreview.cableId === cable.id && dragPreview.endKey === 'endA' ? dragPreview.pos : null;
      const pAsmA = !prevA && cable.endA.portId ? portAssemblyMap.get(cable.endA.portId) : null;
      if (pAsmA) {
        getPortWorldPose(pAsmA, rootObj, tmpPosA, tmpDirA);
        orientPlug(view.plugA.group, tmpPosA, tmpDirA.clone().negate());
      } else {
        const srcA = prevA || cable.endA.pos;
        tmpPosA.set(srcA[0], Math.max(surfaceY + 0.007, srcA[1]), srcA[2]);
        tmpDirA.set(0, 0, 1);
        orientPlug(view.plugA.group, tmpPosA, new THREE.Vector3(0, 0, -1));
      }

      // Posición y dirección de salida del extremo B (soporta vista previa transitoria sin mutar netState)
      const prevB = dragPreview && dragPreview.cableId === cable.id && dragPreview.endKey === 'endB' ? dragPreview.pos : null;
      const pAsmB = !prevB && cable.endB.portId ? portAssemblyMap.get(cable.endB.portId) : null;
      if (pAsmB) {
        getPortWorldPose(pAsmB, rootObj, tmpPosB, tmpDirB);
        orientPlug(view.plugB.group, tmpPosB, tmpDirB.clone().negate());
      } else {
        const srcB = prevB || cable.endB.pos;
        tmpPosB.set(srcB[0], Math.max(surfaceY + 0.007, srcB[1]), srcB[2]);
        tmpDirB.set(0, 0, 1);
        orientPlug(view.plugB.group, tmpPosB, new THREE.Vector3(0, 0, -1));
      }

      // Reconstruir geometría tubular SOLO si los extremos se movieron
      const key = `${tmpPosA.x.toFixed(4)},${tmpPosA.y.toFixed(4)},${tmpPosA.z.toFixed(4)}|${tmpPosB.x.toFixed(4)},${tmpPosB.y.toFixed(4)},${tmpPosB.z.toFixed(4)}|${tubularSegs}`;
      if (key === view.lastGeomKey) continue;
      view.lastGeomKey = key;

      const bootA = tmpPosA.clone().addScaledVector(tmpDirA, 0.022);
      const bootB = tmpPosB.clone().addScaledVector(tmpDirB, 0.022);
      const outA = tmpPosA.clone().addScaledVector(tmpDirA, 0.052);
      const outB = tmpPosB.clone().addScaledVector(tmpDirB, 0.052);

      const dist = bootA.distanceTo(bootB);
      const slack = Math.max(0.015, Math.min(0.11, (cable.maxLengthM - dist) * 0.24));
      const mid = bootA.clone().lerp(bootB, 0.5);
      // Holgura natural hacia adelante sobre el banco ESD
      mid.z += slack * 0.65;
      mid.y = Math.max(surfaceY + 0.0045, Math.min(bootA.y, bootB.y) - slack * 0.35);

      const ctrl1 = outA.clone().lerp(mid, 0.55);
      ctrl1.y = Math.max(surfaceY + 0.0045, ctrl1.y);
      const ctrl2 = outB.clone().lerp(mid, 0.55);
      ctrl2.y = Math.max(surfaceY + 0.0045, ctrl2.y);

      const curve = new THREE.CatmullRomCurve3([bootA, outA, ctrl1, mid, ctrl2, outB, bootB]);
      view.curve = curve;

      const oldGeo = view.tubeMesh.geometry;
      view.tubeMesh.geometry = new THREE.TubeGeometry(curve, tubularSegs, 0.0033, radialSegs, false);
      oldGeo.dispose();
    }
  }

  function getInteractivePlugs() {
    const out = [];
    for (const view of cableViews.values()) {
      out.push(view.plugA.hitMesh, view.plugB.hitMesh);
    }
    return out;
  }

  function setPlugHighlight(cableId, endKey, mode) {
    for (const view of cableViews.values()) {
      view.plugA.setGrabState('idle');
      view.plugB.setGrabState('idle');
    }
    if (!cableId || !endKey) return;
    const view = cableViews.get(cableId);
    if (!view) return;
    (endKey === 'endA' ? view.plugA : view.plugB).setGrabState(mode);
  }

  function renderPacketOnCable(cableId, fromEnd, progress01, colorHex) {
    const view = cableViews.get(cableId);
    if (!view || !view.curve) {
      activePacketMesh.visible = false;
      return;
    }
    const u = fromEnd === 'endA' ? progress01 : (1 - progress01);
    const pt = view.curve.getPoint(Math.max(0, Math.min(1, u)));
    activePacketMesh.position.copy(pt);
    activePacketMesh.material.color.setHex(colorHex || 0x00e5ff);
    activePacketMesh.visible = true;
  }

  function hidePacket() {
    activePacketMesh.visible = false;
  }

  function applyProfile(nextProfile) {
    tubularSegs = nextProfile.cableTubularSegments || 24;
    radialSegs = nextProfile.cableRadialSegments || 8;
    for (const view of cableViews.values()) view.lastGeomKey = '';
  }

  return {
    group,
    syncAll,
    getInteractivePlugs,
    setPlugHighlight,
    renderPacketOnCable,
    hidePacket,
    applyProfile,
    dispose() {
      for (const view of cableViews.values()) view.dispose();
      cableViews.clear();
      packetGeo.dispose();
      activePacketMesh.material.dispose();
    },
  };
}
