// PC 화면: 3D 세상에서 드론을 날리고, 휴대폰 조종기 신호를 받아요.
import * as THREE from 'three';
import { connect } from './connection.js';
import { Drone } from './sim/physics.js';
import { buildWorld } from './sim/world.js';
import { buildDroneModel } from './sim/drone-model.js';
import { Hud } from './hud.js';

const $ = (id) => document.getElementById(id);
const speedFx = document.getElementById('speedfx');
const params = new URLSearchParams(location.search);
const MODE_NAMES = { althold: '촬영 모드', angle: '앵글 모드', acro: '아크로 모드' };
const MODE_DESC = {
  althold: '손을 떼면 그 자리에 멈춰요. 스로틀이 가운데면 높이를 유지해요.',
  angle: '손을 떼면 수평으로 돌아오지만 미끄러져 가요. 스로틀을 가운데에 두면 떠 있어요.',
  acro: '손을 떼도 기운 자세 그대로예요. 수평은 직접 잡아야 해요. 스로틀 가운데 = 떠 있음.',
};
const STICK_DESC = {
  mode2: '왼쪽: 높이(스로틀)·방향 회전 / 오른쪽: 앞뒤·좌우 이동',
  mode1: '왼쪽: 앞뒤·방향 회전 / 오른쪽: 높이(스로틀)·좌우 이동',
};
const CAMS = [
  { id: 'chase', name: '뒤에서 따라가기' },
  { id: 'locked', name: '뒤에 고정' },
  { id: 'fpv', name: '드론 카메라' },
  { id: 'top', name: '위에서 보기' },
  { id: 'side', name: '옆에서 보기' },
];

// ---------- 3D 기본 ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.03, 2000);
const world = buildWorld(scene);
const model = buildDroneModel();
scene.add(model.root);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- 바람 줄무늬 (속도감) ----------
// 공기 중에 떠 있는 먼지처럼 세상에 고정된 점들을 드론 앞쪽에 뿌려 두고,
// 빠르게 지나갈 때 움직이는 방향으로 꼬리를 그려서 휙휙 스쳐 가는 느낌을 냄
const streaks = (() => {
  const N = 20;
  const pts = new Float32Array(N * 3);            // 먼지 위치 (세상 기준)
  const pos = new Float32Array(N * 2 * 3);         // 줄 하나 = 점 두 개
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: '#dfe6ee', transparent: true, opacity: 0, depthWrite: false, fog: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  scene.add(lines);
  const dir = new THREE.Vector3(), side = new THREE.Vector3(), tmp = new THREE.Vector3();
  let ready = false;
  let fade = 0, lastV = 0;   // 속도가 줄기 시작하면 빨리 사라지게
  function spawn(i, center, ahead) {
    // 드론이 가는 쪽 앞에 넓게 뿌림 (처음엔 주변 전체에)
    const f = ahead ? 6 + Math.random() * 30 : (Math.random() - 0.2) * 36;
    side.set(-dir.z, 0, dir.x);
    tmp.copy(center).addScaledVector(dir, f)
      .addScaledVector(side, (Math.random() - 0.5) * 20);
    tmp.y = Math.max(0.2, center.y + (Math.random() - 0.55) * 7);
    pts[i * 3] = tmp.x; pts[i * 3 + 1] = tmp.y; pts[i * 3 + 2] = tmp.z;
  }
  return {
    get fade() { return fade; },
    update(dt, hide) {
      const v = drone.vel.length();
      const k = THREE.MathUtils.smoothstep(v, 18, 21); // 시속 65km부터 보이기 시작 (75km면 가장 진하게)
      // 속도가 줄어드는 중(1초에 1m/s 넘게)이면 0.2초 안에 사라지고, 빨라지거나 그대로면 천천히 나타남
      const accel = dt > 0 ? (v - lastV) / dt : 0;
      lastV = v;
      const want = accel < -1 ? 0 : 1;
      fade += (want - fade) * (1 - Math.exp(-dt * (want ? 3 : 15)));
      // 선은 화면 점 1개보다 얇게 그릴 수 없어서, 덜 진하게 해서 가늘어 보이게 함
      mat.opacity = hide ? 0 : k * fade * 0.45;
      lines.visible = mat.opacity > 0.01;
      if (v > 0.5) dir.copy(drone.vel).setY(0).normalize();
      else if (!ready) dir.set(0, 0, -1);
      if (!ready) { for (let i = 0; i < N; i++) spawn(i, drone.pos, false); ready = true; }
      const trail = Math.min(3, v * 0.1);      // 꼬리 길이 (빠를수록 길게)
      for (let i = 0; i < N; i++) {
        const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2];
        // 드론 뒤로 많이 지나갔거나 너무 멀면 다시 앞쪽에 뿌림
        const dx = x - drone.pos.x, dz = z - drone.pos.z;
        const along = dx * dir.x + dz * dir.z;
        if (along < -6 || dx * dx + dz * dz > 45 * 45) spawn(i, drone.pos, true);
        const j = i * 6;
        pos[j] = pts[i * 3]; pos[j + 1] = pts[i * 3 + 1]; pos[j + 2] = pts[i * 3 + 2];
        pos[j + 3] = pts[i * 3] - drone.vel.x * trail / Math.max(v, 0.1);
        pos[j + 4] = pts[i * 3 + 1] - drone.vel.y * trail / Math.max(v, 0.1);
        pos[j + 5] = pts[i * 3 + 2] - drone.vel.z * trail / Math.max(v, 0.1);
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
})();

// ---------- 위에서 보기용 방향 화살표 ----------
// 위에서 보면 드론이 작아서, 드론 위에 앞쪽을 가리키는 주황 화살표를 띄움 (이 시점에서만 보임)
const topArrow = (() => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.75); shape.lineTo(0.45, -0.35); shape.lineTo(0, -0.12); shape.lineTo(-0.45, -0.35); shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2); // 바닥과 나란하게, 뾰족한 쪽이 앞(-z)
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#ff8a1f', transparent: true, opacity: 0.75, depthTest: false }));
  m.renderOrder = 10;
  m.visible = false;
  scene.add(m);
  return m;
})();

// ---------- 드론 ----------
const drone = new Drone();
drone.reset();
const hud = new Hud({ drone, world });
let flightTime = 0; // 시동이 켜져 있던 시간 (초)
let telemT = 0;
let hudErrorShown = false;

// ---------- 입력 ----------
// 휴대폰에서 온 마지막 신호
let remote = null;
let remoteAt = 0;
let controllers = 0;
let keyboardMode = params.has('demo'); // 시험용 자동 비행 때는 연결 안내를 숨김
let camIndex = Math.max(0, CAMS.findIndex((c) => c.id === params.get('cam')));

const kb = { keys: new Set(), thr: -1, mode: 'althold', arm: false, hold: false };

const net = connect('screen', {
  onMessage(msg) {
    if (msg.type === 'status') { controllers = msg.controllers; updateConn(); }
    else if (msg.type === 'input') { remote = msg; remoteAt = performance.now(); }
    else if (msg.type === 'button') {
      if (msg.name === 'reset') resetDrone();
      else if (msg.name === 'camera') nextCam();
      else if (msg.name === 'flightmode') notice(MODE_NAMES[msg.value], 4000, MODE_DESC[msg.value]);
      else if (msg.name === 'hold') notice(msg.value ? '높이 고정' : '높이 고정 풀림', 3000, msg.value ? '지금 높이에 떠 있어요. 스로틀 위아래로 높이를 바꿀 수 있어요.' : '스로틀 가운데 = 떠 있음');
      else if (msg.name === 'stickmode') { notice(msg.value === 'mode1' ? '조종 방식: 모드 1' : '조종 방식: 모드 2', 4000, STICK_DESC[msg.value]); updateHelp(); }
    }
  },
  onClose: () => { controllers = 0; updateConn(); },
});

function updateConn() {
  const ok = controllers > 0;
  $('dot').classList.toggle('ok', ok);
  $('connText').textContent = ok ? '휴대폰 조종기 연결됨' : keyboardMode ? '키보드로 조종 중' : '조종기를 기다리는 중';
  $('join').classList.toggle('hidden', ok || keyboardMode);
  updateHelp();
}

function updateHelp() {
  const usingKb = keyboardMode && controllers === 0;
  $('help').innerHTML = usingKb
    ? '<b>스페이스</b> 시동 · <b>W/S</b> 스로틀 · <b>A/D</b> 방향 회전 · <b>방향키</b> 앞뒤/좌우 · <b>M</b> 모드 · <b>H</b> 높이 고정 · <b>C</b> 시점 · <b>R</b> 처음으로'
    : `휴대폰에서 <b>시동</b>을 누르고 ${remote && remote.stickMode === 'mode1' ? '오른쪽' : '왼쪽'} 스틱을 위로 올리면 떠요 · <b>시점</b> 버튼으로 카메라 바꾸기 · <b>리셋</b>으로 처음 자리로`;
}

// QR 코드
async function loadInfo(host) {
  const res = await fetch('/api/info' + (host ? `?host=${encodeURIComponent(host)}` : ''));
  const info = await res.json();
  $('qr').src = info.qr;
  $('url').textContent = info.controllerUrl;
  const others = info.addresses.filter((a) => !info.controllerUrl.includes(a.address));
  $('alt').innerHTML = others.length
    ? '안 되면 다른 주소: ' + others.map((a) => `<a href="#" data-host="${a.address}">${a.address}</a>`).join(', ')
    : '';
  $('alt').querySelectorAll('a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); loadInfo(a.dataset.host); }));
}
loadInfo().catch(() => { $('url').textContent = '서버 주소를 불러오지 못했어요'; });

// 키보드 (휴대폰 없이 PC에서 시험할 때)
window.addEventListener('keydown', (e) => {
  if (!keyboardMode) { keyboardMode = true; updateConn(); }
  const k = e.key.toLowerCase();
  kb.keys.add(k);
  if (e.repeat) return;
  if (k === ' ') {
    if (kb.arm) { kb.arm = false; kb.hold = false; }
    else if (kb.mode === 'althold' || kb.thr <= -0.9) kb.arm = true;
    else notice('스로틀을 끝까지 내려야 시동이 걸려요 (S키)');
    e.preventDefault();
  } else if (k === 'm') {
    const ids = Object.keys(MODE_NAMES);
    kb.mode = ids[(ids.indexOf(kb.mode) + 1) % ids.length];
    if (kb.mode === 'althold') kb.hold = false;
    notice(MODE_NAMES[kb.mode], 4000, MODE_DESC[kb.mode]);
  } else if (k === 'h' && kb.mode !== 'althold' && kb.arm) {
    // H: 높이 고정 켜고 끄기 (풀면 스로틀은 가운데 = 떠 있음)
    kb.hold = !kb.hold;
    kb.thr = 0;
    notice(kb.hold ? '높이 고정' : '높이 고정 풀림', 2500);
  } else if (k === 'c') nextCam();
  else if (k === 'r') { resetDrone(); kb.arm = false; kb.thr = -1; }
  if (k.startsWith('arrow')) e.preventDefault();
});
window.addEventListener('keyup', (e) => kb.keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => kb.keys.clear());

function keyboardInput(dt) {
  const on = (k) => kb.keys.has(k) ? 1 : 0;
  const thrKey = on('w') - on('s');
  let ly;
  if (kb.mode === 'althold' || kb.hold) ly = thrKey;
  else { kb.thr = Math.max(-1, Math.min(1, kb.thr + thrKey * dt * 0.9)); ly = kb.thr; }
  return {
    lx: on('d') - on('a'), ly,
    rx: on('arrowright') - on('arrowleft'), ry: on('arrowup') - on('arrowdown'),
    arm: kb.arm, mode: kb.mode, hold: kb.hold,
  };
}

// ---------- 지금 쓸 입력 정하기 ----------
let failsafe = false;
function currentInput(dt) {
  if (params.has('demo')) return demoInput();
  const now = performance.now();
  if (remote && (controllers > 0 || now - remoteAt < 1000)) {
    const stale = now - remoteAt > 600;
    if (stale && drone.armed) {
      // 신호가 끊기면: 그 자리에 멈춘 뒤 천천히 내려옴 (실제 드론의 안전 기능)
      if (!failsafe) { failsafe = true; notice('조종기 신호가 끊겼어요 · 천천히 내려옵니다'); }
      return { lx: 0, ly: -0.5, rx: 0, ry: 0, arm: true, mode: 'althold' };
    }
    failsafe = false;
    return remote;
  }
  if (keyboardMode) return keyboardInput(dt);
  return { lx: 0, ly: 0, rx: 0, ry: 0, arm: false, mode: 'althold' };
}

// 시험용 자동 비행 (?demo)
let demoT = 0;
function demoInput() {
  const t = demoT;
  return { lx: t > 6 && t < 8 ? 0.4 : 0, ly: t < 2.2 ? 0.8 : 0, rx: 0, ry: t > 3 ? (params.get('demo') === 'fast' ? 1 : 0.35) : 0, arm: true, mode: 'althold' };
}

// ---------- 시동 / 리셋 ----------
let wasArmed = false;
function applyArm(inp) {
  if (inp.arm && !wasArmed) {
    drone.armed = true;
  } else if (!inp.arm && wasArmed) {
    drone.armed = false;
  }
  wasArmed = inp.arm;
  // 땅에 내려앉은 채로 신호가 끊긴 상태면 시동 끄기
  if (failsafe && drone.onGround && drone.armed && drone.thrust < 1) {
    drone.armed = false;
    net.send({ type: 'disarm', reason: '안전하게 내려왔어요' });
  }
}

function resetDrone() {
  drone.reset();
  camYaw = null;
  flightTime = 0;
  wasArmed = false;
  net.send({ type: 'disarm', reason: '처음 자리로 돌아왔어요' });
  camSmooth.ready = false;
}

function nextCam() {
  camIndex = (camIndex + 1) % CAMS.length;
  camSmooth.ready = false;
  notice(CAMS[camIndex].name);
}

// ---------- 알림 ----------
let noticeTimer;
function notice(text, ms = 1600, sub = '') {
  const el = $('notice');
  el.textContent = text;
  if (sub) {
    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = sub;
    el.appendChild(s);
  }
  el.classList.add('show');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- 카메라 ----------
const camSmooth = { ready: false, h: 0, off: new THREE.Vector3() };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

// ---------- 속도감 ----------
// 빨리 날수록 화면이 넓어짐 (시야각)
let fovNow = 70;
function speedK() { return Math.min(1, drone.vel.length() / 18); } // 0(정지) ~ 1(시속 65km 이상)
function setFov(target, dt) {
  fovNow += (target - fovNow) * (1 - Math.exp(-dt * 3));
  camera.fov = fovNow;
}

// 카메라가 바라보는 방향만 부드럽게 따라 돌게 (빙글 돌 때 어지럽지 않게)
function smoothHeading(h, dt, rate) {
  if (!camSmooth.ready) camSmooth.h = h;
  let d = h - camSmooth.h;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  camSmooth.h += d * (1 - Math.exp(-dt * rate));
  return camSmooth.h;
}
// 드론 기준으로 카메라를 둘 자리(offset)를 부드럽게 옮김.
// 드론 위치는 그대로 따라가니까, 아무리 빨리 날아도 카메라가 뒤처져서 놓치지 않음
function placeAt(offset, dt, rate) {
  if (!camSmooth.ready) camSmooth.off.copy(offset);
  camSmooth.off.lerp(offset, 1 - Math.exp(-dt * rate));
  camera.position.copy(drone.pos).add(camSmooth.off);
  if (camera.position.y < 0.3) camera.position.y = 0.3; // 땅 밑으로 안 들어가게
}
// 앞(-z)·오른쪽 방향 (위에서 봤을 때)
const fwdOf = (h, out) => out.set(-Math.sin(h), 0, -Math.cos(h));
const rightOf = (h, out) => out.set(Math.cos(h), 0, -Math.sin(h));

// ---------- 카메라가 따라갈 드론 방향 ----------
// 드론 앞쪽만 보고 방향을 정하면, 앞뒤로 한 바퀴 구를 때 중간에 앞쪽이 뒤집혀서
// 카메라가 반 바퀴 휙 돌아가 버림. 그래서 방향을 두 가지로 구해서(앞쪽 기준 / 오른쪽 기준)
// 직전 방향과 이어지는 쪽을 고름 → 구르기(앞뒤·옆)는 무시하고 실제로 돌린 방향만 따라감
let camYaw = null;
const _fv = new THREE.Vector3(), _rv = new THREE.Vector3();
function stableYaw() {
  _fv.set(0, 0, -1).applyQuaternion(drone.quat);
  _rv.set(1, 0, 0).applyQuaternion(drone.quat);
  const cands = [];
  // 앞쪽이 거의 수직이 아닐 때만 믿을 수 있음 (옆으로 구를 때 쓸모 있음)
  if (Math.abs(_fv.y) < 0.95) cands.push(Math.atan2(-_fv.x, -_fv.z));
  // 오른쪽이 거의 수직이 아닐 때만 믿을 수 있음 (앞뒤로 구를 때 쓸모 있음)
  if (Math.abs(_rv.y) < 0.95) cands.push(Math.atan2(-_rv.z, _rv.x));
  if (camYaw === null) { camYaw = cands.length ? cands[0] : 0; return camYaw; }
  let best = null, bestD = Infinity;
  for (const c of cands) {
    const d = Math.abs(Math.atan2(Math.sin(c - camYaw), Math.cos(c - camYaw)));
    if (d < bestD) { bestD = d; best = c; }
  }
  // 둘 다 크게 어긋나면(구르는 중 잠깐) 이전 방향 유지
  if (best !== null && bestD < 1.2) camYaw = best;
  return camYaw;
}

function updateCamera(dt, mode) {
  const cam = CAMS[camIndex].id;
  const h = stableYaw(); // 구르기는 무시한 드론 방향
  const k = speedK();
  camera.up.copy(UP);

  if (cam === 'chase') {
    // 1. 뒤에서 따라가기: 드론 뒤 위쪽. 방향을 돌 때만 부드럽게 늦게 돌아옴
    const hs = smoothHeading(h, dt, 4);
    const back = 2.5 + k * 1.3;   // 빠를수록 살짝 밀려남 (놓치지 않을 만큼만)
    fwdOf(hs, _a).multiplyScalar(-back);
    _a.y = 0.8;
    placeAt(_a, dt, 6);
    // 날아가는 쪽을 살짝 앞서 봄 (드론이 화면 가운데 근처에 있게)
    _b.copy(drone.vel).multiplyScalar(0.12).clampLength(0, 2).add(drone.pos);
    _b.y += 0.3;
    camera.lookAt(_b);
    setFov(70 + k * 26, dt);
  } else if (cam === 'locked') {
    // 2. 뒤에 고정: 드론 바로 뒤에 딱 붙어 있음 → 드론이 항상 화면 같은 자리에
    fwdOf(h, _a).multiplyScalar(-2.0);
    _a.y = 0.6;
    camera.position.copy(drone.pos).add(_a);
    if (camera.position.y < 0.3) camera.position.y = 0.3;
    fwdOf(h, _b).multiplyScalar(10).add(drone.pos);
    _b.y = drone.pos.y + 0.2;
    camera.lookAt(_b);
    setFov(72 + k * 24, dt);
  } else if (cam === 'fpv') {
    // 3. 드론 카메라
    camera.position.copy(drone.pos);
    if (mode === 'althold') {
      // 촬영 드론: 짐벌이 흔들림을 잡아줘서 수평이 유지됨
      _e.set(-8 * Math.PI / 180, h, 0, 'YXZ');
      _q.setFromEuler(_e);
      camera.quaternion.slerp(_q, camSmooth.ready ? 1 - Math.exp(-dt * 10) : 1);
      setFov(75 + k * 12, dt);
    } else {
      // FPV: 카메라가 몸체에 고정 (아크로는 위로 25도 들려 있음)
      const up = mode === 'acro' ? 25 : 8;
      _q.setFromAxisAngle(_a.set(1, 0, 0), up * Math.PI / 180);
      camera.quaternion.copy(drone.quat).multiply(_q);
      setFov(100 + k * 12, dt);
    }
    _a.set(0, 0.03, -0.13).applyQuaternion(drone.quat);
    camera.position.add(_a);
  } else if (cam === 'top') {
    // 4. 위에서 보기: 드론 앞쪽이 항상 화면 위쪽. 빠를수록 조금 더 높이
    const hs = smoothHeading(h, dt, 3);
    _a.set(0, 9 + k * 7, 0);
    placeAt(_a, dt, 3);
    fwdOf(hs, camera.up);
    camera.lookAt(drone.pos);
    setFov(55, dt);
  } else {
    // 5. 옆에서 보기: 드론 오른쪽에서 나란히 따라감
    const hs = smoothHeading(h, dt, 2.5);
    rightOf(hs, _a).multiplyScalar(3.4 + k * 1.2);
    fwdOf(hs, _b).multiplyScalar(-0.8);
    _a.add(_b);
    _a.y = 0.6;
    placeAt(_a, dt, 5);
    _b.copy(drone.pos); _b.y += 0.1;
    camera.lookAt(_b);
    setFov(60 + k * 22, dt);
  }
  camSmooth.ready = true;
  camera.updateProjectionMatrix();
}

// ---------- 화면 정보 ----------
let hudT = 1; // 처음 한 번은 바로 그리기
function updateHud(inp) {
  $('mode').textContent = (MODE_NAMES[inp.mode] || inp.mode) + (inp.hold && inp.mode !== 'althold' ? ' · 높이 고정' : '');
  const armEl = $('arm');
  armEl.textContent = drone.armed ? '시동 켜짐' : '시동 꺼짐';
  armEl.className = 'chip ' + (drone.armed ? 'armed' : 'off');
  // 도움말은 시동이 꺼져 있을 때만
  $('help').classList.toggle('hide', drone.armed);
}

function drawStick(c, x, y) {
  const g = c.getContext('2d');
  const S = c.width, m = 16, R = (S - m * 2) / 2, cx = S / 2, cy = S / 2;
  g.clearRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 3;
  g.strokeRect(m, m, R * 2, R * 2);
  g.beginPath(); g.moveTo(m, cy); g.lineTo(S - m, cy); g.moveTo(cx, m); g.lineTo(cx, S - m); g.stroke();
  g.fillStyle = '#3ddc97';
  g.beginPath(); g.arc(cx + x * R, cy - y * R, 14, 0, Math.PI * 2); g.fill();
}

// ---------- 착지 충격 → 휴대폰 진동 ----------
function handleEvents() {
  for (const ev of drone.events) {
    if (ev.type === 'touchdown') {
      if (ev.speed > 3) { notice('쿵! 너무 세게 내려앉았어요'); net.send({ type: 'haptic', ms: 120 }); }
      else if (ev.speed > 1.2) net.send({ type: 'haptic', ms: 40 });
    }
  }
  drone.events.length = 0;
}

// ---------- 시험용: 몇 초 미리 날려두기 (?sim=초) ----------
if (params.has('sim')) {
  const secs = Number(params.get('sim')) || 5;
  drone.armed = true;
  for (let t = 0; t < secs; t += 1 / 60) {
    demoT = t;
    drone.update(1 / 60, demoInput());
  }
  wasArmed = true;
}

// ---------- 매 프레임 ----------
let last = performance.now();
function frame(now) {
  // 첫 장면에서 시간이 거꾸로(음수) 잡히는 경우가 있어서 0 아래로는 안 내려가게
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  demoT += dt;

  const inp = currentInput(dt);
  applyArm(inp);
  drone.update(dt, inp);
  handleEvents();
  if (drone.armed) flightTime += dt;
  // 휴대폰 조종기 위쪽에 높이·속도를 보여주도록 0.5초마다 보냄
  telemT += dt;
  if (telemT > 0.5) {
    telemT = 0;
    net.send({ type: 'telemetry', alt: +(drone.pos.y - drone.p.footHeight).toFixed(1), spd: Math.round(Math.hypot(drone.vel.x, drone.vel.z) * 3.6) });
  }

  model.root.position.copy(drone.pos);
  model.root.quaternion.copy(drone.quat);
  model.animate(dt, drone.thrust / drone.maxThrust, drone.armed);
  // 드론 카메라 시점에서는 내 드론 몸체가 화면을 가리지 않게 숨김
  model.root.visible = CAMS[camIndex].id !== 'fpv';
  topArrow.visible = CAMS[camIndex].id === 'top';
  streaks.update(dt, CAMS[camIndex].id === 'top');
  // 빠를수록 화면 가장자리를 살짝 어둡게 (앞으로 빨려 들어가는 느낌)
  speedFx.style.opacity = (THREE.MathUtils.smoothstep(drone.vel.length(), 18, 21) * streaks.fade * 0.9).toFixed(3);
  if (topArrow.visible) {
    topArrow.position.copy(drone.pos); topArrow.position.y += 0.4;
    topArrow.rotation.y = camYaw ?? drone.heading();
  }

  updateCamera(dt, inp.mode);
  world.follow(drone.pos);
  renderer.render(scene, camera);
  // 비행 정보 화면에서 오류가 나도 비행은 멈추지 않게
  try { hud.update(dt, { inp, camName: CAMS[camIndex].name, flightTime }); }
  catch (err) { if (!hudErrorShown) { hudErrorShown = true; console.error('비행 정보 화면 오류', err); } }

  hudT += dt;
  if (hudT > 0.1) {
    hudT = 0;
    updateHud(inp);
    // 휴대폰에서 실제로 손가락이 있는 자리 그대로 보여줌 (모드 1은 스로틀이 오른쪽)
    const m1 = inp.stickMode === 'mode1';
    drawStick($('stickL').firstElementChild, inp.lx, m1 ? inp.ry : inp.ly);
    drawStick($('stickR').firstElementChild, inp.rx, m1 ? inp.ly : inp.ry);
  }
  requestAnimationFrame(frame);
}
updateConn();
requestAnimationFrame(frame);
