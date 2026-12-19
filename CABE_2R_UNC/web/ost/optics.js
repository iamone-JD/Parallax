/**
 * Parallax Optical See-Through (OST) Engine — Proyección reflejada por Beam Splitter a 45°.
 * Gestiona perfiles de micro-pantallas (OLED 0.96", Round LCD 0.71", IPS 1.28", Micro-OLED 720p),
 * fondo negro puro (#000000) para transparencia OLED, espejo horizontal (mirrorX),
 * paletas fotópicas de alto contraste (cian / verde) y captura MJPEG compacta para streaming UDP.
 */

export const OST_PRESETS = {
  off: {
    id: 'off',
    label: 'Monitor normal',
    width: 0,
    height: 0,
    monochrome: false,
    streamFps: 0,
    jpegQuality: 0.7,
    defaultMirrorX: false,
    defaultBlackBg: false,
  },
  oled_128x64: {
    id: 'oled_128x64',
    label: 'OLED 0.96" (128×64)',
    width: 128,
    height: 64,
    monochrome: true,
    streamFps: 20,
    jpegQuality: 0.6,
    defaultMirrorX: true,
    defaultBlackBg: true,
  },
  lcd_160x160: {
    id: 'lcd_160x160',
    label: 'LCD 0.71" (160×160)',
    width: 160,
    height: 160,
    monochrome: false,
    streamFps: 24,
    jpegQuality: 0.65,
    defaultMirrorX: true,
    defaultBlackBg: true,
  },
  ips_240x240: {
    id: 'ips_240x240',
    label: 'IPS 1.28" (240×240 · ESP32-S3)',
    width: 240,
    height: 240,
    monochrome: false,
    streamFps: 25,
    jpegQuality: 0.68,
    defaultMirrorX: true,
    defaultBlackBg: true,
  },
  micro_oled_720p: {
    id: 'micro_oled_720p',
    label: 'Micro-OLED 720p (HDMI)',
    width: 1280,
    height: 720,
    monochrome: false,
    streamFps: 30,
    jpegQuality: 0.78,
    defaultMirrorX: true,
    defaultBlackBg: true,
  },
};

export const OST_PALETTES = {
  standard: {
    id: 'standard',
    label: 'PBR Estándar',
    cssFilter: 'none',
    accentHex: 0x00e5ff,
  },
  ost_cyan: {
    id: 'ost_cyan',
    label: 'OST Cian (70/30)',
    cssFilter: 'contrast(1.28) saturate(1.18) brightness(1.08)',
    accentHex: 0x00e5ff,
  },
  ost_green: {
    id: 'ost_green',
    label: 'OST Verde Fotópico',
    cssFilter: 'contrast(1.32) hue-rotate(-36deg) saturate(1.25) brightness(1.1)',
    accentHex: 0x00ff88,
  },
};

export function getOstPreset(presetId) {
  return OST_PRESETS[presetId] || OST_PRESETS.off;
}

export function getOstPalette(paletteId) {
  return OST_PALETTES[paletteId] || OST_PALETTES.standard;
}

/**
 * Construye la configuración óptica activa garantizando invariantes de reflexión 45°.
 */
export function createOstConfig(overrides = {}) {
  const preset = getOstPreset(overrides.presetId || 'off');
  const active = preset.id !== 'off';
  return {
    presetId: preset.id,
    active,
    mirrorX: overrides.mirrorX !== undefined ? Boolean(overrides.mirrorX) : preset.defaultMirrorX,
    mirrorY: Boolean(overrides.mirrorY),
    blackBg: overrides.blackBg !== undefined ? Boolean(overrides.blackBg) : preset.defaultBlackBg,
    paletteId: overrides.paletteId || (active ? 'ost_cyan' : 'standard'),
    calibrationReticle: Boolean(overrides.calibrationReticle),
  };
}

/**
 * Aplica transformación óptica (espejo horizontal para divisor de haz a 45°,
 * fondo negro puro #000000 para transparencia OLED y filtro fotópico) al canvas y escena.
 */
export function applyOstVisuals(canvasEl, scene, THREE, config, defaultBgHex = 0x0B0D10) {
  const preset = getOstPreset(config.presetId);
  const palette = getOstPalette(config.paletteId);

  if (canvasEl && canvasEl.style) {
    const sx = config.mirrorX ? -1 : 1;
    const sy = config.mirrorY ? -1 : 1;
    canvasEl.style.transform = (sx === 1 && sy === 1) ? 'none' : `scale(${sx}, ${sy})`;

    const filters = [];
    if (palette.cssFilter && palette.cssFilter !== 'none') filters.push(palette.cssFilter);
    if (preset.monochrome) filters.push('grayscale(1) contrast(1.45)');
    canvasEl.style.filter = filters.length ? filters.join(' ') : 'none';
  }

  if (scene && THREE && scene.background !== null) {
    const bgHex = (config.active || config.blackBg) ? 0x000000 : defaultBgHex;
    scene.background = new THREE.Color(bgHex);
  }

  return { preset, palette };
}

/**
 * Crea un capturador reutilizable de fotogramas JPEG compactos (240x240 / 160x160 / 128x64)
 * para enviar por red local hacia la Estación Maestra (streaming MJPEG/UDP a lentes ESP32-S3).
 */
export function createOstFrameEncoder() {
  let scratchCanvas = null;
  let scratchCtx = null;

  function ensureCanvas(w, h) {
    if (!scratchCanvas) {
      scratchCanvas = document.createElement('canvas');
      scratchCtx = scratchCanvas.getContext('2d');
    }
    if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
      scratchCanvas.width = w;
      scratchCanvas.height = h;
    }
    return { canvas: scratchCanvas, ctx: scratchCtx };
  }

  return {
    captureJpegBlob(sourceCanvas, config) {
      const preset = getOstPreset(config.presetId);
      const outW = preset.width > 0 ? Math.min(preset.width, 640) : 240;
      const outH = preset.height > 0 ? Math.min(preset.height, 360) : 240;
      const quality = preset.jpegQuality || 0.68;
      const { canvas, ctx } = ensureCanvas(outW, outH);

      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      if (config.mirrorX || config.mirrorY) {
        ctx.translate(config.mirrorX ? outW : 0, config.mirrorY ? outH : 0);
        ctx.scale(config.mirrorX ? -1 : 1, config.mirrorY ? -1 : 1);
      }

      // Recorte centrado respetando relación de aspecto del micro-display
      const sw = sourceCanvas.width || 1;
      const sh = sourceCanvas.height || 1;
      const srcAspect = sw / sh;
      const dstAspect = outW / outH;
      let sx = 0;
      let sy = 0;
      let cw = sw;
      let ch = sh;
      if (srcAspect > dstAspect) {
        cw = sh * dstAspect;
        sx = (sw - cw) * 0.5;
      } else {
        ch = sw / dstAspect;
        sy = (sh - ch) * 0.5;
      }
      ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, outW, outH);
      ctx.restore();

      return new Promise((resolve) => {
        if (!canvas.toBlob) {
          resolve(null);
          return;
        }
        canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
      });
    },
  };
}
