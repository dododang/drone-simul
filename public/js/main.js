// PC 화면: 3D 세상에서 드론을 날리고, 휴대폰 조종기 신호를 받아요.
import * as THREE from 'three';
import { connect } from './connection.js';
import { Drone } from './sim/physics.js';
import { buildWorld } from './sim/world.js';
import { buildDroneModel } from './sim/drone-model.js';

const $ = (id) => document.getElementById(id);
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
  { id: 'fpv', name: '드론 카메라' },
  { id: 'pilot', name: '조종사 눈높이' },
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

// ---------- 드론 ----------
const drone = new Drone();
drone.reset();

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
  return { lx: t > 6 && t < 8 ? 0.4 : 0, ly: t < 2.2 ? 0.8 : 0, rx: 0, ry: t > 3 ? 0.35 : 0, arm: true, mode: 'althold' };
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
const camSmooth = { ready: false, pos: new THREE.Vector3(), look: new THREE.Vector3() };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const PILOT_POS = new THREE.Vector3(0, 1.7, 7);

// ---------- 속도감 ----------
// 빨리 날수록: 화면이 넓어지고(시야각), 카메라가 살짝 뒤처짐
let fovNow = 70;
function speedFeel(dt) {
  const v = drone.vel.length();
  const k = Math.min(1, v / 18);           // 0(정지) ~ 1(시속 65km 이상)
  return { v, k };
}
function setFov(target, dt) {
  fovNow += (target - fovNow) * (1 - Math.exp(-dt * 3));
  camera.fov = fovNow;
}
function updateCamera(dt, mode) {
  const cam = CAMS[camIndex].id;
  const h = drone.heading();
  const { k } = speedFeel(dt);
  if (cam === 'chase') {
    // 드론 뒤 위쪽에서 부드럽게 따라감. 빠를수록 조금 더 뒤로, 조금 더 늦게 따라옴
    const back = 3.2 + k * 1.4, up = 1.1 - k * 0.3;
    _a.set(Math.sin(h) * back, up, Math.cos(h) * back).add(drone.pos);
    if (_a.y < 0.4) _a.y = 0.4;
    _b.copy(drone.pos); _b.y += 0.25;
    if (!camSmooth.ready) { camSmooth.pos.copy(_a); camSmooth.look.copy(_b); camSmooth.ready = true; }
    camSmooth.pos.lerp(_a, 1 - Math.exp(-dt * (5 - k * 1.5)));
    camSmooth.look.lerp(_b, 1 - Math.exp(-dt * 12));
    camera.position.copy(camSmooth.pos);
    camera.lookAt(camSmooth.look);
    setFov(70 + k * 20, dt);
  } else if (cam === 'fpv') {
    camera.position.copy(drone.pos);
    if (mode === 'althold') {
      // 촬영 드론: 짐벌이 흔들림을 잡아줘서 수평이 유지됨
      _e.set(-8 * Math.PI / 180, h, 0, 'YXZ');
      _q.setFromEuler(_e);
      camera.quaternion.slerp(_q, camSmooth.ready ? 1 - Math.exp(-dt * 10) : 1);
      camSmooth.ready = true;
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
  } else {
    // 조종사가 이착륙장 뒤에 서서 드론을 올려다보는 시점
    camera.position.copy(PILOT_POS);
    _b.copy(drone.pos);
    if (!camSmooth.ready) { camSmooth.look.copy(_b); camSmooth.ready = true; }
    camSmooth.look.lerp(_b, 1 - Math.exp(-dt * 8));
    camera.lookAt(camSmooth.look);
    // 멀어지면 조금 확대 (사람 눈이 멀리 집중하듯)
    const d = PILOT_POS.distanceTo(drone.pos);
    camera.fov = fovNow = THREE.MathUtils.clamp(70 - (d - 10) * 0.5, 30, 70);
  }
  camera.updateProjectionMatrix();
}

// ---------- 화면 정보 ----------
let hudT = 0;
function updateHud(inp) {
  $('mode').textContent = (MODE_NAMES[inp.mode] || inp.mode) + (inp.hold && inp.mode !== 'althold' ? ' · 높이 고정' : '');
  const armEl = $('arm');
  armEl.textContent = drone.armed ? '시동 켜짐' : '시동 꺼짐';
  armEl.className = 'chip ' + (drone.armed ? 'armed' : 'off');
  $('altv').textContent = (drone.pos.y - drone.p.footHeight).toFixed(1) + ' m';
  $('spd').textContent = Math.round(Math.hypot(drone.vel.x, drone.vel.z) * 3.6) + ' km/h';
  const vs = drone.vel.y;
  $('vs').textContent = (vs >= 0 ? '+' : '') + vs.toFixed(1) + ' m/s';
  $('dist').textContent = Math.round(Math.hypot(drone.pos.x, drone.pos.z)) + ' m';
  $('cam').textContent = CAMS[camIndex].name;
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
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  demoT += dt;

  const inp = currentInput(dt);
  applyArm(inp);
  drone.update(dt, inp);
  handleEvents();

  model.root.position.copy(drone.pos);
  model.root.quaternion.copy(drone.quat);
  model.animate(dt, drone.thrust / drone.maxThrust, drone.armed);
  // 드론 카메라 시점에서는 내 드론 몸체가 화면을 가리지 않게 숨김
  model.root.visible = CAMS[camIndex].id !== 'fpv';

  updateCamera(dt, inp.mode);
  world.follow(drone.pos);
  renderer.render(scene, camera);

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
