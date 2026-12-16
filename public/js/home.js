// 홈 화면: 맵 · 드론 · 비행 모드 · 조종 장치 · 설정을 고르고 게임 시작
// 고른 것은 settings.js로 저장 → 게임 화면이 읽어서 씀
import * as THREE from 'three';
import { loadSettings, saveSettings, DEFAULTS, FLIGHT_MODES, CAMERAS, QUALITY } from './settings.js';
import { DRONES, DRONE_IDS } from './drones.js';
import { buildDroneModel } from './sim/drone-model.js';

const $ = (id) => document.getElementById(id);
const S = loadSettings();
const save = () => { saveSettings(S); updateSummary(); };

// ---------- 맵 목록 ----------
const MAPS = [
  { id: 'field', name: '잔디밭', tags: ['연습용'], desc: '넓은 잔디밭과 숲, 작은 마을. 처음 연습하기 좋아요.',
    thumb: 'linear-gradient(160deg,#9fd8ff 0,#c8ecff 45%,#5aa84a 46%,#3f7d34 100%)' },
  { id: 'city', name: '가상 도시', tags: ['5km × 5km'], desc: '직접 설계한 서울의 구 하나 크기 도시. 도심 빌딩숲, 빌라촌, 아파트 단지, 강과 산이 있어요.',
    thumb: 'linear-gradient(180deg,#7fb4e6 0,#bcd9f2 40%,transparent 40%), repeating-linear-gradient(90deg,#4a5a6e 0 14px,#6d7f94 14px 22px,#3c4a5c 22px 34px,#8a9bb0 34px 40px)' },
  { id: 'smusat', name: '상명대 (위성)', tags: ['실제 건물', '인터넷 필요'], warn: ['브이월드 키'], desc: '국토교통부 건물 자료의 실제 건물 모양·층수에 진짜 위성사진을 입힌 상명대예요. 테니스장에서 출발해요.',
    thumb: 'radial-gradient(circle at 30% 40%,#6f8a5a 0 18%,transparent 19%), radial-gradient(circle at 70% 60%,#8d8f85 0 22%,transparent 23%), linear-gradient(135deg,#4d6b45,#7d806f)' },
  { id: 'smuvw', name: '상명대 (실사)', tags: ['실제 사진 3D', '인터넷 필요'], warn: ['브이월드 키', '조금 무거움'], desc: '국토교통부 브이월드의 실제 사진 3D 지도 위에서 날아요. 건물 벽까지 진짜 사진이에요.',
    thumb: 'linear-gradient(160deg,#5e8fb8 0,#9cc3e0 40%,#6d7b6a 41%,#4b5a4a 100%)' },
  { id: 'tokyo', name: '도쿄 시부야', tags: ['구글 실사 3D', '인터넷 필요'], warn: ['구글 키'], desc: '시부야 스크램블 교차로에서 출발해요. 30m 넘게 올라가면 시부야 전체가 보여요.',
    thumb: 'linear-gradient(160deg,#f7a8c4 0,#ffd6e5 40%,#5c6274 41%,#2f3442 100%)' },
  { id: 'nyc', name: '뉴욕 맨해튼', tags: ['구글 실사 3D', '인터넷 필요'], warn: ['구글 키'], desc: '록펠러 센터 전망대 옥상(약 260m)에서 출발해요. 앞에 엠파이어 스테이트 빌딩이 보여요.',
    thumb: 'linear-gradient(160deg,#ffb36b 0,#ffd9a8 40%,#59606e 41%,#2c313b 100%)' },
  { id: 'sf', name: '샌프란시스코', tags: ['구글 실사 3D', '인터넷 필요'], warn: ['구글 키'], desc: '크리시 필드에서 출발해요. 앞에 금문교가 보여요.',
    thumb: 'linear-gradient(160deg,#87c5ff 0,#cfe8ff 45%,#c8452f 46%,#c8452f 49%,#3d6f8f 50%,#2c5470 100%)' },
];
const mapName = (id) => (MAPS.find((m) => m.id === id) || MAPS[0]).name;
const VIEW_DESC = {
  chase: '드론 뒤 위쪽에서 부드럽게 따라가요. 가장 보기 편해요.',
  locked: '드론 바로 뒤에 딱 붙어 있어서, 드론이 항상 화면 같은 자리에 보여요.',
  fpv: '드론에 달린 카메라로 봐요. 직접 타고 나는 느낌이에요.',
  top: '위에서 내려다봐요. 드론 앞쪽이 항상 화면 위쪽이에요.',
  side: '드론 오른쪽에서 나란히 따라가요. 나는 모습을 옆에서 보기 좋아요.',
};
const DEVICES = {
  phone: { name: '휴대폰', desc: '휴대폰 화면이 조종기가 돼요. 같은 와이파이에서 QR 코드를 찍어요.' },
  keyboard: { name: '키보드', desc: 'PC 키보드로 조종해요. 휴대폰 없이 바로 할 수 있어요.' },
  gamepad: { name: '게임패드', desc: '엑스박스·플레이스테이션 패드를 PC에 꽂거나 블루투스로 연결해요.' },
};

// ---------- 왼쪽 메뉴 요약 ----------
function updateSummary() {
  $('sumSettings').textContent = FLIGHT_MODES[S.flightMode].name + ' · ' + (S.stickMode === 'mode1' ? '모드 2' : '모드 1') + ' · 감도 · 소리';
}

// ---------- 화면(탭) 그리기 ----------
let tab = 'start';
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function card({ key, sel, title, tags = [], warn = [], desc, thumb, img, extra = '' }) {
  return `<button class="card${sel ? ' sel' : ''}" data-key="${esc(key)}">
    ${thumb ? `<div class="thumb" style="background:${thumb}"></div>` : ''}${img ? `<img class="dthumb" src="${img}" alt="">` : ''}
    <div class="t">${esc(title)}</div>
    ${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${warn.map((t) => `<span class="tag warn">${esc(t)}</span>`).join('')}
    <div class="d">${esc(desc)}</div>${extra}
  </button>`;
}
const statBar = (label, v) => `<div class="stat"><span>${label}</span><i><b style="width:${v * 20}%"></b></i></div>`;
const seg = (name, options, value) => `<div class="seg" data-seg="${name}">${Object.entries(options).map(([k, v]) =>
  `<button data-v="${esc(k)}" class="${String(value) === String(k) ? 'sel' : ''}">${esc(v)}</button>`).join('')}</div>`;
const range = (name, min, max, step, value, fmt) => `<div class="rangeRow"><input type="range" data-range="${name}" min="${min}" max="${max}" step="${step}" value="${value}"><output data-out="${name}">${fmt(value)}</output></div>`;
// 조종 방식 고르기: 휴대폰 화면과 같은 카드 (스틱 그림 + 설명)
const STICK_CARDS = [
  { v: 'mode2', title: '모드 1', badge: '추천',
    L: ['▲ 상승', '▼ 하강', '스로틀', '방향 회전 (러더)'], R: ['▲ 전진', '▼ 후진', '엘리베이터', '좌우 이동 (에일러론)'],
    d: '요즘 나오는 드론 대부분이 처음부터 이 방식이에요. <b>왼손은 높이와 방향</b>, <b>오른손은 어디로 갈지</b>를 맡아요. 처음 배운다면 이걸 고르세요.' },
  { v: 'mode1', title: '모드 2',
    L: ['▲ 전진', '▼ 후진', '엘리베이터', '방향 회전 (러더)'], R: ['▲ 상승', '▼ 하강', '스로틀', '좌우 이동 (에일러론)'],
    d: '앞뒤 움직임과 높이가 서로 다른 손에 나뉘어 있어요. <b>오른손이 높이와 좌우</b>, <b>왼손이 앞뒤와 방향</b>을 맡아요. 일본 등에서 많이 쓰고, 이 방식으로 배웠다면 이걸 고르세요.' },
];
const stickBox = (name, [u, dn, what, lr]) => `<div class="stick"><div class="name">${name}</div>
  <div class="ud"><span class="u">${u}</span> / <span class="dn">${dn}</span></div><div class="ud">${what}</div><div class="lr">◀ ▶ ${lr}</div></div>`;
const stickCards = () => `<div class="stickCards" data-seg="stickMode">${STICK_CARDS.map((c) =>
  `<button data-v="${c.v}" class="${S.stickMode === c.v ? 'sel' : ''}">
    <div class="t">${c.title}${c.badge ? ` <span class="badge">${c.badge}</span>` : ''}</div>
    <div class="rc">${stickBox('왼쪽 스틱', c.L)}${stickBox('오른쪽 스틱', c.R)}</div>
    <div class="d">${c.d}</div></button>`).join('')}</div>`;
const FMT = { sens: (v) => Math.round(v * 100) + '%', expo: (v) => Math.round(v * 100) + '%', volume: (v) => Math.round(v * 100) + '%' };

// 본 화면(tab: 시작·설정) 위에, 고를 때는 선택 창(modal: 맵·드론·시점·조종 장치)을 하나 더 띄움
let modal = null;
function render() {
  document.querySelectorAll('#hnav button').forEach((b) => b.classList.toggle('sel', b.dataset.tab === tab));
  $('hmain').innerHTML = panelHtml(tab);
  bind($('hmain'));
  renderModal();
}
function renderModal() {
  let box = $('hmodal');
  if (!modal) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = 'hmodal';
    $('home').appendChild(box);
    box.addEventListener('click', (e) => { if (e.target === box) closeModal(); }); // 바깥을 누르면 닫힘
  }
  const scroll = box.querySelector('.mbox') ? box.querySelector('.mbox').scrollTop : 0;
  box.innerHTML = `<div class="mbox"><button class="mclose" title="닫기 (Esc)">✕</button>${panelHtml(modal)}</div>`;
  box.querySelector('.mbox').scrollTop = scroll;
  box.querySelector('.mclose').addEventListener('click', closeModal);
  bind(box);
  if (modal === 'device' && S.device === 'phone') loadQr();
  if (modal === 'drone') {
    box.querySelector('#dprevSlot').appendChild(prev.canvas);
    prev.resize();
    prev.show(prev.id || S.drone);
    // 카드에 마우스를 올리면 그 드론을 미리보기
    box.querySelectorAll('[data-pick=drone] .card').forEach((c) => {
      c.addEventListener('mouseenter', () => prev.show(c.dataset.key));
      c.addEventListener('focus', () => prev.show(c.dataset.key));
    });
    box.querySelector('[data-pick=drone]').addEventListener('mouseleave', () => prev.show(S.drone));
  }
}
function openModal(t) { if (t === 'drone') prev.id = S.drone; modal = t; renderModal(); }
function closeModal() { modal = null; render(); }

function panelHtml(t) {
  let h = '';
  if (t === 'start') {
    const d = DRONES[S.drone];
    h = `<div class="hpanel"><h2>날아 볼까요?</h2>
      <p class="lead">아래 내용으로 시작해요. 바꾸고 싶은 칸을 누르면 바로 고를 수 있어요.<br>지금 비행 모드: <b>${esc(FLIGHT_MODES[S.flightMode].name)}</b> (설정에서 바꿔요). 게임 중에는 <kbd>Esc</kbd>로 메뉴를 열 수 있어요.</p>
      <div class="summary">
        <button class="card" data-go="map"><div class="k">맵</div><div class="v">${esc(mapName(S.map))}</div></button>
        <button class="card" data-go="drone"><div class="k">드론</div><div class="v">${esc(d.name)}</div></button>
        <button class="card" data-go="view"><div class="k">시점</div><div class="v">${esc(CAMERAS[S.camera] || CAMERAS.chase)}</div></button>
        <button class="card" data-go="device"><div class="k">조종 장치</div><div class="v">${esc(DEVICES[S.device].name)}</div></button>
      </div>
      <div class="sub2">조작 한눈에 보기</div>
      ${controlsHelp()}
    </div>`;
  } else if (t === 'map') {
    h = `<div class="hpanel"><h2>맵 선택</h2><p class="lead">어디서 날아 볼까요? 실사 맵은 PC가 인터넷에 연결돼 있어야 하고, API 키가 필요해요.</p>
      <div class="cards" data-pick="map">${MAPS.map((m) => card({ key: m.id, sel: S.map === m.id, title: m.name, tags: m.tags, warn: m.warn || [], desc: m.desc, thumb: m.thumb })).join('')}</div></div>`;
  } else if (t === 'drone') {
    h = `<div class="hpanel"><h2>드론 선택</h2><p class="lead">카드에 마우스를 올리면 위에서 그 드론을 돌려 가며 보여줘요. 누르면 골라져요.</p>
      <div class="dprev"><div id="dprevSlot"></div><div class="dprevName" id="dprevName"></div></div>
      <div class="cards" data-pick="drone">${DRONE_IDS.map((id) => {
        const d = DRONES[id];
        return card({ key: id, sel: S.drone === id, title: d.name, tags: [d.tag, `${d.size}m`], desc: d.desc, img: thumbOf(id),
          extra: statBar('속도', d.stats.speed) + statBar('민첩성', d.stats.agility) + statBar('안정성', d.stats.stability) + statBar('크기', d.stats.size) });
      }).join('')}</div></div>`;
  } else if (t === 'view') {
    h = `<div class="hpanel"><h2>시점</h2><p class="lead">게임을 시작할 때 어디서 드론을 볼지 골라요. 게임 중에도 <kbd>C</kbd>키나 휴대폰 <b>시점</b> 버튼으로 바꿀 수 있어요.</p>
      <div class="cards" data-pick="camera">${Object.entries(CAMERAS).map(([k, name]) => card({ key: k, sel: S.camera === k, title: name, desc: VIEW_DESC[k] })).join('')}</div></div>`;
  } else if (t === 'device') {
    h = `<div class="hpanel"><h2>조종 장치</h2><p class="lead">무엇으로 조종할까요? 게임 중에도 다른 장치를 만지면 자동으로 그쪽으로 바뀌어요.</p>
      <div class="cards" data-pick="device">${Object.entries(DEVICES).map(([k, d]) => card({ key: k, sel: S.device === k, title: d.name, desc: d.desc })).join('')}</div>
      <div id="deviceDetail">${deviceDetail()}</div></div>`;
  } else if (t === 'settings') {
    h = `<div class="hpanel"><h2>설정</h2><p class="lead">바꾸면 바로 저장돼요.</p>
      <div class="rows">
        <div class="row"><div class="k">비행 모드<small>${esc(FLIGHT_MODES[S.flightMode].desc)}</small></div>${seg('flightMode', Object.fromEntries(Object.entries(FLIGHT_MODES).map(([k, m]) => [k, m.name])), S.flightMode)}</div>
        <div class="row wide"><div class="k">조종 방식<small>어느 스틱으로 무엇을 움직일지 정하는 방식이에요. 실제 조종기와 똑같이 두 가지가 있고, 휴대폰·게임패드에 적용돼요</small></div>${stickCards()}</div>
        <div class="row"><div class="k">조종 감도<small>클수록 스틱을 조금만 밀어도 크게 움직여요</small></div>${range('sens', 0.5, 1.5, 0.05, S.sens, FMT.sens)}</div>
        <div class="row"><div class="k">가운데 부드럽게<small>클수록 스틱을 살짝 밀 때 더 섬세하게</small></div>${range('expo', 0, 0.8, 0.05, S.expo, FMT.expo)}</div>
        <div class="row"><div class="k">소리 크기</div>${range('volume', 0, 1, 0.05, S.volume, FMT.volume)}</div>
        <div class="row"><div class="k">모터 소리</div>${seg('motorSound', { true: '켜기', false: '끄기' }, S.motorSound)}</div>
        <div class="row"><div class="k">바람 소리<small>빨리 날 때 들려요</small></div>${seg('windSound', { true: '켜기', false: '끄기' }, S.windSound)}</div>
        <div class="row"><div class="k">그래픽 품질<small>끊기면 낮춰 보세요</small></div>${seg('quality', Object.fromEntries(Object.entries(QUALITY).map(([k, q]) => [k, q.name + ' · ' + q.desc])), S.quality)}</div>
        <div class="row"><div class="k">비행 정보 표시<small>왼쪽 위 맵·FPS·비행 시간</small></div>${seg('showHud', { true: '보이기', false: '숨기기' }, S.showHud)}</div>
        <div class="row"><div class="k">스틱 위치 표시<small>아래 양쪽 동그라미</small></div>${seg('showSticks', { true: '보이기', false: '숨기기' }, S.showSticks)}</div>
        <div class="row"><div class="k">도움말 표시<small>화면 위 조작 안내</small></div>${seg('showHelp', { true: '보이기', false: '숨기기' }, S.showHelp)}</div>
      </div>
      <p style="margin-top:16px"><button class="ghost" id="resetSettings">설정 처음대로</button></p></div>`;
  }
  return h;
}

function controlsHelp() {
  return `<div class="keys">
    <span><kbd>Space</kbd></span><span>시동 켜기·끄기</span>
    <span><kbd>W</kbd><kbd>S</kbd></span><span>높이 (스로틀)</span>
    <span><kbd>A</kbd><kbd>D</kbd></span><span>방향 돌리기</span>
    <span><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd></span><span>앞뒤·좌우 이동</span>
    <span><kbd>M</kbd> <kbd>H</kbd></span><span>비행 모드 바꾸기 · 높이 고정</span>
    <span><kbd>C</kbd> <kbd>R</kbd> <kbd>Esc</kbd></span><span>시점 바꾸기 · 처음 자리로 · 메뉴</span>
  </div>`;
}
function deviceDetail() {
  if (S.device === 'keyboard') return `<div class="sub2">키보드 조작</div>${controlsHelp()}`;
  if (S.device === 'gamepad') {
    return `<div class="sub2">게임패드 조작 <span id="padState" style="font-weight:400"></span></div>
      <div class="keys">
        <span>왼쪽 스틱</span><span>${S.stickMode === 'mode1' ? '앞뒤 · 방향 돌리기' : '높이 · 방향 돌리기'}</span>
        <span>오른쪽 스틱</span><span>${S.stickMode === 'mode1' ? '높이 · 좌우' : '앞뒤 · 좌우'}</span>
        <span><kbd>A</kbd> / <kbd>×</kbd></span><span>시동 켜기·끄기</span>
        <span><kbd>Y</kbd> / <kbd>△</kbd></span><span>시점 바꾸기</span>
        <span><kbd>X</kbd> / <kbd>□</kbd></span><span>비행 모드 바꾸기</span>
        <span><kbd>B</kbd> / <kbd>○</kbd></span><span>높이 고정 (앵글·아크로)</span>
        <span><kbd>LB</kbd> / <kbd>L1</kbd></span><span>처음 자리로</span>
        <span><kbd>START</kbd></span><span>메뉴</span>
      </div>`;
  }
  return `<div class="sub2">휴대폰 연결</div>
    <div class="qrbox"><img id="hqr" alt="조종기 연결 QR 코드"><div class="d" style="font-size:13px;color:var(--dim);line-height:1.7">
      1. 휴대폰을 PC와 <b style="color:var(--text)">같은 와이파이</b>에 연결해요.<br>2. 카메라로 QR 코드를 찍어요.<br>3. 휴대폰을 가로로 돌리고, 게임을 시작해요.<br>
      <span id="hurl" style="font-family:monospace;color:var(--accent)"></span></div></div>`;
}
async function loadQr() {
  try {
    const info = await (await fetch('/api/info')).json();
    if ($('hqr')) { $('hqr').src = info.qr; $('hurl').textContent = info.controllerUrl; }
  } catch { if ($('hurl')) $('hurl').textContent = '서버 주소를 불러오지 못했어요'; }
}

function bind(root) {
  // 시작 화면의 칸 → 선택 창 열기
  root.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.go)));
  root.querySelectorAll('[data-pick]').forEach((box) => {
    const key = box.dataset.pick;
    box.querySelectorAll('.card').forEach((c) => c.addEventListener('click', () => {
      S[key] = c.dataset.key;
      save();
      if (key === 'drone') showDrone(S.drone);
      if (['map', 'drone', 'camera'].includes(key)) {
        // 고른 표시를 잠깐 보여주고 창 닫기
        renderModal();
        setTimeout(closeModal, 300);
        return;
      }
      render(); // 조종 장치: 창은 그대로 두고 아래 안내만 바꿈
    }));
  });
  root.querySelectorAll('[data-seg]').forEach((box) => {
    const key = box.dataset.seg;
    box.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.v;
      S[key] = v === 'true' ? true : v === 'false' ? false : v;
      save();
      render();
    }));
  });
  root.querySelectorAll('[data-range]').forEach((inp) => {
    const key = inp.dataset.range;
    inp.addEventListener('input', () => {
      S[key] = Number(inp.value);
      document.querySelector(`[data-out="${key}"]`).textContent = FMT[key](S[key]);
      save();
    });
  });
  const rs = root.querySelector('#resetSettings');
  if (rs) rs.addEventListener('click', () => {
    const keep = { map: S.map, drone: S.drone, device: S.device, camera: S.camera };
    Object.assign(S, DEFAULTS, keep);
    save();
    render();
  });
}

document.querySelectorAll('#hnav button').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; modal = null; render(); }));

// ---------- 게임 시작 ----------
function start() {
  save();
  location.href = `/?play=1&map=${encodeURIComponent(S.map)}&drone=${encodeURIComponent(S.drone)}`;
}
$('hStart').addEventListener('click', start);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !modal && !(e.target instanceof HTMLInputElement)) start();
  if (e.key === 'Escape') { if (modal) closeModal(); else { tab = 'start'; render(); } }
});
// 게임패드: A 버튼 = 게임 시작, 연결 상태 표시
let padPrev = false;
setInterval(() => {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g && g.connected) : [];
  const st = $('padState');
  if (st) st.textContent = pads.length ? `· 연결됨 (${pads[0].id.split('(')[0].trim()})` : '· 아직 연결 안 됨 (버튼을 하나 눌러 보세요)';
  const a = pads.length && pads[0].buttons[0] && pads[0].buttons[0].pressed;
  if (a && !padPrev) start();
  padPrev = !!a;
}, 100);

// ---------- 뒤에 보이는 3D 드론 ----------
const canvas = $('homeView');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d1520');
scene.fog = new THREE.Fog('#0d1520', 6, 16);
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
scene.add(new THREE.HemisphereLight('#bcd7ff', '#1a2230', 1.2));
const key = new THREE.DirectionalLight('#ffffff', 2.6);
key.position.set(3, 5, 2);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = key.shadow.camera.bottom = -2;
key.shadow.camera.right = key.shadow.camera.top = 2;
scene.add(key);
const rim = new THREE.DirectionalLight('#3ddc97', 1.4);
rim.position.set(-3, 2, -3);
scene.add(rim);
// 바닥: 둥근 발판 + 빛나는 테두리
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.6, 64), new THREE.MeshStandardMaterial({ color: '#16202c', roughness: 0.6, metalness: 0.3 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
const ring = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.6, 96), new THREE.MeshBasicMaterial({ color: '#3ddc97', toneMapped: false }));
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.002;
const grid = new THREE.GridHelper(30, 60, '#1c2a3a', '#142030');
grid.position.y = -0.001;
scene.add(grid, floor, ring);

let model = null;
function showDrone(id) {
  if (model) scene.remove(model.root);
  model = buildDroneModel(renderer, id);
  // 화면에서 비슷한 크기로 보이게 맞춤
  const s = 1.1 / DRONES[id].size;
  model.root.scale.setScalar(s * 1.05);
  scene.add(model.root);
}
showDrone(S.drone);

// ---------- 드론 미리보기 (선택 창) + 카드 그림 ----------
// 렌더러 하나로: 선택 창 위쪽에서 돌아가는 3D 미리보기를 그리고, 처음 한 번은 카드용 그림도 찍어 둠
const prev = (() => {
  const canvas = document.createElement('canvas');
  canvas.className = 'dprevCanvas';
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.shadowMap.enabled = true;
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight('#cfe2ff', '#1a2230', 1.3));
  const k = new THREE.DirectionalLight('#ffffff', 2.6);
  k.position.set(2, 4, 3);
  k.castShadow = true;
  k.shadow.mapSize.set(1024, 1024);
  k.shadow.camera.left = k.shadow.camera.bottom = -1.5;
  k.shadow.camera.right = k.shadow.camera.top = 1.5;
  const rimL = new THREE.DirectionalLight('#3ddc97', 1.2);
  rimL.position.set(-3, 1.5, -2);
  sc.add(k, rimL);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1.3, 48), new THREE.ShadowMaterial({ opacity: 0.35 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  sc.add(ground);
  const cam = new THREE.PerspectiveCamera(30, 2, 0.05, 30);
  const models = {};
  const getModel = (id) => {
    if (!models[id]) {
      const m = buildDroneModel(r, id);
      m.root.scale.setScalar(1.1 / DRONES[id].size); // 화면에서 비슷한 크기로
      models[id] = m;
    }
    return models[id];
  };
  let cur = null, spin = 0, tt = 0;
  const api = {
    canvas, id: null,
    show(id) {
      if (cur && api.id === id) return;
      if (cur) sc.remove(cur.root);
      api.id = id;
      cur = getModel(id);
      sc.add(cur.root);
      const nm = document.getElementById('dprevName');
      if (nm) nm.innerHTML = `<b>${esc(DRONES[id].name)}</b> · ${esc(DRONES[id].tag)} · 실제 크기 ${DRONES[id].size}m`;
    },
    resize() {
      const w = canvas.parentElement ? canvas.parentElement.clientWidth : 600;
      const h = 230;
      r.setSize(w, h, false);
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    },
    frame(dt) {
      if (!cur || !canvas.isConnected) return;
      tt += dt; spin += dt * 0.6;
      cur.root.position.y = 0.42 + Math.sin(tt * 1.5) * 0.03;
      cur.root.rotation.y = spin;
      cur.animate(dt, 0.5, true);
      cam.position.set(0, 0.78, 1.75);
      cam.lookAt(0, 0.4, 0);
      r.render(sc, cam);
    },
    // 카드용 그림: 비스듬히 앞에서 본 모습 (한 번 찍어 두고 다시 씀)
    snapshot(id) {
      const m = getModel(id);
      if (cur) sc.remove(cur.root);
      sc.add(m.root);
      m.root.position.y = 0.42; m.root.rotation.set(0, -0.6, 0);
      m.animate(0, 0, false);
      r.setSize(360, 200, false);
      cam.aspect = 360 / 200; cam.updateProjectionMatrix();
      cam.position.set(0.85, 0.72, -1.3);
      cam.lookAt(0, 0.4, 0);
      r.render(sc, cam);
      const url = canvas.toDataURL('image/png');
      sc.remove(m.root);
      if (cur) sc.add(cur.root);
      return url;
    },
  };
  return api;
})();
const thumbs = {};
function thumbOf(id) {
  if (!thumbs[id]) thumbs[id] = prev.snapshot(id);
  return thumbs[id];
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // 왼쪽 메뉴를 피해서 드론이 오른쪽에 보이게
  camera.setViewOffset(w, h, -w * 0.22, 0, w, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', () => { resize(); if (modal === 'drone') prev.resize(); });
resize();

let t = 0, last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  t += dt;
  if (model) {
    model.root.position.y = 0.55 + Math.sin(t * 1.4) * 0.05;
    model.root.rotation.y = t * 0.35;
    model.root.rotation.z = Math.sin(t * 0.9) * 0.04;
    model.animate(dt, 0.55, true);
  }
  const a = t * 0.08;
  camera.position.set(Math.sin(a) * 3.8, 1.45, Math.cos(a) * 3.8);
  camera.lookAt(0, 0.45, 0);
  renderer.render(scene, camera);
  if (modal === 'drone') prev.frame(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

updateSummary();
render();
