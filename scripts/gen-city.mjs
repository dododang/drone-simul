// 가상 도시 만들기 (실제 지도 없이 직접 설계) → public/maps/city.json
// 사용법: node scripts/gen-city.mjs
// 크기: 5km x 5km (서울의 구 하나 정도). 정해진 씨앗값이라 매번 똑같은 도시가 나옴
//
// 동네: 도심(초고층) · 큰길가 상가 · 빌라촌 · 아파트 단지 · 산 아래 주택가 · 공업지역
// 길: 대로(8차선) · 도로(4차선) · 동네 길 · 골목길, 강은 큰길이 다리로 건넘
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

const SEED = 20261215;
let seed = SEED;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + (b - a) * rnd();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- 부드러운 잡음 (지형·동네 나누기) ----------
function hash(i, j, s = 0) {
  let h = (i * 374761393 + j * 668265263 + (SEED + s) * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z, s = 0) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}
function fbm(x, z, oct = 3, s = 0) {
  let v = 0, amp = 0.5, f = 1, tot = 0;
  for (let k = 0; k < oct; k++) { v += vnoise(x * f, z * f, s + k * 17) * amp; tot += amp; amp *= 0.5; f *= 2; }
  return v / tot;
}

// ---------- 땅 모양 ----------
const SIZE = 5000, HALF = SIZE / 2;
const CELL = 10, NX = SIZE / CELL + 1, NZ = NX, TX0 = -HALF, TZ0 = -HALF;
// 강: 서쪽에서 동쪽으로 굽이쳐 흐름 (+z = 남쪽)
const RIVER_W = 120;
const riverZ = (x) => 650 + 260 * Math.sin(x / 850) + 110 * Math.sin(x / 370 + 1.3);
const riverDist = (x, z) => Math.abs(z - riverZ(x));
// 산: 도시 가장자리 + 안쪽 공원 언덕
const edgeOf = (x, z) => smooth(1600, 2400, Math.max(Math.abs(x), Math.abs(z)) + (fbm(x / 500, z / 500, 2, 5) - 0.5) * 500);
const HILL = { x: -1150, z: -950, r: 430 };
function heightAt(x, z) {
  let h = fbm(x / 800, z / 800, 3) * 16;                         // 완만한 언덕
  h += edgeOf(x, z) * (45 + fbm(x / 380 + 10, z / 380 + 10, 4, 3) * 130); // 가장자리 산
  const dh = Math.hypot(x - HILL.x, z - HILL.z) / HILL.r;
  if (dh < 1) h += 80 * Math.pow(1 - dh * dh, 1.6) * (0.75 + 0.5 * fbm(x / 140, z / 140, 2, 9));
  // 강가는 평평하고 낮게 (강물 높이 = 0)
  const rv = 1 - smooth(RIVER_W / 2, RIVER_W / 2 + 160, riverDist(x, z));
  return h * (1 - rv) + 0.3 * rv;
}
const H = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = heightAt(TX0 + i * CELL, TZ0 + j * CELL);
function groundAt(x, z) {
  const fx = clamp((x - TX0) / CELL, 0, NX - 1.001), fz = clamp((z - TZ0) / CELL, 0, NZ - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
  const a = H[j * NX + i], b = H[j * NX + i + 1], c = H[(j + 1) * NX + i], d = H[(j + 1) * NX + i + 1];
  return (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + d * ax) * az;
}
const slopeAt = (x, z) => Math.hypot(groundAt(x + 5, z) - groundAt(x - 5, z), groundAt(x, z + 5) - groundAt(x, z - 5)) / 10;

// ---------- 동네 나누기 ----------
const CBD = { x: 250, z: -150, r: 700 };
function zoneAt(x, z) {
  if (riverDist(x, z) < RIVER_W / 2 + 15) return 'water';
  if (edgeOf(x, z) > 0.32 || groundAt(x, z) > 42 || slopeAt(x, z) > 0.18) return 'mount';
  if (Math.hypot(x - HILL.x, z - HILL.z) < HILL.r * 0.8) return 'mount';
  if (Math.hypot(x - CBD.x, z - CBD.z) < CBD.r * (0.85 + 0.3 * fbm(x / 300, z / 300, 2, 21))) return 'cbd';
  if (x > 900 && z > riverZ(x) + 250) return 'ind';
  if (edgeOf(x, z) > 0.1 || Math.hypot(x - HILL.x, z - HILL.z) < HILL.r * 1.5) return 'house';
  if (fbm(x / 1100 + 5, z / 1100 + 5, 2, 31) > 0.56) return 'apt';
  return 'villa';
}

// ---------- 길 (조금씩 비뚤어진 100m 바둑판) ----------
const SP = 100, N = 24; // -2400 ~ 2400
const node = new Map();
const nk = (i, j) => i + ',' + j;
for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) {
  const art = i % 9 === 0 || j % 9 === 0;
  const jit = art ? 4 : 14;
  // 넓게 휘어진 모양 + 조금씩 흔들림
  const wx = (fbm(i / 9, j / 9, 2, 41) - 0.5) * 70, wz = (fbm(i / 9 + 3, j / 9 + 3, 2, 43) - 0.5) * 70;
  const x = i * SP + wx + (hash(i, j, 51) - 0.5) * jit, z = j * SP + wz + (hash(i, j, 53) - 0.5) * jit;
  node.set(nk(i, j), { x, z, i, j, deg: 0 });
}
const typeOf = (k) => (k === 0 ? 'boul' : k % 9 === 0 ? 'art' : k % 3 === 0 ? 'col' : 'loc');
const ROAD_W = { boul: 32, art: 24, col: 13, loc: 6.5, alley: 4.5 };
// 길 하나(점과 점 사이)가 있을지
function edgeOk(a, b, type) {
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  const zs = [zoneAt(a.x, a.z), zoneAt(b.x, b.z), zoneAt(mx, mz)];
  const big = type === 'boul' || type === 'art' || type === 'col';
  if (zs.includes('mount')) {
    // 큰길만 낮은 산자락은 넘어감
    if (!(type === 'boul' || type === 'art') || Math.max(groundAt(a.x, a.z), groundAt(b.x, b.z)) > 60) return false;
  }
  if (zs.includes('water') && !big) return false; // 다리는 큰길만
  if (type === 'loc' && zs[2] === 'apt') return false; // 아파트 단지 안에는 동네 길 없음
  if (type === 'loc' && zs[2] === 'ind' && rnd() < 0.5) return false;
  return true;
}
const edges = []; // { a, b, type, dir }
for (let j = -N; j <= N; j++) for (let i = -N; i < N; i++) { // 가로 (x 방향)
  const a = node.get(nk(i, j)), b = node.get(nk(i + 1, j)), t = typeOf(j);
  if (edgeOk(a, b, t)) edges.push({ a, b, type: t, dir: 'h' });
}
for (let i = -N; i <= N; i++) for (let j = -N; j < N; j++) { // 세로 (z 방향)
  const a = node.get(nk(i, j)), b = node.get(nk(i, j + 1)), t = typeOf(i);
  if (edgeOk(a, b, t)) edges.push({ a, b, type: t, dir: 'v' });
}
const edgeMap = new Map();
for (const e of edges) { e.a.deg++; e.b.deg++; edgeMap.set(e.dir + nk(e.a.i, e.a.j), e); }
const hEdge = (i, j) => edgeMap.get('h' + nk(i, j)); // (i,j)→(i+1,j)
const vEdge = (i, j) => edgeMap.get('v' + nk(i, j)); // (i,j)→(i,j+1)

// 이어지는 같은 종류 길을 한 줄로 (점 사이를 25m마다 살짝 굽혀서)
const roads = [];
function pushLine(list) {
  if (!list.length) return;
  const pts = [];
  for (let k = 0; k < list.length; k++) {
    const { a, b } = list[k];
    if (k === 0) pts.push([a.x, a.z]);
    for (let s = 1; s <= 4; s++) {
      const t = s / 4;
      pts.push([a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t]);
    }
  }
  roads.push({ w: ROAD_W[list[0].type], pts, type: list[0].type });
}
for (let j = -N; j <= N; j++) {
  let run = [];
  for (let i = -N; i < N; i++) {
    const e = hEdge(i, j);
    if (e && run.length && run[0].type === e.type) run.push(e);
    else { pushLine(run); run = e ? [e] : []; }
  }
  pushLine(run);
}
for (let i = -N; i <= N; i++) {
  let run = [];
  for (let j = -N; j < N; j++) {
    const e = vEdge(i, j);
    if (e && run.length && run[0].type === e.type) run.push(e);
    else { pushLine(run); run = e ? [e] : []; }
  }
  pushLine(run);
}
const junctions = [];
for (const n of node.values()) if (n.deg >= 3) junctions.push([n.x, n.z]);

// ---------- 블록(길로 둘러싸인 땅) ----------
// 네 귀퉁이 A(i,j) B(i+1,j) C(i+1,j+1) D(i,j+1) 사이를 (u,v)로 나눠서 씀
const lerp2 = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
function blockOf(i, j) {
  const A = node.get(nk(i, j)), B = node.get(nk(i + 1, j)), C = node.get(nk(i + 1, j + 1)), D = node.get(nk(i, j + 1));
  if (!A || !B || !C || !D) return null;
  const P = (u, v) => lerp2(lerp2([A.x, A.z], [B.x, B.z], u), lerp2([D.x, D.z], [C.x, C.z], u), v);
  const Wd = (Math.hypot(B.x - A.x, B.z - A.z) + Math.hypot(C.x - D.x, C.z - D.z)) / 2;
  const Ht = (Math.hypot(D.x - A.x, D.z - A.z) + Math.hypot(C.x - B.x, C.z - B.z)) / 2;
  // 길 폭 + 보도 + 건물이 물러선 거리 만큼 안쪽으로
  const inset = (e) => (e ? ROAD_W[e.type] / 2 + (ROAD_W[e.type] >= 7 ? 2.2 : 0) + 1.5 : 4);
  const top = hEdge(i, j), bottom = hEdge(i, j + 1), left = vEdge(i, j), right = vEdge(i + 1, j);
  const u0 = inset(left) / Wd, u1 = 1 - inset(right) / Wd, v0 = inset(top) / Ht, v1 = 1 - inset(bottom) / Ht;
  const cx = (A.x + B.x + C.x + D.x) / 4, cz = (A.z + B.z + C.z + D.z) / 4;
  return { i, j, P, W: Wd, H: Ht, u0, u1, v0, v1, cx, cz, top, bottom, left, right, zone: zoneAt(cx, cz) };
}

// ---------- 건물 ----------
// style: 0 벽돌, 1 타일 빌라, 2 아파트, 3 상가, 4 업무·학교, 5 회벽 주택, 6 유리 빌딩, 7 창고
// roof: 0 평지붕, 1 경사지붕(네모 건물만) / rc: 지붕 색 번호
const buildings = [];
const props = [];   // 옥상 물건 [x, y, z, 종류(0 물탱크, 1 옥탑방, 2 기계실), 돌림]
const areas = [];   // 공원·운동장 (지형 색, 작은 지도)
const trees = [];
const occ = [];     // 출발 자리 등 비워 둘 곳

function rectUV(b, ua, ub, va, vb) { return [b.P(ua, va), b.P(ub, va), b.P(ub, vb), b.P(ua, vb)]; }
function lShapeUV(b, ua, ub, va, vb, cut) {
  const um = ua + (ub - ua) * cut, vm = va + (vb - va) * cut;
  const corner = Math.floor(rnd() * 4);
  const pts = [[ua, va], [ub, va], [ub, vb], [ua, vb]];
  // 한 귀퉁이를 잘라낸 ㄱ자
  const out = [];
  for (let k = 0; k < 4; k++) {
    const [u, v] = pts[k];
    if (k !== corner) { out.push([u, v]); continue; }
    const prev = pts[(k + 3) % 4], next = pts[(k + 1) % 4];
    const cu = u === ua ? um : ua + (ub - um), cv = v === va ? vm : va + (vb - vm);
    // 이전 변 → 잘린 점 두 개 → 다음 변
    if (prev[0] === u) out.push([u, cv], [cu, cv], [cu, v]);
    else out.push([cu, v], [cu, cv], [u, cv]);
  }
  return out.map(([u, v]) => b.P(u, v));
}
function circle(cx, cz, r, n = 20) {
  const out = [];
  for (let k = 0; k < n; k++) { const a = -k / n * Math.PI * 2; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  return out;
}
function shrink(pts, d) { // 가운데 쪽으로 d만큼 (대충)
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return pts.map(([x, z]) => { const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1; return [x - dx / l * d, z - dz / l * d]; });
}
function area2(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length]; s += a[0] * q[1] - q[0] * a[1]; } return s / 2; }
function addBuilding(pts, { floors, style, floorH = 3.0, roof = 0, rc = 0, base = null, propKind = null }) {
  if (area2(pts) < 0) pts = pts.slice().reverse();
  let gmin = Infinity, gmax = -Infinity;
  for (const [x, z] of pts) { const g = groundAt(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
  const b0 = base === null ? gmin - 1 : base;
  const floor0 = base === null ? gmax : base;
  const top = floor0 + floors * floorH + (roof ? 0 : 0.6);
  buildings.push({ pts, base: b0, top, style, floors, roof, rc });
  // 옥상 물건
  if (propKind !== null && !roof) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const ang = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
    const ox = (rnd() - 0.5) * 4, oz = (rnd() - 0.5) * 4;
    props.push([+(cx + ox).toFixed(1), +top.toFixed(1), +(cz + oz).toFixed(1), propKind, +ang.toFixed(2)]);
    if (propKind === 1 && rnd() < 0.6) props.push([+(cx - ox * 1.5 + 2).toFixed(1), +top.toFixed(1), +(cz - oz * 1.5).toFixed(1), 0, +ang.toFixed(2)]);
  }
  return top;
}
const lotsAlong = (len, min, max) => { const out = []; let s = 0; while (s < len - min * 0.6) { const w = Math.min(between(min, max), len - s); out.push([s, s + w]); s += w; } return out; };

// 중앙공원 (출발 자리) 블록
const PARK_BLOCKS = new Set([nk(-3, 1), nk(-2, 1), nk(-3, 2), nk(-2, 2)]);
let spawn = null;

function makePark(b, kind = 'park') {
  const poly = rectUV(b, b.u0, b.u1, b.v0, b.v1);
  areas.push({ k: kind, p: poly });
  if (kind === 'park') {
    for (let u = b.u0 + 0.05; u < b.u1; u += 9 / b.W) for (let v = b.v0 + 0.05; v < b.v1; v += 9 / b.H) {
      if (rnd() < 0.55) continue;
      const [x, z] = b.P(u + (rnd() - 0.5) * 6 / b.W, v + (rnd() - 0.5) * 6 / b.H);
      trees.push(x, z, between(6, 13));
    }
  }
  return poly;
}

function genBlock(b) {
  const { u0, u1, v0, v1, zone } = b;
  if (u1 - u0 < 0.15 || v1 - v0 < 0.15) return;
  const Wm = (u1 - u0) * b.W, Hm = (v1 - v0) * b.H; // 블록 안쪽 크기 (m)
  const du = (m) => m / b.W, dv = (m) => m / b.H;
  const nearBig = [b.top, b.bottom, b.left, b.right].some((e) => e && (e.type === 'art' || e.type === 'boul'));

  if (PARK_BLOCKS.has(nk(b.i, b.j))) { makePark(b); return; }

  if (zone === 'cbd') {
    const r = rnd();
    if (r < 0.12) { makePark(b); return; } // 빌딩 사이 광장
    if (r < 0.62) {
      // 저층 상가 위에 타워 하나
      const podiumF = Math.floor(between(2, 6));
      const ptop = addBuilding(rectUV(b, u0, u1, v0, v1), { floors: podiumF, style: 3, floorH: 4.2, propKind: null });
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const floors = Math.floor(between(15, 46) * (1 - Math.hypot(b.cx - CBD.x, b.cz - CBD.z) / CBD.r * 0.5));
      const shape = rnd(), tStyle = rnd() < 0.65 ? 6 : 4;
      let pts;
      const hw = Math.min(Wm, Hm) * between(0.26, 0.36);
      if (shape < 0.25) { const [cx, cz] = b.P(cu, cv); pts = circle(cx, cz, hw, 24); }
      else if (shape < 0.45) pts = lShapeUV(b, cu - du(hw * 1.3), cu + du(hw * 1.3), cv - dv(hw), cv + dv(hw), 0.45);
      else if (shape < 0.6) { const [cx, cz] = b.P(cu, cv); pts = circle(cx, cz, hw * 1.05, 8); } // 팔각
      else pts = rectUV(b, cu - du(hw * between(0.8, 1.4)), cu + du(hw * between(0.8, 1.4)), cv - dv(hw), cv + dv(hw));
      const ttop = addBuilding(pts, { floors, style: tStyle, floorH: 3.6, base: ptop - 0.6, propKind: floors > 20 ? null : 2 });
      // 높은 빌딩은 꼭대기를 한 번 더 좁게
      if (floors > 26 && shape >= 0.25) addBuilding(shrink(pts, hw * 0.28), { floors: Math.floor(between(3, 9)), style: tStyle, floorH: 3.6, base: ttop - 0.6, propKind: 2 });
      return;
    }
    // 중간 높이 업무 빌딩 2~4채
    const nu = Wm > 70 ? 2 : 1, nv = Hm > 70 ? 2 : 1;
    for (let a = 0; a < nu; a++) for (let c = 0; c < nv; c++) {
      const ua = u0 + (u1 - u0) * a / nu, ub = u0 + (u1 - u0) * (a + 1) / nu;
      const va = v0 + (v1 - v0) * c / nv, vb = v0 + (v1 - v0) * (c + 1) / nv;
      const pts = rnd() < 0.3 ? lShapeUV(b, ua + du(3), ub - du(3), va + dv(3), vb - dv(3), 0.5) : rectUV(b, ua + du(3), ub - du(3), va + dv(3), vb - dv(3));
      addBuilding(pts, { floors: Math.floor(between(7, 19)), style: rnd() < 0.5 ? 4 : 6, floorH: 3.6, propKind: 2 });
    }
    return;
  }

  if (zone === 'apt') {
    if (rnd() < 0.12) { makePark(b); return; }
    if (rnd() < 0.3) {
      // 타워형 아파트 2~4동
      const n = Wm > 80 ? 2 : 1, m = Hm > 80 ? 2 : 1;
      for (let a = 0; a < n; a++) for (let c = 0; c < m; c++) {
        const cu = u0 + (u1 - u0) * (a + 0.5) / n, cv = v0 + (v1 - v0) * (c + 0.5) / m;
        const s = 13;
        const pts = rnd() < 0.5 ? rectUV(b, cu - du(s), cu + du(s), cv - dv(s), cv + dv(s)) : lShapeUV(b, cu - du(s), cu + du(s), cv - dv(s), cv + dv(s), 0.45);
        addBuilding(pts, { floors: Math.floor(between(20, 33)), style: 2, floorH: 2.9, propKind: 2 });
      }
    } else {
      // 판상형: 긴 동을 줄지어
      const rows = Math.max(1, Math.floor(Hm / 38));
      for (let r = 0; r < rows; r++) {
        const vc = v0 + (v1 - v0) * (r + 0.5) / rows;
        const len = Math.min(Wm - 10, between(50, 78));
        const uc = (u0 + u1) / 2 + (rnd() - 0.5) * du(Math.max(0, Wm - 10 - len));
        addBuilding(rectUV(b, uc - du(len / 2), uc + du(len / 2), vc - dv(6.5), vc + dv(6.5)), { floors: Math.floor(between(12, 26)), style: 2, floorH: 2.9, propKind: 2 });
      }
    }
    // 단지 안 나무
    for (let k = 0; k < 14; k++) { const [x, z] = b.P(between(u0, u1), between(v0, v1)); trees.push(x, z, between(5, 10)); }
    return;
  }

  if (zone === 'ind') {
    const n = Wm > 80 ? 2 : 1;
    for (let a = 0; a < n; a++) {
      const ua = u0 + (u1 - u0) * a / n, ub = u0 + (u1 - u0) * (a + 1) / n;
      const vb = v0 + (v1 - v0) * between(0.55, 0.9);
      addBuilding(rectUV(b, ua + du(4), ub - du(4), v0 + dv(3), vb), { floors: 1, style: 7, floorH: between(8, 13), rc: 3 });
    }
    if (rnd() < 0.5) addBuilding(rectUV(b, u0 + du(3), u0 + du(25), v1 - dv(15), v1 - dv(2)), { floors: Math.floor(between(2, 4)), style: 4, floorH: 3.4, propKind: 2 });
    return;
  }

  // 학교 (빌라촌·주택가에 가끔): ㄱ자 교사 + 운동장
  if ((zone === 'villa' || zone === 'house') && Wm > 70 && Hm > 70 && hash(b.i, b.j, 77) < 0.045) {
    addBuilding(lShapeUV(b, u0 + du(3), u0 + (u1 - u0) * 0.45, v0 + dv(3), v1 - dv(3), 0.55), { floors: 5, style: 4, floorH: 3.5, propKind: 2 });
    const field = rectUV(b, u0 + (u1 - u0) * 0.5, u1 - du(3), v0 + dv(5), v1 - dv(5));
    areas.push({ k: 'pitch', p: field });
    return;
  }
  if (zone === 'villa' && hash(b.i, b.j, 79) < 0.05) { makePark(b); return; }

  // 큰길가 상가 줄 (빌라촌·주택가에서 큰길 쪽 한 줄)
  let vStart = v0, vEnd = v1;
  const sides = [];
  if (nearBig) {
    if (b.top && (b.top.type === 'art' || b.top.type === 'boul')) { sides.push('top'); vStart = v0 + dv(22); }
    if (b.bottom && (b.bottom.type === 'art' || b.bottom.type === 'boul')) { sides.push('bottom'); vEnd = v1 - dv(22); }
  }
  for (const side of sides) {
    for (const [a, c] of lotsAlong(Wm, 14, 22)) {
      const ua = u0 + du(a), ub = u0 + du(c);
      const va = side === 'top' ? v0 : v1 - dv(20), vb = side === 'top' ? v0 + dv(20) : v1;
      addBuilding(rectUV(b, ua + du(0.8), ub - du(0.8), va, vb), { floors: Math.floor(between(3, 9)), style: 3, floorH: 3.3, propKind: rnd() < 0.5 ? 1 : 2 });
    }
  }
  if (vEnd - vStart < dv(12)) return;

  if (zone === 'house') {
    // 단독주택: 넓은 필지에 1~2층, 경사지붕이 많음
    for (const [va, vb] of lotsAlong((vEnd - vStart) * b.H, 15, 20)) {
      for (const [a, c] of lotsAlong(Wm, 14, 19)) {
        if (rnd() < 0.12) continue; // 빈 터 (마당·텃밭)
        const ua = u0 + du(a), ub = u0 + du(c), v_a = vStart + dv(va), v_b = vStart + dv(vb);
        const pad = 2.5;
        const pts = rectUV(b, ua + du(pad), ub - du(pad), v_a + dv(pad), v_b - dv(pad));
        const pitched = rnd() < 0.7;
        addBuilding(pts, { floors: rnd() < 0.55 ? 2 : 1, style: pick([5, 5, 0, 1]), floorH: 3.0, roof: pitched ? 1 : 0, rc: pitched ? pick([4, 5, 6, 7]) : pick([0, 1]), propKind: pitched ? null : 0 });
        if (rnd() < 0.3) trees.push(...b.P(ub - du(2), v_b - dv(2)), between(4, 8));
      }
    }
    return;
  }

  // 빌라촌: 가운데 골목을 두고 앞뒤로 빽빽하게
  const alley = Hm > 45;
  const rowsV = alley ? [[vStart, (vStart + vEnd) / 2 - dv(2.6)], [(vStart + vEnd) / 2 + dv(2.6), vEnd]] : [[vStart, vEnd]];
  if (alley) {
    const vm = (vStart + vEnd) / 2;
    const p0 = b.P(u0 - du(3), vm), p1 = b.P(u1 + du(3), vm);
    roads.push({ w: ROAD_W.alley, pts: [p0, b.P((u0 + u1) / 2, vm), p1], type: 'alley' });
    junctions.push(p0, p1);
  }
  for (const [va, vb] of rowsV) {
    for (const [a, c] of lotsAlong(Wm, 11, 16)) {
      const ua = u0 + du(a), ub = u0 + du(c);
      const pts = rnd() < 0.15 ? lShapeUV(b, ua + du(1), ub - du(1), va + dv(1.2), vb - dv(1.2), 0.35) : rectUV(b, ua + du(1), ub - du(1), va + dv(1.2), vb - dv(1.2));
      const floors = Math.floor(between(3, 6));
      addBuilding(pts, { floors, style: pick([0, 0, 1, 1, 1, 5]), floorH: 2.9, rc: rnd() < 0.6 ? 2 : pick([0, 1]), propKind: rnd() < 0.55 ? 1 : 0 });
    }
  }
}

for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
  const b = blockOf(i, j);
  if (!b || b.zone === 'mount' || b.zone === 'water') continue;
  genBlock(b);
  if (PARK_BLOCKS.has(nk(i, j)) && !spawn) spawn = null;
}
// 출발 자리: 중앙공원 가운데 (네 블록이 만나는 점 주변은 길이라 한 블록 가운데)
{
  const b = blockOf(-3, 1);
  const [x, z] = b.P((b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2);
  spawn = { x, z };
}
// 출발 자리 주변 나무는 치움
for (let k = trees.length - 3; k >= 0; k -= 3) if (Math.hypot(trees[k] - spawn.x, trees[k + 1] - spawn.z) < 12) trees.splice(k, 3);

// ---------- 가로수 (큰길·도로 양옆 12m마다) ----------
for (const r of roads) {
  if (r.w < 13) continue;
  for (let k = 0; k + 1 < r.pts.length; k++) {
    const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az); if (len < 1) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    for (let s = 6; s < len; s += 12) for (const side of [-1, 1]) {
      const off = r.w / 2 + 1.1;
      const x = ax + dx * s - dz * off * side, z = az + dz * s + dx * off * side;
      const zn = zoneAt(x, z);
      if (zn === 'water' || zn === 'mount') continue;
      let nearJ = false;
      for (const [jx, jz] of junctions) if (Math.abs(jx - x) < 14 && Math.abs(jz - z) < 14) { nearJ = true; break; }
      if (!nearJ) trees.push(x, z, between(6, 9));
    }
  }
}
// ---------- 산 숲 ----------
for (let x = -HALF; x < HALF; x += 13) for (let z = -HALF; z < HALF; z += 13) {
  const px = x + (rnd() - 0.5) * 12, pz = z + (rnd() - 0.5) * 12;
  if (zoneAt(px, pz) !== 'mount') continue;
  if (riverDist(px, pz) < RIVER_W) continue;
  trees.push(px, pz, between(7, 15));
}

// ---------- 지형 색 ----------
// 0 동네 바닥, 1 공원·잔디, 2 숲, 3 운동장, 4 물, 5 주차장
const cls = new Uint8Array(NX * NZ);
function inPoly(x, z, p) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  const x = TX0 + i * CELL, z = TZ0 + j * CELL;
  const zn = zoneAt(x, z);
  cls[j * NX + i] = zn === 'water' && riverDist(x, z) < RIVER_W / 2 ? 4 : zn === 'mount' ? 2 : riverDist(x, z) < RIVER_W / 2 + 60 ? 1 : 0;
}
for (const a of areas) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of a.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (let j = Math.max(0, Math.floor((z0 - TZ0) / CELL)); j <= Math.min(NZ - 1, Math.ceil((z1 - TZ0) / CELL)); j++)
    for (let i = Math.max(0, Math.floor((x0 - TX0) / CELL)); i <= Math.min(NX - 1, Math.ceil((x1 - TX0) / CELL)); i++)
      if (inPoly(TX0 + i * CELL, TZ0 + j * CELL, a.p)) cls[j * NX + i] = a.k === 'pitch' ? 3 : 1;
}
// 강 (작은 지도용 모양: 강 가운데 선을 따라 띠)
const riverPoly = [];
for (let x = -HALF; x <= HALF; x += 50) riverPoly.push([x, riverZ(x) - RIVER_W / 2]);
for (let x = HALF; x >= -HALF; x -= 50) riverPoly.push([x, riverZ(x) + RIVER_W / 2]);
areas.push({ k: 'water', p: riverPoly });

// ---------- 저장 ----------
let minH = Infinity;
for (const v of H) minH = Math.min(minH, v);
for (let k = 0; k < H.length; k++) H[k] -= minH;
const shiftY = -minH;
const r1 = (v) => Math.round(v * 10) / 10;
const flat = (pts) => pts.flatMap(([x, z]) => [r1(x), r1(z)]);
spawn.y = groundAt(spawn.x, spawn.z) + shiftY;
const out = {
  id: 'city', name: '가상 도시',
  attribution: '직접 설계한 가상 도시',
  bounds: [-HALF, -HALF, HALF, HALF],
  spawn: { x: r1(spawn.x), y: r1(spawn.y), z: r1(spawn.z), heading: 0 },
  view: { fogNear: 500, fogFar: 2000, far: 3000 },
  terrain: {
    nx: NX, nz: NZ, cell: CELL, x0: TX0, z0: TZ0,
    heights: Buffer.from(Int16Array.from(H, (v) => Math.round(v * 10)).buffer).toString('base64'),
    classes: Buffer.from(cls.buffer).toString('base64'),
  },
  buildings: buildings.map((b) => ({ p: flat(b.pts), b: r1(b.base + shiftY), t: r1(b.top + shiftY), k: 1, c: Math.floor(rnd() * 6), s: b.style, f: b.floors, ...(b.roof ? { r: b.roof } : {}), rc: b.rc })),
  props: props.map(([x, y, z, k, a]) => [x, r1(y + shiftY), z, k, a]),
  roads: roads.map((r) => ({ w: r.w, f: 0, p: flat(r.pts) })),
  junctions: flat(junctions),
  streams: [],
  areas: areas.map((a) => ({ k: a.k, p: flat(a.p) })),
  trees: trees.map((v, k) => (k % 3 === 2 ? r1(v) : r1(v))),
};
const outFile = path.join(root, 'public', 'maps', 'city.json');
fs.writeFileSync(outFile, JSON.stringify(out));
const count = (s) => buildings.filter((b) => b.style === s).length;
console.log(`건물 ${buildings.length}개 (벽돌 ${count(0)}, 타일 ${count(1)}, 아파트 ${count(2)}, 상가 ${count(3)}, 업무 ${count(4)}, 주택 ${count(5)}, 유리 ${count(6)}, 창고 ${count(7)})`);
console.log(`길 ${roads.length}개, 교차로 ${junctions.length}개, 나무 ${trees.length / 3}그루, 옥상 물건 ${props.length}개`);
console.log(`가장 높은 건물 ${Math.max(...buildings.map((b) => b.top - b.base)).toFixed(0)}m, 출발 ${spawn.x.toFixed(0)}, ${spawn.z.toFixed(0)}`);
console.log(`저장함: ${outFile} (${(fs.statSync(outFile).size / 1e6).toFixed(2)}MB)`);
