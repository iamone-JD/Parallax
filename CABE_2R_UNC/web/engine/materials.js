/**
 * Parallax Rendering Engine — Biblioteca reutilizable de materiales PBR con microtexturas procedurales.
 * Genera mapas de rugosidad, grano cepillado, recubrimiento técnico, trazas PCB y mesa ESD
 * en CanvasTexture con gestión completa de memoria (dispose()).
 */

function makeSeededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function createBrushedTextures(THREE, size, seed, horizontal = true) {
  const rand = makeSeededRand(seed);
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');

  rctx.fillStyle = 'rgb(112,112,112)';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = 'rgb(128,128,128)';
  bctx.fillRect(0, 0, size, size);

  const streaks = size * 3;
  for (let i = 0; i < streaks; i++) {
    const pos = Math.floor(rand() * size);
    const valR = Math.floor(82 + rand() * 68);
    const valB = Math.floor(110 + rand() * 36);
    rctx.fillStyle = `rgba(${valR},${valR},${valR},0.28)`;
    bctx.fillStyle = `rgba(${valB},${valB},${valB},0.25)`;
    if (horizontal) {
      rctx.fillRect(0, pos, size, 1);
      bctx.fillRect(0, pos, size, 1);
    } else {
      rctx.fillRect(pos, 0, 1, size);
      bctx.fillRect(pos, 0, 1, size);
    }
  }

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  for (const t of [roughTex, bumpTex]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2, 2);
  }
  return { roughTex, bumpTex };
}

function createMicroGrainTexture(THREE, size, seed, baseGray = 148, spread = 28) {
  const rand = makeSeededRand(seed);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(baseGray + (rand() - 0.5) * spread)));
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createPcbTexture(THREE, size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0d2b24';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#1f6e59';
  ctx.lineWidth = Math.max(1, size / 128);
  const step = size / 12;
  for (let i = 1; i < 12; i++) {
    ctx.beginPath();
    ctx.moveTo(0, i * step);
    ctx.lineTo(size * 0.45, i * step);
    ctx.lineTo(size * 0.55, ((i + 1) % 12) * step);
    ctx.lineTo(size, ((i + 1) % 12) * step);
    ctx.stroke();
  }
  ctx.fillStyle = '#d4a353';
  for (let y = step; y < size; y += step * 2) {
    for (let x = step; x < size; x += step * 2) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.5, size / 85), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createWorkbenchTexture(THREE, size) {
  const c = document.createElement('canvas');
  c.width = size * 2;
  c.height = size;
  const ctx = c.getContext('2d');
  const w = c.width;
  const h = c.height;

  // Tapete ESD antiestático gris grafito técnico con marcas de medición sobrias
  ctx.fillStyle = '#141921';
  ctx.fillRect(0, 0, w, h);

  const rand = makeSeededRand(4242);
  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  for (let i = 0; i < w * 2; i++) {
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }

  // Cuadrícula fina cada 5 cm (80 x 40 cm representativos)
  ctx.strokeStyle = 'rgba(130, 165, 190, 0.14)';
  ctx.lineWidth = 1;
  const stepX = w / 16;
  const stepY = h / 8;
  for (let x = stepX; x < w; x += stepX) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = stepY; y < h; y += stepY) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Marco perimetral y serigrafía discreta de laboratorio
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = 'rgba(200, 225, 240, 0.35)';
  ctx.font = `600 ${Math.max(10, Math.round(h / 26))}px ui-monospace, monospace`;
  ctx.fillText('PARALLAX LAB // ESD WORKBENCH 0.78 × 0.44 m', 22, h - 18);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Construye la biblioteca PBR compartida calibrada según el perfil gráfico activo.
 */
export function createMaterialLibrary(THREE, profile) {
  const texSize = profile.textureSize || 256;
  const textures = [];
  const materials = [];

  const brushed = createBrushedTextures(THREE, texSize, 101, true);
  const grain = createMicroGrainTexture(THREE, texSize, 202, 152, 32);
  const rubberGrain = createMicroGrainTexture(THREE, texSize, 303, 220, 24);
  const pcbTex = createPcbTexture(THREE, texSize);
  const benchTex = createWorkbenchTexture(THREE, texSize);
  textures.push(brushed.roughTex, brushed.bumpTex, grain, rubberGrain, pcbTex, benchTex);

  const reg = (m) => {
    materials.push(m);
    return m;
  };

  const lib = {
    anodizedAluminum: reg(new THREE.MeshStandardMaterial({
      color: 0x1d232d,
      metalness: 0.84,
      roughness: 0.36,
      roughnessMap: brushed.roughTex,
      bumpMap: brushed.bumpTex,
      bumpScale: 0.0012,
    })),

    industrialSteel: reg(new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      metalness: 0.88,
      roughness: 0.32,
      roughnessMap: brushed.roughTex,
      bumpMap: brushed.bumpTex,
      bumpScale: 0.0015,
    })),

    brushedSteel: reg(new THREE.MeshStandardMaterial({
      color: 0x9aa4b2,
      metalness: 0.92,
      roughness: 0.26,
      roughnessMap: brushed.roughTex,
      bumpMap: brushed.bumpTex,
      bumpScale: 0.0014,
    })),

    titanium: reg(new THREE.MeshStandardMaterial({
      color: 0x6f7a88,
      metalness: 0.88,
      roughness: 0.30,
      roughnessMap: brushed.roughTex,
    })),

    technicalAbs: reg(new THREE.MeshStandardMaterial({
      color: 0x202630,
      metalness: 0.06,
      roughness: 0.62,
      roughnessMap: grain,
      bumpMap: grain,
      bumpScale: 0.0008,
    })),

    darkCavity: reg(new THREE.MeshStandardMaterial({
      color: 0x070a0f,
      metalness: 0.15,
      roughness: 0.85,
    })),

    rubber: reg(new THREE.MeshStandardMaterial({
      color: 0x14171d,
      metalness: 0.02,
      roughness: 0.88,
      roughnessMap: rubberGrain,
    })),

    copper: reg(new THREE.MeshStandardMaterial({
      color: 0xd9a14a,
      metalness: 0.95,
      roughness: 0.22,
    })),

    pcb: reg(new THREE.MeshStandardMaterial({
      map: pcbTex,
      metalness: 0.22,
      roughness: 0.48,
    })),

    glass: reg(profile.physicalGlass
      ? new THREE.MeshPhysicalMaterial({
        color: 0xcbe8f5,
        metalness: 0.05,
        roughness: 0.08,
        transmission: 0.68,
        thickness: 0.006,
        ior: 1.5,
        transparent: true,
        opacity: 0.88,
      })
      : new THREE.MeshStandardMaterial({
        color: 0x9ec5d8,
        metalness: 0.15,
        roughness: 0.14,
        transparent: true,
        opacity: 0.34,
      })),

    acrylicClear: reg(new THREE.MeshStandardMaterial({
      color: 0xe6f2f8,
      metalness: 0.05,
      roughness: 0.18,
      transparent: true,
      opacity: 0.62,
    })),

    workbenchSurface: reg(new THREE.MeshStandardMaterial({
      map: benchTex,
      roughness: 0.78,
      metalness: 0.08,
      roughnessMap: grain,
    })),

    /**
     * Crea un material aislado de cable Cat6a con textura mate realista.
     * La instancia devuelta pertenece al llamador (debe llamar .dispose() al destruir el cable).
     */
    createCableJacket(colorHex) {
      return new THREE.MeshStandardMaterial({
        color: colorHex,
        metalness: 0.04,
        roughness: 0.56,
        roughnessMap: rubberGrain,
      });
    },

    /**
     * Crea un material LED controlado (brillo limpio sin quemar el detalle del equipo).
     * La instancia devuelta pertenece al llamador (debe llamar .dispose() al destruir el puerto/equipo).
     */
    createLedMaterial(offColor = 0x1b242f) {
      return new THREE.MeshStandardMaterial({
        color: offColor,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        roughness: 0.25,
        metalness: 0.1,
      });
    },

    dispose() {
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };

  return lib;
}
