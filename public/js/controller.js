import { connect } from '../shared/net.js';
import { Msg, Mode } from '../shared/protocol.js';
import { HandSensor } from './sensors.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
$('code').value = (params.get('code') || '').toUpperCase();

const sensor = new HandSensor();
let timerId = null, net, role, mode = null, online = false, rtt = '–', seq = 0, note = '';

function render() {
  $('bar').textContent = role ? `${role === 'left' ? 'ЛІВА' : 'ПРАВА'} • ${online ? 'онлайн' : 'перепідключення…'} • ${rtt} мс` : '';
  $('join').hidden = !!mode;
  $('menu').hidden = mode !== Mode.MENU;
  $('lobby').hidden = mode !== Mode.VR_LOBBY;
  $('game').hidden = mode !== Mode.IN_GAME;
  $('bar').hidden = mode === Mode.IN_GAME;
  // X живе на лівому контролері, як на VR-гарнітурах
  $('xbtn').hidden = role !== 'left';
  $('xhint').textContent = role === 'left' ? 'X = Play' : 'Play запускається кнопкою X у лівій руці';
  $('note').textContent = note;
}

const press = (b, d) => net?.send({ t: Msg.BTN, b, d });

function onMessage(m) {
  if (m.t === Msg.JOINED) {
    target = { code: m.code, role: m.role }; role = m.role;
    localStorage.setItem(`tok:${m.code}:${m.role}`, m.token); mode ||= Mode.MENU; $('err').textContent = ''; $('wait').textContent = '';
    navigator.vibrate?.(200);
  }
  else if (m.t === Msg.ERROR) {
    $('err').textContent = m.message;
    if (m.code === 'taken') { net.close(); net = null; role = null; mode = null; }
    if (m.code === 'no-room') setTimeout(() => target && net?.send(hello()), 3000);
  }
  else if (m.t === Msg.STATE) { mode = m.mode; note = m.note || ''; }
  else if (m.t === Msg.RTT) rtt = m.ms;
  else if (m.t === Msg.HAPTIC) navigator.vibrate?.(m.ms);
  else if (m.t === Msg.CALIBRATE) {
    navigator.vibrate?.(40);
    note = 'Витягни руки вперед і тримай…';
    setTimeout(() => { sensor.calibrate(); navigator.vibrate?.(150); note = 'Відкалібровано'; render(); }, m.in);
  }
  render();
}

// Підключення: або головний телефон сам вибирає нас зі списку, або вводимо код вручну.
let target = null; // {code, role}: куди перепідключатися; null = чекаємо в списку
const name = `${/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Пристрій'} ${Math.floor(1000 + Math.random() * 9000)}`;
const hello = () => (target
  ? { t: Msg.JOIN, ...target, token: localStorage.getItem(`tok:${target.code}:${target.role}`) }
  : { t: Msg.LOBBY, name });

async function start(next) {
  try { await sensor.start(); } catch (e) { return void ($('err').textContent = e.message); }
  target = next; role = next?.role ?? null; $('err').textContent = '';
  $('wait').textContent = next ? '' : `Ти «${name}». Чекаю, поки тебе підключать…`;
  net?.close();
  net = connect({ hello, onMessage, onStatus: (s) => { online = s; render(); } });
  navigator.wakeLock?.request('screen').catch(() => {});
  document.documentElement.requestFullscreen?.().catch(() => {});
  timerId ??= setInterval(() => {
    if (!sensor.ready || !role) return;
    const q = sensor.sample();
    net?.send({ t: Msg.INPUT, s: seq++, q: [q.x, q.y, q.z, q.w].map((v) => +v.toFixed(4)) });
  }, 1000 / 60);
}
$('ready').onclick = () => start(null);
for (const button of document.querySelectorAll('[data-role]')) {
  button.onclick = () => {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4) return void ($('err').textContent = 'Введи код із 4 символів');
    start({ code, role: button.dataset.role });
  };
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && role) navigator.wakeLock?.request('screen').catch(() => {}); });

for (const el of document.querySelectorAll('[data-btn]')) {
  const b = el.dataset.btn;
  const up = () => { if (el.classList.contains('on')) { el.classList.remove('on'); press(b, 0); } };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('on'); press(b, 1); navigator.vibrate?.(20); });
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up);
}

// Свайп у меню
let startY = null;
$('menu').addEventListener('pointerdown', (e) => { startY = e.target.closest('button') ? null : e.clientY; });
$('menu').addEventListener('pointerup', (e) => {
  if (startY !== null && Math.abs(e.clientY - startY) > 40) { const b = e.clientY < startY ? 'prev' : 'next'; press(b, 1); press(b, 0); }
});

// Жести в грі: довге утримання, щоб випадковий дотик нічого не зробив
const touches = new Set(); let timer;
const rearm = () => {
  clearTimeout(timer);
  if (mode !== Mode.IN_GAME || !touches.size) return;
  const b = touches.size >= 2 ? 'menu' : 'calibrate';
  timer = setTimeout(() => { press(b, 1); press(b, 0); }, b === 'menu' ? 2000 : 1500);
};
$('game').addEventListener('pointerdown', (e) => { touches.add(e.pointerId); rearm(); });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { touches.delete(e.pointerId); rearm(); });
addEventListener('contextmenu', (e) => e.preventDefault());
