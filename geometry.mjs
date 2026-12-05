export const measurements = [
  ["Face length / cheek width", 0.25],
  ["Jaw width / cheek width", 0.12],
  ["Temple width / cheek width", 0.10],
];

export const guides = [[10, 152], [234, 454], [172, 397], [127, 356]];

// Hand-authored targets in the same order as the measurements above.
const profiles = [
  ["Oval", [1.40, 0.78, 0.91]],
  ["Round", [1.19, 0.82, 0.90]],
  ["Square", [1.23, 0.93, 0.96]],
  ["Oblong", [1.62, 0.85, 0.93]],
  ["Heart", [1.38, 0.69, 0.98]],
];

export function measure(points) {
  const lengths = guides.map(([a, b]) => Math.hypot(
    points[a].x - points[b].x,
    points[a].y - points[b].y,
  ));
  const [height, cheeks, jaw, temples] = lengths;
  if (lengths.some(length => !Number.isFinite(length) || length <= 0)) {
    throw new Error("The face measurements are incomplete.");
  }
  return [height / cheeks, jaw / cheeks, temples / cheeks];
}

export function rank(ratios) {
  return profiles.map(([name, target]) => {
    const offsets = ratios.map((ratio, i) => (ratio - target[i]) / measurements[i][1]);
    return { name, distance: Math.hypot(...offsets) / Math.sqrt(offsets.length) };
  }).sort((a, b) => a.distance - b.distance);
}
