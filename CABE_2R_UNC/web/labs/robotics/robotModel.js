/**
 * Modelo mecánico tridimensional PBR del manipulador industrial 2R para Parallax XR (Fase 4):
 * - Base metálica atornillada con encoder graduado, carcasa de servo y eje motriz.
 * - Eslabones mecanizados CNC (L1 y L2) con bridas, tornillería hexagonal y ducto de cableado,
 *   respetando exactamente las longitudes L1 y L2 configuradas (cm -> m).
 * - Articulaciones rotacionales J1 y J2 con pistas de rodamiento, anillo de cobre y encoders.
 * - Efector final configurable: Pinza paralela industrial de 2 dedos o Punta trazadora CNC.
 * - Vista explosionada continua (didáctica), brazo fantasma, vector de velocidad lineal 3D,
 *   piezas virtuales Pick & Place y obstáculo de seguridad.
 */

import { createMaterialLibrary } from '../../engine/materials.js';
import { getProfileConfig } from '../../engine/performance.js';

const CM = 0.01;

export const ROBOT_PART_SPECS = {
  base: {
    id: 'robot.base',
    title: 'Base Pedestal & Servo J1',
    desc: 'Brida de acero cepillado con 6 pernos hexagonales, carcasa de actuador y dial de encoder óptico.',
  },
  joint1: {
    id: 'robot.joint1',
    title: 'Articulación Rotacional J1 (θ₁)',
    desc: 'Eje vertical en el origen (0,0) con rodamiento axial, pista de cobre y límites configurables.',
  },
  j1_cover: {
    id: 'robot.j1_cover',
    title: 'Carcasa Encoder J1',
    desc: 'Tapa graduada desmontable del encoder óptico θ₁ (pausa trayectorias antes de desmontar).',
  },
  link1: {
    id: 'robot.link1',
    title: 'Eslabón Mecanizado L₁',
    desc: 'Viga CNC de aluminio anodizado con nervadura lateral, bridas de acero y canalización de cable.',
  },
  joint2: {
    id: 'robot.joint2',
    title: 'Articulación de Codo J2 (θ₂)',
    desc: 'Reductor armónico compacto con rodamiento y encoder de posición relativa θ₂.',
  },
  j2_cover: {
    id: 'robot.j2_cover',
    title: 'Carcasa Encoder J2',
    desc: 'Tapa graduada desmontable del encoder óptico θ₂ (no altera la cinemática ni los pivotes).',
  },
  link2: {
    id: 'robot.link2',
    title: 'Eslabón Distal L₂',
    desc: 'Brazo mecanizado de baja inercia con refuerzo superior y acoplamiento de muñeca.',
  },
  gripper: {
    id: 'robot.gripper',
    title: 'Efector Final (Pinza / Punta)',
    desc: 'Actuador paralelo de 2 dedos con almohadillas de goma o punta trazadora CNC de precisión.',
  },
};
ROBOT_PART_SPECS['robot.base'] = ROBOT_PART_SPECS.base;
ROBOT_PART_SPECS['robot.joint1'] = ROBOT_PART_SPECS.joint1;
ROBOT_PART_SPECS['robot.j1_cover'] = ROBOT_PART_SPECS.j1_cover;
ROBOT_PART_SPECS['robot.link1'] = ROBOT_PART_SPECS.link1;
ROBOT_PART_SPECS['robot.joint2'] = ROBOT_PART_SPECS.joint2;
ROBOT_PART_SPECS['robot.j2_cover'] = ROBOT_PART_SPECS.j2_cover;
ROBOT_PART_SPECS['robot.link2'] = ROBOT_PART_SPECS.link2;
ROBOT_PART_SPECS['robot.gripper'] = ROBOT_PART_SPECS.gripper;

function makeShadow(mesh, cast = true, receive = true) {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function makeEncoderDialTexture(THREE, labelText) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#18202a';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#7b93a8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(128, 128, 110, 0, Math.PI * 2);
  ctx.stroke();

  // Marcas angulares cada 15° (más largas cada 45°)
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const major = deg % 45 === 0;
    const r0 = major ? 84 : 96;
    const r1 = 110;
    ctx.strokeStyle = deg === 0 ? '#00e5ff' : (major ? '#e8edf2' : '#597086');
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(rad) * r0, 128 + Math.sin(rad) * r0);
    ctx.lineTo(128 + Math.cos(rad) * r1, 128 + Math.sin(rad) * r1);
    ctx.stroke();
  }

  ctx.fillStyle = '#00e5ff';
  ctx.font = '700 22px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(labelText, 128, 136);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function tagPart(obj, partId) {
  obj.userData = { ...(obj.userData || {}), partId };
  return obj;
}

export function createIndustrialRobot2R(THREE, engineCtx = {}) {
  const root = new THREE.Group();
  root.name = 'ParallaxIndustrialRobot2R';

  let activeProfile = engineCtx.profile || getProfileConfig('BALANCED');
  let ownMats = null;
  let mats = engineCtx.mats || null;
  if (!mats) {
    ownMats = createMaterialLibrary(THREE, activeProfile);
    mats = ownMats;
  }

  const disposables = [];
  const reg = (d) => {
    disposables.push(d);
    return d;
  };

  // Materiales específicos propios (se liberan en dispose() sin ensuciar materialLib)
  const accentL1Mat = reg(new THREE.MeshStandardMaterial({
    color: 0x0ea5a0,
    emissive: 0x053a38,
    emissiveIntensity: 0.22,
    metalness: 0.65,
    roughness: 0.32,
  }));
  const accentL2Mat = reg(new THREE.MeshStandardMaterial({
    color: 0xe26a2c,
    emissive: 0x4d1d06,
    emissiveIntensity: 0.22,
    metalness: 0.58,
    roughness: 0.34,
  }));
  const statusRingMat = reg(new THREE.MeshStandardMaterial({
    color: 0x00e5ff,
    emissive: 0x00e5ff,
    emissiveIntensity: 1.1,
    roughness: 0.22,
    metalness: 0.1,
  }));
  const ghostMat1 = reg(new THREE.MeshStandardMaterial({
    color: 0x0fc7a3,
    emissive: 0x064c42,
    emissiveIntensity: 0.25,
    metalness: 0.3,
    roughness: 0.35,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  }));
  const ghostMat2 = reg(new THREE.MeshStandardMaterial({
    color: 0xff6a1a,
    emissive: 0x6b2505,
    emissiveIntensity: 0.25,
    metalness: 0.3,
    roughness: 0.35,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  }));
  const ghostJointMat = reg(new THREE.MeshStandardMaterial({
    color: 0x6ba7c4,
    metalness: 0.45,
    roughness: 0.32,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  }));

  const dialTex1 = reg(makeEncoderDialTexture(THREE, 'J1 · ENC'));
  const dialTex2 = reg(makeEncoderDialTexture(THREE, 'J2 · ENC'));
  const dialMat1 = reg(new THREE.MeshStandardMaterial({ map: dialTex1, roughness: 0.42, metalness: 0.25 }));
  const dialMat2 = reg(new THREE.MeshStandardMaterial({ map: dialTex2, roughness: 0.42, metalness: 0.25 }));

  // Material local de atenuación para aislamiento no destructivo del Workbench (nunca muta materialLib)
  const dimMat = reg(new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.75,
    metalness: 0.12,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  }));

  const trackedMeshes = []; // { mesh, partId, getOrigMat }
  const trackMesh = (mesh, partId, getOrigMat) => {
    tagPart(mesh, partId);
    trackedMeshes.push({ mesh, partId, getOrigMat });
    return mesh;
  };

  // =========================================================================
  // 1. BASE PEDESTAL INDUSTRIAL EN EL ORIGEN (0, 0)
  // =========================================================================
  const baseGroup = new THREE.Group();
  root.add(baseGroup);

  const flangeGeo = reg(new THREE.CylinderGeometry(0.050, 0.054, 0.010, 32));
  const flange = trackMesh(makeShadow(new THREE.Mesh(flangeGeo, mats.brushedSteel)), 'robot.base', () => mats.brushedSteel);
  flange.position.y = 0.017;
  baseGroup.add(flange);

  const boltGeo = reg(new THREE.CylinderGeometry(0.0032, 0.0032, 0.005, 6));
  const baseBolts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bolt = trackMesh(new THREE.Mesh(boltGeo, mats.titanium), 'robot.base', () => mats.titanium);
    bolt.position.set(Math.cos(a) * 0.043, 0.023, Math.sin(a) * 0.043);
    baseGroup.add(bolt);
    baseBolts.push(bolt);
  }

  const motorDrumGeo = reg(new THREE.CylinderGeometry(0.036, 0.040, 0.026, 28));
  const motorDrum = trackMesh(makeShadow(new THREE.Mesh(motorDrumGeo, mats.anodizedAluminum)), 'robot.base', () => mats.anodizedAluminum);
  motorDrum.position.y = 0.035;
  baseGroup.add(motorDrum);

  // Anillo LED de estado del robot alrededor de la base
  const ledRingGeo = reg(new THREE.TorusGeometry(0.0375, 0.0022, 10, 36));
  const ledRing = new THREE.Mesh(ledRingGeo, statusRingMat);
  ledRing.rotation.x = Math.PI / 2;
  ledRing.position.y = 0.046;
  baseGroup.add(ledRing);

  // Eje central de acero (visible claramente al abrir la vista explosionada)
  const shaftGeo = reg(new THREE.CylinderGeometry(0.009, 0.009, 0.068, 20));
  const mainShaft = trackMesh(makeShadow(new THREE.Mesh(shaftGeo, mats.brushedSteel)), 'robot.joint1', () => mats.brushedSteel);
  mainShaft.position.y = 0.052;
  baseGroup.add(mainShaft);

  // Rodamiento de hombro (se separa en vista explosionada sobre su eje local)
  const bearingGeo = reg(new THREE.TorusGeometry(0.024, 0.0042, 12, 28));
  const j1Bearing = trackMesh(new THREE.Mesh(bearingGeo, mats.copper), 'robot.joint1', () => mats.copper);
  j1Bearing.rotation.x = Math.PI / 2;
  j1Bearing.position.y = 0.050;
  baseGroup.add(j1Bearing);

  // =========================================================================
  // 2. BRAZO SÓLIDO INDUSTRIAL (J1 -> L1 -> J2 -> L2 -> EFECTOR FINAL)
  //    Los pivotes matemáticos (link1Pivot, elbowPivot, tipGroup) JAMÁS cambian
  //    su pose durante la inspección visual: todo desplazamiento se aplica a
  //    hijos de representación (*VisualGroup) calculados desde `home`.
  // =========================================================================
  const solidRoot = new THREE.Group();
  root.add(solidRoot);

  const link1Pivot = new THREE.Group();
  link1Pivot.position.set(0, 0.062, 0);
  solidRoot.add(link1Pivot);

  // Hijo visual de articulación J1 + tapa encoder desmontable (`robot.j1_cover`)
  const j1VisualGroup = new THREE.Group();
  j1VisualGroup.name = 'robot.joint1.visual';
  link1Pivot.add(j1VisualGroup);

  const j1HousingGeo = reg(new THREE.CylinderGeometry(0.027, 0.028, 0.030, 28));
  const j1Housing = trackMesh(makeShadow(new THREE.Mesh(j1HousingGeo, mats.industrialSteel)), 'robot.joint1', () => mats.industrialSteel);
  j1VisualGroup.add(j1Housing);

  const j1CoverGroup = new THREE.Group();
  j1CoverGroup.name = 'robot.j1_cover';
  j1CoverGroup.position.set(0, 0.0165, 0);
  j1VisualGroup.add(j1CoverGroup);

  const dialGeo = reg(new THREE.CylinderGeometry(0.021, 0.021, 0.003, 28));
  const j1Dial = trackMesh(new THREE.Mesh(dialGeo, dialMat1), 'robot.j1_cover', () => dialMat1);
  j1CoverGroup.add(j1Dial);

  // Hijo visual del Eslabón 1 (desplazable en inspección sin mover elbowPivot)
  const l1VisualGroup = new THREE.Group();
  l1VisualGroup.name = 'robot.link1.visual';
  link1Pivot.add(l1VisualGroup);

  const link1BeamGroup = new THREE.Group();
  l1VisualGroup.add(link1BeamGroup);

  const beamCoreGeo = reg(new THREE.BoxGeometry(1, 0.018, 0.024));
  const beamFlangeGeo = reg(new THREE.BoxGeometry(1, 0.004, 0.030));
  const beamStripeGeo = reg(new THREE.BoxGeometry(1, 0.006, 0.026));
  const conduitGeo = reg(new THREE.CylinderGeometry(0.0036, 0.0036, 1, 10));

  const l1Core = trackMesh(makeShadow(new THREE.Mesh(beamCoreGeo, mats.anodizedAluminum)), 'robot.link1', () => mats.anodizedAluminum);
  const l1Top = trackMesh(makeShadow(new THREE.Mesh(beamFlangeGeo, mats.brushedSteel)), 'robot.link1', () => mats.brushedSteel);
  l1Top.position.y = 0.011;
  const l1Bot = trackMesh(makeShadow(new THREE.Mesh(beamFlangeGeo, mats.industrialSteel)), 'robot.link1', () => mats.industrialSteel);
  l1Bot.position.y = -0.011;
  const l1Stripe = trackMesh(new THREE.Mesh(beamStripeGeo, accentL1Mat), 'robot.link1', () => accentL1Mat);
  const l1Conduit = trackMesh(new THREE.Mesh(conduitGeo, mats.rubber), 'robot.link1', () => mats.rubber);
  l1Conduit.rotation.z = Math.PI / 2;
  l1Conduit.position.set(0, 0.016, -0.011);
  link1BeamGroup.add(l1Core, l1Top, l1Bot, l1Stripe, l1Conduit);

  // Pivote matemático del Codo J2 (SIEMPRE fijo en x = L1 * CM, y = 0.034, z = 0)
  const elbowPivot = new THREE.Group();
  elbowPivot.position.set(20 * CM, 0.034, 0);
  link1Pivot.add(elbowPivot);

  const j2VisualGroup = new THREE.Group();
  j2VisualGroup.name = 'robot.joint2.visual';
  elbowPivot.add(j2VisualGroup);

  const j2ShaftGeo = reg(new THREE.CylinderGeometry(0.0075, 0.0075, 0.044, 18));
  const j2Shaft = trackMesh(makeShadow(new THREE.Mesh(j2ShaftGeo, mats.brushedSteel)), 'robot.joint2', () => mats.brushedSteel);
  j2Shaft.position.y = -0.014;
  j2VisualGroup.add(j2Shaft);

  const j2Bearing = trackMesh(new THREE.Mesh(bearingGeo, mats.copper), 'robot.joint2', () => mats.copper);
  j2Bearing.rotation.x = Math.PI / 2;
  j2Bearing.scale.setScalar(0.84);
  j2Bearing.position.y = -0.014;
  j2VisualGroup.add(j2Bearing);

  const j2HousingGeo = reg(new THREE.CylinderGeometry(0.023, 0.024, 0.028, 28));
  const j2Housing = trackMesh(makeShadow(new THREE.Mesh(j2HousingGeo, mats.anodizedAluminum)), 'robot.joint2', () => mats.anodizedAluminum);
  j2VisualGroup.add(j2Housing);

  const j2CoverGroup = new THREE.Group();
  j2CoverGroup.name = 'robot.j2_cover';
  j2CoverGroup.position.set(0, 0.0155, 0);
  j2VisualGroup.add(j2CoverGroup);

  const j2Dial = trackMesh(new THREE.Mesh(dialGeo, dialMat2), 'robot.j2_cover', () => dialMat2);
  j2Dial.scale.setScalar(0.84);
  j2CoverGroup.add(j2Dial);

  // Hijo visual del Eslabón 2 (desplazable en inspección sin mover tipGroup)
  const l2VisualGroup = new THREE.Group();
  l2VisualGroup.name = 'robot.link2.visual';
  elbowPivot.add(l2VisualGroup);

  const link2BeamGroup = new THREE.Group();
  l2VisualGroup.add(link2BeamGroup);

  const l2Core = trackMesh(makeShadow(new THREE.Mesh(beamCoreGeo, mats.industrialSteel)), 'robot.link2', () => mats.industrialSteel);
  const l2Top = trackMesh(makeShadow(new THREE.Mesh(beamFlangeGeo, mats.brushedSteel)), 'robot.link2', () => mats.brushedSteel);
  l2Top.position.y = 0.010;
  const l2Stripe = trackMesh(new THREE.Mesh(beamStripeGeo, accentL2Mat), 'robot.link2', () => accentL2Mat);
  const l2Conduit = trackMesh(new THREE.Mesh(conduitGeo, mats.rubber), 'robot.link2', () => mats.rubber);
  l2Conduit.rotation.z = Math.PI / 2;
  l2Conduit.position.set(0, 0.015, 0.010);
  link2BeamGroup.add(l2Core, l2Top, l2Stripe, l2Conduit);

  // =========================================================================
  // 3. EFECTOR FINAL CONFIGURABLE (PINZA PARALELA 2 DEDOS / PUNTA CNC)
  //    Marco matemático tipGroup SIEMPRE en x = L2 * CM, y = 0, z = 0
  // =========================================================================
  const tipGroup = new THREE.Group();
  tipGroup.position.set(20 * CM, 0, 0);
  elbowPivot.add(tipGroup);

  const gripperVisualGroup = new THREE.Group();
  gripperVisualGroup.name = 'robot.gripper.visual';
  tipGroup.add(gripperVisualGroup);

  const wristCollarGeo = reg(new THREE.CylinderGeometry(0.015, 0.016, 0.024, 24));
  const wristCollar = trackMesh(makeShadow(new THREE.Mesh(wristCollarGeo, mats.brushedSteel)), 'robot.gripper', () => mats.brushedSteel);
  gripperVisualGroup.add(wristCollar);

  // Sub-ensamblaje Pinza Paralela Industrial
  const gripperGroup = new THREE.Group();
  gripperGroup.position.y = -0.026;
  gripperVisualGroup.add(gripperGroup);

  const gripBodyGeo = reg(new THREE.BoxGeometry(0.022, 0.016, 0.038));
  const gripBody = trackMesh(makeShadow(new THREE.Mesh(gripBodyGeo, mats.anodizedAluminum)), 'robot.gripper', () => mats.anodizedAluminum);
  gripperGroup.add(gripBody);

  const railGeo = reg(new THREE.CylinderGeometry(0.0024, 0.0024, 0.036, 10));
  const gripRail = trackMesh(new THREE.Mesh(railGeo, mats.brushedSteel), 'robot.gripper', () => mats.brushedSteel);
  gripRail.rotation.x = Math.PI / 2;
  gripRail.position.y = -0.008;
  gripperGroup.add(gripRail);

  const jawGeo = reg(new THREE.BoxGeometry(0.012, 0.036, 0.005));
  const padGeo = reg(new THREE.BoxGeometry(0.011, 0.020, 0.0025));

  const jawLeft = new THREE.Group();
  const jawLeftMetal = trackMesh(makeShadow(new THREE.Mesh(jawGeo, mats.titanium)), 'robot.gripper', () => mats.titanium);
  jawLeftMetal.position.y = -0.022;
  const jawLeftPad = trackMesh(new THREE.Mesh(padGeo, mats.rubber), 'robot.gripper', () => mats.rubber);
  jawLeftPad.position.set(0, -0.029, 0.0032);
  jawLeft.add(jawLeftMetal, jawLeftPad);

  const jawRight = new THREE.Group();
  const jawRightMetal = trackMesh(makeShadow(new THREE.Mesh(jawGeo, mats.titanium)), 'robot.gripper', () => mats.titanium);
  jawRightMetal.position.y = -0.022;
  const jawRightPad = trackMesh(new THREE.Mesh(padGeo, mats.rubber), 'robot.gripper', () => mats.rubber);
  jawRightPad.position.set(0, -0.029, -0.0032);
  jawRight.add(jawRightMetal, jawRightPad);

  gripperGroup.add(jawLeft, jawRight);

  // Sub-ensamblaje Punta Trazadora CNC (alternativa configurable)
  const stylusGroup = new THREE.Group();
  stylusGroup.visible = false;
  gripperVisualGroup.add(stylusGroup);

  const colletGeo = reg(new THREE.CylinderGeometry(0.009, 0.006, 0.024, 18));
  const collet = trackMesh(makeShadow(new THREE.Mesh(colletGeo, mats.copper)), 'robot.gripper', () => mats.copper);
  collet.position.y = -0.022;
  const stylusPinGeo = reg(new THREE.CylinderGeometry(0.0035, 0.0014, 0.056, 16));
  const stylusPin = trackMesh(new THREE.Mesh(stylusPinGeo, accentL2Mat), 'robot.gripper', () => accentL2Mat);
  stylusPin.position.y = -0.054;
  stylusGroup.add(collet, stylusPin);

  // =========================================================================
  // 4. BRAZO FANTASMA (SOLUCIÓN ALTERNATIVA CODO ARRIBA / ABAJO)
  // =========================================================================
  const ghostRoot = new THREE.Group();
  root.add(ghostRoot);

  const gLink1Pivot = new THREE.Group();
  gLink1Pivot.position.set(0, 0.062, 0);
  ghostRoot.add(gLink1Pivot);
  const gLink1Mesh = new THREE.Mesh(beamCoreGeo, ghostMat1);
  const gJ0 = new THREE.Mesh(j1HousingGeo, ghostJointMat);
  gLink1Pivot.add(gLink1Mesh, gJ0);

  const gElbowPivot = new THREE.Group();
  gElbowPivot.position.set(20 * CM, 0.034, 0);
  gLink1Pivot.add(gElbowPivot);
  const gLink2Mesh = new THREE.Mesh(beamCoreGeo, ghostMat2);
  const gJ1 = new THREE.Mesh(j2HousingGeo, ghostJointMat);
  gElbowPivot.add(gLink2Mesh, gJ1);

  // =========================================================================
  // 5. VECTOR DE VELOCIDAD LINEAL 3D (v = J · ω) EN EL EFECTOR FINAL
  // =========================================================================
  const velGroup = new THREE.Group();
  velGroup.position.y = 0.098;
  root.add(velGroup);

  const velPositions = new Float32Array(6);
  const velGeo = reg(new THREE.BufferGeometry());
  velGeo.setAttribute('position', new THREE.BufferAttribute(velPositions, 3));
  const velLineMat = reg(new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 }));
  const velLine = new THREE.Line(velGeo, velLineMat);
  const velHeadGeo = reg(new THREE.ConeGeometry(0.006, 0.018, 12));
  const velHeadMat = reg(new THREE.MeshBasicMaterial({ color: 0x00e5ff }));
  const velHead = new THREE.Mesh(velHeadGeo, velHeadMat);
  velHead.visible = false;
  velGroup.add(velLine, velHead);

  // =========================================================================
  // 6. PIEZAS PICK & PLACE + ZONAS OBJETIVO + OBSTÁCULO DE SEGURIDAD
  // =========================================================================
  const workObjectsGroup = new THREE.Group();
  root.add(workObjectsGroup);

  const payloadGeo = reg(new THREE.CylinderGeometry(0.013, 0.014, 0.026, 20));
  const payloadCapGeo = reg(new THREE.CylinderGeometry(0.011, 0.011, 0.004, 20));
  const padRingGeo = reg(new THREE.RingGeometry(0.016, 0.022, 28));
  const payloadViews = new Map();

  function ensurePayloadView(p) {
    if (payloadViews.has(p.id)) return payloadViews.get(p.id);
    const bodyMat = reg(new THREE.MeshStandardMaterial({
      color: p.colorHex,
      metalness: 0.72,
      roughness: 0.28,
    }));
    const grp = new THREE.Group();
    const body = makeShadow(new THREE.Mesh(payloadGeo, bodyMat));
    body.position.y = 0.013;
    const cap = new THREE.Mesh(payloadCapGeo, mats.brushedSteel);
    cap.position.y = 0.027;
    grp.add(body, cap);
    workObjectsGroup.add(grp);

    const dropMat = reg(new THREE.MeshBasicMaterial({
      color: 0xffb020,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
    }));
    const dropRing = new THREE.Mesh(padRingGeo, dropMat);
    dropRing.rotation.x = -Math.PI / 2;
    dropRing.position.set(p.dropX * CM, 0.0145, -p.dropY * CM);
    workObjectsGroup.add(dropRing);

    const view = { grp, bodyMat, cap, dropRing, dropMat };
    payloadViews.set(p.id, view);
    return view;
  }

  // Obstáculo cilíndrico industrial con banda de advertencia (conmutable)
  const obsGeo = reg(new THREE.CylinderGeometry(0.024, 0.026, 0.095, 24));
  const obsMat = reg(new THREE.MeshStandardMaterial({
    color: 0xffb020,
    emissive: 0x3a2000,
    emissiveIntensity: 0.25,
    metalness: 0.35,
    roughness: 0.45,
  }));
  const obstacleMesh = makeShadow(new THREE.Mesh(obsGeo, obsMat));
  obstacleMesh.position.set(22 * CM, 0.060, -14 * CM);
  obstacleMesh.visible = false;
  workObjectsGroup.add(obstacleMesh);

  let curGripperClosed = 0; // 0 = abierto, 1 = cerrado
  let targetGripperClosed = 0;
  let curExplode = 0;
  let targetExplode = 0;
  let wbVisualState = {
    isolatedIds: null,
    inspectionFactors: {},
    installedMap: {},
  };

  function applyWorkbenchVisuals(next = {}) {
    wbVisualState = {
      isolatedIds: next.isolatedIds || null,
      inspectionFactors: next.inspectionFactors ? { ...next.inspectionFactors } : {},
      installedMap: next.installedMap ? { ...next.installedMap } : {},
    };
    const inst = wbVisualState.installedMap;
    j1CoverGroup.visible = inst['robot.j1_cover'] !== false;
    j2CoverGroup.visible = inst['robot.j2_cover'] !== false;
    gripperVisualGroup.visible = inst['robot.gripper'] !== false;

    const iso = wbVisualState.isolatedIds;
    for (const entry of trackedMeshes) {
      const keepFull = !iso || iso.has(entry.partId);
      entry.mesh.material = keepFull ? entry.getOrigMat() : dimMat;
    }
    syncRepresentationOffsets();
  }

  function syncRepresentationOffsets() {
    const f = wbVisualState.inspectionFactors || {};
    const fJ1 = Math.max(curExplode, Number(f['robot.joint1']) || 0);
    const fJ1Cov = Math.max(curExplode, Number(f['robot.j1_cover']) || 0);
    const fL1 = Math.max(curExplode, Number(f['robot.link1']) || 0);
    const fJ2 = Math.max(curExplode, Number(f['robot.joint2']) || 0);
    const fJ2Cov = Math.max(curExplode, Number(f['robot.j2_cover']) || 0);
    const fL2 = Math.max(curExplode, Number(f['robot.link2']) || 0);
    const fGrip = Math.max(curExplode, Number(f['robot.gripper']) || 0);

    // Todos los desplazamientos se calculan SIEMPRE desde su pose `home` en hijos visuales;
    // link1Pivot, elbowPivot y tipGroup conservan sus coordenadas matemáticas exactas (0 deriva).
    j1Bearing.position.y = 0.050 + fJ1 * 0.022;
    j1VisualGroup.position.y = fJ1 * 0.042;
    j1CoverGroup.position.y = 0.0165 + fJ1Cov * 0.042;
    l1VisualGroup.position.y = fL1 * 0.055;
    j2VisualGroup.position.y = fJ2 * 0.048;
    j2Bearing.position.y = -0.014 - fJ2 * 0.012;
    j2CoverGroup.position.y = 0.0155 + fJ2Cov * 0.042;
    l2VisualGroup.position.y = fL2 * 0.052;
    gripperVisualGroup.position.y = -fGrip * 0.044;
  }

  function applyLengths(l1Cm, l2Cm) {
    const l1 = l1Cm * CM;
    const l2 = l2Cm * CM;

    // Eslabón 1 exacto entre 0 y l1
    link1BeamGroup.scale.set(l1, 1, 1);
    link1BeamGroup.position.x = l1 * 0.5;
    elbowPivot.position.x = l1;

    // Eslabón 2 exacto entre 0 y l2
    link2BeamGroup.scale.set(l2, 1, 1);
    link2BeamGroup.position.x = l2 * 0.5;
    tipGroup.position.x = l2;

    // Brazo fantasma sincronizado
    gLink1Mesh.scale.set(l1, 1, 1);
    gLink1Mesh.position.x = l1 * 0.5;
    gElbowPivot.position.x = l1;
    gLink2Mesh.scale.set(l2, 1, 1);
    gLink2Mesh.position.x = l2 * 0.5;
  }

  function applyMaterialSwap(nextMats) {
    if (!nextMats) return;
    if (ownMats) {
      ownMats.dispose();
      ownMats = null;
    }
    mats = nextMats;
    for (const v of payloadViews.values()) v.cap.material = mats.brushedSteel;
    applyWorkbenchVisuals(wbVisualState);
  }

  function updateVisuals(dt, opts = {}) {
    const smooth = 1 - Math.exp(-10 * Math.min(dt, 0.05));
    curGripperClosed += (targetGripperClosed - curGripperClosed) * smooth;
    curExplode += (targetExplode - curExplode) * smooth;

    // Dedos paralelos de la pinza (15 mm abierto -> 5.5 mm cerrado)
    const jawHalfGap = 0.0145 - curGripperClosed * 0.0085;
    jawLeft.position.z = -jawHalfGap;
    jawRight.position.z = jawHalfGap;

    // Pose visual de inspección aplicada únicamente a hijos de representación (0 deriva en pivotes)
    syncRepresentationOffsets();

    // Color de estado del anillo LED (colisión > límite/singularidad > normal)
    if (opts.colliding) {
      statusRingMat.color.setHex(0xef4444);
      statusRingMat.emissive.setHex(0xdc2626);
      obsMat.color.setHex(0xef4444);
      obsMat.emissive.setHex(0x7f1d1d);
    } else if (opts.nearSingularity || opts.limited) {
      statusRingMat.color.setHex(0xffb020);
      statusRingMat.emissive.setHex(0xd97706);
      obsMat.color.setHex(0xffb020);
      obsMat.emissive.setHex(0x3a2000);
    } else {
      statusRingMat.color.setHex(0x00e5ff);
      statusRingMat.emissive.setHex(0x00b4d8);
      obsMat.color.setHex(0xffb020);
      obsMat.emissive.setHex(0x3a2000);
    }

    // Vector de velocidad lineal 3D v = J·ω en el efector final
    if (opts.tipX !== undefined && opts.vel) {
      const sp = opts.vel.speed || 0;
      const sx = opts.tipX * CM;
      const sz = -opts.tipY * CM;
      if (sp > 0.8) {
        const scale = Math.min(0.11, sp * 0.0018);
        const ux = opts.vel.vx / sp;
        const uy = opts.vel.vy / sp;
        const ex = sx + ux * scale;
        const ez = sz - uy * scale;
        velPositions[0] = sx; velPositions[1] = 0; velPositions[2] = sz;
        velPositions[3] = ex; velPositions[4] = 0; velPositions[5] = ez;
        velGeo.attributes.position.needsUpdate = true;
        velLine.visible = true;
        velHead.visible = true;
        velHead.position.set(ex, 0, ez);
        velHead.rotation.set(0, Math.atan2(uy, ux), -Math.PI / 2);
      } else {
        velLine.visible = false;
        velHead.visible = false;
      }
    }

    // Sincronizar piezas Pick & Place y obstáculo
    if (Array.isArray(opts.payloads)) {
      for (const p of opts.payloads) {
        const v = ensurePayloadView(p);
        const held = p.id === opts.heldPayloadId;
        v.grp.position.set(p.x * CM, held ? 0.030 : 0.012, -p.y * CM);
        v.dropMat.color.setHex(p.placed ? 0x34d399 : 0xffb020);
      }
    }
    if (opts.obstacle) {
      obstacleMesh.visible = Boolean(opts.obstacle.enabled);
      obstacleMesh.position.set(opts.obstacle.x * CM, 0.060, -opts.obstacle.y * CM);
    }
  }

  function isVisibleInRobotHierarchy(obj) {
    let cur = obj;
    while (cur && cur !== root) {
      if (cur.visible === false) return false;
      cur = cur.parent;
    }
    return true;
  }

  function inspectFromRay(raycaster) {
    const hits = raycaster.intersectObject(solidRoot, true).filter((h) => isVisibleInRobotHierarchy(h.object));
    const hitsBase = hits.length === 0
      ? raycaster.intersectObject(baseGroup, true).filter((h) => isVisibleInRobotHierarchy(h.object))
      : hits;
    if (hitsBase.length === 0) return null;
    let cur = hitsBase[0].object;
    while (cur && cur !== root) {
      if (cur.userData && cur.userData.partId && ROBOT_PART_SPECS[cur.userData.partId]) {
        return ROBOT_PART_SPECS[cur.userData.partId];
      }
      cur = cur.parent;
    }
    return null;
  }

  applyLengths(20, 20);

  return {
    root,
    solidArm: { root: solidRoot, link1Pivot, elbowPivot, applyLengths },
    ghostArm: { root: ghostRoot, link1Pivot: gLink1Pivot, elbowPivot: gElbowPivot, applyLengths },
    applyLengths,
    applyWorkbenchVisuals,
    getKinematicFrames() {
      return {
        link1Pivot: [link1Pivot.position.x, link1Pivot.position.y, link1Pivot.position.z],
        elbowPivot: [elbowPivot.position.x, elbowPivot.position.y, elbowPivot.position.z],
        tipGroup: [tipGroup.position.x, tipGroup.position.y, tipGroup.position.z],
      };
    },
    setToolMode(mode) {
      const isStylus = mode === 'stylus';
      gripperGroup.visible = !isStylus;
      stylusGroup.visible = isStylus;
    },
    setGripperClosed(closed) {
      targetGripperClosed = closed ? 1 : 0;
    },
    setExplode(val01) {
      targetExplode = Math.max(0, Math.min(1, Number(val01) || 0));
    },
    applyProfile(nextProfile, nextMats) {
      activeProfile = nextProfile || activeProfile;
      applyMaterialSwap(nextMats);
    },
    updateVisuals,
    inspectFromRay,
    dispose() {
      for (const d of disposables) d.dispose();
      disposables.length = 0;
      if (ownMats) {
        ownMats.dispose();
        ownMats = null;
      }
    },
  };
}
