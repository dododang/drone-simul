// 드론 3D 모양 (대각선 약 40cm 촬영 드론)
// 앞쪽은 -z. 앞 팔 끝에는 초록 불, 뒤에는 빨간 불이 있어서 방향을 알 수 있어요.
import * as THREE from 'three';

export function buildDroneModel() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const dark = new THREE.MeshStandardMaterial({ color: '#2b2f36', roughness: 0.5, metalness: 0.2 });
  const shell = new THREE.MeshStandardMaterial({ color: '#d7dbe0', roughness: 0.35, metalness: 0.1 });
  const motorMat = new THREE.MeshStandardMaterial({ color: '#3a3f47', roughness: 0.3, metalness: 0.6 });

  // 몸통
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.22), shell);
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.16), dark);
  top.position.y = 0.04;
  const battery = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.12), dark);
  battery.position.set(0, -0.04, 0.03);
  body.add(core, top, battery);

  // 짐벌 카메라 (앞쪽 아래)
  const gimbal = new THREE.Group();
  gimbal.position.set(0, -0.045, -0.12);
  const cam = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.04), dark);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 16),
    new THREE.MeshStandardMaterial({ color: '#0a1830', roughness: 0.1, metalness: 0.9 }));
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -0.024;
  gimbal.add(cam, lens);
  body.add(gimbal);

  // 팔 4개 + 모터 + 프로펠러
  const props = [];
  const armLen = 0.2;
  const corners = [
    [-1, -1, 'front'], [1, -1, 'front'], [-1, 1, 'back'], [1, 1, 'back'],
  ];
  const ledFront = new THREE.MeshBasicMaterial({ color: '#33ff88' });
  const ledBack = new THREE.MeshBasicMaterial({ color: '#ff3344' });
  const propMat = new THREE.MeshStandardMaterial({ color: '#1d2026', roughness: 0.6, transparent: true, opacity: 0.95 });
  const discMat = new THREE.MeshBasicMaterial({ color: '#c8ccd2', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });

  corners.forEach(([sx, sz, end], i) => {
    const x = sx * armLen * 0.72, z = sz * armLen * 0.72;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.016, armLen), dark);
    arm.position.set(x / 2, 0.005, z / 2);
    arm.lookAt(new THREE.Vector3(x, 0.005, z).add(root.position));
    body.add(arm);

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.03, 16), motorMat);
    motor.position.set(x, 0.02, z);
    motor.castShadow = true;
    body.add(motor);

    const led = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), end === 'front' ? ledFront : ledBack);
    led.position.set(x, -0.005, z + (end === 'front' ? -0.02 : 0.02));
    body.add(led);

    // 프로펠러 (멈춰 있을 때는 날개 2개, 빨리 돌면 반투명 원판)
    const prop = new THREE.Group();
    prop.position.set(x, 0.04, z);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.003, 0.014), propMat);
    blade.castShadow = true;
    prop.add(blade);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.066, 24), discMat.clone());
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(x, 0.041, z);
    body.add(prop, disc);
    // 대각선끼리 같은 방향으로 회전 (실제 쿼드콥터처럼)
    props.push({ prop, blade, disc, dir: (i === 0 || i === 3) ? 1 : -1, angle: Math.random() * 6 });
  });

  // 착륙 다리
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.05, 0.12), dark);
    leg.position.set(sx * 0.05, -0.06, 0);
    body.add(leg);
  }

  body.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = true; });

  return {
    root,
    gimbal,
    // throttle01: 0~1 모터 세기
    animate(dt, throttle01, armed) {
      const speed = armed ? 25 + throttle01 * 160 : 0; // 초당 회전(라디안)
      for (const p of props) {
        p.angle += p.dir * speed * dt;
        p.prop.rotation.y = p.angle;
        const fast = Math.min(1, speed / 60);
        p.blade.material.opacity = 0.95 - fast * 0.8;
        p.disc.material.opacity = fast * 0.28;
      }
    },
  };
}
