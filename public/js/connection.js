// 서버와의 실시간 연결 (끊기면 자동으로 다시 연결)
export function connect(role, { onMessage, onOpen, onClose } = {}) {
  let ws = null;
  let closedByUser = false;
  let retryTimer = null;

  function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/?role=${role}`);
    ws.onopen = () => onOpen && onOpen();
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      onMessage && onMessage(msg);
    };
    ws.onclose = () => {
      onClose && onClose();
      if (!closedByUser) {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(open, 1000);
      }
    };
    ws.onerror = () => {};
  }
  open();

  return {
    send(obj) {
      if (ws && ws.readyState === 1) {
        ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
        return true;
      }
      return false;
    },
    get connected() { return !!ws && ws.readyState === 1; },
    close() { closedByUser = true; ws && ws.close(); },
  };
}
