const north = 85;
const south = -60;
const latitudeSpan = north - south;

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
  const preset = document.getElementById("region-preset");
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
      status.textContent = "Izbrano območje približno " + latitude + ", " + longitude + ".";
    } else {
      status.textContent = "Območje ni izbrano.";
    }
    if (rings) drawMap(map, rings, selection);
    onChange(selection);
  }

  clear.addEventListener("click", () => {
    preset.value = "";
    choose(undefined);
  });
  preset.addEventListener("change", () => {
    choose(preset.value ? preset.value.split(",").map(Number) : undefined);
  });
  map.addEventListener("click", event => {
    if (!rings) return;
    const bounds = map.getBoundingClientRect();
    const lon = 360 * (event.clientX - bounds.left) / bounds.width - 180;
    const lat = north - latitudeSpan * (event.clientY - bounds.top) / bounds.height;
    preset.value = "";
    choose([Math.round(lon / 5) * 5, Math.round(lat / 5) * 5]);
  });

  try {
    const response = await fetch("./land-outline.json");
    if (!response.ok) return;
    rings = await response.json();
    drawMap(map, rings, selection);
    map.hidden = false;
  } catch {
    // The region presets are still available.
  }
}
