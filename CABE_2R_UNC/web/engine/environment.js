/**
 * Parallax Rendering Engine — Entorno IBL procedural de laboratorio científico vía PMREM.
 * Genera reflexiones metálicas realistas (aluminio anodizado, acero cepillado, vidrio)
 * sin descargar archivos HDRI externos (100% compatible con CSP estricta y modo offline).
 */

export function createLabEnvironment(THREE, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b0f16);

  // Recinto de laboratorio con paredes mate grafito y paneles de luz calibrados
  const roomGeo = new THREE.BoxGeometry(10, 6, 10);
  const roomMat = new THREE.MeshStandardMaterial({
    color: 0x161c26,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.BackSide,
  });
  const room = new THREE.Mesh(roomGeo, roomMat);
  room.position.y = 2.5;
  envScene.add(room);

  // Softboxes cenitales de estudio (reflejos especulares limpios sobre chasis metálicos)
  const panels = [
    { pos: [0, 5.2, 0.3], rot: [Math.PI / 2, 0, 0], size: [5.5, 2.2], color: 0xf4f8ff, intensity: 4.5 },
    { pos: [-3.8, 2.8, 1.5], rot: [0, Math.PI / 2, 0], size: [3.2, 1.6], color: 0xdbeeff, intensity: 2.8 },
    { pos: [4.0, 2.4, -1.2], rot: [0, -Math.PI / 2, 0], size: [2.8, 1.5], color: 0xffedd5, intensity: 2.2 },
    { pos: [0, 2.2, -4.4], rot: [0, 0, 0], size: [4.2, 1.2], color: 0x7ce8ff, intensity: 1.4 },
    { pos: [0, 1.5, 4.4], rot: [0, Math.PI, 0], size: [3.6, 1.4], color: 0xe2e8f0, intensity: 1.8 },
  ];

  const disposables = [roomGeo, roomMat];
  for (const p of panels) {
    const geo = new THREE.PlaneGeometry(p.size[0], p.size[1]);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.intensity) });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
    envScene.add(mesh);
    disposables.push(geo, mat);
  }

  const renderTarget = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  for (const d of disposables) d.dispose();

  return {
    texture: renderTarget.texture,
    dispose() {
      renderTarget.dispose();
    },
  };
}
