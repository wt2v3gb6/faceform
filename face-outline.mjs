const visionBase = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32";
const modelPath = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
// The oval runs from the left temple around the chin and then across the forehead.
const ovalIndices = [127, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152,
  377, 400, 378, 379, 365, 397, 288, 361, 323, 454, 356, 389, 251, 284, 332,
  297, 338, 10, 109, 67, 103, 54, 21, 162];
const temple = 22;
const widthsAt = [0.20, 0.33, 0.46, 0.58, 0.69, 0.78, 0.87, 0.94];
let landmarker;

export function loadFaceOutlineModel() {
  landmarker ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import(`${visionBase}/vision_bundle.mjs`);
    const vision = await FilesetResolver.forVisionTasks(`${visionBase}/wasm`);
    return FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: modelPath },
      runningMode: "IMAGE",
      outputFacialTransformationMatrixes: true,
    });
  })().catch(() => {
    landmarker = undefined;
    return undefined;
  });
  return landmarker;
}

function bounds(path) {
  return {
    left: Math.min(...path.map(point => point.x)), right: Math.max(...path.map(point => point.x)),
    top: Math.min(...path.map(point => point.y)), bottom: Math.max(...path.map(point => point.y)),
  };
}

function detectMesh(model, photo, source = { x: 0, y: 0, width: photo.width, height: photo.height }) {
  const result = model.detect(photo);
  const mesh = result.faceLandmarks[0];
  if (!mesh) return undefined;
  const pixel = index => ({ x: source.x + mesh[index].x * source.width, y: source.y + mesh[index].y * source.height });
  return {
    oval: ovalIndices.map(pixel), eyes: [pixel(33), pixel(263)], foreheadDot: pixel(151),
    matrix: result.facialTransformationMatrixes[0]?.data,
  };
}

function cropFace(photo, area) {
  const size = 1.35 * Math.max(area.right - area.left, area.bottom - area.top);
  if (size >= 0.90 * Math.max(photo.width, photo.height)) return undefined;
  const x = (area.left + area.right - size) / 2;
  const y = (area.top + area.bottom - size) / 2;
  const canvas = photo.ownerDocument.createElement("canvas");
  canvas.width = canvas.height = Math.min(640, Math.ceil(size));
  const context = canvas.getContext("2d");
  context.drawImage(photo, x, y, size, size, 0, 0, canvas.width, canvas.height);
  return { canvas, source: { x, y, width: size, height: size } };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function refineEdges(photo, oval, area) {
  const radius = Math.max(2, Math.min(10, Math.round(0.026 * (area.right - area.left))));
  const margin = 4 * radius;
  const x = Math.max(0, Math.floor(area.left - margin));
  const y = Math.max(0, Math.floor(area.top - margin));
  const width = Math.min(photo.width - x, Math.ceil(area.right + margin - x));
  const height = Math.min(photo.height - y, Math.ceil(area.bottom + margin - y));
  const data = photo.getContext("2d").getImageData(x, y, width, height).data;
  const offset = (px, py) => {
    const column = Math.round(px - x);
    const row = Math.round(py - y);
    return column >= 0 && column < width && row >= 0 && row < height ? (row * width + column) * 4 : -1;
  };

  const shifts = oval.map((point, index) => {
    const before = oval.at(index - 1);
    const after = oval[(index + 1) % oval.length];
    const length = distance(before, after);
    if (length < 1) return { x: 0, y: 0 };
    const tx = (after.x - before.x) / length;
    const ty = (after.y - before.y) / length;
    const nx = ty;
    const ny = -tx;
    const contrastAt = shift => {
      const positions = [-radius, 0, radius].map(along => {
        const px = point.x + shift * nx + along * tx;
        const py = point.y + shift * ny + along * ty;
        const step = Math.max(1.5, 0.38 * radius);
        const inner = offset(px + step * nx, py + step * ny);
        const outer = offset(px - step * nx, py - step * ny);
        if (inner < 0 || outer < 0) return 0;
        return Math.hypot(data[inner] - data[outer], data[inner + 1] - data[outer + 1], data[inner + 2] - data[outer + 2]);
      });
      return positions.sort((a, b) => a - b)[1];
    };
    const originalContrast = contrastAt(0);
    let best = Math.max(19, originalContrast * 1.15 + 3);
    let move = 0;
    // At ear height, only accept edges toward the face.
    const nearEar = index <= 4 || (index >= temple - 4 && index <= temple);
    for (let shift = nearEar ? 0 : -Math.floor(radius / 2); shift <= radius; shift++) {
      const score = contrastAt(shift) / (1 + 0.45 * Math.abs(shift) / radius);
      if (score <= best) continue;
      best = score;
      move = shift;
    }
    return { x: move * nx, y: move * ny };
  });
  return oval.map((point, i) => {
    const { x, y } = shifts[i];
    const before = shifts.at(i - 1);
    const after = shifts[(i + 1) % shifts.length];
    return { x: point.x + 0.6 * x + 0.2 * (before.x + after.x), y: point.y + 0.6 * y + 0.2 * (before.y + after.y) };
  });
}

function measureOutline(oval, { eyes: [leftEye, rightEye], matrix }, photo) {
  const span = distance(leftEye, rightEye);
  if (span < 42 || !matrix || oval.some(({ x, y }) => x <= 2 || x >= photo.width - 2 || y <= 2 || y >= photo.height - 2)) {
    return undefined;
  }
  // The face-normal angle ignores roll and reduces the influence of yaw and pitch.
  const pose = Math.atan2(Math.hypot(matrix[8], matrix[9]), matrix[10]);
  if (!Number.isFinite(pose) || pose > 0.49) return undefined;
  const ux = (rightEye.x - leftEye.x) / span;
  const uy = (rightEye.y - leftEye.y) / span;
  const aligned = oval.map(({ x, y }) => ({ x: ux * x + uy * y, y: ux * y - uy * x }));
  const { top, bottom } = bounds(aligned);
  const height = bottom - top;
  const widths = widthsAt.map(fraction => {
    const y = top + height * fraction;
    const crossings = aligned.flatMap((a, index) => {
      const b = aligned[(index + 1) % aligned.length];
      if ((a.y > y) === (b.y > y)) return [];
      return [a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)];
    });
    return (Math.max(...crossings) - Math.min(...crossings)) / height;
  });
  if (widths.some(width => !(width > 0.15 && width < 1.15))) return undefined;
  const resolution = Math.min(1, (span - 42) / 105);
  return { widths, quality: (0.65 + 0.35 * resolution) * (1 - 0.64 * (pose / 0.49) ** 2) };
}

export async function detectFaceOutline(photo, landmarks) {
  const model = await loadFaceOutlineModel();
  if (!model) return undefined;

  try {
    let mesh = detectMesh(model, photo);
    if (!mesh) return undefined;
    const span = distance(...mesh.eyes);
    if (landmarks && !mesh.eyes.every((eye, index) => distance(eye, landmarks[index ? 45 : 36]) < 0.24 * span)) return undefined;

    const area = bounds(mesh.oval);
    const crop = cropFace(photo, area);
    if (crop) {
      const focused = detectMesh(model, crop.canvas, crop.source);
      if (focused && focused.eyes.every((eye, index) => distance(eye, mesh.eyes[index]) < 0.10 * span)) {
        mesh = { ...mesh, oval: mesh.oval.map((point, index) => {
          const target = focused.oval[index];
          if (distance(point, target) > 0.12 * span) return point;
          return { x: 0.35 * point.x + 0.65 * target.x, y: 0.35 * point.y + 0.65 * target.y };
        }) };
      }
    }
    const oval = refineEdges(photo, mesh.oval, area);
    return { jaw: oval.slice(0, temple + 1), forehead: [...oval.slice(temple), oval[0]],
      foreheadDot: mesh.foreheadDot, shape: measureOutline(oval, mesh, photo) };
  } catch {
    return undefined;
  }
}
