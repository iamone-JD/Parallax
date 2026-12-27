/**
 * Modelos PBR tridimensionales originales de infraestructura de red para Parallax XR:
 * - Banco de trabajo antiestático ESD con marco biselado de aluminio
 * - Switch Gigabit gestionado 1U de 8 puertos RJ45 con pines de cobre y LEDs individuales
 * - Estaciones de trabajo con chasis de aluminio, ventana de vidrio, PCB interior,
 *   monitor con pantalla de estado en vivo y puerto NIC RJ45 interactivo.
 * Construcción 100% procedural sin dependencias ni assets externos.
 */

function setShadow(mesh, cast = true, receive = true) {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function makePlateTexture(THREE, width, height, title, subtitle) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181e27';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#00e5ff';
  ctx.fillRect(0, 0, 6, height);
  ctx.fillStyle = '#e8edf2';
  ctx.font = `700 ${Math.round(height * 0.36)}px ui-monospace, monospace`;
  ctx.fillText(title, 16, Math.round(height * 0.46));
  ctx.fillStyle = '#8aa2b5';
  ctx.font = `600 ${Math.round(height * 0.25)}px ui-monospace, monospace`;
  ctx.fillText(subtitle, 16, Math.round(height * 0.80));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crea un puerto RJ45 tridimensional detallado con pines de cobre, LEDs Link/Act
 * y anillo discreto de proximidad para el sistema de snap.
 */
function buildRj45PortAssembly(THREE, mats, portId, portLabel) {
  const group = new THREE.Group();
  group.name = `port-${portId}`;
  group.userData = { partId: portId, portId };
  const disposables = [];

  // Marco EMI de acero cepillado
  const shieldGeo = new THREE.BoxGeometry(0.017, 0.0145, 0.005);
  const shield = new THREE.Mesh(shieldGeo, mats.brushedSteel);
  shield.userData = { partId: portId, portId };
  group.add(shield);
  disposables.push(shieldGeo);

  // Cavidad interna oscura del jack RJ45
  const cavGeo = new THREE.BoxGeometry(0.013, 0.0105, 0.006);
  const cavity = new THREE.Mesh(cavGeo, mats.darkCavity);
  cavity.position.z = 0.0005;
  cavity.userData = { partId: portId, portId };
  group.add(cavity);
  disposables.push(cavGeo);

  // 4 contactos dorados representativos (pines de cobre) visibles en el interior
  const pinGeo = new THREE.BoxGeometry(0.001, 0.0032, 0.003);
  disposables.push(pinGeo);
  for (let p = 0; p < 4; p++) {
    const pin = new THREE.Mesh(pinGeo, mats.copper);
    pin.position.set(-0.0033 + p * 0.0022, 0.0032, 0.0018);
    group.add(pin);
  }

  // LEDs individuales: izquierdo = LINK (verde), derecho = ACT (ámbar)
  const ledGeo = new THREE.BoxGeometry(0.0034, 0.0022, 0.0025);
  disposables.push(ledGeo);
  const linkLedMat = mats.createLedMaterial(0x16241d);
  const actLedMat = mats.createLedMaterial(0x261f14);
  disposables.push(linkLedMat, actLedMat);
  const linkLed = new THREE.Mesh(ledGeo, linkLedMat);
  linkLed.position.set(-0.0046, 0.0094, 0.002);
  const actLed = new THREE.Mesh(ledGeo, actLedMat);
  actLed.position.set(0.0046, 0.0094, 0.002);
  group.add(linkLed, actLed);

  // Anillo de proximidad para indicar puerto compatible (oculto en reposo)
  const ringGeo = new THREE.RingGeometry(0.0105, 0.0132, 24);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
  });
  const highlightRing = new THREE.Mesh(ringGeo, ringMat);
  highlightRing.position.z = 0.0036;
  highlightRing.visible = false;
  group.add(highlightRing);
  disposables.push(ringGeo, ringMat);

  // Punto exacto de anclaje del conector RJ45 (+Z es hacia afuera del panel)
  const snapAnchor = new THREE.Object3D();
  snapAnchor.position.set(0, 0, 0.003);
  group.add(snapAnchor);

  return {
    portId,
    label: portLabel,
    group,
    snapAnchor,
    highlightRing,
    updateLeds(portState, devicePowerOn, nowMs) {
      const linkOn = Boolean(devicePowerOn && portState && portState.linkUp);
      const actOn = Boolean(linkOn && portState && (nowMs - portState.activityAt) < 650);
      if (linkOn) {
        linkLedMat.color.setHex(0x34d399);
        linkLedMat.emissive.setHex(0x10b981);
        linkLedMat.emissiveIntensity = 1.45;
      } else if (devicePowerOn && portState && !portState.adminUp) {
        linkLedMat.color.setHex(0xef4444);
        linkLedMat.emissive.setHex(0x991b1b);
        linkLedMat.emissiveIntensity = 0.7;
      } else {
        linkLedMat.color.setHex(0x16241d);
        linkLedMat.emissive.setHex(0x000000);
        linkLedMat.emissiveIntensity = 0;
      }

      if (actOn) {
        const blink = Math.floor(nowMs / 90) % 2 === 0;
        actLedMat.color.setHex(blink ? 0xffc83d : 0x6b4f15);
        actLedMat.emissive.setHex(0xffb020);
        actLedMat.emissiveIntensity = blink ? 1.55 : 0.25;
      } else {
        actLedMat.color.setHex(0x261f14);
        actLedMat.emissive.setHex(0x000000);
        actLedMat.emissiveIntensity = 0;
      }
    },
    setHighlight(mode) {
      // mode: 'none' | 'compatible' | 'occupied' | 'selected'
      if (mode === 'none') {
        highlightRing.visible = false;
      } else if (mode === 'compatible') {
        highlightRing.visible = true;
        ringMat.color.setHex(0x00e5ff);
      } else if (mode === 'selected') {
        highlightRing.visible = true;
        ringMat.color.setHex(0x34d399);
      } else {
        highlightRing.visible = true;
        ringMat.color.setHex(0xf87171);
      }
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Banco de trabajo ESD antiestático de laboratorio (0.78 x 0.024 x 0.44 m).
 */
export function buildWorkbench3D(THREE, mats) {
  const group = new THREE.Group();
  group.name = 'ParallaxWorkbenchESD';
  const disposables = [];

  // Superficie superior ESD
  const topGeo = new THREE.BoxGeometry(0.78, 0.022, 0.44);
  const top = setShadow(new THREE.Mesh(topGeo, mats.workbenchSurface), false, true);
  top.position.set(0.18, 0.011, -0.02);
  group.add(top);
  disposables.push(topGeo);

  // Perfiles de aluminio anodizado perimetrales (bisel industrial)
  const trimFrontGeo = new THREE.BoxGeometry(0.79, 0.026, 0.008);
  const trimSideGeo = new THREE.BoxGeometry(0.008, 0.026, 0.448);
  disposables.push(trimFrontGeo, trimSideGeo);

  const tf = setShadow(new THREE.Mesh(trimFrontGeo, mats.industrialSteel), false, true);
  tf.position.set(0.18, 0.012, 0.202);
  const tb = setShadow(new THREE.Mesh(trimFrontGeo, mats.industrialSteel), false, true);
  tb.position.set(0.18, 0.012, -0.242);
  const tl = setShadow(new THREE.Mesh(trimSideGeo, mats.industrialSteel), false, true);
  tl.position.set(-0.212, 0.012, -0.02);
  const tr = setShadow(new THREE.Mesh(trimSideGeo, mats.industrialSteel), false, true);
  tr.position.set(0.572, 0.012, -0.02);
  group.add(tf, tb, tl, tr);

  return {
    group,
    surfaceY: 0.024,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Switch Gigabit gestionado 1U de 8 puertos RJ45 con sub-ensamblajes separados para Workbench:
 * - Chasis inferior y panel frontal con 8 puertos RJ45 anclados (`<id>.chassis`)
 * - Placa electrónica interna PCB + ASIC/disipador + módulos magnéticos (`<id>.pcb`)
 * - Tapa superior anodizada con ventilación y tornillos de esquina (`<id>.cover`, separable)
 */
export function buildSwitch3D(THREE, mats, device) {
  const group = new THREE.Group();
  group.name = `device-${device.id}`;
  group.userData = { deviceId: device.id, partId: device.id, kind: 'switch' };
  group.position.set(device.pos[0], device.pos[1], device.pos[2]);

  const disposables = [];
  const portAssemblies = new Map();
  const partMeshes = []; // { mesh, partId, origMat }

  // Material local de atenuación para aislamiento no destructivo (jamás muta materialLib)
  const dimMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.75,
    metalness: 0.1,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  });
  disposables.push(dimMat);

  const chassisId = `${device.id}.chassis`;
  const pcbId = `${device.id}.pcb`;
  const coverId = `${device.id}.cover`;

  const regMesh = (mesh, partId) => {
    mesh.userData = { ...(mesh.userData || {}), deviceId: device.id, partId };
    partMeshes.push({ mesh, partId, origMat: mesh.material });
    return mesh;
  };

  const chassisGroup = new THREE.Group();
  chassisGroup.name = chassisId;
  chassisGroup.userData = { deviceId: device.id, partId: chassisId };
  const pcbGroup = new THREE.Group();
  pcbGroup.name = pcbId;
  pcbGroup.userData = { deviceId: device.id, partId: pcbId };
  const coverGroup = new THREE.Group();
  coverGroup.name = coverId;
  coverGroup.userData = { deviceId: device.id, partId: coverId };
  const COVER_HOME_Y = 0.044;
  coverGroup.position.set(0, COVER_HOME_Y, 0);
  group.add(chassisGroup, pcbGroup, coverGroup);

  // Patas de goma anti-vibración
  const footGeo = new THREE.CylinderGeometry(0.009, 0.01, 0.004, 14);
  disposables.push(footGeo);
  for (const [fx, fz] of [[-0.125, -0.06], [0.125, -0.06], [-0.125, 0.06], [0.125, 0.06]]) {
    const foot = regMesh(new THREE.Mesh(footGeo, mats.rubber), chassisId);
    foot.position.set(fx, 0.002, fz);
    chassisGroup.add(foot);
  }

  // Bandeja inferior y paredes perimetrales del chasis (cavidad interior real para la PCB)
  const floorGeo = new THREE.BoxGeometry(0.29, 0.006, 0.165);
  const sideWallGeo = new THREE.BoxGeometry(0.006, 0.036, 0.165);
  const backWallGeo = new THREE.BoxGeometry(0.278, 0.036, 0.006);
  const faceGeo = new THREE.BoxGeometry(0.286, 0.040, 0.006);
  disposables.push(floorGeo, sideWallGeo, backWallGeo, faceGeo);

  const floorMesh = regMesh(setShadow(new THREE.Mesh(floorGeo, mats.anodizedAluminum), true, true), chassisId);
  floorMesh.position.y = 0.007;
  const leftWall = regMesh(setShadow(new THREE.Mesh(sideWallGeo, mats.anodizedAluminum), true, true), chassisId);
  leftWall.position.set(-0.142, 0.026, 0);
  const rightWall = regMesh(setShadow(new THREE.Mesh(sideWallGeo, mats.anodizedAluminum), true, true), chassisId);
  rightWall.position.set(0.142, 0.026, 0);
  const backWall = regMesh(setShadow(new THREE.Mesh(backWallGeo, mats.anodizedAluminum), true, true), chassisId);
  backWall.position.set(0, 0.026, -0.0795);
  const face = regMesh(setShadow(new THREE.Mesh(faceGeo, mats.industrialSteel), true, true), chassisId);
  face.position.set(0, 0.026, 0.081);
  chassisGroup.add(floorMesh, leftWall, rightWall, backWall, face);

  // Orejas de rack metálicas laterales + tornillos hexagonales
  const earGeo = new THREE.BoxGeometry(0.022, 0.042, 0.004);
  const boltGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 0.003, 6);
  disposables.push(earGeo, boltGeo);
  for (const side of [-1, 1]) {
    const ear = regMesh(setShadow(new THREE.Mesh(earGeo, mats.brushedSteel), true, true), chassisId);
    ear.position.set(side * 0.155, 0.026, 0.079);
    chassisGroup.add(ear);
    for (const by of [0.014, 0.038]) {
      const bolt = regMesh(new THREE.Mesh(boltGeo, mats.titanium), chassisId);
      bolt.rotation.x = Math.PI / 2;
      bolt.position.set(side * 0.157, by, 0.082);
      chassisGroup.add(bolt);
    }
  }

  // Placa identificativa serigrafiada en la izquierda del panel frontal
  const plateTex = makePlateTexture(THREE, 256, 72, device.label, 'GS-108M · 8P GbE');
  const plateGeo = new THREE.PlaneGeometry(0.078, 0.024);
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45, metalness: 0.15 });
  const plate = regMesh(new THREE.Mesh(plateGeo, plateMat), chassisId);
  plate.position.set(-0.098, 0.028, 0.0846);
  chassisGroup.add(plate);
  disposables.push(plateTex, plateGeo, plateMat);

  // LEDs de sistema (PWR y SYS)
  const sysLedGeo = new THREE.CylinderGeometry(0.0024, 0.0024, 0.003, 12);
  disposables.push(sysLedGeo);
  const pwrLedMat = mats.createLedMaterial(0x162226);
  const pwrLed = new THREE.Mesh(sysLedGeo, pwrLedMat);
  pwrLed.rotation.x = Math.PI / 2;
  pwrLed.position.set(-0.046, 0.032, 0.0845);
  const sysLedMat = mats.createLedMaterial(0x162226);
  const sysLed = new THREE.Mesh(sysLedGeo, sysLedMat);
  sysLed.rotation.x = Math.PI / 2;
  sysLed.position.set(-0.046, 0.020, 0.0845);
  chassisGroup.add(pwrLed, sysLed);
  disposables.push(pwrLedMat, sysLedMat);

  // 8 puertos RJ45 anclados al chasis (permanecen firmes aunque se levante la tapa)
  const startX = -0.022;
  const pitch = 0.021;
  device.portIds.forEach((pid, idx) => {
    const gap = idx >= 4 ? 0.009 : 0;
    const portAsm = buildRj45PortAssembly(THREE, mats, pid, `${device.label} · ETH${idx + 1}`);
    portAsm.group.position.set(startX + idx * pitch + gap, 0.022, 0.0845);
    chassisGroup.add(portAsm.group);
    portAssemblies.set(pid, portAsm);
  });

  // --- Sub-ensamblaje PCB interior (`sw1.pcb`, visible al separar la tapa) ---
  const pcbBoardGeo = new THREE.BoxGeometry(0.268, 0.003, 0.146);
  const asicGeo = new THREE.BoxGeometry(0.046, 0.012, 0.046);
  const finGeo = new THREE.BoxGeometry(0.044, 0.005, 0.003);
  const magGeo = new THREE.BoxGeometry(0.072, 0.009, 0.018);
  const capGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.014, 12);
  const psuGeo = new THREE.BoxGeometry(0.068, 0.016, 0.056);
  disposables.push(pcbBoardGeo, asicGeo, finGeo, magGeo, capGeo, psuGeo);

  const pcbBoard = regMesh(new THREE.Mesh(pcbBoardGeo, mats.pcb), pcbId);
  pcbBoard.position.set(0, 0.014, 0);
  pcbGroup.add(pcbBoard);

  // Disipador central del chip conmutador ASIC
  const asicSink = regMesh(new THREE.Mesh(asicGeo, mats.brushedSteel), pcbId);
  asicSink.position.set(0.022, 0.021, -0.005);
  pcbGroup.add(asicSink);
  for (let f = -2; f <= 2; f++) {
    const fin = regMesh(new THREE.Mesh(finGeo, mats.titanium), pcbId);
    fin.position.set(0.022, 0.029, -0.005 + f * 0.0085);
    pcbGroup.add(fin);
  }

  // Transformadores magnéticos detrás de los bloques de 4 puertos RJ45
  const mag1 = regMesh(new THREE.Mesh(magGeo, mats.technicalAbs), pcbId);
  mag1.position.set(0.010, 0.020, 0.050);
  const mag2 = regMesh(new THREE.Mesh(magGeo, mats.technicalAbs), pcbId);
  mag2.position.set(0.095, 0.020, 0.050);
  pcbGroup.add(mag1, mag2);

  // Etapa de alimentación interna y capacitores en el lado izquierdo
  const psuBlock = regMesh(new THREE.Mesh(psuGeo, mats.industrialSteel), pcbId);
  psuBlock.position.set(-0.088, 0.023, -0.024);
  pcbGroup.add(psuBlock);
  for (let c = 0; c < 4; c++) {
    const cap = regMesh(new THREE.Mesh(capGeo, mats.copper), pcbId);
    cap.position.set(-0.095 + c * 0.016, 0.022, 0.026);
    pcbGroup.add(cap);
  }

  // --- Sub-ensamblaje Tapa Superior desmontable (`sw1.cover`) ---
  const coverPlateGeo = new THREE.BoxGeometry(0.292, 0.005, 0.166);
  const coverLipGeo = new THREE.BoxGeometry(0.292, 0.008, 0.004);
  const ventGeo = new THREE.BoxGeometry(0.038, 0.002, 0.006);
  const coverScrewGeo = new THREE.CylinderGeometry(0.003, 0.003, 0.003, 6);
  disposables.push(coverPlateGeo, coverLipGeo, ventGeo, coverScrewGeo);

  const coverPlate = regMesh(setShadow(new THREE.Mesh(coverPlateGeo, mats.anodizedAluminum), true, true), coverId);
  coverPlate.position.set(0, 0.0025, 0);
  const coverLipBack = regMesh(new THREE.Mesh(coverLipGeo, mats.industrialSteel), coverId);
  coverLipBack.position.set(0, -0.002, -0.082);
  coverGroup.add(coverPlate, coverLipBack);

  for (let i = 0; i < 6; i++) {
    const vLeft = regMesh(new THREE.Mesh(ventGeo, mats.darkCavity), coverId);
    vLeft.position.set(-0.095, 0.0056, -0.045 + i * 0.016);
    const vRight = regMesh(new THREE.Mesh(ventGeo, mats.darkCavity), coverId);
    vRight.position.set(0.095, 0.0056, -0.045 + i * 0.016);
    coverGroup.add(vLeft, vRight);
  }
  for (const [sx, sz] of [[-0.135, -0.072], [0.135, -0.072], [-0.135, 0.072], [0.135, 0.072]]) {
    const scr = regMesh(new THREE.Mesh(coverScrewGeo, mats.titanium), coverId);
    scr.position.set(sx, 0.0058, sz);
    coverGroup.add(scr);
  }

  // Indicador sutil de selección del dispositivo
  const selSrcGeo = new THREE.BoxGeometry(0.296, 0.050, 0.171);
  const selGeo = new THREE.EdgesGeometry(selSrcGeo);
  selSrcGeo.dispose();
  const selMat = new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.85 });
  const selBox = new THREE.LineSegments(selGeo, selMat);
  selBox.position.y = 0.026;
  selBox.visible = false;
  group.add(selBox);
  disposables.push(selGeo, selMat);

  return {
    id: device.id,
    group,
    portAssemblies,
    coverHomeY: COVER_HOME_Y,
    setSelected(on) { selBox.visible = Boolean(on); },
    applyWorkbenchVisuals({ selectedPartId = null, isolatedIds = null, coverFactor = 0, coverInstalled = true } = {}) {
      const f = Math.max(0, Math.min(1, Number(coverFactor) || 0));
      coverGroup.visible = Boolean(coverInstalled);
      coverGroup.position.set(0, COVER_HOME_Y + f * 0.095, 0);

      for (const entry of partMeshes) {
        const keepFull = !isolatedIds || isolatedIds.has(entry.partId) || isolatedIds.has(device.id);
        entry.mesh.material = keepFull ? entry.origMat : dimMat;
      }
      for (const [pid, asm] of portAssemblies) {
        if (selectedPartId === pid) asm.setHighlight('selected');
        else asm.setHighlight('none');
      }
    },
    syncVisual(netState, nowMs) {
      const dev = netState.devices.get(device.id);
      if (!dev) return;
      if (dev.powerOn) {
        pwrLedMat.color.setHex(0x34d399);
        pwrLedMat.emissive.setHex(0x10b981);
        pwrLedMat.emissiveIntensity = 1.4;
        sysLedMat.color.setHex(0x00e5ff);
        sysLedMat.emissive.setHex(0x00b4d8);
        sysLedMat.emissiveIntensity = 1.1;
      } else {
        pwrLedMat.color.setHex(0x1a222b);
        pwrLedMat.emissive.setHex(0x000000);
        pwrLedMat.emissiveIntensity = 0;
        sysLedMat.color.setHex(0x1a222b);
        sysLedMat.emissive.setHex(0x000000);
        sysLedMat.emissiveIntensity = 0;
      }
      for (const [pid, asm] of portAssemblies) {
        asm.updateLeds(netState.ports.get(pid), dev.powerOn, nowMs);
      }
    },
    dispose() {
      for (const asm of portAssemblies.values()) asm.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Estación de trabajo de ingeniería: torre de aluminio anodizado + ventana de vidrio con PCB,
 * monitor técnico con CanvasTexture dinámica y puerto RJ45 frontal/lateral interactivo.
 */
export function buildWorkstation3D(THREE, mats, device, side = 'left') {
  const group = new THREE.Group();
  group.name = `device-${device.id}`;
  group.userData = { deviceId: device.id, partId: device.id, kind: 'workstation' };
  group.position.set(device.pos[0], device.pos[1], device.pos[2]);

  const disposables = [];
  const portAssemblies = new Map();
  const partMeshes = [];
  const dirSign = side === 'left' ? 1 : -1; // +1 apunta hacia el centro del banco desde la izquierda

  const dimMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.75,
    metalness: 0.1,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  });
  disposables.push(dimMat);

  const regMesh = (mesh) => {
    mesh.userData = { ...(mesh.userData || {}), deviceId: device.id, partId: device.id };
    partMeshes.push({ mesh, origMat: mesh.material });
    return mesh;
  };

  // Torre de ingeniería compacta (0.088 x 0.155 x 0.165 m)
  const towerX = -dirSign * 0.068;
  const towerGeo = new THREE.BoxGeometry(0.088, 0.155, 0.165);
  const tower = regMesh(setShadow(new THREE.Mesh(towerGeo, mats.anodizedAluminum), true, true));
  tower.position.set(towerX, 0.079, -0.02);
  group.add(tower);
  disposables.push(towerGeo);

  // Rejilla frontal de toma de aire en acero cepillado
  const grilleGeo = new THREE.BoxGeometry(0.072, 0.115, 0.005);
  const grille = regMesh(new THREE.Mesh(grilleGeo, mats.industrialSteel));
  grille.position.set(towerX, 0.076, 0.063);
  group.add(grille);
  disposables.push(grilleGeo);

  // Panel lateral de vidrio técnico hacia el centro revelando PCB interior
  const pcbGeo = new THREE.PlaneGeometry(0.115, 0.105);
  const pcb = regMesh(new THREE.Mesh(pcbGeo, mats.pcb));
  pcb.rotation.y = dirSign * (Math.PI / 2);
  pcb.position.set(towerX + dirSign * 0.041, 0.082, -0.025);
  group.add(pcb);

  const glassGeo = new THREE.BoxGeometry(0.004, 0.122, 0.128);
  const glassPane = regMesh(new THREE.Mesh(glassGeo, mats.glass));
  glassPane.position.set(towerX + dirSign * 0.0445, 0.082, -0.025);
  group.add(glassPane);
  disposables.push(pcbGeo, glassGeo);

  // Botón de encendido y LED PWR frontal
  const pwrLedGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.003, 16);
  const pwrLedMat = mats.createLedMaterial(0x1a222b);
  const pwrLed = new THREE.Mesh(pwrLedGeo, pwrLedMat);
  pwrLed.rotation.x = Math.PI / 2;
  pwrLed.position.set(towerX - dirSign * 0.022, 0.142, 0.0635);
  group.add(pwrLed);
  disposables.push(pwrLedGeo, pwrLedMat);

  // Módulo NIC frontal-inferior con puerto RJ45 accesible para cablear cómodamente
  const nicPlateGeo = new THREE.BoxGeometry(0.036, 0.028, 0.006);
  const nicPlate = regMesh(new THREE.Mesh(nicPlateGeo, mats.brushedSteel));
  nicPlate.position.set(towerX + dirSign * 0.016, 0.028, 0.0635);
  group.add(nicPlate);
  disposables.push(nicPlateGeo);

  const portId = device.portIds[0];
  const portAsm = buildRj45PortAssembly(THREE, mats, portId, `${device.label} · ETH0`);
  portAsm.group.position.set(towerX + dirSign * 0.016, 0.026, 0.066);
  group.add(portAsm.group);
  portAssemblies.set(portId, portAsm);

  // Monitor de laboratorio sobre base de aluminio cepillado
  const monX = dirSign * 0.046;
  const monZ = -0.01;
  const standBaseGeo = new THREE.BoxGeometry(0.072, 0.006, 0.058);
  const standNeckGeo = new THREE.BoxGeometry(0.018, 0.064, 0.012);
  const bezelGeo = new THREE.BoxGeometry(0.146, 0.096, 0.010);
  disposables.push(standBaseGeo, standNeckGeo, bezelGeo);

  const standBase = regMesh(setShadow(new THREE.Mesh(standBaseGeo, mats.brushedSteel), true, true));
  standBase.position.set(monX, 0.003, monZ);
  const standNeck = regMesh(setShadow(new THREE.Mesh(standNeckGeo, mats.industrialSteel), true, true));
  standNeck.position.set(monX, 0.036, monZ - 0.012);
  const bezel = regMesh(setShadow(new THREE.Mesh(bezelGeo, mats.technicalAbs), true, true));
  bezel.position.set(monX, 0.088, monZ);
  bezel.rotation.y = -dirSign * 0.18;
  group.add(standBase, standNeck, bezel);

  // Pantalla dinámica CanvasTexture (solo se redibuja si cambia estado)
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 256;
  screenCanvas.height = 160;
  const sctx = screenCanvas.getContext('2d');
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const screenGeo = new THREE.PlaneGeometry(0.136, 0.086);
  const screenMat = new THREE.MeshStandardMaterial({
    map: screenTex,
    emissiveMap: screenTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.45,
    roughness: 0.22,
    metalness: 0.05,
  });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.set(0, 0, 0.0056);
  bezel.add(screenMesh);
  disposables.push(screenTex, screenGeo, screenMat);

  let lastScreenKey = '';
  function redrawScreen(dev, port, pingText) {
    const key = `${dev.powerOn}|${dev.ip}|${dev.mask}|${port?.linkUp}|${port?.adminUp}|${pingText}`;
    if (key === lastScreenKey) return;
    lastScreenKey = key;

    if (!dev.powerOn) {
      sctx.fillStyle = '#070a0f';
      sctx.fillRect(0, 0, 256, 160);
      screenMat.emissiveIntensity = 0.0;
      screenTex.needsUpdate = true;
      return;
    }

    screenMat.emissiveIntensity = 0.42;
    sctx.fillStyle = '#0b1118';
    sctx.fillRect(0, 0, 256, 160);
    sctx.fillStyle = '#182330';
    sctx.fillRect(0, 0, 256, 26);
    sctx.fillStyle = '#00e5ff';
    sctx.font = '700 13px ui-monospace, monospace';
    sctx.fillText(`PARALLAX OS // ${dev.label}`, 10, 17);

    sctx.fillStyle = '#e8edf2';
    sctx.font = '600 13px ui-monospace, monospace';
    sctx.fillText(`IP:   ${dev.ip}`, 12, 52);
    sctx.fillStyle = '#94a3b8';
    sctx.fillText(`MASK: ${dev.mask}`, 12, 72);

    const linkOk = Boolean(port && port.linkUp);
    sctx.fillStyle = linkOk ? '#34d399' : '#ffb020';
    sctx.fillText(linkOk ? 'ETH0: LINK UP 1000Mb/s' : 'ETH0: NO CARRIER', 12, 100);

    sctx.fillStyle = '#cbd5e1';
    sctx.font = '600 11px ui-monospace, monospace';
    sctx.fillText(String(pingText || 'Listo para ping ICMP').slice(0, 32), 12, 134);
    screenTex.needsUpdate = true;
  }

  // Marco discreto de selección
  const selSrcGeo = new THREE.BoxGeometry(0.24, 0.165, 0.18);
  const selGeo = new THREE.EdgesGeometry(selSrcGeo);
  selSrcGeo.dispose();
  const selMat = new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.85 });
  const selBox = new THREE.LineSegments(selGeo, selMat);
  selBox.position.set(-dirSign * 0.01, 0.084, -0.01);
  selBox.visible = false;
  group.add(selBox);
  disposables.push(selGeo, selMat);

  return {
    id: device.id,
    group,
    portAssemblies,
    setSelected(on) { selBox.visible = Boolean(on); },
    applyWorkbenchVisuals({ selectedPartId = null, isolatedIds = null } = {}) {
      const keepFull = !isolatedIds || isolatedIds.has(device.id) || isolatedIds.has(portId);
      for (const entry of partMeshes) {
        entry.mesh.material = keepFull ? entry.origMat : dimMat;
      }
      if (selectedPartId === portId) portAsm.setHighlight('selected');
      else portAsm.setHighlight('none');
    },
    syncVisual(netState, nowMs, pingNote = '') {
      const dev = netState.devices.get(device.id);
      if (!dev) return;
      const port = netState.ports.get(portId);
      if (dev.powerOn) {
        pwrLedMat.color.setHex(0x00e5ff);
        pwrLedMat.emissive.setHex(0x00e5ff);
        pwrLedMat.emissiveIntensity = 1.3;
      } else {
        pwrLedMat.color.setHex(0x1a222b);
        pwrLedMat.emissive.setHex(0x000000);
        pwrLedMat.emissiveIntensity = 0;
      }
      portAsm.updateLeds(port, dev.powerOn, nowMs);
      redrawScreen(dev, port, pingNote);
    },
    dispose() {
      for (const asm of portAssemblies.values()) asm.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
