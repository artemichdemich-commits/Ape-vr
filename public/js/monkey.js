// Мавпа: голова стежить за поглядом, руки тягнуться до цілей (IK на 2 кістки).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG as C } from './config.js';

const Q = () => new THREE.Quaternion(), V = () => new THREE.Vector3();

export class Monkey {
  static async load() { return new Monkey(await new GLTFLoader().loadAsync('/assets/monkey.glb')); }

  constructor(gltf) {
    this.root = new THREE.Group();
    this.model = gltf.scene;
    this.model.rotation.y = Math.PI; // обличчям у -Z, як камера
    this.model.scale.setScalar(C.SCALE);
    this.model.position.y = -C.BODY_RADIUS;
    this.root.add(this.model);
    this.furMaterials = new Set();
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      if (o.material.name === 'fur') this.furMaterials.add(o.material);
    });
    const bone = (n) => { const b = this.model.getObjectByName(n); if (!b) throw new Error('Немає кістки ' + n); return b; };
    this.neck = bone('Bone_001_00');
    this.arms = [['L_06', 'L_07', 'L_08'], ['R_024', 'R_025', 'R_026']].map(([a, b, c], i) => {
      const s = i ? 'R' : 'L';
      const arm = { upper: bone(`Bone_004_${a}`), fore: bone(`Bone_005_${b}`), hand: bone(`Bone_006_${c}`), side: i ? 1 : -1, s };
      this.root.updateMatrixWorld(true);
      const [p0, p1, p2] = [arm.upper, arm.fore, arm.hand].map((x) => x.getWorldPosition(V()));
      arm.l1 = p0.distanceTo(p1); arm.l2 = p1.distanceTo(p2);
      // кисть у нулі: пальці вперед, долоня донизу
      arm.handRest = Q().setFromUnitVectors(V().subVectors(p2, p1).normalize(), V().set(0, 0, -1)).multiply(arm.hand.getWorldQuaternion(Q()));
      return arm;
    });
    this.rest = new Map();
    this.model.traverse((o) => { if (o.isBone) this.rest.set(o, o.quaternion.clone()); });
    this.reach = (this.arms[0].l1 + this.arms[0].l2) * 0.97;
  }

  setFur(color) { for (const m of this.furMaterials) m.color.set(color); }

  shoulder(i, out) { return this.arms[i].upper.getWorldPosition(out); }

  #worldRotate(bone, delta) {
    const world = bone.getWorldQuaternion(Q()).premultiply(delta);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(Q()).invert().multiply(world));
    bone.updateMatrixWorld(true);
  }
  #aim(bone, child, target) {
    const p = bone.getWorldPosition(V());
    const cur = child.getWorldPosition(V()).sub(p).normalize();
    this.#worldRotate(bone, Q().setFromUnitVectors(cur, target.clone().sub(p).normalize()));
  }

  // bodyYaw, look {yaw,pitch} (світові), hands [{position, rotation}]
  pose(bodyYaw, look, hands) {
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.root.rotation.y = bodyYaw;
    this.root.updateMatrixWorld(true);

    const rel = THREE.MathUtils.clamp(Math.atan2(Math.sin(look.yaw - bodyYaw), Math.cos(look.yaw - bodyYaw)), -1.4, 1.4);
    const pitch = THREE.MathUtils.clamp(look.pitch, -0.8, 0.8);
    this.#worldRotate(this.neck, Q().setFromEuler(new THREE.Euler(pitch, bodyYaw + rel, 0, 'YXZ')).multiply(Q().setFromAxisAngle(V().set(0, 1, 0), -bodyYaw)));

    this.arms.forEach((a, i) => {
      const s = a.upper.getWorldPosition(V());
      const to = V().subVectors(hands[i].position, s);
      const d = THREE.MathUtils.clamp(to.length(), Math.abs(a.l1 - a.l2) + 0.01, a.l1 + a.l2 - 0.001);
      to.normalize();
      const pole = V().set(a.side, -0.8, 0.4).applyAxisAngle(V().set(0, 1, 0), bodyYaw); // лікті назовні й донизу
      pole.addScaledVector(to, -pole.dot(to)).normalize();
      const cos = (a.l1 * a.l1 + d * d - a.l2 * a.l2) / (2 * a.l1 * d);
      const elbow = s.clone().addScaledVector(to, a.l1 * cos).addScaledVector(pole, a.l1 * Math.sqrt(Math.max(0, 1 - cos * cos)));
      this.#aim(a.upper, a.fore, elbow);
      this.#aim(a.fore, a.hand, s.clone().addScaledVector(to, d));
      const world = hands[i].rotation.clone().multiply(a.handRest);
      a.hand.quaternion.copy(a.fore.getWorldQuaternion(Q()).invert().multiply(world));
      a.hand.updateMatrixWorld(true);
    });
  }

  // Точка очей: трохи попереду обличчя, обертається навколо шиї разом із головою
  eye(lookQuaternion, out) {
    return this.neck.getWorldPosition(out).add(V().set(0, 0.18 * C.SCALE, -0.19 * C.SCALE).applyQuaternion(lookQuaternion));
  }
}
