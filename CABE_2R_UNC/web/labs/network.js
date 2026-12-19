/**
 * Laboratorio de Redes Parallax XR:
 * - Vista Física (PBR): Banco ESD, Switch Gigabit gestionado 1U de 8 puertos RJ45,
 *   dos estaciones de trabajo con monitor en vivo, cables Ethernet Cat6a manipulables
 *   con snap inteligente, simulación aislada L1-L3 (ARP, MAC learning, VLAN, IPv4, ICMP)
 *   y recorrido interactivo Packet Journey paso a paso.
 * - Vista Lógica (Dijkstra): Grafo 3D maleable con recálculo en vivo y fallos de nodo.
 * - Submódulo Red Neuronal 3D: Propagación hacia adelante (3-4-4-2).
 * Construcción DOM segura (solo nodos); unidades en metros dentro de workspaceRoot.
 */

import { NetworkSimulationState } from './networking/networkState.js';
import { buildWorkbench3D, buildSwitch3D, buildWorkstation3D } from './networking/devices.js';
import { createCableSystem3D } from './networking/cables.js';
import { createMaterialLibrary } from '../engine/materials.js';
import { getProfileConfig } from '../engine/performance.js';

/**
 * Calcula la ruta más corta ponderada por distancia euclídea entre srcId y dstId,
 * omitiendo cualquier nodo con `failed === true`.
 */
export function dijkstraShortestPath(nodes, edges, srcId, dstId) {
  const n = nodes.length;
  if (srcId < 0 || dstId < 0 || srcId >= n || dstId >= n) {
    return { reachable: false, path: [], totalDistance: Infinity };
  }
  if (nodes[srcId].failed || nodes[dstId].failed) {
    return { reachable: false, path: [], totalDistance: Infinity };
  }

  const adj = Array.from({ length: n }, () => []);
  for (const [u, v] of edges) {
    if (nodes[u].failed || nodes[v].failed) continue;
    const w = Math.hypot(
      nodes[u].x - nodes[v].x,
      (nodes[u].y || 0) - (nodes[v].y || 0),
      (nodes[u].z || 0) - (nodes[v].z || 0),
    );
    adj[u].push([v, w]);
    adj[v].push([u, w]);
  }

  const dist = new Array(n).fill(Infinity);
  const prev = new Array(n).fill(-1);
  const used = new Array(n).fill(false);
  dist[srcId] = 0;

  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!used[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === dstId) break;
    used[u] = true;
    for (const [v, w] of adj[u]) {
      if (dist[u] + w < dist[v]) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
    }
  }

  if (!Number.isFinite(dist[dstId])) {
    return { reachable: false, path: [], totalDistance: Infinity };
  }
  const path = [];
  for (let cur = dstId; cur !== -1; cur = prev[cur]) path.push(cur);
  path.reverse();
  return {
    reachable: true,
    path,
    totalDistance: Math.round(dist[dstId] * 1000) / 1000,
  };
}

/**
 * Propagación hacia adelante (sigmoide) para la Red Neuronal 3D (3 -> 4 -> 4 -> 2).
 */
export function forwardNeuralNet(inputs, layerWeights) {
  const sig = (z) => 1 / (1 + Math.exp(-z));
  const layers = [inputs.slice()];
  let cur = inputs.slice();
  for (const W of layerWeights) {
    const next = [];
    for (let j = 0; j < W.length; j++) {
      let sum = W[j].bias || 0;
      for (let i = 0; i < cur.length; i++) sum += cur[i] * W[j].w[i];
      next.push(sig(sum));
    }
    layers.push(next);
    cur = next;
  }
  return layers;
}

const DEFAULT_TOPO_NODES = [
  { id: 0, label: 'SRC', x: -0.02, y: 0.14, z: -0.09 },
  { id: 1, label: 'R1', x: 0.09, y: 0.21, z: -0.18 },
  { id: 2, label: 'R2', x: 0.10, y: 0.08, z: -0.02 },
  { id: 3, label: 'R3', x: 0.18, y: 0.16, z: -0.10 },
  { id: 4, label: 'R4', x: 0.21, y: 0.22, z: -0.21 },
  { id: 5, label: 'R5', x: 0.27, y: 0.09, z: -0.01 },
  { id: 6, label: 'R6', x: 0.30, y: 0.18, z: -0.14 },
  { id: 7, label: 'DST', x: 0.40, y: 0.14, z: -0.09 },
];

const DEFAULT_TOPO_EDGES = [
  [0, 1], [0, 2], [0, 3],
  [1, 3], [1, 4],
  [2, 3], [2, 5],
  [3, 4], [3, 5], [3, 6],
  [4, 6], [4, 7],
  [5, 6], [5, 7],
  [6, 7],
];

const NN_WEIGHTS = [
  [
    { w: [1.8, -0.7, 0.9], bias: -0.6 },
    { w: [-0.9, 1.9, 0.5], bias: -0.5 },
    { w: [0.6, 0.8, 1.7], bias: -0.9 },
    { w: [1.1, 1.2, -1.3], bias: -0.4 },
  ],
  [
    { w: [1.5, -0.6, 0.8, 0.4], bias: -0.7 },
    { w: [-0.5, 1.6, 0.9, -0.7], bias: -0.5 },
    { w: [0.9, 0.7, -0.8, 1.5], bias: -0.6 },
    { w: [-0.8, 1.1, 1.4, 0.5], bias: -0.8 },
  ],
  [
    { w: [1.9, -1.1, 1.2, -0.6], bias: -0.5 },
    { w: [-1.0, 1.8, -0.7, 1.5], bias: -0.4 },
  ],
];

const SNAP_RADIUS_M = 0.058;
const DRAG_HEIGHT_M = 0.054;
const BENCH_DROP_Y = 0.032;

export function createNetworkLab(THREE, engineCtx = {}) {
  const root = new THREE.Group();
  root.name = 'ParallaxNetworkLab';

  const physicalGroup = new THREE.Group();
  physicalGroup.name = 'PhysicalNetworkView';
  const topoGroup = new THREE.Group();
  topoGroup.name = 'LogicalTopologyView';
  const nnGroup = new THREE.Group();
  nnGroup.name = 'NeuralNetworkView';
  root.add(physicalGroup, topoGroup, nnGroup);

  let activeProfile = engineCtx.profile || getProfileConfig('BALANCED');
  let ownMats = null;
  let activeMats = engineCtx.mats || null;
  if (!activeMats) {
    ownMats = createMaterialLibrary(THREE, activeProfile);
    activeMats = ownMats;
  }

  let subMode = 'physical'; // 'physical' | 'topology' | 'neural'
  let controlsContainer = null;
  let rerenderControls = null;

  // =========================================================================
  // MODO 1: INFRAESTRUCTURA FÍSICA PBR + SIMULADOR AISLADO L1–L3
  // =========================================================================
  const netState = new NetworkSimulationState();
  netState.loadInitialBench({ prewired: false });

  let benchView = null;
  const deviceViews = new Map(); // deviceId -> { id, group, portAssemblies, setSelected, syncVisual, dispose }
  const portAssemblyMap = new Map(); // portId -> portAsm
  let cableSystem = null;

  let selectedDeviceId = 'sw1';
  let selectedSwitchPortId = 'sw1:eth1';
  let activeDrag = null; // { cableId, endKey, hoverPortId, hoverPortStatus }

  // Estado del reproductor Packet Journey
  const journey = {
    steps: [],
    stepIdx: 0,
    progress: 0,
    playing: false,
    lastOk: null,
    lastCode: 'READY',
    lastMessage: 'Arrastra los conectores RJ45 a los puertos del switch y PCs, luego ejecuta Ping.',
    pc1Note: 'Sin enlace ETH0',
    pc2Note: 'Sin enlace ETH0',
  };

  // Referencias DOM en vivo para actualizar Packet Journey sin reconstruir inputs del inspector
  const liveDom = {
    diagBadge: null,
    diagMsg: null,
    stepTitle: null,
    stepHeaders: null,
    playBtn: null,
    hoverBanner: null,
  };

  const tmpLocalVec = new THREE.Vector3();
  const tmpPortPos = new THREE.Vector3();
  const tmpOtherPos = new THREE.Vector3();
  const tmpInvMat = new THREE.Matrix4();
  const tmpRay = new THREE.Ray();
  const dragPlaneLocal = new THREE.Plane(new THREE.Vector3(0, 1, 0), -DRAG_HEIGHT_M);

  function getPortLocalPosition(portAsm, outVec) {
    portAsm.snapAnchor.updateWorldMatrix(true, false);
    physicalGroup.updateWorldMatrix(true, false);
    tmpInvMat.copy(physicalGroup.matrixWorld).invert();
    outVec.setFromMatrixPosition(portAsm.snapAnchor.matrixWorld).applyMatrix4(tmpInvMat);
    return outVec;
  }

  function getCableEndLocalPosition(cable, endKey, outVec) {
    const end = cable[endKey];
    if (end.portId && portAssemblyMap.has(end.portId)) {
      return getPortLocalPosition(portAssemblyMap.get(end.portId), outVec);
    }
    return outVec.set(end.pos[0], Math.max(BENCH_DROP_Y, end.pos[1]), end.pos[2]);
  }

  function rebuildPhysicalScene() {
    if (benchView) {
      physicalGroup.remove(benchView.group);
      benchView.dispose();
    }
    for (const view of deviceViews.values()) {
      physicalGroup.remove(view.group);
      view.dispose();
    }
    deviceViews.clear();
    portAssemblyMap.clear();
    if (cableSystem) {
      physicalGroup.remove(cableSystem.group);
      cableSystem.dispose();
    }

    benchView = buildWorkbench3D(THREE, activeMats);
    physicalGroup.add(benchView.group);
    cableSystem = createCableSystem3D(THREE, activeMats, activeProfile, benchView.surfaceY);
    physicalGroup.add(cableSystem.group);
    syncHardwareMeshes();
  }

  function syncHardwareMeshes() {
    // Retirar dispositivos eliminados
    for (const [id, view] of deviceViews) {
      if (!netState.devices.has(id)) {
        physicalGroup.remove(view.group);
        view.dispose();
        deviceViews.delete(id);
      }
    }

    // Construir dispositivos recién instalados
    for (const dev of netState.devices.values()) {
      if (!deviceViews.has(dev.id)) {
        const view = dev.kind === 'switch'
          ? buildSwitch3D(THREE, activeMats, dev)
          : buildWorkstation3D(THREE, activeMats, dev, dev.id === 'pc2' ? 'right' : 'left');
        physicalGroup.add(view.group);
        deviceViews.set(dev.id, view);
      }
    }

    // Reconstruir índice plano de puertos 3D activos
    portAssemblyMap.clear();
    for (const view of deviceViews.values()) {
      for (const [pid, asm] of view.portAssemblies) {
        portAssemblyMap.set(pid, asm);
      }
    }

    if (selectedDeviceId && !netState.devices.has(selectedDeviceId)) {
      const first = netState.devices.keys().next();
      selectedDeviceId = first.done ? null : first.value;
    }
    for (const [id, view] of deviceViews) {
      view.setSelected(id === selectedDeviceId);
    }
    if (cableSystem) {
      cableSystem.syncAll(netState, portAssemblyMap, physicalGroup);
    }
  }

  function updateJourneyDom() {
    if (!liveDom.diagBadge) return;
    liveDom.diagBadge.textContent = journey.lastCode;
    liveDom.diagBadge.className = 'net-badge ' + (
      journey.lastOk === true ? 'ok' : (journey.lastOk === false ? 'err' : 'idle')
    );
    if (liveDom.diagMsg) liveDom.diagMsg.textContent = journey.lastMessage;
    if (liveDom.playBtn) {
      liveDom.playBtn.textContent = journey.playing ? '⏸ Pausa' : '▶ Reanudar';
      liveDom.playBtn.disabled = journey.steps.length === 0;
    }
    if (liveDom.stepTitle && liveDom.stepHeaders) {
      const st = journey.steps[journey.stepIdx];
      if (st) {
        liveDom.stepTitle.textContent = `Paso ${journey.stepIdx + 1}/${journey.steps.length} · ${st.layer} (${st.protocol})`;
        const lines = [st.summary];
        for (const [k, v] of Object.entries(st.headers || {})) {
          lines.push(`${k}: ${v}`);
        }
        liveDom.stepHeaders.textContent = lines.join('\n');
      } else {
        liveDom.stepTitle.textContent = 'Sin recorrido activo';
        liveDom.stepHeaders.textContent = 'Ejecuta un Ping entre PC-LAB-01 y PC-LAB-02 para inspeccionar L1, ARP (L2) e ICMP (L3).';
      }
    }
  }

  function stopPacketJourney() {
    journey.playing = false;
    journey.steps = [];
    journey.stepIdx = 0;
    journey.progress = 0;
    if (cableSystem) cableSystem.hidePacket();
  }

  function runPing(srcId, dstId) {
    const dstDev = netState.devices.get(dstId);
    const dstIp = dstDev ? dstDev.ip : (dstId === 'pc2' ? '192.168.10.20' : '192.168.10.10');
    const res = netState.simulatePing(srcId, dstIp);

    journey.lastOk = res.ok;
    journey.lastCode = res.code;
    journey.lastMessage = res.message;

    if (!res.ok) {
      stopPacketJourney();
      const shortErr = `ERR: ${res.code}`;
      if (srcId === 'pc1') journey.pc1Note = shortErr;
      if (srcId === 'pc2') journey.pc2Note = shortErr;
    } else {
      journey.steps = res.steps;
      journey.stepIdx = 0;
      journey.progress = 0;
      journey.playing = true;
      journey.pc1Note = `PING OK ${res.rttMs} ms`;
      journey.pc2Note = `PING OK ${res.rttMs} ms`;
    }
    updateJourneyDom();
    if (rerenderControls && subMode === 'physical') rerenderControls();
    return res;
  }

  function stepPacketJourneyForward() {
    if (journey.steps.length === 0) return;
    journey.playing = false;
    journey.stepIdx = (journey.stepIdx + 1) % journey.steps.length;
    journey.progress = 0.5;
    const st = journey.steps[journey.stepIdx];
    const now = Date.now();
    const fp = netState.ports.get(st.fromPortId);
    const tp = netState.ports.get(st.toPortId);
    if (fp) fp.activityAt = now;
    if (tp) tp.activityAt = now;
    if (cableSystem) cableSystem.renderPacketOnCable(st.cableId, st.fromEnd, journey.progress, st.colorHex);
    updateJourneyDom();
  }

  function clearPortHighlights() {
    for (const asm of portAssemblyMap.values()) asm.setHighlight('none');
  }

  function beginPlugDrag(cableId, endKey) {
    const cable = netState.cables.get(cableId);
    if (!cable) return false;
    const curPos = getCableEndLocalPosition(cable, endKey, new THREE.Vector3());
    if (cable[endKey].portId) {
      netState.disconnectCableEnd(cableId, endKey, {
        dropPos: [curPos.x, DRAG_HEIGHT_M, curPos.z + 0.03],
      });
      stopPacketJourney();
    }
    activeDrag = {
      cableId,
      endKey,
      hoverPortId: null,
      hoverPortStatus: 'none',
    };
    if (cableSystem) cableSystem.setPlugHighlight(cableId, endKey, 'grab');
    return true;
  }

  function updatePlugDragLocal(targetX, targetZ) {
    if (!activeDrag) return;
    const cable = netState.cables.get(activeDrag.cableId);
    if (!cable) {
      activeDrag = null;
      return;
    }

    // Limitar al área útil del banco ESD
    let x = Math.max(-0.19, Math.min(0.55, targetX));
    let y = DRAG_HEIGHT_M;
    let z = Math.max(-0.21, Math.min(0.19, targetZ));

    // Aplicar restricción física de longitud máxima desde el otro extremo del cable
    const otherKey = activeDrag.endKey === 'endA' ? 'endB' : 'endA';
    getCableEndLocalPosition(cable, otherKey, tmpOtherPos);
    const dx = x - tmpOtherPos.x;
    const dy = y - tmpOtherPos.y;
    const dz = z - tmpOtherPos.z;
    const dist = Math.hypot(dx, dy, dz);
    const maxR = cable.maxLengthM * 0.96;
    let atLimit = false;
    if (dist > maxR && dist > 1e-6) {
      const s = maxR / dist;
      x = tmpOtherPos.x + dx * s;
      y = Math.max(BENCH_DROP_Y, tmpOtherPos.y + dy * s);
      z = tmpOtherPos.z + dz * s;
      atLimit = true;
    }

    // Buscar el puerto RJ45 más cercano para snap inteligente
    clearPortHighlights();
    let bestPortId = null;
    let bestPortAsm = null;
    let bestDist = SNAP_RADIUS_M;
    for (const [pid, asm] of portAssemblyMap) {
      if (cable[otherKey].portId === pid) continue;
      getPortLocalPosition(asm, tmpPortPos);
      const d = Math.hypot(tmpPortPos.x - x, tmpPortPos.z - z);
      if (d < bestDist) {
        bestDist = d;
        bestPortId = pid;
        bestPortAsm = asm;
      }
    }

    activeDrag.hoverPortId = bestPortId;
    activeDrag.hoverPortStatus = 'none';
    if (bestPortId && bestPortAsm) {
      const pState = netState.ports.get(bestPortId);
      const occupied = Boolean(
        pState && pState.occupiedBy &&
        !(pState.occupiedBy.cableId === cable.id && pState.occupiedBy.endKey === activeDrag.endKey),
      );
      activeDrag.hoverPortStatus = occupied ? 'occupied' : 'compatible';
      bestPortAsm.setHighlight(activeDrag.hoverPortStatus);
      if (!occupied) {
        // Atracción magnética suave al acercarse al puerto compatible
        getPortLocalPosition(bestPortAsm, tmpPortPos);
        x = x * 0.45 + tmpPortPos.x * 0.55;
        y = y * 0.45 + tmpPortPos.y * 0.55;
        z = z * 0.45 + (tmpPortPos.z + 0.016) * 0.55;
      }
      if (liveDom.hoverBanner) {
        liveDom.hoverBanner.textContent = occupied
          ? `Puerto ${bestPortId} ocupado`
          : `Soltar para conectar en ${bestPortId}`;
      }
    } else if (liveDom.hoverBanner) {
      liveDom.hoverBanner.textContent = atLimit
        ? 'Límite físico de longitud del cable alcanzado'
        : 'Acerca el conector RJ45 a un puerto libre';
    }

    if (cableSystem) {
      cableSystem.setPlugHighlight(cable.id, activeDrag.endKey, atLimit ? 'limit' : 'grab');
    }
    netState.setCableEndFreePos(cable.id, activeDrag.endKey, [x, y, z]);
  }

  function endPlugDrag() {
    if (!activeDrag) return;
    const { cableId, endKey, hoverPortId, hoverPortStatus } = activeDrag;
    clearPortHighlights();
    if (cableSystem) cableSystem.setPlugHighlight(null, null, 'idle');
    activeDrag = null;

    const cable = netState.cables.get(cableId);
    if (!cable) return;

    if (hoverPortId && hoverPortStatus === 'compatible') {
      const res = netState.connectCableEnd(cableId, endKey, hoverPortId);
      if (res.ok) {
        journey.lastOk = null;
        journey.lastCode = res.linkUp ? 'LINK_UP' : 'PLUGGED';
        journey.lastMessage = res.linkUp
          ? `Enlace físico activo en ${hoverPortId} (1000BASE-T).`
          : `Conector insertado en ${hoverPortId}. Conecta el otro extremo para subir enlace.`;
      }
    } else if (hoverPortId && hoverPortStatus === 'occupied') {
      netState.log('warn', `Puerto ${hoverPortId} ocupado: no acepta un segundo conector.`);
      journey.lastOk = false;
      journey.lastCode = 'PORT_OCCUPIED';
      journey.lastMessage = `Puerto ${hoverPortId} ya está ocupado. Desconecta el cable existente primero.`;
      const p = cable[endKey].pos;
      netState.setCableEndFreePos(cableId, endKey, [p[0], BENCH_DROP_Y, Math.min(0.18, p[2] + 0.03)]);
    } else {
      const p = cable[endKey].pos;
      netState.setCableEndFreePos(cableId, endKey, [p[0], BENCH_DROP_Y, p[2]]);
    }

    if (liveDom.hoverBanner) liveDom.hoverBanner.textContent = 'Listo · Arrastra un conector RJ45 en 3D';
    updateJourneyDom();
    if (rerenderControls && subMode === 'physical') rerenderControls();
  }

  function findDeviceIdFromObject(obj) {
    let cur = obj;
    while (cur && cur !== physicalGroup) {
      if (cur.userData && cur.userData.deviceId) return cur.userData.deviceId;
      cur = cur.parent;
    }
    return null;
  }

  function rayToPhysicalLocalPlane(raycaster, outVec) {
    physicalGroup.updateWorldMatrix(true, false);
    tmpInvMat.copy(physicalGroup.matrixWorld).invert();
    tmpRay.copy(raycaster.ray).applyMatrix4(tmpInvMat);
    return tmpRay.intersectPlane(dragPlaneLocal, outVec);
  }

  const unsubscribeNet = netState.subscribe(() => {
    syncHardwareMeshes();
    // Si algún enlace usado por Packet Journey cayó, detener animación
    if (journey.steps.length > 0) {
      const st = journey.steps[journey.stepIdx];
      const p = st ? netState.ports.get(st.fromPortId) : null;
      if (!p || !p.linkUp) stopPacketJourney();
    }
  });

  rebuildPhysicalScene();

  // =========================================================================
  // MODO 2: TOPOLOGÍA LÓGICA MALEABLE + DIJKSTRA (COMPLEMENTARIO)
  // =========================================================================
  let selectedNode = 3;
  let grabbedNode = -1;
  let packetsSent = 0;

  const topoNodes = DEFAULT_TOPO_NODES.map((n) => ({ ...n, failed: false }));
  const nodeGeo = new THREE.SphereGeometry(0.017, 20, 20);
  const ringGeo = new THREE.TorusGeometry(0.025, 0.0022, 10, 32);

  const matSrc = new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x059669, emissiveIntensity: 0.75, roughness: 0.25 });
  const matDst = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xd97706, emissiveIntensity: 0.75, roughness: 0.25 });
  const matRouter = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x0e7490, emissiveIntensity: 0.55, roughness: 0.25 });
  const matFailed = new THREE.MeshStandardMaterial({ color: 0xf87171, emissive: 0x991b1b, emissiveIntensity: 0.7, roughness: 0.4 });
  const selRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.9 }));
  selRing.rotation.x = Math.PI / 2;
  topoGroup.add(selRing);

  const topoMeshes = topoNodes.map((n, i) => {
    const m = new THREE.Mesh(nodeGeo, i === 0 ? matSrc : (i === 7 ? matDst : matRouter));
    m.position.set(n.x, n.y, n.z);
    topoGroup.add(m);
    return m;
  });

  const edgePos = new Float32Array(DEFAULT_TOPO_EDGES.length * 6);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePos, 3));
  const edgeLines = new THREE.LineSegments(
    edgeGeo,
    new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.34 }),
  );
  topoGroup.add(edgeLines);

  const MAX_PATH_VERTS = 16;
  const pathPos = new Float32Array(MAX_PATH_VERTS * 3);
  const pathGeo = new THREE.BufferGeometry();
  pathGeo.setAttribute('position', new THREE.BufferAttribute(pathPos, 3));
  pathGeo.setDrawRange(0, 0);
  const pathLine = new THREE.Line(
    pathGeo,
    new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.96 }),
  );
  topoGroup.add(pathLine);

  const packetGeo = new THREE.SphereGeometry(0.009, 14, 14);
  const packetMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const packets = [];
  let activeRoute = dijkstraShortestPath(topoNodes, DEFAULT_TOPO_EDGES, 0, 7);

  function spawnPacket(speed = 0.55) {
    if (!activeRoute.reachable || activeRoute.path.length < 2) return;
    const mesh = new THREE.Mesh(packetGeo, packetMat);
    topoGroup.add(mesh);
    packets.push({ mesh, progress: 0, speed });
    packetsSent++;
  }

  function recomputeTopo() {
    for (let i = 0; i < topoNodes.length; i++) {
      const n = topoNodes[i];
      topoMeshes[i].position.set(n.x, n.y, n.z);
      topoMeshes[i].material = n.failed ? matFailed : (i === 0 ? matSrc : (i === 7 ? matDst : matRouter));
    }
    const sel = topoNodes[selectedNode];
    selRing.position.set(sel.x, sel.y, sel.z);

    for (let e = 0; e < DEFAULT_TOPO_EDGES.length; e++) {
      const [u, v] = DEFAULT_TOPO_EDGES[e];
      const a = topoNodes[u];
      const b = topoNodes[v];
      const hide = a.failed || b.failed;
      edgePos[e * 6] = hide ? 0 : a.x;
      edgePos[e * 6 + 1] = hide ? -10 : a.y;
      edgePos[e * 6 + 2] = hide ? 0 : a.z;
      edgePos[e * 6 + 3] = hide ? 0 : b.x;
      edgePos[e * 6 + 4] = hide ? -10 : b.y;
      edgePos[e * 6 + 5] = hide ? 0 : b.z;
    }
    edgeGeo.attributes.position.needsUpdate = true;

    activeRoute = dijkstraShortestPath(topoNodes, DEFAULT_TOPO_EDGES, 0, 7);
    if (activeRoute.reachable) {
      const len = Math.min(MAX_PATH_VERTS, activeRoute.path.length);
      for (let i = 0; i < len; i++) {
        const nd = topoNodes[activeRoute.path[i]];
        pathPos[i * 3] = nd.x;
        pathPos[i * 3 + 1] = nd.y + 0.002;
        pathPos[i * 3 + 2] = nd.z;
      }
      pathGeo.attributes.position.needsUpdate = true;
      pathGeo.setDrawRange(0, len);
    } else {
      pathGeo.setDrawRange(0, 0);
    }
  }

  // =========================================================================
  // MODO 3: SUBMÓDULO RED NEURONAL 3D (INDEPENDIENTE)
  // =========================================================================
  const nnInputs = [0.9, 0.25, 0.75];
  const nnLayerSizes = [3, 4, 4, 2];
  const nnLayerX = [0.00, 0.13, 0.26, 0.39];
  const nnNodes = [];
  const nnSynapses = [];
  let nnPulsePhase = 0;

  for (let l = 0; l < nnLayerSizes.length; l++) {
    const count = nnLayerSizes[l];
    const layer = [];
    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 0.075;
      const y = 0.15 + Math.cos(i * 1.4 + l) * 0.028;
      const z = -0.09 + spread;
      const pos = new THREE.Vector3(nnLayerX[l], y, z);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x00e5ff,
        emissive: 0x00e5ff,
        emissiveIntensity: 0.55,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(nodeGeo, mat);
      mesh.position.copy(pos);
      nnGroup.add(mesh);
      layer.push({ pos, mesh });
    }
    nnNodes.push(layer);
  }

  for (let l = 0; l < nnLayerSizes.length - 1; l++) {
    const W = NN_WEIGHTS[l];
    for (let j = 0; j < nnNodes[l + 1].length; j++) {
      for (let i = 0; i < nnNodes[l].length; i++) {
        const weight = W[j].w[i];
        const geo = new THREE.BufferGeometry().setFromPoints([nnNodes[l][i].pos, nnNodes[l + 1][j].pos]);
        const mat = new THREE.LineBasicMaterial({
          color: weight >= 0 ? 0x0fc7a3 : 0xffb020,
          transparent: true,
          opacity: Math.min(0.85, 0.18 + Math.abs(weight) * 0.28),
        });
        const line = new THREE.Line(geo, mat);
        nnGroup.add(line);
        nnSynapses.push({ line, fromLayer: l, fromIdx: i, toIdx: j, weight });
      }
    }
  }

  let nnActivations = forwardNeuralNet(nnInputs, NN_WEIGHTS);
  function refreshNeuralVisuals() {
    nnActivations = forwardNeuralNet(nnInputs, NN_WEIGHTS);
    for (let l = 0; l < nnNodes.length; l++) {
      for (let i = 0; i < nnNodes[l].length; i++) {
        const act = nnActivations[l][i];
        const m = nnNodes[l][i].mesh;
        m.scale.setScalar(0.75 + act * 0.65);
        m.material.emissiveIntensity = 0.2 + act * 1.0;
        m.material.color.setHex(act > 0.6 ? 0xffb020 : 0x00e5ff);
      }
    }
  }

  topoGroup.visible = false;
  nnGroup.visible = false;
  recomputeTopo();
  refreshNeuralVisuals();
  spawnPacket(0.45);

  let autoPacketTimer = 0;

  return {
    id: 'network',
    name: 'Network Lab',
    root,
    defaultCamera: { pos: [0.22, 0.42, 0.58], target: [0.20, 0.065, -0.03] },
    topCamera: { pos: [0.18, 0.72, -0.019], target: [0.18, 0.04, -0.02] },
    hintText: 'Vista Física PBR: agarra cualquier conector RJ45 de los cables Cat6a y llévalo a un puerto libre (cian). Tira del conector para desconectarlo y haz clic en equipos para inspeccionar.',

    init() { return this; },
    mount() { syncHardwareMeshes(); },

    handleInteraction(ev = {}) {
      if (ev.type === 'pointerdown' && ev.raycaster) return this.onPointerDown(ev.raycaster, ev.isPrimary !== false);
      if (ev.type === 'pointermove' && ev.raycaster) return this.onPointerMove(ev.raycaster);
      if (ev.type === 'pointerup') return this.onPointerUp();
      if (ev.type === 'grab') return this.onGrab(ev.xCm || 0, ev.yCm || 0, Boolean(ev.active));
      return { handled: false, captured: false };
    },

    applyProfile(nextProfile, nextMats) {
      activeProfile = nextProfile || activeProfile;
      if (nextMats) {
        if (ownMats) {
          ownMats.dispose();
          ownMats = null;
        }
        activeMats = nextMats;
      }
      rebuildPhysicalScene();
    },

    reset() {
      stopPacketJourney();
      netState.loadInitialBench({ prewired: false });
      journey.lastOk = null;
      journey.lastCode = 'READY';
      journey.lastMessage = 'Banco reiniciado sin cables. Conecta PC1 y PC2 al switch.';
      if (rerenderControls) rerenderControls();
    },

    serialize() {
      return {
        subMode,
        physical: netState.serialize(),
      };
    },

    onPointerHover(raycaster) {
      if (subMode !== 'physical' || !cableSystem) return null;
      if (activeDrag) return 'grabbing';
      const plugHits = raycaster.intersectObjects(cableSystem.getInteractivePlugs(), false);
      if (plugHits.length > 0) {
        const { cableId, endKey } = plugHits[0].object.userData;
        cableSystem.setPlugHighlight(cableId, endKey, 'hover');
        return 'grab';
      }
      cableSystem.setPlugHighlight(null, null, 'idle');
      const devGroups = [...deviceViews.values()].map((v) => v.group);
      if (raycaster.intersectObjects(devGroups, true).length > 0) return 'pointer';
      return 'default';
    },

    onPointerDown(raycaster, isPrimary = true) {
      if (subMode !== 'physical' || !cableSystem) {
        return { handled: false, captured: false };
      }
      if (!isPrimary) return { handled: true, captured: false };
      // 1. Prioridad: agarrar cualquier conector RJ45 (suelto o enchufado en un puerto)
      const plugHits = raycaster.intersectObjects(cableSystem.getInteractivePlugs(), false);
      if (plugHits.length > 0) {
        const { cableId, endKey } = plugHits[0].object.userData;
        if (beginPlugDrag(cableId, endKey)) {
          if (rayToPhysicalLocalPlane(raycaster, tmpLocalVec)) {
            updatePlugDragLocal(tmpLocalVec.x, tmpLocalVec.z);
          }
          return { handled: true, captured: true, cursor: 'grabbing' };
        }
      }

      // 2. Clic en equipo físico -> seleccionar en Inspector sin bloquear órbita
      const devGroups = [...deviceViews.values()].map((v) => v.group);
      const devHits = raycaster.intersectObjects(devGroups, true);
      if (devHits.length > 0) {
        const devId = findDeviceIdFromObject(devHits[0].object);
        if (devId && devId !== selectedDeviceId) {
          selectedDeviceId = devId;
          for (const [id, view] of deviceViews) view.setSelected(id === selectedDeviceId);
          if (rerenderControls) rerenderControls();
        }
      }
      return { handled: true, captured: false };
    },

    onPointerMove(raycaster) {
      if (subMode !== 'physical' || !activeDrag) return;
      if (rayToPhysicalLocalPlane(raycaster, tmpLocalVec)) {
        updatePlugDragLocal(tmpLocalVec.x, tmpLocalVec.z);
      }
    },

    onPointerUp() {
      if (subMode === 'physical' && activeDrag) {
        endPlugDrag();
      }
    },

    onGrab(localXCm, localYCm, active) {
      const gx = localXCm * 0.01;
      const gz = -localYCm * 0.01;

      if (subMode === 'physical') {
        if (!active) {
          if (activeDrag) endPlugDrag();
          return;
        }
        if (!activeDrag) {
          // Buscar el extremo RJ45 más cercano al punto de pellizco (XRHand / MediaPipe)
          let best = null;
          let bestD = 0.085;
          for (const cable of netState.cables.values()) {
            for (const endKey of ['endA', 'endB']) {
              getCableEndLocalPosition(cable, endKey, tmpOtherPos);
              const d = Math.hypot(tmpOtherPos.x - gx, tmpOtherPos.z - gz);
              if (d < bestD) {
                bestD = d;
                best = { cableId: cable.id, endKey };
              }
            }
          }
          if (best) beginPlugDrag(best.cableId, best.endKey);
        }
        if (activeDrag) updatePlugDragLocal(gx, gz);
        return;
      }

      if (subMode === 'topology') {
        if (!active) {
          grabbedNode = -1;
          return;
        }
        if (grabbedNode === -1) {
          let bestIdx = -1;
          let bestDist = 0.085;
          for (let i = 0; i < topoNodes.length; i++) {
            const d = Math.hypot(topoNodes[i].x - gx, topoNodes[i].z - gz);
            if (d < bestDist) {
              bestDist = d;
              bestIdx = i;
            }
          }
          if (bestIdx !== -1) {
            grabbedNode = bestIdx;
            if (bestIdx > 0 && bestIdx < 7) selectedNode = bestIdx;
          }
        }
        if (grabbedNode !== -1) {
          const nd = topoNodes[grabbedNode];
          nd.x = Math.max(-0.05, Math.min(0.44, gx));
          nd.z = Math.max(-0.24, Math.min(0.04, gz));
          recomputeTopo();
        }
      } else if (active) {
        let nearest = 0;
        let minD = Infinity;
        for (let i = 0; i < 3; i++) {
          const d = Math.hypot(nnNodes[0][i].pos.x - gx, nnNodes[0][i].pos.z - gz);
          if (d < minD) { minD = d; nearest = i; }
        }
        const level = Math.max(0, Math.min(1, (gx + 0.06) / 0.25));
        nnInputs[nearest] = Math.round(level * 100) / 100;
        nnPulsePhase = 0.01;
        refreshNeuralVisuals();
      }
    },

    onPeaceGesture() {
      if (subMode === 'physical') {
        const res = runPing('pc1', 'pc2');
        return res.ok ? `Ping OK (${res.rttMs} ms)` : `Ping falló: ${res.code}`;
      }
      if (subMode === 'topology') {
        spawnPacket(0.85);
        spawnPacket(0.65);
        return 'Ráfaga de paquetes enviada';
      }
      nnInputs[0] = Math.round(Math.random() * 100) / 100;
      nnInputs[1] = Math.round(Math.random() * 100) / 100;
      nnInputs[2] = Math.round(Math.random() * 100) / 100;
      nnPulsePhase = 0.01;
      refreshNeuralVisuals();
      return 'Nuevo pulso neuronal';
    },

    update(dt, elapsed) {
      physicalGroup.visible = subMode === 'physical';
      topoGroup.visible = subMode === 'topology';
      nnGroup.visible = subMode === 'neural';

      if (subMode === 'physical') {
        const nowMs = Date.now();
        if (cableSystem) cableSystem.syncAll(netState, portAssemblyMap, physicalGroup);

        // Avanzar animación del Packet Journey
        if (journey.steps.length > 0 && cableSystem) {
          const st = journey.steps[journey.stepIdx];
          if (st) {
            const fp = netState.ports.get(st.fromPortId);
            const tp = netState.ports.get(st.toPortId);
            if (journey.playing) {
              if (fp) fp.activityAt = nowMs;
              if (tp) tp.activityAt = nowMs;
              journey.progress += dt * 1.15;
              if (journey.progress >= 1) {
                journey.progress = 0;
                if (journey.stepIdx + 1 < journey.steps.length) {
                  journey.stepIdx++;
                  updateJourneyDom();
                } else {
                  journey.playing = false;
                  cableSystem.hidePacket();
                  updateJourneyDom();
                }
              }
            }
            if (journey.playing || journey.progress > 0) {
              const curSt = journey.steps[journey.stepIdx];
              if (curSt) {
                cableSystem.renderPacketOnCable(curSt.cableId, curSt.fromEnd, journey.progress, curSt.colorHex);
              }
            }
          }
        }

        // Actualizar LEDs y pantallas de monitores de los equipos
        for (const [id, view] of deviceViews) {
          const note = id === 'pc1' ? journey.pc1Note : (id === 'pc2' ? journey.pc2Note : '');
          view.syncVisual(netState, nowMs, note);
        }
        return;
      }

      if (subMode === 'topology') {
        selRing.rotation.z += dt * 1.5;
        autoPacketTimer += dt;
        if (autoPacketTimer > 2.2 && packets.length < 3 && activeRoute.reachable) {
          autoPacketTimer = 0;
          spawnPacket(0.45);
        }

        const path = activeRoute.path;
        for (let i = packets.length - 1; i >= 0; i--) {
          const pk = packets[i];
          pk.progress += dt * pk.speed;
          if (!activeRoute.reachable || path.length < 2 || pk.progress >= 1) {
            topoGroup.remove(pk.mesh);
            packets.splice(i, 1);
            continue;
          }
          const segTotal = path.length - 1;
          const posFloat = pk.progress * segTotal;
          const seg = Math.min(segTotal - 1, Math.floor(posFloat));
          const f = posFloat - seg;
          const a = topoNodes[path[seg]];
          const b = topoNodes[path[seg + 1]];
          pk.mesh.position.set(
            a.x + (b.x - a.x) * f,
            a.y + (b.y - a.y) * f + 0.006,
            a.z + (b.z - a.z) * f,
          );
        }
      } else {
        if (nnPulsePhase > 0) {
          nnPulsePhase += dt * 1.4;
          if (nnPulsePhase > 3.2) nnPulsePhase = 0;
        }
        for (const s of nnSynapses) {
          const act = nnActivations[s.fromLayer][s.fromIdx];
          const wave = nnPulsePhase > 0 ? Math.max(0, 1 - Math.abs(nnPulsePhase - (s.fromLayer + 0.5))) : 0;
          s.line.material.opacity = Math.min(0.95, 0.14 + act * 0.42 + wave * 0.45);
        }
        for (let l = 0; l < nnNodes.length; l++) {
          for (let i = 0; i < nnNodes[l].length; i++) {
            nnNodes[l][i].mesh.position.y = nnNodes[l][i].pos.y + Math.sin(elapsed * 2 + l + i) * 0.003;
          }
        }
      }
    },

    getTelemetry() {
      if (subMode === 'physical') {
        let activeLinks = 0;
        for (const c of netState.cables.values()) {
          const pA = c.endA.portId ? netState.ports.get(c.endA.portId) : null;
          if (pA && pA.linkUp) activeLinks++;
        }
        const sw = netState.devices.get('sw1');
        const macCount = sw ? Object.keys(sw.macTable || {}).length : 0;
        const pc1 = netState.devices.get('pc1');
        const arpCount = pc1 ? Object.keys(pc1.arpTable || {}).length : 0;
        const selDev = selectedDeviceId ? netState.devices.get(selectedDeviceId) : null;
        return {
          metrics: [
            ['Equipos', String(netState.devices.size)],
            ['Cables', String(netState.cables.size)],
            ['Enlaces', `${activeLinks} UP`],
            ['MACs SW', String(macCount)],
            ['ARP PC1', String(arpCount)],
            ['Sel.', selDev ? selDev.label.replace('PC-LAB-', 'PC') : '—'],
          ],
          status: journey.lastOk === true
            ? `L1–L3 OK · ${journey.lastMessage}`
            : (journey.lastOk === false
              ? `DIAGNÓSTICO · ${journey.lastCode}`
              : `FÍSICA PBR · ${activeLinks} ENLACE(S) ACTIVOS`),
          statusKind: journey.lastOk === false ? 'warn' : 'ok',
        };
      }

      if (subMode === 'topology') {
        const failedCount = topoNodes.filter((n) => n.failed).length;
        const hops = activeRoute.reachable ? activeRoute.path.length - 1 : 0;
        const routeText = activeRoute.reachable
          ? activeRoute.path.map((id) => topoNodes[id].label).join('→')
          : 'SIN RUTA';
        return {
          metrics: [
            ['Modo', 'Dijkstra'],
            ['Saltos', activeRoute.reachable ? String(hops) : '—'],
            ['Costo', activeRoute.reachable ? `${(activeRoute.totalDistance * 100).toFixed(0)} cm` : '∞'],
            ['Activos', `${topoNodes.length - failedCount}/${topoNodes.length}`],
            ['Nodo sel.', topoNodes[selectedNode].label],
            ['Paquetes', String(packetsSent)],
          ],
          status: activeRoute.reachable
            ? `RUTA ÓPTIMA · ${routeText}`
            : 'RED PARTICIONADA · RESTAURA UN NODO',
          statusKind: activeRoute.reachable ? 'ok' : 'warn',
        };
      }

      const out = nnActivations[nnActivations.length - 1];
      return {
        metrics: [
          ['In₀', nnInputs[0].toFixed(2)],
          ['In₁', nnInputs[1].toFixed(2)],
          ['In₂', nnInputs[2].toFixed(2)],
          ['Out₀', `${Math.round(out[0] * 100)}%`],
          ['Out₁', `${Math.round(out[1] * 100)}%`],
          ['Capas', '3-4-4-2'],
        ],
        status: `PROPAGACIÓN ACTIVA · CLASE ${out[0] >= out[1] ? '0' : '1'} DOMINANTE`,
        statusKind: 'ok',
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
        const frag = document.createDocumentFragment();

        // Selector de vista del Network Lab
        frag.appendChild(mkTitle('Vista del Network Lab'));
        const viewTabs = document.createElement('div');
        viewTabs.className = 'lab-chips';
        viewTabs.append(
          mkBtn('Física PBR', () => { subMode = 'physical'; render(); }, subMode === 'physical'),
          mkBtn('Lógica', () => { subMode = 'topology'; render(); }, subMode === 'topology'),
          mkBtn('Neuronal', () => { subMode = 'neural'; render(); }, subMode === 'neural'),
        );
        frag.appendChild(viewTabs);

        if (subMode === 'physical') {
          // 1. Montaje físico y biblioteca de equipos
          frag.appendChild(mkTitle('Montaje físico (Banco ESD)'));
          const benchGrid = document.createElement('div');
          benchGrid.className = 'btn-grid';
          benchGrid.append(
            mkBtn('Banco sin cables', () => {
              stopPacketJourney();
              netState.loadInitialBench({ prewired: false });
              journey.lastOk = null;
              journey.lastCode = 'READY';
              journey.lastMessage = 'Arrastra los 4 conectores RJ45 hacia el switch y PCs.';
              render();
            }),
            mkBtn('Pre-cableado', () => {
              stopPacketJourney();
              netState.loadInitialBench({ prewired: true });
              journey.lastOk = null;
              journey.lastCode = 'LINK_UP';
              journey.lastMessage = 'PC1↔eth1 y PC2↔eth2 cableados. Ejecuta Ping o desconecta un cable.';
              render();
            }),
            mkBtn(netState.devices.has('sw1') ? 'Quitar Switch' : '+ Instalar Switch', () => {
              if (netState.devices.has('sw1')) netState.removeDevice('sw1');
              else {
                netState.installSwitch('sw1', { label: 'SW-CORE-01', pos: [0.18, 0.024, -0.15] });
                selectedDeviceId = 'sw1';
              }
              render();
            }, netState.devices.has('sw1')),
            mkBtn('+ Cable Cat6a', () => {
              if (netState.cables.size < 4) netState.addCable();
              render();
            }),
            mkBtn(netState.devices.has('pc1') ? 'Quitar PC-LAB-01' : '+ Instalar PC-01', () => {
              if (netState.devices.has('pc1')) netState.removeDevice('pc1');
              else {
                netState.installWorkstation('pc1', { label: 'PC-LAB-01', ip: '192.168.10.10', pos: [-0.07, 0.024, -0.02] });
                selectedDeviceId = 'pc1';
              }
              render();
            }, netState.devices.has('pc1')),
            mkBtn(netState.devices.has('pc2') ? 'Quitar PC-LAB-02' : '+ Instalar PC-02', () => {
              if (netState.devices.has('pc2')) netState.removeDevice('pc2');
              else {
                netState.installWorkstation('pc2', { label: 'PC-LAB-02', ip: '192.168.10.20', pos: [0.43, 0.024, -0.02] });
                selectedDeviceId = 'pc2';
              }
              render();
            }, netState.devices.has('pc2')),
            mkBtn('↶ Deshacer', () => { netState.undo(); render(); }),
            mkBtn('↷ Rehacer', () => { netState.redo(); render(); }),
          );
          frag.appendChild(benchGrid);

          // Banner guía de agarre de conectores
          const hoverNote = document.createElement('div');
          hoverNote.className = 'net-hint';
          hoverNote.textContent = 'Arrastra un conector RJ45 azul/ámbar hasta un puerto (cian). Tira de un enchufe para desconectarlo.';
          liveDom.hoverBanner = hoverNote;
          frag.appendChild(hoverNote);

          // 2. Packet Journey y pruebas de conectividad ICMP / ARP
          frag.appendChild(mkTitle('Packet Journey · Ping L1–L3'));
          const pingGrid = document.createElement('div');
          pingGrid.className = 'btn-grid';
          pingGrid.append(
            mkBtn('Ping PC1 → PC2', () => runPing('pc1', 'pc2')),
            mkBtn('Ping PC2 → PC1', () => runPing('pc2', 'pc1')),
          );
          const playBtn = mkBtn(journey.playing ? '⏸ Pausa' : '▶ Reanudar', () => {
            if (journey.steps.length === 0) return;
            journey.playing = !journey.playing;
            if (journey.playing && journey.stepIdx >= journey.steps.length - 1 && journey.progress === 0) {
              journey.stepIdx = 0;
            }
            updateJourneyDom();
          });
          playBtn.disabled = journey.steps.length === 0;
          liveDom.playBtn = playBtn;
          const stepBtn = mkBtn('⏭ Paso', () => stepPacketJourneyForward());
          stepBtn.disabled = journey.steps.length === 0;
          pingGrid.append(playBtn, stepBtn);
          frag.appendChild(pingGrid);

          const diagBox = document.createElement('div');
          diagBox.className = 'net-card';
          const diagHead = document.createElement('div');
          diagHead.className = 'net-card-head';
          const badge = document.createElement('span');
          badge.className = 'net-badge idle';
          const stepTitle = document.createElement('span');
          stepTitle.className = 'net-step-title';
          diagHead.append(badge, stepTitle);
          const diagMsg = document.createElement('div');
          diagMsg.className = 'net-msg';
          const stepHeaders = document.createElement('pre');
          stepHeaders.className = 'net-headers';
          diagBox.append(diagHead, diagMsg, stepHeaders);
          liveDom.diagBadge = badge;
          liveDom.diagMsg = diagMsg;
          liveDom.stepTitle = stepTitle;
          liveDom.stepHeaders = stepHeaders;
          frag.appendChild(diagBox);
          updateJourneyDom();

          // 3. Inspector contextual del equipo seleccionado
          frag.appendChild(mkTitle('Inspector de hardware'));
          const devTabs = document.createElement('div');
          devTabs.className = 'lab-chips';
          for (const dev of netState.devices.values()) {
            devTabs.appendChild(mkBtn(dev.label, () => {
              selectedDeviceId = dev.id;
              for (const [id, view] of deviceViews) view.setSelected(id === selectedDeviceId);
              render();
            }, dev.id === selectedDeviceId));
          }
          frag.appendChild(devTabs);

          const dev = selectedDeviceId ? netState.devices.get(selectedDeviceId) : null;
          if (dev) {
            const inspCard = document.createElement('div');
            inspCard.className = 'net-card';

            const devMeta = document.createElement('div');
            devMeta.className = 'net-msg';
            devMeta.textContent = `${dev.label} · ${dev.model}`;
            inspCard.appendChild(devMeta);

            const pwrRow = document.createElement('div');
            pwrRow.className = 'btn-grid';
            pwrRow.appendChild(mkBtn(dev.powerOn ? '⚡ Energía: ON' : '⚡ Energía: OFF', () => {
              netState.setDevicePower(dev.id, !dev.powerOn);
              render();
            }, dev.powerOn));

            if (dev.kind === 'switch') {
              pwrRow.appendChild(mkBtn('Limpiar MACs', () => {
                dev.macTable = {};
                netState.emit();
                render();
              }));
              inspCard.appendChild(pwrRow);

              // Grilla de 8 puertos RJ45 del switch
              const portGrid = document.createElement('div');
              portGrid.className = 'port-grid';
              if (!dev.portIds.includes(selectedSwitchPortId)) selectedSwitchPortId = dev.portIds[0];
              for (const pid of dev.portIds) {
                const p = netState.ports.get(pid);
                const stateTag = !p.adminUp ? '×' : (p.linkUp ? '●' : (p.occupiedBy ? '◐' : '○'));
                const btn = mkBtn(`${p.name.toUpperCase()} ${stateTag}`, () => {
                  selectedSwitchPortId = pid;
                  render();
                }, pid === selectedSwitchPortId);
                btn.className = 'port-btn ' + (!p.adminUp ? 'down' : (p.linkUp ? 'up' : ''));
                portGrid.appendChild(btn);
              }
              inspCard.appendChild(portGrid);

              const selP = netState.ports.get(selectedSwitchPortId);
              if (selP) {
                const pInfo = document.createElement('div');
                pInfo.className = 'net-msg';
                const occTxt = selP.occupiedBy ? `Cable ${selP.occupiedBy.cableId}` : 'Libre';
                pInfo.textContent = `${selP.id} · ${selP.linkUp ? 'LINK UP' : 'DOWN'} · VLAN ${selP.vlan} · ${occTxt}`;
                inspCard.appendChild(pInfo);

                const pActs = document.createElement('div');
                pActs.className = 'btn-grid';
                pActs.append(
                  mkBtn(selP.adminUp ? 'Puerto: Habilitado' : 'Puerto: Deshab.', () => {
                    netState.setPortAdmin(selP.id, !selP.adminUp);
                    render();
                  }, selP.adminUp),
                  mkBtn(`VLAN: ${selP.vlan} (Cambiar)`, () => {
                    netState.setPortVlan(selP.id, selP.vlan === 1 ? 10 : 1);
                    render();
                  }, selP.vlan !== 1),
                );
                if (selP.occupiedBy) {
                  const discBtn = mkBtn('Desconectar cable', () => {
                    netState.disconnectCableEnd(selP.occupiedBy.cableId, selP.occupiedBy.endKey);
                    render();
                  });
                  discBtn.style.gridColumn = 'span 2';
                  pActs.appendChild(discBtn);
                }
                inspCard.appendChild(pActs);
              }

              const macEntries = Object.entries(dev.macTable || {});
              const macPre = document.createElement('pre');
              macPre.className = 'net-headers';
              macPre.textContent = macEntries.length
                ? 'Tabla MAC:\n' + macEntries.map(([m, p]) => `${m} → ${p.split(':')[1]}`).join('\n')
                : 'Tabla MAC vacía (se aprende al pasar tráfico).';
              inspCard.appendChild(macPre);
            } else {
              // Estación de trabajo: configuración IPv4 / Máscara + tabla ARP
              const hostPort = netState.ports.get(dev.portIds[0]);
              pwrRow.appendChild(mkBtn(hostPort && hostPort.adminUp ? 'NIC: UP' : 'NIC: DOWN', () => {
                if (hostPort) netState.setPortAdmin(hostPort.id, !hostPort.adminUp);
                render();
              }, Boolean(hostPort && hostPort.adminUp)));
              inspCard.appendChild(pwrRow);

              const ipRow = document.createElement('div');
              ipRow.className = 'net-form-row';
              const ipLbl = document.createElement('label');
              ipLbl.textContent = 'IPv4';
              const ipInp = document.createElement('input');
              ipInp.type = 'text';
              ipInp.className = 'net-input';
              ipInp.value = dev.ip;
              ipRow.append(ipLbl, ipInp);

              const maskRow = document.createElement('div');
              maskRow.className = 'net-form-row';
              const maskLbl = document.createElement('label');
              maskLbl.textContent = 'Máscara';
              const maskInp = document.createElement('input');
              maskInp.type = 'text';
              maskInp.className = 'net-input';
              maskInp.value = dev.mask;
              maskRow.append(maskLbl, maskInp);

              const ipBtns = document.createElement('div');
              ipBtns.className = 'btn-grid';
              const applyBtn = mkBtn('Aplicar IPv4', () => {
                netState.configureHostIp(dev.id, ipInp.value, maskInp.value);
                render();
              });
              const resetIpBtn = mkBtn('IP por defecto', () => {
                netState.configureHostIp(dev.id, dev.id === 'pc1' ? '192.168.10.10' : '192.168.10.20', '255.255.255.0');
                render();
              });
              ipBtns.append(applyBtn, resetIpBtn);
              if (hostPort && hostPort.occupiedBy) {
                const discBtn = mkBtn('Desconectar RJ45', () => {
                  netState.disconnectCableEnd(hostPort.occupiedBy.cableId, hostPort.occupiedBy.endKey);
                  render();
                });
                discBtn.style.gridColumn = 'span 2';
                ipBtns.appendChild(discBtn);
              }

              const arpEntries = Object.entries(dev.arpTable || {});
              const arpPre = document.createElement('pre');
              arpPre.className = 'net-headers';
              arpPre.textContent = arpEntries.length
                ? `MAC ${hostPort?.mac}\nCaché ARP:\n` + arpEntries.map(([ip, m]) => `${ip} → ${m}`).join('\n')
                : `MAC ${hostPort?.mac}\nCaché ARP vacía.`;

              inspCard.append(ipRow, maskRow, ipBtns, arpPre);
            }
            frag.appendChild(inspCard);
          }
        } else if (subMode === 'topology') {
          liveDom.diagBadge = null;
          frag.appendChild(mkTitle('Control de tráfico y fallos (Dijkstra)'));
          const actGrid = document.createElement('div');
          actGrid.className = 'btn-grid';
          actGrid.appendChild(mkBtn('Enviar paquete', () => spawnPacket(0.75)));
          const sel = topoNodes[selectedNode];
          actGrid.appendChild(mkBtn(sel.failed ? `Restaurar ${sel.label}` : `Fallar ${sel.label}`, () => {
            sel.failed = !sel.failed;
            recomputeTopo();
            render();
          }, sel.failed));
          actGrid.appendChild(mkBtn('Cambiar nodo sel.', () => {
            selectedNode = selectedNode >= 6 ? 1 : selectedNode + 1;
            recomputeTopo();
            render();
          }));
          actGrid.appendChild(mkBtn('Restaurar topología', () => {
            DEFAULT_TOPO_NODES.forEach((d, i) => {
              topoNodes[i].x = d.x; topoNodes[i].y = d.y; topoNodes[i].z = d.z; topoNodes[i].failed = false;
            });
            recomputeTopo();
            render();
          }));
          frag.appendChild(actGrid);
        } else {
          liveDom.diagBadge = null;
          frag.appendChild(mkTitle('Entradas de la Red Neuronal'));
          for (let i = 0; i < 3; i++) {
            const slBlock = document.createElement('div');
            slBlock.className = 'slider-block';
            const head = document.createElement('div');
            head.className = 'slider-head';
            const lbl = document.createElement('label');
            lbl.textContent = `Entrada In${i}`;
            const val = document.createElement('strong');
            val.textContent = nnInputs[i].toFixed(2);
            head.append(lbl, val);
            const inp = document.createElement('input');
            inp.type = 'range'; inp.min = '0'; inp.max = '1'; inp.step = '0.05'; inp.value = String(nnInputs[i]);
            inp.oninput = () => {
              nnInputs[i] = Number(inp.value);
              val.textContent = nnInputs[i].toFixed(2);
              nnPulsePhase = 0.01;
              refreshNeuralVisuals();
            };
            slBlock.append(head, inp);
            frag.appendChild(slBlock);
          }
          const btnGrid = document.createElement('div');
          btnGrid.className = 'btn-grid';
          btnGrid.appendChild(mkBtn('Disparar pulso', () => { nnPulsePhase = 0.01; }));
          btnGrid.appendChild(mkBtn('Entradas aleatorias', () => {
            for (let i = 0; i < 3; i++) nnInputs[i] = Math.round(Math.random() * 100) / 100;
            nnPulsePhase = 0.01;
            refreshNeuralVisuals();
            render();
          }));
          frag.appendChild(btnGrid);
        }

        controlsContainer.replaceChildren(frag);
      };

      rerenderControls = render;
      render();
    },

    dispose() {
      unsubscribeNet();
      if (benchView) benchView.dispose();
      for (const view of deviceViews.values()) view.dispose();
      deviceViews.clear();
      portAssemblyMap.clear();
      if (cableSystem) cableSystem.dispose();
      if (ownMats) {
        ownMats.dispose();
        ownMats = null;
      }

      nodeGeo.dispose();
      ringGeo.dispose();
      packetGeo.dispose();
      edgeGeo.dispose();
      pathGeo.dispose();
      matSrc.dispose();
      matDst.dispose();
      matRouter.dispose();
      matFailed.dispose();
      packetMat.dispose();
      selRing.material.dispose();
      edgeLines.material.dispose();
      pathLine.material.dispose();
      for (const s of nnSynapses) {
        s.line.geometry.dispose();
        s.line.material.dispose();
      }
      for (const layer of nnNodes) {
        for (const nd of layer) nd.mesh.material.dispose();
      }
    },
  };
}
