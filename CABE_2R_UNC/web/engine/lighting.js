/**
 * Parallax Rendering Engine — Configuración del renderer y rig de iluminación de laboratorio.
 * Aplica ACES Filmic Tone Mapping, espacio de color sRGB, sombras suaves PCF por perfil
 * e iluminación espacial de 3 puntos + relleno ambiental controlado.
 */

export function configureRenderer(THREE, renderer, profile) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio));
  renderer.shadowMap.enabled = Boolean(profile.shadows);
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

export function createStudioLighting(THREE, scene, profile) {
  const group = new THREE.Group();
  group.name = 'ParallaxStudioLighting';

  // Luz hemisférica de relleno suave (cielo técnico frío / rebote de mesa grafito)
  const hemi = new THREE.HemisphereLight(0xd9e8f5, 0x161b24, 0.55);
  hemi.position.set(0, 2.5, 0);
  group.add(hemi);

  // Luz principal (key light) con frustum de sombras ajustado al banco de trabajo
  const key = new THREE.DirectionalLight(0xfff8f0, 1.55);
  key.position.set(0.65, 1.35, 0.85);
  key.castShadow = Boolean(profile.shadows);
  key.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
  key.shadow.camera.near = 0.2;
  key.shadow.camera.far = 3.6;
  key.shadow.camera.left = -0.65;
  key.shadow.camera.right = 0.95;
  key.shadow.camera.top = 0.65;
  key.shadow.camera.bottom = -0.65;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.015;
  group.add(key);

  // Luz de relleno fría (fill light) para legibilidad de biseles y puertos frontales
  const fill = new THREE.DirectionalLight(0xcbe8ff, 0.52);
  fill.position.set(-0.9, 0.75, 0.55);
  group.add(fill);

  // Luz de contorno (rim light) discreta que separa siluetas oscuras del fondo obsidiana
  const rim = new THREE.DirectionalLight(0x74d8f7, 0.48);
  rim.position.set(0.15, 0.7, -1.1);
  group.add(rim);

  scene.add(group);

  return {
    group,
    key,
    hemi,
    fill,
    rim,
    applyProfile(nextProfile) {
      key.castShadow = Boolean(nextProfile.shadows);
      if (nextProfile.shadows && key.shadow.mapSize.x !== nextProfile.shadowMapSize) {
        key.shadow.mapSize.set(nextProfile.shadowMapSize, nextProfile.shadowMapSize);
        if (key.shadow.map) {
          key.shadow.map.dispose();
          key.shadow.map = null;
        }
      }
      scene.environmentIntensity = nextProfile.envIntensity;
    },
    setTheme(isLight) {
      hemi.intensity = isLight ? 0.82 : 0.55;
      key.intensity = isLight ? 1.45 : 1.55;
      rim.intensity = isLight ? 0.28 : 0.48;
    },
    dispose() {
      scene.remove(group);
      if (key.shadow.map) key.shadow.map.dispose();
    },
  };
}
