// OpenStreetMap에서 실제 동네의 건물·도로·공원 자료를 받아오는 도구
// 사용법: node scripts/fetch-osm.mjs smu
//   → scripts/raw/smu.json 에 원본 저장
// 지역 목록은 scripts/areas.json (동네를 넓힐 때 여기에 범위만 추가)
// 지도 자료 © OpenStreetMap contributors (ODbL)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const areas = JSON.parse(fs.readFileSync(path.join(here, 'areas.json'), 'utf8'));
const id = process.argv[2];
const area = areas[id];
if (!area) {
  console.log('지역 이름을 적어 주세요:', Object.keys(areas).join(', '));
  process.exit(1);
}

const [s, w, n, e] = area.bbox;
const bb = `${s},${w},${n},${e}`;
const query = `[out:json][timeout:120];
(
  way["building"](${bb});
  relation["building"](${bb});
  way["highway"](${bb});
  way["leisure"~"park|pitch|garden|playground|track"](${bb});
  way["landuse"~"grass|forest|park|recreation_ground|meadow"](${bb});
  way["natural"~"wood|scrub|grassland|water"](${bb});
  relation["natural"~"wood|water"](${bb});
  way["waterway"](${bb});
  way["amenity"~"parking|school|university"](${bb});
);
out body;
>;
out skel qt;`;

const servers = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

for (const url of servers) {
  try {
    console.log(`받는 중… (${url})`);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'drone-sim-osm-fetch/0.1' },
      body: 'data=' + encodeURIComponent(query),
      signal: AbortSignal.timeout(180000),
    });
    if (!res.ok) throw new Error('응답 ' + res.status);
    const text = await res.text();
    const out = path.join(here, 'raw', id + '.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text);
    const data = JSON.parse(text);
    console.log(`저장함: ${out} (${(text.length / 1e6).toFixed(1)}MB, 요소 ${data.elements.length}개)`);
    process.exit(0);
  } catch (err) {
    console.log('실패:', err.message);
  }
}
process.exit(1);
