// Five pieces on plinths that rise and fall with their score. Used by the decision wizard.
import * as THREE from "three";
import { blendTheme, buildPiece, createMaterials, disposeTree, syncClones } from "./kinds.js";

const GAP = 2.7;
const ease = (from, to, k, dt) => from + (to - from) * (1 - Math.exp(-k * dt));

export class Podium {
  constructor(host, kinds, { dark = false, reduced = false } = {}) {
    this.host = host;
    this.reduced = reduced;
    this.night = this.nightTo = dark ? 1 : 0;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    this.renderer.domElement.className = "absolute inset-0 size-full";
    host.prepend(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(16, 1, 1, 120);
    this.mats = createMaterials();
    this.plinth = new THREE.MeshStandardMaterial({ roughness: 0.9 });
    this.winner = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.18 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.sky = new THREE.HemisphereLight("#ffffff", "#ccd5ce", 1.5);
    this.sun = new THREE.DirectionalLight("#fff1dc", 2.4);
    this.sun.position.set(-6, 12, 9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -9, right: 9, top: 8, bottom: -6, near: 1, far: 36 });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.floor, this.sky, this.sun);
    this.items = kinds.map((kind, i) => {
      const piece = buildPiece(kind, this.mats);
      const x = (i - (kinds.length - 1) / 2) * GAP;
      const column = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2), this.plinth);
      column.castShadow = column.receiveShadow = true;
      column.position.x = x;
      piece.group.position.x = x;
      piece.group.rotation.y = -0.35;
      this.scene.add(column, piece.group);
      return { piece, column, h: 0.3, to: 0.3, v: 0, heat: 0 };
    });
    this.best = -1;
    this.time = 1;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.seen = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.wake(); });
    this.seen.observe(host);
    this.visible = true;
    this.resize();
  }

  /** heights: 0 to 1 per piece. best: index of the leader, or -1. */
  set(heights, best) {
    this.best = best;
    heights.forEach((h, i) => { this.items[i].to = 0.3 + h * 2.7; });
    if (this.reduced) for (const it of this.items) it.h = it.to;
    this.wake();
  }

  setTheme(dark) { this.nightTo = dark ? 1 : 0; if (this.reduced) this.night = this.nightTo; this.wake(); }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const dist = Math.max((GAP * this.items.length) / 2 / (half * this.camera.aspect), 3.4 / half);
    // The pieces stand at the bottom of the frame, right above their names.
    const mid = dist * half - 1.1;
    this.camera.position.set(0, mid + dist * 0.2, dist);
    this.camera.lookAt(0, mid, 0);
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  wake() {
    if (this.raf || this.dead || !this.visible) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  frame(now) {
    this.raf = 0;
    const dt = Math.min(0.04, (now - this.last) / 1000);
    this.last = now;
    if (!this.reduced) this.time += dt;
    this.night = ease(this.night, this.nightTo, 6, dt);
    const n = this.night;
    blendTheme(this.mats, n);
    this.plinth.color.set("#eceee8").lerp(new THREE.Color("#3d524b"), n);
    this.winner.color.set("#2c8f84").lerp(new THREE.Color("#2b8f81"), n);
    this.sky.intensity = 1.5 - 0.35 * n;
    this.sun.intensity = 2.4 - 0.8 * n;
    this.floor.material.opacity = 0.16 + 0.24 * n;
    this.items.forEach((it, i) => {
      // A light spring: it overshoots a little, like something with weight.
      it.v += ((it.to - it.h) * 90 - it.v * 13) * dt;
      it.h = this.reduced ? it.to : Math.max(0.1, it.h + it.v * dt);
      it.column.scale.y = it.h;
      it.column.position.y = it.h / 2;
      it.column.material = i === this.best ? this.winner : this.plinth;
      it.piece.group.position.y = it.h;
      it.heat = ease(it.heat, i === this.best ? 0.5 : 0, 4, dt);
      it.piece.tick?.(this.time, it.heat);
      syncClones(it.piece.group);
    });
    this.renderer.render(this.scene, this.camera);
    if (!this.reduced || Math.abs(this.night - this.nightTo) > 0.01) this.wake();
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.seen.disconnect();
    disposeTree(this.scene);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
