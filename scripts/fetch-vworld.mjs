// 브이월드 2D데이터 API에서 실제 건물 자료(GIS건물통합정보: 모양·층수·용도)를 받아오는 도구
// 사용법: node scripts/fetch-vworld.mjs smusat
//   → scripts/raw/<지역>-bldg.json 에 저장 (git에는 안 올라감)
//   열쇠는 .env 파일의 VWORLD_KEY
// 자료 출처: 국토교통부 GIS건물통합정보 (브이월드)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const areas = JSON.parse(fs.readFileSync(path.join(here, 'areas.json'), 'utf8'));
const id = process.argv[2];
const area = areas[id];
if (!area) { console.log('지역 이름을 적어 주세요:', Object.keys(areas).join(', ')); process.exit(1); }

const env = fs.readFileSync(path.join(here, '..', '.env'), 'utf8');
const key = (env.match(/^\s*VWORLD_KEY\s*=\s*["']?([^"'\s]+)/m) || [])[1];
if (!key) { console.error('.env 파일에 VWORLD_KEY가 없어요'); process.exit(1); }
const DOMAIN = 'http://localhost:8080'; // 브이월드 키에 등록한 주소

const [S, W, N, E] = area.bbox;
// 한 번에 너무 넓게 물어보면 잘릴 수 있어서 4x4 칸으로 나눠서 받음
const DIV = 4;
const seen = new Set();
const features = [];
for (let a = 0; a < DIV; a++) for (let b = 0; b < DIV; b++) {
  const s = S + (N - S) * a / DIV, n = S + (N - S) * (a + 1) / DIV;
  const w = W + (E - W) * b / DIV, e = W + (E - W) * (b + 1) / DIV;
  for (let page = 1; page < 50; page++) {
    const url = `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LT_C_BLDGINFO&key=${key}`
      + `&domain=${encodeURIComponent(DOMAIN)}&geomFilter=BOX(${w},${s},${e},${n})&format=json&size=1000&page=${page}`
      + `&crs=EPSG:4326&geometry=true&attribute=true`;
    let j;
    for (let tries = 0; tries < 3; tries++) {
      try { j = await (await fetch(url)).json(); break; }
      catch (err) { if (tries === 2) throw err; await new Promise((r) => setTimeout(r, 1000)); }
    }
    const r = j.response;
    if (r.status === 'NOT_FOUND') break;
    if (r.status !== 'OK') { console.error('오류', JSON.stringify(r.error)); process.exit(1); }
    const fs_ = r.result.featureCollection.features;
    for (const f of fs_) {
      // 칸 경계에 걸친 건물은 두 번 올 수 있어서 모양으로 같은 건물 걸러냄
      const sig = JSON.stringify(f.geometry.coordinates).slice(0, 200);
      if (seen.has(sig)) continue;
      seen.add(sig);
      features.push({ p: f.properties, g: f.geometry });
    }
    const total = Number(r.record.total), cur = page * 1000;
    if (cur >= total) break;
  }
  process.stdout.write(`\r받는 중 ${a * DIV + b + 1}/${DIV * DIV} 칸 · 건물 ${features.length}개`);
}
console.log();
const out = path.join(here, 'raw', id + '-bldg.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ source: '국토교통부 GIS건물통합정보 (브이월드)', features }));
console.log(`저장함: ${out} (건물 ${features.length}개)`);
