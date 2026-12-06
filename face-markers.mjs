const colors = {
  outline: "#ccf18b",
  cheek: "#9ce5f6",
  forehead: "#ffd27a",
};
const visionBase = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32";
const modelPath = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
// The Face Landmarker oval, divided at the temples for the two line styles.
const jawIndices = [127, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152,
  377, 400, 378, 379, 365, 397, 288, 361, 323, 454, 356];
const foreheadIndices = [356, 389, 251, 284, 332, 297, 338, 10, 109, 67, 103,
  54, 21, 162, 127];
let landmarker;

export async function detectFaceOutline(photo, landmarks) {
  landmarker ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import(`${visionBase}/vision_bundle.mjs`);
    const vision = await FilesetResolver.forVisionTasks(`${visionBase}/wasm`);
    return FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: modelPath },
      runningMode: "IMAGE",
    });
  })().catch(() => {
    landmarker = undefined;
    return undefined;
  });
  const model = await landmarker;
  if (!model) return undefined;

  try {
    const [mesh] = model.detect(photo).faceLandmarks;
    if (!mesh) return undefined;
    const pixel = index => ({ x: mesh[index].x * photo.width, y: mesh[index].y * photo.height });
    const span = Math.hypot(landmarks[45].x - landmarks[36].x, landmarks[45].y - landmarks[36].y);
    const sameFace = [[33, 36], [263, 45]].every(([meshIndex, originalIndex]) => {
      const { x, y } = pixel(meshIndex);
      const eye = landmarks[originalIndex];
      return Math.hypot(x - eye.x, y - eye.y) < 0.24 * span;
    });
    if (!sameFace) return undefined;
    return { jaw: jawIndices.map(pixel), forehead: foreheadIndices.map(pixel), foreheadDot: pixel(151) };
  } catch {
    return undefined;
  }
}

function between(a, b, weight = 0.5) {
  return { x: a.x + (b.x - a.x) * weight, y: a.y + (b.y - a.y) * weight };
}

function stroke(context, color, size) {
  context.strokeStyle = "#101413dc";
  context.lineWidth = size * 2.2;
  context.stroke();
  context.strokeStyle = color;
  context.lineWidth = size;
  context.stroke();
}

function dot(context, point, size, color) {
  context.beginPath();
  context.arc(point.x, point.y, 3.2 * size, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = size;
  context.strokeStyle = "#101413";
  context.stroke();
}

function trace(context, path) {
  context.beginPath();
  context.moveTo(path[0].x, path[0].y);
  for (const point of path.slice(1)) context.lineTo(point.x, point.y);
}

export function drawFaceMarkers(canvas, points, outline) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!points || points.length < 46) return;

  const width = Math.hypot(points[16].x - points[0].x, points[16].y - points[0].y);
  const eyeA = between(points[36], points[39]);
  const eyeB = between(points[42], points[45]);
  const span = Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y);
  if (width < 30 || span < 16) return;

  const eastX = (eyeB.x - eyeA.x) / span;
  const eastY = (eyeB.y - eyeA.y) / span;
  const eyes = between(eyeA, eyeB);
  const chin = points[8];
  const lowerHeight = (chin.y - eyes.y) * eastX - (chin.x - eyes.x) * eastY;
  const shift = (point, across, up) => [
    point.x + across * eastX + up * eastY,
    point.y + across * eastY - up * eastX,
  ];
  const size = Math.max(1.7, width / 135);

  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  // Keep the central jaw markers when the oval cannot be estimated reliably.
  trace(context, outline?.jaw ?? points.slice(5, 12));
  stroke(context, colors.outline, size);

  if (outline) {
    context.setLineDash([4 * size, 3 * size]);
    trace(context, outline.forehead);
    stroke(context, colors.forehead, size);
    context.setLineDash([]);
    dot(context, outline.foreheadDot, size, colors.forehead);
  } else if (lowerHeight > 15) {
    const brow = between(points[21], points[22]);
    const [x, y] = shift(brow, 0, 0.22 * lowerHeight);
    dot(context, { x, y }, size, colors.forehead);
  }

  dot(context, between(points[2], points[36], 0.28), size, colors.cheek);
  dot(context, between(points[14], points[45], 0.28), size, colors.cheek);
  context.restore();
}
