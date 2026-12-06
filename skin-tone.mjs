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

function sampleCheek(context, center, radius) {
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
  if (coverage < 0.55) return undefined;
  samples.sort((a, b) => a - b);
  const quantile = p => samples[Math.round(p * (samples.length - 1))];
  if (quantile(0.9) - quantile(0.1) > 20) return undefined;
  return { lightness: quantile(0.5), coverage };
}

export function estimateSkinTone(canvas, landmarks) {
  const points = landmarks?.positions;
  if (![36, 39, 42, 45].every(i => Number.isFinite(points?.[i]?.x) && Number.isFinite(points?.[i]?.y))) {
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
  const center = midpoint(36, 45);
  const cheeks = [-0.40, 0.40].map(side => ({
    x: center.x + side * dx - 0.37 * dy,
    y: center.y + side * dy + 0.37 * dx,
  }));
  const radius = Math.max(4, Math.round(0.09 * span));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  try {
    const [left, right] = cheeks.map(cheek => sampleCheek(context, cheek, radius));
    if (!left || !right) return undefined;
    const difference = Math.abs(left.lightness - right.lightness);
    if (difference > 11) return undefined;
    return {
      lightness: (left.lightness + right.lightness) / 2,
      quality: Math.min(left.coverage, right.coverage) * (1 - difference / 22),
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
