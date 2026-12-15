// 건물 벽 무늬 (서울 동네 느낌) — 모두 캔버스에 직접 그림
// 한 장 = 창문 4칸 × 4층. 벽에 바둑판처럼 반복해서 붙임
//   0 벽돌 빌라, 1 타일 빌라, 2 아파트, 3 상가 위층, 4 캠퍼스·업무(유리·콘크리트), 5 회벽 주택
//   shop = 상가 1층 (유리 가게 + 간판), 8칸짜리
import * as THREE from 'three';

export const BAY = 4.5;    // 창문 한 칸 폭 (m) — 넓을수록 창문이 듬성듬성
export const FLOOR = 3.0;  // 한 층 높이 (m)
const S = 512;             // 캔버스 크기
const CW = S / 4;          // 한 칸 (px)

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvas(w = S, h = S) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(c, maxAniso) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso || 8;
  return t;
}

// 바탕 얼룩 (비 자국·때)
function grime(g, w, h, r, amount = 0.05) {
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(0,0,0,${r() * amount})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 6, 1 + r() * 14);
  }
  // 아래로 갈수록 살짝 어둡게 (한 층 안에서)
}

// 유리창 하나 (테두리 + 유리 + 반사 + 커튼)
function windowAt(g, x, y, w, h, r, { frame = '#e9e9e6', glass = null, split = true, bars = false, rail = false } = {}) {
  g.fillStyle = frame;
  g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const tones = ['#33404c', '#3c4a57', '#465665', '#2b3640', '#56636e'];
  g.fillStyle = glass || tones[Math.floor(r() * tones.length)];
  g.fillRect(x, y, w, h);
  // 커튼·블라인드가 보이는 창
  const c = r();
  if (c < 0.25) { g.fillStyle = 'rgba(225,215,190,0.75)'; g.fillRect(x, y, w * (0.3 + r() * 0.4), h); }
  else if (c < 0.4) { g.fillStyle = 'rgba(240,240,235,0.6)'; for (let k = 0; k < h; k += 4) g.fillRect(x, y + k, w, 2); }
  // 하늘 반사
  const grad = g.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, 'rgba(200,220,240,0.35)');
  grad.addColorStop(0.5, 'rgba(200,220,240,0.05)');
  grad.addColorStop(1, 'rgba(200,220,240,0.2)');
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);
  if (split) { g.fillStyle = frame; g.fillRect(x + w / 2 - 1.5, y, 3, h); }
  // 방범창 (세로 쇠창살)
  if (bars) { g.fillStyle = 'rgba(70,70,70,0.9)'; for (let k = 6; k < w; k += 9) g.fillRect(x + k, y - 2, 2, h + 4); }
  // 난간
  if (rail) {
    g.fillStyle = 'rgba(60,60,60,0.85)';
    g.fillRect(x - 6, y + h * 0.55, w + 12, 3);
    for (let k = -4; k < w + 6; k += 7) g.fillRect(x + k, y + h * 0.55, 2, h * 0.45 + 3);
  }
}

// 0 붉은 벽돌 빌라
function brick(r) {
  const [c, g] = canvas();
  g.fillStyle = '#9a5a44'; g.fillRect(0, 0, S, S);
  // 벽돌 한 장 = 24 x 9 px, 줄마다 반 장씩 어긋나게
  for (let y = 0; y < S; y += 9) {
    const off = (y / 9) % 2 ? 12 : 0;
    for (let x = -off; x < S; x += 24) {
      const v = 0.82 + r() * 0.3;
      g.fillStyle = `rgb(${Math.round(150 * v)},${Math.round(84 * v)},${Math.round(62 * v)})`;
      g.fillRect(x + 1, y + 1, 22, 7);
    }
  }
  for (let j = 0; j < 4; j++) {
    // 층 사이 흰 띠 (콘크리트 보)
    g.fillStyle = '#d9d4c9'; g.fillRect(0, j * CW + CW - 8, S, 8);
    for (let i = 0; i < 4; i++) {
      const x = i * CW, y = j * CW;
      if (i === 1) continue; // 창문 없는 벽
      if (i === 2) windowAt(g, x + CW * 0.3, y + CW * 0.2, CW * 0.4, CW * 0.3, r, { split: false, bars: true }); // 화장실 작은 창
      else windowAt(g, x + CW * 0.18, y + CW * 0.2, CW * 0.64, CW * 0.48, r, { rail: i === 3 });
    }
  }
  grime(g, S, S, r, 0.06);
  return c;
}

// 1 타일(석재) 빌라
function tile(r) {
  const [c, g] = canvas();
  g.fillStyle = '#d8cdb8'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) for (let x = 0; x < S; x += 32) {
    const v = 0.93 + r() * 0.1;
    g.fillStyle = `rgb(${Math.round(216 * v)},${Math.round(205 * v)},${Math.round(184 * v)})`;
    g.fillRect(x + 1, y + 1, 30, 30);
  }
  // 세로로 진한 타일 띠 (계단실)
  g.fillStyle = '#8f8576'; g.fillRect(CW * 2 - 14, 0, 28, S);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const x = i * CW, y = j * CW;
    if (i === 1 || i === 2) { windowAt(g, x + (i === 1 ? CW * 0.15 : CW * 0.55), y + CW * 0.25, CW * 0.3, CW * 0.35, r, { frame: '#8a8f94', split: false, bars: true }); continue; }
    windowAt(g, x + CW * 0.12, y + CW * 0.16, CW * 0.76, CW * 0.56, r, { frame: '#9aa0a6', rail: true });
  }
  grime(g, S, S, r, 0.04);
  return c;
}

// 2 아파트 (흰 벽 + 긴 발코니 창)
function apt(r) {
  const [c, g] = canvas();
  g.fillStyle = '#eeece6'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < 4; j++) {
    const y = j * CW;
    // 발코니 확장 창 (칸 2개씩)
    for (const i of [0, 2]) windowAt(g, i * CW + 10, y + CW * 0.18, CW * 2 - 20, CW * 0.6, r, { frame: '#f4f4f2', split: true });
    // 층 슬래브
    g.fillStyle = '#d6d3cb'; g.fillRect(0, y + CW - 10, S, 10);
    // 세대 사이 벽
    g.fillStyle = '#e2ded5'; g.fillRect(CW * 2 - 6, y, 12, CW);
  }
  grime(g, S, S, r, 0.03);
  return c;
}

// 3 상가 위층 (밝은 회색 페인트 + 사무실 창)
function shopUpper(r) {
  const [c, g] = canvas();
  g.fillStyle = '#c9c7c1'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    windowAt(g, i * CW + CW * 0.1, j * CW + CW * 0.2, CW * 0.8, CW * 0.5, r, { frame: '#7d8288', split: true });
  }
  // 창에 붙인 글씨 시트 (학원·병원)
  const words = ['수학', '영어', '치과', '피아노', '태권도', '미용실', '세무', '한의원'];
  g.font = 'bold 22px "Malgun Gothic", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k < 4; k++) {
    const i = Math.floor(r() * 4), j = Math.floor(r() * 4);
    g.fillStyle = ['#d33', '#14a', '#f80', '#192'][k];
    g.fillText(words[Math.floor(r() * words.length)], i * CW + CW / 2, j * CW + CW * 0.45);
  }
  grime(g, S, S, r, 0.05);
  return c;
}

// 4 캠퍼스·업무 (콘크리트 기둥 + 푸른 유리 띠창)
function office(r) {
  const [c, g] = canvas();
  g.fillStyle = '#b9bcbe'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < 4; j++) {
    const y = j * CW;
    const grad = g.createLinearGradient(0, y, 0, y + CW * 0.62);
    grad.addColorStop(0, '#5e7f99'); grad.addColorStop(1, '#3d5a72');
    g.fillStyle = grad;
    g.fillRect(0, y + CW * 0.2, S, CW * 0.62);
    // 반사
    g.fillStyle = 'rgba(220,235,250,0.18)';
    g.fillRect(0, y + CW * 0.2, S, CW * 0.12);
    // 창틀 (세로)
    g.fillStyle = '#8d9396';
    for (let x = 0; x < S; x += CW / 2) g.fillRect(x - 2, y + CW * 0.2, 4, CW * 0.62);
    // 기둥
    g.fillStyle = '#c6c8c9';
    for (let x = 0; x < S; x += CW * 2) g.fillRect(x - 8, y, 16, CW);
  }
  grime(g, S, S, r, 0.03);
  return c;
}

// 5 회벽(흰 페인트) 단독주택
function plaster(r) {
  const [c, g] = canvas();
  g.fillStyle = '#e8e2d6'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 3000; i++) { const v = 215 + Math.floor(r() * 30); g.fillStyle = `rgba(${v},${v - 4},${v - 12},0.5)`; g.fillRect(r() * S, r() * S, 2, 2); }
  for (let j = 0; j < 4; j++) {
    g.fillStyle = '#b9ad98'; g.fillRect(0, j * CW + CW - 5, S, 5);
    for (let i = 0; i < 4; i++) {
      if ((i + j) % 3 === 2) continue; // 창 없는 칸
      windowAt(g, i * CW + CW * 0.22, j * CW + CW * 0.22, CW * 0.56, CW * 0.42, r, { frame: '#a39a8b', bars: r() < 0.6 });
    }
  }
  grime(g, S, S, r, 0.06);
  return c;
}

// 6 유리 빌딩 (커튼월: 층마다 유리, 가는 금속 틀)
function glass(r) {
  const [c, g] = canvas();
  for (let j = 0; j < 4; j++) {
    const y = j * CW;
    const grad = g.createLinearGradient(0, y, 0, y + CW);
    grad.addColorStop(0, '#6f93ad'); grad.addColorStop(0.6, '#3f6580'); grad.addColorStop(1, '#2f4d63');
    g.fillStyle = grad;
    g.fillRect(0, y, S, CW);
    // 유리판마다 반사가 조금씩 다르게
    for (let x = 0; x < S; x += CW / 2) {
      g.fillStyle = `rgba(220,235,250,${0.04 + r() * 0.16})`;
      g.fillRect(x, y, CW / 2, CW);
    }
    // 층 사이 띠 (불투명 유리)
    g.fillStyle = '#2b3c49'; g.fillRect(0, y + CW - 14, S, 14);
    // 금속 틀
    g.fillStyle = '#9aa6ae';
    for (let x = 0; x < S; x += CW / 2) g.fillRect(x - 1.5, y, 3, CW);
    g.fillRect(0, y + CW - 15, S, 2);
  }
  return c;
}

// 7 창고·공장 (골함석 벽 + 셔터)
function warehouse(r) {
  const [c, g] = canvas();
  g.fillStyle = '#b8bcbf'; g.fillRect(0, 0, S, S);
  // 세로 골 무늬
  for (let x = 0; x < S; x += 8) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x, 0, 3, S); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 4, 0, 2, S); }
  // 아래쪽 셔터 두 개 + 위쪽 띠창
  for (const x of [CW * 0.4, CW * 2.4]) {
    g.fillStyle = '#7d8388'; g.fillRect(x, S - CW * 1.6, CW * 1.2, CW * 1.6);
    for (let y = S - CW * 1.6; y < S; y += 6) { g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x, y, CW * 1.2, 2); }
  }
  g.fillStyle = '#4c6274'; g.fillRect(0, CW * 0.5, S, CW * 0.25);
  g.fillStyle = '#2f6fb0'; g.fillRect(0, 0, S, 18); // 파란 띠
  grime(g, S, S, r, 0.08);
  return c;
}

// 상가 1층: 유리 가게 + 간판 (8칸)
function shopGround(r) {
  const [c, g] = canvas(S * 2, CW);
  g.fillStyle = '#5a5e63'; g.fillRect(0, 0, S * 2, CW);
  const names = ['편의점', '카페', '약국', '분식', '치킨', '부동산', '세탁소', '빵집', '꽃집', '마트', '안경', '문구'];
  const colors = ['#1b6fd1', '#e23a2f', '#13965a', '#f0a20b', '#7a3cc4', '#0d9aa6', '#d1406f', '#3b3f46'];
  for (let i = 0; i < 8; i++) {
    const x = i * CW;
    // 간판
    g.fillStyle = colors[Math.floor(r() * colors.length)];
    g.fillRect(x + 4, 6, CW - 8, 30);
    g.fillStyle = '#fff';
    g.font = 'bold 20px "Malgun Gothic", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(names[Math.floor(r() * names.length)], x + CW / 2, 22);
    // 진열창
    const grad = g.createLinearGradient(0, 42, 0, CW);
    grad.addColorStop(0, '#9fb2c0'); grad.addColorStop(1, '#55636e');
    g.fillStyle = grad;
    g.fillRect(x + 6, 42, CW - 12, CW - 46);
    // 안쪽 물건·사람 그림자
    for (let k = 0; k < 6; k++) { g.fillStyle = `rgba(${40 + r() * 80},${40 + r() * 60},${40 + r() * 60},0.5)`; g.fillRect(x + 10 + r() * (CW - 30), 60 + r() * 40, 6 + r() * 14, 10 + r() * 24); }
    // 문
    g.fillStyle = 'rgba(30,30,30,0.55)';
    g.fillRect(x + CW * 0.55, 46, 3, CW - 50);
  }
  return c;
}

export function makeFacades(maxAniso) {
  const r = rng(2024);
  return {
    walls: [brick, tile, apt, shopUpper, office, plaster, glass, warehouse].map((f) => toTexture(f(r), maxAniso)),
    shop: toTexture(shopGround(r), maxAniso),
  };
}

// 스타일마다 벽 색을 살짝 바꿀 때 쓰는 색 (곱하기). 같은 스타일이라도 집집마다 조금씩 다르게
export const TINTS = [
  ['#ffffff', '#f3e2d8', '#e8d6cc', '#ffe9dc'],          // 벽돌
  // 타일 (빌라는 파스텔 색도 섞음: 분홍·민트·노랑·하늘)
  ['#ffffff', '#f2ece2', '#e6e8ec', '#f6efe2', '#e8e0d4', '#f7dedb', '#dcefe6', '#f6efcf', '#dde9f6'],
  ['#ffffff', '#f5f3ee', '#eef1f4', '#f3ece4'],          // 아파트
  ['#ffffff', '#eee8dc', '#e4e6ea', '#f0e2d6'],          // 상가
  ['#ffffff', '#eef2f4', '#f4f1ea', '#e9ecef'],          // 캠퍼스·업무
  ['#ffffff', '#fbf3e4', '#eef4ee', '#f6ece8', '#f8e8c8', '#e4eef8'], // 회벽
  ['#ffffff', '#d9f0e8', '#e6e2f6', '#d6e4f2', '#f2e8d8'], // 유리 (청록·보라·하늘·금빛 유리)
  ['#ffffff', '#e8ecef', '#f0ebe0'],                     // 창고
];
