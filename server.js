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
};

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

  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/') filePath = '/index.html';
  // 3D 그리기 도구(three.js)는 node_modules에서 바로 보내줌 (인터넷 없어도 동작)
  const full = filePath === '/vendor/three.module.js'
    ? path.join(__dirname, 'node_modules', 'three', 'build', 'three.module.min.js')
    : path.normalize(path.join(PUBLIC_DIR, filePath));
  if (!full.startsWith(PUBLIC_DIR) && !full.endsWith('three.module.min.js')) {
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
