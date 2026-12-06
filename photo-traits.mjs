function quantile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * fraction)];
}

function lidHeight(points, x) {
  for (let i = 1; i < points.length; i++) {
    const [left, right] = [points[i - 1], points[i]];
    if (x > right.x) continue;
    return left.y + (right.y - left.y) * (x - left.x) / (right.x - left.x);
  }
  return points.at(-1).y;
}

function eyePixels(context, points) {
  const [origin, , , corner] = points;
  const dx = corner.x - origin.x;
  const dy = corner.y - origin.y;
  const width = Math.hypot(dx, dy);
  if (width < 44) return [];
  const project = (x, y) => ({
    x: ((x - origin.x) * dx + (y - origin.y) * dy) / (width * width),
    y: ((y - origin.y) * dx - (x - origin.x) * dy) / (width * width),
  });
  const local = points.map(({ x, y }) => project(x, y));
  const upper = [local[0], local[1], local[2], local[3]];
  const lower = [local[0], local[5], local[4], local[3]];
  if (lidHeight(lower, 0.5) - lidHeight(upper, 0.5) < 0.19) return [];

  const left = Math.floor(Math.min(...points.map(point => point.x)));
  const right = Math.ceil(Math.max(...points.map(point => point.x)));
  const top = Math.floor(Math.min(...points.map(point => point.y)));
  const bottom = Math.ceil(Math.max(...points.map(point => point.y)));
  if (left < 0 || top < 0 || right > context.canvas.width || bottom > context.canvas.height) return [];
  const sample = context.getImageData(left, top, right - left, bottom - top);
  const pixels = [];
  for (let row = 0; row < sample.height; row++) {
    for (let column = 0; column < sample.width; column++) {
      const { x, y } = project(left + column + 0.5, top + row + 0.5);
      if (x < 0.08 || x > 0.92) continue;
      const upperY = lidHeight(upper, x);
      const lowerY = lidHeight(lower, x);
      const inset = (lowerY - upperY) * 0.17;
      if (y < upperY + inset || y > lowerY - inset) continue;
      const index = (row * sample.width + column) * 4;
      const [r, g, b, alpha] = sample.data.subarray(index, index + 4);
      if (alpha !== 255) continue;
      pixels.push({ x, y, r, g, b, brightness: 0.21 * r + 0.72 * g + 0.07 * b });
    }
  }
  return pixels;
}

function pupilCenter(pixels) {
  let best;
  for (let x = 0.29; x < 0.73; x += 0.035) {
    for (let y = -0.07; y < 0.09; y += 0.03) {
      const nearby = pixels.filter(pixel => Math.hypot(pixel.x - x, pixel.y - y) < 0.05);
      if (nearby.length < 10) continue;
      const brightness = quantile(nearby.map(pixel => pixel.brightness), 0.5);
      const score = brightness + 45 * Math.abs(x - 0.5);
      if (!best || score < best.score) best = { x, y, brightness, score };
    }
  }
  return best;
}

function classifyEye(context, points) {
  const pixels = eyePixels(context, points);
  const pupil = pupilCenter(pixels);
  if (!pupil) return undefined;
  const whiteLevel = side => quantile(
    pixels.filter(pixel => side * (pixel.x - pupil.x) > 0.2).map(pixel => pixel.brightness),
    0.7,
  );
  const sclera = Math.min(whiteLevel(-1), whiteLevel(1));
  if (!Number.isFinite(sclera) || sclera - pupil.brightness < 33) return undefined;

  const iris = pixels.filter(pixel => {
    const distance = Math.hypot(pixel.x - pupil.x, pixel.y - pupil.y);
    return distance >= 0.072 && distance <= 0.135 && pixel.brightness < sclera - 14;
  });
  if (iris.length < 28) return undefined;

  const votes = { blue: 0, green: 0, brown: 0 };
  for (const { r, g, b, brightness } of iris) {
    if (brightness < 28 || brightness > 172) continue;
    if (b - r >= 15 && b - g >= 5) votes.blue++;
    if (g - r >= 8 && g - b >= 10) votes.green++;
    if (r - g >= 9 && g - b >= 6) votes.brown++;
  }
  return Object.keys(votes).find(color => votes[color] >= iris.length * 0.62);
}

// Face landmarks outline the eyelids. They do not locate the iris or describe hair.
export function estimatePhotoTraits(canvas, landmarks) {
  try {
    const context = canvas.getContext("2d");
    const left = classifyEye(context, landmarks.getLeftEye());
    if (!left) return {};
    const right = classifyEye(context, landmarks.getRightEye());
    return left === right ? { eyeColor: left } : {};
  } catch {
    return {};
  }
}
