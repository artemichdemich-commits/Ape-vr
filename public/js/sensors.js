// Орієнтація телефона → кватерніон руки з калібруванням нуля та фільтром шуму.
// Позицію НЕ інтегруємо з акселерометра: вона дрейфує на метри за секунди.
import * as THREE from 'three';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const WORLD = new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2); // Z-вгору → Y-вгору
const FLAT = new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2);
const RAD = Math.PI / 180;

export class HandSensor {
  raw = new THREE.Quaternion();
  out = new THREE.Quaternion();
  ready = false;
  #yaw = new THREE.Quaternion(); #pitch = new THREE.Quaternion(); #roll = new THREE.Quaternion();
  #euler = new THREE.Euler(); #last = 0;

  async start() {
    const D = window.DeviceOrientationEvent;
    if (!D) throw new Error('У цьому браузері немає датчиків руху');
    if (D.requestPermission && (await D.requestPermission()) !== 'granted') // iOS
      throw new Error('Дозволь доступ до датчиків руху');
    addEventListener('deviceorientation', (e) => {
      if (e.beta === null) return;
      this.#euler.set(e.beta * RAD, e.gamma * RAD, (e.alpha || 0) * RAD, 'ZXY');
      this.raw.setFromEuler(this.#euler).premultiply(WORLD);
      if (!this.ready) { this.ready = true; this.calibrate(); this.out.copy(this.#target()); }
    });
  }

  // Поточне положення стає нулем: руки прямо перед собою, телефони екраном догори.
  calibrate() {
    const f = new THREE.Vector3(0, 1, 0).applyQuaternion(this.raw); // верх телефона
    this.#yaw.setFromAxisAngle(Y, -Math.atan2(-f.x, -f.z));
    this.#pitch.setFromAxisAngle(X, -Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)));
    this.#roll.identity();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.#target());
    this.#roll.setFromAxisAngle(Z, -Math.atan2(right.y, right.x));
    this.out.copy(this.#target());
  }

  #target() {
    return this.raw.clone().premultiply(this.#yaw).premultiply(this.#pitch).multiply(FLAT).multiply(this.#roll);
  }

  // Адаптивний фільтр: сильне згладжування в спокої, мала затримка під час різкого руху.
  sample(now = performance.now()) {
    const dt = Math.min((now - this.#last) / 1000, 0.1); this.#last = now;
    const t = this.#target(), angle = this.out.angleTo(t);
    if (angle > 0.004) this.out.slerp(t, 1 - Math.exp(-dt * (10 + angle * 120))); // мертва зона ≈0.2°
    return this.out;
  }
}
