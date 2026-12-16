// 드론 3D 모양 — drones.js의 model 설정으로 여러 가지를 만듦
//   body: 'slab'(촬영 드론 몸통) / 'plate'(레이싱 카본 판) / 'round'(동글동글 미니)
//   rotors: 4 또는 6, arm: 몸 가운데~모터 거리(m), propR: 프로펠러 반지름(m), blades: 날개 수
// 앞쪽은 -z. 앞 팔 LED는 흰색·초록, 뒤는 빨강이라 방향을 알 수 있어요.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DRONES } from '../drones.js';

// 카본 무늬 (빗살 짜임)
function carbonTexture() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#16181c'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 8) for (let x = 0; x < S; x += 8) {
    const on = ((x + y) / 8) % 2 === 0;
    const grad = g.createLinearGradient(x, y, x + 8, y + 8);
    grad.addColorStop(0, on ? '#2c3038' : '#1c1f24');
    grad.addColorStop(1, on ? '#1a1c21' : '#2a2e35');
    g.fillStyle = grad;
    g.fillRect(x, y, 8, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 빨리 도는 프로펠러가 남기는 흐린 원판 (끝에 포인트 색 줄)
function discTexture(accent) {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const col = new THREE.Color(accent);
  const rgb = `${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)}`;
  const grad = g.createRadialGradient(S / 2, S / 2, S * 0.08, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(40,44,52,0.15)');
  grad.addColorStop(0.75, 'rgba(60,64,72,0.45)');
  grad.addColorStop(0.92, `rgba(${rgb},0.55)`);
  grad.addColorStop(1, 'rgba(60,64,72,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 모서리가 둥근 네모를 납작하게 뽑아낸 모양
function roundedSlab(w, l, h, r, bevel) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -l / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + l - r); s.quadraticCurveTo(x + w, y + l, x + w - r, y + l);
  s.lineTo(x + r, y + l); s.quadraticCurveTo(x, y + l, x, y + l - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 8 });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, h / 2, 0);
  return geo;
}

export function buildDroneModel(renderer = null, type = 'sky') {
  const preset = DRONES[type] || DRONES.sky;
  const M = preset.model;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // ---------- 재질 ----------
  const shellMat = new THREE.MeshStandardMaterial({ color: M.shell, roughness: 0.22, metalness: 0.15 });
  const darkGloss = new THREE.MeshStandardMaterial({ color: M.canopy, roughness: 0.12, metalness: 0.4 });
  const carbon = new THREE.MeshStandardMaterial({ map: carbonTexture(), roughness: 0.35, metalness: 0.3 });
  const metal = new THREE.MeshStandardMaterial({ color: '#b9c0c8', roughness: 0.22, metalness: 0.85 });
  const accent = new THREE.MeshStandardMaterial({ color: M.accent, roughness: 0.3, metalness: 0.2, emissive: M.accent, emissiveIntensity: 0.25 });
  const glass = new THREE.MeshStandardMaterial({ color: '#0b1726', roughness: 0.05, metalness: 0.95 });
  const ledWhite = new THREE.MeshBasicMaterial({ color: '#e8fbff', toneMapped: false });
  const ledGreen = new THREE.MeshBasicMaterial({ color: '#39ff8e', toneMapped: false });
  const ledRed = new THREE.MeshBasicMaterial({ color: '#ff2a3a', toneMapped: false });
  const strobeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true });

  const bs = M.bodyScale || 1;
  let footHeight = 0.2, fpvOffset = new THREE.Vector3(0, 0, -0.3), armStart = 0.08, armY = 0.03;
  let gimbal = null;

  // ---------- 몸통 ----------
  if (M.body === 'slab') {
    const W = 0.26 * bs, L = 0.46 * bs, H = 0.07 * bs;
    body.add(new THREE.Mesh(roundedSlab(W, L, H, 0.07 * bs, 0.025 * bs), shellMat));
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), darkGloss);
    canopy.scale.set(0.085 * bs, 0.04 * bs, 0.14 * bs);
    canopy.position.set(0, 0.058 * bs, 0.03 * bs);
    body.add(canopy);
    for (const sx of [-1, 1]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018 * bs, 0.3 * bs), accent);
      stripe.position.set(sx * (W / 2 + 0.023 * bs), 0, 0.02 * bs);
      body.add(stripe);
    }
    const sensor = new THREE.Mesh(new THREE.BoxGeometry(0.16 * bs, 0.035 * bs, 0.02), glass);
    sensor.position.set(0, 0.02 * bs, -(L / 2 + 0.02 * bs));
    body.add(sensor);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.CircleGeometry(0.009 * bs, 16), ledWhite);
      eye.position.set(sx * 0.045 * bs, 0.02 * bs, -(L / 2 + 0.0315 * bs));
      eye.rotation.y = Math.PI;
      body.add(eye);
    }
    const battery = new THREE.Mesh(roundedSlab(0.15 * bs, 0.26 * bs, 0.04 * bs, 0.03 * bs, 0.01), carbon);
    battery.position.set(0, -0.07 * bs, 0.05 * bs);
    body.add(battery);
    for (const sx of [-1, 1]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.12 * bs, 8), darkGloss);
      ant.position.set(sx * 0.07 * bs, 0.1 * bs, 0.2 * bs);
      ant.rotation.z = sx * 0.25;
      ant.rotation.x = 0.35;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.008 * bs, 8, 6), accent);
      tip.position.set(0, 0.06 * bs, 0);
      ant.add(tip);
      body.add(ant);
    }
    footHeight = 0.21 * bs; // 다리 끝 공(0.195 + 0.014)까지
    armStart = 0.08 * bs;
    armY = 0.03 * bs;
    fpvOffset.set(0, -0.02 * bs, -(L / 2 + 0.08));
  } else if (M.body === 'plate') {
    // 레이싱: 카본 판 두 장 + 기둥 + 위에 배터리, 앞에 FPV 카메라
    const bottom = new THREE.Mesh(roundedSlab(0.09, 0.2, 0.006, 0.02, 0), carbon);
    const top = new THREE.Mesh(roundedSlab(0.07, 0.15, 0.004, 0.015, 0), carbon);
    top.position.y = 0.035;
    body.add(bottom, top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.032, 8), accent);
      post.position.set(sx * 0.028, 0.018, sz * 0.06);
      body.add(post);
    }
    const battery = new THREE.Mesh(roundedSlab(0.05, 0.11, 0.035, 0.01, 0.004), darkGloss);
    battery.position.set(0, 0.058, 0.02);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.04, 0.012), accent);
    strap.position.set(0, 0.058, 0.02);
    body.add(battery, strap);
    // FPV 카메라 (위로 25도 들림)
    const pod = new THREE.Group();
    pod.position.set(0, 0.02, -0.085);
    pod.rotation.x = 25 * Math.PI / 180;
    const camBox = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.028, 0.028), darkGloss);
    const lensR = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.011, 0.014, 16), metal);
    lensR.rotation.x = Math.PI / 2;
    lensR.position.z = -0.02;
    pod.add(camBox, lensR);
    body.add(pod);
    // 꼬리 안테나
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.09, 8), accent);
    ant.position.set(0, 0.06, 0.1);
    ant.rotation.x = 0.9;
    body.add(ant);
    footHeight = 0.045; // 모터 아래 LED 줄까지 땅에 안 닿게
    armStart = 0.03;
    armY = 0.004;
    fpvOffset.set(0, 0.02, -0.11);
  } else {
    // 미니: 동글동글 몸통 + 큰 눈
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), shellMat);
    shell.scale.set(0.085, 0.045, 0.1);
    body.add(shell);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), darkGloss);
    dome.scale.set(0.05, 0.03, 0.06);
    dome.position.set(0, 0.03, 0.01);
    body.add(dome);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.CircleGeometry(0.011, 16), ledWhite);
      eye.position.set(sx * 0.025, 0.006, -0.0985);
      eye.rotation.y = Math.PI;
      eye.rotation.x = -0.15;
      body.add(eye);
    }
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.087, 0.004, 8, 40), accent);
    band.rotation.x = Math.PI / 2;
    band.scale.set(1, 1.17, 1);
    body.add(band);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), darkGloss);
      foot.position.set(sx * 0.04, -0.05, sz * 0.045);
      body.add(foot);
    }
    footHeight = 0.06;
    armStart = 0.06;
    armY = 0.0;
    fpvOffset.set(0, 0.01, -0.12);
  }
  // 위 깜빡이 (흰 불빛)
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(M.body === 'slab' ? 0.012 * bs : 0.007, 12, 8), strobeMat);
  strobe.position.set(0, M.body === 'slab' ? 0.118 * bs : M.body === 'plate' ? 0.08 : 0.06, M.body === 'slab' ? 0.1 * bs : 0.06);
  body.add(strobe);

  // ---------- 짐벌 카메라 (촬영 드론) ----------
  if (M.gimbal) {
    gimbal = new THREE.Group();
    gimbal.position.set(0, -0.08 * bs, -0.17 * bs);
    gimbal.scale.setScalar(bs);
    const yoke = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.007, 8, 24, Math.PI), metal);
    yoke.rotation.z = Math.PI;
    yoke.position.y = 0.01;
    const camHead = new THREE.Mesh(roundedSlab(0.07, 0.07, 0.045, 0.015, 0.008), darkGloss);
    camHead.position.y = -0.025;
    const lensRing = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.03, 24), metal);
    lensRing.rotation.x = Math.PI / 2;
    lensRing.position.set(0, -0.025, -0.045);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 24), glass);
    lens.position.set(0, -0.025, -0.0605);
    lens.rotation.y = Math.PI;
    const glint = new THREE.Mesh(new THREE.RingGeometry(0.012, 0.016, 24, 1, 0.3, 1.4), new THREE.MeshBasicMaterial({ color: '#6fb6ff', toneMapped: false }));
    glint.position.set(0, -0.025, -0.0615);
    glint.rotation.y = Math.PI;
    gimbal.add(yoke, camHead, lensRing, lens, glint);
    body.add(gimbal);
  } else {
    gimbal = new THREE.Group();
    body.add(gimbal);
  }

  // ---------- 팔 + 모터 + 프로펠러 ----------
  const props = [];
  const ARM = M.arm, PROP_R = M.propR;
  const k = PROP_R / 0.17; // 모터 크기 비율
  const bladeMat = new THREE.MeshStandardMaterial({ color: '#1b1e24', roughness: 0.4, metalness: 0.2, transparent: true, opacity: 1 });
  const tipMat = new THREE.MeshStandardMaterial({ color: M.accent, roughness: 0.4, transparent: true, opacity: 1 });
  const discTex = discTexture(M.accent);
  // 팔 방향 (위에서 봤을 때 각도, 앞 = -z = 270°)
  let angles;
  if (M.rotors === 6) angles = [0, 60, 120, 180, 240, 300].map((a) => a * Math.PI / 180);
  else angles = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => Math.atan2(sz, sx) + (sz < 0 && M.body === 'slab' ? -sx * 0.12 : 0));

  angles.forEach((ang, i) => {
    const front = Math.sin(ang) < -0.3;
    const mx = Math.cos(ang) * ARM, mz = Math.sin(ang) * ARM;
    const my = armY;
    const armLen = ARM - armStart;
    let arm;
    if (M.body === 'plate') arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.006, 0.022), carbon);
    else if (M.body === 'round') arm = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, armLen, 10), shellMat);
    else arm = new THREE.Mesh(new THREE.CylinderGeometry(0.014 * k, 0.024 * k, armLen, 12), carbon);
    if (M.body !== 'plate') arm.rotation.z = Math.PI / 2;
    const holder = new THREE.Group();
    holder.position.set(Math.cos(ang) * (armStart + armLen / 2), my - 0.005, Math.sin(ang) * (armStart + armLen / 2));
    holder.rotation.y = -ang;
    holder.add(arm);
    // 팔 아래 LED 줄
    const ledMat = front ? (Math.cos(ang) < 0 ? ledWhite : ledGreen) : ledRed;
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(armLen * 0.7, 0.005, 0.008), ledMat);
    ledStrip.position.set(armLen * 0.05, -0.012 - 0.008 * k, 0);
    holder.add(ledStrip);
    body.add(holder);

    // 모터
    const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * k, 0.036 * k, 0.02 * k, 20), carbon);
    mount.position.set(mx, my - 0.012 * k, mz);
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * k, 0.032 * k, 0.04 * k, 24), metal);
    bell.position.set(mx, my + 0.018 * k, mz);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * k, 0.026 * k, 0.012 * k, 20), accent);
    cap.position.set(mx, my + 0.044 * k, mz);
    body.add(mount, bell, cap);

    // 프로펠러 보호대 (미니)
    if (M.guards) {
      const guard = new THREE.Mesh(new THREE.TorusGeometry(PROP_R + 0.012, 0.005, 8, 40), shellMat);
      guard.rotation.x = Math.PI / 2;
      guard.position.set(mx, my + 0.05 * k, mz);
      body.add(guard);
    }

    // 프로펠러: 멈춰 있을 때는 날개, 빨리 돌면 흐린 원판
    const prop = new THREE.Group();
    prop.position.set(mx, my + 0.052 * k, mz);
    const dir = i % 2 === 0 ? 1 : -1;
    for (let b = 0; b < M.blades; b++) {
      const h = new THREE.Group();
      h.rotation.y = b * Math.PI * 2 / M.blades;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(PROP_R - 0.02 * k, 0.004 * k, 0.03 * k), bladeMat);
      blade.position.x = (PROP_R - 0.02 * k) / 2 + 0.015 * k;
      blade.rotation.x = 0.18 * dir;
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.025 * k, 0.0045 * k, 0.03 * k), tipMat);
      tip.position.x = PROP_R - 0.01 * k;
      tip.rotation.x = blade.rotation.x;
      h.add(blade, tip);
      prop.add(h);
    }
    const disc = new THREE.Mesh(new THREE.CircleGeometry(PROP_R + 0.005, 40),
      new THREE.MeshBasicMaterial({ map: discTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(mx, my + 0.053 * k, mz);
    body.add(prop, disc);
    props.push({ prop, disc, dir, angle: Math.random() * 6 });
  });

  // ---------- 착륙 다리 (U자 썰매) ----------
  if (M.skids) {
    for (const sx of [-1, 1]) {
      const path = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.07, -0.06, -0.12),
        new THREE.Vector3(sx * 0.13, -0.19, -0.14),
        new THREE.Vector3(sx * 0.13, -0.195, 0.0),
        new THREE.Vector3(sx * 0.13, -0.19, 0.14),
        new THREE.Vector3(sx * 0.07, -0.06, 0.12),
      ].map((v) => v.multiplyScalar(bs)));
      body.add(new THREE.Mesh(new THREE.TubeGeometry(path, 24, 0.009 * bs, 8, false), darkGloss));
      for (const z of [-0.1, 0.1]) {
        const foot = new THREE.Mesh(new THREE.SphereGeometry(0.014 * bs, 10, 8), carbon);
        foot.position.set(sx * 0.13 * bs, -0.195 * bs, z * bs);
        body.add(foot);
      }
    }
  }

  body.traverse((o) => { if (o.isMesh && !o.material.transparent && !o.material.isMeshBasicMaterial) { o.castShadow = true; o.receiveShadow = true; } });

  // 금속·광택이 반짝이도록 드론에만 '스튜디오 조명' 반사를 넣음 (건물·땅에는 영향 없음)
  if (renderer) {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    for (const m of [shellMat, darkGloss, carbon, metal, accent, glass, bladeMat, tipMat]) {
      m.envMap = env;
      m.envMapIntensity = 0.7;
      m.needsUpdate = true;
    }
  }

  let t = 0;
  const ledColors = [ledWhite, ledGreen, ledRed].map((m) => [m, m.color.clone()]);
  return {
    root,
    gimbal,
    footHeight,
    fpvOffset,
    size: preset.size,
    // throttle01: 0~1 모터 세기
    animate(dt, throttle01, armed) {
      t += dt;
      const speed = armed ? 25 + throttle01 * 160 : 0; // 초당 회전(라디안)
      const fast = Math.min(1, speed / 60);
      for (const p of props) {
        p.angle += p.dir * speed * dt;
        p.prop.rotation.y = p.angle;
        p.disc.material.opacity = fast * 0.9;
      }
      bladeMat.opacity = 1 - fast * 0.85;
      tipMat.opacity = 1 - fast * 0.85;
      // 위 깜빡이: 시동 켜지면 1.2초에 두 번씩 반짝
      const ph = t % 1.2;
      strobeMat.opacity = armed ? ((ph < 0.06 || (ph > 0.16 && ph < 0.22)) ? 1 : 0.08) : 0.25;
      // 팔 LED: 시동 꺼져 있으면 천천히 숨 쉬듯 밝아졌다 어두워짐
      const glow = armed ? 1 : 0.35 + 0.3 * (1 + Math.sin(t * 2.5));
      for (const [mat, base] of ledColors) mat.color.copy(base).multiplyScalar(glow);
    },
  };
}
