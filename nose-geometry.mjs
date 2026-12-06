function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function classifyRatio(ratio, lower, upper, margin, [small, medium, large]) {
  if (ratio < lower - margin) return small;
  if (ratio > upper + margin) return large;
  if (ratio > lower + margin && ratio < upper - margin) return medium;
  return undefined;
}

export function estimateNoseGeometry(landmarks, frame = {}) {
  // The 68-point model places 27 at the top of the bridge and 31–35 along
  // the nose base. These are image landmarks, not 3D anatomical measurements.
  const required = [0, 8, 16, 27, 30, 31, 33, 35, 36, 39, 42, 45];
  const points = landmarks?.positions;
  if (!required.every(index => {
    const point = points?.[index];
    return Number.isFinite(point?.x) && Number.isFinite(point?.y) &&
      (!Number.isFinite(frame.width) || (point.x >= 0 && point.x < frame.width)) &&
      (!Number.isFinite(frame.height) || (point.y >= 0 && point.y < frame.height));
  })) return undefined;

  const leftEye = midpoint(points[36], points[39]);
  const rightEye = midpoint(points[42], points[45]);
  const eyeSpan = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  if (eyeSpan < 36) return undefined;

  const ux = (rightEye.x - leftEye.x) / eyeSpan;
  const uy = (rightEye.y - leftEye.y) / eyeSpan;
  const alongEyes = (a, b) => (b.x - a.x) * ux + (b.y - a.y) * uy;
  const downFace = (a, b) => (b.y - a.y) * ux - (b.x - a.x) * uy;

  const root = points[27];
  const tip = points[30];
  const base = points[33];
  const wings = [points[31], points[35]];
  const width = alongEyes(...wings);
  const length = downFace(root, base);
  const faceWidth = alongEyes(points[0], points[16]);
  const faceHeight = downFace(root, points[8]);
  if (width < 12 || length < 14 || faceWidth <= 0 || faceHeight <= 0) return undefined;

  // In an oblique view, the apparent eye widths differ and the nose tip
  // shifts sideways. Measure only when those cues broadly agree on a frontal view.
  const eyeWidths = [alongEyes(points[36], points[39]), alongEyes(points[42], points[45])];
  const cheekImbalance = Math.abs(alongEyes(points[0], root) - alongEyes(root, points[16]));
  if (Math.min(...eyeWidths) < Math.max(...eyeWidths) * 0.70 ||
      Math.abs(alongEyes(root, tip)) > eyeSpan * 0.20 ||
      cheekImbalance > faceWidth * 0.27) return undefined;

  const widthToLength = width / length;
  const widthToFace = width / faceWidth;
  const lengthToFace = length / faceHeight;
  if (widthToFace < 0.12 || widthToFace > 0.48 ||
      lengthToFace < 0.22 || lengthToFace > 0.66) return undefined;

  // Broad photo-based bands with gaps near the cutoffs. The values are estimates
  // for ranking, since camera distance and 2D landmark placement vary.
  const noseWidth = classifyRatio(widthToLength, 0.50, 0.575, 0.01, ["narrow", "medium", "wide"]);
  const noseLength = classifyRatio(lengthToFace, 0.415, 0.46, 0.008, ["short", "medium", "long"]);
  return {
    width, length, faceWidth, faceHeight, widthToLength, widthToFace, lengthToFace, noseWidth, noseLength,
    guides: { width: wings, length: [root, base] },
  };
}
