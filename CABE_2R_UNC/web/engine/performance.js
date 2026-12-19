/**
 * Parallax Rendering Engine — Perfiles gráficos adaptativos y monitor de rendimiento GPU.
 * Diseñado para escalar desde iPhone 8 Plus (iOS 16.7, 3 GB RAM -> LITE)
 * hasta escritorio / NVIDIA RTX 3050 (BALANCED / ULTRA).
 */

export const GRAPHICS_PROFILES = {
  LITE: {
    id: 'LITE',
    label: 'Lite (30 FPS móvil)',
    maxPixelRatio: 1.25,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    envIntensity: 0.7,
    bloom: false,
    bloomStrength: 0.0,
    bloomThreshold: 0.9,
    bloomRadius: 0.25,
    textureSize: 128,
    physicalGlass: false,
    cableTubularSegments: 16,
    cableRadialSegments: 6,
    particleBudget: 350,
    targetFps: 30,
  },
  BALANCED: {
    id: 'BALANCED',
    label: 'Balanced (PBR)',
    maxPixelRatio: 1.75,
    antialias: true,
    shadows: true,
    shadowMapSize: 1024,
    envIntensity: 1.0,
    bloom: true,
    bloomStrength: 0.22,
    bloomThreshold: 0.84,
    bloomRadius: 0.35,
    textureSize: 256,
    physicalGlass: true,
    cableTubularSegments: 24,
    cableRadialSegments: 8,
    particleBudget: 750,
    targetFps: 60,
  },
  ULTRA: {
    id: 'ULTRA',
    label: 'Ultra (RTX / Studio)',
    maxPixelRatio: 2.0,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    envIntensity: 1.25,
    bloom: true,
    bloomStrength: 0.26,
    bloomThreshold: 0.82,
    bloomRadius: 0.42,
    textureSize: 512,
    physicalGlass: true,
    cableTubularSegments: 36,
    cableRadialSegments: 12,
    particleBudget: 1200,
    targetFps: 60,
  },
};

/**
 * Selecciona automáticamente el perfil inicial según capacidades del dispositivo.
 * Protege siempre la estabilidad de iPhone 8 Plus / iOS <= 16 y móviles con poca RAM.
 */
export function detectRecommendedProfile(env = {}) {
  const ua = String(env.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : ''));
  const cores = Number(env.hardwareConcurrency ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4)) || 4;
  const memGb = Number(env.deviceMemory ?? (typeof navigator !== 'undefined' ? navigator.deviceMemory : 0)) || 0;
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const iosMatch = ua.match(/OS (\d+)_/i);
  const iosMajor = iosMatch ? Number(iosMatch[1]) : 0;
  const isMobile = isIOS || /Android|Mobile/i.test(ua);

  if (isIOS && iosMajor > 0 && iosMajor <= 16) return 'LITE';
  if (isMobile && (cores <= 6 || (memGb > 0 && memGb <= 4))) return 'LITE';
  if (isMobile) return 'BALANCED';
  if (cores >= 8 && (memGb === 0 || memGb >= 8)) return 'ULTRA';
  return 'BALANCED';
}

export function getProfileConfig(profileId) {
  return GRAPHICS_PROFILES[profileId] || GRAPHICS_PROFILES.BALANCED;
}

/**
 * Monitor ligero de rendimiento GPU/CPU (FPS, frame time, p95, draw calls, triángulos, memoria).
 */
export class PerformanceMonitor {
  constructor(windowSize = 90) {
    this.windowSize = windowSize;
    this.frameTimes = [];
    this.contextLosses = 0;
    this.loadTimeMs = 0;
  }

  recordLoadTime(ms) {
    this.loadTimeMs = Math.round(ms * 10) / 10;
  }

  recordContextLoss() {
    this.contextLosses++;
  }

  recordFrame(deltaMs) {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 1000) return;
    this.frameTimes.push(deltaMs);
    if (this.frameTimes.length > this.windowSize) this.frameTimes.shift();
  }

  getSnapshot(renderer) {
    const n = this.frameTimes.length;
    let fps = 0;
    let frameMsP50 = 0;
    let frameMsP95 = 0;
    if (n > 0) {
      const sorted = [...this.frameTimes].sort((a, b) => a - b);
      frameMsP50 = sorted[Math.floor((n - 1) * 0.5)];
      frameMsP95 = sorted[Math.floor((n - 1) * 0.95)];
      fps = frameMsP50 > 0 ? 1000 / frameMsP50 : 0;
    }
    const info = renderer && renderer.info ? renderer.info : null;
    return {
      fps: Math.round(fps * 10) / 10,
      frameMsP50: Math.round(frameMsP50 * 10) / 10,
      frameMsP95: Math.round(frameMsP95 * 10) / 10,
      drawCalls: info ? info.render.calls : 0,
      triangles: info ? info.render.triangles : 0,
      geometries: info ? info.memory.geometries : 0,
      textures: info ? info.memory.textures : 0,
      loadTimeMs: this.loadTimeMs,
      contextLosses: this.contextLosses,
    };
  }
}
