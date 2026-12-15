// 설정: 홈 화면에서 고르고, 게임 화면이 읽어서 씀 (브라우저에 저장 → 다음에 열어도 그대로)

export const DEFAULTS = {
  map: 'field',           // 맵
  drone: 'sky',           // 드론
  flightMode: 'althold',  // 비행 모드: althold(촬영) / angle(앵글) / acro(아크로)
  stickMode: 'mode2',     // 조종 방식: mode2(왼쪽 스로틀) / mode1(오른쪽 스로틀)
  device: 'phone',        // 조종 장치: phone(휴대폰) / keyboard(키보드) / gamepad(게임패드)
  camera: 'chase',        // 처음 시점
  sens: 1.0,              // 조종 감도 (0.5 ~ 1.5)
  expo: 0.3,              // 가운데 부드럽게 (0 ~ 0.8)
  volume: 0.6,            // 소리 크기 (0 ~ 1)
  motorSound: true,       // 모터 소리
  windSound: true,        // 바람 소리
  quality: 'normal',      // 그래픽: low / normal / high
  showHud: true,          // 비행 정보 표시
  showSticks: true,       // 스틱 위치 표시
  showHelp: true,         // 화면 위 도움말
};

const KEY = 'drone-sim-settings';

export function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { saved = {}; }
  return { ...DEFAULTS, ...saved };
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 안 돼도 이번엔 그대로 씀 */ }
}

export const FLIGHT_MODES = {
  althold: { name: '촬영 모드', desc: '손을 떼면 그 자리에 멈추고 높이도 그대로예요. 처음이면 이걸로 시작하세요.' },
  angle: { name: '앵글 모드', desc: '손을 떼면 수평으로 돌아오지만 미끄러져 가요. 높이는 직접 맞춰야 해요.' },
  acro: { name: '아크로 모드', desc: '손을 떼도 기운 자세 그대로예요. 뒤집기 같은 묘기를 할 수 있어요. 어려워요.' },
};

export const CAMERAS = {
  chase: '뒤에서 따라가기',
  locked: '뒤에 고정',
  fpv: '드론 카메라',
  top: '위에서 보기',
  side: '옆에서 보기',
};

export const QUALITY = {
  low: { name: '낮음', desc: '그림자 끔 · 가장 부드럽게', quality: 0.5, pixelRatio: 1, shadows: false },
  normal: { name: '보통', desc: '그림자 켬', quality: 0.8, pixelRatio: 1.25, shadows: true },
  high: { name: '높음', desc: '선명한 그림자 · 화면 더 촘촘하게', quality: 1, pixelRatio: 2, shadows: true },
};
