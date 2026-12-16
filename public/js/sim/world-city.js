// 실제 동네 맵 (OpenStreetMap 건물·도로 + 지형 높이)
// 맵 파일은 scripts/build-map.mjs 로 만들어서 public/maps/<이름>.json 에 있음
// 지도 © OpenStreetMap contributors
import * as THREE from 'three';
import { addSkyAndSun } from './world.js';
import { makeFacades, TINTS, BAY, FLOOR } from './city-facades.js';
import { buildRoads, addGroundDetail } from './city-ground.js';

// ---------- 위성사진 (브이월드) ----------
// 맵 전체를 덮는 위성사진 조각(확대 18단계, 한 점 약 0.5m)을 받아서 큰 그림 한 장으로 이어 붙임
// 조각은 서버가 브이월드에서 대신 받아 바로 넘겨줌 (저장하지 않음)
function mercPx(lat, lon, z) {
  const n = 2 ** z * 256;
  return [(lon + 180) / 360 * n, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n];
}
async function loadSatellite(data, { maxSize = 8192, onProgress } = {}) {
  const T = data.terrain, G = data.geo;
  const xMin = T.x0, xMax = T.x0 + (T.nx - 1) * T.cell, zMin = T.z0, zMax = T.z0 + (T.nz - 1) * T.cell;
  const lonOf = (x) => G.lon0 + x / G.mLon, latOf = (z) => G.lat0 - z / G.mLat;
  let z = 18, tx0, ty0, tx1, ty1;
  for (; z >= 15; z--) {
    const [ax, ay] = mercPx(latOf(zMin), lonOf(xMin), z); // 북서쪽
    const [bx, by] = mercPx(latOf(zMax), lonOf(xMax), z); // 남동쪽
    tx0 = Math.floor(ax / 256); ty0 = Math.floor(ay / 256); tx1 = Math.floor(bx / 256); ty1 = Math.floor(by / 256);
    if ((tx1 - tx0 + 1) * 256 <= maxSize && (ty1 - ty0 + 1) * 256 <= maxSize) break;
  }
  const W = (tx1 - tx0 + 1) * 256, H = (ty1 - ty0 + 1) * 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#7d8070'; g.fillRect(0, 0, W, H);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
  let done = 0, failed = 0;
  async function worker() {
    while (jobs.length) {
      const [tx, ty] = jobs.shift();
      try {
        const r = await fetch(`/api/vworld-sat/${z}/${ty}/${tx}`);
        if (!r.ok) throw new Error(r.status);
        const bmp = await createImageBitmap(await r.blob());
        g.drawImage(bmp, (tx - tx0) * 256, (ty - ty0) * 256);
        bmp.close && bmp.close();
      } catch { failed++; }
      done++;
      if (onProgress) onProgress(done, done + jobs.length);
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));
  if (failed === done) throw new Error('위성사진을 하나도 못 받았어요. .env의 VWORLD_KEY와 인터넷 연결을 확인해 주세요.');
  // 미터 좌표 → 그림 위치 (0~1)
  const ox = tx0 * 256, oy = ty0 * 256;
  const uvOf = (x, zz) => {
    const [px, py] = mercPx(latOf(zz), lonOf(x), z);
    return [(px - ox) / W, 1 - (py - oy) / H];
  };
  const pxOf = (x, zz) => { const [px, py] = mercPx(latOf(zz), lonOf(x), z); return [px - ox, py - oy]; };
  return { canvas: c, uvOf, pxOf, zoom: z, failed };
}

function b64(str, Type) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Type(bytes.buffer);
}

// 정해진 난수
function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// 건물 벽 무늬: 창문 4칸 x 4층 (불 켜진 창, 커튼 친 창이 섞이게)
function windowTexture() {
  const S = 256, n = 4, cw = S / n;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  const r = rng(99);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * cw, y = j * cw;
    // 층 사이 띠
    g.fillStyle = 'rgba(0,0,0,0.06)';
    g.fillRect(x, y + cw - 6, cw, 6);
    // 창문
    const lit = r();
    g.fillStyle = lit < 0.15 ? '#c9b98f' : lit < 0.55 ? '#4a5866' : '#5d6e7e';
    g.fillRect(x + cw * 0.18, y + cw * 0.22, cw * 0.64, cw * 0.48);
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.fillRect(x + cw * 0.18, y + cw * 0.22, cw * 0.64, 3);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(x + cw * 0.495, y + cw * 0.22, 2, cw * 0.48);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 땅 질감 (얼룩덜룩하게)
function noiseTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  const r = rng(7);
  for (let i = 0; i < 6000; i++) {
    const v = 200 + Math.floor(r() * 55);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function padTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#3b4148';
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#f2c94c'; g.lineWidth = 10;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 16, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 130px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('H', S / 2, S / 2 + 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 기와 지붕 무늬 (가로 줄 + 기와 끝 그림자) 2m x 1.2m
function roofTileTexture() {
  const W = 256, Hh = 154;
  const c = document.createElement('canvas');
  c.width = W; c.height = Hh;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, Hh);
  const r = rng(5);
  for (let y = 0; y < Hh; y += 22) {
    for (let x = 0; x < W; x += 16) {
      const v = 200 + Math.floor(r() * 50);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x + 1, y, 14, 20);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y + 19, W, 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const GROUND_COLORS = [
  '#8f8b82', // 0 동네 바닥 (콘크리트)
  '#5f8a46', // 1 공원·잔디
  '#3f6236', // 2 숲
  '#5e9150', // 3 운동장 (인조잔디)
  '#4f7fa6', // 4 물
  '#76777b', // 5 주차장
];
const BUILDING_COLORS = ['#ece6da', '#d8d8d6', '#b98d6e', '#cdbb9f', '#a3acb5', '#e5d7c3'];

export async function loadCity(scene, id, { quality = 1, renderer = null, onProgress = null } = {}) {
  const res = await fetch(`/maps/${id}.json`);
  if (!res.ok) throw new Error('맵 파일을 찾을 수 없어요: ' + id);
  const data = await res.json();
  let sat = null;
  if (data.satellite) {
    const maxSize = renderer ? Math.min(8192, renderer.capabilities.maxTextureSize) : 4096;
    sat = await loadSatellite(data, { maxSize, onProgress });
  }
  return buildCity(scene, data, { quality, sat, renderer });
}

export function buildCity(scene, data, { quality = 1, sat = null, renderer = null } = {}) {
  const V = data.view || {};
  const env = addSkyAndSun(scene, { quality, fogNear: V.fogNear || (sat ? 400 : 180), fogFar: V.fogFar || (sat ? 1400 : 950) });
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;

  let leafHi = null, leafLo = null; // 나무 잎 모양 (가까이/멀리)

  // ---------- 400m 칸 ----------
  // 건물·길·나무를 칸마다 따로 묶어서, 화면에 들어온 칸만 그리고 먼 칸은 안 그림.
  // 그림자는 드론 근처 칸만 만듦 (update에서 매번 정함)
  const CH = 400;
  const chunks = new Map();
  function chunkAt(x, z) {
    const i = Math.floor(x / CH), j = Math.floor(z / CH), k = i + ',' + j;
    let c = chunks.get(k);
    if (!c) {
      c = { group: new THREE.Group(), trees: new THREE.Group(), cx: (i + 0.5) * CH, cz: (j + 0.5) * CH, casters: [] };
      scene.add(c.group, c.trees); // 나무는 따로 (더 가까이에서만 그림)
      chunks.set(k, c);
    }
    return c;
  }
  let satTex = null;
  if (sat) {
    satTex = new THREE.CanvasTexture(sat.canvas);
    satTex.colorSpace = THREE.SRGBColorSpace;
    satTex.anisotropy = maxAniso;
  }
  const T = data.terrain;
  const H = b64(T.heights, Int16Array);
  const C = b64(T.classes, Uint8Array);
  const NX = T.nx, NZ = T.nz, CELL = T.cell, X0 = T.x0, Z0 = T.z0;
  const hAt = (i, j) => H[Math.min(NZ - 1, Math.max(0, j)) * NX + Math.min(NX - 1, Math.max(0, i))] / 10;

  // 어느 위치든 땅 높이 (드론 착지·카메라·건물에 씀)
  function groundAt(x, z) {
    const fx = (x - X0) / CELL, fz = (z - Z0) / CELL;
    const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
    const a = hAt(i, j), b = hAt(i + 1, j), c = hAt(i, j + 1), d = hAt(i + 1, j + 1);
    // 아래 지형 그물과 똑같이 삼각형 두 개(대각선 b–c)로 나눠서 계산 (비탈에서 땅 속에 묻히지 않게)
    return ax + az <= 1 ? a + (b - a) * ax + (c - a) * az : d + (c - d) * (1 - ax) + (b - d) * (1 - az);
  }

  // ---------- 지형 ----------
  let terrainMat = null;
  {
    const pos = new Float32Array(NX * NZ * 3);
    const col = new Float32Array(NX * NZ * 3);
    const uv = new Float32Array(NX * NZ * 2);
    const r = rng(3);
    const cc = GROUND_COLORS.map((c) => new THREE.Color(c));
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i, x = X0 + i * CELL, z = Z0 + j * CELL;
      pos[k * 3] = x; pos[k * 3 + 1] = hAt(i, j); pos[k * 3 + 2] = z;
      const base = cc[C[k]] || cc[0];
      const v = 0.92 + r() * 0.12;
      col[k * 3] = base.r * v; col[k * 3 + 1] = base.g * v; col[k * 3 + 2] = base.b * v;
      if (sat) { const [u, w] = sat.uvOf(x, z); uv[k * 2] = u; uv[k * 2 + 1] = w; }
      else { uv[k * 2] = x / 10; uv[k * 2 + 1] = z / 10; }
    }
    const idx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
    let n = 0;
    for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
      const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
      idx[n++] = a; idx[n++] = c; idx[n++] = b;
      idx[n++] = b; idx[n++] = c; idx[n++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    // 위성사진 맵: 사진에 이미 그림자·밝기가 들어 있어서 빛 계산 없이 사진 색 그대로
    terrainMat = sat
      ? new THREE.MeshBasicMaterial({ map: satTex, toneMapped: false })
      : new THREE.MeshStandardMaterial({ vertexColors: true, map: noiseTexture(), roughness: 1 });
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.receiveShadow = true;
    scene.add(mesh);

    // 맵 바깥은 낮은 들판으로 (끝이 허공으로 안 보이게)
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: '#6d7f5c', roughness: 1 }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.5;
    scene.add(outer);
  }

  // ---------- 도로 (땅 위에 붙인 띠) ----------
  function ribbon(lines, lift, colorOf, widthOf) {
    const pos = [], col = [], idx = [];
    const c = new THREE.Color();
    for (const L of lines) {
      const p = L.p, w = widthOf(L) / 2;
      // 4m마다 점을 찍어서 언덕을 따라가게
      const pts = [];
      for (let k = 0; k + 2 < p.length; k += 2) {
        const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
        const len = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(len / 4));
        for (let s = 0; s < steps; s++) pts.push([ax + (bx - ax) * s / steps, az + (bz - az) * s / steps]);
      }
      pts.push([p[p.length - 2], p[p.length - 1]]);
      if (pts.length < 2) continue;
      c.set(colorOf(L));
      const start = pos.length / 3;
      for (let k = 0; k < pts.length; k++) {
        const prev = pts[Math.max(0, k - 1)], next = pts[Math.min(pts.length - 1, k + 1)];
        let dx = next[0] - prev[0], dz = next[1] - prev[1];
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const nx = -dz * w, nz = dx * w;
        const [x, z] = pts[k];
        pos.push(x + nx, groundAt(x + nx, z + nz) + lift, z + nz, x - nx, groundAt(x - nx, z - nz) + lift, z - nz);
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (k > 0) { const a = start + (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }
  const onGround = (level) => ({ polygonOffset: true, polygonOffsetFactor: -level * 2, polygonOffsetUnits: -level * 4 });
  const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, ...onGround(1) });
  const streams = new THREE.Mesh(ribbon(data.streams, 0.12, () => '#4d7ea3', (s) => s.w), roadMat);
  // 차도·보도·차선·횡단보도는 자료로 직접 그림 (가까이 가도 또렷하게)
  const ground = buildRoads(scene, data, groundAt, { maxAniso, onGround, chunkAt });
  addGroundDetail(terrainMat, ground.detail); // 땅에 가까이에서만 보이는 고운 무늬
  if (!sat) { streams.receiveShadow = true; scene.add(streams); } // 물길 (위성사진 맵은 사진에 있음)

  // 경사지붕(네모 건물): 처마를 조금 내고, 긴 쪽 방향으로 용마루 → 면 목록 [[점들], 처마 끝 ax, az, bx, bz]
  function hipRoofFaces(p, eave) {
    const P = [];
    const cx = (p[0] + p[2] + p[4] + p[6]) / 4, cz = (p[1] + p[3] + p[5] + p[7]) / 4;
    for (let k = 0; k < 4; k++) {
      const x = p[k * 2], z = p[k * 2 + 1], dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1;
      P.push([x + dx / l * 0.7, z + dz / l * 0.7]);
    }
    const len = (a, b) => Math.hypot(P[b][0] - P[a][0], P[b][1] - P[a][1]);
    const ab = len(0, 1), bc = len(1, 2);
    const long = ab >= bc;
    const L = (long ? ab : bc) / 2, Wd = (long ? bc : ab) / 2;
    const ux = long ? (P[1][0] - P[0][0]) / ab : (P[2][0] - P[1][0]) / bc;
    const uz = long ? (P[1][1] - P[0][1]) / ab : (P[2][1] - P[1][1]) / bc;
    const rl = Math.max(0, L - Wd);
    const ridgeY = eave + Wd * 0.62;
    const R1 = [cx - ux * rl, ridgeY, cz - uz * rl], R2 = [cx + ux * rl, ridgeY, cz + uz * rl];
    const Y = (q) => [q[0], eave, q[1]];
    const F = [];
    const A = Y(P[0]), B = Y(P[1]), C = Y(P[2]), D = Y(P[3]);
    if (long) {
      F.push([[A, B, R2, R1], A[0], A[2], B[0], B[2]]);
      F.push([[B, C, R2], B[0], B[2], C[0], C[2]]);
      F.push([[C, D, R1, R2], C[0], C[2], D[0], D[2]]);
      F.push([[D, A, R1], D[0], D[2], A[0], A[2]]);
    } else {
      F.push([[A, B, R1], A[0], A[2], B[0], B[2]]);
      F.push([[B, C, R2, R1], B[0], B[2], C[0], C[2]]);
      F.push([[C, D, R2], C[0], C[2], D[0], D[2]]);
      F.push([[D, A, R1, R2], D[0], D[2], A[0], A[2]]);
    }
    return F;
  }
  // 드론 바닥용: 같은 면들을 그릴 때처럼 부채꼴 삼각형으로 [x1,y1,z1, x2,y2,z2, x3,y3,z3]
  function hipRoofTris(p, eave) {
    const out = [];
    for (const [pts] of hipRoofFaces(p, eave)) for (let k = 1; k + 1 < pts.length; k++) out.push([...pts[0], ...pts[k], ...pts[k + 1]]);
    return out;
  }

  // ---------- 건물 (위성사진 맵: 실제 건물 + 용도별 벽 + 위성사진 옥상) ----------
  function buildStyled() {
    const fac = makeFacades(maxAniso);
    const bucket = () => ({ pos: [], nor: [], uv: [], col: [], idx: [] });
    // 칸마다 벽 8가지 + 상가 1층 + 평지붕 + 경사지붕 그릇
    const sets = new Map();
    function setFor(ch) {
      let st = sets.get(ch);
      if (!st) { st = { walls: [0, 1, 2, 3, 4, 5, 6, 7].map(bucket), shopG: bucket(), roof: bucket(), pitched: bucket() }; sets.set(ch, st); }
      return st;
    }
    let walls, shopG, roof, pitched; // 지금 건물이 속한 칸의 그릇
    const c = new THREE.Color(), rcCol = new THREE.Color();
    const r = rng(11);
    const SHOP_H = 3.6; // 상가 1층 높이
    // 지붕 색: 0 회색 콘크리트, 1 진회색, 2 초록 방수, 3 공장 철판, 4 붉은 기와, 5 검은 기와, 6 파란 지붕, 7 갈색 기와
    const ROOF_COLORS = ['#9a9b9c', '#727579', '#5a9468', '#93a0ab', '#a8603f', '#4d535c', '#41709e', '#86624a'];
    function quad(bk, ax, az, bx, bz, y0, y1, u0, u1, v0, v1, nx, nz) {
      const s = bk.pos.length / 3;
      bk.pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
      for (let q = 0; q < 4; q++) { bk.nor.push(nx, 0, nz); bk.col.push(c.r, c.g, c.b); }
      bk.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      bk.idx.push(s, s + 3, s + 2, s, s + 2, s + 1);
    }
    // 경사지붕 한 면: 처마 선(a→b)에서 위로 올라가는 다각형. 무늬는 처마 방향 = u, 비탈 위쪽 = v
    const _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();
    function roofFace(pts, ax, az, bx, bz) {
      const ex = bx - ax, ez = bz - az, el = Math.hypot(ex, ez) || 1;
      _e1.set(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]);
      _e2.set(pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]);
      _n.crossVectors(_e2, _e1).normalize();
      if (_n.y < 0) _n.negate();
      const s = pitched.pos.length / 3;
      for (const [x, y, z] of pts) {
        pitched.pos.push(x, y, z);
        pitched.nor.push(_n.x, _n.y, _n.z);
        pitched.col.push(rcCol.r, rcCol.g, rcCol.b);
        const along = ((x - ax) * ex + (z - az) * ez) / el;
        const up = Math.abs((x - ax) * -ez + (z - az) * ex) / el; // 처마에서 떨어진 거리
        pitched.uv.push(along / 2, up / 1.2);
      }
      for (let k = 1; k + 1 < pts.length; k++) pitched.idx.push(s, s + k, s + k + 1);
    }
    function hipRoof(p, eave) {
      for (const [pts, ax, az, bx, bz] of hipRoofFaces(p, eave)) roofFace(pts, ax, az, bx, bz);
    }
    for (const b of data.buildings) {
      const p = b.p, n = p.length / 2, top = b.t, base = b.b;
      { // 건물 가운데가 속한 칸
        let cx = 0, cz = 0;
        for (let k = 0; k < n; k++) { cx += p[k * 2]; cz += p[k * 2 + 1]; }
        ({ walls, shopG, roof, pitched } = setFor(chunkAt(cx / n, cz / n)));
      }
      const style = b.s === undefined ? 0 : b.s;
      const tints = TINTS[style] || TINTS[0];
      c.set(tints[Math.floor(r() * tints.length)]).multiplyScalar(0.88 + r() * 0.14);
      // 1층은 건물 밑 가장 높은 땅에서 시작 (비탈 아래쪽은 반지하처럼 보임)
      let g0 = -Infinity;
      for (let k = 0; k < n; k++) g0 = Math.max(g0, groundAt(p[k * 2], p[k * 2 + 1]));
      const onTop = base > g0; // 다른 건물 위에 올라간 부분 (타워)
      if (onTop) g0 = base;
      const shopTop = style === 3 && !onTop && top - g0 > SHOP_H + 1 ? g0 + SHOP_H : null;
      let u = Math.floor(r() * 4) * BAY; // 이웃 건물과 창문 줄이 똑같이 맞지 않게
      for (let k = 0; k < n; k++) {
        const ax = p[k * 2], az = p[k * 2 + 1];
        const bx = p[((k + 1) % n) * 2], bz = p[((k + 1) % n) * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const nx = (bz - az) / len, nz = -(bx - ax) / len; // 바깥쪽
        if (shopTop !== null) {
          quad(shopG, ax, az, bx, bz, base, shopTop, u / (BAY * 8), (u + len) / (BAY * 8), 1 - (shopTop - base) / SHOP_H, 1, nx, nz);
          quad(walls[3], ax, az, bx, bz, shopTop, top, u / (BAY * 4), (u + len) / (BAY * 4), 0, (top - shopTop) / (FLOOR * 4), nx, nz);
        } else {
          quad(walls[style] || walls[0], ax, az, bx, bz, base, top, u / (BAY * 4), (u + len) / (BAY * 4), (base - g0) / (FLOOR * 4), (top - g0) / (FLOOR * 4), nx, nz);
        }
        u += len;
      }
      rcCol.set(ROOF_COLORS[b.rc || 0] || ROOF_COLORS[0]).multiplyScalar(0.9 + r() * 0.15);
      // 경사지붕 (네모 건물만)
      if (b.r === 1 && n === 4) { hipRoof(p, top); continue; }
      // 평지붕: 위성사진 맵은 위성사진, 아니면 지붕 색
      const contour = [];
      for (let k = 0; k < n; k++) contour.push(new THREE.Vector2(p[k * 2], p[k * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const s = roof.pos.length / 3;
      for (let k = 0; k < n; k++) {
        roof.pos.push(p[k * 2], top, p[k * 2 + 1]);
        roof.nor.push(0, 1, 0);
        roof.col.push(rcCol.r, rcCol.g, rcCol.b);
        if (sat) { const [uu, vv] = sat.uvOf(p[k * 2], p[k * 2 + 1]); roof.uv.push(uu, vv); }
        else roof.uv.push(p[k * 2] / 4, p[k * 2 + 1] / 4);
      }
      for (const t of tris) roof.idx.push(s + t[0], s + t[2], s + t[1]);
    }
    const geoOf = (bk) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(bk.col, 3));
      geo.setIndex(bk.idx);
      return geo;
    };
    // 재질은 모든 칸이 같이 씀
    const wallMats = fac.walls.map((tex, i) => new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: i === 6 ? 0.3 : 0.85, side: THREE.DoubleSide }));
    const shopMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: fac.shop, roughness: 0.85, side: THREE.DoubleSide });
    const roofMat = sat
      ? new THREE.MeshBasicMaterial({ map: satTex, toneMapped: false, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ vertexColors: true, map: noiseTexture(), roughness: 0.9, side: THREE.DoubleSide });
    const tileMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: roofTileTexture(), roughness: 0.85, side: THREE.DoubleSide });
    for (const [ch, st] of sets) {
      const add = (bk, mat) => {
        if (!bk.idx.length) return;
        const m = new THREE.Mesh(geoOf(bk), mat);
        m.receiveShadow = true;
        ch.group.add(m);
        ch.casters.push(m);
      };
      st.walls.forEach((bk, i) => add(bk, wallMats[i]));
      add(st.shopG, shopMat);
      add(st.roof, roofMat);
      add(st.pitched, tileMat);
    }

    // ---------- 옥상 물건 (물탱크·옥탑방·기계실) ----------
    const props = data.props || [];
    if (props.length) {
      const kinds = [
        { geo: new THREE.CylinderGeometry(1.1, 1.1, 1.9, 12).translate(0, 0.95, 0), colors: ['#a9b8c4', '#3f7fbf', '#c9cfd4'] }, // 물탱크
        { geo: new THREE.BoxGeometry(3.4, 2.6, 3.0).translate(0, 1.3, 0), colors: ['#e8e2d6', '#d9d4c9', '#c9b9a4', '#e4e9ec'] }, // 옥탑방
        { geo: new THREE.BoxGeometry(5.5, 3.6, 4.5).translate(0, 1.8, 0), colors: ['#9ea3a8', '#b5b8bb', '#8f969c'] },         // 기계실
      ];
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
      const propMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
      const byChunk = new Map();
      for (const pp of props) {
        const ch = chunkAt(pp[0], pp[2]);
        if (!byChunk.has(ch)) byChunk.set(ch, [[], [], []]);
        byChunk.get(ch)[pp[3]].push(pp);
      }
      for (const [ch, lists] of byChunk) {
        kinds.forEach((kd, ki) => {
          const list = lists[ki];
          if (!list.length) return;
          const im = new THREE.InstancedMesh(kd.geo, propMat, list.length);
          list.forEach((pp, k) => {
            q.setFromAxisAngle(up, -pp[4]);
            m4.compose(pv.set(pp[0], pp[1], pp[2]), q, sc);
            im.setMatrixAt(k, m4);
            im.setColorAt(k, c.set(kd.colors[Math.floor(r() * kd.colors.length)]));
          });
          im.computeBoundingSphere();
          im.receiveShadow = true;
          ch.group.add(im);
          ch.casters.push(im);
        });
      }
    }
  }

  // ---------- 건물 ----------
  // 용도별 벽 자료(s)가 있는 맵 (위성사진 맵, 가상 도시)
  if (data.buildings.length && data.buildings[0].s !== undefined) buildStyled();
  else {
    const wallPos = [], wallNor = [], wallUv = [], wallCol = [], wallIdx = [];
    const roofPos = [], roofCol = [], roofIdx = [];
    const c = new THREE.Color(), rc = new THREE.Color();
    const FLOOR = 3.0, BAY = 3.4; // 층 높이, 창문 한 칸 폭 (m)
    const r = rng(11);
    for (const b of data.buildings) {
      const p = b.p, n = p.length / 2;
      const base = b.b, top = b.t;
      c.set(BUILDING_COLORS[b.c % BUILDING_COLORS.length]);
      const shade = 0.9 + r() * 0.15;
      c.multiplyScalar(shade);
      // 벽
      let u = 0;
      for (let k = 0; k < n; k++) {
        const ax = p[k * 2], az = p[k * 2 + 1];
        const bx = p[((k + 1) % n) * 2], bz = p[((k + 1) % n) * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const nx = (bz - az) / len, nz = -(bx - ax) / len; // 바깥쪽
        const s = wallPos.length / 3;
        wallPos.push(ax, base, az, bx, base, bz, bx, top, bz, ax, top, az);
        for (let q = 0; q < 4; q++) { wallNor.push(nx, 0, nz); wallCol.push(c.r, c.g, c.b); }
        const u0 = u / (BAY * 4), u1 = (u + len) / (BAY * 4);
        // 창문 줄이 땅에서부터 시작하도록 (언덕에 묻힌 부분은 땅속)
        const v0 = 0, v1 = (top - base) / (FLOOR * 4);
        wallUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
        wallIdx.push(s, s + 3, s + 2, s, s + 2, s + 1);
        u += len;
      }
      // 지붕 (평평한 옥상)
      const contour = [];
      for (let k = 0; k < n; k++) contour.push(new THREE.Vector2(p[k * 2], p[k * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const s = roofPos.length / 3;
      rc.set('#7d7f83').multiplyScalar(0.85 + r() * 0.3);
      for (let k = 0; k < n; k++) { roofPos.push(p[k * 2], top, p[k * 2 + 1]); roofCol.push(rc.r, rc.g, rc.b); }
      for (const t of tris) roofIdx.push(s + t[0], s + t[2], s + t[1]);
    }
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNor, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
    wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
    wallGeo.setIndex(wallIdx);
    const walls = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ vertexColors: true, map: windowTexture(), roughness: 0.85, side: THREE.DoubleSide }));
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofCol, 3));
    roofGeo.setIndex(roofIdx);
    roofGeo.computeVertexNormals();
    const roofs = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }));
    walls.castShadow = walls.receiveShadow = roofs.castShadow = roofs.receiveShadow = true;
    scene.add(walls, roofs);
  }

  // ---------- 나무 (숲은 둥근 활엽수 위주, 가끔 소나무) ----------
  // 칸마다 따로 묶어서 화면 밖·먼 칸은 안 그림. 잎은 삼각형 20개짜리 단순한 공 모양
  {
    const tr = data.trees, count = tr.length / 3;
    const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 1, 5); trunkGeo.translate(0, 0.5, 0);
    // 가까운 나무는 둥글게(삼각형 80개), 먼 나무는 단순하게(20개) — update에서 바꿔 끼움
    const leafGeo = new THREE.IcosahedronGeometry(1, 0); leafGeo.translate(0, 0.5, 0);
    leafHi = new THREE.IcosahedronGeometry(1, 1); leafHi.translate(0, 0.5, 0);
    leafLo = leafGeo;
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    const byChunk = new Map();
    for (let k = 0; k < count; k++) {
      const ch = chunkAt(tr[k * 3], tr[k * 3 + 1]);
      if (!byChunk.has(ch)) byChunk.set(ch, []);
      byChunk.get(ch).push(k);
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    const r = rng(21), up = new THREE.Vector3(0, 1, 0);
    for (const [ch, list] of byChunk) {
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const leaves = new THREE.InstancedMesh(leafGeo, leafMat, list.length);
      list.forEach((k, n) => {
        const x = tr[k * 3], z = tr[k * 3 + 1], h = tr[k * 3 + 2];
        const g = groundAt(x, z) - 0.3;
        q.setFromAxisAngle(up, r() * 6.28);
        m.compose(p.set(x, g, z), q, s.set(1, h * 0.35, 1));
        trunks.setMatrixAt(n, m);
        const rad = h * (0.3 + r() * 0.12);
        m.compose(p.set(x, g + h * 0.28, z), q, s.set(rad, h * 0.75, rad));
        leaves.setMatrixAt(n, m);
        leaves.setColorAt(n, col.setHSL(0.24 + r() * 0.08, 0.35 + r() * 0.2, 0.2 + r() * 0.1));
      });
      trunks.computeBoundingSphere(); leaves.computeBoundingSphere();
      leaves.receiveShadow = true;
      ch.trees.add(trunks, leaves);
      ch.leaves = leaves;
      ch.casters.push(leaves);
    }
  }

  // ---------- 이착륙장 (출발점) ----------
  const sp = data.spawn;
  // 이착륙장 원판은 땅보다 6cm 위에 깔림 → 드론도 그 위에 앉도록 출발 높이·바닥을 원판 윗면으로
  const PAD_R = 2.2, PAD_LIFT = 0.06;
  const spawn = { x: sp.x, y: groundAt(sp.x, sp.z) + PAD_LIFT, z: sp.z };
  {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(PAD_R, 48), new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.9, ...onGround(3) }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(spawn.x, spawn.y, spawn.z);
    pad.receiveShadow = true;
    scene.add(pad);
  }

  // ---------- 작은 지도 그리기 ----------
  const mapBuildings = data.buildings.map((b) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < b.p.length; k += 2) { x0 = Math.min(x0, b.p[k]); x1 = Math.max(x1, b.p[k]); z0 = Math.min(z0, b.p[k + 1]); z1 = Math.max(z1, b.p[k + 1]); }
    return { p: b.p, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 };
  });
  const AREA_FILL = { park: 'rgba(80,130,60,0.9)', wood: 'rgba(40,78,36,0.95)', pitch: 'rgba(90,140,75,0.95)', water: 'rgba(70,120,170,0.95)', parking: 'rgba(110,110,115,0.8)' };
  function poly(g, p) {
    g.beginPath(); g.moveTo(p[0], p[1]);
    for (let k = 2; k < p.length; k += 2) g.lineTo(p[k], p[k + 1]);
  }
  // 위성사진 맵: 작은 지도에도 위성사진을 그대로 (작게 줄인 그림을 미리 만들어 둠)
  let mini = null;
  if (sat) {
    const xA = T.x0, zA = T.z0, xB = T.x0 + (NX - 1) * CELL, zB = T.z0 + (NZ - 1) * CELL;
    const [pxA, pyA] = sat.pxOf(xA, zA), [pxB, pyB] = sat.pxOf(xB, zB);
    const sx = (xB - xA) / (pxB - pxA), sz = (zB - zA) / (pyB - pyA); // 그림 한 점 = 몇 m
    const small = document.createElement('canvas');
    small.width = small.height = 1024;
    small.getContext('2d').drawImage(sat.canvas, 0, 0, 1024, 1024);
    mini = { img: small, x: xA - pxA * sx, z: zA - pyA * sz, w: sat.canvas.width * sx, h: sat.canvas.height * sz };
  }
  function drawMap(g, cx, cz, range) {
    if (mini) { g.drawImage(mini.img, mini.x, mini.z, mini.w, mini.h); return; }
    // 바탕은 동네(회색), 그 위에 숲·공원·물, 길, 건물 순서로
    g.fillStyle = 'rgba(120,118,110,0.92)';
    g.fillRect(cx - range, cz - range, range * 2, range * 2);
    for (const a of data.areas) {
      if (!AREA_FILL[a.k]) continue;
      g.fillStyle = AREA_FILL[a.k]; poly(g, a.p); g.closePath(); g.fill();
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(70,120,170,0.95)';
    for (const s of data.streams) { g.lineWidth = s.w; poly(g, s.p); g.stroke(); }
    for (const rd of data.roads) {
      g.strokeStyle = rd.f ? 'rgba(200,195,180,0.6)' : 'rgba(235,232,222,0.95)';
      g.lineWidth = rd.w; poly(g, rd.p); g.stroke();
    }
    g.fillStyle = 'rgba(215,205,190,0.95)';
    g.strokeStyle = 'rgba(60,60,60,0.6)'; g.lineWidth = 0.6;
    const lim = range + 30;
    for (const b of mapBuildings) {
      if (Math.abs(b.x - cx) > lim || Math.abs(b.z - cz) > lim) continue;
      poly(g, b.p); g.closePath(); g.fill(); g.stroke();
    }
  }

  // ---------- 건물에 부딪히기 ----------
  // 건물 바닥 모양을 20m 칸에 나눠 담아 두고, 그 위치가 어느 건물 안인지 빨리 찾음
  const BG = 20, bgrid = new Map();
  const blds = data.buildings.map((b) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < b.p.length; k += 2) { x0 = Math.min(x0, b.p[k]); x1 = Math.max(x1, b.p[k]); z0 = Math.min(z0, b.p[k + 1]); z1 = Math.max(z1, b.p[k + 1]); }
    const o = { p: b.p, top: b.t, x0, z0, x1, z1 };
    // 경사지붕(네모 건물): hipRoof가 그리는 것과 똑같은 삼각형을 만들어 둠
    if (data.buildings[0].s !== undefined && b.r === 1 && b.p.length === 8) {
      o.tris = hipRoofTris(b.p, b.t);
      o.peak = Math.max(...o.tris.map((t) => Math.max(t[1], t[4], t[7])));
    }
    return o;
  });
  // 경사지붕이면 그 자리 지붕 높이 (그 자리를 덮는 삼각형에서 높이를 구함), 평지붕이면 옥상 높이
  function roofAt(b, x, z) {
    if (!b.tris) return b.top;
    let best = b.top;
    for (const t of b.tris) {
      const [x1, y1, z1, x2, y2, z2, x3, y3, z3] = t;
      const det = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / det;
      const l2 = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) best = Math.max(best, l1 * y1 + l2 * y2 + l3 * y3);
    }
    return best;
  }
  // 옥상 물건(물탱크·옥탑방·기계실)도 바닥으로 침: [반폭x, 반폭z(원이면 반지름), 높이, 원?]
  const PROP_SIZE = [[1.1, 1.1, 1.9, true], [1.7, 1.5, 2.6, false], [2.75, 2.25, 3.6, false]];
  const pgrid = new Map();
  for (const pp of data.props || []) {
    const key = Math.floor(pp[0] / BG) + ',' + Math.floor(pp[2] / BG);
    if (!pgrid.has(key)) pgrid.set(key, []);
    pgrid.get(key).push(pp);
  }
  function propAt(x, z) {
    let best = null;
    const ci = Math.floor(x / BG), cj = Math.floor(z / BG);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      for (const pp of pgrid.get(i + ',' + j) || []) {
        const [hx, hz, h, round] = PROP_SIZE[pp[3]] || PROP_SIZE[0];
        const dx = x - pp[0], dz = z - pp[2];
        let ok;
        if (round) ok = dx * dx + dz * dz <= hx * hx;
        else { // 물건이 돌아간 만큼 되돌려서 네모 안인지 봄
          const c = Math.cos(pp[4]), s = Math.sin(pp[4]);
          const lx = dx * c + dz * s, lz = -dx * s + dz * c; // 그릴 때 -pp[4]만큼 돌렸으니 반대로
          ok = Math.abs(lx) <= hx && Math.abs(lz) <= hz;
        }
        if (ok && (best === null || pp[1] + h > best)) best = pp[1] + h;
      }
    }
    return best;
  }
  blds.forEach((b, idx) => {
    for (let i = Math.floor(b.x0 / BG); i <= Math.floor(b.x1 / BG); i++)
      for (let j = Math.floor(b.z0 / BG); j <= Math.floor(b.z1 / BG); j++) {
        const k = i + ',' + j; if (!bgrid.has(k)) bgrid.set(k, []); bgrid.get(k).push(idx);
      }
  });
  function inside(px, pz, p) {
    let ins = false;
    for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) {
      const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
      if ((zi > pz) !== (zj > pz) && px < (xj - xi) * (pz - zi) / (zj - zi) + xi) ins = !ins;
    }
    return ins;
  }
  // 겹친 건물(저층 상가 위 타워 등)이 있으면 가장 높은 것
  function buildingAt(x, z) {
    let best = null;
    for (const idx of bgrid.get(Math.floor(x / BG) + ',' + Math.floor(z / BG)) || []) {
      const b = blds[idx];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && (!best || b.top > best.top) && inside(x, z, b.p)) best = b;
    }
    return best;
  }
  // 드론이 옥상보다 높이 있을 때만 옥상을 바닥으로 침 (옆에서 날아들면 옥상으로 순간이동하지 않게)
  let probeY = Infinity;
  function floorAt(x, z) {
    let g = groundAt(x, z) + ground.liftAt(x, z); // 차도·인도·물길은 땅보다 조금 떠 있음
    if ((x - spawn.x) ** 2 + (z - spawn.z) ** 2 < PAD_R * PAD_R) g = Math.max(g, spawn.y); // 이착륙장 원판 위
    const b = buildingAt(x, z);
    if (b) { const r = roofAt(b, x, z); if (probeY >= r - 1) g = Math.max(g, r); }
    const pt = propAt(x, z);
    if (pt !== null && probeY >= pt - 1) g = Math.max(g, pt);
    return g;
  }
  // 지난 장면 자리 → 지금 자리가 건물 벽 안으로 들어가면 벽 앞에서 멈춤
  function collide(prev, drone) {
    const b = buildingAt(drone.pos.x, drone.pos.z);
    if (!b || drone.pos.y >= b.top - 0.3) return null;
    if (buildingAt(prev.x, prev.z) === b) return null; // 원래 안에 있었으면 (출발 자리 등) 그냥 둠
    const speed = Math.hypot(drone.vel.x, drone.vel.z);
    drone.pos.x = prev.x; drone.pos.z = prev.z;
    drone.vel.x *= -0.2; drone.vel.z *= -0.2; // 벽에서 살짝 튕김
    return { speed };
  }

  // 위성사진 맵: 땅이 빛 계산을 안 해서 진짜 그림자가 안 생김 → 드론 밑에 동그란 그림자를 깔아 줌
  let blob = null;
  let chunkTick = -1;
  const TREE_FAR = 700;
  if (sat) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const gg = cv.getContext('2d');
    const gr = gg.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    gg.fillStyle = gr; gg.fillRect(0, 0, 64, 64);
    blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, ...onGround(4) }));
    blob.rotation.x = -Math.PI / 2;
    scene.add(blob);
  }

  return {
    sun: env.sun, sky: env.sky,
    obstacles: [],
    roads: [],
    spawn,
    spawnHeading: sp.heading !== undefined ? -sp.heading * Math.PI / 180 : 0, // 방위 → 드론 방향 (드론 앞쪽 = -Z = 북쪽)
    groundAt: floorAt,
    collide,
    drawMap,
    mapRange: sat ? 150 : 110,
    viewFar: V.far,
    attribution: data.attribution,
    name: data.name,
    follow: env.follow,
    update: (cam, dronePos) => {
      probeY = dronePos.y;
      // 10장면에 한 번: 카메라에서 먼 칸은 숨기고, 드론 근처 칸만 그림자를 만듦
      if ((chunkTick = (chunkTick + 1) % 10) === 0) {
        const far = (V.fogFar || (sat ? 1400 : 950)) + 200;
        for (const ch of chunks.values()) {
          const dc = Math.hypot(ch.cx - cam.position.x, ch.cz - cam.position.z) - CH * 0.71;
          ch.group.visible = dc < far;
          ch.trees.visible = dc < TREE_FAR; // 나무는 작아서 멀면 안 보임 → 안 그림
          if (ch.leaves) ch.leaves.geometry = dc < 250 ? leafHi : leafLo;
          const dd = Math.hypot(ch.cx - dronePos.x, ch.cz - dronePos.z) - CH * 0.71;
          const cast = dd < 120;
          for (const m of ch.casters) m.castShadow = cast;
        }
      }
      if (!blob) return;
      const gy = floorAt(dronePos.x, dronePos.z);
      const hgt = Math.max(0, dronePos.y - gy);
      blob.visible = hgt < 40;
      blob.position.set(dronePos.x, gy + 0.08, dronePos.z);
      blob.scale.setScalar(1.6 + hgt * 0.08);
      blob.material.opacity = Math.max(0, 1 - hgt / 40);
    },
  };
}
