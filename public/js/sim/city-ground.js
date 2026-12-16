// 길바닥을 자료로 직접 그리기 (가까이 가도 또렷하게)
// - 아스팔트·보도블럭은 실제 크기(4m, 2m)마다 반복되는 무늬라서 늘어나지 않음
// - 차선: 노란 중앙선, 흰 차선(점선), 가장자리선. 교차로 안에서는 안 그림
// - 큰 길은 교차로 앞에 횡단보도, 차도 양옆에 보도
// - 위성사진 땅에는 가까이에서만 보이는 고운 무늬(흙·자갈 느낌)를 덧씌움
import * as THREE from 'three';

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function tex(c, maxAniso, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso || 8;
  return t;
}

// 아스팔트 4m x 4m
function asphalt(r) {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#45474a'; g.fillRect(0, 0, S, S);
  // 자갈 알갱이
  for (let i = 0; i < 26000; i++) {
    const v = 40 + Math.floor(r() * 60);
    g.fillStyle = `rgba(${v},${v},${v + 3},${0.35 + r() * 0.4})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
  }
  // 덧씌운 자국 (조금 더 진하거나 연한 네모)
  for (let i = 0; i < 3; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(20,20,22,0.18)' : 'rgba(120,120,120,0.08)';
    g.fillRect(r() * S, r() * S, 60 + r() * 160, 40 + r() * 120);
  }
  // 가는 금
  g.strokeStyle = 'rgba(25,25,25,0.5)'; g.lineWidth = 1.2;
  for (let i = 0; i < 4; i++) {
    let x = r() * S, y = r() * S;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; g.lineTo(x, y); }
    g.stroke();
  }
  return c;
}

// 보도블럭 2m x 2m (회색 직사각형 블록, 반 장씩 어긋나게)
function pavers(r) {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#8e8a84'; g.fillRect(0, 0, S, S);
  const bw = 51.2, bh = 25.6; // 20cm x 10cm
  for (let row = 0; row * bh < S; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let x = -off; x < S; x += bw) {
      const v = 0.85 + r() * 0.2;
      const red = r() < 0.08; // 가끔 붉은 블록
      g.fillStyle = red ? `rgb(${Math.round(150 * v)},${Math.round(105 * v)},${Math.round(95 * v)})` : `rgb(${Math.round(170 * v)},${Math.round(166 * v)},${Math.round(158 * v)})`;
      g.fillRect(x + 1.5, row * bh + 1.5, bw - 3, bh - 3);
    }
  }
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.12})`; g.fillRect(r() * S, r() * S, 2, 2); }
  return c;
}

// 땅에 덧씌우는 고운 무늬 (평균 밝기 0.5 → 곱하면 평균은 그대로)
function detail(r) {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const v = 128 + Math.floor((r() - 0.5) * 120);
    g.fillStyle = `rgba(${v},${v},${v},0.6)`;
    const s = 1 + r() * 3;
    g.fillRect(r() * S, r() * S, s, s);
  }
  return c;
}

export function makeGroundTextures(maxAniso) {
  const r = rng(77);
  return { asphalt: tex(asphalt(r), maxAniso), pavers: tex(pavers(r), maxAniso), detail: tex(detail(r), maxAniso, false) };
}

// 위성사진 땅에 가까이에서만 고운 무늬를 곱해 줌 (멀리서는 사진 그대로)
export function addGroundDetail(material, detailTex) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detailTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDetailPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDetailPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDetailPos;\nuniform sampler2D detailMap;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float dd = distance(vDetailPos, cameraPosition);
          float fade = 1.0 - smoothstep(20.0, 80.0, dd);
          vec3 d1 = texture2D(detailMap, vDetailPos.xz * 0.37).rgb;
          vec3 d2 = texture2D(detailMap, vDetailPos.xz * 1.9).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), (d1 * 0.5 + d2 * 0.5) * 2.0, 0.6 * fade);
        }`);
  };
  material.needsUpdate = true;
}

// ---------- 길 만들기 ----------
export function buildRoads(scene, data, groundAt, { maxAniso = 8, onGround, chunkAt = null }) {
  const T = makeGroundTextures(maxAniso);

  // 교차로를 20m 칸에 담아 두고 가장 가까운 교차로까지 거리를 빨리 구함
  const J = data.junctions || [];
  const JG = 20, jgrid = new Map();
  for (let k = 0; k < J.length; k += 2) {
    const key = Math.floor(J[k] / JG) + ',' + Math.floor(J[k + 1] / JG);
    if (!jgrid.has(key)) jgrid.set(key, []);
    jgrid.get(key).push(J[k], J[k + 1]);
  }
  function junctionDist(x, z) {
    let best = Infinity;
    const ci = Math.floor(x / JG), cj = Math.floor(z / JG);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = jgrid.get(i + ',' + j);
      if (!a) continue;
      for (let k = 0; k < a.length; k += 2) best = Math.min(best, Math.hypot(a[k] - x, a[k + 1] - z));
    }
    return best;
  }

  // 길 가운데 선을 step(m)마다 점으로 (위치, 지금까지 온 거리, 옆 방향)
  function samples(p, step) {
    const out = [];
    let dist = 0;
    for (let k = 0; k + 2 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const n = Math.max(1, Math.ceil(len / step));
      for (let s = 0; s < n; s++) out.push({ x: ax + (bx - ax) * s / n, z: az + (bz - az) * s / n, d: dist + len * s / n });
      dist += len;
    }
    if (p.length >= 4) out.push({ x: p[p.length - 2], z: p[p.length - 1], d: dist });
    // 옆 방향 (앞뒤 점을 보고 부드럽게)
    for (let i = 0; i < out.length; i++) {
      const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      out[i].nx = -dz; out[i].nz = dx; out[i].dx = dx; out[i].dz = dz;
    }
    return out;
  }

  // 띠 하나 그리기: 가운데 선에서 옆으로 offA~offB 만큼, keep(i)가 참인 구간만
  // 칸마다 그릇 (kind: 0 아스팔트, 1 보도블럭, 2 흰 선, 3 노란 선)
  const bucket = () => ({ pos: [], uv: [], idx: [] });
  const sets = new Map();
  function bk(kind, x, z) {
    const ch = chunkAt ? chunkAt(x, z) : null;
    let st = sets.get(ch);
    if (!st) { st = [bucket(), bucket(), bucket(), bucket()]; sets.set(ch, st); }
    return st[kind];
  }
  function strip(kind, sm, offA, offB, lift, uScale, vScale, keep = null) {
    for (let i = 0; i + 1 < sm.length; i++) {
      if (keep && !keep(sm[i], sm[i + 1])) continue;
      const b = bk(kind, sm[i].x, sm[i].z);
      const s = b.pos.length / 3;
      for (const q of [sm[i], sm[i + 1]]) {
        for (const off of [offA, offB]) {
          const x = q.x + q.nx * off, z = q.z + q.nz * off;
          b.pos.push(x, groundAt(x, z) + lift, z);
          b.uv.push(q.d / uScale, off / vScale);
        }
      }
      b.idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3);
    }
  }
  // 네모 하나 (횡단보도 줄무늬): 가운데 (cx,cz), 길 방향 (dx,dz), 길이 L, 폭 W
  function rect(kind, cx, cz, dx, dz, L, W, lift) {
    const nx = -dz, nz = dx, B = bk(kind, cx, cz), s = B.pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = cx + dx * L / 2 * a + nx * W / 2 * b, z = cz + dz * L / 2 * a + nz * W / 2 * b;
      B.pos.push(x, groundAt(x, z) + lift, z);
      B.uv.push(0, 0);
    }
    B.idx.push(s, s + 2, s + 1, s, s + 3, s + 2);
  }
  const ASPHALT = 0, PAVER = 1, WHITE = 2, YELLOW = 3;

  // 드론이 앉는 바닥용: 어느 자리에 길이 얼마나 떠 있는지 (10m 칸에 길 조각을 담아 둠)
  const SG = 10, sgrid = new Map();
  function addSurface(p, half, lift) {
    for (let k = 0; k + 2 < p.length; k += 2) {
      const seg = [p[k], p[k + 1], p[k + 2], p[k + 3], half, lift];
      const i0 = Math.floor((Math.min(seg[0], seg[2]) - half) / SG), i1 = Math.floor((Math.max(seg[0], seg[2]) + half) / SG);
      const j0 = Math.floor((Math.min(seg[1], seg[3]) - half) / SG), j1 = Math.floor((Math.max(seg[1], seg[3]) + half) / SG);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const key = i + ',' + j;
        if (!sgrid.has(key)) sgrid.set(key, []);
        sgrid.get(key).push(seg);
      }
    }
  }
  function liftAt(x, z) {
    let best = 0;
    for (const [ax, az, bx, bz, half, lift] of sgrid.get(Math.floor(x / SG) + ',' + Math.floor(z / SG)) || []) {
      if (lift <= best) continue;
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      const ex = ax + dx * t - x, ez = az + dz * t - z;
      if (ex * ex + ez * ez <= half * half) best = lift;
    }
    return best;
  }
  for (const s of data.streams || []) addSurface(s.p, s.w / 2, 0.12);

  for (const rd of data.roads) {
    const w = rd.w;
    if (rd.f) { // 인도·산책길: 보도블럭
      strip(PAVER, samples(rd.p, 3), -w / 2, w / 2, 0.08, 2, 2);
      addSurface(rd.p, w / 2, 0.08);
      continue;
    }
    const sm = samples(rd.p, 3);
    // 차도 (아스팔트)
    strip(ASPHALT, sm, -w / 2, w / 2, 0.14, 4, 4);
    addSurface(rd.p, w / 2, w >= 7 ? 0.16 : 0.14); // 넓은 길은 차선 높이까지
    if (w >= 7) addSurface(rd.p, w / 2 + 2.2, 0.1);
    // 보도 (차 두 대 이상 다니는 길 양옆)
    if (w >= 7) {
      strip(PAVER, sm, w / 2, w / 2 + 2.2, 0.1, 2, 2);
      strip(PAVER, sm, -w / 2 - 2.2, -w / 2, 0.1, 2, 2);
    }
    if (w < 7) continue; // 골목길은 선 없음

    // ----- 차선 표시 (1m마다 점) -----
    const fine = samples(rd.p, 2); // 2m마다 (점선 3m·빈칸 5m가 대충 맞음)
    const R = Math.max(7, w * 0.7); // 교차로에서 이만큼은 비움
    for (const q of fine) q.j = junctionDist(q.x, q.z);
    const outJ = (a, b) => a.j > R && b.j > R;
    const dashed = (a, b) => outJ(a, b) && (a.d % 8) < 3; // 3m 칠하고 5m 비움
    const L = 0.16;   // 선 굵기
    const lift = 0.16; // 아스팔트(0.14)보다 살짝 위
    if (!rd.o) {
      // 노란 중앙선 (큰 길은 두 줄)
      if (w >= 12) { strip(YELLOW, fine, -0.12 - L, -0.12, lift, 1, 1, outJ); strip(YELLOW, fine, 0.12, 0.12 + L, lift, 1, 1, outJ); }
      else strip(YELLOW, fine, -L / 2, L / 2, lift, 1, 1, outJ);
    }
    // 흰 차선 점선 (한쪽에 차로가 둘 이상일 때)
    const half = rd.o ? w : w / 2;
    const lanes = Math.floor((half - 0.4) / 3.2);
    for (let k = 1; k < lanes; k++) {
      const base = rd.o ? -w / 2 + k * 3.2 : k * 3.2;
      strip(WHITE, fine, base - L / 2, base + L / 2, lift, 1, 1, dashed);
      if (!rd.o) strip(WHITE, fine, -base - L / 2, -base + L / 2, lift, 1, 1, dashed);
    }
    // 가장자리 흰 선
    if (w >= 8) {
      strip(WHITE, fine, w / 2 - 0.35 - L, w / 2 - 0.35, lift, 1, 1, outJ);
      strip(WHITE, fine, -w / 2 + 0.35, -w / 2 + 0.35 + L, lift, 1, 1, outJ);
    }
    // 횡단보도: 교차로 구역에 들어가기 직전·나온 직후 (큰 길만)
    if (w >= 8) {
      for (let i = 1; i < fine.length; i++) {
        const a = fine[i - 1], b = fine[i];
        const enter = a.j > R && b.j <= R, leave = a.j <= R && b.j > R;
        if (!enter && !leave) continue;
        const q = enter ? a : b;
        const back = enter ? -1 : 1; // 교차로 반대쪽으로 2m 물러나서
        const cx = q.x + q.dx * back * 2, cz = q.z + q.dz * back * 2;
        for (let off = -w / 2 + 0.6; off <= w / 2 - 0.6; off += 0.9) {
          rect(WHITE, cx + q.nx * off, cz + q.nz * off, q.dx, q.dz, 3, 0.45, lift);
        }
      }
    }
  }

  const mats = [
    new THREE.MeshStandardMaterial({ map: T.asphalt, roughness: 0.92, side: THREE.DoubleSide, ...onGround(2) }),
    new THREE.MeshStandardMaterial({ map: T.pavers, roughness: 0.95, side: THREE.DoubleSide, ...onGround(1) }),
    new THREE.MeshStandardMaterial({ color: '#e9e9e4', roughness: 0.75, side: THREE.DoubleSide, ...onGround(3) }),
    new THREE.MeshStandardMaterial({ color: '#e3b23c', roughness: 0.75, side: THREE.DoubleSide, ...onGround(3) }),
  ];
  for (const [ch, st] of sets) {
    st.forEach((b, kind) => {
      if (!b.idx.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setIndex(b.idx);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mats[kind]);
      m.receiveShadow = true;
      (ch ? ch.group : scene).add(m);
    });
  }
  return { detail: T.detail, liftAt };
}
