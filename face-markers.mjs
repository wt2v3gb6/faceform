const colors = {
  outline: "#ccf18b",
  cheek: "#9ce5f6",
  forehead: "#ffd27a",
};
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

function trace(context, path, previous = path[0], next = path.at(-1)) {
  context.beginPath();
  context.moveTo(path[0].x, path[0].y);
  // Interpolate through each point, using the adjacent segment for its tangent.
  for (let i = 0; i < path.length - 1; i++) {
    const a = i > 0 ? path[i - 1] : previous;
    const b = path[i];
    const c = path[i + 1];
    const d = path[i + 2] ?? next;
    context.bezierCurveTo(b.x + (c.x - a.x) / 6, b.y + (c.y - a.y) / 6,
      c.x - (d.x - b.x) / 6, c.y - (d.y - b.y) / 6, c.x, c.y);
  }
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
  trace(context, outline?.jaw ?? points.slice(5, 12), outline?.forehead.at(-2), outline?.forehead[1]);
  stroke(context, colors.outline, size);

  if (outline) {
    context.setLineDash([4 * size, 3 * size]);
    trace(context, outline.forehead, outline.jaw.at(-2), outline.jaw[1]);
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
