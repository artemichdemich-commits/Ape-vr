// WebSocket з автоматичним перепідключенням.
import { Msg } from './protocol.js';
export function connect({ hello, onMessage, onStatus }) {
  let ws, delay = 500, stopped = false;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const send = (m) => { if (ws?.readyState === 1 && ws.bufferedAmount < 4096) ws.send(JSON.stringify(m)); };
  function open() {
    ws = new WebSocket(url);
    ws.onopen = () => { delay = 500; onStatus?.(true); send(hello()); };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === Msg.PING) send({ t: Msg.PONG, ts: m.ts }); else onMessage(m);
    };
    ws.onclose = (e) => {
      onStatus?.(false);
      if (stopped || e.code === 4000) return; // 4000: роль забрала інша вкладка
      setTimeout(open, delay); delay = Math.min(delay * 2, 5000);
    };
  }
  open();
  // телефон повернувся з фону: не чекаємо на таймер браузера
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ws.readyState === 3 && !stopped) open(); });
  return { send, close() { stopped = true; ws.close(); } };
}
