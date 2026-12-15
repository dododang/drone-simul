// 브이월드(국토교통부) 실사 3D 맵
// - 브이월드 웹지엘 3D 지도 3.0 (안쪽은 Cesium 엔진)을 화면 맨 아래(#vmap)에 그리고,
//   그 위에 드론·효과(three.js)를 투명하게 겹쳐 그림
// - 브이월드 3D 건물은 '공개제한' 자료라 저장하지 않고, 공식 지도 화면으로만 보여줌
// - 화면 주소는 브이월드 키에 등록한 주소(http://localhost:8080)와 같아야 함
import * as THREE from 'three';

const DEG = Math.PI / 180;

// 출발 자리. heading = 처음 바라보는 방위 (북쪽 0°, 동쪽 90°)
export const VW_MAPS = {
  // groundHint = 출발 자리 땅 높이 어림값 (지구 타원체 기준 m). 처음 오는 거친 지형의 틀린 높이를 걸러 내는 데 씀
  //   운동장(37.60395, 126.95695)은 지형 해발 102.9m, 브이월드 실측 132.4m → 차이 약 29.5m
  //   테니스장은 지형 해발 109.8m → 약 139m
  smuvw: { name: '상명대 (실사)', lat: 37.60333, lon: 126.95513, heading: 180, place: '상명대 테니스장', groundHint: 139 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function loadVworld(scene, id, { renderer, camera } = {}) {
  const spot = VW_MAPS[id];
  if (!spot) throw new Error('없는 맵이에요: ' + id);
  if (!window.vw) throw new Error('브이월드 3D 지도를 불러오지 못했어요. .env 파일의 VWORLD_KEY와 인터넷 연결을 확인해 주세요.');
  const C = window.Cesium;

  // ---------- 브이월드 지도 켜기 ----------
  const box = document.getElementById('vmap');
  box.style.display = 'block';
  const map = new vw.Map();
  map.setOption({
    mapId: 'vmap',
    initPosition: new vw.CameraPosition(new vw.CoordZ(spot.lon, spot.lat, 500), new vw.Direction(spot.heading, -30, 0)),
    logo: true,        // 브이월드 로고 (출처 표시)
    navigation: false, // 오른쪽 위 지도 버튼은 숨김 (드론 조종과 겹치니까)
  });
  map.start();
  let v = null;
  for (let i = 0; i < 300 && !v; i++) { await sleep(100); v = window.ws3d && ws3d.viewer; }
  if (!v) throw new Error('브이월드 3D 지도가 시작되지 않았어요.');
  const S = v.scene;
  // 우리가 매 장면 카메라를 정하고 직접 그림 (드론 화면과 딱 맞게)
  v.useDefaultRenderLoop = false;
  S.requestRenderMode = false;
  S.screenSpaceCameraController.enableInputs = false;

  // ---------- 가볍게 그리기 ----------
  // 고해상도 화면(배율 125%, 150% 등)에서도 화면 점 하나를 여러 번 그리지 않게
  v.useBrowserRecommendedResolution = true;
  v.resolutionScale = 1;
  // 그림자·계단 현상 줄이기(MSAA)는 무거워서 끔 (드론 그림자는 따로 그림)
  v.shadows = false;
  if ('msaaSamples' in S) S.msaaSamples = 1;
  // 지형 조각은 조금 덜 자세하게 (건물은 그대로)
  S.globe.maximumScreenSpaceError = 3;
  // 지명·경계 글씨(POI) 레이어는 드론 비행에 필요 없고 무거워서 숨김
  const hidePoi = () => {
    for (let i = 0; i < S.primitives.length; i++) {
      const p = S.primitives.get(i);
      if (p instanceof C.Cesium3DTileset && /\/poi\//i.test(String((p.resource && p.resource.url) || p.url || ''))) p.show = false;
    }
  };
  hidePoi();
  setTimeout(hidePoi, 3000); // 늦게 붙는 레이어도 한 번 더
  setTimeout(hidePoi, 10000);

  // three.js는 드론만 그리고 배경은 투명하게 (드론 하나라 해상도를 높일 필요 없음)
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = false;
  const hemi = new THREE.HemisphereLight('#dbeaff', '#5a6a4a', 1.2);
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
  sun.position.set(40, 80, 25);
  scene.add(hemi, sun, sun.target);

  // ---------- 좌표: three.js(동 +x, 위 +y, 북 -z) ↔ 지구 좌표 ----------
  const ENU = C.Transforms.eastNorthUpToFixedFrame(C.Cartesian3.fromDegrees(spot.lon, spot.lat, 0));
  const _e = new C.Cartesian3(), _carto = new C.Cartographic();
  function toEcef(x, y, z, out) { _e.x = x; _e.y = -z; _e.z = y; return C.Matrix4.multiplyByPoint(ENU, _e, out); }
  function dirToEcef(x, y, z, out) { _e.x = x; _e.y = -z; _e.z = y; return C.Matrix4.multiplyByPointAsVector(ENU, _e, out); }
  const _p = new C.Cartesian3();
  function cartoAt(x, z) { return C.Cartographic.fromCartesian(toEcef(x, 0, z, _p), C.Ellipsoid.WGS84, _carto); }

  // ---------- 땅·건물 높이 ----------
  // 건물까지 재는 sampleHeight는 지도를 한 번 더 그려서 재는 거라 무거움.
  // → 한 장면에 최대 2번만 쓰고(budget), 잰 값은 1m 칸마다 잠깐(8장면) 기억해 둠
  //   그 밖에는 가벼운 지형 높이(globe.getHeight)만 씀
  let lastGround = 0;
  const cache = new Map();
  let frameNo = 0, budget = 2;
  // 건물(sampleHeight)과 지형(globe) 중 높은 쪽. 처음엔 거친 지형이 오거나 예전 값이 남아 있을 수 있어서 둘 다 봄
  // 한국은 바닷가도 지구 모양(타원체) 기준 높이가 +20~30m라서, 10m보다 낮으면 아직 거친 지형의 틀린 값
  const MIN_VALID = 10;
  function measure(x, z, full = true) {
    const c = cartoAt(x, z);
    let a, b;
    if (full) { try { a = S.sampleHeight(c); } catch { a = undefined; } }
    b = S.globe.getHeight(c);
    // 값이 없거나 숫자가 아니면(NaN) 빼고 큰 쪽
    const ok = (n) => typeof n === 'number' && Number.isFinite(n);
    const h = Math.max(ok(a) ? a : -Infinity, ok(b) ? b : -Infinity);
    return h > MIN_VALID ? h : null;
  }
  function groundAt(x, z) {
    const key = Math.round(x) + ',' + Math.round(z);
    const e = cache.get(key);
    // 기억해 둔 값이 아직 새것이고, 건물까지 잰 값이거나 이번 장면에 더 잴 여유가 없으면 그대로 씀
    if (e && frameNo - e.f < 8 && (e.full || budget <= 0)) return e.h;
    const full = budget > 0;
    if (full) budget--;
    let h = measure(x, z, full);
    if (h === null) h = e ? e.h : lastGround; else lastGround = h;
    // 지형만 잰 값이면 예전에 건물까지 잰 값(옥상)이 더 높을 수 있으니 그쪽을 씀
    if (!full && e && e.full && e.h > h) h = e.h;
    if (cache.size > 400) cache.clear();
    cache.set(key, { h, f: frameNo, full });
    return h;
  }

  // ---------- 광선 쏘기 (벽 충돌, 카메라 당기기) ----------
  const canRay = typeof S.pickFromRay === 'function';
  const _ray = new C.Ray(), _o = new C.Cartesian3(), _d = new C.Cartesian3();
  // three 좌표 기준 from → dir(단위 벡터) 방향으로 maxDist 안에 맞은 거리 (없으면 null)
  function rayDist(from, dir, maxDist) {
    if (!canRay) return null;
    toEcef(from.x, from.y, from.z, _o);
    dirToEcef(dir.x, dir.y, dir.z, _d);
    C.Cartesian3.normalize(_d, _d);
    _ray.origin = _o; _ray.direction = _d;
    let hit;
    try { hit = S.pickFromRay(_ray, []); } catch { return null; }
    if (!hit || !hit.position) return null;
    const d = C.Cartesian3.distance(_o, hit.position);
    return d <= maxDist ? d : null;
  }
  // 광선 쏘기도 지도를 한 번 더 그리는 거라, 벽 충돌은 3장면에 한 번만 확인
  // (그 사이에 움직인 길 전체를 한 번에 검사하니까 벽을 뚫고 지나가지는 않음)
  const _dir = new THREE.Vector3();
  const RADIUS = 0.6; // 드론 반지름 (프로펠러 끝까지)
  const checkFrom = new THREE.Vector3();
  let hasCheckFrom = false;
  function collide(prev, drone) {
    if (!hasCheckFrom) { checkFrom.copy(prev); hasCheckFrom = true; }
    if (frameNo % 4 !== 0) return null;
    _dir.subVectors(drone.pos, checkFrom);
    const len = _dir.length();
    if (len < 0.05) return null;
    _dir.divideScalar(len);
    let result = null;
    // 거의 아래로 움직일 때는 땅 높이 계산이 맡음
    if (_dir.y > -0.8) {
      const d = rayDist(checkFrom, _dir, len + RADIUS);
      if (d !== null) {
        const speed = Math.max(0, drone.vel.dot(_dir));
        drone.pos.copy(checkFrom).addScaledVector(_dir, Math.max(0, d - RADIUS));
        drone.vel.addScaledVector(_dir, -speed * 1.2); // 벽 쪽 속도를 없애고 살짝 튕김
        result = { speed };
      }
    }
    checkFrom.copy(drone.pos);
    return result;
  }
  // 카메라 당기기: 4장면에 한 번만 재고, 그 사이에는 마지막으로 잰 거리를 씀
  const _cd = new THREE.Vector3();
  let clipDist = Infinity;
  function clipCamera(target, camPos) {
    _cd.subVectors(camPos, target);
    const len = _cd.length();
    if (len < 0.3) return;
    _cd.divideScalar(len);
    if (frameNo % 4 === 2) { // 벽 충돌 확인과 다른 장면에 (한 장면에 몰리지 않게)
      const d = rayDist(target, _cd, len + 0.3);
      clipDist = d === null ? Infinity : d;
    }
    if (clipDist < len + 0.3) camPos.copy(target).addScaledVector(_cd, Math.max(0.2, clipDist - 0.3));
  }

  // ---------- 드론 그림자 (땅이 three.js에 없어서 동그란 그림자를 직접 깔아 줌) ----------
  const blob = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = -1;
    scene.add(m);
    return m;
  })();

  // ---------- 출발 준비 ----------
  // 1) 해발 400m쯤 높이 떠서 지형이 어느 정도 받아질 때까지 기다림
  //    (처음 오는 거친 지형은 실제보다 200m 넘게 낮을 수 있어서, 바로 내려가면 땅속에 갇힘)
  // 2) 출발 자리 위 60m로 내려가서 건물까지 다 받아지고 높이가 그대로일 때 출발
  const spawn = { x: 0, y: 0, z: 0 };
  let ready = false, tookOff = false, hoverY = 400, stage = 0, refineAt = 0;
  let stableCount = 0, lastG = null, phase = 1, phaseAt = performance.now();
  const t0 = performance.now();
  const tilesets = () => {
    const out = [];
    for (let i = 0; i < S.primitives.length; i++) { const p = S.primitives.get(i); if (p instanceof C.Cesium3DTileset) out.push(p); }
    return out;
  };
  const allLoaded = () => S.globe.tilesLoaded && tilesets().every((t) => t.tilesLoaded);
  const whenReady = new Promise((resolve, reject) => {
    (async function check() {
      const now = performance.now(), waited = now - t0, inPhase = now - phaseAt;
      stage = 1;
      let g = measure(0, 0);
      // 어림값과 30m 넘게 다르면 아직 거친 지형 → 없는 셈 침
      if (g !== null && spot.groundHint && Math.abs(g - spot.groundHint) > 30) g = null;
      const loaded = allLoaded();
      if (phase === 1) {
        // 높이 떠서 제대로 된 땅 높이가 나올 때까지 기다림
        if (g !== null) { phase = 2; phaseAt = now; hoverY = g + 60; stage = 2; }
        else if (waited > 180000) return reject(new Error('브이월드 지형을 받지 못했어요. 인터넷 연결을 확인해 주세요.'));
        return setTimeout(check, 250);
      }
      stage = 2;
      // 더 자세한 지형이 와서 땅이 올라오면 같이 올라감 (땅속에 갇히지 않게)
      if (g !== null && g + 60 > hoverY) hoverY = g + 60;
      stableCount = g !== null && loaded && lastG !== null && Math.abs(g - lastG) < 0.2 ? stableCount + 1 : 0;
      lastG = g;
      if (stableCount >= 4 || (g !== null && inPhase > 30000)) {
        spawn.y = g; lastGround = g;
        ready = true;
        refineAt = performance.now();
        return resolve(spawn);
      }
      setTimeout(check, 250);
    })();
  });

  // 카메라를 맞출 때 쓰는 그릇
  const _cp = new C.Cartesian3(), _cdir = new C.Cartesian3(), _cup = new C.Cartesian3();
  const _f = new THREE.Vector3(), _u = new THREE.Vector3();

  return {
    name: spot.name,
    place: spot.place,
    obstacles: [], roads: [],
    spawn,
    spawnHeading: -spot.heading * DEG,
    viewFar: 4000,
    mapRange: 110,
    groundAt,
    collide: canRay ? collide : null,
    clipCamera: canRay ? clipCamera : null,
    whenReady,
    get ready() { return ready; },
    get hoverY() { return hoverY; },
    progress() {
      const s = Math.round((performance.now() - t0) / 1000);
      if (stage < 2) return { stage: 1, label: s + '초', frac: 0.1 + Math.min(0.3, s / 40) };
      return { stage: 2, label: allLoaded() ? '거의 다 됐어요' : '건물 받는 중', frac: Math.min(0.95, 0.45 + s / 30) };
    },
    attribution: '지도 © 브이월드 (국토교통부)',
    markTakeoff() { tookOff = true; },
    debug() {
      const c = cartoAt(0, 0);
      let sh; try { sh = S.sampleHeight(c); } catch (e) { sh = String(e); }
      const gl = S.globe.getHeight(c);
      return { m: measure(0, 0), sampleType: typeof sh, sample: sh, globe: gl, phase, stage, camH: v.camera.positionCartographic.height, camLat: v.camera.positionCartographic.latitude / DEG, camLon: v.camera.positionCartographic.longitude / DEG, lat: c.latitude / DEG, lon: c.longitude / DEG, globeLoaded: S.globe.tilesLoaded, hoverY, spawnY: spawn.y };
    },
    follow() {},
    // 매 장면: 드론 화면 카메라를 브이월드 카메라에 그대로 넣고 브이월드를 먼저 그림
    update(cam, dronePos) {
      frameNo++;
      // 건물까지 재는 무거운 높이 측정은 한 장면에 1번만 (나머지는 가벼운 지형 높이 + 기억해 둔 값)
      budget = 1;
      // 이륙 전에는 0.5초마다 출발 자리 높이를 다시 잼 (더 자세한 건물이 오면 맞춤)
      if (ready && !tookOff && performance.now() - refineAt > 500) {
        refineAt = performance.now();
        const g = measure(0, 0);
        if (g !== null && !(spot.groundHint && Math.abs(g - spot.groundHint) > 30)) spawn.y = g;
      }
      // 드론 그림자: 바로 아래 땅에, 높을수록 크고 옅게
      const gy = groundAt(dronePos.x, dronePos.z);
      const hgt = Math.max(0, dronePos.y - gy);
      blob.visible = hgt < 40;
      blob.position.set(dronePos.x, gy + 0.05, dronePos.z);
      blob.scale.setScalar(1.6 + hgt * 0.08);
      blob.material.opacity = Math.max(0, 1 - hgt / 40);

      cam.updateMatrixWorld();
      _f.set(0, 0, -1).applyQuaternion(cam.quaternion);
      _u.set(0, 1, 0).applyQuaternion(cam.quaternion);
      toEcef(cam.position.x, cam.position.y, cam.position.z, _cp);
      dirToEcef(_f.x, _f.y, _f.z, _cdir);
      dirToEcef(_u.x, _u.y, _u.z, _cup);
      v.camera.cancelFlight();
      v.camera.setView({ destination: _cp, orientation: { direction: C.Cartesian3.normalize(_cdir, _cdir), up: C.Cartesian3.normalize(_cup, _cup) } });
      // 화각 맞추기 (Cesium은 가로·세로 중 긴 쪽 기준)
      const fr = v.camera.frustum;
      const vf = cam.fov * DEG;
      fr.fov = cam.aspect > 1 ? 2 * Math.atan(Math.tan(vf / 2) * cam.aspect) : vf;
      fr.near = 0.2;
      v.clock.tick();
      v.render();
    },
  };
}
