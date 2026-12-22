// Пересування руками: кисть чіпляється за поверхню, тіло рухається у протилежний бік.
import * as THREE from 'three';
import { CONFIG as C } from './config.js';

export class Locomotion {
  hands = [0, 1].map(() => ({ pos: new THREE.Vector3(), normal: new THREE.Vector3(), planted: false, init: false }));
  #history = []; #pushing = false;

  constructor(world, state, onTouch) { this.world = world; this.body = state.body; this.onTouch = onTouch; this.respawn(); }

  respawn() {
    this.body.position.fromArray(C.SPAWN); this.body.velocity.set(0, 0, 0);
    this.hands.forEach((h) => (h.init = h.planted = false));
    this.#history = []; this.#pushing = false; this.#prev = null;
  }

  // offsets: бажані позиції кистей відносно центра тіла (world axes)
  step(dt, offsets, active) {
    const { position, velocity } = this.body;
    const move = new THREE.Vector3(); let planted = 0;

    this.hands.forEach((h, i) => {
      const target = position.clone().add(offsets[i]);
      if (!h.init) { h.pos.copy(target); h.init = true; }
      if (!active) { h.pos.copy(target); h.planted = false; return; }
      if (h.planted) {
        // відпускаємо, щойно рука відводиться від поверхні або задалеко тягнеться
        if (target.clone().sub(h.pos).dot(h.normal) > 0.03 || target.distanceTo(h.pos) > 0.9) h.planted = false;
      }
      if (!h.planted) {
        const hit = this.world.segment(h.pos, target) || this.world.segment(position, target);
        const next = target.clone();
        let normal = null;
        if (hit) { next.copy(hit.point).addScaledVector(hit.normal, C.HAND_RADIUS); normal = hit.normal; }
        normal = this.world.pushOut(next, C.HAND_RADIUS) || normal;
        h.pos.copy(next);
        if (normal && target.clone().sub(next).dot(normal) < 0.005) {
          h.planted = true; h.normal.copy(normal); this.onTouch?.(i);
        }
      }
      if (h.planted) { move.add(h.pos).sub(target); planted++; }
    });

    const before = position.clone();
    if (planted) {
      move.divideScalar(planted).clampLength(0, C.MAX_LAUNCH * dt);
      this.#collide(position.add(move));
      velocity.subVectors(position, before).divideScalar(dt);
      this.#history.push(velocity.clone()); if (this.#history.length > 8) this.#history.shift();
      this.#pushing = true;
    } else {
      if (this.#pushing) { // відрив: швидкість = середня за останні кадри, але не більше 4 м/с
        const v = this.#history.reduce((s, x) => s.add(x), new THREE.Vector3()).divideScalar(this.#history.length || 1);
        velocity.copy(v.multiplyScalar(C.PUSH_GAIN).clampLength(0, C.MAX_LAUNCH));
        this.#history = []; this.#pushing = false;
      }
      velocity.y = Math.max(velocity.y - C.GRAVITY * dt, -C.MAX_FALL);
      const normal = this.#collide(position.addScaledVector(velocity, dt));
      this.body.grounded = !!normal && normal.y > 0.6;
      if (normal) {
        const into = velocity.dot(normal);
        if (into < 0) velocity.addScaledVector(normal, -into);
        if (this.body.grounded) velocity.multiplyScalar(Math.exp(-8 * dt)); // тертя об землю
      }
    }
    if (position.y < -60) this.respawn();
  }

  #collide(next) {
    const hit = this.world.segment(this.#prev ?? next, next); // захист від проскакування крізь стіни
    if (hit) next.copy(hit.point).addScaledVector(hit.normal, C.BODY_RADIUS);
    const normal = this.world.pushOut(next, C.BODY_RADIUS) || hit?.normal || null;
    (this.#prev ??= new THREE.Vector3()).copy(next);
    return normal;
  }
  #prev = null;
}
