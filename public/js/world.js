// Карта та зіткнення (BVH по всіх трикутниках карти).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';

export async function loadWorld(scene, onProgress) {
  const gltf = await new GLTFLoader().loadAsync('/assets/map.glb', onProgress);
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.material.side = THREE.DoubleSide;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', o.geometry.getAttribute('position').clone());
    g.setIndex(o.geometry.index.clone());
    parts.push(g.applyMatrix4(o.matrixWorld));
  });
  scene.add(gltf.scene);
  return new World(new MeshBVH(mergeGeometries(parts)));
}

export class World {
  #ray = new THREE.Ray(); #hit = {}; #d = new THREE.Vector3();
  constructor(bvh) { this.bvh = bvh; }

  // Перше зіткнення на відрізку a→b
  segment(a, b) {
    const len = this.#d.subVectors(b, a).length();
    if (len < 1e-5) return null;
    this.#ray.origin.copy(a); this.#ray.direction.copy(this.#d).divideScalar(len);
    const h = this.bvh.raycastFirst(this.#ray, THREE.DoubleSide, 0, len);
    if (!h) return null;
    const normal = h.face.normal.clone();
    if (normal.dot(this.#ray.direction) > 0) normal.negate();
    return { point: h.point, normal };
  }

  // Виштовхує сферу з геометрії; повертає нормаль контакту або null
  pushOut(center, radius) {
    let contact = null;
    for (let i = 0; i < 4; i++) {
      const h = this.bvh.closestPointToPoint(center, this.#hit, 0, radius);
      if (!h || h.distance >= radius || h.distance < 1e-6) break;
      const n = center.clone().sub(h.point).normalize();
      center.addScaledVector(n, radius - h.distance + 1e-4);
      contact = n;
    }
    return contact;
  }
}
