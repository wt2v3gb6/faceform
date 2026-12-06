function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function detailRetention(frame, center, eyeDistance) {
  const context = frame.getContext?.("2d");
  if (!context) return 1;

  const left = Math.max(0, Math.floor(center.x - 0.75 * eyeDistance));
  const top = Math.max(0, Math.floor(center.y - 0.3 * eyeDistance));
  const width = Math.min(frame.width - left, Math.floor(1.5 * eyeDistance));
  const height = Math.min(frame.height - top, Math.floor(0.7 * eyeDistance));
  if (width < 10 || height < 10) return 1;

  let pixels;
  try {
    pixels = context.getImageData(left, top, width, height).data;
  } catch {
    return 1;
  }
  const brightness = (x, y) => {
    const i = (y * width + x) * 4;
    return 0.21 * pixels[i] + 0.72 * pixels[i + 1] + 0.07 * pixels[i + 2];
  };
  const step = Math.max(1, Math.round(eyeDistance / 95));
  const broadStep = 3 * step;
  let fine = 0;
  let broad = 0;
  for (let y = 0; y + broadStep < height; y += 2 * step) {
    for (let x = 0; x + broadStep < width; x += 2 * step) {
      const sample = brightness(x, y);
      fine += Math.abs(brightness(x + step, y) - sample) + Math.abs(brightness(x, y + step) - sample);
      broad += Math.abs(brightness(x + broadStep, y) - sample) + Math.abs(brightness(x, y + broadStep) - sample);
    }
  }

  // Comparing gradients at two scales makes the adjustment insensitive to
  // global contrast. Gently reduce weight only for very smoothed detail.
  const retention = broad > 0 ? fine / broad : 0;
  return Math.max(0.65, Math.min(1, 0.65 + 4 * (retention - 0.34)));
}

/**
 * Estimate frontal proportions from the 68 image landmarks used by face-api.
 * The quality value reflects landmark size, symmetry and optional pixel detail.
 */
export function estimateFaceMeasurements(landmarks, frame = {}) {
  const points = landmarks?.positions;
  const required = [0, 2, 5, 8, 11, 14, 16, 36, 39, 42, 45];
  if (!required.every(index => {
    const point = points?.[index];
    return Number.isFinite(point?.x) && Number.isFinite(point?.y) &&
      (!Number.isFinite(frame.width) || (point.x >= 1 && point.x < frame.width - 1)) &&
      (!Number.isFinite(frame.height) || (point.y >= 1 && point.y < frame.height - 1));
  })) return undefined;

  const leftEye = midpoint(points[36], points[39]);
  const rightEye = midpoint(points[42], points[45]);
  const center = midpoint(leftEye, rightEye);
  const eyeDistance = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  if (eyeDistance < 32) return undefined;

  // Align to the eye line so camera roll does not change the estimates.
  const ux = (rightEye.x - leftEye.x) / eyeDistance;
  const uy = (rightEye.y - leftEye.y) / eyeDistance;
  const across = (a, b) => (b.x - a.x) * ux + (b.y - a.y) * uy;
  const down = (a, b) => (b.y - a.y) * ux - (b.x - a.x) * uy;
  const [leftCheek, rightCheek] = [points[2], points[14]];
  const [leftJaw, rightJaw] = [points[5], points[11]];
  const chin = points[8];
  const cheekWidth = across(leftCheek, rightCheek);
  const jawWidth = across(leftJaw, rightJaw);
  const lowerFaceHeight = down(center, chin);
  const eyeWidths = [across(points[36], points[39]), across(points[42], points[45])];
  if (Math.min(cheekWidth, jawWidth, lowerFaceHeight, ...eyeWidths) <= 0) return undefined;

  const symmetry = (left, right, span) => Math.abs(across(left, center) - across(center, right)) / span;
  const viewDistortion = Math.max(
    (1 - Math.min(...eyeWidths) / Math.max(...eyeWidths)) / 0.28,
    symmetry(leftCheek, rightCheek, cheekWidth) / 0.28,
    symmetry(leftJaw, rightJaw, jawWidth) / 0.32,
    Math.abs(down(leftCheek, rightCheek)) / (0.18 * cheekWidth),
    Math.abs(down(leftJaw, rightJaw)) / (0.18 * cheekWidth),
    Math.abs(across(center, chin)) / (0.20 * cheekWidth),
  );
  if (viewDistortion >= 1) return undefined;

  const eyeSpacing = eyeDistance / cheekWidth;
  const cheekRatio = cheekWidth / lowerFaceHeight;
  const jawTaper = jawWidth / cheekWidth;
  if (eyeSpacing < 0.27 || eyeSpacing > 0.67 ||
      cheekRatio < 0.75 || cheekRatio > 1.85 ||
      jawTaper < 0.4 || jawTaper > 0.99) return undefined;

  const detail = Math.min(1, (eyeDistance - 32) / 64);
  const quality = (0.55 + 0.45 * detail) * (1 - 0.52 * viewDistortion) *
    detailRetention(frame, center, eyeDistance);
  return { eyeSpacing, cheekRatio, jawTaper, quality };
}
