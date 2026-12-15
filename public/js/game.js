// 게임 화면: 3D 세상에서 드론을 날려요. 조종은 휴대폰 · 키보드 · 게임패드
// 홈 화면에서 고른 맵·드론·설정(settings.js)을 읽어서 씀
import * as THREE from 'three';
import { loadSettings, saveSettings, QUALITY } from './settings.js';
import { DRONES } from './drones.js';
import { createDroneAudio } from './audio.js';
import { connect } from './connection.js';
import { Drone } from './sim/physics.js';
import { buildWorld } from './sim/world.js';
import { loadCity } from './sim/world-city.js';
import { loadGoogleCity, CITIES } from './sim/world-google.js';
import { loadVworld, VW_MAPS } from './sim/world-vworld.js';
import { buildDroneModel } from './sim/drone-model.js';
import { Hud } from './hud.js';

const $ = (id) => document.getElementById(id);
const SET = loadSettings();
const Q = QUALITY[SET.quality] || QUALITY.normal;
const droneId = DRONES[new URLSearchParams(location.search).get('drone')] ? new URLSearchParams(location.search).get('drone') : (DRONES[SET.drone] ? SET.drone : 'sky');
const PRESET = DRONES[droneId];
// 드론 크기에 맞춰 카메라 거리를 늘리고 줄임 (스카이캠 1.1m 기준)
const CS = Math.min(1.45, Math.max(0.55, PRESET.size / 1.1));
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
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); // alpha: 브이월드 맵은 아래에 깔린 지도가 비쳐 보여야 함
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.pixelRatio));
renderer.shadowMap.enabled = Q.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.03, 2000);
// ---------- 맵 고르기 ----------
// 주소 끝 ?map=smusat 또는 휴대폰에서 고른 맵 (마지막으로 고른 맵을 기억)
const MAPS = { field: '잔디밭', city: '가상 도시', smusat: '상명대 (위성)', smuvw: VW_MAPS.smuvw.name, tokyo: CITIES.tokyo.name, nyc: CITIES.nyc.name, sf: CITIES.sf.name };
const mapId = MAPS[params.get('map')] ? params.get('map') : (MAPS[SET.map] ? SET.map : 'field');
// 맵 바꾸기 (휴대폰 맵 버튼, N키): 고른 맵을 저장하고 다시 엶
function switchMap(id) {
  if (!MAPS[id] || id === mapId) return;
  SET.map = id;
  saveSettings(SET);
  const q = new URLSearchParams(location.search);
  q.set('map', id);
  q.set('play', '1');
  location.search = q.toString();
}
// ---------- 로딩창 ----------
// 맵을 여는 동안 화면 전체를 덮고 단계별 진행 상황을 보여줌
const loading = (() => {
  const el = $('loading');
  let items = [];
  const t0 = performance.now();
  return {
    setup(name, place, steps, tip) {
      $('ldName').textContent = name;
      $('ldPlace').textContent = place || '';
      $('ldTip').textContent = tip || '';
      $('ldSteps').innerHTML = '';
      items = steps.map((s) => {
        const li = document.createElement('li');
        li.innerHTML = `<span></span><span class="n"></span>`;
        li.firstChild.textContent = s;
        $('ldSteps').appendChild(li);
        return li;
      });
    },
    // i번째 단계 진행 중 (앞 단계는 끝남), n = 옆에 보일 숫자
    step(i, n = '') {
      items.forEach((li, k) => { li.className = k < i ? 'ok' : k === i ? 'now' : ''; if (k === i) li.lastChild.textContent = n; });
    },
    bar(p) { $('ldBar').style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'; },
    get seconds() { return Math.round((performance.now() - t0) / 1000); },
    done() {
      items.forEach((li) => { li.className = 'ok'; });
      this.bar(1);
      el.classList.add('done');
      setTimeout(() => { el.style.display = 'none'; }, 600);
    },
    fail(msg) { el.classList.add('failed'); $('ldErr').textContent = msg; },
  };
})();
$('ldRetry').addEventListener('click', () => location.reload());
$('ldField').addEventListener('click', () => {
  if (mapError) loading.done(); // 이미 잔디밭으로 열려 있음
  else switchMap('field');
});
{
  const g = CITIES[mapId];
  if (VW_MAPS[mapId]) loading.setup(MAPS[mapId], VW_MAPS[mapId].place, ['브이월드 3D 지도 열기', '지형·건물 받기', '출발 자리 땅 찾기'],
    '국토교통부 브이월드의 실제 사진으로 만든 3D 지도예요.');
  else if (g) loading.setup(MAPS[mapId], g.place, ['구글 지도에 연결', '지도 조각 받기', '출발 자리 땅 찾기'],
    '구글 실사 3D는 비행기에서 찍은 사진으로 만들어서, 30m 넘게 올라가야 제일 진짜 같아요.');
  else if (mapId === 'field') loading.setup(MAPS[mapId], '', ['3D 세상 만들기']);
  else if (mapId === 'city') loading.setup(MAPS[mapId], '중앙공원', ['맵 파일 받기', '도시 만들기'],
    '직접 설계한 5km × 5km 가상 도시예요. 도심 빌딩숲, 빌라촌, 아파트 단지, 강과 산이 있어요.');
  else if (mapId === 'smusat') loading.setup(MAPS[mapId], '상명대 테니스장', ['맵 파일 받기', '위성사진 받기', '건물 만들기'],
    '건물 모양·층수는 국토교통부 건물 자료, 땅과 옥상은 브이월드 위성사진이에요.');
  else loading.setup(MAPS[mapId], '', ['맵 파일 받기', '지형·건물 만들기']);
  loading.step(0);
  loading.bar(0.05);
}

let world;
let mapError = null; // 맵을 못 불러오면 잔디밭으로 열고 이유를 보여줌
try {
  if (mapId === 'field') world = buildWorld(scene, { quality: Q.quality });
  else if (CITIES[mapId]) world = await loadGoogleCity(scene, mapId, { renderer, camera });
  else if (VW_MAPS[mapId]) world = await loadVworld(scene, mapId, { renderer, camera });
  else world = await loadCity(scene, mapId, {
    renderer,
    quality: Q.quality,
    // 위성사진 조각을 받는 만큼 로딩창 채우기
    onProgress: (done, total) => { loading.step(1, `${done}/${total}`); loading.bar(0.1 + 0.8 * done / total); if (done === total) loading.step(2); },
  });
} catch (err) {
  console.error('맵을 불러오지 못했어요', err);
  mapError = err.message || String(err);
  world = buildWorld(scene, { quality: Q.quality });
}
$('mapname').textContent = world.name || (mapError ? MAPS.field : MAPS[mapId]);
if (world.attribution) $('attrib').textContent = world.attribution;
if (world.viewFar) { camera.far = world.viewFar; camera.updateProjectionMatrix(); }
const model = buildDroneModel(renderer, droneId);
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
const drone = new Drone({ ...PRESET.physics, footHeight: model.footHeight });
drone.groundAt = world.groundAt;                       // 언덕 땅 높이
drone.spawn.set(world.spawn.x, world.spawn.y, world.spawn.z);
drone.spawnHeading = world.spawnHeading || 0;
drone.reset();
window.__sim = { world, drone, camera, renderer }; // 점검용 (브라우저 콘솔에서 볼 수 있게)
// 구글 실사 맵: 출발 자리의 땅이 받아질 때까지 기다렸다가 그 위에 내려놓음
if (mapError) {
  loading.fail('맵을 열지 못했어요. ' + mapError);
  $('ldField').textContent = '잔디밭에서 계속하기';
} else if (world.whenReady) {
  // 진행 상황을 로딩창에 보여줌
  const tick = setInterval(() => {
    const p = world.progress();
    loading.step(p.stage, p.stage === 0 ? loading.seconds + '초' : p.label);
    loading.bar(p.frac);
  }, 200);
  world.whenReady.then((sp) => {
    clearInterval(tick);
    drone.spawn.set(sp.x, sp.y, sp.z);
    drone.reset();
    camSmooth.ready = false;
    if (params.has('alt')) { drone.pos.y += Number(params.get('alt')) || 50; drone.onGround = false; }
    loading.done();
    notice(world.name, 4000, world.place);
  }).catch((err) => {
    clearInterval(tick);
    console.error(err);
    loading.fail(err.message);
  });
} else {
  loading.done();
}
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
let camIndex = Math.max(0, CAMS.findIndex((c) => c.id === (params.get('cam') || SET.camera)));

const kb = { keys: new Set(), thr: -1, mode: SET.flightMode, arm: false, hold: false };
if (SET.device === 'keyboard') keyboardMode = true;

// ?nonet : 시험용 화면은 서버에 안 붙음 (실제 조종 중인 휴대폰 신호가 섞이지 않게)
const net = params.has('nonet') ? { send() { return false; }, get connected() { return false; }, close() {} } : connect('screen', {
  onMessage(msg) {
    if (msg.type === 'status') {
      // 휴대폰이 새로 붙으면 홈에서 고른 비행 모드·조종 방식을 알려줌
      if (msg.controllers > controllers) net.send({ type: 'config', flightMode: SET.flightMode, stickMode: SET.stickMode });
      controllers = msg.controllers; updateConn();
    }
    else if (msg.type === 'input') { remote = msg; remoteAt = performance.now(); }
    else if (msg.type === 'button') {
      if (msg.name === 'reset') resetDrone();
      else if (msg.name === 'camera') nextCam();
      else if (msg.name === 'map') switchMap(msg.value);
      else if (msg.name === 'flightmode') notice(MODE_NAMES[msg.value], 4000, MODE_DESC[msg.value]);
      else if (msg.name === 'hold') notice(msg.value ? '높이 고정' : '높이 고정 풀림', 3000, msg.value ? '지금 높이에 떠 있어요. 스로틀 위아래로 높이를 바꿀 수 있어요.' : '스로틀 가운데 = 떠 있음');
      else if (msg.name === 'stickmode') { notice(msg.value === 'mode1' ? '조종 방식: 모드 2' : '조종 방식: 모드 1', 4000, STICK_DESC[msg.value]); updateHelp(); }
    }
  },
  onClose: () => { controllers = 0; updateConn(); },
});

function updateConn() {
  const ok = controllers > 0;
  $('dot').classList.toggle('ok', ok);
  $('connText').textContent = ok ? '휴대폰 조종기 연결됨' : keyboardMode ? '키보드로 조종 중' : '조종기를 기다리는 중';
  $('join').classList.toggle('hidden', ok || keyboardMode || gamepadOn || SET.device !== 'phone');
  updateHelp();
}

function updateHelp() {
  const usingKb = keyboardMode && controllers === 0;
  $('help').innerHTML = usingKb
    ? '<b>스페이스</b> 시동 · <b>W/S</b> 스로틀 · <b>A/D</b> 방향 회전 · <b>방향키</b> 앞뒤/좌우 · <b>M</b> 모드 · <b>H</b> 높이 고정 · <b>C</b> 시점 · <b>N</b> 맵 · <b>R</b> 처음으로'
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
  if (k === 'escape') { togglePause(); return; }
  if (paused) return;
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
  } else if (k === 'n') {
    // N: 다음 맵
    const ids = Object.keys(MAPS);
    switchMap(ids[(ids.indexOf(mapId) + 1) % ids.length]);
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
// 게임패드 (엑스박스·플스 패드 등, 표준 배치)
//   모드 1(mode2): 왼쪽 스틱 = 방향 회전·높이, 오른쪽 스틱 = 좌우·앞뒤 (모드 2(mode1)는 높이↔앞뒤 바뀜)
//   A(×) 시동, Y(△) 시점, X(□) 비행 모드, B(○) 높이 고정, LB 처음 자리로, START 메뉴
let gamepadOn = false;
const pad = { arm: false, mode: SET.flightMode, hold: false, prev: [] };
function gamepadInput() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = [...pads].find((g) => g && g.connected);
  if (!gp) { if (gamepadOn) { gamepadOn = false; updateConn(); } return null; }
  if (!gamepadOn) { gamepadOn = true; notice('게임패드 연결됨', 3000, gp.id.split('(')[0].trim()); updateConn(); }
  const dz = (v) => (Math.abs(v) < 0.08 ? 0 : (v - Math.sign(v) * 0.08) / 0.92);
  const ax = gp.axes.map(dz);
  const pressed = (i) => gp.buttons[i] && gp.buttons[i].pressed;
  const tap = (i) => pressed(i) && !pad.prev[i];
  let ly = -(ax[1] || 0), ry = -(ax[3] || 0);
  if (SET.stickMode === 'mode1') [ly, ry] = [ry, ly];
  if (tap(0)) {
    if (pad.arm) { pad.arm = false; pad.hold = false; }
    else if (pad.mode === 'althold' || ly < -0.8) pad.arm = true;
    else notice('스로틀 스틱을 끝까지 내려야 시동이 걸려요');
  }
  if (tap(3)) nextCam();
  if (tap(2)) {
    const ids = Object.keys(MODE_NAMES);
    pad.mode = ids[(ids.indexOf(pad.mode) + 1) % ids.length];
    if (pad.mode === 'althold') pad.hold = false;
    notice(MODE_NAMES[pad.mode], 4000, MODE_DESC[pad.mode]);
  }
  if (tap(1) && pad.mode !== 'althold' && pad.arm) { pad.hold = !pad.hold; notice(pad.hold ? '높이 고정' : '높이 고정 풀림', 2500); }
  if (tap(4)) { resetDrone(); pad.arm = false; }
  if (tap(9)) togglePause();
  pad.prev = gp.buttons.map((b) => b.pressed);
  const moved = ax.some((v) => v !== 0) || gp.buttons.some((b) => b.pressed);
  if (!moved && !pad.arm) return null; // 패드를 안 만지고 있으면 다른 조종 장치에 양보
  return { lx: ax[0] || 0, ly, rx: ax[2] || 0, ry, arm: pad.arm, mode: pad.mode, hold: pad.hold, stickMode: SET.stickMode };
}

// 조종 감도: 가운데를 부드럽게(expo) 한 뒤 세기(sens)를 곱함. 높이(스로틀)는 그대로
const shapeAxis = (v) => {
  const e = SET.expo;
  const x = v * (1 - e) + v * v * v * e;
  return Math.max(-1, Math.min(1, x * SET.sens));
};
function shaped(inp) {
  return { ...inp, lx: shapeAxis(inp.lx), rx: shapeAxis(inp.rx), ry: shapeAxis(inp.ry) };
}
function currentInput(dt) {
  if (paused) return { lx: 0, ly: 0, rx: 0, ry: 0, arm: drone.armed, mode: 'althold' };
  return shaped(rawInput(dt));
}
function rawInput(dt) {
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
  const g = gamepadInput();
  if (g) return g;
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
  keepAboveGround(0.4);
}
// 카메라가 땅(언덕) 밑으로 안 들어가게
function keepAboveGround(margin) {
  const g = world.groundAt(camera.position.x, camera.position.z) + margin;
  if (camera.position.y < g) camera.position.y = g;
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
    const back = (4.0 + k * 2.0) * CS;   // 빠를수록 살짝 밀려남 (놓치지 않을 만큼만)
    fwdOf(hs, _a).multiplyScalar(-back);
    _a.y = 1.3 * CS;
    placeAt(_a, dt, 6);
    // 날아가는 쪽을 살짝 앞서 봄 (드론이 화면 가운데 근처에 있게)
    _b.copy(drone.vel).multiplyScalar(0.12).clampLength(0, 2).add(drone.pos);
    _b.y += 0.45 * CS;
    camera.lookAt(_b);
    setFov(70 + k * 26, dt);
  } else if (cam === 'locked') {
    // 2. 뒤에 고정: 드론 바로 뒤에 딱 붙어 있음 → 드론이 항상 화면 같은 자리에
    fwdOf(h, _a).multiplyScalar(-3.2 * CS);
    _a.y = 0.95 * CS;
    camera.position.copy(drone.pos).add(_a);
    keepAboveGround(0.4);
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
    _a.copy(model.fpvOffset).applyQuaternion(drone.quat); // 드론 카메라 자리 (프로펠러가 안 보이게)
    camera.position.add(_a);
  } else if (cam === 'top') {
    // 4. 위에서 보기: 드론 앞쪽이 항상 화면 위쪽. 빠를수록 조금 더 높이
    const hs = smoothHeading(h, dt, 3);
    _a.set(0, (13 + k * 9) * CS, 0);
    placeAt(_a, dt, 3);
    fwdOf(hs, camera.up);
    camera.lookAt(drone.pos);
    setFov(55, dt);
  } else {
    // 5. 옆에서 보기: 드론 오른쪽에서 나란히 따라감
    const hs = smoothHeading(h, dt, 2.5);
    rightOf(hs, _a).multiplyScalar((5.2 + k * 1.8) * CS);
    fwdOf(hs, _b).multiplyScalar(-1.2 * CS);
    _a.add(_b);
    _a.y = 0.9 * CS;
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
// 1초에 몇 장 그리는지 (0.5초마다 다시 셈)
const fpsMeter = { frames: 0, t: 0 };
function updateFps(dt) {
  fpsMeter.frames++;
  fpsMeter.t += dt;
  if (fpsMeter.t < 0.5) return;
  const fps = Math.round(fpsMeter.frames / fpsMeter.t);
  fpsMeter.frames = 0; fpsMeter.t = 0;
  const el = $('fps');
  el.textContent = fps;
  el.className = 'v ' + (fps >= 50 ? 'good' : fps >= 30 ? 'mid' : 'bad');
}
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
    } else if (ev.type === 'wall' && ev.speed > 1) {
      if (ev.speed > 4) notice('쾅! 건물에 부딪혔어요');
      net.send({ type: 'haptic', ms: ev.speed > 4 ? 150 : 50 });
    }
  }
  drone.events.length = 0;
}

// ---------- 시험용: 몇 초 미리 날려두기 (?sim=초) ----------
// ?alt=높이 : 그 높이에서 시작 (동네를 내려다보며 확인할 때)
if (params.has('alt')) { drone.pos.y += Number(params.get('alt')) || 50; drone.onGround = false; }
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
const _prevPos = new THREE.Vector3();
let attribT = 0;
let last = performance.now();
function frame(now) {
  // 첫 장면에서 시간이 거꾸로(음수) 잡히는 경우가 있어서 0 아래로는 안 내려가게
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  updateFps(Math.max(0, (now - last) / 1000)); // FPS는 실제 걸린 시간으로 (위의 dt는 0.1초에서 잘림)
  last = now;
  demoT += dt;

  const inp = currentInput(dt);
  applyArm(inp);
  // 실사 맵이 아직 준비 중이면 드론은 출발 자리 위에 띄워 둠 (땅 높이를 모르니까)
  if (world.ready === false) {
    drone.pos.set(drone.spawn.x, world.hoverY, drone.spawn.z);
    drone.vel.set(0, 0, 0);
  } else if (paused) {
    // 멈춤: 드론도 그 자리에 멈춤
  } else {
    _prevPos.copy(drone.pos);
    drone.update(dt, inp);
    // 건물 벽에 부딪히기 (실사 맵)
    const hit = world.collide && world.collide(_prevPos, drone);
    if (hit) drone.events.push({ type: 'wall', speed: hit.speed });
  }
  handleEvents();
  if (drone.armed) flightTime += dt;
  // 휴대폰 조종기 위쪽에 높이·속도를 보여주도록 0.5초마다 보냄
  telemT += dt;
  if (telemT > 0.5) {
    telemT = 0;
    net.send({ type: 'telemetry', map: mapId, loading: world.ready === false, alt: +(drone.pos.y - drone.p.footHeight - drone.spawn.y).toFixed(1), spd: Math.round(Math.hypot(drone.vel.x, drone.vel.z) * 3.6) });
  }

  model.root.position.copy(drone.pos);
  model.root.quaternion.copy(drone.quat);
  model.animate(paused ? 0 : dt, drone.thrust / drone.maxThrust, drone.armed);
  sound.update(paused ? 0 : drone.thrust / drone.maxThrust, drone.armed && !paused, drone.vel.length());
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
  if (world.clipCamera && CAMS[camIndex].id !== 'fpv') world.clipCamera(drone.pos, camera.position);
  world.follow(drone.pos);
  if (world.update) world.update(camera, drone.pos);
  // 실사 맵: 이륙 전에는 다시 잰 출발 자리 높이를 따라감 (높이 표시가 0에서 시작하게)
  if (world.markTakeoff && flightTime > 0) world.markTakeoff();
  if (world.markTakeoff && world.ready && !drone.armed && flightTime === 0) {
    drone.spawn.y = world.spawn.y;
    // 출발 자리에 앉아 있으면 다시 잰 땅 높이에 맞춰 올려놓음 (땅 밑에서 출발하지 않게)
    if (Math.hypot(drone.pos.x - drone.spawn.x, drone.pos.z - drone.spawn.z) < 1) {
      drone.pos.y = drone.spawn.y + drone.p.footHeight;
      drone.vel.set(0, 0, 0);
      drone.onGround = true;
    }
  }
  renderer.render(scene, camera);
  // 실사 맵 출처는 보이는 곳에 따라 바뀜
  if (world.attributionNow && (attribT += dt) > 1) { attribT = 0; $('attrib').textContent = world.attributionNow(); }
  // 비행 정보 화면에서 오류가 나도 비행은 멈추지 않게
  try { hud.update(dt, { inp, camName: CAMS[camIndex].name, flightTime }); }
  catch (err) { if (!hudErrorShown) { hudErrorShown = true; console.error('비행 정보 화면 오류', err); } }

  hudT += dt;
  if (hudT > 0.1) {
    hudT = 0;
    updateHud(inp);
    // 휴대폰에서 실제로 손가락이 있는 자리 그대로 보여줌 (모드 2(mode1)는 스로틀이 오른쪽)
    const m1 = inp.stickMode === 'mode1';
    drawStick($('stickL').firstElementChild, inp.lx, m1 ? inp.ry : inp.ly);
    drawStick($('stickR').firstElementChild, inp.rx, m1 ? inp.ly : inp.ry);
  }
  requestAnimationFrame(frame);
}
// ---------- 소리 ----------
const sound = createDroneAudio({ volume: SET.volume, motor: SET.motorSound, wind: SET.windSound, ...PRESET.sound });
// 소리는 화면을 한 번 누르거나 키를 눌러야 켜짐 → 안 켜져 있으면 작게 알려줌
setInterval(() => { $('soundHint').classList.toggle('hide', sound.ready || SET.volume === 0 || (!SET.motorSound && !SET.windSound)); }, 1000);

// ---------- 화면 표시 설정 ----------
if (!SET.showHud) $('hud').style.display = 'none';
if (!SET.showSticks) { $('stickL').style.display = 'none'; $('stickR').style.display = 'none'; }
if (!SET.showHelp) $('help').style.display = 'none';
$('dronename').textContent = PRESET.name;

// ---------- 멈춤 메뉴 (Esc · 게임패드 START · 왼쪽 위 메뉴 버튼) ----------
let paused = false;
function togglePause(on = !paused) {
  paused = on;
  $('pause').classList.toggle('show', paused);
  kb.keys.clear();
}
$('menuBtn').addEventListener('click', () => togglePause(true));
$('pResume').addEventListener('click', () => togglePause(false));
$('pReset').addEventListener('click', () => { resetDrone(); kb.arm = false; kb.thr = -1; pad.arm = false; togglePause(false); });
$('pCam').addEventListener('click', () => { nextCam(); });
$('pHome').addEventListener('click', () => { location.href = '/'; });

updateConn();
requestAnimationFrame(frame);
