// Камера хоста: позиції зап'ясть і поворот голови (MediaPipe Pose, усе локально в браузері).
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export async function startCameraTracking(video) {
  const { FilesetResolver, PoseLandmarker } = await import(`${CDN}/vision_bundle.mjs`);
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } });
  video.srcObject = stream; await video.play(); video.hidden = false;
  const landmarker = await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(`${CDN}/wasm`), {
    baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1,
  });

  const data = { seen: 0, head: { yaw: 0, pitch: 0 }, wrists: [null, null] }; // [ліва, права]
  let zero = { yaw: 0, pitch: 0, wrists: [null, null] }, raw = null, lastFrame = -1;

  // координати кімнати: +x праворуч від гравця, +y вгору, -z вперед (до камери)
  const room = (p) => ({ x: -p.x, y: -p.y, z: p.z, v: p.visibility ?? 1 });
  const rel = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

  data.update = () => {
    if (video.currentTime === lastFrame) return;
    lastFrame = video.currentTime;
    const lm = landmarker.detectForVideo(video, performance.now()).worldLandmarks[0];
    if (!lm) return;
    const nose = room(lm[0]), earL = room(lm[7]), earR = room(lm[8]);
    const mid = { x: (earL.x + earR.x) / 2, y: (earL.y + earR.y) / 2, z: (earL.z + earR.z) / 2 };
    const n = rel(nose, mid);
    raw = {
      yaw: Math.atan2(-n.x, -n.z), pitch: Math.atan2(n.y, Math.hypot(n.x, n.z)),
      wrists: [[15, 11], [16, 12]].map(([w, s]) => (room(lm[w]).v > 0.6 ? rel(room(lm[w]), room(lm[s])) : null)),
    };
    const k = 0.4; // згладжування
    data.head.yaw += (raw.yaw - zero.yaw - data.head.yaw) * k;
    data.head.pitch += (raw.pitch - zero.pitch - data.head.pitch) * k;
    data.wrists = raw.wrists.map((w, i) => {
      if (!w || !zero.wrists[i]) return null;
      const d = rel(w, zero.wrists[i]), p = data.wrists[i] ?? d;
      return { x: p.x + (d.x - p.x) * 0.5, y: p.y + (d.y - p.y) * 0.5, z: p.z + (d.z - p.z) * 0.5 };
    });
    data.seen = performance.now();
  };
  data.calibrate = () => { if (raw) zero = raw; };
  return data;
}
