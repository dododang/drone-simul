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
  const env = addSkyAndSun(scene, { quality, fogNear: sat ? 400 : 180, fogFar: sat ? 1400 : 950 });
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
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
    return (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + d * ax) * az;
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
      : null;
    const mesh = new THREE.Mesh(geo, sat
      ? terrainMat
      : new THREE.MeshStandardMaterial({ vertexColors: true, map: noiseTexture(), roughness: 1 }));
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
  const ground = buildRoads(scene, data, groundAt, { maxAniso, onGround });
  if (terrainMat && sat) addGroundDetail(terrainMat, ground.detail); // 위성사진 땅에 고운 무늬
  if (!sat) { streams.receiveShadow = true; scene.add(streams); } // 물길 (위성사진 맵은 사진에 있음)

  // ---------- 건물 (위성사진 맵: 실제 건물 + 용도별 벽 + 위성사진 옥상) ----------
  function buildStyled() {
    const fac = makeFacades(maxAniso);
    const bucket = () => ({ pos: [], nor: [], uv: [], col: [], idx: [] });
    const walls = [0, 1, 2, 3, 4, 5].map(bucket), shopG = bucket();
    const roofPos = [], roofUv = [], roofIdx = [];
    const c = new THREE.Color();
    const r = rng(11);
    const SHOP_H = 3.6; // 상가 1층 높이
    function quad(bk, ax, az, bx, bz, y0, y1, u0, u1, v0, v1, nx, nz) {
      const s = bk.pos.length / 3;
      bk.pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
      for (let q = 0; q < 4; q++) { bk.nor.push(nx, 0, nz); bk.col.push(c.r, c.g, c.b); }
      bk.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      bk.idx.push(s, s + 3, s + 2, s, s + 2, s + 1);
    }
    for (const b of data.buildings) {
      const p = b.p, n = p.length / 2, top = b.t, base = b.b;
      const style = b.s === undefined ? 0 : b.s;
      const tints = TINTS[style];
      c.set(tints[Math.floor(r() * tints.length)]).multiplyScalar(0.88 + r() * 0.14);
      // 1층은 건물 밑 가장 높은 땅에서 시작 (비탈 아래쪽은 반지하처럼 보임)
      let g0 = -Infinity;
      for (let k = 0; k < n; k++) g0 = Math.max(g0, groundAt(p[k * 2], p[k * 2 + 1]));
      const shopTop = style === 3 && top - g0 > SHOP_H + 1 ? g0 + SHOP_H : null;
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
          quad(walls[style], ax, az, bx, bz, base, top, u / (BAY * 4), (u + len) / (BAY * 4), (base - g0) / (FLOOR * 4), (top - g0) / (FLOOR * 4), nx, nz);
        }
        u += len;
      }
      // 옥상: 위성사진을 그대로 (위에서 보면 진짜 지붕)
      const contour = [];
      for (let k = 0; k < n; k++) contour.push(new THREE.Vector2(p[k * 2], p[k * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const s = roofPos.length / 3;
      for (let k = 0; k < n; k++) {
        roofPos.push(p[k * 2], top, p[k * 2 + 1]);
        const [uu, vv] = sat.uvOf(p[k * 2], p[k * 2 + 1]);
        roofUv.push(uu, vv);
      }
      for (const t of tris) roofIdx.push(s + t[0], s + t[2], s + t[1]);
    }
    const meshOf = (bk, tex) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(bk.col, 3));
      geo.setIndex(bk.idx);
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 0.85, side: THREE.DoubleSide }));
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    walls.forEach((bk, i) => { if (bk.idx.length) scene.add(meshOf(bk, fac.walls[i])); });
    if (shopG.idx.length) scene.add(meshOf(shopG, fac.shop));
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
    roofGeo.setIndex(roofIdx);
    scene.add(new THREE.Mesh(roofGeo, new THREE.MeshBasicMaterial({ map: satTex, toneMapped: false, side: THREE.DoubleSide })));
  }

  // ---------- 건물 ----------
  if (sat) buildStyled();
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
  {
    const tr = data.trees, count = tr.length / 3;
    const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 1, 6); trunkGeo.translate(0, 0.5, 0);
    const leafGeo = new THREE.IcosahedronGeometry(1, 1); leafGeo.translate(0, 0.5, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 }), count);
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    const r = rng(21), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < count; k++) {
      const x = tr[k * 3], z = tr[k * 3 + 1], h = tr[k * 3 + 2];
      const g = groundAt(x, z) - 0.3;
      q.setFromAxisAngle(up, r() * 6.28);
      m.compose(p.set(x, g, z), q, s.set(1, h * 0.35, 1));
      trunks.setMatrixAt(k, m);
      const rad = h * (0.3 + r() * 0.12);
      m.compose(p.set(x, g + h * 0.28, z), q, s.set(rad, h * 0.75, rad));
      leaves.setMatrixAt(k, m);
      leaves.setColorAt(k, col.setHSL(0.24 + r() * 0.08, 0.35 + r() * 0.2, 0.2 + r() * 0.1));
    }
    leaves.castShadow = true; leaves.receiveShadow = true;
    scene.add(trunks, leaves);
  }

  // ---------- 이착륙장 (출발점) ----------
  const sp = data.spawn;
  const spawn = { x: sp.x, y: groundAt(sp.x, sp.z), z: sp.z };
  {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(2.2, 48), new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.9, ...onGround(3) }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(spawn.x, spawn.y + 0.06, spawn.z);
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
    return { p: b.p, top: b.t, x0, z0, x1, z1 };
  });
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
  function buildingAt(x, z) {
    for (const idx of bgrid.get(Math.floor(x / BG) + ',' + Math.floor(z / BG)) || []) {
      const b = blds[idx];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inside(x, z, b.p)) return b;
    }
    return null;
  }
  // 드론이 옥상보다 높이 있을 때만 옥상을 바닥으로 침 (옆에서 날아들면 옥상으로 순간이동하지 않게)
  let probeY = Infinity;
  function floorAt(x, z) {
    const g = groundAt(x, z);
    const b = buildingAt(x, z);
    return b && probeY >= b.top - 1 ? Math.max(g, b.top) : g;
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
    attribution: data.attribution,
    name: data.name,
    follow: env.follow,
    update: (cam, dronePos) => {
      probeY = dronePos.y;
      if (!blob) return;
      const gy = floorAt(dronePos.x, dronePos.z);
      const hgt = Math.max(0, dronePos.y - gy);
      blob.visible = hgt < 40;
      blob.position.set(dronePos.x, gy + 0.08, dronePos.z);
      blob.scale.setScalar(0.9 + hgt * 0.06);
      blob.material.opacity = Math.max(0, 1 - hgt / 40);
    },
  };
}
