// Спільний протокол сервера, телефонів і хоста. Усі повідомлення: JSON з полем t.
export const PROTOCOL_VERSION = 1;
export const Mode = Object.freeze({ MENU: 'MENU', VR_LOBBY: 'VR_LOBBY', IN_GAME: 'IN_GAME' });
export const Role = Object.freeze({ HOST: 'host', LEFT: 'left', RIGHT: 'right' });
export const Msg = Object.freeze({
  LOBBY: 'lobby',     // телефон → server {name}: «я вільний джойстик»
  NEARBY: 'nearby',   // server → host {phones:[{id,name}]} з тієї самої мережі
  ASSIGN: 'assign',   // host → server {id, role}: кнопка «Підключити»
  CREATE: 'create',   // host → server {code?, token?}
  CREATED: 'created', // server → host {code, token}
  JOIN: 'join',       // phone → server {code, role, token?}
  JOINED: 'joined',   // server → phone {code, role, token}
  PEER: 'peer',       // server → host {role, online}
  PING: 'ping',       // server → all {ts}
  PONG: 'pong',       // all → server {ts}
  RTT: 'rtt',         // server → client + host {role, ms}
  INPUT: 'in',        // phone → host {s, q:[x,y,z,w]}   (role додає сервер)
  BTN: 'btn',         // phone → host {b, d:0|1}
  STATE: 'state',     // host → phones {mode, coins, item, note}
  CALIBRATE: 'calib', // host → phones {in: мс}
  HAPTIC: 'haptic',   // host → phones {role?, ms}
  ERROR: 'error',     // server → client {code, message}
});
// Кнопки: x, confirm, buy, prev, next, menu, calibrate
export const BUTTONS = ['x', 'confirm', 'buy', 'prev', 'next', 'menu', 'calibrate'];
