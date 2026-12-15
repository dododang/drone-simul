// 구글 실사 3D 도시 맵 (Google Photorealistic 3D Tiles)
// 진짜 도시를 사진으로 찍어 만든 3D 모델을 인터넷으로 받아 와서 보여줌
// - API 열쇠는 PC의 .env 파일 GOOGLE_MAPS_KEY 에 넣어 둠 (서버가 /api/config 로 알려줌)
// - 구글 약관상 미리 받아 저장해 둘 수 없어서, 날 때마다 실시간으로 받아 옴
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { TilesRenderer } from '/vendor/3d-tiles-renderer/index.three.js';
import {
  GoogleCloudAuthPlugin, GLTFExtensionsPlugin, ReorientationPlugin, TilesFadePlugin,
} from '/vendor/3d-tiles-renderer/index.plugins.js';
import { addSkyAndSun } from './world.js';

const DEG = Math.PI / 180;

// 출발 자리. heading = 처음 바라보는 방위 (북쪽 0°, 동쪽 90°)
export const CITIES = {
  // 사진으로 만든 3D는 땅바닥 가까이에서는 뭉개져 보여서, 탁 트인 곳이나 높은 곳에서 출발
  tokyo: { name: '도쿄 시부야', lat: 35.65950, lon: 139.70055, heading: 330, place: '시부야 스크램블 교차로 · 위로 30m 넘게 올라가 보세요' },
  nyc:   { name: '뉴욕 맨해튼', lat: 40.75916, lon: -73.97934, heading: 204, place: '록펠러 센터 전망대 옥상 (약 260m)' },
  sf:    { name: '샌프란시스코', lat: 37.80400, lon: -122.46300, heading: 285, place: '크리시 필드 (금문교가 보여요)' },
};

export async function loadGoogleCity(scene, id, { renderer, camera } = {}) {
  const city = CITIES[id];
  if (!city) throw new Error('없는 도시예요: ' + id);
  const res = await fetch('/api/config');
  const { googleKey } = await res.json();
  if (!googleKey) throw new Error('구글 맵 API 열쇠가 없어요. 드론 시뮬레이터 폴더의 .env 파일에 GOOGLE_MAPS_KEY=열쇠 를 넣어 주세요.');

  // 하늘·햇빛은 다른 맵과 같이 (멀리까지 보이게 안개는 멀리)
  const env = addSkyAndSun(scene, { fogNear: 600, fogFar: 4500 });

  // ---------- 3D 타일 ----------
  const tiles = new TilesRenderer();
  tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: googleKey, autoRefreshToken: true }));
  const draco = new DRACOLoader().setDecoderPath('/vendor/three/addons/libs/draco/gltf/');
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
  tiles.registerPlugin(new TilesFadePlugin());
  // 고른 자리가 (0, 0, 0)에 오고 위쪽이 +Y가 되도록. (이 상태로는 +Z = 북쪽, +X = 서쪽 → 아래에서 돌림)
  tiles.registerPlugin(new ReorientationPlugin({ lat: city.lat * DEG, lon: city.lon * DEG, height: 0, recenter: true }));
  tiles.errorTarget = 12;                         // 작을수록 가까이서 더 선명하게 (대신 더 많이 받아 옴)
  tiles.lruCache.maxBytesSize = 700 * 1024 * 1024; // 받아 둔 타일을 기억해 둘 크기
  tiles.setCamera(camera);
  tiles.setResolutionFromRenderer(camera, renderer);
  // 다른 맵과 똑같이 -Z = 북쪽, +X = 동쪽이 되도록 반 바퀴 돌림 (나침반·작은 지도가 맞게)
  const holder = new THREE.Group();
  holder.rotation.y = Math.PI;
  holder.add(tiles.group);
  scene.add(holder);
  holder.updateMatrixWorld(true);

  let loadError = null;
  tiles.addEventListener('load-error', (e) => {
    // 첫 묶음부터 실패하면 대개 열쇠 문제 (API가 안 켜져 있거나 잘못된 열쇠)
    if (!tiles.root) loadError = e.error;
    console.warn('타일을 받지 못했어요', e.url, e.error);
  });
  // 사진 화질 살리기
  // - 비스듬히 보는 땅·벽이 흐려지지 않게 (비등방성 필터)
  // - 사진 색이 그대로 나오게 (화면 색 보정을 끔)
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  tiles.addEventListener('load-model', ({ scene: model }) => {
    model.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m.map) { m.map.anisotropy = maxAniso; m.map.needsUpdate = true; }
        m.toneMapped = false;
      }
    });
  });

  let loadsDone = 0;
  tiles.addEventListener('tiles-load-end', () => { loadsDone++; });

  // ---------- 땅·건물 높이 찾기 (아래로 광선 쏘기) ----------
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  const DOWN = new THREE.Vector3(0, -1, 0);
  const _o = new THREE.Vector3(), _hits = [];
  // 자세한 타일이 다 오기 전에는 거친 덩어리 타일이 위에 겹쳐 남아 있어서,
  // 맞은 것들 중 충분히 자세한 타일(오차 16m 이하)을 먼저 고름
  let lastErr = Infinity; // 마지막으로 잰 타일의 거친 정도 (m, 작을수록 자세함)
  const FINE = 16;
  const _all = [];
  function castDown(x, z, fromY) {
    _o.set(x, fromY, z);
    ray.set(_o, DOWN);
    ray.far = fromY + 1000; // 바닷가는 땅 높이가 0 아래(-30m 정도)일 수 있음
    ray.firstHitOnly = false;
    _all.length = 0;
    tiles.raycast(ray, _all);
    ray.firstHitOnly = true;
    if (!_all.length) return null;
    _all.sort((a, b) => a.distance - b.distance);
    let pick = _all[0], best = Infinity;
    for (const h of _all) {
      const e = h.object.userData.tile ? h.object.userData.tile.geometricError : Infinity;
      if (e <= FINE) { pick = h; best = e; break; }
      if (h === _all[0]) best = e;
    }
    lastErr = best;
    return pick.point.y;
  }
  // 드론 물리 계산은 1초에 수백 번 땅 높이를 물어봐서, 한 장면 동안은 50cm 칸마다 한 번만 계산
  let probeY = 500;  // 이 높이에서 아래로 쏨 (드론 바로 위 → 다리 밑도 지나갈 수 있게)
  let lastGround = 0;
  const cache = new Map();
  function groundAt(x, z) {
    const key = Math.round(x * 2) + ',' + Math.round(z * 2);
    let g = cache.get(key);
    if (g === undefined) {
      g = castDown(x, z, probeY);
      // 아래에 아무것도 없으면 땅 밑에 들어간 것 (거친 타일이 자세한 타일로 바뀌며 땅이 올라온 경우)
      // → 하늘 높이에서 다시 재서 땅 위로 올려 줌
      if (g === null) g = castDown(x, z, 3000);
      if (g === null) g = lastGround; // 아직 타일이 안 왔으면 마지막으로 찾은 높이
      else lastGround = g;
      cache.set(key, g);
    }
    return g;
  }

  // ---------- 건물 벽에 부딪히기 ----------
  // 지난 장면 자리 → 지금 자리 사이에 벽이 있으면 벽 앞에서 멈춤
  const _dir = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix3();
  const RADIUS = 0.6; // 드론 반지름 (프로펠러 끝까지)
  function collide(prev, drone) {
    _dir.subVectors(drone.pos, prev);
    const len = _dir.length();
    if (len < 1e-4) return null;
    _dir.divideScalar(len);
    ray.set(prev, _dir);
    ray.far = len + RADIUS;
    _hits.length = 0;
    tiles.raycast(ray, _hits);
    const h = _hits[0];
    if (!h || !h.face) return null;
    // 벽의 바깥 방향
    _n.copy(h.face.normal).applyMatrix3(_m.getNormalMatrix(h.object.matrixWorld)).normalize();
    if (_n.dot(_dir) > 0) _n.negate();
    if (_n.y > 0.7) return null; // 거의 평평한 바닥·옥상은 땅으로 처리 (내려앉기)
    const speed = -drone.vel.dot(_n);
    drone.pos.copy(h.point).addScaledVector(_n, RADIUS);
    if (speed > 0) drone.vel.addScaledVector(_n, speed * 1.2); // 벽 쪽 속도를 없애고 살짝 튕김
    return { speed: Math.max(0, speed) };
  }

  // ---------- 카메라가 건물 속으로 안 들어가게 ----------
  // 드론 → 카메라 사이에 벽이 있으면 카메라를 벽 앞(드론 쪽)으로 당김
  const _cd = new THREE.Vector3();
  function clipCamera(target, camPos) {
    _cd.subVectors(camPos, target);
    const len = _cd.length();
    if (len < 0.3) return;
    _cd.divideScalar(len);
    ray.set(target, _cd);
    ray.far = len + 0.3;
    _hits.length = 0;
    tiles.raycast(ray, _hits);
    if (_hits.length) camPos.copy(target).addScaledVector(_cd, Math.max(0.2, _hits[0].distance - 0.3));
  }

  // ---------- 출발 준비 (출발 자리의 땅이 보일 때까지 기다림) ----------
  // 처음 받는 타일은 지구를 덩어리로 나눈 아주 거친 것이라 실제 땅보다 100m 넘게 높을 수 있음.
  // 그래서 출발 자리 위 60m에 카메라를 띄워 두고, 그 자리 타일이 충분히 자세해질 때까지 기다림
  const spawn = { x: 0, y: 0, z: 0 };
  let ready = false, readyAt = 0, tookOff = false;
  let hoverY = 300;   // 기다리는 동안 드론(카메라) 높이
  let fineCount = 0, groundSeen = false;
  const whenReady = new Promise((resolve, reject) => {
    const t0 = performance.now();
    (function check() {
      const waited = performance.now() - t0;
      if (loadError) return reject(new Error('구글 3D 타일을 받지 못했어요. API 열쇠와 "Map Tiles API" 사용 설정을 확인해 주세요. (' + (loadError.message || loadError) + ')'));
      const g = castDown(0, 0, 4000);
      if (g === null) {
        if (waited > 60000) return reject(new Error('구글 3D 타일이 너무 오래 안 와요. 인터넷 연결을 확인해 주세요.'));
        return setTimeout(check, 200);
      }
      hoverY = g + 60;
      groundSeen = true;
      // 타일 오차가 4m 이하면 충분히 자세함. 오래 걸리면 기준을 조금씩 낮춤
      const enough = lastErr <= 4 || (waited > 25000 && lastErr <= 16) || waited > 60000;
      fineCount = enough ? fineCount + 1 : 0;
      if (fineCount < 3) return setTimeout(check, 200); // 0.6초 동안 그대로면 확정
      spawn.y = g; lastGround = g;
      ready = true;
      readyAt = performance.now();
      resolve(spawn);
    })();
  });

  // ---------- 출처 (구글 약관상 꼭 표시) ----------
  const attrs = [];
  function attribution() {
    attrs.length = 0;
    tiles.getAttributions(attrs);
    const text = attrs.filter((a) => a.type === 'string').map((a) => a.value).join(' ');
    return 'Google' + (text ? ' · ' + text : '');
  }

  return {
    name: city.name,
    place: city.place,
    google: true,
    sun: env.sun, sky: env.sky,
    obstacles: [], roads: [],
    spawn,
    spawnHeading: -city.heading * DEG, // 방위 → 드론 방향 (드론 앞쪽 = -Z = 북쪽)
    viewFar: 6000,
    mapRange: 110,
    groundAt,
    collide,
    clipCamera,
    whenReady,
    get ready() { return ready; },
    get hoverY() { return hoverY; },
    // 로딩창용 진행 상황: stage 0 = 연결 중, 1 = 조각 받는 중, 2 = 땅 찾는 중
    progress() {
      if (!tiles.root) return { stage: 0, label: '', frac: 0.05 };
      const n = tiles.stats.loaded;
      if (!groundSeen) return { stage: 1, label: n + '개', frac: 0.1 + 0.3 * Math.min(1, n / 150) };
      // 타일 오차가 8000m(지구 덩어리) → 4m(건물이 보이는 수준)로 줄어드는 만큼 채움
      const e = lastErr;
      const k = Math.log(8000 / Math.max(4, Math.min(8000, e))) / Math.log(8000 / 4);
      return { stage: 2, label: e < 1e6 ? `자세한 정도 ${e < 10 ? e.toFixed(1) : Math.round(e)}m` : '', frac: 0.4 + 0.58 * k };
    },
    debug: () => ({ probeErr: (castDown(0, 0, 4000), lastErr),cacheMB: Math.round(tiles.lruCache.cachedBytes / 1e6), cacheFull: tiles.lruCache.isFull(), cacheCount: tiles.lruCache.itemSet ? tiles.lruCache.itemSet.size : null, maxSize: tiles.lruCache.maxSize, stats: tiles.stats, loadsDone, root: !!tiles.root, visible: tiles.visibleTiles.size, children: tiles.group.children.length, probe: castDown(0, 0, 2000), loadError: loadError && String(loadError) }),
    attribution: 'Google',
    attributionNow: attribution,
    follow: env.follow,
    // 매 장면: 카메라 위치에 맞춰 필요한 타일을 받아 오고, 땅 높이 기억을 비움
    // 이륙하면 출발 자리 다시 재기를 멈춤
    markTakeoff() { tookOff = true; },
    update(cam, dronePos) {
      probeY = dronePos.y + 2;
      cache.clear();
      // 이륙 전까지는 더 자세한 타일이 오면 출발 자리 땅 높이를 다시 잼 (0.5초마다)
      if (ready && !tookOff && performance.now() - readyAt > 500) {
        readyAt = performance.now();
        const g = castDown(spawn.x, spawn.z, 2000);
        if (g !== null) spawn.y = g;
      }
      cam.updateMatrixWorld();
      tiles.setResolutionFromRenderer(cam, renderer);
      tiles.update();
    },
  };
}
