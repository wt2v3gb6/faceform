export const skinToneBands = [
  { value: "very-light", label: "Zelo svetel", minimum: 74, center: 81 },
  { value: "light", label: "Svetel", minimum: 62, center: 68 },
  { value: "medium", label: "Srednji", minimum: 49, center: 55 },
  { value: "dark", label: "Temen", minimum: 35, center: 42 },
  { value: "very-dark", label: "Zelo temen", minimum: 0, center: 27 },
];

export function skinToneBand(lightness) {
  return skinToneBands.find(band => lightness >= band.minimum);
}

const linear = Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
});

function lightness(r, g, b) {
  const relativeY = 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
  return relativeY <= 216 / 24389 ? relativeY * 24389 / 27 : 116 * Math.cbrt(relativeY) - 16;
}

function samplePatch(context, center, radius) {
  const left = Math.floor(center.x - radius);
  const top = Math.floor(center.y - radius);
  const size = 2 * radius + 1;
  if (left < 0 || top < 0 || left + size > context.canvas.width || top + size > context.canvas.height) {
    return undefined;
  }

  const { data } = context.getImageData(left, top, size, size);
  const samples = [];
  let total = 0;
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      if (x * x + y * y > radius * radius) continue;
      total++;
      const offset = ((y + radius) * size + x + radius) * 4;
      const r = data[offset], g = data[offset + 1], b = data[offset + 2];
      // Discard clipped highlights, neutral pixels and strong color casts.
      if (data[offset + 3] !== 255 || r >= 250 || b < 5 ||
          r - b < 5 || r - g > 65 || g - b < -8 || g - r > 5) continue;
      samples.push(lightness(r, g, b));
    }
  }

  const coverage = samples.length / total;
  if (coverage < 0.65) return undefined;
  samples.sort((a, b) => a - b);
  const quantile = p => samples[Math.round(p * (samples.length - 1))];
  const spread = quantile(0.9) - quantile(0.1);
  if (spread > 14) return undefined;
  return { lightness: quantile(0.5), quality: coverage * (1 - spread / 45) };
}

function sampleCheek(context, centers, radius) {
  const patches = centers.map(center => samplePatch(context, center, radius)).filter(Boolean)
    .sort((a, b) => a.lightness - b.lightness);
  if (patches.length < 2) return undefined;
  const median = patches.length === 2 ? (patches[0].lightness + patches[1].lightness) / 2 : patches[1].lightness;
  const agreeing = patches.filter(patch => Math.abs(patch.lightness - median) <= 5);
  if (agreeing.length < 2) return undefined;
  return {
    lightness: agreeing.reduce((sum, patch) => sum + patch.lightness, 0) / agreeing.length,
    quality: agreeing.reduce((sum, patch) => sum + patch.quality, 0) / agreeing.length,
  };
}

export function estimateSkinTone(canvas, landmarks) {
  const points = landmarks?.positions;
  const leftEdge = [1, 2, 3, 4, 5, 6, 7];
  const rightEdge = [15, 14, 13, 12, 11, 10, 9];
  if (![36, 39, 42, 45, 30, 31, 35, 48, 54, ...leftEdge, ...rightEdge].every(i =>
    Number.isFinite(points?.[i]?.x) && Number.isFinite(points?.[i]?.y))) {
    return undefined;
  }
  const midpoint = (a, b) => ({ x: (points[a].x + points[b].x) / 2, y: (points[a].y + points[b].y) / 2 });
  const leftEye = midpoint(36, 39);
  const rightEye = midpoint(42, 45);
  const dx = rightEye.x - leftEye.x;
  const dy = rightEye.y - leftEye.y;
  const span = Math.hypot(dx, dy);
  if (span < 45) return undefined;
  const eyeWidths = [[36, 39], [42, 45]].map(([a, b]) =>
    Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y));
  if (Math.min(...eyeWidths) < Math.max(...eyeWidths) * 0.65) return undefined;

  const ux = dx / span;
  const uy = dy / span;
  const across = ({ x, y }) => x * ux + y * uy;
  const down = ({ x, y }) => y * ux - x * uy;
  const start = Math.max(down(points[30]) + 0.05 * span, down(midpoint(36, 45)) + 0.46 * span);
  const end = down(midpoint(48, 54)) - 0.08 * span;
  if (end - start < 0.12 * span) return undefined;
  const radius = Math.max(3, Math.round(0.066 * span));

  // Place the samples inside the lower cheeks, between the nose, mouth and jaw.
  const cheeks = [[leftEdge, 31, 48], [rightEdge, 35, 54]].map(([edge, wing, mouth]) =>
    [0.08, 0.49, 0.90].flatMap((ratio, row) => {
      const vertical = start + (end - start) * ratio;
      const i = edge.findIndex(index => down(points[index]) > vertical);
      if (i < 1) return [];
      const upper = points[edge[i - 1]];
      const lower = points[edge[i]];
      const t = (vertical - down(upper)) / (down(lower) - down(upper));
      const boundary = across(upper) + t * (across(lower) - across(upper));
      const inner = across(points[wing]) * (1 - ratio) + across(points[mouth]) * ratio;
      if (Math.abs(boundary - inner) < 3.6 * radius) return [];
      const horizontal = inner + (row === 1 ? 0.29 : 0.45) * (boundary - inner);
      return [{ x: ux * horizontal - uy * vertical, y: uy * horizontal + ux * vertical }];
    }));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  try {
    const [left, right] = cheeks.map(centers => sampleCheek(context, centers, radius));
    if (!left || !right) return undefined;
    const difference = Math.abs(left.lightness - right.lightness);
    if (difference > 8) return undefined;
    return {
      lightness: (left.lightness + right.lightness) / 2,
      quality: Math.min(left.quality, right.quality) * (1 - difference / 20),
    };
  } catch {
    return undefined;
  }
}

export function combineSkinTones(photos) {
  const estimates = photos.flatMap(photo => photo.skinTone ? [photo.skinTone] : [])
    .sort((a, b) => a.lightness - b.lightness);
  if (estimates.length < 2) return estimates[0];
  const median = estimates.length === 2 ? (estimates[0].lightness + estimates[1].lightness) / 2 : estimates[1].lightness;
  const agreeing = estimates.filter(estimate => Math.abs(estimate.lightness - median) <= 7);
  if (agreeing.length < 2) return undefined;
  const totalQuality = agreeing.reduce((sum, estimate) => sum + estimate.quality, 0);
  return {
    lightness: agreeing.reduce((sum, estimate) => sum + estimate.lightness * estimate.quality, 0) / totalQuality,
    quality: totalQuality / agreeing.length,
  };
}
