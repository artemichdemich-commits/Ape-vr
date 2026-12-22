// Єдине джерело правди для гри. Свою логіку підключай через game.on(...) і game.state.
import * as THREE from 'three';
import { Mode } from '../shared/protocol.js';

const hand = () => ({
  input: new THREE.Quaternion(),   // орієнтація телефона після калібрування
  position: new THREE.Vector3(),   // світова позиція кисті мавпи
  velocity: new THREE.Vector3(),
  rotation: new THREE.Quaternion(),
  touching: false,
  online: false,
  rtt: null,
});

export const state = {
  mode: Mode.MENU,
  buttons: { x: false, confirm: false, buy: false },
  leftHand: hand(),
  rightHand: hand(),
  head: { yaw: 0, pitch: 0 },
  body: { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, grounded: false },
};

// Дозволені переходи: MENU → VR_LOBBY → IN_GAME, назад у MENU звідусіль.
const NEXT = { [Mode.MENU]: [Mode.VR_LOBBY], [Mode.VR_LOBBY]: [Mode.IN_GAME, Mode.MENU], [Mode.IN_GAME]: [Mode.MENU] };
const listeners = new Map();

export const game = {
  state,
  on(event, fn) { (listeners.get(event) ?? listeners.set(event, []).get(event)).push(fn); },
  emit(event, data) { for (const fn of listeners.get(event) ?? []) fn(data); },
  setMode(mode) {
    if (!NEXT[state.mode].includes(mode)) return false;
    const from = state.mode; state.mode = mode;
    for (const k in state.buttons) state.buttons[k] = false;
    this.emit('modechange', { from, to: mode });
    return true;
  },
};
window.game = game; // зручно для консолі та тестів
