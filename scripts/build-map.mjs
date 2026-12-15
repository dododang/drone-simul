// OpenStreetMap 원본 + 지형 높이 자료 → 시뮬레이터가 읽는 맵 파일
// 사용법: node scripts/build-map.mjs smu
//   입력: scripts/raw/smu.json (fetch-osm.mjs로 받은 것)
//   지형: AWS 공개 지형 타일 (terrarium, 무료) → scripts/raw/terrain/ 에 저장해 두고 다시 씀
//   출력: public/maps/smu.json
// 지도 자료 © OpenStreetMap contributors (ODbL), 지형 자료 Mapzen/AWS Terrain Tiles
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const areas = JSON.parse(fs.readFileSync(path.join(here, 'areas.json'), 'utf8'));
const id = process.argv[2];
const area = areas[id];
if (!area) { console.log('지역 이름을 적어 주세요:', Object.keys(areas).join(', ')); process.exit(1); }

// ---------- 좌표: 위도·경도 → 미터 (가운데 = origin, 동쪽 = +x, 북쪽 = -z) ----------
const [lat0, lon0] = area.origin;
const M_LAT = 110574;
const M_LON = 111320 * Math.cos(lat0 * Math.PI / 180);
const toX = (lon) => (lon - lon0) * M_LON;
const toZ = (lat) => -(lat - lat0) * M_LAT;
const [S, W, N, E] = area.bbox;
const X0 = toX(W), X1 = toX(E), Z0 = toZ(N), Z1 = toZ(S); // Z0 < Z1

// 정해진 난수 (매번 같은 맵)
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// ---------- 지형 ----------
const TZ = 15; // 지형 타일 확대 단계 (한 점 약 3.8m)
const tileCache = new Map();
async function tile(tx, ty) {
  const key = `${tx}_${ty}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const file = path.join(here, 'raw', 'terrain', `${TZ}_${key}.png`);
  if (!fs.existsSync(file)) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TZ}/${tx}/${ty}.png`;
    const res = await fetch(url, { headers: { 'User-Agent': 'drone-sim-map-build/0.1' } });
    if (!res.ok) throw new Error('지형 타일 실패 ' + url + ' ' + res.status);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const png = PNG.sync.read(fs.readFileSync(file));
  tileCache.set(key, png);
  return png;
}
function globalPx(lat, lon) {
  const n = 2 ** TZ * 256;
  const x = (lon + 180) / 360 * n;
  const y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  return [x, y];
}
async function elevAtPx(px, py) {
  const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
  const t = await tile(tx, ty);
  const ix = Math.min(255, Math.max(0, Math.floor(px - tx * 256)));
  const iy = Math.min(255, Math.max(0, Math.floor(py - ty * 256)));
  const i = (iy * 256 + ix) * 4;
  return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
}
async function elevation(lat, lon) {
  // 주변 네 점을 섞어서 부드럽게
  const [px, py] = globalPx(lat, lon);
  const fx = Math.floor(px - 0.5), fy = Math.floor(py - 0.5);
  const ax = px - 0.5 - fx, ay = py - 0.5 - fy;
  const a = await elevAtPx(fx, fy), b = await elevAtPx(fx + 1, fy);
  const c = await elevAtPx(fx, fy + 1), d = await elevAtPx(fx + 1, fy + 1);
  return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay;
}

// 지형은 동네보다 사방 500m 더 넓게 (맵 끝이 뚝 끊겨 보이지 않게, 주변 산까지)
const PAD = 500;
const CELL = 5; // 지형 격자 간격 (m)
const TX0 = X0 - PAD, TZ0 = Z0 - PAD;
const NX = Math.ceil((X1 - X0 + PAD * 2) / CELL) + 1;
const NZ = Math.ceil((Z1 - Z0 + PAD * 2) / CELL) + 1;
console.log(`지형 격자 ${NX} x ${NZ} (${Math.round(X1 - X0 + PAD * 2)}m x ${Math.round(Z1 - Z0 + PAD * 2)}m)`);
const elev = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++) {
  for (let i = 0; i < NX; i++) {
    const x = TX0 + i * CELL, z = TZ0 + j * CELL;
    const lat = lat0 - z / M_LAT, lon = lon0 + x / M_LON;
    elev[j * NX + i] = await elevation(lat, lon);
  }
}
// 지형 자료는 30m 간격이라 계단이 생김 → 살짝 흐리게
function blur(src, passes) {
  let a = src;
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(a.length);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) continue;
        s += a[jj * NX + ii]; n++;
      }
      b[j * NX + i] = s / n;
    }
    a = b;
  }
  return a;
}
let H = blur(elev, 3);
let minE = Infinity, maxE = -Infinity;
for (const v of H) { minE = Math.min(minE, v); maxE = Math.max(maxE, v); }
for (let k = 0; k < H.length; k++) H[k] -= minE; // 가장 낮은 곳 = 0
console.log(`해발 ${minE.toFixed(0)}m ~ ${maxE.toFixed(0)}m (높이 차 ${(maxE - minE).toFixed(0)}m)`);
function groundAt(x, z) {
  const fx = Math.min(NX - 1.001, Math.max(0, (x - TX0) / CELL));
  const fz = Math.min(NZ - 1.001, Math.max(0, (z - TZ0) / CELL));
  const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
  const a = H[j * NX + i], b = H[j * NX + i + 1], c = H[(j + 1) * NX + i], d = H[(j + 1) * NX + i + 1];
  return (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + d * ax) * az;
}

// ---------- OSM 읽기 ----------
// 브이월드 건물을 쓰는 지역은 도로·숲 같은 나머지는 다른 지역의 OSM 원본을 같이 씀 (area.osm)
const USE_VW = area.buildings === 'vworld';
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw', (area.osm || id) + '.json'), 'utf8'));
const nodes = new Map();
const waysById = new Map();
for (const e of raw.elements) {
  if (e.type === 'node') nodes.set(e.id, [toX(e.lon), toZ(e.lat)]);
}
for (const e of raw.elements) if (e.type === 'way') waysById.set(e.id, e);
const wayPts = (w) => w.nodes.map((id) => nodes.get(id)).filter(Boolean);
const inBox = ([x, z]) => x >= X0 && x <= X1 && z >= Z0 && z <= Z1;

// 다각형 도구
function area2(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function inPoly(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function bboxOf(p) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, z] of p) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); }
  return [a, b, c, d];
}
function closeRing(p) {
  if (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p = p.slice(0, -1);
  return p;
}
// 여러 조각으로 된 테두리(relation)를 이어 붙이기
function joinRings(parts) {
  const rings = [];
  parts = parts.map((p) => p.slice());
  while (parts.length) {
    let ring = parts.shift();
    let guard = 0;
    while (guard++ < 1000) {
      const a = ring[0], b = ring[ring.length - 1];
      if (a[0] === b[0] && a[1] === b[1]) break;
      const k = parts.findIndex((q) => {
        const qa = q[0], qb = q[q.length - 1];
        return (qa[0] === b[0] && qa[1] === b[1]) || (qb[0] === b[0] && qb[1] === b[1]);
      });
      if (k < 0) break;
      const q = parts.splice(k, 1)[0];
      if (q[0][0] === b[0] && q[0][1] === b[1]) ring = ring.concat(q.slice(1));
      else ring = ring.concat(q.reverse().slice(1));
    }
    rings.push(closeRing(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

// 넓이 정보 (공원·숲·물·운동장)
const areasOut = []; // { kind, pts }
const kindOf = (t) => {
  if (t.natural === 'water' || t.waterway === 'riverbank') return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') return 'wood';
  if (t.leisure === 'pitch' || t.leisure === 'track') return 'pitch';
  if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'park' || t.landuse === 'recreation_ground' || t.landuse === 'meadow' || t.natural === 'grassland' || t.leisure === 'playground') return 'park';
  if (t.amenity === 'parking') return 'parking';
  if (t.amenity === 'university' || t.amenity === 'school') return 'campus';
  return null;
};
const buildingsRaw = []; // { pts, tags }
for (const e of raw.elements) {
  const t = e.tags || {};
  if (e.type === 'way') {
    const pts = closeRing(wayPts(e));
    if (pts.length < 3) continue;
    if (t.building && t.building !== 'no') buildingsRaw.push({ pts, tags: t });
    else { const k = kindOf(t); if (k) areasOut.push({ kind: k, pts }); }
  } else if (e.type === 'relation' && t.type === 'multipolygon') {
    const outers = e.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => waysById.get(m.ref)).filter(Boolean).map(wayPts);
    for (const ring of joinRings(outers)) {
      if (t.building) buildingsRaw.push({ pts: ring, tags: t });
      else { const k = kindOf(t); if (k) areasOut.push({ kind: k, pts: ring }); }
    }
  }
}

// ---------- 운동장·주차장은 평평하게 ----------
// 지형 자료가 30m 간격이라 평평한 운동장도 비스듬하게 나옴 → 안쪽을 평균 높이로 깎음
for (const a of areasOut) {
  if (a.kind !== 'pitch' && a.kind !== 'parking') continue;
  const bb = bboxOf(a.pts);
  const i0 = Math.max(0, Math.floor((bb[0] - TX0) / CELL) - 1), i1 = Math.min(NX - 1, Math.ceil((bb[2] - TX0) / CELL) + 1);
  const j0 = Math.max(0, Math.floor((bb[1] - TZ0) / CELL) - 1), j1 = Math.min(NZ - 1, Math.ceil((bb[3] - TZ0) / CELL) + 1);
  const inside = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (inPoly(TX0 + i * CELL, TZ0 + j * CELL, a.pts)) inside.push(j * NX + i);
  }
  if (!inside.length) continue;
  const avg = inside.reduce((t, k) => t + H[k], 0) / inside.length;
  for (const k of inside) H[k] = avg;
}

// ---------- 도로 ----------
const ROAD_W = { motorway: 20, trunk: 18, primary: 16, primary_link: 8, secondary: 12, secondary_link: 7, tertiary: 10, tertiary_link: 6, residential: 6, unclassified: 6, living_street: 5, service: 4, pedestrian: 5, footway: 2, path: 1.6, steps: 2, cycleway: 2, track: 3 };
const roads = [];
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.tags || !e.tags.highway) continue;
  const w = ROAD_W[e.tags.highway];
  if (!w) continue;
  if (e.tags.area === 'yes') continue;
  if (e.tags.tunnel === 'yes') continue; // 터널은 땅속이라 안 그림
  const pts = wayPts(e);
  if (pts.length < 2) continue;
  const lanes = +e.tags.lanes;
  const width = lanes && w >= 6 ? Math.max(w, lanes * 3.3) : w;
  const foot = ['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track'].includes(e.tags.highway);
  roads.push({ w: width, foot, bridge: e.tags.bridge === 'yes', pts, nodes: e.nodes, oneway: e.tags.oneway === 'yes' });
}
// 교차로: 차가 다니는 길 두 개 이상이 만나는 점 (차선 표시를 여기서는 안 그리고, 큰 길은 앞에 횡단보도)
const junctions = [];
{
  const used = new Map();
  for (const r of roads) {
    if (r.foot) continue;
    for (const id of new Set(r.nodes)) used.set(id, (used.get(id) || 0) + 1);
  }
  for (const [id, n] of used) {
    if (n < 2) continue;
    const pt = nodes.get(id);
    if (pt) junctions.push(pt);
  }
  console.log('교차로', junctions.length);
}
// 물길 (홍제천 등)
const streams = [];
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.tags || !e.tags.waterway) continue;
  const pts = wayPts(e);
  if (pts.length >= 2) streams.push({ w: e.tags.waterway === 'river' ? 14 : 4, pts });
}

// ---------- 빠르게 겹침 검사하기 위한 칸 나누기 ----------
const GRID = 16;
const occ = new Map(); // "i,j" → [{bb}]
const key = (i, j) => i + ',' + j;
function addOcc(bb, tag) {
  for (let i = Math.floor(bb[0] / GRID); i <= Math.floor(bb[2] / GRID); i++)
    for (let j = Math.floor(bb[1] / GRID); j <= Math.floor(bb[3] / GRID); j++) {
      const k = key(i, j); if (!occ.has(k)) occ.set(k, []); occ.get(k).push({ bb, tag });
    }
}
function hits(bb) {
  for (let i = Math.floor(bb[0] / GRID); i <= Math.floor(bb[2] / GRID); i++)
    for (let j = Math.floor(bb[1] / GRID); j <= Math.floor(bb[3] / GRID); j++) {
      for (const o of occ.get(key(i, j)) || []) {
        const b = o.bb;
        if (bb[0] < b[2] && bb[2] > b[0] && bb[1] < b[3] && bb[3] > b[1]) return true;
      }
    }
  return false;
}
// 도로 띠도 칸에 등록 (건물이 도로 위에 생기지 않게)
for (const r of roads) {
  for (let k = 0; k + 1 < r.pts.length; k++) {
    const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(len / 3));
    for (let s = 0; s <= steps; s++) {
      const x = ax + (bx - ax) * s / steps, z = az + (bz - az) * s / steps, h = r.w / 2 + 0.8;
      addOcc([x - h, z - h, x + h, z + h], 'road');
    }
  }
}
for (const s of streams) {
  for (let k = 0; k + 1 < s.pts.length; k++) {
    const [ax, az] = s.pts[k], [bx, bz] = s.pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(len / 3));
    for (let q = 0; q <= steps; q++) {
      const x = ax + (bx - ax) * q / steps, z = az + (bz - az) * q / steps, h = s.w / 2 + 1;
      addOcc([x - h, z - h, x + h, z + h], 'water');
    }
  }
}

// ---------- 실제 건물 ----------
const buildings = [];
const LEVEL_H = 3.2;
for (const b of USE_VW ? [] : buildingsRaw) {
  let pts = b.pts;
  if (!pts.some(inBox)) continue;
  if (area2(pts) < 0) pts = pts.slice().reverse(); // 방향 맞추기
  const ar = Math.abs(area2(pts));
  if (ar < 8) continue;
  const t = b.tags;
  let h = parseFloat(t.height);
  if (!(h > 0)) {
    const lv = parseFloat(t['building:levels']);
    if (lv > 0) h = lv * LEVEL_H + 1;
    else if (t.building === 'house' || t.building === 'detached') h = 7;
    else if (t.building === 'apartments') h = 30;
    else if (ar < 120) h = 8 + rnd() * 4;
    else if (ar < 600) h = 11 + rnd() * 6;
    else h = 15 + rnd() * 10;
  }
  let gmin = Infinity, gmax = -Infinity;
  for (const [x, z] of pts) { const g = groundAt(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
  const bb = bboxOf(pts);
  addOcc(bb, 'b');
  buildings.push({ pts, base: gmin - 1, top: gmax + h, kind: 'osm', color: Math.floor(rnd() * 6) });
}
console.log('실제 건물', buildings.length);

// ---------- 브이월드 실제 건물 (GIS건물통합정보: 모양·층수·용도·구조) ----------
// 벽 모양(style): 0 벽돌, 1 타일 빌라, 2 아파트, 3 상가(1층 가게), 4 캠퍼스·업무(유리·콘크리트), 5 회벽 주택
if (USE_VW) {
  const vw = JSON.parse(fs.readFileSync(path.join(here, 'raw', id + '-bldg.json'), 'utf8'));
  const styleOf = (p, floors, ar) => {
    const use = p.usability || '', st = p.strct_cd || '';
    if (['10000', '11000', '12000', '13000', '14000'].includes(use) || use >= '18000') return 4;
    if (use === '02000') return floors >= 6 ? 2 : 1;
    if (use === '03000' || use === '04000') return 3;
    if (st === '31' || st === '32') return 4;
    if (st === '11' || st === '12') return 0;
    if (floors >= 6) return 2;
    if (use === '01000') return ar < 120 ? 5 : (rnd() < 0.5 ? 0 : 1);
    return rnd() < 0.4 ? 0 : rnd() < 0.5 ? 1 : 5;
  };
  for (const f of vw.features) {
    for (const poly of f.g.coordinates) {
      let pts = closeRing(poly[0].map(([lon, lat]) => [toX(lon), toZ(lat)]));
      if (pts.length < 3 || !pts.some(inBox)) continue;
      if (area2(pts) < 0) pts = pts.slice().reverse(); // 방향 맞추기
      const ar = Math.abs(area2(pts));
      if (ar < 6) continue;
      const p = f.p;
      let floors = +p.grnd_flr || 0;
      const hReal = +p.height || 0;
      if (!floors && hReal > 0) floors = Math.max(1, Math.round(hReal / 3));
      if (!floors) floors = ar < 80 ? 2 : ar < 300 ? 3 : 4; // 층수 자료가 없으면 넓이로 어림
      const h = hReal > 0 ? hReal : floors * 3.0 + 0.8;
      let gmin = Infinity, gmax = -Infinity;
      for (const [x, z] of pts) { const g = groundAt(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
      addOcc(bboxOf(pts), 'b');
      buildings.push({ pts, base: gmin - 1, top: gmax + h, kind: 'vw', color: Math.floor(rnd() * 6), style: styleOf(p, floors, ar), floors });
    }
  }
  console.log('브이월드 건물', buildings.length);
}

// ---------- 빈 주택가 채우기 (도로를 따라 빌라) ----------
// 숲·물·운동장·공원·캠퍼스 안쪽은 비워 둠
const noFill = areasOut.filter((a) => ['wood', 'water', 'pitch', 'park', 'campus', 'parking'].includes(a.kind)).map((a) => ({ pts: a.pts, bb: bboxOf(a.pts) }));
const blockedArea = (x, z) => noFill.some((a) => x >= a.bb[0] && x <= a.bb[2] && z >= a.bb[1] && z <= a.bb[3] && inPoly(x, z, a.pts));
// 너무 가파른 곳(산비탈)도 비워 둠
const slopeAt = (x, z) => Math.hypot(groundAt(x + 3, z) - groundAt(x - 3, z), groundAt(x, z + 3) - groundAt(x, z - 3)) / 6;
let filled = 0;
const fillRoads = USE_VW ? [] : roads.filter((r) => !r.foot && r.w <= 10 || r.w >= 12);
for (const r of fillRoads) {
  for (let k = 0; k + 1 < r.pts.length; k++) {
    const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 6) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len; // 도로 방향
    const nx = -dz, nz = dx;                          // 도로 옆 방향
    for (const side of [-1, 1]) {
      let s = 2 + rnd() * 4;
      while (s < len - 4) {
        const wAlong = 8 + rnd() * 7;      // 도로를 따라 건물 폭
        const depth = 9 + rnd() * 8;       // 도로에서 안쪽으로 깊이
        const gap = 1 + rnd() * 2.5;
        const off = r.w / 2 + 1.5 + depth / 2; // 도로 가운데에서 건물 가운데까지
        const cx = ax + dx * (s + wAlong / 2) + nx * off * side;
        const cz = az + dz * (s + wAlong / 2) + nz * off * side;
        const ux = dx * wAlong / 2, uz = dz * wAlong / 2, vx = nx * depth / 2, vz = nz * depth / 2;
        const pts = [[cx - ux - vx, cz - uz - vz], [cx + ux - vx, cz + uz - vz], [cx + ux + vx, cz + uz + vz], [cx - ux + vx, cz - uz + vz]];
        const bb = bboxOf(pts);
        const ok = inBox([cx, cz]) && !hits([bb[0] + 0.5, bb[1] + 0.5, bb[2] - 0.5, bb[3] - 0.5]) && !blockedArea(cx, cz) && slopeAt(cx, cz) < 0.45;
        if (ok) {
          addOcc(bb, 'f');
          let gmin = Infinity, gmax = -Infinity;
          for (const [x, z] of pts) { const g = groundAt(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
          const floors = 3 + Math.floor(rnd() * 3); // 빌라 3~5층
          if (area2(pts) < 0) pts.reverse();
          buildings.push({ pts, base: gmin - 1, top: gmax + floors * 2.9 + 0.8, kind: 'fill', color: Math.floor(rnd() * 6) });
          filled++;
        }
        s += wAlong + gap;
      }
    }
  }
}
// 2차: 바둑판처럼 훑으면서 도로 근처 빈 땅을 빌라로 채우기 (홍지동처럼 빽빽한 주택가)
if (!USE_VW) {
  // 차가 다니는 도로 조각을 칸에 나눠 담기 (가까운 도로 방향을 빨리 찾게)
  const SEG = 40, segs = new Map();
  for (const r of roads) {
    if (r.foot) continue;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const kk = Math.floor(mx / SEG) + ',' + Math.floor(mz / SEG);
      if (!segs.has(kk)) segs.set(kk, []);
      segs.get(kk).push([ax, az, bx, bz]);
    }
  }
  function nearestRoad(x, z, maxD) {
    let best = null, bd = maxD;
    const ci = Math.floor(x / SEG), cj = Math.floor(z / SEG);
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      for (const [ax, az, bx, bz] of segs.get(i + ',' + j) || []) {
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
        if (d < bd) { bd = d; best = Math.atan2(dz, dx); }
      }
    }
    return best;
  }
  const STEP = 13;
  let added = 0;
  for (let x = X0 + 6; x < X1 - 6; x += STEP) for (let z = Z0 + 6; z < Z1 - 6; z += STEP) {
    const cx = x + (rnd() - 0.5) * 4, cz = z + (rnd() - 0.5) * 4;
    if (blockedArea(cx, cz) || slopeAt(cx, cz) > 0.5) continue;
    const ang = nearestRoad(cx, cz, 75);
    if (ang === null) continue; // 도로에서 먼 곳(산속)은 비워 둠
    const wA = 8 + rnd() * 4, dA = 8 + rnd() * 4;
    const ux = Math.cos(ang) * wA / 2, uz = Math.sin(ang) * wA / 2;
    const vx = -Math.sin(ang) * dA / 2, vz = Math.cos(ang) * dA / 2;
    const pts = [[cx - ux - vx, cz - uz - vz], [cx + ux - vx, cz + uz - vz], [cx + ux + vx, cz + uz + vz], [cx - ux + vx, cz - uz + vz]];
    const bb = bboxOf(pts);
    if (hits([bb[0] + 0.8, bb[1] + 0.8, bb[2] - 0.8, bb[3] - 0.8])) continue;
    addOcc(bb, 'f');
    let gmin = Infinity, gmax = -Infinity;
    for (const [px, pz] of pts) { const g = groundAt(px, pz); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
    const floors = 2 + Math.floor(rnd() * 4); // 2~5층
    if (area2(pts) < 0) pts.reverse();
    buildings.push({ pts, base: gmin - 1, top: gmax + floors * 2.9 + 0.8, kind: 'fill', color: Math.floor(rnd() * 6) });
    added++;
  }
  filled += added;
}
console.log('채운 빌라', filled);

// ---------- 지형 색 (숲·공원·운동장·물·주차장) ----------
// 0 = 동네 바닥, 1 = 공원·잔디, 2 = 숲, 3 = 운동장, 4 = 물, 5 = 주차장
const CLASS = { park: 1, wood: 2, pitch: 3, water: 4, parking: 5 };
const cls = new Uint8Array(NX * NZ);
const ordered = areasOut.filter((a) => CLASS[a.kind]).sort((a, b) => (a.kind === 'wood' ? -1 : 0) - (b.kind === 'wood' ? -1 : 0));
for (const a of ordered) {
  const bb = bboxOf(a.pts);
  const i0 = Math.max(0, Math.floor((bb[0] - TX0) / CELL)), i1 = Math.min(NX - 1, Math.ceil((bb[2] - TX0) / CELL));
  const j0 = Math.max(0, Math.floor((bb[1] - TZ0) / CELL)), j1 = Math.min(NZ - 1, Math.ceil((bb[3] - TZ0) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (inPoly(TX0 + i * CELL, TZ0 + j * CELL, a.pts)) cls[j * NX + i] = CLASS[a.kind];
  }
}
// 물길도 물 색으로
for (const s of streams) {
  for (let k = 0; k + 1 < s.pts.length; k++) {
    const [ax, az] = s.pts[k], [bx, bz] = s.pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(len / 2));
    for (let q = 0; q <= steps; q++) {
      const x = ax + (bx - ax) * q / steps, z = az + (bz - az) * q / steps;
      const r = Math.ceil(s.w / 2 / CELL);
      const ci = Math.round((x - TX0) / CELL), cj = Math.round((z - TZ0) / CELL);
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= NX || j >= NZ) continue;
        if (Math.hypot(TX0 + i * CELL - x, TZ0 + j * CELL - z) <= s.w / 2) cls[j * NX + i] = 4;
      }
    }
  }
}

// 동네 바깥(넓힌 부분): 가파르거나 높은 곳은 산(숲), 나머지는 동네 바닥
const outside = (x, z) => x < X0 || x > X1 || z < Z0 || z > Z1;
const highLine = minE + (maxE - minE) * 0.45 - minE; // 이보다 높으면 산으로 봄
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  const x = TX0 + i * CELL, z = TZ0 + j * CELL;
  if (!outside(x, z)) continue;
  if (slopeAt(x, z) > 0.22 || H[j * NX + i] > highLine) cls[j * NX + i] = 2;
}

// ---------- 숲에 나무 심기 ----------
const trees = [];
// 동네 바깥 산에도 듬성듬성
for (let x = TX0; x < TX0 + (NX - 1) * CELL; x += 15) for (let z = TZ0; z < TZ0 + (NZ - 1) * CELL; z += 15) {
  const px = x + (rnd() - 0.5) * 15, pz = z + (rnd() - 0.5) * 15;
  if (!outside(px, pz)) continue;
  const ci = Math.round((px - TX0) / CELL), cj = Math.round((pz - TZ0) / CELL);
  if (ci < 0 || cj < 0 || ci >= NX || cj >= NZ || cls[cj * NX + ci] !== 2) continue;
  trees.push(+px.toFixed(1), +pz.toFixed(1), +(7 + rnd() * 8).toFixed(1));
}
for (const a of areasOut) {
  if (a.kind !== 'wood' && a.kind !== 'park') continue;
  const bb = bboxOf(a.pts);
  const step = a.kind === 'wood' ? 7 : 14;
  for (let x = bb[0]; x <= bb[2]; x += step) for (let z = bb[1]; z <= bb[3]; z += step) {
    const px = x + (rnd() - 0.5) * step, pz = z + (rnd() - 0.5) * step;
    if (!inBox([px, pz]) || !inPoly(px, pz, a.pts)) continue;
    if (hits([px - 1, pz - 1, px + 1, pz + 1])) continue;
    trees.push(+px.toFixed(1), +pz.toFixed(1), +(6 + rnd() * 8).toFixed(1));
  }
}
console.log('나무', trees.length / 3);

// ---------- 출발점: 캠퍼스 안 운동장 ----------
let spawn = { x: 0, z: 0 };
const pitches = areasOut.filter((a) => a.kind === 'pitch').map((a) => {
  const bb = bboxOf(a.pts);
  return { cx: (bb[0] + bb[2]) / 2, cz: (bb[1] + bb[3]) / 2, ar: Math.abs(area2(a.pts)) };
}).filter((p) => Math.hypot(p.cx, p.cz) < 350).sort((a, b) => b.ar - a.ar);
if (pitches.length) spawn = { x: pitches[0].cx, z: pitches[0].cz };
if (area.spawn) spawn = { x: toX(area.spawn[1]), z: toZ(area.spawn[0]) }; // 정해 둔 출발 자리 (위도, 경도)
spawn.y = groundAt(spawn.x, spawn.z);
console.log('출발점', spawn.x.toFixed(0), spawn.z.toFixed(0), '높이', spawn.y.toFixed(1));

// ---------- 저장 ----------
const r1 = (v) => Math.round(v * 10) / 10;
const flat = (pts) => pts.flatMap(([x, z]) => [r1(x), r1(z)]);
const out = {
  id, name: area.name,
  attribution: USE_VW ? '건물 © 국토교통부 GIS건물통합정보 · 위성사진 © 브이월드 · 도로 © OpenStreetMap · 지형 Mapzen/AWS' : '지도 © OpenStreetMap contributors · 지형 Mapzen/AWS',
  // 미터 좌표 ↔ 위도·경도 (위성사진 붙일 때 씀). 높이는 가장 낮은 곳 = 0, minE = 그곳의 해발 높이
  geo: { lat0, lon0, mLat: M_LAT, mLon: M_LON, minE: r1(minE) },
  satellite: USE_VW,
  bounds: [r1(X0), r1(Z0), r1(X1), r1(Z1)],
  spawn: { x: r1(spawn.x), y: r1(spawn.y), z: r1(spawn.z), ...(area.spawnHeading !== undefined ? { heading: area.spawnHeading } : {}) }, // heading = 처음 바라보는 방위 (북 0°, 동 90°)
  terrain: {
    nx: NX, nz: NZ, cell: CELL, x0: r1(TX0), z0: r1(TZ0),
    heights: Buffer.from(Int16Array.from(H, (v) => Math.round(v * 10)).buffer).toString('base64'), // 0.1m 단위
    classes: Buffer.from(cls.buffer).toString('base64'),
  },
  buildings: buildings.map((b) => ({ p: flat(b.pts), b: r1(b.base), t: r1(b.top), k: b.kind === 'fill' ? 0 : 1, c: b.color, ...(b.style !== undefined ? { s: b.style, f: b.floors } : {}) })),
  roads: roads.map((r) => ({ w: r.w, f: r.foot ? 1 : 0, p: flat(r.pts), ...(r.oneway ? { o: 1 } : {}) })),
  junctions: flat(junctions),
  streams: streams.map((s) => ({ w: s.w, p: flat(s.pts) })),
  areas: areasOut.filter((a) => a.kind !== 'campus').map((a) => ({ k: a.kind, p: flat(a.pts) })),
  trees,
};
const outFile = path.join(root, 'public', 'maps', id + '.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`저장함: ${outFile} (${(fs.statSync(outFile).size / 1e6).toFixed(2)}MB, 건물 ${out.buildings.length}개, 도로 ${out.roads.length}개)`);
