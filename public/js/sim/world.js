// 3D 세상: 하늘, 잔디밭, 이착륙장, 나무, 건물, 빛과 그림자
import * as THREE from 'three';

// 매번 같은 모양이 나오도록 정해진 난수
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// 땅 위에 얇게 까는 것(길, 이착륙장)이 잔디와 겹쳐서 깜빡이지 않게
// '항상 땅보다 앞에 그려라'는 표시. 숫자가 클수록 더 위에 그려짐 (교차로처럼 겹칠 때)
function onGround(level) {
  return { polygonOffset: true, polygonOffsetFactor: -level * 2, polygonOffsetUnits: -level * 4 };
}

function grassTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#5d8a3e';
  g.fillRect(0, 0, S, S);
  const r = rng(7);
  for (let i = 0; i < 9000; i++) {
    const l = 30 + r() * 22;
    g.fillStyle = `hsl(${88 + r() * 22}, ${32 + r() * 18}%, ${l}%)`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  // 큰 얼룩 (멀리서 봐도 거리감이 느껴지게)
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '40,70,25' : '120,150,70'},0.10)`;
    g.beginPath();
    g.arc(r() * S, r() * S, 20 + r() * 60, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function padTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#3b4148';
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#f2c94c';
  g.lineWidth = 18;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 30, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#ffffff';
  g.font = 'bold 260px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('H', S / 2, S / 2 + 10);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function skyDome() {
  const geo = new THREE.SphereGeometry(900, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color('#3f7fcf') },
      horizon: { value: new THREE.Color('#cfe3f2') },
      ground: { value: new THREE.Color('#9fb7a0') },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; varying vec3 vDir;
      void main(){ float h = vDir.y;
        vec3 c = h > 0.0 ? mix(horizon, top, pow(min(h*1.6,1.0), 0.7)) : mix(horizon, ground, min(-h*4.0,1.0));
        gl_FragColor = vec4(c,1.0); }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -1;
  return m;
}

// 하늘 + 햇빛 + 그림자 (잔디밭 맵과 도시 맵이 같이 씀)
export function addSkyAndSun(scene, { quality = 1, fogNear = 120, fogFar = 520 } = {}) {
  scene.fog = new THREE.Fog('#cfe3f2', fogNear, fogFar);
  const sky = skyDome();
  scene.add(sky);

  // ----- 빛 -----
  const hemi = new THREE.HemisphereLight('#dbeaff', '#4a5d3a', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
  sun.position.set(40, 80, 25);
  sun.castShadow = true;
  const sm = quality >= 1 ? 4096 : quality > 0.7 ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -45; sc.right = sc.top = 45;
  sc.near = 1; sc.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  // 그림자 카메라의 가로·세로 방향 (three.js가 해에서 내려다볼 때 쓰는 방향과 똑같이)
  const SUN_OFFSET = new THREE.Vector3(40, 80, 25);
  const SUN_DIR = SUN_OFFSET.clone().normalize();
  const SUN_U = new THREE.Vector3(0, 1, 0).cross(SUN_DIR).normalize();
  const SUN_V = SUN_DIR.clone().cross(SUN_U);
  const texel = (sc.right - sc.left) / sm;
  const _snap = new THREE.Vector3();
  return {
    sun, sky,
    // 그림자가 드론 주변에서 선명하게 보이도록 해를 따라다니게.
    // 단, 그림자 픽셀 한 칸 단위로만 움직여서 그림자 가장자리가 지글거리지 않게 함
    follow(target) {
      const a = Math.round(target.dot(SUN_U) / texel) * texel;
      const b = Math.round(target.dot(SUN_V) / texel) * texel;
      const c = target.dot(SUN_DIR);
      _snap.copy(SUN_U).multiplyScalar(a).addScaledVector(SUN_V, b).addScaledVector(SUN_DIR, c);
      sun.target.position.copy(_snap);
      sun.position.copy(_snap).add(SUN_OFFSET);
      sky.position.copy(target);
    },
  };
}

export function buildWorld(scene, { quality = 1 } = {}) {
  const env = addSkyAndSun(scene, { quality });

  // ----- 땅 -----
  const grass = grassTexture();
  grass.repeat.set(120, 120);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2000, 2000),
    new THREE.MeshStandardMaterial({ map: grass, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // 이착륙장
  const pad = new THREE.Mesh(
    new THREE.CircleGeometry(2.2, 48),
    new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.9, ...onGround(3) }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.005; // 땅에 거의 붙여서 깔기 (드론이 원판 속에 묻히지 않게)
  pad.receiveShadow = true;
  scene.add(pad);

  // 길 (거리감과 방향 잡는 데 도움)
  const roadMat = new THREE.MeshStandardMaterial({ color: '#8c8577', roughness: 1, ...onGround(1) });
  const roadMat2 = new THREE.MeshStandardMaterial({ color: '#8c8577', roughness: 1, ...onGround(2) });
  const road1 = new THREE.Mesh(new THREE.PlaneGeometry(4, 600), roadMat);
  road1.rotation.x = -Math.PI / 2;
  road1.position.set(14, 0.02, -150);
  road1.receiveShadow = true;
  const road2 = new THREE.Mesh(new THREE.PlaneGeometry(600, 4), roadMat2);
  road2.rotation.x = -Math.PI / 2;
  road2.position.set(0, 0.025, -90);
  road2.receiveShadow = true;
  scene.add(road1, road2);

  const r = rng(42);
  const obstacles = []; // 다음 단계(충돌)에서 쓸 정보

  // ----- 건물 (마을) -----
  const bMat = [
    new THREE.MeshStandardMaterial({ color: '#d9d2c5', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ color: '#b9c3cc', roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: '#c98f6b', roughness: 0.9 }),
  ];
  const roofMat = new THREE.MeshStandardMaterial({ color: '#59606a', roughness: 0.8 });
  const town = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const w = 6 + r() * 8, d = 6 + r() * 8, h = 4 + r() * (i < 6 ? 22 : 9);
    const x = 26 + (i % 5) * 16 + r() * 4, z = -110 - Math.floor(i / 5) * 18 + r() * 4;
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bMat[i % 3]);
    b.position.set(x, h / 2, z);
    b.castShadow = b.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.4, d + 0.4), roofMat);
    roof.position.set(x, h + 0.2, z);
    roof.castShadow = true;
    town.add(b, roof);
    obstacles.push({ type: 'box', x, z, w, d, h: h + 0.4 });
  }
  scene.add(town);

  // ----- 나무 (한 번에 그려서 가볍게) -----
  const trees = [];
  // 숲 몇 군데 + 흩어진 나무
  const clusters = [[-60, -40, 35, 90], [70, 40, 30, 60], [-30, 90, 40, 70], [-120, -150, 50, 90]];
  for (const [cx, cz, rad, n] of clusters) {
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, dd = Math.sqrt(r()) * rad;
      trees.push([cx + Math.cos(a) * dd, cz + Math.sin(a) * dd]);
    }
  }
  for (let i = 0; i < 160; i++) {
    const a = r() * Math.PI * 2, dd = 25 + r() * 300;
    trees.push([Math.cos(a) * dd, Math.sin(a) * dd]);
  }
  const ok = trees.filter(([x, z]) =>
    Math.hypot(x, z) > 18 &&                                  // 이착륙장 주변은 비우기
    !(x > 18 && x < 112 && z < -100 && z > -210) &&            // 마을
    Math.abs(x - 14) > 4 && Math.abs(z + 90) > 4);              // 길
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const leafGeo = new THREE.ConeGeometry(1, 1, 8);
  leafGeo.translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 }), ok.length);
  const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: '#2f5d2c', roughness: 0.95 }), ok.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const col = new THREE.Color();
  ok.forEach(([x, z], i) => {
    const h = 6 + r() * 9, rad = h * (0.22 + r() * 0.08), th = h * 0.28;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28);
    m.compose(p.set(x, 0, z), q, s.set(1, th, 1));
    trunks.setMatrixAt(i, m);
    m.compose(p.set(x, th * 0.8, z), q, s.set(rad, h - th * 0.8, rad));
    leaves.setMatrixAt(i, m);
    leaves.setColorAt(i, col.setHSL(0.28 + r() * 0.06, 0.4 + r() * 0.15, 0.22 + r() * 0.1));
    obstacles.push({ type: 'tree', x, z, r: rad, h });
  });
  trunks.castShadow = leaves.castShadow = true;
  leaves.receiveShadow = true;
  scene.add(trunks, leaves);

  // ----- 덤불·돌·풀숲 (낮게 날 때 지나가는 게 눈에 보여서 속도감이 남) -----
  // 그림자는 끄고 한 번에 그려서 가볍게
  const clutter = [
    { n: 900, geo: new THREE.IcosahedronGeometry(1, 0), color: [0.27, 0.42, 0.15], size: [0.3, 0.7], squash: 0.7, sink: 0.25 }, // 덤불
    { n: 500, geo: new THREE.DodecahedronGeometry(1, 0), color: [0.08, 0.05, 0.36], size: [0.12, 0.4], squash: 0.6, sink: 0.35 },  // 돌
    { n: 2200, geo: new THREE.ConeGeometry(0.5, 1, 4), color: [0.25, 0.45, 0.2], size: [0.15, 0.35], squash: 1.6, sink: 0 },      // 풀숲
  ];
  const freeSpot = (x, z) =>
    Math.hypot(x, z) > 4 &&
    !(x > 18 && x < 112 && z < -100 && z > -210) &&
    Math.abs(x - 14) > 3 && Math.abs(z + 90) > 3;
  for (const c of clutter) {
    const mesh = new THREE.InstancedMesh(c.geo, new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), c.n);
    let i = 0;
    while (i < c.n) {
      // 가까운 곳에 더 많이 (먼 곳은 안 보이니까)
      const a = r() * Math.PI * 2, dd = 5 + Math.pow(r(), 1.6) * 260;
      const x = Math.cos(a) * dd, z = Math.sin(a) * dd;
      if (!freeSpot(x, z)) continue;
      const sz = c.size[0] + r() * (c.size[1] - c.size[0]);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28);
      m.compose(p.set(x, sz * (c.squash - c.sink) * 0.5, z), q, s.set(sz, sz * c.squash, sz));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, col.setHSL(c.color[0] + (r() - 0.5) * 0.05, c.color[1], c.color[2] * (0.75 + r() * 0.4)));
      i++;
    }
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // ----- 거리 표시 깃발 (10m, 25m, 50m) -----
  const poleMat = new THREE.MeshStandardMaterial({ color: '#e0e0e0' });
  const flagMat = new THREE.MeshStandardMaterial({ color: '#ff6b3d', side: THREE.DoubleSide });
  for (const [x, z] of [[0, -10], [0, -25], [0, -50], [10, 0], [-10, 0], [0, 10]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6), poleMat);
    pole.position.set(x, 1.25, z);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.4), flagMat);
    flag.position.set(x + 0.3, 2.3, z);
    pole.castShadow = flag.castShadow = true;
    scene.add(pole, flag);
  }

  return {
    sun: env.sun, sky: env.sky, obstacles,
    spawn: { x: 0, y: 0, z: 0 },
    groundAt: () => 0,
    // 작은 지도에 그릴 길 (가운데 x,z / 너비 w(x방향) / 길이 d(z방향))
    roads: [
      { x: 14, z: -150, w: 4, d: 600 },
      { x: 0, z: -90, w: 600, d: 4 },
    ],
    follow: env.follow,
  };
}
