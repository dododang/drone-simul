// 휴대폰 조종기
// 조종 방식 (실제 조종기와 같음)
//  화면 이름 '모드 1' (안쪽 이름 mode2): 왼쪽 = 스로틀(위아래) + 방향 회전(좌우) / 오른쪽 = 앞뒤(위아래) + 좌우 이동(좌우)
//  화면 이름 '모드 2' (안쪽 이름 mode1): 왼쪽 = 앞뒤(위아래) + 방향 회전(좌우) / 오른쪽 = 스로틀(위아래) + 좌우 이동(좌우)
// 스틱은 네모난 범위 안에서 움직이고, 스로틀 스틱은 손을 떼도 그 자리에 남아요.
// (촬영 모드에서는 스로틀도 가운데로 돌아옴 = 높이 유지)
//
// PC로 보내는 값은 조종 방식과 상관없이 항상 같은 뜻:
//  lx = 방향 회전, ly = 스로틀, rx = 좌우 이동, ry = 앞뒤
import { connect } from './connection.js';

const FLIGHT_NAMES = { althold: '촬영 모드', angle: '앵글 모드', acro: '아크로 모드' };
const FLIGHT_HINT = {
  althold: '손 떼면 그 자리에 멈춰요',
  angle: '손 떼면 수평으로 돌아와요 · 높이는 직접',
  acro: '손 떼도 그 자세 그대로예요',
};

// 저장해 둔 설정 불러오기 (못 읽어도 기본값으로 동작)
function load(key, fallback) { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } }
function save(key, v) { try { localStorage.setItem(key, v); } catch { /* 무시 */ } }

const state = {
  L: { x: 0, y: 0 }, R: { x: 0, y: 0 },  // 실제 손가락으로 움직이는 두 스틱
  arm: false,
  flight: load('flightMode', 'althold'),
  // 처음엔 비어 있음 → 고르는 창 띄움 (시험용: 주소 끝에 ?stick=mode1)
  stickMode: new URLSearchParams(location.search).get('stick') || load('stickMode', ''),
  rtt: 0,
  hold: false,                            // 앵글·아크로 모드의 '높이 고정'
};
if (!FLIGHT_NAMES[state.flight]) state.flight = 'althold';
// 스로틀이 가운데로 돌아가는 경우: 촬영 모드, 또는 높이 고정 중 (가운데 = 그 높이 유지)
const throttleSprings = () => state.flight === 'althold' || state.hold;
const throttleSide = () => (state.stickMode === 'mode1' ? 'R' : 'L');
const pitchSide = () => (state.stickMode === 'mode1' ? 'L' : 'R');
const thr = () => state[throttleSide()].y;
const setThr = (v) => { state[throttleSide()].y = v; };

// ---------- 화면 요소 ----------
const stage = document.getElementById('stage');
const canvas = document.getElementById('pad');
const ctx = canvas.getContext('2d');
const dot = document.getElementById('dot');
const connText = document.getElementById('connText');
const armBtn = document.getElementById('arm');
const flightBtn = document.getElementById('flight');
const stickBtn = document.getElementById('stickBtn');
const toastEl = document.getElementById('toast');
const stickSheet = document.getElementById('stickSheet');
const flightSheet = document.getElementById('flightSheet');

let toastTimer;
function toast(text, ms = 1800) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}
function buzz(ms) { if (navigator.vibrate) navigator.vibrate(ms); }

// ---------- 버튼 누르기 ----------
// 사파리의 기본 '클릭'은 손가락이 살짝만 움직여도 취소돼서 버튼이 잘 안 눌려요.
// 그래서 버튼 위에서 손가락을 떼는 순간 바로 'tap'으로 처리해요 (조금 밀려도 버튼 근처면 인정).
const pressed = new Map();
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest && e.target.closest('button');
  if (!b) return;
  pressed.set(e.pointerId, b);
  b.classList.add('pressed');
}, true);
document.addEventListener('pointerup', (e) => {
  const b = pressed.get(e.pointerId);
  if (!b) return;
  pressed.delete(e.pointerId);
  b.classList.remove('pressed');
  const r = b.getBoundingClientRect(), pad = 16;
  if (e.clientX >= r.left - pad && e.clientX <= r.right + pad && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad) {
    b.dispatchEvent(new CustomEvent('tap'));
  }
}, true);
document.addEventListener('pointercancel', (e) => {
  const b = pressed.get(e.pointerId);
  if (b) { b.classList.remove('pressed'); pressed.delete(e.pointerId); }
}, true);

// ---------- 가로 화면 ----------
// 휴대폰이 세로로 서 있으면(자동 회전이 꺼져 있어도) 화면을 미리 90도 돌려서 보여줌.
// 휴대폰을 왼쪽으로 눕히면 바로 똑바로 보여요.
let W = 0, H = 0, rotated = false;
function layout() {
  const vw = window.innerWidth, vh = window.innerHeight;
  rotated = vh > vw;
  stage.classList.toggle('rot', rotated);
  if (rotated) {
    W = vh; H = vw;
    stage.style.width = W + 'px';
    stage.style.height = H + 'px';
    stage.style.transform = `translateX(${vw}px) rotate(90deg)`;
  } else {
    W = vw; H = vh;
    stage.style.width = W + 'px';
    stage.style.height = H + 'px';
    stage.style.transform = '';
  }
  layoutSticks();
}
// 화면 좌표 → 판 위 좌표
function toStage(e) {
  return rotated ? { x: e.clientY, y: window.innerWidth - e.clientX } : { x: e.clientX, y: e.clientY };
}

// 안드로이드: 처음 누를 때 전체 화면 + 가로 고정 시도 (아이폰은 지원 안 해서 위 방법으로 대신함)
let triedLock = false;
function tryFullscreen() {
  if (triedLock) return;
  triedLock = true;
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return;
  Promise.resolve(req.call(el))
    .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'))
    .then(() => setTimeout(layout, 300))
    .catch(() => {});
}
// 터치를 뗄 때만 전체 화면 요청이 허용돼요
document.addEventListener('pointerup', tryFullscreen, { capture: true });

// ---------- 연결 ----------
let screenCount = 0;
let telem = null, telemAt = 0; // PC에서 온 높이·속도
const net = connect('controller', {
  onOpen: updateConn,
  onClose: () => { screenCount = 0; updateConn(); },
  onMessage(msg) {
    if (msg.type === 'status') { screenCount = msg.screens; updateConn(); }
    else if (msg.type === 'pong') { state.rtt = Math.round(performance.now() - msg.t); updateConn(); }
    else if (msg.type === 'haptic') buzz(msg.ms || 30);
    else if (msg.type === 'telemetry') { telem = msg; telemAt = performance.now(); if (msg.map) currentMap = msg.map; updateConn(); }
    else if (msg.type === 'disarm') { setArm(false); if (msg.reason) toast(msg.reason); }
    else if (msg.type === 'config' && !state.arm) {
      // PC 홈 화면에서 고른 비행 모드·조종 방식을 따름 (날고 있을 때는 안 바꿈)
      const changed = (msg.flightMode && msg.flightMode !== state.flight) || (msg.stickMode && msg.stickMode !== state.stickMode);
      if (msg.stickMode && msg.stickMode !== state.stickMode) applyStickMode(msg.stickMode);
      if (msg.flightMode && msg.flightMode !== state.flight) applyFlight(msg.flightMode);
      if (changed) toast(`PC 설정을 따라요 · ${FLIGHT_NAMES[state.flight]} · ${state.stickMode === 'mode1' ? '모드 2' : '모드 1'}`, 2600);
    }
  },
});
function updateConn() {
  const ok = net.connected && screenCount > 0;
  dot.classList.toggle('ok', ok);
  if (!net.connected) connText.textContent = '서버 연결 중…';
  else if (!screenCount) connText.textContent = 'PC 화면을 열어주세요';
  else if (telem && telem.loading && performance.now() - telemAt < 2000) {
    connText.textContent = `PC에서 ${MAP_NAMES[telem.map] || ''} 맵 여는 중…`;
  } else if (telem && performance.now() - telemAt < 2000) {
    // 높이 · 속도
    connText.textContent = `연결됨 · ${state.rtt}ms · 높이 ${telem.alt}m · ${telem.spd}km/h`;
  } else connText.textContent = `연결됨 · ${state.rtt}ms`;
}
setInterval(() => net.send({ type: 'ping', t: performance.now() }), 1000);

// ---------- 시동 ----------
function setArm(on) {
  state.arm = on;
  armBtn.classList.toggle('on', on);
  armBtn.textContent = on ? '시동 끄기' : '시동';
  if (!on && state.hold) {
    // 시동을 끄면 높이 고정도 풀고, 스로틀은 바닥으로 (다시 시동 걸 때 바로 걸리게)
    state.hold = false;
    holdBtn.classList.remove('on');
    holdBtn.textContent = '높이 고정';
    if (sticks[throttleSide()].pointerId === null && !throttleSprings()) setThr(-1);
  }
}

// ---------- 높이 고정 (앵글·아크로 모드) ----------
// 스로틀로 원하는 높이까지 올린 뒤 누르면 그 높이에 딱 떠 있음.
// 고정 중에는 스로틀 스틱이 가운데로 돌아오고, 위/아래로 밀면 오르내리고 손 떼면 다시 멈춤.
// 풀면 스로틀은 가운데(= 떠 있는 힘)에 있어서 갑자기 뜨거나 떨어지지 않음.
const holdBtn = document.getElementById('hold');
function setHold(on) {
  state.hold = on;
  holdBtn.classList.toggle('on', on);
  holdBtn.textContent = on ? '높이 고정 중' : '높이 고정';
  if (sticks[throttleSide()].pointerId === null) setThr(0);
}
function updateHoldBtn() { holdBtn.classList.toggle('show', state.flight !== 'althold'); }
holdBtn.addEventListener('tap', () => {
  if (!state.arm) {
    toast('시동을 켜고 떠 있을 때 쓸 수 있어요');
    buzz([30, 40, 30]);
    return;
  }
  setHold(!state.hold);
  net.send({ type: 'button', name: 'hold', value: state.hold });
  toast(state.hold ? '지금 높이에 고정했어요 · 스로틀 위아래로 높이 조절' : '높이 고정을 풀었어요 · 스로틀 가운데 = 떠 있음', 2400);
  buzz(state.hold ? 30 : 15);
});
armBtn.addEventListener('tap', () => {
  if (state.arm) { setArm(false); buzz(20); return; }
  // 실제 드론처럼, 스로틀을 끝까지 내려야 시동이 걸림 (촬영 모드는 가운데 이하면 됨)
  const low = throttleSprings() ? thr() <= 0.05 : thr() <= -0.9;
  if (!low) {
    const side = throttleSide() === 'L' ? '왼쪽' : '오른쪽';
    toast(`${side} 스틱(스로틀)을 끝까지 내려야 시동이 걸려요`);
    buzz([30, 40, 30]);
    return;
  }
  setArm(true);
  buzz(40);
});

// ---------- 조종 방식 (모드 1 / 모드 2) ----------
function openSheet(sheet) {
  // 창이 열릴 때 잡고 있던 스틱은 놓은 것으로 처리
  for (const side of ['L', 'R']) if (sticks[side].pointerId !== null) release(side);
  sheet.classList.add('show');
  sheet.querySelectorAll('[data-stick]').forEach((b) => b.classList.toggle('sel', b.dataset.stick === state.stickMode));
  sheet.querySelectorAll('[data-flight]').forEach((b) => b.classList.toggle('sel', b.dataset.flight === state.flight));
  // 처음 고를 때는 닫기 버튼 숨김
  const close = sheet.querySelector('[data-close]');
  if (close) close.style.display = sheet === stickSheet && !state.stickMode ? 'none' : '';
}
function closeSheet(sheet) { sheet.classList.remove('show'); }
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('tap', () => closeSheet(b.closest('.sheet'))));

function applyStickMode(mode) {
  const before = state.stickMode;
  state.stickMode = mode;
  save('stickMode', mode);
  stickBtn.textContent = mode === 'mode1' ? '모드 2' : '모드 1';
  if (before && before !== mode) {
    // 스로틀이 다른 손으로 옮겨가니 두 스틱을 안전한 자리로
    state.L.y = 0; state.R.y = 0;
    if (!throttleSprings()) setThr(-1);
  } else if (!before && !throttleSprings()) setThr(-1);
}
stickBtn.addEventListener('tap', () => { openSheet(stickSheet); buzz(10); });
stickSheet.querySelectorAll('[data-stick]').forEach((b) => b.addEventListener('tap', () => {
  if (state.arm && b.dataset.stick !== state.stickMode) {
    toast('날고 있을 때는 바꿀 수 없어요 · 시동을 먼저 꺼 주세요');
    buzz([30, 40, 30]);
    return;
  }
  applyStickMode(b.dataset.stick);
  closeSheet(stickSheet);
  net.send({ type: 'button', name: 'stickmode', value: state.stickMode });
  toast(state.stickMode === 'mode1'
    ? '모드 2 · 왼쪽: 앞뒤·회전 / 오른쪽: 높이·좌우'
    : '모드 1 · 왼쪽: 높이·회전 / 오른쪽: 앞뒤·좌우', 2600);
  buzz(15);
}));

// ---------- 비행 모드 ----------
function applyFlight(id) {
  const before = state.flight;
  state.flight = id;
  save('flightMode', id);
  flightBtn.textContent = FLIGHT_NAMES[id];
  updateHoldBtn();
  if (before === id) return;
  if (id === 'althold' && state.hold) setHold(false); // 촬영 모드는 원래 높이를 잡아줌
  const held = sticks[throttleSide()].pointerId !== null;
  if (throttleSprings()) { if (!held) setThr(0); }          // 높이 유지 = 가운데
  else if (!state.arm && !held) setThr(-1);                  // 땅에 있을 때는 바닥으로
}
flightBtn.addEventListener('tap', () => { openSheet(flightSheet); buzz(10); });
flightSheet.querySelectorAll('[data-flight]').forEach((b) => b.addEventListener('tap', () => {
  applyFlight(b.dataset.flight);
  closeSheet(flightSheet);
  net.send({ type: 'button', name: 'flightmode', value: state.flight });
  toast(FLIGHT_NAMES[state.flight] + ' · ' + FLIGHT_HINT[state.flight], 2400);
  buzz(15);
}));

document.getElementById('reset').addEventListener('tap', () => {
  net.send({ type: 'button', name: 'reset' });
  setArm(false);
  setThr(throttleSprings() ? 0 : -1);
  buzz(15);
});
// 새로고침: 날고 있을 때 잘못 눌러서 조종이 끊기지 않게, 시동 중에는 두 번 눌러야 함
let reloadArmedAt = 0;
document.getElementById('reload').addEventListener('tap', () => {
  if (state.arm && performance.now() - reloadArmedAt > 2500) {
    reloadArmedAt = performance.now();
    toast('날고 있어요 · 한 번 더 누르면 새로고침해요 (그동안 드론은 천천히 내려와요)', 2500);
    buzz([30, 40, 30]);
    return;
  }
  location.reload();
});
// ---------- 맵 고르기 ----------
const MAP_NAMES = { field: '잔디밭', city: '가상 도시', smusat: '상명대 (위성)', smuvw: '상명대 (실사)', tokyo: '도쿄', nyc: '뉴욕', sf: '샌프란시스코' };
let currentMap = null; // PC가 알려준 지금 맵
const mapSheet = document.getElementById('mapSheet');
document.getElementById('mapBtn').addEventListener('tap', () => {
  mapSheet.querySelectorAll('[data-map]').forEach((b) => b.classList.toggle('sel', b.dataset.map === currentMap));
  openSheet(mapSheet);
  buzz(10);
});
mapSheet.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('tap', () => {
  closeSheet(mapSheet);
  if (b.dataset.map === currentMap) return;
  setArm(false); // 맵이 바뀌면 처음 자리에서 다시 시작하니까 시동은 끔
  setThr(throttleSprings() ? 0 : -1);
  net.send({ type: 'button', name: 'map', value: b.dataset.map });
  toast(MAP_NAMES[b.dataset.map] + ' 맵을 여는 중…', 2500);
  buzz(15);
}));

document.getElementById('camera').addEventListener('tap', () => {
  net.send({ type: 'button', name: 'camera' });
  buzz(10);
});

// ---------- 스틱 ----------
const sticks = {
  L: { cx: 0, cy: 0, pointerId: null, ax: 0, ay: 0, sx: 0, sy: 0, edgeX: false, edgeY: false },
  R: { cx: 0, cy: 0, pointerId: null, ax: 0, ay: 0, sx: 0, sy: 0, edgeX: false, edgeY: false },
};
let R = 60, dpr = 1;

function layoutSticks() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  // 위쪽 버튼 줄(약 72px)을 피해서 스틱 자리 잡기
  const top = 72, bottom = 44;
  // 스틱 칸 크기: 화면 크기와 상관없이 항상 같게 (반지름 88 = 한 변 약 176)
  // 사파리든 홈 화면 앱이든 같은 크기. 화면이 아주 작을 때만 줄임
  R = Math.max(42, Math.min(88, W * 0.13, ((H - top - bottom) / 2 - 4) * 0.78));
  // 엄지가 편하도록 스틱을 화면 양 끝 가까이, 아래쪽으로
  // 아이폰 노치·홈 막대 같은 가려지는 부분은 피함
  const safe = safeInsets();
  const bottomSafe = rotated ? 0 : safe.bottom;
  // 이름표는 스틱 위에 있으니 스틱은 화면 아래쪽 끝까지 내림
  const cy = Math.max(top + 40 + R, H - bottomSafe - R - 14);
  // 시동·리셋 버튼도 스틱과 같은 높이에
  document.getElementById('center').style.top = cy + 'px';
  const edgeL = 16 + (rotated ? safe.top : safe.left);
  const edgeR = 16 + (rotated ? safe.bottom : safe.right);
  sticks.L.cx = Math.min(W * 0.3, edgeL + R); sticks.L.cy = cy;
  sticks.R.cx = Math.max(W * 0.7, W - edgeR - R); sticks.R.cy = cy;
}

// 화면에서 가려지는 부분(노치, 홈 막대) 크기 읽기
const safeProbe = document.getElementById('safe');
function safeInsets() {
  const cs = getComputedStyle(safeProbe);
  const n = (v) => parseFloat(v) || 0;
  return { top: n(cs.paddingTop), right: n(cs.paddingRight), bottom: n(cs.paddingBottom), left: n(cs.paddingLeft) };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function onDown(e) {
  if (e.target !== canvas) return;
  const p = toStage(e);
  // 버튼 근처를 누르면 스틱을 잡지 않음 (버튼을 살짝 빗나가도 스틱이 움직이지 않게)
  //  - 위쪽 버튼 줄 아래로 10px까지
  //  - 가운데 시동·리셋 버튼 세로줄 (버튼 너비 + 양쪽 16px)
  const topBar = document.querySelector('.top');
  const center = document.getElementById('center');
  if (p.y < topBar.offsetHeight + 10) return;
  if (Math.abs(p.x - W / 2) < center.offsetWidth / 2 + 16) return;
  const side = p.x < W / 2 ? 'L' : 'R';
  const s = sticks[side];
  if (s.pointerId !== null) return;
  s.pointerId = e.pointerId;
  // 손가락이 닿은 곳을 기준으로 스틱을 '잡는' 방식 (스틱이 갑자기 튀지 않음)
  s.ax = p.x; s.ay = p.y;
  s.sx = state[side].x; s.sy = state[side].y;
  canvas.setPointerCapture?.(e.pointerId);
  e.preventDefault();
}
function onMove(e) {
  for (const side of ['L', 'R']) {
    const s = sticks[side];
    if (s.pointerId !== e.pointerId) continue;
    const p = toStage(e);
    const x = clamp(s.sx + (p.x - s.ax) / R, -1, 1);
    const y = clamp(s.sy - (p.y - s.ay) / R, -1, 1);
    // 끝에 닿는 순간 짧게 진동 (안드로이드)
    const ex = Math.abs(x) >= 1, ey = Math.abs(y) >= 1;
    if ((ex && !s.edgeX) || (ey && !s.edgeY)) buzz(8);
    s.edgeX = ex; s.edgeY = ey;
    state[side].x = x; state[side].y = y;
    e.preventDefault();
  }
}
function release(side) {
  const s = sticks[side];
  s.pointerId = null;
  s.edgeX = s.edgeY = false;
  state[side].x = 0; // 좌우는 항상 스프링으로 가운데 복귀
  // 위아래: 스로틀 스틱만 그 자리에 남음 (촬영 모드는 스로틀도 가운데로)
  if (side !== throttleSide() || throttleSprings()) state[side].y = 0;
}
function onUp(e) {
  for (const side of ['L', 'R']) if (sticks[side].pointerId === e.pointerId) release(side);
}
canvas.addEventListener('pointerdown', onDown);
window.addEventListener('pointermove', onMove, { passive: false });
window.addEventListener('pointerup', onUp);
window.addEventListener('pointercancel', onUp);
// 아이폰 확대/스크롤 막기
document.addEventListener('touchstart', (e) => { if (e.target === canvas) e.preventDefault(); }, { passive: false });
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 200));
layout();

// ---------- 처음 설정 ----------
flightBtn.textContent = FLIGHT_NAMES[state.flight];
updateHoldBtn();
if (state.stickMode) applyStickMode(state.stickMode);
else { stickBtn.textContent = '모드 1'; openSheet(stickSheet); }
if (throttleSprings()) setThr(0);
else if (state.stickMode) setThr(-1);

// ---------- 보내기 (1초에 60번) ----------
let seq = 0;
const r3 = (v) => Math.round(v * 1000) / 1000;
setInterval(() => {
  const P = state[pitchSide()];
  net.send({
    type: 'input', seq: seq++,
    lx: r3(state.L.x), ly: r3(thr()), rx: r3(state.R.x), ry: r3(P.y),
    arm: state.arm, mode: state.flight, hold: state.hold && state.flight !== 'althold', stickMode: state.stickMode || 'mode2', rtt: state.rtt,
  });
}, 1000 / 60);

// ---------- 그리기 ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const FONT = '-apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

function drawStick(side) {
  const s = sticks[side];
  const vx = state[side].x, vy = state[side].y;
  const active = s.pointerId !== null;
  const isThr = side === throttleSide();

  // 네모난 움직임 범위 (실제 조종기 짐벌 모양)
  roundRect(s.cx - R, s.cy - R, R * 2, R * 2, R * 0.28);
  ctx.fillStyle = active ? 'rgba(61,220,151,0.07)' : 'rgba(255,255,255,0.035)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = active ? 'rgba(61,220,151,0.55)' : 'rgba(255,255,255,0.14)';
  ctx.stroke();

  // 십자선
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.moveTo(s.cx - R, s.cy); ctx.lineTo(s.cx + R, s.cy);
  ctx.moveTo(s.cx, s.cy - R); ctx.lineTo(s.cx, s.cy + R);
  ctx.stroke();

  // 네 방향 글씨 (스틱 안쪽 가장자리)
  ctx.font = `600 11px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const up = isThr ? (throttleSprings() ? '상승' : '스로틀 ↑') : '전진';
  const down = isThr ? (throttleSprings() ? '하강' : '스로틀 ↓') : '후진';
  const left = side === 'L' ? '왼쪽 회전' : '왼쪽';
  const right = side === 'L' ? '오른쪽 회전' : '오른쪽';
  ctx.fillStyle = 'rgba(255,90,78,0.75)';
  ctx.fillText(up, s.cx, s.cy - R + 12);
  ctx.fillStyle = 'rgba(69,196,106,0.85)';
  ctx.fillText(down, s.cx, s.cy + R - 12);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.save();
  ctx.translate(s.cx - R + 11, s.cy); ctx.rotate(-Math.PI / 2); ctx.fillText(left, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(s.cx + R - 11, s.cy); ctx.rotate(Math.PI / 2); ctx.fillText(right, 0, 0);
  ctx.restore();

  // 스틱 축에서 손잡이까지 선
  const kx = s.cx + vx * R, ky = s.cy - vy * R;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(s.cx, s.cy); ctx.lineTo(kx, ky); ctx.stroke();

  // 손잡이
  ctx.beginPath();
  ctx.arc(kx, ky, R * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = active ? '#3ddc97' : '#cfd8e3';
  ctx.fill();

  // 이름표
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8b98a5';
  ctx.font = `12px ${FONT}`;
  const ud = isThr ? '위아래: 높이 (스로틀)' : '위아래: 앞뒤 (엘리베이터)';
  const lr = side === 'L' ? '좌우: 방향 회전 (러더)' : '좌우: 좌우 이동 (에일러론)';
  // 이름표는 스틱 위쪽에
  ctx.fillText(ud, s.cx, s.cy - R - 26);
  ctx.fillText(lr, s.cx, s.cy - R - 10);
}

function drawThrottleBar() {
  const side = throttleSide();
  const s = sticks[side];
  // 스로틀 막대는 스틱 안쪽(화면 가운데 쪽)에 (모드 1은 왼쪽 스틱 오른편, 모드 2는 오른쪽 스틱 왼편)
  const x = side === 'L' ? s.cx + R + 14 : s.cx - R - 22;
  const top = s.cy - R, h = R * 2;
  const v = thr();
  roundRect(x, top, 8, h, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fill();
  ctx.fillStyle = state.arm ? '#ff4d4f' : '#3ddc97';
  if (throttleSprings()) {
    // 촬영 모드: 가운데 = 고도 유지, 위 = 상승, 아래 = 하강
    const y0 = top + h / 2;
    const y1 = y0 - v * h / 2;
    ctx.fillRect(x, Math.min(y0, y1), 8, Math.max(2, Math.abs(y1 - y0)));
  } else {
    const t = (v + 1) / 2;
    // 아주 짧을 때는 둥근 모서리를 그리면 모양이 깨져서 그냥 네모로
    if (h * t >= 8) { roundRect(x, top + h * (1 - t), 8, h * t, 4); ctx.fill(); }
    else ctx.fillRect(x, top + h - 2, 8, 2);
    // 가운데 = 떠 있는 곳 표시 (앵글·아크로 모드는 스로틀 가운데에서 딱 떠 있도록 맞춰져 있음)
    const ym = top + h / 2;
    ctx.fillStyle = '#ffb020';
    ctx.fillRect(x - 5, ym - 1, 18, 2);
    ctx.font = `10px ${FONT}`;
    ctx.textAlign = side === 'L' ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('뜸', side === 'L' ? x + 16 : x - 8, ym);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.fillStyle = '#8b98a5';
  ctx.font = `11px ${FONT}`;
  ctx.textAlign = 'center';
  // 지금 스틱이 어떤 상태인지 (가운데 근처는 '떠 있음')
  const label = throttleSprings()
    ? (v > 0.05 ? '상승' : v < -0.05 ? '하강' : '유지')
    : (v <= -0.9 ? '끝까지 내림' : v > 0.08 ? '올라감' : v < -0.08 ? '내려감' : '떠 있음');
  ctx.fillText(label, x + 4, top - 10);
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  drawThrottleBar();
  drawStick('L');
  drawStick('R');
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
