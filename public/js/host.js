import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { StereoEffect } from 'three/addons/effects/StereoEffect.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { connect } from '../shared/net.js';
import { Msg, Mode } from '../shared/protocol.js';
import { CONFIG as C } from './config.js';
import { game, state } from './state.js';
import { loadWorld } from './world.js';
import { Monkey } from './monkey.js';
import { Locomotion } from './physics.js';
import { startCameraTracking } from './camtrack.js';

const $ = (id) => document.getElementById(id);
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const AXIS_X = new THREE.Vector3(1, 0, 0), AXIS_Y = new THREE.Vector3(0, 1, 0);

// ---------- сцена ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.xr.enabled = true;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d12);
scene.fog = new THREE.Fog(0x0b0d12, 25, 90);
scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x3a2c22, 2.2));
const sun = new THREE.DirectionalLight(0xffe2c0, 1.4); sun.position.set(3, 10, 5); scene.add(sun);
const camera = new THREE.PerspectiveCamera(80, 1, 0.04, 300);
const rig = new THREE.Group(); rig.add(camera); scene.add(rig);
const stereo = new StereoEffect(renderer);
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize); resize();

// ---------- меню ----------
let coins = 100, selected = 0, note = 'Завантаження карти…', ready = false;
const items = [
  { label: '▶ Почати (VR)', run: () => game.setMode(Mode.VR_LOBBY) },
  { label: 'Біла шерсть', color: '#ffffff', price: 0, owned: true },
  { label: 'Рожева шерсть', color: '#ff8fc0', price: 30 },
  { label: 'Фіолетова шерсть', color: '#9a5cff', price: 50 },
  { label: 'Зелена шерсть', color: '#58c46a', price: 40 },
];
let monkey, loco, track = null;

function renderMenu() {
  $('menu').hidden = state.mode !== Mode.MENU;
  $('note').textContent = `Монети: ${coins}. ${note}`;
  $('items').replaceChildren(...items.map((it, i) => {
    const li = document.createElement('li');
    li.textContent = it.label + (it.color && !it.owned ? ` — ${it.price} мон.` : it.color ? ' ✓' : '');
    li.className = i === selected ? 'sel' : '';
    li.onclick = () => { selected = i; act('confirm'); };
    return li;
  }));
}
function act(button) {
  if (!ready) return;
  const it = items[selected];
  if (button === 'prev') selected = (selected + items.length - 1) % items.length;
  else if (button === 'next') selected = (selected + 1) % items.length;
  else if (button === 'buy' && it.color && !it.owned) {
    if (coins >= it.price) { coins -= it.price; it.owned = true; monkey.setFur(it.color); note = 'Куплено!'; game.emit('buy', it); }
    else note = 'Не вистачає монет';
  } else if (button === 'confirm') {
    if (it.run) return it.run();
    if (it.owned) { monkey.setFur(it.color); note = 'Одягнуто'; } else note = 'Натисни «Купити»';
  }
  renderMenu(); broadcast();
}

// ---------- телефони поруч ----------
function renderNearby(phones) {
  const rows = phones.map((ph) => {
    const row = document.createElement('div');
    row.append(`📱 ${ph.name} `);
    for (const [role, text] of [['left', 'Підключити ліву'], ['right', 'Підключити праву']]) {
      const b = document.createElement('button');
      b.textContent = text;
      b.onclick = () => net.send({ t: Msg.ASSIGN, id: ph.id, role });
      row.append(b);
    }
    return row;
  });
  $('nearby').replaceChildren(...(rows.length ? rows : ['Шукаю телефони у твоїй мережі…']));
}

// ---------- мережа ----------
const session = JSON.parse(sessionStorage.getItem('room') || '{}');
const hands = { left: state.leftHand, right: state.rightHand };
let hostRtt = null;
const net = connect({
  hello: () => ({ t: Msg.CREATE, ...session }),
  onStatus: (s) => { if (!s) hostRtt = null; },
  onMessage(m) {
    if (m.t === Msg.CREATED) {
      Object.assign(session, { code: m.code, token: m.token });
      sessionStorage.setItem('room', JSON.stringify(session));
      $('code').textContent = m.code;
      $('link').href = $('link').textContent = `${location.origin}/c?code=${m.code}`;
    } else if (m.t === Msg.NEARBY) renderNearby(m.phones);
    else if (m.t === Msg.PEER) { hands[m.role].online = m.online; if (!m.online) hands[m.role].rtt = null; broadcast(); }
    else if (m.t === Msg.RTT) { if (m.role === 'host') hostRtt = m.ms; else hands[m.role].rtt = m.ms; }
    else if (m.t === Msg.INPUT) hands[m.role].input.fromArray(m.q).normalize();
    else if (m.t === Msg.BTN) onButton(m.b, !!m.d, m.role);
  },
});
const broadcast = () => net.send({ t: Msg.STATE, mode: state.mode, note: state.mode === Mode.MENU ? `${items[selected].label} • ${coins} мон.` : '' });

function onButton(name, down, role) {
  if (name === 'x' && role === 'right') return;
  if (name in state.buttons) state.buttons[name] = down;
  game.emit('button', { name, down, role });
  if (!down) return;
  if (name === 'calibrate') return calibrate();
  if (name === 'menu') return void game.setMode(Mode.MENU);
  if (state.mode === Mode.MENU) act(name);
  else if (state.mode === Mode.VR_LOBBY && name === 'x') game.setMode(Mode.IN_GAME);
}

let calibrating = false;
function calibrate() {
  if (calibrating) return;
  calibrating = true; net.send({ t: Msg.CALIBRATE, in: 3000 });
  setTimeout(() => { calibrating = false; track?.calibrate(); lookZero(); playYaw = C.SPAWN_YAW; }, 3000);
}

// ---------- погляд: WebXR → камера → гіроскоп хоста → миша ----------
const mouse = { yaw: 0, pitch: 0 };
let playYaw = C.SPAWN_YAW, gyro = null, gyroZero = 0, useStereo = false;
const lookQ = Q();
function lookZero() { mouse.yaw = mouse.pitch = 0; if (gyro) gyroZero = new THREE.Euler().setFromQuaternion(gyro, 'YXZ').y; }

function onOrientation(e) { // стандартне перетворення DeviceOrientation для камери
  if (e.beta === null) return;
  const d = Math.PI / 180;
  gyro ??= Q();
  gyro.setFromEuler(new THREE.Euler(e.beta * d, (e.alpha || 0) * d, -e.gamma * d, 'YXZ'))
    .multiply(new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2))
    .multiply(Q().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -(screen.orientation?.angle || 0) * d));
}

function updateLook(dt) {
  if (renderer.xr.isPresenting) {
    const e = new THREE.Euler().setFromQuaternion(renderer.xr.getCamera().quaternion, 'YXZ');
    state.head.yaw = e.y; state.head.pitch = e.x; playYaw = e.y;
  } else if (useStereo && gyro) {
    const e = new THREE.Euler().setFromQuaternion(gyro, 'YXZ');
    state.head.yaw = C.SPAWN_YAW + e.y - gyroZero; state.head.pitch = e.x; playYaw = state.head.yaw;
  } else {
    let yaw = mouse.yaw, pitch = mouse.pitch;
    if (track && performance.now() - track.seen < 500) {
      yaw += THREE.MathUtils.clamp(track.head.yaw * C.HEAD_GAIN, -1.3, 1.3);
      pitch += THREE.MathUtils.clamp(track.head.pitch * C.HEAD_GAIN, -0.8, 0.8);
    }
    // дивишся далеко вбік → тіло повертається слідом
    const over = Math.abs(yaw) - C.TURN_DEADZONE;
    if (over > 0 && state.mode === Mode.IN_GAME) playYaw += Math.sign(yaw) * Math.min(over, 0.7) * C.TURN_SPEED * dt;
    state.head.yaw = playYaw + yaw; state.head.pitch = pitch;
  }
  const d = Math.atan2(Math.sin(state.head.yaw - state.body.yaw), Math.cos(state.head.yaw - state.body.yaw));
  state.body.yaw += d * (1 - Math.exp(-6 * dt)); // тіло плавно наздоганяє голову
  lookQ.setFromEuler(new THREE.Euler(state.head.pitch, state.head.yaw, 0, 'YXZ'));
}

let drag = null;
renderer.domElement.addEventListener('pointerdown', (e) => (drag = e));
addEventListener('pointerup', () => (drag = null));
addEventListener('pointermove', (e) => {
  if (!drag) return;
  mouse.yaw -= (e.clientX - drag.clientX) * 0.004;
  mouse.pitch = THREE.MathUtils.clamp(mouse.pitch - (e.clientY - drag.clientY) * 0.004, -1.2, 1.2);
  drag = e;
});

// ---------- руки ----------
const pitchQ = Q().setFromAxisAngle(AXIS_X, C.NEUTRAL_PITCH);
function handOffsets() {
  const frame = Q().setFromAxisAngle(AXIS_Y, playYaw);
  return [state.leftHand, state.rightHand].map((h, i) => {
    h.rotation.copy(frame).multiply(pitchQ).multiply(h.input);
    const reach = V().set(0, 0, -monkey.reach * 0.92).applyQuaternion(h.rotation);
    const w = track && performance.now() - track.seen < 500 ? track.wrists[i] : null;
    if (w) {
      const neutral = V().set(0, 0, -monkey.reach * 0.92).applyQuaternion(frame.clone().multiply(pitchQ));
      const seen = V().set(w.x, w.y, w.z).multiplyScalar(C.CAMERA_GAIN * C.SCALE).applyQuaternion(frame).add(neutral);
      reach.lerp(seen, C.CAMERA_BLEND);
    }
    reach.clampLength(0, monkey.reach);
    return monkey.shoulder(i, V()).add(reach).sub(state.body.position);
  });
}

// ---------- перемикання режимів ----------
let playPanel, mirror;
function makePanel() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#1b120e'; g.fillRect(0, 0, 512, 256);
  g.strokeStyle = '#c2562f'; g.lineWidth = 12; g.strokeRect(6, 6, 500, 244);
  g.fillStyle = '#f3e6d6'; g.textAlign = 'center';
  g.font = 'bold 110px system-ui'; g.fillText('▶ PLAY', 256, 140);
  g.font = '44px system-ui'; g.fillText('натисни X', 256, 215);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 0.5), new THREE.MeshBasicMaterial({ map: tex, fog: false, side: THREE.DoubleSide }));
}
game.on('modechange', ({ from, to }) => {
  if (to === Mode.VR_LOBBY) { loco.respawn(); playYaw = state.body.yaw = C.SPAWN_YAW; lookZero(); }
  playPanel.visible = to === Mode.VR_LOBBY;
  if (to === Mode.IN_GAME) net.send({ t: Msg.HAPTIC, ms: 200 });
  $('tools').hidden = to === Mode.IN_GAME;
  renderMenu(); broadcast();
});

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyX' && state.mode === Mode.VR_LOBBY) game.setMode(Mode.IN_GAME);
  else if (e.code === 'KeyC') calibrate();
  else if (e.code === 'Escape') game.setMode(Mode.MENU);
  else if (state.mode === Mode.MENU) {
    const b = { ArrowUp: 'prev', ArrowDown: 'next', Enter: 'confirm', KeyB: 'buy' }[e.code];
    if (b) act(b);
  }
});

$('bCal').onclick = calibrate;
$('bCam').onclick = async () => {
  $('bCam').disabled = true; note = 'Запускаю камеру…'; renderMenu();
  try { track = await startCameraTracking($('cam')); note = 'Камера працює. Зроби калібрування.'; }
  catch (e) { note = 'Камера недоступна: ' + e.message; $('bCam').disabled = false; }
  renderMenu();
};
$('bStereo').onclick = async () => {
  if (useStereo) { useStereo = false; playYaw = state.head.yaw; resize(); return; }
  const D = window.DeviceOrientationEvent;
  if (D?.requestPermission && (await D.requestPermission()) !== 'granted') return;
  addEventListener('deviceorientation', onOrientation);
  useStereo = true; setTimeout(lookZero, 500);
  document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  if (state.mode === Mode.MENU && ready) game.setMode(Mode.VR_LOBBY);
};
navigator.xr?.isSessionSupported('immersive-vr').then((ok) => {
  if (!ok) return;
  const b = VRButton.createButton(renderer);
  $('bXR').hidden = false; $('bXR').onclick = () => { b.click(); if (state.mode === Mode.MENU && ready) game.setMode(Mode.VR_LOBBY); };
  b.style.display = 'none'; document.body.append(b);
});
let xrX = false;
function pollXRButtons() { // фізична кнопка X на VR-контролері
  const src = [...(renderer.xr.getSession()?.inputSources ?? [])].find((s) => s.handedness === 'left');
  const down = !!src?.gamepad?.buttons[4]?.pressed;
  if (down !== xrX) { xrX = down; onButton('x', down, 'left'); }
}

// ---------- цикл ----------
const clock = new THREE.Timer();
const prevHand = [V(), V()];
function frame(time) {
  clock.update(time);
  const dt = Math.min(clock.getDelta(), 1 / 30);
  if (!ready) return;
  track?.update();
  if (renderer.xr.isPresenting) pollXRButtons();
  updateLook(dt);

  monkey.root.position.copy(state.body.position);
  monkey.root.rotation.y = state.body.yaw; monkey.root.updateMatrixWorld(true);
  const offsets = handOffsets();
  const steps = Math.ceil(dt / (1 / 120));
  for (let i = 0; i < steps; i++) loco.step(dt / steps, offsets, state.mode === Mode.IN_GAME);
  monkey.root.position.copy(state.body.position);

  [state.leftHand, state.rightHand].forEach((h, i) => {
    h.position.copy(loco.hands[i].pos); h.touching = loco.hands[i].planted;
    h.velocity.subVectors(h.position, prevHand[i]).divideScalar(dt || 1); prevHand[i].copy(h.position);
  });
  monkey.pose(state.body.yaw, state.head, [state.leftHand, state.rightHand]);

  if (state.mode === Mode.MENU) { // у меню камера дивиться на мавпу спереду
    const p = state.body.position;
    rig.position.set(0, 0, 0);
    camera.position.set(p.x - Math.sin(C.SPAWN_YAW) * 2.2 - 0.6, p.y + 0.7, p.z - Math.cos(C.SPAWN_YAW) * 2.2);
    camera.lookAt(p.x - 0.6, p.y + 0.35, p.z);
  } else if (renderer.xr.isPresenting) {
    const eye = monkey.eye(lookQ, V());
    rig.position.add(eye.sub(renderer.xr.getCamera().position)); // голова XR = очі мавпи
  } else {
    rig.position.set(0, 0, 0);
    monkey.eye(lookQ, camera.position); camera.quaternion.copy(lookQ);
  }
  game.emit('update', dt);
  if (useStereo && !renderer.xr.isPresenting) stereo.render(scene, camera); else renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);

setInterval(() => {
  const line = (n, h) => `${n}: ${h.online ? (h.rtt ?? '…') + ' мс' : 'не підключено'}`;
  $('status').textContent = `${state.mode}\n${line('Ліва', state.leftHand)}\n${line('Права', state.rightHand)}\nХост: ${hostRtt ?? '…'} мс`;
}, 500);

// ---------- завантаження ----------
renderMenu();
try {
  const world = await loadWorld(scene, (e) => { if (e.total) { $('note').textContent = `Карта: ${Math.round((e.loaded / e.total) * 100)}%`; } });
  monkey = await Monkey.load(); scene.add(monkey.root);
  loco = new Locomotion(world, state, (i) => net.send({ t: Msg.HAPTIC, role: i ? 'right' : 'left', ms: 25 }));
  const forward = V().set(-Math.sin(C.SPAWN_YAW), 0, -Math.cos(C.SPAWN_YAW));
  const side = V().set(-forward.z, 0, forward.x);
  const spawn = V().fromArray(C.SPAWN);
  playPanel = makePanel(); playPanel.visible = false;
  playPanel.position.copy(spawn).addScaledVector(forward, 2).add(V().set(0, 0.6, 0));
  playPanel.rotation.y = C.SPAWN_YAW; scene.add(playPanel);
  mirror = new Reflector(new THREE.PlaneGeometry(1.8, 1.8), { textureWidth: 512, textureHeight: 512, color: 0x999999 });
  mirror.position.copy(spawn).addScaledVector(forward, 2.2).addScaledVector(side, 1.6).add(V().set(0, 0.55, 0));
  mirror.lookAt(spawn.x, mirror.position.y, spawn.z); scene.add(mirror);
  state.body.yaw = C.SPAWN_YAW;
  ready = true; note = 'Підключи два телефони.'; renderMenu(); window.ready = true;
} catch (e) {
  console.error(e); note = 'Помилка завантаження: ' + e.message; renderMenu();
}
