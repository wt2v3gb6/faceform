const north = 85;
const south = -60;
const latitudeSpan = north - south;
const keyboardSteps = {
  ArrowUp: [0, 5],
  ArrowDown: [0, -5],
  ArrowLeft: [-5, 0],
  ArrowRight: [5, 0],
};

function mapPoint(canvas, [longitude, latitude]) {
  return [(longitude + 180) * canvas.width / 360, (north - latitude) * canvas.height / latitudeSpan];
}

function drawMap(canvas, rings, selection) {
  const context = canvas.getContext("2d");
  context.fillStyle = "#141e23";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.beginPath();
  for (const ring of rings) {
    if (ring.every(([, latitude]) => latitude < south)) continue;
    // Keep islands and coastlines that cross the date line on both map edges.
    let previous = ring[0][0];
    const unwrapped = ring.map(([longitude, latitude]) => {
      previous = longitude + 360 * Math.round((previous - longitude) / 360);
      return mapPoint(canvas, [previous, latitude]);
    });
    for (const offset of [-canvas.width, 0, canvas.width]) {
      context.moveTo(unwrapped[0][0] + offset, unwrapped[0][1]);
      for (const [x, y] of unwrapped.slice(1)) context.lineTo(x + offset, y);
      context.closePath();
    }
  }
  context.fillStyle = "#4a6557";
  context.fill("evenodd");
  context.strokeStyle = "#789281";
  context.lineWidth = 1.4;
  context.stroke();

  if (!selection) return;
  const [x, y] = mapPoint(canvas, selection);
  context.beginPath();
  context.arc(x, y, 10, 0, Math.PI * 2);
  context.fillStyle = "#c9efa1";
  context.fill();
  context.strokeStyle = "#101413";
  context.lineWidth = 4;
  context.stroke();
}

export async function setupRegionPicker(onChange) {
  const map = document.getElementById("region-map");
  const clear = document.getElementById("region-clear");
  const status = document.getElementById("region-status");
  let rings;
  let selection;

  function choose(point) {
    selection = point;
    clear.hidden = !point;
    if (point) {
      const [lon, lat] = point;
      const latitude = Math.abs(lat) + "° " + (lat < 0 ? "J" : "S");
      const longitude = Math.abs(lon) + "° " + (lon < 0 ? "Z" : "V");
      status.textContent = latitude + ", " + longitude + ".";
    } else {
      status.textContent = "Izbira je počiščena.";
    }
    if (rings) drawMap(map, rings, selection);
    onChange(selection);
  }

  clear.addEventListener("click", () => {
    choose(undefined);
    map.focus({ preventScroll: true });
  });
  map.addEventListener("click", event => {
    if (!rings) return;
    const bounds = map.getBoundingClientRect();
    const lon = 360 * (event.clientX - bounds.left) / bounds.width - 180;
    const lat = north - latitudeSpan * (event.clientY - bounds.top) / bounds.height;
    choose([Math.round(lon / 5) * 5, Math.round(lat / 5) * 5]);
  });
  map.addEventListener("keydown", event => {
    const step = keyboardSteps[event.key];
    if (!rings || !step) return;
    event.preventDefault();
    const [lon, lat] = selection ?? [0, 0];
    choose([
      Math.max(-180, Math.min(180, lon + step[0])),
      Math.max(south, Math.min(north, lat + step[1])),
    ]);
  });

  try {
    const response = await fetch("./land-outline.json");
    if (!response.ok) throw new Error("Could not load map");
    rings = await response.json();
    drawMap(map, rings, selection);
    map.hidden = false;
  } catch {
    document.getElementById("region-map-error").hidden = false;
  }
}
