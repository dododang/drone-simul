// 드론 시뮬레이터 서버
// - public/ 폴더의 화면 파일을 보내주고
// - 휴대폰(조종기)에서 온 신호를 PC 화면으로 바로 넘겨줍니다.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
};

// node_modules 안에서 화면으로 보내줄 수 있는 폴더
const VENDOR = [
  ['/vendor/three/addons/', path.join(__dirname, 'node_modules', 'three', 'examples', 'jsm')],
  ['/vendor/3d-tiles-renderer/', path.join(__dirname, 'node_modules', '3d-tiles-renderer', 'build')],
];

// API 열쇠: .env 파일에서 읽음 (바꾸면 서버를 다시 켤 필요 없이 바로 반영)
//   GOOGLE_MAPS_KEY = 구글 실사 3D,  VWORLD_KEY = 브이월드
function envKey(name) {
  if (process.env[name]) return process.env[name].trim();
  try {
    const text = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    const m = text.match(new RegExp('^\\s*' + name + '\\s*=\\s*["\']?([^"\'\\s]+)', 'm'));
    return m ? m[1] : '';
  } catch { return ''; }
}
const googleKey = () => envKey('GOOGLE_MAPS_KEY');

// 같은 와이파이에서 휴대폰이 접속할 수 있는 PC 주소 찾기
function lanAddresses() {
  const skip = /vethernet|virtualbox|vmware|wsl|loopback|docker|hyper-v|bluetooth/i;
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (skip.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        list.push({ name, address: a.address });
      }
    }
  }
  // 집 와이파이에서 흔한 192.168.x.x 를 먼저
  // 와이파이를 가장 먼저, 그다음 흔한 사설 주소 순서
  list.sort((a, b) => score(b) - score(a));
  return list;
  function score({ name, address: ip }) {
    let s = /wi-?fi|wlan|wireless|무선/i.test(name) ? 10 : 0;
    if (ip.startsWith('192.168.')) s += 3;
    else if (ip.startsWith('10.')) s += 2;
    else if (ip.startsWith('172.')) s += 1;
    return s;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  // PC 화면이 QR 코드를 그릴 때 쓰는 정보
  if (url.pathname === '/api/info') {
    const addrs = lanAddresses();
    const host = url.searchParams.get('host') || (addrs[0] && addrs[0].address) || 'localhost';
    const controllerUrl = `http://${host}:${PORT}/controller.html`;
    const qr = await QRCode.toDataURL(controllerUrl, { margin: 1, width: 360 });
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ controllerUrl, qr, addresses: addrs }));
    return;
  }

  // 구글 실사 3D 맵 열쇠 (.env 파일에 GOOGLE_MAPS_KEY=... 로 넣어 둠)
  if (url.pathname === '/api/config') {
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ googleKey: googleKey(), vworldKey: envKey('VWORLD_KEY') }));
    return;
  }

  // 브이월드 3D 지도 시작 스크립트: 열쇠를 붙여서 대신 받아 줌
  // (이 스크립트는 document.write로 다른 파일을 불러서, 화면에 처음부터 <script>로 넣어야 함)
  if (url.pathname === '/api/vworld-init.js') {
    try {
      const origin = url.searchParams.get('domain') || `http://localhost:${PORT}`;
      const r = await fetch(`https://map.vworld.kr/js/webglMapInit.js.do?version=3.0&apiKey=${encodeURIComponent(envKey('VWORLD_KEY'))}&domain=${encodeURIComponent(origin)}`);
      res.writeHead(r.ok ? 200 : 502, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
      res.end(await r.text());
    } catch (e) {
      res.writeHead(502, { 'Content-Type': MIME['.js'] });
      res.end(`console.error(${JSON.stringify('브이월드 스크립트를 못 받았어요: ' + e.message)})`);
    }
    return;
  }

  // 브이월드 위성사진 조각: 열쇠를 붙여 대신 받아서 바로 넘겨줌 (저장하지 않음)
  // /api/vworld-sat/{z}/{y}/{x}
  const sat = url.pathname.match(/^\/api\/vworld-sat\/(\d+)\/(\d+)\/(\d+)$/);
  if (sat) {
    const [, z, y, x] = sat;
    try {
      const r = await fetch(`https://api.vworld.kr/req/wmts/1.0.0/${encodeURIComponent(envKey('VWORLD_KEY'))}/Satellite/${z}/${y}/${x}.jpeg`,
        { headers: { Referer: `http://localhost:${PORT}/` } });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !type.startsWith('image/')) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('위성사진을 못 받았어요 ' + r.status + ' ' + (type.startsWith('image/') ? '' : (await r.text()).slice(0, 200)));
        return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('위성사진을 못 받았어요: ' + e.message);
    }
    return;
  }

  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/') filePath = '/index.html';
  // 3D 그리기 도구(three.js 등)는 node_modules에서 바로 보내줌
  let full, base = PUBLIC_DIR;
  const vendor = VENDOR.find(([prefix]) => filePath.startsWith(prefix));
  if (filePath === '/vendor/three.module.js') {
    full = base = path.join(__dirname, 'node_modules', 'three', 'build', 'three.module.min.js');
  } else if (vendor) {
    base = vendor[1];
    full = path.normalize(path.join(base, filePath.slice(vendor[0].length)));
  } else {
    full = path.normalize(path.join(PUBLIC_DIR, filePath));
  }
  if (!full.startsWith(base)) {
    res.writeHead(403);
    res.end();
    return;
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('파일을 찾을 수 없어요');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

// ---------- 실시간 연결 ----------
// role=screen     : PC 화면
// role=controller : 휴대폰 조종기
const wss = new WebSocketServer({ server, perMessageDeflate: false });
const screens = new Set();
const controllers = new Set();

function sendTo(set, msg) {
  const text = typeof msg === 'string' ? msg : JSON.stringify(msg);
  for (const ws of set) if (ws.readyState === 1) ws.send(text);
}

function broadcastStatus() {
  sendTo(screens, { type: 'status', controllers: controllers.size });
  sendTo(controllers, { type: 'status', screens: screens.size });
}

wss.on('connection', (ws, req) => {
  const role = new URL(req.url, 'http://localhost').searchParams.get('role');
  if (ws._socket && ws._socket.setNoDelay) ws._socket.setNoDelay(true); // 지연 줄이기

  if (role === 'screen') screens.add(ws);
  else controllers.add(ws);
  console.log(`[연결] ${role === 'screen' ? 'PC 화면' : '휴대폰 조종기'} (화면 ${screens.size}, 조종기 ${controllers.size})`);
  broadcastStatus();

  ws.on('message', (data) => {
    const text = data.toString();
    if (role === 'screen') {
      // 화면 → 조종기 (예: 진동, 상태 표시)
      sendTo(controllers, text);
      return;
    }
    // 지연 측정용 핑은 서버가 바로 돌려줌
    if (text.startsWith('{"type":"ping"')) {
      ws.send(text.replace('"ping"', '"pong"'));
      return;
    }
    sendTo(screens, text);
  });

  ws.on('close', () => {
    screens.delete(ws);
    controllers.delete(ws);
    console.log(`[끊김] (화면 ${screens.size}, 조종기 ${controllers.size})`);
    broadcastStatus();
  });
});

// 서버를 두 번 켰을 때 알아보기 쉬운 안내
function onListenError(err) {
  if (err.code === 'EADDRINUSE') {
    console.log('');
    console.log('  서버가 이미 다른 창에서 켜져 있어요.');
    console.log(`  그 창을 그대로 쓰시면 돼요: http://localhost:${PORT}`);
    console.log('  (새로 켜고 싶으면 먼저 켠 검은 창을 닫고 다시 실행하세요)');
    console.log('');
    process.exit(0);
  }
  throw err;
}
server.on('error', onListenError);
wss.on('error', () => {}); // 같은 오류가 두 번 나오지 않게

server.listen(PORT, '0.0.0.0', () => {
  const addrs = lanAddresses();
  console.log('');
  console.log('  드론 시뮬레이터 서버가 켜졌어요');
  console.log(`  PC 화면:   http://localhost:${PORT}`);
  if (addrs[0]) console.log(`  휴대폰:    http://${addrs[0].address}:${PORT}/controller.html`);
  console.log('');
});
