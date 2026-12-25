// The pieces of the model: one small sculpture per kind of component. Every guide, card and
// diagram is built from these, so a shape means the same thing everywhere on the site.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const DAY = {
  board: ["#f6f7f3", 0], edge: ["#d3dad3", 0], plinth: ["#e2e7e0", 0], road: ["#c3cdc6", 0],
  body: ["#ffffff", 0], shade: ["#cdd6d0", 0], dark: ["#24322e", 0], accent: ["#0c8c7f", 0],
  gold: ["#eab030", 0], alert: ["#dc4a1e", 0.12], lamp: ["#f3d08a", 0], core: ["#8ce9da", 0.55],
};
const NIGHT = {
  board: ["#2c3d38", 0], edge: ["#1c2825", 0], plinth: ["#3d524b", 0], road: ["#668078", 0],
  body: ["#93a8a0", 0], shade: ["#6a7f77", 0], dark: ["#111b18", 0], accent: ["#27b3a0", 0.35],
  gold: ["#e0a033", 0.25], alert: ["#ff5a2e", 0.85], lamp: ["#ffca70", 1.7], core: ["#7df5e2", 1.5],
};

export function createMaterials() {
  const mats = {};
  for (const key of Object.keys(DAY)) {
    mats[key] = new THREE.MeshStandardMaterial({ roughness: key === "dark" ? 0.55 : 0.8, metalness: 0 });
    mats[key].userData.day = new THREE.Color(DAY[key][0]);
    mats[key].userData.night = new THREE.Color(NIGHT[key][0]);
  }
  blendTheme(mats, 0);
  return mats;
}

/** night: 0 is day, 1 is 3 AM. */
export function blendTheme(mats, night) {
  for (const [key, mat] of Object.entries(mats)) {
    mat.color.lerpColors(mat.userData.day, mat.userData.night, night);
    mat.emissive.copy(mat.color);
    mat.emissiveIntensity = DAY[key][1] + (NIGHT[key][1] - DAY[key][1]) * night;
  }
}

const mesh = (geometry, material, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};

const box = (w, h, d, material, x, y, z, r = 0.07) =>
  mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), material, x, y, z);

/** A cylinder with soft edges, standing on y = 0. */
const puck = (radius, height, material, x = 0, y = 0, z = 0, bevel = 0.06) => {
  const b = Math.min(bevel, height / 2.01, radius / 2.01);
  const points = [new THREE.Vector2(0, 0)];
  for (let i = 0; i <= 4; i += 1) {
    const a = -Math.PI / 2 + (i / 4) * (Math.PI / 2);
    points.push(new THREE.Vector2(radius - b + Math.cos(a) * b, b + Math.sin(a) * b));
  }
  for (let i = 0; i <= 4; i += 1) {
    const a = (i / 4) * (Math.PI / 2);
    points.push(new THREE.Vector2(radius - b + Math.cos(a) * b, height - b + Math.sin(a) * b));
  }
  points.push(new THREE.Vector2(0, height));
  return mesh(new THREE.LatheGeometry(points, 44), material, x, y, z);
};

const sphere = (r, material, x, y, z) => mesh(new THREE.SphereGeometry(r, 28, 20), material, x, y, z);
const group = (...children) => {
  const g = new THREE.Group();
  g.add(...children);
  return g;
};
const wave = (t, speed, offset = 0) => Math.sin(t * speed + offset);

function pawn(material, scale = 1) {
  const profile = [[0, 0], [0.44, 0], [0.47, 0.05], [0.44, 0.13], [0.3, 0.2], [0.2, 0.42], [0.155, 0.72], [0.17, 0.8], [0.24, 0.85], [0.22, 0.91], [0.1, 0.94], [0, 0.94]];
  const body = mesh(new THREE.LatheGeometry(new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(48).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), 40), material);
  const g = group(body, sphere(0.29, material, 0, 1.17, 0));
  g.scale.setScalar(scale);
  return g;
}

/**
 * Each builder returns a group standing on y = 0, its height, and an optional tick(t, heat),
 * where heat is 1 when a request arrives and fades to 0. `face` turns it towards the viewer.
 */
const BUILDERS = {
  person: (m) => {
    const p = pawn(m.gold, 1.05);
    return { group: p, height: 1.55, tick: (t, heat) => { p.position.y = Math.abs(wave(t, 9)) * 0.14 * heat; } };
  },

  gate: (m) => {
    const bar = box(0.1, 0.07, 1.06, m.accent, 0, 0.6, 0, 0.03);
    const lamps = [-0.3, 0, 0.3].map((z) => box(0.06, 0.09, 0.14, m.lamp, 0.27, 1.62, z, 0.02));
    const g = group(
      box(0.46, 1.55, 0.3, m.body, 0, 0.775, -0.68), box(0.46, 1.55, 0.3, m.body, 0, 0.775, 0.68),
      box(0.5, 0.34, 1.7, m.dark, 0, 1.62, 0), box(0.5, 0.1, 1.66, m.shade, 0, 0.05, 0), bar, ...lamps,
    );
    return { group: g, height: 1.85, tick: (t, heat) => { bar.position.y = 0.74 + wave(t, 1.6 + heat * 5) * 0.5; } };
  },

  shelf: (m) => {
    const g = group(box(1.62, 1.8, 0.12, m.shade, 0, 0.9, -0.3), box(0.1, 1.8, 0.7, m.body, -0.8, 0.9, 0), box(0.1, 1.8, 0.7, m.body, 0.8, 0.9, 0));
    for (let i = 0; i < 4; i += 1) g.add(box(1.66, 0.09, 0.7, m.body, 0, 0.05 + i * 0.57, 0, 0.03));
    const tones = [m.accent, m.dark, m.gold, m.shade, m.accent, m.body, m.dark];
    const books = [];
    for (let row = 0; row < 3; row += 1) {
      let x = -0.68;
      for (let i = 0; x < 0.6; i += 1) {
        const w = 0.12 + ((i * 7 + row * 5) % 4) * 0.025;
        const h = 0.3 + ((i * 5 + row * 3) % 4) * 0.045;
        const b = box(w, h, 0.42, tones[(i * 3 + row * 2) % tones.length], x + w / 2, 0.1 + row * 0.57 + h / 2, 0.02, 0.025);
        books.push(b);
        g.add(b);
        x += w + 0.022;
      }
    }
    return { group: g, height: 1.85, face: true, tick: (t, heat) => books.forEach((b, i) => { b.position.z = 0.02 + (i % 6 === 2 ? 0.26 * heat : 0); }) };
  },

  store: (m) => {
    const discs = [0, 1, 2].map((i) => group(puck(0.68, 0.38, m.body), puck(0.695, 0.09, i === 1 ? m.gold : m.accent, 0, 0.145, 0, 0.02)));
    const g = group(...discs);
    return { group: g, height: 1.4, tick: (t, heat) => discs.forEach((d, i) => { d.position.y = i * (0.43 + heat * 0.1); d.rotation.y = heat * i * 0.6; }) };
  },

  model: (m, size = 1) => {
    const g = group(box(1.34, 1.34, 1.34, m.dark, 0, 0.75, 0, 0.16), box(1.5, 0.14, 1.5, m.shade, 0, 0.07, 0, 0.05));
    const n = 5;
    const dots = new THREE.InstancedMesh(new RoundedBoxGeometry(0.13, 0.13, 0.05, 2, 0.02), m.core, n * n * 3);
    const q = [new THREE.Quaternion(), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)];
    const cells = [];
    for (let f = 0; f < 3; f += 1) {
      for (let i = 0; i < n * n; i += 1) {
        const a = ((i % n) - 2) * 0.21;
        const y = 0.75 + (Math.floor(i / n) - 2) * 0.21;
        cells.push({ f, p: f === 0 ? new THREE.Vector3(a, y, 0.672) : new THREE.Vector3(f === 1 ? 0.672 : -0.672, y, a), phase: (i * 37 + f * 11) % 23 });
      }
    }
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    const tick = (t, heat) => {
      cells.forEach((c, i) => {
        const on = 0.42 + 0.58 * Math.max(0, wave(t, 1.1 + heat * 7, c.phase)) ** 2;
        dots.setMatrixAt(i, matrix.compose(c.p, q[c.f], scale.set(on, on, 1)));
      });
      dots.instanceMatrix.needsUpdate = true;
    };
    tick(0, 0);
    g.add(dots);
    g.scale.setScalar(size);
    return { group: g, height: 1.5 * size, tick };
  },
  "model-small": (m) => BUILDERS.model(m, 0.76),
  "model-large": (m) => BUILDERS.model(m, 1.16),

  agent: (m) => {
    const track = mesh(new THREE.TorusGeometry(0.72, 0.085, 16, 60), m.body, 0, 0.36, 0);
    track.rotation.x = Math.PI / 2;
    const ball = sphere(0.17, m.gold, 0.72, 0.42, 0);
    const head = group(puck(0.4, 0.62, m.dark, 0, 0.12, 0, 0.14), box(0.34, 0.1, 0.06, m.core, 0, 0.5, 0.38, 0.03));
    const eye = head.children[1];
    const posts = [0, 1, 2, 3].map((i) => puck(0.07, 0.34, m.shade, Math.cos((i * Math.PI) / 2 + 0.78) * 0.72, 0, Math.sin((i * Math.PI) / 2 + 0.78) * 0.72, 0.02));
    let angle = 0;
    let last = 0;
    return {
      group: group(track, ball, head, ...posts),
      height: 1.1,
      face: true,
      tick: (t, heat) => {
        angle += Math.min(0.05, t - last) * (1.1 + heat * 6);
        last = t;
        ball.position.set(Math.cos(angle) * 0.72, 0.45, Math.sin(angle) * 0.72);
        eye.scale.y = 1 + heat * 0.8;
      },
    };
  },

  team: (m) => {
    const lead = group(box(0.62, 1.15, 0.62, m.dark, 0, 0.575, 0, 0.12), box(0.36, 0.1, 0.05, m.core, 0, 0.86, 0.31, 0.02));
    lead.position.set(0, 0, -0.42);
    const workers = [-0.62, 0, 0.62].map((x) => group(box(0.46, 0.5, 0.46, m.body, 0, 0.25, 0, 0.1), box(0.46, 0.12, 0.46, m.accent, 0, 0.52, 0, 0.05)));
    workers.forEach((w, i) => w.position.set((i - 1) * 0.62, 0, 0.48));
    return { group: group(lead, ...workers), height: 1.25, face: true, tick: (t, heat) => workers.forEach((w, i) => { w.position.y = Math.max(0, wave(t, 2 + heat * 5, i * 2.1)) * (0.08 + heat * 0.2); }) };
  },

  router: (m) => {
    const arm = group(box(1.05, 0.13, 0.24, m.gold, 0.26, 0, 0, 0.05), puck(0.2, 0.22, m.dark, 0, -0.07, 0));
    arm.position.y = 0.62;
    const ports = [-0.72, 0, 0.72].map((a) => {
      const p = box(0.3, 0.2, 0.26, m.lamp, Math.cos(a) * 0.68, 0.36, -Math.sin(a) * 0.68, 0.05);
      p.rotation.y = a;
      return p;
    });
    return { group: group(puck(0.8, 0.3, m.body), puck(0.6, 0.18, m.accent, 0, 0.3, 0), ...ports, arm), height: 0.95, tick: (t, heat) => { arm.rotation.y = wave(t, 0.7) * 0.72 + heat * wave(t, 6) * 0.4; } };
  },

  meter: (m) => {
    const drum = puck(0.78, 0.36, m.dark, 0, 0, 0, 0.08);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(0, 0.92, -0.18);
    const dial = puck(0.66, 0.05, m.body, 0, 0, 0, 0.02);
    dial.rotation.x = Math.PI / 2;
    dial.position.set(0, 0.92, 0.17);
    const g = group(box(1.1, 0.24, 0.62, m.shade, 0, 0.12, 0), drum, dial);
    for (let i = 0; i < 7; i += 1) {
      const a = Math.PI * (1.15 - (i / 6) * 1.3);
      const tick = box(0.07, 0.15, 0.04, i > 4 ? m.alert : m.accent, Math.cos(a) * 0.52, 0.92 + Math.sin(a) * 0.52, 0.225, 0.015);
      tick.rotation.z = a - Math.PI / 2;
      g.add(tick);
    }
    const needle = group(box(0.07, 0.5, 0.04, m.dark, 0, 0.2, 0, 0.02), puck(0.09, 0.08, m.gold, 0, 0, 0));
    needle.children[1].rotation.x = Math.PI / 2;
    needle.position.set(0, 0.92, 0.25);
    g.add(needle);
    return { group: g, height: 1.75, face: true, tick: (t, heat) => { needle.rotation.z = 0.9 - (0.35 + 0.1 * wave(t, 1.3) + heat * 0.9) * 1.1; } };
  },

  scale: (m) => {
    const pan = (x) => group(puck(0.32, 0.09, m.gold, x, -0.5, 0, 0.03), box(0.03, 0.46, 0.03, m.shade, x, -0.24, 0, 0.01));
    const beam = group(box(1.5, 0.1, 0.12, m.accent, 0, 0, 0, 0.04), pan(-0.68), pan(0.68), sphere(0.13, m.dark, 0, 0.02, 0.02));
    beam.position.y = 1.4;
    const pans = [beam.children[1], beam.children[2]];
    return {
      group: group(puck(0.5, 0.18, m.body), puck(0.085, 1.3, m.body, 0, 0.12, 0, 0.03), beam),
      height: 1.62,
      face: true,
      tick: (t, heat) => {
        const a = wave(t, 1.2) * 0.05 + heat * wave(t, 4.5) * 0.22;
        beam.rotation.z = a;
        pans[0].position.y = 0.68 * Math.sin(a) * 0.1;
      },
    };
  },

  wheel: (m) => {
    const rim = mesh(new THREE.TorusGeometry(0.76, 0.13, 18, 64), m.accent);
    const wheel = group(rim, puck(0.17, 0.3, m.dark, 0, 0, 0));
    wheel.children[1].rotation.x = Math.PI / 2;
    wheel.children[1].position.z = -0.15;
    for (let i = 0; i < 5; i += 1) {
      const s = box(0.09, 0.66, 0.09, m.body, 0, 0, 0, 0.03);
      const a = (i / 5) * Math.PI * 2;
      s.position.set(Math.sin(a) * 0.4, Math.cos(a) * 0.4, 0);
      s.rotation.z = -a;
      wheel.add(s, sphere(0.13, m.gold, Math.sin(a) * 0.76, Math.cos(a) * 0.76, 0));
    }
    wheel.position.y = 1.02;
    let last = 0;
    return {
      group: group(box(1.0, 0.16, 0.8, m.shade, 0, 0.08, 0), box(0.12, 1.0, 0.12, m.body, 0, 0.55, -0.3), wheel),
      height: 1.98,
      face: true,
      tick: (t, heat) => { wheel.rotation.z -= Math.min(0.05, t - last) * (0.5 + heat * 5); last = t; },
    };
  },

  tower: (m) => {
    const mast = mesh(new THREE.CylinderGeometry(0.17, 0.42, 1.5, 6), m.body, 0, 0.85, 0);
    const bowl = mesh(new THREE.SphereGeometry(0.5, 32, 14, 0, Math.PI * 2, 0, 1.05), m.accent);
    bowl.material = m.accent.clone();
    bowl.material.side = THREE.DoubleSide;
    bowl.userData.follows = m.accent;
    bowl.rotation.x = -Math.PI / 2 - 0.5;
    bowl.position.set(0, 0.25, -0.12);
    const dish = group(bowl, sphere(0.09, m.gold, 0, 0.34, 0.22), box(0.2, 0.2, 0.2, m.dark, 0, 0, 0));
    dish.position.y = 1.65;
    const lamps = [0.5, 0.85, 1.2].map((y) => box(0.12, 0.13, 0.06, m.lamp, 0, y, 0.4 - y * 0.16, 0.02));
    return { group: group(puck(0.62, 0.16, m.shade), mast, dish, ...lamps), height: 2.25, tick: (t, heat) => { dish.rotation.y = t * 0.5 + heat * wave(t, 5) * 0.5; } };
  },

  siren: (m) => {
    const dome = mesh(new THREE.SphereGeometry(0.36, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.alert, 0, 1.12, 0);
    const g = group(
      box(1.4, 0.8, 1.0, m.body, 0, 0.45, 0, 0.1), puck(0.44, 0.24, m.dark, 0, 0.86, 0, 0.05), dome,
      ...[-0.42, 0, 0.42].map((x) => box(0.26, 0.26, 0.05, m.lamp, x, 0.5, 0.5, 0.03)), box(1.5, 0.1, 1.1, m.shade, 0, 0.05, 0, 0.04),
    );
    return { group: g, height: 1.5, face: true, tick: (t, heat) => dome.scale.setScalar(1 + 0.03 * wave(t, 3) + heat * 0.16 * (1 + wave(t, 12))) };
  },

  chip: (m) => {
    const g = group(box(1.7, 0.12, 1.3, m.accent, 0, 0.06, 0, 0.05), box(1.4, 0.24, 1.0, m.dark, 0, 0.24, 0));
    for (let i = 0; i < 8; i += 1) g.add(box(0.07, 0.36, 0.94, m.shade, -0.6 + i * 0.171, 0.5, 0, 0.02));
    const fans = [-0.36, 0.36].map((x) => {
      const f = group(puck(0.31, 0.1, m.dark), puck(0.09, 0.14, m.gold));
      for (let i = 0; i < 5; i += 1) {
        const b = box(0.2, 0.04, 0.1, m.body, 0, 0.11, 0, 0.015);
        b.position.set(Math.cos((i / 5) * 6.283) * 0.18, 0.11, Math.sin((i / 5) * 6.283) * 0.18);
        b.rotation.y = -(i / 5) * 6.283;
        f.add(b);
      }
      f.position.set(x, 0.68, 0);
      return f;
    });
    g.add(...fans, box(0.3, 0.06, 0.08, m.lamp, 0.6, 0.15, 0.62, 0.02));
    let last = 0;
    return { group: g, height: 1.0, tick: (t, heat) => { fans.forEach((f) => { f.rotation.y += Math.min(0.05, t - last) * (2 + heat * 16); }); last = t; } };
  },

  wave: (m) => {
    const base = [0.5, 0.95, 1.4, 0.8, 1.2, 0.65, 0.4];
    const bars = base.map((h, i) => box(0.15, 1, 0.3, i % 3 === 1 ? m.gold : m.accent, (i - 3) * 0.225, 0.2, 0, 0.07));
    return { group: group(box(1.76, 0.2, 0.72, m.body, 0, 0.1, 0), ...bars), height: 1.65, face: true, tick: (t, heat) => bars.forEach((b, i) => { const h = base[i] * (0.62 + 0.3 * wave(t, 2.2 + heat * 7, i * 1.3)); b.scale.y = h; b.position.y = 0.2 + h / 2; }) };
  },

  tool: (m) => {
    const gear = group(puck(0.42, 0.2, m.gold, 0, 0, 0, 0.04), puck(0.14, 0.26, m.dark));
    for (let i = 0; i < 9; i += 1) {
      const a = (i / 9) * Math.PI * 2;
      const t = box(0.2, 0.18, 0.17, m.gold, Math.cos(a) * 0.46, 0.1, Math.sin(a) * 0.46, 0.03);
      t.rotation.y = -a;
      gear.add(t);
    }
    gear.position.set(-0.12, 0.88, 0);
    const small = gear.clone();
    small.scale.setScalar(0.52);
    small.position.set(0.52, 0.88, 0.32);
    let last = 0;
    return {
      group: group(box(1.5, 0.72, 1.2, m.body, 0, 0.42, 0, 0.1), box(1.6, 0.12, 1.3, m.shade, 0, 0.82, 0, 0.04), box(1.52, 0.12, 1.22, m.dark, 0, 0.1, 0, 0.04), gear, small),
      height: 1.2,
      tick: (t, heat) => { const d = Math.min(0.05, t - last) * (0.5 + heat * 6); gear.rotation.y += d; small.rotation.y -= d * 1.9; last = t; },
    };
  },

  queue: (m) => {
    const items = [0, 1, 2, 3].map((i) => box(0.3, 0.3, 0.42, i % 2 ? m.gold : m.accent, 0, 0.56, 0, 0.06));
    const g = group(box(1.8, 0.14, 0.86, m.dark, 0, 0.32, 0, 0.06), box(1.8, 0.2, 0.08, m.body, 0, 0.4, 0.43, 0.03), box(1.8, 0.2, 0.08, m.body, 0, 0.4, -0.43, 0.03), ...items);
    for (const x of [-0.7, 0.7]) g.add(box(0.14, 0.3, 0.7, m.shade, x, 0.15, 0));
    let shift = 0;
    let last = 0;
    return { group: g, height: 0.95, tick: (t, heat) => { shift += Math.min(0.05, t - last) * (0.12 + heat * 0.9); last = t; items.forEach((b, i) => { const p = (shift + i * 0.42) % 1.68; b.position.x = p - 0.84; b.scale.setScalar(Math.min(1, Math.min(p, 1.68 - p) / 0.12 + 0.01)); }); } };
  },

  cache: (m) => {
    const drawers = [];
    const g = group(box(1.4, 1.1, 0.9, m.body, 0, 0.57, -0.05, 0.08));
    for (let i = 0; i < 6; i += 1) {
      const d = group(box(0.38, 0.42, 0.14, i === 4 ? m.gold : m.accent, 0, 0, 0, 0.04), box(0.14, 0.05, 0.06, m.dark, 0, 0.06, 0.09, 0.015));
      d.position.set(((i % 3) - 1) * 0.43, 0.34 + Math.floor(i / 3) * 0.48, 0.42);
      drawers.push(d);
      g.add(d);
    }
    return { group: g, height: 1.2, face: true, tick: (t, heat) => { drawers[4].position.z = 0.42 + heat * 0.36; } };
  },

  docs: (m) => {
    const sheets = [0, 1, 2, 3].map((i) => {
      const s = box(1.05, 0.07, 1.36, i % 2 ? m.shade : m.body, 0, 0.06 + i * 0.12, 0, 0.03);
      s.rotation.y = (i - 1.5) * 0.09;
      return s;
    });
    const lines = group(...[0, 1, 2, 3, 4].map((i) => box(i === 4 ? 0.4 : 0.72 - (i % 2) * 0.12, 0.03, 0.08, i === 0 ? m.accent : m.dark, i === 4 ? -0.16 : -(i % 2) * 0.06, 0, -0.42 + i * 0.2, 0.012)));
    lines.position.y = 0.48;
    lines.rotation.y = 0.135;
    return { group: group(...sheets, lines), height: 0.75, tick: (t, heat) => { sheets[3].position.y = 0.42 + heat * 0.24; lines.position.y = 0.48 + heat * 0.24; } };
  },

  screen: (m) => {
    const slab = group(box(1.24, 1.5, 0.12, m.dark, 0, 0, 0, 0.055), box(1.06, 1.3, 0.04, m.body, 0, 0, 0.055, 0.02));
    const lines = [0.36, 0.14, -0.08, -0.3].map((y, i) => {
      const l = box(0.8, 0.09, 0.03, i === 0 ? m.accent : m.shade, 0, y, 0.085, 0.012);
      slab.add(l);
      return l;
    });
    slab.position.set(0, 0.92, 0);
    slab.rotation.x = -0.2;
    return { group: group(slab, box(0.9, 0.14, 0.8, m.shade, 0, 0.07, -0.05)), height: 1.7, face: true, tick: (t, heat) => lines.forEach((l, i) => { const w = Math.min(1, Math.max(0.12, (1 - heat) * 4 - i)) * (i === 3 ? 0.6 : 1); l.scale.x = w; l.position.x = -0.4 * (1 - w); }) };
  },

  stop: (m) => {
    const sign = mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.12, 8), m.alert, 0, 1.18, 0);
    sign.rotation.set(Math.PI / 2, Math.PI / 8, 0, "YXZ");
    sign.rotation.set(Math.PI / 2, 0, 0);
    sign.geometry.rotateY(Math.PI / 8);
    const g = group(puck(0.36, 0.14, m.shade), puck(0.06, 1.1, m.dark, 0, 0.1, 0, 0.02), sign, box(0.66, 0.14, 0.05, m.body, 0, 1.18, 0.07, 0.02));
    return { group: g, height: 1.78, face: true, tick: (t, heat) => { g.rotation.z = heat * wave(t, 22) * 0.05; } };
  },
};

export const KINDS = Object.keys(BUILDERS);

export function buildPiece(kind, mats) {
  const builder = BUILDERS[kind];
  if (!builder) throw new Error(`Unknown piece: ${kind}`);
  return builder(mats);
}

/** The tower's dish uses its own two-sided copy of a shared material. Keep it in step with the theme. */
export function syncClones(root) {
  root.traverse((o) => {
    const src = o.userData.follows;
    if (!src) return;
    o.material.color.copy(src.color);
    o.material.emissive.copy(src.emissive);
    o.material.emissiveIntensity = src.emissiveIntensity;
  });
}

export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    if (o.material) for (const m of [o.material].flat()) { m.map?.dispose(); m.dispose(); }
  });
}
