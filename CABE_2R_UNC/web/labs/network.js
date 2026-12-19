/**
 * Laboratorio Holográfico: Red 3D Maleable (Topología + Dijkstra y Red Neuronal 3D).
 * Permite agarrar y mover nodos en el espacio 3D con recálculo en vivo de la ruta más corta,
 * simulación de fallos de nodo y propagación de activaciones por capas.
 * Construcción DOM segura (solo nodos); unidades en metros dentro de workspaceRoot.
 */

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
  // Capa 3 -> 4
  [
    { w: [1.8, -0.7, 0.9], bias: -0.6 },
    { w: [-0.9, 1.9, 0.5], bias: -0.5 },
    { w: [0.6, 0.8, 1.7], bias: -0.9 },
    { w: [1.1, 1.2, -1.3], bias: -0.4 },
  ],
  // Capa 4 -> 4
  [
    { w: [1.5, -0.6, 0.8, 0.4], bias: -0.7 },
    { w: [-0.5, 1.6, 0.9, -0.7], bias: -0.5 },
    { w: [0.9, 0.7, -0.8, 1.5], bias: -0.6 },
    { w: [-0.8, 1.1, 1.4, 0.5], bias: -0.8 },
  ],
  // Capa 4 -> 2
  [
    { w: [1.9, -1.1, 1.2, -0.6], bias: -0.5 },
    { w: [-1.0, 1.8, -0.7, 1.5], bias: -0.4 },
  ],
];

export function createNetworkLab(THREE) {
  const root = new THREE.Group();
  const topoGroup = new THREE.Group();
  const nnGroup = new THREE.Group();
  root.add(topoGroup, nnGroup);

  let subMode = 'topology'; // 'topology' | 'neural'
  let selectedNode = 3;     // R3 (nodo central) seleccionado para fallar/mover
  let grabbedNode = -1;
  let packetsSent = 0;

  // --- Submodo 1: Topología maleable + Dijkstra ---
  const topoNodes = DEFAULT_TOPO_NODES.map((n) => ({ ...n, failed: false }));
  const nodeGeo = new THREE.SphereGeometry(0.017, 20, 20);
  const ringGeo = new THREE.TorusGeometry(0.025, 0.0022, 10, 32);

  const matSrc = new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x059669, emissiveIntensity: 0.85, roughness: 0.25 });
  const matDst = new THREE.MeshStandardMaterial({ color: 0xffcc1a, emissive: 0xd97706, emissiveIntensity: 0.85, roughness: 0.25 });
  const matRouter = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0e7490, emissiveIntensity: 0.65, roughness: 0.25 });
  const matFailed = new THREE.MeshStandardMaterial({ color: 0xf87171, emissive: 0x991b1b, emissiveIntensity: 0.75, roughness: 0.4 });
  const selRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0.9 }));
  selRing.rotation.x = Math.PI / 2;
  topoGroup.add(selRing);

  const topoMeshes = topoNodes.map((n, i) => {
    const m = new THREE.Mesh(nodeGeo, i === 0 ? matSrc : (i === 7 ? matDst : matRouter));
    m.position.set(n.x, n.y, n.z);
    topoGroup.add(m);
    return m;
  });

  // Aristas generales + aristas de ruta óptima (preasignadas, 0 GC)
  const edgePos = new Float32Array(DEFAULT_TOPO_EDGES.length * 6);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePos, 3));
  const edgeLines = new THREE.LineSegments(
    edgeGeo,
    new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.34 }),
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

  // Paquetes de datos viajando por la ruta óptima
  const packetGeo = new THREE.SphereGeometry(0.009, 14, 14);
  const packetMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const packets = []; // { mesh, progress, speed }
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

  // --- Submodo 2: Red Neuronal 3D (3 -> 4 -> 4 -> 2) ---
  const nnInputs = [0.9, 0.25, 0.75];
  const nnLayerSizes = [3, 4, 4, 2];
  const nnLayerX = [0.00, 0.13, 0.26, 0.39];
  const nnNodes = []; // [layer][idx] -> { pos, mesh }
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
        color: 0x22d3ee,
        emissive: 0x22d3ee,
        emissiveIntensity: 0.6,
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
          color: weight >= 0 ? 0x0fc7a3 : 0xff6a1a,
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
        m.material.emissiveIntensity = 0.2 + act * 1.1;
        m.material.color.setHex(act > 0.6 ? 0xffcc1a : 0x22d3ee);
      }
    }
  }

  nnGroup.visible = false;
  recomputeTopo();
  refreshNeuralVisuals();
  spawnPacket(0.45);

  let autoPacketTimer = 0;

  return {
    id: 'network',
    name: 'Red 3D',
    root,
    defaultCamera: { pos: [0.20, 0.38, 0.44], target: [0.19, 0.14, -0.09] },
    topCamera: { pos: [0.19, 0.68, -0.089], target: [0.19, 0.14, -0.09] },
    hintText: 'Arrastra o pellizca cualquier nodo de la red para moverlo en 3D y recalcular Dijkstra en vivo. Gesto ✌️ lanza paquetes o activa pulsos.',

    onGrab(localXCm, localYCm, active) {
      const gx = localXCm * 0.01;
      const gz = -localYCm * 0.01;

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
        // En Red Neuronal: tocar/arrastrar cerca de una neurona de entrada modula su señal 0..1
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
      if (subMode === 'topology') {
        spawnPacket(0.85);
        spawnPacket(0.65);
        return '🕸️ Ráfaga de paquetes enviada';
      }
      nnInputs[0] = Math.round(Math.random() * 100) / 100;
      nnInputs[1] = Math.round(Math.random() * 100) / 100;
      nnInputs[2] = Math.round(Math.random() * 100) / 100;
      nnPulsePhase = 0.01;
      refreshNeuralVisuals();
      return '🧠 Nuevo pulso neuronal';
    },

    update(dt, elapsed) {
      topoGroup.visible = subMode === 'topology';
      nnGroup.visible = subMode === 'neural';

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
        frag.appendChild(mkTitle('Tipo de red 3D'));
        const modeGrid = document.createElement('div');
        modeGrid.className = 'btn-grid';
        modeGrid.appendChild(mkBtn('Topología (Dijkstra)', () => { subMode = 'topology'; render(); }, subMode === 'topology'));
        modeGrid.appendChild(mkBtn('Red Neuronal 3D', () => { subMode = 'neural'; render(); }, subMode === 'neural'));
        frag.appendChild(modeGrid);

        if (subMode === 'topology') {
          frag.appendChild(mkTitle('Control de tráfico y fallos'));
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
        container.replaceChildren(frag);
      };
      render();
    },

    dispose() {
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
