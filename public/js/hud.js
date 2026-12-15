// 비행 정보 화면 (실제 드론 앱처럼)
//  - 위 가운데: 나침반 띠 (바라보는 방향 + 집 방향)
//  - 왼쪽 위: 모드, 시동, 비행 시간, 출발점까지 거리
//  - 오른쪽 위: 작은 지도
//  - 아래 가운데: 속도 · 수평계 · 높이
const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;
const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

// 캔버스를 화면 배율에 맞춰 선명하게
function setupCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h, hidden: w < 10 || h < 10 }; // 화면이 좁아서 숨겨졌으면 그리지 않음
}

// 나침반 각도: 처음 드론이 바라보는 쪽(-z)을 북쪽(0도), 오른쪽(+x)을 동쪽(90도)으로
export const compassDeg = (h) => ((-h * DEG) % 360 + 360) % 360;
const bearingTo = (fromX, fromZ, toX, toZ) => ((Math.atan2(toX - fromX, -(toZ - fromZ)) * DEG) % 360 + 360) % 360;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180; // -180 ~ 180

const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export class Hud {
  constructor({ drone, world }) {
    this.drone = drone;
    this.world = world;
    this.compass = $('compass');
    this.attitude = $('attitude');
    this.map = $('minimap');
    this.textT = 1; // 처음 한 번은 바로 그리기
    this.mapT = 1;
  }

  update(dt, { inp, camName, flightTime }) {
    this.drawCompass();
    this.drawAttitude();
    this.mapT += dt;
    if (this.mapT > 1 / 15) { this.mapT = 0; this.drawMap(); }
    this.textT += dt;
    if (this.textT > 0.1) { this.textT = 0; this.updateText(inp, camName, flightTime); }
  }

  // ---------- 글자 정보 ----------
  updateText(inp, camName, flightTime) {
    const d = this.drone;
    $('spd').textContent = Math.round(Math.hypot(d.vel.x, d.vel.z) * 3.6);
    // 높이는 출발점(이착륙장) 기준 (실제 드론 앱처럼)
    $('altv').textContent = (d.pos.y - d.p.footHeight - d.spawn.y).toFixed(1);
    const vs = d.vel.y;
    $('vs').textContent = (Math.abs(vs) < 0.05 ? '0.0' : (vs > 0 ? '▲ ' : '▼ ') + Math.abs(vs).toFixed(1)) + ' m/s';
    $('dist').textContent = Math.round(Math.hypot(d.pos.x - d.spawn.x, d.pos.z - d.spawn.z)) + ' m';
    $('ftime').textContent = fmtTime(flightTime);
    $('cam').textContent = camName;

  }

  // ---------- 나침반 띠 ----------
  drawCompass() {
    const { g, w, h, hidden } = setupCanvas(this.compass);
    if (hidden) return;
    const d = this.drone;
    const hd = compassDeg(d.heading());
    const span = 120;                       // 띠에 보이는 각도 범위
    const pxPerDeg = w / span;
    const cx = w / 2;
    g.clearRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const names = { 0: '북', 90: '동', 180: '남', 270: '서' };
    const start = Math.floor((hd - span / 2) / 5) * 5;
    for (let a = start; a <= hd + span / 2; a += 5) {
      const x = cx + angDiff(((a % 360) + 360) % 360, hd) * pxPerDeg;
      const aa = ((a % 360) + 360) % 360;
      const major = aa % 30 === 0;
      g.strokeStyle = major ? 'rgba(230,237,243,0.9)' : 'rgba(230,237,243,0.35)';
      g.lineWidth = major ? 2 : 1;
      g.beginPath(); g.moveTo(x, h - 4); g.lineTo(x, h - (major ? 14 : 9)); g.stroke();
      if (major) {
        const isCard = names[aa] !== undefined;
        g.fillStyle = isCard ? (aa === 0 ? '#ff6b5a' : '#e6edf3') : 'rgba(230,237,243,0.7)';
        g.font = `${isCard ? 700 : 400} ${isCard ? 14 : 11}px ${FONT}`;
        g.fillText(isCard ? names[aa] : String(aa), x, h - 19);
      }
    }
    // 집(출발점) 방향
    const dist = Math.hypot(d.pos.x - d.spawn.x, d.pos.z - d.spawn.z);
    if (dist > 3) {
      const rel = angDiff(bearingTo(d.pos.x, d.pos.z, d.spawn.x, d.spawn.z), hd);
      const outside = Math.abs(rel) > span / 2 - 4;
      const x = cx + Math.max(-span / 2 + 4, Math.min(span / 2 - 4, rel)) * pxPerDeg;
      g.fillStyle = '#ffb020';
      g.font = `700 11px ${FONT}`;
      g.fillText(outside ? (rel < 0 ? '◀ 집' : '집 ▶') : '집', x, 12);
      if (!outside) { g.beginPath(); g.moveTo(x - 4, 15); g.lineTo(x + 4, 15); g.lineTo(x, 20); g.fill(); }
    }
    // 가운데 표시 + 숫자
    g.fillStyle = '#3ddc97';
    g.beginPath(); g.moveTo(cx - 6, h); g.lineTo(cx + 6, h); g.lineTo(cx, h - 8); g.fill();
    $('hdg').textContent = String(Math.round(hd) % 360).padStart(3, '0') + '°';
  }

  // ---------- 수평계 (드론이 얼마나 기울었는지) ----------
  drawAttitude() {
    const { g, w, h, hidden } = setupCanvas(this.attitude);
    if (hidden) return;
    const q = this.drone.quat;
    // 몸체의 앞·오른쪽·위 방향
    const fy = 2 * (q.y * q.z - q.w * q.x) * -1;              // 앞(-z)의 y 성분
    const ry = 2 * (q.x * q.y + q.w * q.z);                   // 오른쪽(+x)의 y 성분
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);               // 위(+y)의 y 성분
    const pitch = Math.asin(Math.max(-1, Math.min(1, fy))) * DEG;   // 기수 위 = +
    const roll = Math.atan2(-ry, uy) * DEG;                          // 오른쪽으로 기울면 +
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 2;
    const pxPerDeg = r / 40;

    g.clearRect(0, 0, w, h);
    g.save();
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip();
    g.translate(cx, cy);
    g.rotate(-roll / DEG);
    g.translate(0, pitch * pxPerDeg);
    // 하늘과 땅
    g.fillStyle = '#3b78c2'; g.fillRect(-r * 3, -r * 6, r * 6, r * 6);
    g.fillStyle = '#7a5a3a'; g.fillRect(-r * 3, 0, r * 6, r * 6);
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-r * 3, 0); g.lineTo(r * 3, 0); g.stroke();
    // 기울기 눈금 (10도마다)
    g.lineWidth = 1; g.fillStyle = '#fff'; g.font = `10px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (let p = -30; p <= 30; p += 10) {
      if (!p) continue;
      const y = -p * pxPerDeg, half = p % 20 === 0 ? r * 0.32 : r * 0.18;
      g.beginPath(); g.moveTo(-half, y); g.lineTo(half, y); g.stroke();
      if (p % 20 === 0) g.fillText(String(Math.abs(p)), half + 3, y);
    }
    g.restore();
    // 기울기 각도 눈금 (위쪽 호)
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5;
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const t = (a - 90) / DEG, len = a % 30 === 0 ? 9 : 5;
      g.beginPath(); g.moveTo(Math.cos(t) * r, Math.sin(t) * r); g.lineTo(Math.cos(t) * (r - len), Math.sin(t) * (r - len)); g.stroke();
    }
    // 지금 기울기 표시 (작은 삼각형)
    const t = (roll - 90) / DEG;
    g.fillStyle = '#ffb020';
    g.beginPath();
    g.moveTo(Math.cos(t) * (r - 11), Math.sin(t) * (r - 11));
    g.lineTo(Math.cos(t + 0.09) * (r - 20), Math.sin(t + 0.09) * (r - 20));
    g.lineTo(Math.cos(t - 0.09) * (r - 20), Math.sin(t - 0.09) * (r - 20));
    g.fill();
    // 가운데 고정 기체 표시
    g.strokeStyle = '#ffb020'; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-r * 0.5, 0); g.lineTo(-r * 0.15, 0); g.lineTo(-r * 0.05, r * 0.08);
    g.moveTo(r * 0.5, 0); g.lineTo(r * 0.15, 0); g.lineTo(r * 0.05, r * 0.08); g.stroke();
    g.fillStyle = '#ffb020'; g.beginPath(); g.arc(0, 0, 2.5, 0, Math.PI * 2); g.fill();
    g.restore();
    // 테두리
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  }

  // ---------- 작은 지도 (드론 앞쪽이 위) ----------
  drawMap() {
    const { g, w, h, hidden } = setupCanvas(this.map);
    if (hidden) return;
    const d = this.drone, hd = d.heading();
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 1;
    const range = this.world.mapRange || 70; // 지도 반지름 (m)
    const s = R / range;
    g.clearRect(0, 0, w, h);
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    g.fillStyle = 'rgba(52, 84, 40, 0.88)';
    g.fillRect(0, 0, w, h);
    // 세상 좌표로 그리기: 화면 = 가운데 + 배율 × 회전 × (점 - 드론)
    g.translate(cx, cy); g.scale(s, s); g.rotate(hd); g.translate(-d.pos.x, -d.pos.z);
    // 도시 맵은 맵이 직접 그림 (건물 모양·도로·공원)
    if (this.world.drawMap) this.world.drawMap(g, d.pos.x, d.pos.z, range * 1.5);
    // 잔디밭 맵: 길
    g.fillStyle = 'rgba(200, 190, 170, 0.75)';
    for (const r of this.world.roads) g.fillRect(r.x - r.w / 2, r.z - r.d / 2, r.w, r.d);
    // 건물·나무 (가까운 것만)
    const lim = (range + 15) ** 2;
    for (const o of this.world.obstacles) {
      const dx = o.x - d.pos.x, dz = o.z - d.pos.z;
      if (dx * dx + dz * dz > lim) continue;
      if (o.type === 'box') {
        g.fillStyle = 'rgba(205, 210, 218, 0.9)';
        g.fillRect(o.x - o.w / 2, o.z - o.d / 2, o.w, o.d);
      } else {
        g.fillStyle = 'rgba(22, 52, 22, 0.95)';
        g.beginPath(); g.arc(o.x, o.z, Math.max(o.r, 1.2), 0, Math.PI * 2); g.fill();
      }
    }
    // 이착륙장(집)
    g.fillStyle = '#ffb020';
    g.beginPath(); g.arc(d.spawn.x, d.spawn.z, 3, 0, Math.PI * 2); g.fill();
    g.restore();

    // 집이 지도 밖이면 가장자리에 방향 표시, 안이면 H 글자
    const dx = d.spawn.x - d.pos.x, dz = d.spawn.z - d.pos.z;
    const sx = dx * Math.cos(hd) - dz * Math.sin(hd), sy = dx * Math.sin(hd) + dz * Math.cos(hd);
    const dist = Math.hypot(sx, sy);
    g.font = `700 11px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (dist * s > R - 8) {
      const k = (R - 9) / (dist * s);
      g.fillStyle = '#ffb020';
      g.beginPath(); g.arc(cx + sx * s * k, cy + sy * s * k, 7, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1a1a1a'; g.fillText('H', cx + sx * s * k, cy + sy * s * k + 0.5);
    } else {
      g.fillStyle = '#1a1a1a'; g.fillText('H', cx + sx * s, cy + sy * s + 0.5);
    }
    // 북쪽 표시 (지도 가장자리)
    // 북쪽(-z)이 화면에서 가리키는 방향 = (sin h, -cos h)
    g.fillStyle = '#ff6b5a'; g.font = `700 12px ${FONT}`;
    g.fillText('북', cx + Math.sin(hd) * (R - 10), cy - Math.cos(hd) * (R - 10));
    // 내 드론 (가운데, 앞쪽이 위)
    g.fillStyle = '#3ddc97';
    g.beginPath(); g.moveTo(cx, cy - 8); g.lineTo(cx + 6, cy + 6); g.lineTo(cx, cy + 3); g.lineTo(cx - 6, cy + 6); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1; g.stroke();
    // 테두리
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  }
}
