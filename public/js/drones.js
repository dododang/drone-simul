// 고를 수 있는 드론들: 생김새(model) + 나는 느낌(physics) + 홈 화면에 보여줄 능력치(stats, 1~5)
import { Vector3 } from 'three';

const DEG = Math.PI / 180;

export const DRONES = {
  sky: {
    name: '스카이캠',
    tag: '촬영용',
    desc: '흰 몸통에 주황 포인트. 짐벌 카메라를 단 전문가용 촬영 드론이에요. 무난하고 다루기 쉬워요.',
    size: 1.1,
    stats: { speed: 3, agility: 3, stability: 4, size: 3 },
    model: {
      body: 'slab', rotors: 4, arm: 0.38, propR: 0.17, blades: 3,
      shell: '#eef0f2', accent: '#ff7a1a', canopy: '#1c2633', skids: true, gimbal: true,
    },
    physics: {},
    sound: { base: 150, range: 260 },
  },
  racer: {
    name: '레이서',
    tag: 'FPV 레이싱',
    desc: '검은 카본 몸체에 형광 초록. 아주 빠르고 날렵해서 아크로 모드로 묘기를 부리기 좋아요.',
    size: 0.6,
    stats: { speed: 5, agility: 5, stability: 2, size: 2 },
    model: {
      body: 'plate', rotors: 4, arm: 0.2, propR: 0.1, blades: 3,
      shell: '#1a1d22', accent: '#3dff6e', canopy: '#0e1013', skids: false, gimbal: false, fpvCam: true,
    },
    physics: {
      mass: 0.65, twr: 5.0,
      inertia: new Vector3(0.005, 0.009, 0.005),
      maxTorque: new Vector3(0.75, 0.2, 0.75),
      dragLinear: 0.04, dragQuad: 0.011,
      maxAngle: 55 * DEG, acroRate: 620 * DEG, yawRate: 300 * DEG,
      camMaxSpeed: 26, camMaxClimb: 8, camMaxDescent: 5, camMaxTilt: 45 * DEG, camYawRate: 170 * DEG,
    },
    sound: { base: 260, range: 520 },
  },
  guardian: {
    name: '가디언',
    tag: '대형 헥사',
    desc: '노란 몸체에 프로펠러 6개. 크고 묵직해서 바람에도 흔들림이 적어요. 대신 느리고 둔해요.',
    size: 1.6,
    stats: { speed: 2, agility: 1, stability: 5, size: 5 },
    model: {
      body: 'slab', rotors: 6, arm: 0.55, propR: 0.2, blades: 2,
      shell: '#f2c230', accent: '#22252b', canopy: '#22252b', skids: true, gimbal: true, bodyScale: 1.35,
    },
    physics: {
      mass: 3.2, twr: 2.1,
      inertia: new Vector3(0.06, 0.1, 0.06),
      maxTorque: new Vector3(2.6, 0.7, 2.6),
      dragLinear: 0.12, dragQuad: 0.04,
      maxAngle: 28 * DEG, acroRate: 240 * DEG, yawRate: 110 * DEG,
      camMaxSpeed: 10, camMaxClimb: 3.5, camMaxDescent: 2.5, camMaxTilt: 22 * DEG, camYawRate: 80 * DEG,
    },
    sound: { base: 95, range: 150 },
  },
  mini: {
    name: '미니',
    tag: '입문용',
    desc: '민트색 동글동글한 작은 드론. 프로펠러 보호대가 있어요. 가볍고 순해서 처음 연습하기 좋아요.',
    size: 0.5,
    stats: { speed: 2, agility: 3, stability: 4, size: 1 },
    model: {
      body: 'round', rotors: 4, arm: 0.16, propR: 0.075, blades: 2,
      shell: '#8fe3cf', accent: '#ffffff', canopy: '#2b3a4a', skids: false, gimbal: false, guards: true,
    },
    physics: {
      mass: 0.35, twr: 2.6,
      inertia: new Vector3(0.0035, 0.006, 0.0035),
      maxTorque: new Vector3(0.28, 0.08, 0.28),
      dragLinear: 0.05, dragQuad: 0.02,
      maxAngle: 32 * DEG, acroRate: 300 * DEG,
      camMaxSpeed: 9, camMaxClimb: 3, camMaxDescent: 2.5, camMaxTilt: 26 * DEG,
    },
    sound: { base: 330, range: 420 },
  },
};

export const DRONE_IDS = Object.keys(DRONES);
