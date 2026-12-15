// 드론 비행 물리 + 비행 제어기
// 단위: 미터, 초, 킬로그램. 좌표: y가 위, 드론의 앞쪽은 -z.
//
// 실제 드론처럼 동작하도록:
//  - 네 프로펠러가 만드는 힘(추력)은 항상 드론의 '위쪽'으로만 나와요.
//    그래서 앞으로 가려면 기울여야 하고, 기울이면 위로 뜨는 힘이 줄어요.
//  - 모터는 바로 빨라지지 않아요 (반응 지연).
//  - 공기 저항이 있어서 속도가 끝없이 붙지 않아요.
//  - 비행 제어기가 스틱 값을 보고 기울기/회전 속도를 맞춰요.
import { Vector3, Quaternion } from 'three';

const G = 9.81;
const DEG = Math.PI / 180;

export const DEFAULT_PARAMS = {
  mass: 0.9,               // kg (중형 촬영 드론)
  twr: 2.6,                // 최대 추력 / 무게
  inertia: new Vector3(0.010, 0.017, 0.010), // 회전 관성 (x=피치, y=방향, z=롤)
  maxTorque: new Vector3(0.9, 0.25, 0.9),    // 최대 회전 힘 (N·m)
  motorLag: 0.035,         // 모터 반응 지연 (초)
  dragLinear: 0.06,        // 공기 저항 (느릴 때)
  dragQuad: 0.017,         // 공기 저항 (빠를 때, 속도 제곱)
  angularDrag: 0.004,
  inflowLoss: 0.07,        // 오르내리는 속도 1m/s당 프로펠러 힘이 7%씩 변함
  // 앵글 모드
  maxAngle: 40 * DEG,
  throttleExpo: 0.55,      // 스로틀 가운데 완만한 정도 (0 = 직선, 1 = 아주 완만)
  angleGain: 9,
  // 아크로 모드 (FPV)
  acroRate: 420 * DEG,      // 스틱 끝까지 밀었을 때 1초에 도는 각도
  acroExpo: 0.6,           // 가운데 근처를 부드럽게 (클수록 살짝 밀 때 덜 돎)
  // 공통
  yawRate: 200 * DEG,
  rateGain: new Vector3(28, 14, 28),
  // 촬영 모드 (고도 유지 + 손 떼면 멈춤)
  camMaxSpeed: 14,         // m/s 수평 (약 50km/h)
  camMaxClimb: 4.5,        // m/s 상승
  camMaxDescent: 3,        // m/s 하강
  camMaxTilt: 32 * DEG,
  camYawRate: 125 * DEG,
  // 몸체
  footHeight: 0.2,         // 바닥에서 몸체 중심까지 (드론 폭 약 1.1m)
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const expo = (x, e) => x * (1 - e) + x * x * x * e;
// 가운데 근처 감도를 25%까지 올림 (끝은 그대로 1)
const boost = (x) => clamp(x * (1 + 0.25 * (1 - Math.abs(x))), -1, 1);

// 미리 만들어 두고 계속 다시 씀 (매 프레임 새로 만들지 않게)
const _v = new Vector3(), _v2 = new Vector3(), _f = new Vector3(), _up = new Vector3();
const _qd = new Quaternion(), _qe = new Quaternion(), _qa = new Quaternion(), _qb = new Quaternion();
const AX = new Vector3(1, 0, 0), AY = new Vector3(0, 1, 0), AZ = new Vector3(0, 0, 1);

export class Drone {
  constructor(params = {}) {
    this.p = { ...DEFAULT_PARAMS, ...params };
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.quat = new Quaternion();
    this.omega = new Vector3();       // 몸체 기준 회전 속도 (rad/s)
    this.thrust = 0;                  // 지금 실제로 나오는 추력 (N)
    this.torque = new Vector3();      // 지금 실제로 나오는 회전 힘
    this.armed = false;
    this.onGround = true;
    this.lastImpact = 0;              // 마지막으로 땅에 닿을 때 속도 (m/s)
    this.events = [];                 // 화면 쪽에 알려줄 일 (착지 충격 등)
    this.spawn = new Vector3(0, 0, 0);
    this.spawnHeading = 0;
    this.groundAt = () => 0;          // 땅 높이 (도시 맵은 언덕이 있음)
    this.reset();
  }

  get maxThrust() { return this.p.mass * G * this.p.twr; }
  get hoverThrottle() { return 1 / this.p.twr; }

  // 스로틀 곡선 (앵글·아크로 모드)
  //  A. 스틱 가운데 = 딱 떠 있는 힘 (실제 조종사들이 쓰는 '스로틀 미드' 설정)
  //  B. 가운데 근처는 완만하게 → 스틱을 크게 움직여도 높이가 조금만 변해서 미세 조절이 쉬움
  //     (끝까지 올리면 최대 힘, 끝까지 내리면 0 은 그대로)
  // ly: -1 ~ 1  →  0 ~ 1
  throttleCurve(ly) {
    const y = clamp(ly, -1, 1);
    const e = this.p.throttleExpo;
    const c = y * (1 - e) + y * y * y * e;
    const mid = this.hoverThrottle;
    return c >= 0 ? mid + c * (1 - mid) : mid + c * mid;
  }

  reset(pos = this.spawn, heading = this.spawnHeading) {
    this.pos.copy(pos);
    this.pos.y = Math.max(this.pos.y, this.groundAt(this.pos.x, this.pos.z) + this.p.footHeight);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.quat.setFromAxisAngle(AY, heading);
    this.thrust = 0;
    this.torque.set(0, 0, 0);
    this.armed = false;
    this.onGround = true;
  }

  // 드론이 바라보는 방향 (위에서 봤을 때 각도)
  heading() {
    _f.set(0, 0, -1).applyQuaternion(this.quat);
    return Math.atan2(-_f.x, -_f.z);
  }
  // 기울어진 정도 (0 = 수평)
  tilt() {
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    return Math.acos(clamp(_up.y, -1, 1));
  }

  // 원하는 자세(기울기)를 만들기 위한 회전 속도 목표
  _angleTarget(pitchAngle, rollAngle, out) {
    const h = this.heading();
    _qd.setFromAxisAngle(AY, h);
    _qa.setFromAxisAngle(AX, pitchAngle);
    _qb.setFromAxisAngle(AZ, rollAngle);
    _qd.multiply(_qa).multiply(_qb);
    // 지금 자세 → 원하는 자세 차이 (몸체 기준)
    _qe.copy(this.quat).invert().multiply(_qd);
    const s = _qe.w < 0 ? -1 : 1;
    out.set(_qe.x, _qe.y, _qe.z).multiplyScalar(2 * s * this.p.angleGain);
    return out;
  }

  // 높이 잡기 (촬영 모드, 그리고 앵글·아크로 모드의 '높이 고정')
  //  스틱 위아래 = 오르내리는 속도, 손 떼면 그 높이에 멈춤
  _holdHeight(lyRaw) {
    const P = this.p;
    if (!this._holdPrev) this.holdY = this.pos.y; // 방금 켜졌으면 지금 높이를 기억
    this._holdOn = true;
    const ly = Math.abs(lyRaw) < 0.06 ? 0 : lyRaw;
    let vzT;
    if (ly !== 0) {
      vzT = ly > 0 ? ly * P.camMaxClimb : ly * P.camMaxDescent;
      this.holdY = this.pos.y + this.vel.y * 0.35; // 손 뗐을 때 멈출 자리 (조금 앞서 잡아서 출렁임 줄임)
    } else {
      vzT = clamp((this.holdY - this.pos.y) * 1.5, -P.camMaxDescent, P.camMaxClimb);
    }
    const az = (vzT - this.vel.y) * 4.5;
    const cosT = Math.max(0.5, Math.cos(this.tilt()));
    // 땅에 있을 때 스틱을 안 올리면 뜨지 않음
    if (this.onGround && ly <= 0.1) { this.holdY = this.pos.y; return 0; }
    return (P.mass * (G + az)) / cosT;
  }

  // 조종기 입력 → 추력과 회전 힘 명령
  // input: { lx, ly, rx, ry, mode }  (각 -1 ~ 1)
  _controller(input) {
    const P = this.p;
    const rateTarget = _v2;
    let thrustCmd = 0;

    if (input.mode === 'acro') {
      rateTarget.set(
        -expo(input.ry, P.acroExpo) * P.acroRate,
        -expo(input.lx, P.acroExpo) * P.yawRate,
        -expo(input.rx, P.acroExpo) * P.acroRate,
      );
      thrustCmd = input.hold ? this._holdHeight(input.ly) : this.throttleCurve(input.ly) * this.maxThrust;
    } else if (input.mode === 'angle') {
      this._angleTarget(-input.ry * P.maxAngle, -input.rx * P.maxAngle, rateTarget);
      rateTarget.y = -expo(input.lx, 0.2) * P.yawRate;
      thrustCmd = input.hold ? this._holdHeight(input.ly) : this.throttleCurve(input.ly) * this.maxThrust;
    } else {
      // 촬영 모드: 스틱 = 원하는 속도. 손 떼면 그 자리에 멈춤.
      const h = this.heading();
      const fx = -Math.sin(h), fz = -Math.cos(h);   // 앞 방향
      const rxv = Math.cos(h), rzv = -Math.sin(h);  // 오른쪽 방향
      // 스틱을 살짝만 밀어도 반응이 오도록 조금 키움 (끝까지 밀면 똑같이 최고 속도)
      const sF = boost(input.ry) * P.camMaxSpeed, sR = boost(input.rx) * P.camMaxSpeed;
      const tvx = fx * sF + rxv * sR, tvz = fz * sF + rzv * sR;
      // 원하는 가속도 (부드럽게 출발하고 부드럽게 멈춤)
      let ax = (tvx - this.vel.x) * 2.2, az = (tvz - this.vel.z) * 2.2;
      const aMax = G * Math.tan(P.camMaxTilt);
      const aLen = Math.hypot(ax, az);
      if (aLen > aMax) { ax *= aMax / aLen; az *= aMax / aLen; }
      // 공기 저항을 이길 만큼 더 기울이기
      const sp = Math.hypot(this.vel.x, this.vel.z);
      const dragA = (P.dragLinear + P.dragQuad * sp) / P.mass;
      ax += this.vel.x * dragA * 0.8; az += this.vel.z * dragA * 0.8;
      const aF = ax * fx + az * fz, aR = ax * rxv + az * rzv;
      const pitch = clamp(-Math.atan2(aF, G), -P.camMaxTilt, P.camMaxTilt);
      const roll = clamp(-Math.atan2(aR, G), -P.camMaxTilt, P.camMaxTilt);
      this._angleTarget(pitch, roll, rateTarget);
      rateTarget.y = -boost(input.lx) * P.camYawRate;
      thrustCmd = this._holdHeight(input.ly);
    }

    // 회전 속도 목표 → 회전 힘 (몸체 기준)
    const torqueCmd = _v;
    torqueCmd.set(
      P.inertia.x * P.rateGain.x * (rateTarget.x - this.omega.x),
      P.inertia.y * P.rateGain.y * (rateTarget.y - this.omega.y),
      P.inertia.z * P.rateGain.z * (rateTarget.z - this.omega.z),
    );
    torqueCmd.x = clamp(torqueCmd.x, -P.maxTorque.x, P.maxTorque.x);
    torqueCmd.y = clamp(torqueCmd.y, -P.maxTorque.y, P.maxTorque.y);
    torqueCmd.z = clamp(torqueCmd.z, -P.maxTorque.z, P.maxTorque.z);
    return { thrustCmd: clamp(thrustCmd, 0, this.maxThrust), torqueCmd };
  }

  step(dt, input) {
    const P = this.p;
    let thrustCmd = 0;
    const torqueCmd = _v.set(0, 0, 0);
    // 높이 잡기가 이번에 새로 켜졌는지 알기 위해 지난번 상태를 기억
    this._holdPrev = this.armed && this._holdOn;
    this._holdOn = false;
    if (this.armed) {
      const c = this._controller(input);
      thrustCmd = c.thrustCmd;
      torqueCmd.copy(c.torqueCmd);
      // 땅에 앉아 있고 추력이 약하면 몸을 비틀지 않음
      if (this.onGround && thrustCmd < P.mass * G * 0.5) torqueCmd.set(0, 0, 0);
    }

    // 모터 반응 지연
    const k = 1 - Math.exp(-dt / P.motorLag);
    this.thrust += (thrustCmd - this.thrust) * k;
    this.torque.lerp(torqueCmd, k);

    // ----- 이동 -----
    // 프로펠러 쪽으로 들어오는 바람: 위로 올라가는 중엔 힘이 약해지고, 내려가는 중엔 세짐
    // (실제 프로펠러의 성질. 이 덕분에 스로틀을 떠 있는 위치에 두면 금방 멈춤)
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    const axial = this.vel.y * Math.max(0, _up.y); // 위아래 속도만 (앞으로 날 때는 영향 없음)
    const inflow = clamp(1 - P.inflowLoss * axial, 0.6, 1.25);
    _f.copy(_up).multiplyScalar(this.thrust * inflow); // 추력은 몸체 위쪽으로
    _f.y -= P.mass * G;
    const speed = this.vel.length();
    _f.addScaledVector(this.vel, -(P.dragLinear + P.dragQuad * speed));
    this.vel.addScaledVector(_f, dt / P.mass);
    this.pos.addScaledVector(this.vel, dt);

    // ----- 회전 -----
    const I = P.inertia, w = this.omega;
    // 자이로 효과(w × Iw)까지 포함
    const gx = w.y * I.z * w.z - w.z * I.y * w.y;
    const gy = w.z * I.x * w.x - w.x * I.z * w.z;
    const gz = w.x * I.y * w.y - w.y * I.x * w.x;
    w.x += ((this.torque.x - gx - P.angularDrag * w.x) / I.x) * dt;
    w.y += ((this.torque.y - gy - P.angularDrag * w.y) / I.y) * dt;
    w.z += ((this.torque.z - gz - P.angularDrag * w.z) / I.z) * dt;
    _qa.set(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 1);
    this.quat.multiply(_qa).normalize();

    // ----- 땅 -----
    const floor = this.groundAt(this.pos.x, this.pos.z) + P.footHeight;
    if (this.pos.y <= floor) {
      if (!this.onGround && this.vel.y < -0.5) {
        this.lastImpact = -this.vel.y;
        this.events.push({ type: 'touchdown', speed: this.lastImpact });
      }
      this.pos.y = floor;
      if (this.vel.y < 0) this.vel.y = 0;
      this.onGround = true;
      // 바닥 마찰
      const fr = Math.exp(-6 * dt);
      this.vel.x *= fr; this.vel.z *= fr;
      // 추력이 몸무게보다 약하면 바닥에 평평하게 앉음
      if (this.thrust < P.mass * G * 0.9) {
        const h = this.heading();
        _qd.setFromAxisAngle(AY, h);
        this.quat.slerp(_qd, 1 - Math.exp(-12 * dt));
        w.multiplyScalar(Math.exp(-20 * dt));
      }
    } else if (this.pos.y > floor + 0.02) {
      this.onGround = false;
    }
  }

  // 한 프레임 동안 작은 단계로 나눠서 계산 (정확하고 안정적으로)
  // 화면 한 장 시간을 똑같은 크기로 쪼개서 계산 → 매 장면 움직임이 고르게 (덜컹거림 없음)
  update(frameDt, input, maxStep = 1 / 500) {
    frameDt = Math.min(frameDt, 0.1);
    if (frameDt <= 0) return;
    const n = Math.ceil(frameDt / maxStep);
    const dt = frameDt / n;
    for (let i = 0; i < n; i++) this.step(dt, input);
  }
}
