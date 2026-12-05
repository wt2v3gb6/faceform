import { guides, measure, measurements, rank } from "./geometry.mjs";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const version = "0.10.32";
const library = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + version;
let detector;
let currentRequest = 0;

function getDetector() {
  detector ??= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import(library + "/vision_bundle.mjs");
    const fileset = await FilesetResolver.forVisionTasks(library + "/wasm");
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      },
      runningMode: "IMAGE",
      numFaces: 2,
    });
  })().catch(error => {
    detector = undefined;
    throw error;
  });
  return detector;
}

function renderGuides(points) {
  context.strokeStyle = "#c9efa1";
  context.fillStyle = "#c9efa1";
  context.lineWidth = Math.max(2, canvas.width / 300);
  for (const [a, b] of guides) {
    context.beginPath();
    context.moveTo(points[a].x, points[a].y);
    context.lineTo(points[b].x, points[b].y);
    context.stroke();
    for (const { x, y } of [points[a], points[b]]) {
      context.beginPath();
      context.arc(x, y, context.lineWidth * 1.8, 0, Math.PI * 2);
      context.fill();
    }
  }
}

function showResults(points, status) {
  const ratios = measure(points);
  $("matches").replaceChildren(...rank(ratios).map(({ name, distance }) => {
    const row = document.createElement("li");
    const value = document.createElement("span");
    value.textContent = distance.toFixed(2);
    row.append(name, value);
    return row;
  }));
  $("measurements").replaceChildren(...measurements.map(([label], i) => {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = label;
    value.textContent = ratios[i].toFixed(2);
    row.append(term, value);
    return row;
  }));
  renderGuides(points);
  $("results").hidden = false;
  $("empty").hidden = true;
  $("status").textContent = status;
}

function beginAnalysis(status) {
  $("placeholder").hidden = true;
  $("replace").hidden = false;
  $("results").hidden = true;
  $("empty").hidden = false;
  $("status").textContent = status;
  canvas.width = 600;
  canvas.height = 460;
  return ++currentRequest;
}

async function analyze(file) {
  const request = beginAnalysis("Opening photo…");
  const url = URL.createObjectURL(file);
  const image = new Image();
  let failure = "This image could not be opened. Try a JPEG, PNG, or WebP.";
  try {
    image.src = url;
    await image.decode();
    if (request !== currentRequest) return;
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    failure = "Analysis could not start. Check your connection and choose the photo again.";
    $("status").textContent = "Loading face landmark model…";
    const landmarker = await getDetector();
    if (request !== currentRequest) return;
    const { faceLandmarks } = landmarker.detect(canvas);
    if (faceLandmarks.length !== 1) {
      $("status").textContent = faceLandmarks.length === 0
        ? "No face detected. Try a clear frontal selfie."
        : "Multiple faces detected. Choose a photo with one person.";
      return;
    }
    const points = faceLandmarks[0].map(({ x, y }) => ({
      x: x * canvas.width,
      y: y * canvas.height,
    }));
    failure = "The face measurements are incomplete. Try another selfie.";
    showResults(points, "Analysis complete.");
  } catch {
    if (request === currentRequest) $("status").textContent = failure;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function showExample() {
  beginAnalysis("");
  const points = [];
  const locations = [
    [[300, 65], [300, 395]],
    [[181, 220], [419, 220]],
    [[208, 305], [392, 305]],
    [[192, 155], [408, 155]],
  ];
  guides.forEach(([a, b], i) => {
    const [[ax, ay], [bx, by]] = locations[i];
    points[a] = { x: ax, y: ay };
    points[b] = { x: bx, y: by };
  });
  context.fillStyle = "#25332b";
  context.beginPath();
  context.moveTo(300, 65);
  context.bezierCurveTo(470, 65, 451, 383, 300, 395);
  context.bezierCurveTo(149, 383, 130, 65, 300, 65);
  context.fill();
  showResults(points, "Example using illustrative landmarks.");
}

for (const id of ["choose", "replace"]) {
  $(id).addEventListener("click", () => $("photo").click());
}
$("photo").addEventListener("change", event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) void analyze(file);
});
$("example").addEventListener("click", showExample);
