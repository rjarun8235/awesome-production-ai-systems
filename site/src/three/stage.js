// The interactive model. It draws a scene from src/scenes.js and can show any step of a
// scenario. All state is derived from (steps, index), so stepping back or jumping always works.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { edgePoints, findPath, stateAt } from "../lib/flow.js";
import { blendTheme, buildPiece, createMaterials, disposeTree, syncClones } from "./kinds.js";

const FOV = 24;
const PLINTH = 2.1;
const MAX_PACKETS = 27;
const SIDES = [0, 0.2, -0.2, 0.4, -0.4]; // how far a label may slide, in label widths
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
const approach = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** A flat ribbon along a line on the board. Segments can be revealed one by one. */
class Ribbon {
  constructor(points, width, y, material, dashed = false) {
    this.points = points;
    this.at = [0];
    for (let i = 1; i < points.length; i += 1) this.at.push(this.at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    this.length = this.at.at(-1);
    const position = [];
    const index = [];
    points.forEach(([x, z], i) => {
      const [ax, az] = points[Math.max(0, i - 1)];
      const [bx, bz] = points[Math.min(points.length - 1, i + 1)];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const nx = (-(bz - az) / l) * (width / 2);
      const nz = ((bx - ax) / l) * (width / 2);
      position.push(x + nx, y, z + nz, x - nx, y, z - nz);
      if (i > 0 && !(dashed && Math.floor(this.at[i] / 0.2) % 2)) {
        const k = i * 2;
        index.push(k - 2, k, k - 1, k - 1, k, k + 1);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;
    this.total = index.length;
  }

  reveal(progress, reverse) {
    const n = Math.round((this.total / 6) * clamp(progress, 0, 1)) * 6;
    this.mesh.geometry.setDrawRange(reverse ? this.total - n : 0, n);
    this.mesh.visible = n > 0;
  }

  /** Position at a distance from the start, or from the end when reversed. */
  point(distance, reverse, out) {
    const d = clamp(reverse ? this.length - distance : distance, 0, this.length);
    let i = 1;
    while (i < this.at.length - 1 && this.at[i] < d) i += 1;
    const k = (d - this.at[i - 1]) / (this.at[i] - this.at[i - 1] || 1);
    return out.set(
      this.points[i - 1][0] + (this.points[i][0] - this.points[i - 1][0]) * k, 0,
      this.points[i - 1][1] + (this.points[i][1] - this.points[i - 1][1]) * k,
    );
  }
}

export class Stage {
  constructor(host, scene, { dark = false, reduced = false, onMoved, onPick } = {}) {
    this.host = host;
    this.def = scene;
    this.reduced = reduced;
    this.frame = this.frame.bind(this);
    this.onMoved = onMoved;
    this.onPick = onPick;
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.labels = new Map();
    this.night = this.nightTarget = dark ? 1 : 0;
    this.focus = null;
    this.turn = { az: 0, el: 0, azTo: 0, elTo: 0, px: 0, py: 0 };
    this.anim = null;
    this.clock = 0;
    this.heat = {};
    this.moved = false;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.ratio);
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.className = "stage-canvas";
    host.prepend(this.canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 200);
    this.mats = createMaterials();
    this.build();
    this.paint();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.visible = true;
    this.viewObserver = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.wake(); });
    this.viewObserver.observe(host);
    this.onVisibility = () => this.wake();
    document.addEventListener("visibilitychange", this.onVisibility);
    this.listen();
    this.resize();
    this.wake();
  }

  build() {
    const { nodes, edges } = this.def;
    const list = Object.entries(nodes);
    const xs = list.map(([, n]) => n.at[0]);
    const zs = list.map(([, n]) => n.at[1]);
    const pad = PLINTH / 2 + 0.4;
    const bends = edges.flatMap((e) => e.via ?? []); // a road may run outside the last piece
    const span = (values, d) => [Math.min(...values.map((v) => v - pad), ...bends.map((p) => p[d] - 0.7)), Math.max(...values.map((v) => v + pad), ...bends.map((p) => p[d] + 0.7))];
    const [bx0, bx1] = span(xs, 0);
    const [bz0, bz1] = span(zs, 1);
    this.bounds = { x0: bx0, x1: bx1, z0: bz0, z1: bz1 };
    const { x0, x1, z0, z1 } = this.bounds;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    this.center = new THREE.Vector3(cx, 0.35, cz);

    const board = new THREE.Mesh(new RoundedBoxGeometry(x1 - x0, 0.36, z1 - z0, 4, 0.16), this.mats.board);
    board.position.set(cx, -0.18, cz);
    board.receiveShadow = true;
    board.castShadow = true;
    const base = new THREE.Mesh(new RoundedBoxGeometry(x1 - x0 + 0.36, 0.2, z1 - z0 + 0.36, 4, 0.09), this.mats.edge);
    base.position.set(cx, -0.44, cz);
    base.castShadow = true;
    this.table = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.ShadowMaterial({ opacity: 0.16 }));
    this.table.rotation.x = -Math.PI / 2;
    this.table.position.y = -0.545;
    this.table.receiveShadow = true;
    this.scene.add(board, base, this.table);

    // Registration marks, like the ones on a cutting mat.
    const marks = [];
    for (let x = Math.ceil(x0 + 0.5); x < x1 - 0.3; x += 1) for (let z = Math.ceil(z0 + 0.5); z < z1 - 0.3; z += 1) marks.push([x, z]);
    const dots = new THREE.InstancedMesh(new THREE.CircleGeometry(0.028, 8).rotateX(-Math.PI / 2), this.mats.road, marks.length);
    const at = new THREE.Matrix4();
    marks.forEach(([x, z], i) => dots.setMatrixAt(i, at.makeTranslation(x, 0.004, z)));
    this.scene.add(dots);

    this.trailMats = {
      ok: new THREE.MeshBasicMaterial({ toneMapped: false }),
      bad: new THREE.MeshBasicMaterial({ toneMapped: false }),
      past: new THREE.MeshBasicMaterial({ toneMapped: false }),
      pastBad: new THREE.MeshBasicMaterial({ toneMapped: false }),
    };
    this.edges = edges.map((e) => {
      const points = edgePoints(nodes, e);
      const road = new Ribbon(points, 0.13, 0.012, this.mats.road, e.dashed);
      const trail = new Ribbon(points, 0.17, 0.022, this.trailMats.ok);
      trail.reveal(0);
      this.scene.add(road.mesh, trail.mesh);
      return { ...e, road, trail };
    });

    this.nodes = new Map();
    for (const [id, n] of list) {
      const piece = buildPiece(n.kind, this.mats);
      const plinthMat = this.mats.plinth.clone();
      const plinth = new THREE.Mesh(new RoundedBoxGeometry(PLINTH, 0.18, PLINTH, 3, 0.08), plinthMat);
      plinth.position.y = 0.09;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      const holder = new THREE.Group();
      holder.add(piece.group);
      holder.position.y = 0.18;
      const root = new THREE.Group();
      root.position.set(n.at[0], 0, n.at[1]);
      root.add(plinth, holder);
      root.traverse((o) => { o.userData.node = id; });
      this.scene.add(root);
      this.nodes.set(id, { ...n, id, piece, plinth, plinthMat, holder, root, lift: 0, tilt: 0, mix: 0, height: piece.height + 0.18, top: new THREE.Vector3(n.at[0], piece.height + 0.42, n.at[1]) });
      this.heat[id] = 0;
    }

    this.packetMats = { ok: new THREE.MeshStandardMaterial({ roughness: 0.35 }), bad: new THREE.MeshStandardMaterial({ roughness: 0.35 }) };
    const ball = new THREE.SphereGeometry(0.2, 24, 18);
    this.packets = Array.from({ length: MAX_PACKETS }, () => {
      const p = new THREE.Mesh(ball, this.packetMats.ok);
      p.castShadow = true;
      p.visible = false;
      this.scene.add(p);
      return p;
    });
    this.glow = new THREE.PointLight("#5ff0da", 0, 7, 1.6);
    this.scene.add(this.glow);

    this.sky = new THREE.HemisphereLight("#ffffff", "#c9d2cb", 1.5);
    this.sun = new THREE.DirectionalLight("#fff4e2", 2.6);
    this.sun.castShadow = true;
    const reach = Math.hypot(x1 - x0, z1 - z0) / 2 + 1.5;
    const size = window.innerWidth < 700 ? 1024 : 2048;
    this.sun.shadow.mapSize.set(size, size);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 4 });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 5;
    this.sun.target.position.copy(this.center);
    this.sun.position.set(cx - reach * 0.75, reach * 1.35, cz + reach * 0.55);
    this.scene.add(this.sky, this.sun, this.sun.target);
  }

  paint() {
    const n = this.night;
    const lerp = (a, b) => a + (b - a) * n;
    blendTheme(this.mats, n);
    this.scene.traverse((o) => { if (o.userData.follows) syncClones(o); });
    this.sky.intensity = lerp(1.55, 1.15);
    this.sky.color.lerpColors(new THREE.Color("#ffffff"), new THREE.Color("#8fb5c4"), n);
    this.sky.groundColor.lerpColors(new THREE.Color("#cfd7d0"), new THREE.Color("#1c2a27"), n);
    this.sun.intensity = lerp(2.35, 1.5);
    this.sun.color.lerpColors(new THREE.Color("#fff1dc"), new THREE.Color("#9fc3d8"), n);
    this.table.material.opacity = lerp(0.15, 0.5);
    this.trailMats.ok.color.set("#0c8c7f").lerp(new THREE.Color("#45dcc6"), n);
    this.trailMats.bad.color.set("#dc4a1e").lerp(new THREE.Color("#ff6a40"), n);
    this.trailMats.past.color.set("#83c0b8").lerp(new THREE.Color("#23776c"), n);
    this.trailMats.pastBad.color.set("#eda68f").lerp(new THREE.Color("#96432c"), n);
    for (const [key, day, night] of [["ok", "#0c8c7f", "#7df5e2"], ["bad", "#dc4a1e", "#ff6a40"]]) {
      this.packetMats[key].color.set(day).lerp(new THREE.Color(night), n);
      this.packetMats[key].emissive.copy(this.packetMats[key].color);
      this.packetMats[key].emissiveIntensity = lerp(0.15, 1.3);
    }
  }

  setTheme(dark) {
    this.nightTarget = dark ? 1 : 0;
    if (this.reduced) { this.night = this.nightTarget; this.paint(); }
    this.wake();
  }

  setInsets(insets) {
    this.insets = { ...this.insets, ...insets };
    this.resize();
  }

  setLabel(id, el) {
    if (el) this.labels.set(id, { el, w: el.offsetWidth, h: el.offsetHeight, shown: true, side: 0, dx: 0 });
    else this.labels.delete(id);
    this.wake();
  }

  /** Move the camera to one piece, or back to the whole board with null. */
  setFocus(id) {
    this.focus = id && this.nodes.has(id) ? id : null;
    this.wake();
  }

  setHover(id) {
    this.hover = id;
    this.wake();
  }

  // ---- Scenario -------------------------------------------------------------------------

  /** Show step `index`. Resolves when the packets have arrived. */
  show(steps, index, animate = true) {
    this.anim?.resolve();
    this.anim = null;
    const { states, history } = stateAt(steps, index);
    this.states = states;
    const step = steps[index];
    for (const e of this.edges) e.trail.reveal(0);
    for (const h of history.slice(0, -1)) for (const leg of this.legs(h)) for (const part of leg.parts) this.draw(part, 1, h.bad ? "pastBad" : "past");
    for (const p of this.packets) p.visible = false;

    const legs = step ? this.legs(history.at(-1)) : [];
    const bad = Boolean(history.at(-1)?.bad);
    const arrive = () => {
      for (const leg of legs) for (const part of leg.parts) this.draw(part, 1, bad ? "bad" : "ok");
      for (const id of [step?.to ?? []].flat()) this.heat[id] = 1;
      for (const id of [step?.signal ?? []].flat()) this.heat[id] = 1;
      this.arrived = { nodes: new Set([step?.to ?? []].flat()), bad };
      this.place(legs, 1, bad);
    };
    this.arrived = { nodes: new Set(), bad };
    this.wanted = new Set([step?.to ?? []].flat());
    this.recent = new Set(history.at(-1)?.from ?? []);
    if (!animate || this.reduced || legs.length === 0) {
      arrive();
      this.wake();
      return Promise.resolve();
    }
    const longest = Math.max(...legs.map((l) => l.length));
    const burst = Math.min(step.burst ?? 1, MAX_PACKETS);
    const travel = clamp(0.45 + longest * 0.12, 0.6, 1.7);
    return new Promise((resolve) => {
      this.anim = { t: 0, travel, burst, total: travel + (burst - 1) * 0.055, legs, bad, arrive, resolve };
      this.wake();
    });
  }

  legs({ from, to }) {
    const out = [];
    for (const b of to) {
      for (const a of from) {
        const path = a === b ? null : findPath(this.def, a, b);
        if (!path) continue;
        const parts = path.map(({ index, reverse }) => ({ edge: this.edges[index], reverse }));
        out.push({ parts, length: parts.reduce((n, p) => n + p.edge.road.length, 0) });
      }
    }
    return out;
  }

  draw({ edge, reverse }, progress, tone) {
    edge.trail.mesh.material = this.trailMats[tone];
    edge.trail.mesh.position.y = tone.startsWith("past") ? 0 : 0.006;
    edge.trail.reveal(progress, reverse);
  }

  place(legs, progress, bad, burst = 1, lag = 0) {
    let used = 0;
    const v = new THREE.Vector3();
    for (const leg of legs) {
      for (let i = 0; i < burst && used < MAX_PACKETS; i += 1) {
        const p = this.packets[used];
        const local = clamp(progress - i * lag, 0, 1);
        used += 1;
        p.visible = local > 0 && local < 1;
        if (!p.visible) continue;
        let d = ease(local) * leg.length;
        for (const { edge, reverse } of leg.parts) {
          if (d <= edge.road.length || edge === leg.parts.at(-1).edge) { edge.road.point(d, reverse, v); break; }
          d -= edge.road.length;
        }
        p.position.set(v.x, 0.34 + Math.sin(local * Math.PI) * 0.18, v.z);
        p.material = this.packetMats[bad ? "bad" : "ok"];
        if (i === 0) this.glow.position.set(v.x, 1.1, v.z);
      }
    }
    for (let i = used; i < MAX_PACKETS; i += 1) this.packets[i].visible = false;
    this.glow.color.set(bad ? "#ff6a40" : "#5ff0da");
    this.glow.intensity = (used && progress < 1 ? 1 : 0.35) * this.night * 14;
  }

  // ---- Camera ---------------------------------------------------------------------------

  resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    const { top, right, bottom, left } = this.insets;
    this.safe = { w: Math.max(80, w - left - right), h: Math.max(80, h - top - bottom), x: (left - right) / 2, y: (top - bottom) / 2 };
    this.small = this.safe.w < 560;
    const view = this.def.view ?? {};
    const wide = { az: view.az ?? -0.4, el: view.el ?? 0.62 };
    const down = { az: view.portraitAz ?? 1.12, el: view.portraitEl ?? 0.82 };
    const across = { az: -0.72, el: 0.88 };
    // On a phone, turn the board to whichever angle shows it largest.
    const views = this.small ? [down, across, wide] : [this.safe.w / this.safe.h < 1.05 ? down : wide];
    let best = null;
    for (const home of views) {
      this.home = home;
      this.fit();
      if (!best || this.distance < best.distance * 0.97) best = { home, distance: this.distance };
    }
    this.home = best.home;
    this.fit();
    for (const n of this.nodes.values()) if (n.piece.face) n.holder.rotation.y = this.home.az * 0.85;
    this.cam = null;
    this.measureLabels();
    this.wake();
  }

  measureLabels() {
    for (const l of this.labels.values()) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
  }

  direction(az, el) {
    return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  }

  /** Find the distance at which the whole board fits the space the page leaves free. */
  fit() {
    const cam = new THREE.PerspectiveCamera(FOV, this.safe.w / this.safe.h, 1, 300);
    const dir = this.direction(this.home.az, this.home.el);
    const { x0, x1, z0, z1 } = this.bounds;
    const points = [];
    for (const x of [x0 - 0.2, x1 + 0.2]) for (const z of [z0 - 0.2, z1 + 0.2]) points.push(new THREE.Vector3(x, -0.55, z));
    for (const n of this.nodes.values()) points.push(n.top.clone().add(new THREE.Vector3(0, 0.35, 0)));
    let low = 6;
    let high = 160;
    const target = this.center.clone();
    const extent = (d) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      const box = { x0: 9, x1: -9, y0: 9, y1: -9 };
      for (const p of points) {
        const v = p.clone().project(cam);
        box.x0 = Math.min(box.x0, v.x); box.x1 = Math.max(box.x1, v.x);
        box.y0 = Math.min(box.y0, v.y); box.y1 = Math.max(box.y1, v.y);
      }
      return box;
    };
    for (let i = 0; i < 22; i += 1) {
      const mid = (low + high) / 2;
      const b = extent(mid);
      if ((b.x1 - b.x0) / 2 <= 0.97 && (b.y1 - b.y0) / 2 <= 0.95) high = mid;
      else low = mid;
    }
    this.distance = high;
    const b = extent(high);
    // Perspective pulls the board off centre. Shift the view so its outline is centred.
    this.shift = { x: ((b.x0 + b.x1) / 4) * this.safe.w, y: (-(b.y0 + b.y1) / 4) * this.safe.h };
  }

  moveCamera(dt) {
    const f = this.focus && this.nodes.get(this.focus);
    const k = this.reduced || !this.cam ? 1 : 1 - Math.exp(-5 * dt);
    const zoom = f ? 0.52 : 1;
    // The visible height covers the full canvas, so scale from the safe area to the canvas.
    const scale = this.size.h / this.safe.h;
    const want = {
      x: f ? f.at[0] : this.center.x, y: f ? f.height * 0.45 : this.center.y, z: f ? f.at[1] : this.center.z,
      d: this.distance * zoom, sx: f ? 0 : this.shift.x, sy: f ? 0 : this.shift.y,
    };
    if (!this.cam) this.cam = { ...want };
    let still = true;
    for (const key of Object.keys(want)) {
      if (Math.abs(want[key] - this.cam[key]) > 0.002) still = false;
      this.cam[key] += (want[key] - this.cam[key]) * k;
    }
    const t = this.turn;
    const rate = this.reduced ? 60 : 9;
    if (Math.abs(t.azTo - t.az) > 0.0005 || Math.abs(t.elTo - t.el) > 0.0005) still = false;
    t.az = approach(t.az, t.azTo + t.px, rate, dt);
    t.el = approach(t.el, t.elTo + t.py, rate, dt);
    const dir = this.direction(this.home.az + t.az, clamp(this.home.el + t.el, 0.24, 1.25));
    const c = this.camera;
    c.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * scale));
    c.aspect = this.size.w / this.size.h;
    const target = new THREE.Vector3(this.cam.x, this.cam.y, this.cam.z);
    c.position.copy(target).addScaledVector(dir, this.cam.d);
    c.lookAt(target);
    c.setViewOffset(this.size.w, this.size.h, -this.safe.x + this.cam.sx, -this.safe.y + this.cam.sy, this.size.w, this.size.h);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    return still;
  }

  resetView() {
    Object.assign(this.turn, { azTo: 0, elTo: 0 });
    this.setMoved(false);
    this.wake();
  }

  nudge(az, el) {
    this.turn.azTo = clamp(this.turn.azTo + az, -1.5, 1.5);
    this.turn.elTo = clamp(this.turn.elTo + el, 0.26 - this.home.el, 1.2 - this.home.el);
    this.setMoved(true);
    this.wake();
  }

  setMoved(value) {
    if (this.moved === value) return;
    this.moved = value;
    this.onMoved?.(value);
  }

  listen() {
    const c = this.canvas;
    let drag = null;
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const pick = (e) => {
      pointer.set((e.offsetX / this.size.w) * 2 - 1, 1 - (e.offsetY / this.size.h) * 2);
      ray.setFromCamera(pointer, this.camera);
      return ray.intersectObjects([...this.nodes.values()].map((n) => n.root), true)[0]?.object.userData.node ?? null;
    };
    this.handlers = {
      pointerdown: (e) => { if (e.button === 0) { drag = { x: e.clientX, y: e.clientY, travelled: 0 }; } },
      pointermove: (e) => {
        if (drag) {
          const dx = e.clientX - drag.x;
          const dy = e.clientY - drag.y;
          drag.travelled += Math.abs(dx) + Math.abs(dy);
          drag.x = e.clientX;
          drag.y = e.clientY;
          if (drag.travelled > 4) {
            if (!drag.captured) { c.setPointerCapture(e.pointerId); drag.captured = true; c.classList.add("is-dragging"); }
            this.nudge(-dx * 0.0052, e.pointerType === "mouse" ? dy * 0.004 : 0);
          }
        } else if (e.pointerType === "mouse") {
          const id = pick(e);
          if (id !== this.hover) { this.setHover(id); c.classList.toggle("is-over", Boolean(id)); }
          if (this.reduced) return;
          this.turn.px = (e.offsetX / this.size.w - 0.5) * -0.07;
          this.turn.py = (e.offsetY / this.size.h - 0.5) * 0.04;
        }
      },
      pointerup: (e) => {
        if (drag && !drag.captured) { const id = pick(e); if (id) this.onPick?.(id); }
        drag = null;
        c.classList.remove("is-dragging");
      },
      pointercancel: () => { drag = null; c.classList.remove("is-dragging"); },
      pointerleave: () => { this.turn.px = 0; this.turn.py = 0; if (!drag) this.setHover(null); },
    };
    for (const [type, fn] of Object.entries(this.handlers)) c.addEventListener(type, fn, { passive: true });
  }

  // ---- Loop -----------------------------------------------------------------------------

  wake() {
    if (this.dead || this.raf) return;
    if (!this.visible || document.hidden) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  frame(now) {
    this.raf = 0;
    if (this.dead) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.adapt(now - this.last);
    this.last = now;
    this.clock += dt;
    if (Math.abs(this.night - this.nightTarget) > 0.002) {
      this.night = approach(this.night, this.nightTarget, 4.5, dt);
      if (Math.abs(this.night - this.nightTarget) <= 0.004) this.night = this.nightTarget;
      this.paint();
    }
    this.stepAnimation(dt);
    this.poseNodes(dt);
    const still = this.moveCamera(dt);
    this.placeLabels(dt);
    this.renderer.render(this.scene, this.camera);
    // With reduced motion nothing idles, so stop drawing once the camera has settled.
    if (this.visible && !document.hidden && !(this.reduced && still && !this.anim)) this.raf = requestAnimationFrame(this.frame);
  }

  stepAnimation(dt) {
    const a = this.anim;
    if (!a) return;
    a.t += dt;
    const lead = a.t / a.travel;
    for (const leg of a.legs) {
      let d = ease(clamp(lead, 0, 1)) * leg.length;
      for (const part of leg.parts) {
        this.draw(part, d / part.edge.road.length, a.bad ? "bad" : "ok");
        d -= part.edge.road.length;
        if (d <= 0) break;
      }
    }
    if (a.t >= a.total) {
      this.anim = null;
      a.arrive();
      a.resolve();
    } else {
      this.place(a.legs, lead, a.bad, a.burst, 0.055 / a.travel);
    }
  }

  poseNodes(dt) {
    const plinth = this.mats.plinth;
    for (const n of this.nodes.values()) {
      const state = this.states?.[n.id];
      const here = this.arrived?.nodes.has(n.id);
      this.heat[n.id] = this.reduced ? 0 : approach(this.heat[n.id], here ? 0.25 : 0, 1.6, dt);
      const down = state === "down";
      const alarm = down || state === "hot" || (here && this.arrived.bad);
      n.mix = this.reduced ? (here || alarm ? 1 : 0) : approach(n.mix, here || alarm ? 1 : 0, 7, dt);
      n.plinthMat.color.copy(plinth.color).lerp((alarm ? this.mats.alert : this.mats.accent).color, n.mix);
      n.plinthMat.emissive.copy(n.plinthMat.color);
      n.plinthMat.emissiveIntensity = n.mix * (0.08 + this.night * 0.4);
      const lift = down ? -0.1 : this.hover === n.id || this.focus === n.id ? 0.18 : 0;
      n.lift = this.reduced ? lift : approach(n.lift, lift, 10, dt);
      n.tilt = this.reduced ? (down ? 0.13 : 0) : approach(n.tilt, down ? 0.13 : 0, 6, dt);
      const shake = state === "hot" && !this.reduced ? Math.sin(this.clock * 34) * 0.022 : 0;
      n.holder.position.set(shake, 0.18 + n.lift, 0);
      n.holder.rotation.z = n.tilt;
      if (!down) n.piece.tick?.(this.reduced ? 0 : this.clock, this.heat[n.id]);
    }
  }

  /**
   * Put each label above its piece. It slides sideways if it would cover a neighbour. When two
   * labels still overlap, the less important one steps aside.
   */
  placeLabels(dt) {
    const v = new THREE.Vector3();
    const top = new THREE.Vector3();
    const list = [];
    const bodies = [];
    for (const [id, l] of this.labels) {
      const n = this.nodes.get(id);
      if (!n) continue;
      v.set(n.at[0], 0.18, n.at[1]);
      const r = (0.62 / (v.distanceTo(this.camera.position) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2))) * (this.size.h / 2);
      v.project(this.camera);
      top.set(n.at[0], n.height, n.at[1]).project(this.camera);
      const bx = ((v.x + 1) / 2) * this.size.w;
      const gap = 6;
      bodies.push({ id, box: [bx - r - gap, ((1 - top.y) / 2) * this.size.h - gap, bx + r + gap, ((1 - v.y) / 2) * this.size.h] });
      v.copy(n.top);
      v.y += n.lift;
      v.project(this.camera);
      const x = clamp(((v.x + 1) / 2) * this.size.w, l.w / 2 + 4, Math.max(l.w / 2 + 4, this.size.w - l.w / 2 - 4));
      const y = clamp(((1 - v.y) / 2) * this.size.h, l.h + 2, this.size.h);
      const rank = (l.el === document.activeElement ? 8 : 0) + (this.hover === id || this.focus === id ? 6 : 0) + (this.wanted?.has(id) ? 4 : 0) + (this.recent?.has(id) ? 2 : 0) + (l.shown ? 0.5 : 0);
      list.push({ id, l, x, y, rank, depth: v.z });
    }
    list.sort((a, b) => b.rank - a.rank || a.depth - b.depth);
    const taken = [];
    for (const { id, l, x, y, rank, depth } of list) {
      const others = bodies.filter((b) => b.id !== id);
      const at = (side) => {
        const cx = clamp(x + side * l.w, l.w / 2 + 4, Math.max(l.w / 2 + 4, this.size.w - l.w / 2 - 4));
        const box = [cx - l.w / 2 - 2, y - l.h - 1, cx + l.w / 2 + 2, y + 1];
        const cover = (t) => Math.max(0, Math.min(t[2], box[2]) - Math.max(t[0], box[0])) * Math.max(0, Math.min(t[3], box[3]) - Math.max(t[1], box[1]));
        const labels = taken.reduce((sum, t) => sum + cover(t), 0);
        const pieces = others.reduce((sum, b) => sum + cover(b.box), 0);
        // A small bonus for the current side stops labels from flickering between two places.
        return { side, box, labels, pieces, cost: labels * 4 + pieces + Math.abs(side) * 120 - (side === l.side ? 30 : 0) };
      };
      const spot = SIDES.map(at).reduce((a, b) => (b.cost < a.cost ? b : a));
      const { box } = spot;
      l.side = spot.side;
      const dx = (box[0] + box[2]) / 2 - x;
      l.dx = this.reduced ? dx : approach(l.dx, dx, 10, dt);
      // On a phone a label may not cover another piece. Tap a piece to see its name.
      const shown = spot.labels === 0 && (rank >= 4 || !this.small || spot.pieces === 0);
      if (shown) taken.push(box);
      if (shown !== l.shown) { l.shown = shown; l.el.dataset.hidden = shown ? "" : "true"; }
      l.el.style.transform = `translate(${(x + l.dx - l.w / 2).toFixed(1)}px, ${(y - l.h).toFixed(1)}px)`;
      l.el.style.zIndex = String(rank >= 4 ? 2000 : 1000 - Math.round(depth * 900));
    }
  }

  /** If the device cannot keep up, give up sharpness first and shadows second. */
  adapt(ms) {
    if (this.reduced || ms > 400) return;
    this.slow = (this.slow ?? 16) * 0.95 + ms * 0.05;
    this.frames = (this.frames ?? 0) + 1;
    if (this.frames < 90 || this.slow < 30) return;
    this.frames = 0;
    if (this.ratio > 1) {
      this.ratio = 1;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(this.size.w, this.size.h, false);
    } else if (this.sun.castShadow) this.sun.castShadow = false;
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.anim?.resolve();
    this.resizeObserver.disconnect();
    this.viewObserver.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    for (const [type, fn] of Object.entries(this.handlers)) this.canvas.removeEventListener(type, fn);
    disposeTree(this.scene);
    for (const m of [...Object.values(this.mats), ...Object.values(this.trailMats), ...Object.values(this.packetMats)]) m.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
