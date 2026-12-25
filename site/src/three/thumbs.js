// Small pictures of single pieces. One WebGL context draws them all, because browsers allow
// only a handful of contexts per page.
import * as THREE from "three";
import { blendTheme, buildPiece, createMaterials, syncClones } from "./kinds.js";

const SIZE = 320;
let studio = null;

function open() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const mats = createMaterials();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: 0.18 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const sky = new THREE.HemisphereLight("#ffffff", "#ccd5ce", 1.5);
  const sun = new THREE.DirectionalLight("#fff1dc", 2.5);
  sun.position.set(-1.7, 7, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 1, far: 14 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.02;
  scene.add(floor, sky, sun);
  return { renderer, scene, mats, sky, sun, floor, camera: new THREE.PerspectiveCamera(22, 1, 1, 40), pieces: new Map() };
}

/** Draw one piece into a 2D canvas. `t` moves its parts, `turn` rotates it. */
export function drawThumb(canvas, kind, { dark = false, t = 1, turn = 0, heat = 0 } = {}) {
  studio ??= open();
  const { renderer, scene, mats, sky, sun, floor, camera, pieces } = studio;
  if (!pieces.has(kind)) {
    const piece = buildPiece(kind, mats);
    piece.group.visible = false;
    scene.add(piece.group);
    pieces.set(kind, piece);
  }
  const piece = pieces.get(kind);
  blendTheme(mats, dark ? 1 : 0);
  syncClones(piece.group);
  sky.intensity = dark ? 1.15 : 1.5;
  sun.intensity = dark ? 1.6 : 2.4;
  floor.material.opacity = dark ? 0.4 : 0.16;
  piece.group.visible = true;
  piece.group.rotation.y = (piece.face ? -0.5 : -0.6) + turn;
  piece.tick?.(t, heat);
  const reach = Math.max(1.55, piece.height * 0.98) * 3.35;
  camera.position.set(0, piece.height / 2 + reach * 0.52, reach);
  camera.lookAt(0, piece.height * 0.46, 0);
  renderer.render(scene, camera);
  piece.group.visible = false;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
}
