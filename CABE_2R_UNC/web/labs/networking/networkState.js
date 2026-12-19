/**
 * Motor lógico educativo de red aislado en memoria (Capa 1, Capa 2 Ethernet/ARP/Switch, Capa 3 IPv4/ICMP).
 * No realiza ninguna operación contra redes reales; toda conectividad depende estrictamente
 * de las conexiones físicas de cables, estado de energía, estado de puertos, VLAN y subred IPv4.
 */

export function parseIpv4(ipStr) {
  const s = String(ipStr || '').trim();
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const oct = Number(p);
    if (oct < 0 || oct > 255) return null;
    num = ((num << 8) | oct) >>> 0;
  }
  return num;
}

export function isValidSubnetMask(maskStr) {
  const m = parseIpv4(maskStr);
  if (m === null || m === 0 || m === 0xffffffff) return false;
  const inv = (~m) >>> 0;
  return ((inv + 1) & inv) === 0;
}

export function sameSubnet(ipA, maskA, ipB) {
  const a = parseIpv4(ipA);
  const b = parseIpv4(ipB);
  const m = parseIpv4(maskA);
  if (a === null || b === null || m === null || !isValidSubnetMask(maskA)) return false;
  return ((a & m) >>> 0) === ((b & m) >>> 0);
}

export function isUsableHostIp(ipStr, maskStr) {
  const ip = parseIpv4(ipStr);
  const mask = parseIpv4(maskStr);
  if (ip === null || mask === null || !isValidSubnetMask(maskStr)) return false;
  const hostBits = (~mask) >>> 0;
  const hostPart = (ip & hostBits) >>> 0;
  return hostPart !== 0 && hostPart !== hostBits;
}

function makePort(deviceId, name, macSuffix, vlan = 1) {
  return {
    id: `${deviceId}:${name}`,
    deviceId,
    name,
    mac: `02:50:41:00:${macSuffix}`,
    adminUp: true,
    linkUp: false,
    vlan,
    occupiedBy: null, // { cableId, endKey } | null
    activityAt: 0,
  };
}

export class NetworkSimulationState {
  constructor() {
    this.devices = new Map();
    this.ports = new Map();
    this.cables = new Map();
    this.eventLog = [];
    this.undoStack = [];
    this.redoStack = [];
    this.cableSeq = 0;
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }

  log(level, text) {
    this.eventLog.unshift({
      time: new Date().toTimeString().slice(0, 8),
      level,
      text,
    });
    if (this.eventLog.length > 40) this.eventLog.pop();
  }

  snapshot() {
    return JSON.stringify(this.serialize());
  }

  pushUndo() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 25) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this.restore(JSON.parse(this.undoStack.pop()));
    this.log('info', 'Acción deshecha');
    this.emit();
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this.restore(JSON.parse(this.redoStack.pop()));
    this.log('info', 'Acción rehecha');
    this.emit();
    return true;
  }

  clearAll() {
    this.devices.clear();
    this.ports.clear();
    this.cables.clear();
    this.eventLog = [];
    this.cableSeq = 0;
  }

  installSwitch(id = 'sw1', opts = {}) {
    if (this.devices.has(id)) return { ok: false, code: 'EXISTS' };
    const portCount = opts.portCount || 8;
    const portIds = [];
    for (let i = 1; i <= portCount; i++) {
      const hex = i.toString(16).padStart(2, '0').toUpperCase();
      const port = makePort(id, `eth${i}`, `01:${hex}`, 1);
      this.ports.set(port.id, port);
      portIds.push(port.id);
    }
    const dev = {
      id,
      kind: 'switch',
      label: opts.label || 'SW-CORE-01',
      model: 'Parallax GS-108M (8P GbE)',
      powerOn: opts.powerOn !== false,
      portIds,
      macTable: {}, // mac -> portId
      pos: opts.pos || [0.18, 0.024, -0.14],
    };
    this.devices.set(id, dev);
    this.recomputeLinks();
    this.log('info', `Switch ${dev.label} instalado (${portCount} puertos RJ45)`);
    this.emit();
    return { ok: true, device: dev };
  }

  installWorkstation(id, opts = {}) {
    if (this.devices.has(id)) return { ok: false, code: 'EXISTS' };
    const idx = id === 'pc1' ? '10' : (id === 'pc2' ? '20' : '30');
    const port = makePort(id, 'eth0', `${idx}:01`, opts.vlan || 1);
    this.ports.set(port.id, port);
    const dev = {
      id,
      kind: 'workstation',
      label: opts.label || id.toUpperCase(),
      model: 'Parallax WS-200 Lab',
      powerOn: opts.powerOn !== false,
      ip: opts.ip || (id === 'pc1' ? '192.168.10.10' : '192.168.10.20'),
      mask: opts.mask || '255.255.255.0',
      gateway: opts.gateway || '192.168.10.1',
      portIds: [port.id],
      arpTable: {}, // ip -> mac
      pos: opts.pos || (id === 'pc1' ? [-0.07, 0.024, -0.02] : [0.43, 0.024, -0.02]),
    };
    this.devices.set(id, dev);
    this.recomputeLinks();
    this.log('info', `Estación ${dev.label} instalada (${dev.ip})`);
    this.emit();
    return { ok: true, device: dev };
  }

  removeDevice(id) {
    const dev = this.devices.get(id);
    if (!dev) return false;
    this.pushUndo();
    for (const pid of dev.portIds) {
      const p = this.ports.get(pid);
      if (p && p.occupiedBy) {
        this.disconnectCableEnd(p.occupiedBy.cableId, p.occupiedBy.endKey, { recordUndo: false });
      }
      this.ports.delete(pid);
    }
    this.devices.delete(id);
    this.recomputeLinks();
    this.log('warn', `Equipo ${dev.label} retirado del banco`);
    this.emit();
    return true;
  }

  addCable(opts = {}) {
    this.cableSeq++;
    const id = opts.id || `cable-${this.cableSeq}`;
    const palette = [0x0ea5e9, 0xf59e0b, 0x10b981, 0x94a3b8];
    const colorHex = opts.colorHex ?? palette[(this.cableSeq - 1) % palette.length];
    const offset = (this.cableSeq - 1) * 0.055;
    const cable = {
      id,
      label: opts.label || `Cat6a #${this.cableSeq}`,
      colorHex,
      maxLengthM: opts.maxLengthM || 0.72,
      endA: {
        portId: null,
        pos: opts.posA ? [...opts.posA] : [0.02 + offset, 0.032, 0.11],
      },
      endB: {
        portId: null,
        pos: opts.posB ? [...opts.posB] : [0.22 + offset, 0.032, 0.11],
      },
    };
    this.cables.set(id, cable);
    this.log('info', `Cable ${cable.label} colocado en la mesa`);
    this.emit();
    return cable;
  }

  setDevicePower(deviceId, powerOn) {
    const dev = this.devices.get(deviceId);
    if (!dev || dev.powerOn === Boolean(powerOn)) return false;
    this.pushUndo();
    dev.powerOn = Boolean(powerOn);
    if (!dev.powerOn) {
      if (dev.macTable) dev.macTable = {};
      if (dev.arpTable) dev.arpTable = {};
    }
    this.recomputeLinks();
    this.log(dev.powerOn ? 'ok' : 'warn', `${dev.label} ${dev.powerOn ? 'encendido' : 'apagado'}`);
    this.emit();
    return true;
  }

  setPortAdmin(portId, adminUp) {
    const port = this.ports.get(portId);
    if (!port) return false;
    this.pushUndo();
    port.adminUp = Boolean(adminUp);
    this.recomputeLinks();
    this.log(port.adminUp ? 'ok' : 'warn', `Puerto ${portId} ${port.adminUp ? 'habilitado' : 'deshabilitado'}`);
    this.emit();
    return true;
  }

  setPortVlan(portId, vlanId) {
    const port = this.ports.get(portId);
    const v = Math.max(1, Math.min(4094, Math.round(Number(vlanId) || 1)));
    if (!port || port.vlan === v) return false;
    this.pushUndo();
    port.vlan = v;
    const dev = this.devices.get(port.deviceId);
    if (dev && dev.macTable) dev.macTable = {};
    this.log('info', `Puerto ${portId} asignado a VLAN ${v}`);
    this.emit();
    return true;
  }

  configureHostIp(deviceId, ip, mask, gateway) {
    const dev = this.devices.get(deviceId);
    if (!dev || dev.kind !== 'workstation') return { ok: false, code: 'NOT_HOST' };
    this.pushUndo();
    dev.ip = String(ip ?? dev.ip).trim();
    if (mask !== undefined) dev.mask = String(mask).trim();
    if (gateway !== undefined) dev.gateway = String(gateway).trim();
    dev.arpTable = {};
    this.log('info', `${dev.label} configurado: ${dev.ip} / ${dev.mask}`);
    this.emit();
    return { ok: true };
  }

  connectCableEnd(cableId, endKey, portId, opts = {}) {
    const cable = this.cables.get(cableId);
    const port = this.ports.get(portId);
    if (!cable || !port || (endKey !== 'endA' && endKey !== 'endB')) {
      return { ok: false, code: 'INVALID_TARGET' };
    }
    const otherKey = endKey === 'endA' ? 'endB' : 'endA';
    if (cable[otherKey].portId === portId) {
      return { ok: false, code: 'SAME_PORT' };
    }
    if (port.occupiedBy && !(port.occupiedBy.cableId === cableId && port.occupiedBy.endKey === endKey)) {
      return { ok: false, code: 'PORT_OCCUPIED' };
    }

    if (opts.recordUndo !== false) this.pushUndo();

    // Liberar puerto previo de ese extremo si existía
    const prevPortId = cable[endKey].portId;
    if (prevPortId && this.ports.has(prevPortId)) {
      this.ports.get(prevPortId).occupiedBy = null;
    }

    cable[endKey].portId = portId;
    port.occupiedBy = { cableId, endKey };
    this.recomputeLinks();
    this.log('ok', `${cable.label} (${endKey === 'endA' ? 'A' : 'B'}) conectado a ${portId}`);
    this.emit();
    return { ok: true, linkUp: port.linkUp };
  }

  disconnectCableEnd(cableId, endKey, opts = {}) {
    const cable = this.cables.get(cableId);
    if (!cable || (endKey !== 'endA' && endKey !== 'endB')) return false;
    const prevPortId = cable[endKey].portId;
    if (!prevPortId) return false;
    if (opts.recordUndo !== false) this.pushUndo();

    const port = this.ports.get(prevPortId);
    if (port) {
      port.occupiedBy = null;
      const dev = this.devices.get(port.deviceId);
      if (dev && dev.macTable) {
        for (const [mac, pid] of Object.entries(dev.macTable)) {
          if (pid === prevPortId) delete dev.macTable[mac];
        }
      }
    }
    cable[endKey].portId = null;
    if (opts.dropPos) cable[endKey].pos = [...opts.dropPos];
    this.recomputeLinks();
    this.log('warn', `${cable.label} desconectado de ${prevPortId}`);
    this.emit();
    return true;
  }

  setCableEndFreePos(cableId, endKey, pos) {
    const cable = this.cables.get(cableId);
    if (!cable || cable[endKey].portId) return;
    cable[endKey].pos = [pos[0], pos[1], pos[2]];
  }

  recomputeLinks() {
    for (const p of this.ports.values()) p.linkUp = false;
    for (const cable of this.cables.values()) {
      const pA = cable.endA.portId ? this.ports.get(cable.endA.portId) : null;
      const pB = cable.endB.portId ? this.ports.get(cable.endB.portId) : null;
      if (!pA || !pB) continue;
      const dA = this.devices.get(pA.deviceId);
      const dB = this.devices.get(pB.deviceId);
      if (dA && dB && dA.powerOn && dB.powerOn && pA.adminUp && pB.adminUp) {
        pA.linkUp = true;
        pB.linkUp = true;
      }
    }
  }

  getPeerConnection(portId) {
    const port = this.ports.get(portId);
    if (!port || !port.occupiedBy) return null;
    const { cableId, endKey } = port.occupiedBy;
    const cable = this.cables.get(cableId);
    if (!cable) return null;
    const otherKey = endKey === 'endA' ? 'endB' : 'endA';
    const peerPortId = cable[otherKey].portId;
    if (!peerPortId) return null;
    return {
      cableId,
      fromEnd: endKey,
      toEnd: otherKey,
      fromPort: port,
      toPort: this.ports.get(peerPortId),
    };
  }

  /**
   * Simulación educativa real de Ping (L1 -> L2 ARP/Ethernet/Switch -> L3 IPv4/ICMP).
   * Nunca inventa éxitos: falla con diagnóstico exacto si hay cable suelto, equipo apagado,
   * puerto deshabilitado, VLAN incompatible, máscara/subred errónea o IP duplicada.
   */
  simulatePing(srcDeviceId, dstIpRaw) {
    const dstIp = String(dstIpRaw || '').trim();
    const src = this.devices.get(srcDeviceId);
    if (!src || src.kind !== 'workstation') {
      return { ok: false, code: 'INVALID_SOURCE', message: 'Estación de origen no instalada.', steps: [] };
    }
    if (!src.powerOn) {
      return { ok: false, code: 'DEVICE_OFF', message: `${src.label} está apagado. Enciéndelo primero.`, steps: [] };
    }
    if (!isUsableHostIp(src.ip, src.mask)) {
      return { ok: false, code: 'INVALID_IP', message: `IP o máscara inválida en ${src.label} (${src.ip} / ${src.mask}).`, steps: [] };
    }
    if (parseIpv4(dstIp) === null) {
      return { ok: false, code: 'INVALID_IP', message: `Dirección IP destino inválida: "${dstIp}".`, steps: [] };
    }

    const srcPort = this.ports.get(src.portIds[0]);
    if (!srcPort.adminUp) {
      return { ok: false, code: 'PORT_ADMIN_DOWN', message: `Interfaz ${srcPort.id} deshabilitada administrativamente.`, steps: [] };
    }
    if (!srcPort.occupiedBy) {
      return { ok: false, code: 'LINK_DOWN', message: `${src.label} no tiene cable Ethernet conectado en ${srcPort.name}.`, steps: [] };
    }

    const firstHop = this.getPeerConnection(srcPort.id);
    if (!firstHop || !firstHop.toPort) {
      return { ok: false, code: 'LINK_DOWN', message: `El otro extremo del cable de ${src.label} está suelto.`, steps: [] };
    }
    const peerDev = this.devices.get(firstHop.toPort.deviceId);
    if (!peerDev || !peerDev.powerOn) {
      return { ok: false, code: 'DEVICE_OFF', message: `Sin enlace físico: ${peerDev ? peerDev.label : 'equipo vecino'} está apagado.`, steps: [] };
    }
    if (!firstHop.toPort.adminUp || !srcPort.linkUp) {
      return { ok: false, code: 'PORT_ADMIN_DOWN', message: `Puerto vecino ${firstHop.toPort.id} está deshabilitado.`, steps: [] };
    }

    // Buscar ruta física L2 por enlaces activos (soportando conexión directa PC-PC o vía Switch)
    const visitedPorts = new Set([srcPort.id]);
    const queue = [{ deviceId: src.id, ingressPortId: null, hops: [] }];
    const reachableHosts = [];
    let vlanBlockedTarget = null;

    while (queue.length > 0) {
      const cur = queue.shift();
      const dev = this.devices.get(cur.deviceId);
      if (!dev || !dev.powerOn) continue;

      if (dev.id !== src.id && dev.kind === 'workstation') {
        reachableHosts.push({ device: dev, hops: cur.hops });
        continue;
      }

      const ingressVlan = cur.ingressPortId ? this.ports.get(cur.ingressPortId).vlan : null;
      for (const pid of dev.portIds) {
        if (pid === cur.ingressPortId) continue;
        const p = this.ports.get(pid);
        if (!p || !p.adminUp) continue;
        const conn = this.getPeerConnection(pid);
        if (!conn || !conn.toPort || visitedPorts.has(conn.toPort.id)) continue;
        const nextDev = this.devices.get(conn.toPort.deviceId);

        // Si es switch y las VLAN de entrada y salida no coinciden, bloquear reenvío L2
        if (dev.kind === 'switch' && ingressVlan !== null && p.vlan !== ingressVlan) {
          if (nextDev && nextDev.kind === 'workstation' && nextDev.ip === dstIp) {
            vlanBlockedTarget = { host: nextDev, inVlan: ingressVlan, outVlan: p.vlan };
          }
          continue;
        }
        if (!p.linkUp || !nextDev || !nextDev.powerOn) continue;

        visitedPorts.add(conn.toPort.id);
        queue.push({
          deviceId: nextDev.id,
          ingressPortId: conn.toPort.id,
          hops: [...cur.hops, {
            cableId: conn.cableId,
            fromEnd: conn.fromEnd,
            toEnd: conn.toEnd,
            fromPortId: conn.fromPort.id,
            toPortId: conn.toPort.id,
            fromDeviceId: dev.id,
            toDeviceId: nextDev.id,
          }],
        });
      }
    }

    // Detectar conflicto de IP duplicada entre hosts alcanzables
    const dupWithSrc = reachableHosts.find((h) => h.device.ip === src.ip);
    if (dupWithSrc) {
      return {
        ok: false,
        code: 'IP_CONFLICT',
        message: `Conflicto de IP duplicada: ${src.label} y ${dupWithSrc.device.label} usan ${src.ip}.`,
        steps: [],
      };
    }

    if (!sameSubnet(src.ip, src.mask, dstIp)) {
      return {
        ok: false,
        code: 'SUBNET_MISMATCH',
        message: `${dstIp} está fuera de la subred de ${src.label} (${src.ip} / ${src.mask}) y no hay router L3 en línea.`,
        steps: [],
      };
    }

    if (vlanBlockedTarget) {
      return {
        ok: false,
        code: 'VLAN_MISMATCH',
        message: `Tráfico bloqueado en switch: ${src.label} en VLAN ${vlanBlockedTarget.inVlan} vs ${vlanBlockedTarget.host.label} en VLAN ${vlanBlockedTarget.outVlan}.`,
        steps: [],
      };
    }

    const targetEntry = reachableHosts.find((h) => h.device.ip === dstIp);
    if (!targetEntry) {
      // Comprobar si existe un host con esa IP pero está apagado o desconectado para diagnóstico claro
      const offlineMatch = [...this.devices.values()].find((d) => d.kind === 'workstation' && d.id !== src.id && d.ip === dstIp);
      if (offlineMatch && !offlineMatch.powerOn) {
        return { ok: false, code: 'DEVICE_OFF', message: `${offlineMatch.label} (${dstIp}) está apagado.`, steps: [] };
      }
      if (offlineMatch) {
        const dp = this.ports.get(offlineMatch.portIds[0]);
        if (dp && !dp.adminUp) {
          return { ok: false, code: 'PORT_ADMIN_DOWN', message: `Puerto ${dp.id} en ${offlineMatch.label} está deshabilitado.`, steps: [] };
        }
        return { ok: false, code: 'LINK_DOWN', message: `${offlineMatch.label} (${dstIp}) no tiene enlace activo hacia el switch.`, steps: [] };
      }
      return { ok: false, code: 'HOST_UNREACHABLE', message: `Sin respuesta ARP para ${dstIp} (host inalcanzable).`, steps: [] };
    }

    const dst = targetEntry.device;
    if (!sameSubnet(dst.ip, dst.mask, src.ip)) {
      return {
        ok: false,
        code: 'SUBNET_MISMATCH',
        message: `Máscara incompatible en ${dst.label} (${dst.ip} / ${dst.mask}): no puede responder a ${src.ip}.`,
        steps: [],
      };
    }

    // Construir recorrido real (Packet Journey) y actualizar tablas MAC y ARP
    const dstPort = this.ports.get(dst.portIds[0]);
    const steps = [];
    const now = Date.now();

    // Aprendizaje MAC en switches intermedios
    for (const hop of targetEntry.hops) {
      const toDev = this.devices.get(hop.toDeviceId);
      if (toDev && toDev.kind === 'switch') {
        toDev.macTable[srcPort.mac] = hop.toPortId;
      }
      this.ports.get(hop.fromPortId).activityAt = now;
      this.ports.get(hop.toPortId).activityAt = now;
    }

    const needsArp = src.arpTable[dst.ip] !== dstPort.mac;
    if (needsArp) {
      for (const hop of targetEntry.hops) {
        steps.push({
          ...hop,
          layer: 'L2 · ARP',
          protocol: 'ARP Request',
          colorHex: 0xffb020,
          summary: `¿Quién tiene ${dst.ip}? Broadcast desde ${src.label}`,
          headers: {
            L1: `Señal eléctrica 1000BASE-T · ${hop.fromPortId} → ${hop.toPortId}`,
            L2: `Ethernet SRC ${srcPort.mac} → DST FF:FF:FF:FF:FF:FF`,
            ARP: `Opcode 1 (Request) · Sender ${src.ip} → Target ${dst.ip}`,
          },
        });
      }
      const reverseHops = [...targetEntry.hops].reverse().map((h) => ({
        cableId: h.cableId,
        fromEnd: h.toEnd,
        toEnd: h.fromEnd,
        fromPortId: h.toPortId,
        toPortId: h.fromPortId,
        fromDeviceId: h.toDeviceId,
        toDeviceId: h.fromDeviceId,
      }));
      for (const hop of reverseHops) {
        const toDev = this.devices.get(hop.toDeviceId);
        if (toDev && toDev.kind === 'switch') toDev.macTable[dstPort.mac] = hop.toPortId;
        steps.push({
          ...hop,
          layer: 'L2 · ARP',
          protocol: 'ARP Reply',
          colorHex: 0xffb020,
          summary: `${dst.ip} está en ${dstPort.mac} (Unicast)`,
          headers: {
            L1: `Señal 1000BASE-T · ${hop.fromPortId} → ${hop.toPortId}`,
            L2: `Ethernet SRC ${dstPort.mac} → DST ${srcPort.mac}`,
            ARP: `Opcode 2 (Reply) · ${dst.ip} = ${dstPort.mac}`,
          },
        });
      }
      src.arpTable[dst.ip] = dstPort.mac;
      dst.arpTable[src.ip] = srcPort.mac;
    }

    // ICMP Echo Request (ida)
    for (const hop of targetEntry.hops) {
      steps.push({
        ...hop,
        layer: 'L3 · ICMP',
        protocol: 'ICMP Echo Request',
        colorHex: 0x00e5ff,
        summary: `Ping ${src.ip} → ${dst.ip} (por ${hop.fromPortId})`,
        headers: {
          L1: `Cat6a · ${hop.fromPortId} → ${hop.toPortId}`,
          L2: `Ethernet ${srcPort.mac} → ${dstPort.mac}`,
          L3: `IPv4 ${src.ip} → ${dst.ip} · TTL 64 · Proto 1 (ICMP)`,
          ICMP: 'Type 8 (Echo Request) · 32 bytes',
        },
      });
    }

    // ICMP Echo Reply (vuelta)
    const replyHops = [...targetEntry.hops].reverse().map((h) => ({
      cableId: h.cableId,
      fromEnd: h.toEnd,
      toEnd: h.fromEnd,
      fromPortId: h.toPortId,
      toPortId: h.fromPortId,
      fromDeviceId: h.toDeviceId,
      toDeviceId: h.fromDeviceId,
    }));
    for (const hop of replyHops) {
      const toDev = this.devices.get(hop.toDeviceId);
      if (toDev && toDev.kind === 'switch') toDev.macTable[dstPort.mac] = hop.toPortId;
      steps.push({
        ...hop,
        layer: 'L3 · ICMP',
        protocol: 'ICMP Echo Reply',
        colorHex: 0x34d399,
        summary: `Respuesta ${dst.ip} → ${src.ip} (OK)`,
        headers: {
          L1: `Cat6a · ${hop.fromPortId} → ${hop.toPortId}`,
          L2: `Ethernet ${dstPort.mac} → ${srcPort.mac}`,
          L3: `IPv4 ${dst.ip} → ${src.ip} · TTL 64 · Proto 1 (ICMP)`,
          ICMP: 'Type 0 (Echo Reply) · 32 bytes',
        },
      });
    }

    const rttMs = Math.round((targetEntry.hops.length * 0.42 + (needsArp ? 0.35 : 0)) * 100) / 100;
    this.log('ok', `Ping OK ${src.ip} → ${dst.ip} (${rttMs} ms · ${needsArp ? 'con ARP' : 'ARP en caché'})`);
    this.emit();
    return {
      ok: true,
      code: 'OK',
      rttMs,
      usedArp: needsArp,
      message: `Respuesta desde ${dst.ip}: bytes=32 tiempo=${rttMs} ms TTL=64`,
      steps,
    };
  }

  /**
   * Crea el banco de pruebas inicial listo para cablear físicamente (Switch + PC1 + PC2 + 2 cables Cat6a).
   */
  loadInitialBench({ prewired = false } = {}) {
    this.clearAll();
    this.installSwitch('sw1', { label: 'SW-CORE-01', pos: [0.18, 0.024, -0.15] });
    this.installWorkstation('pc1', { label: 'PC-LAB-01', ip: '192.168.10.10', pos: [-0.07, 0.024, -0.02] });
    this.installWorkstation('pc2', { label: 'PC-LAB-02', ip: '192.168.10.20', pos: [0.43, 0.024, -0.02] });

    const c1 = this.addCable({
      label: 'Cat6a Cyan',
      colorHex: 0x0ea5e9,
      posA: [-0.02, 0.032, 0.115],
      posB: [0.11, 0.032, 0.04],
    });
    const c2 = this.addCable({
      label: 'Cat6a Amber',
      colorHex: 0xf59e0b,
      posA: [0.38, 0.032, 0.115],
      posB: [0.25, 0.032, 0.04],
    });

    if (prewired) {
      this.connectCableEnd(c1.id, 'endA', 'pc1:eth0', { recordUndo: false });
      this.connectCableEnd(c1.id, 'endB', 'sw1:eth1', { recordUndo: false });
      this.connectCableEnd(c2.id, 'endA', 'pc2:eth0', { recordUndo: false });
      this.connectCableEnd(c2.id, 'endB', 'sw1:eth2', { recordUndo: false });
    }
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.emit();
  }

  serialize() {
    return {
      schema: 'parallax.network.v2',
      cableSeq: this.cableSeq,
      devices: [...this.devices.values()].map((d) => ({
        ...d,
        portIds: [...d.portIds],
        pos: [...d.pos],
        macTable: d.macTable ? { ...d.macTable } : undefined,
        arpTable: d.arpTable ? { ...d.arpTable } : undefined,
      })),
      ports: [...this.ports.values()].map((p) => ({
        ...p,
        occupiedBy: p.occupiedBy ? { ...p.occupiedBy } : null,
      })),
      cables: [...this.cables.values()].map((c) => ({
        ...c,
        endA: { portId: c.endA.portId, pos: [...c.endA.pos] },
        endB: { portId: c.endB.portId, pos: [...c.endB.pos] },
      })),
    };
  }

  restore(data) {
    this.clearAll();
    this.cableSeq = data.cableSeq || 0;
    for (const d of data.devices || []) this.devices.set(d.id, d);
    for (const p of data.ports || []) this.ports.set(p.id, p);
    for (const c of data.cables || []) this.cables.set(c.id, c);
    this.recomputeLinks();
  }
}
