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

export function drawFaceMarkers(canvas, points) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!points || points.length < 46) return;

  const firstSide = points[0];
  const secondSide = points[16];
  const width = Math.hypot(secondSide.x - firstSide.x, secondSide.y - firstSide.y);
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
  context.beginPath();
  context.moveTo(firstSide.x, firstSide.y);
  for (const point of points.slice(1, 17)) context.lineTo(point.x, point.y);
  stroke(context, colors.outline, size);

  if (lowerHeight > 15) {
    // The landmarks end at the temples. Estimate the upper contour from the
    // eye line and brow center, and distinguish it with an amber dashed line.
    const brow = between(points[21], points[22]);
    const [topX, topY] = shift(brow, 0, 0.44 * lowerHeight);
    const top = { x: topX, y: topY };
    context.setLineDash([4 * size, 3 * size]);
    context.beginPath();
    context.moveTo(secondSide.x, secondSide.y);
    context.bezierCurveTo(...shift(secondSide, 0, 0.63 * lowerHeight),
      ...shift(top, 0.30 * width, 0), topX, topY);
    context.bezierCurveTo(...shift(top, -0.30 * width, 0),
      ...shift(firstSide, 0, 0.63 * lowerHeight), firstSide.x, firstSide.y);
    stroke(context, colors.forehead, size);
    context.setLineDash([]);
    const [x, y] = shift(brow, 0, 0.22 * lowerHeight);
    dot(context, { x, y }, size, colors.forehead);
  }

  dot(context, between(points[2], points[36], 0.28), size, colors.cheek);
  dot(context, between(points[14], points[45], 0.28), size, colors.cheek);
  context.restore();
}
