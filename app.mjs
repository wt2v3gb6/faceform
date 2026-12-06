import { normalize, parseReferences, rank } from "./matching.mjs";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const source = "https://cdn.jsdelivr.net/gh/sidstuff/phenotypes@2bcde916dcf854d2606959c745a9d13a1055ee43/";
const pageSize = 20;
const number = new Intl.NumberFormat("sl", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const groupNames = { f: "ženska", m: "moška" };
let resources;
let currentRequest = 0;
let analysis;
let matches = [];
let shown = 0;

function loadResources() {
  resources ??= (async () => {
    const api = window.faceapi;
    if (!api) throw new Error("Missing face-api");
    const models = "https://raw.githubusercontent.com/sidstuff/phenotypes/2bcde916dcf854d2606959c745a9d13a1055ee43/models";
    const references = (async () => {
      const response = await fetch("./references.json");
      if (!response.ok) throw new Error("Could not load references");
      return parseReferences(await response.json());
    })();
    const [index] = await Promise.all([
      references,
      api.nets.ssdMobilenetv1.loadFromUri(models),
      api.nets.faceLandmark68Net.loadFromUri(models),
      api.nets.faceRecognitionNet.loadFromUri(models),
      api.nets.ageGenderNet.loadFromUri(models),
    ]);
    return { api, index };
  })().catch(error => {
    resources = undefined;
    throw error;
  });
  return resources;
}

function appendMatches() {
  const fragment = document.createDocumentFragment();
  for (const match of matches.slice(shown, shown + pageSize)) {
    const row = document.createElement("li");
    const image = new Image();
    image.src = source + "faces_lowres/" + match.path;
    image.alt = "";
    image.loading = "lazy";
    image.width = 52;
    image.height = 65;
    const label = document.createElement("span");
    label.className = "match-name";
    label.textContent = match.name;
    const score = document.createElement("strong");
    score.textContent = number.format(match.similarity) + " %";
    row.append(image, label, score);
    fragment.append(row);
  }
  $("matches").append(fragment);
  shown = $("matches").childElementCount;
  $("more").hidden = shown >= matches.length;
  $("more").textContent = "Prikaži več zadetkov (" + shown + "/" + matches.length + ")";
}

function showGroup() {
  if (!analysis) return;
  matches = rank(analysis.query, analysis.index, $("group").value);
  shown = 0;
  $("matches").replaceChildren();
  appendMatches();
}

async function analyze(url, example = false) {
  const request = ++currentRequest;
  analysis = undefined;
  $("placeholder").hidden = true;
  $("replace").hidden = false;
  $("results").hidden = true;
  $("empty").hidden = false;
  $("matches").replaceChildren();
  $("status").textContent = "Odpiram fotografijo …";
  canvas.width = 600;
  canvas.height = 460;
  const image = new Image();
  if (example) image.crossOrigin = "anonymous";
  let failure = "Fotografije ni bilo mogoče odpreti. Poskusi z datoteko JPEG ali PNG.";
  try {
    image.src = url;
    await image.decode();
    if (request !== currentRequest) return;
    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    failure = "Modelov ali referenc ni bilo mogoče naložiti. Osveži stran in poskusi znova.";
    $("status").textContent = "Nalagam modele in reference …";
    const { api, index } = await loadResources();
    if (request !== currentRequest) return;
    failure = "Analiza fotografije ni uspela. Poskusi z drugo fotografijo.";
    $("status").textContent = "Primerjam obraz …";
    const faces = await api.detectAllFaces(canvas).withFaceLandmarks().withAgeAndGender().withFaceDescriptors();
    if (request !== currentRequest) return;
    if (faces.length !== 1) {
      $("status").textContent = faces.length === 0
        ? "Na fotografiji ni bil zaznan obraz."
        : "Zaznanih je več obrazov. Izberi fotografijo z eno osebo.";
      return;
    }

    const face = faces[0];
    const group = face.gender === "female" ? "f" : "m";
    analysis = { query: normalize(face.descriptor), index };
    $("group").value = group;
    $("estimate").textContent = "Ocenjena skupina: " + group + " – " + groupNames[group] + ".";
    showGroup();
    $("results").hidden = false;
    $("empty").hidden = true;
    $("status").textContent = "Primerjava končana.";
  } catch {
    if (request === currentRequest) $("status").textContent = failure;
  } finally {
    if (!example) URL.revokeObjectURL(url);
  }
}

for (const id of ["choose", "replace"]) {
  $(id).addEventListener("click", () => $("photo").click());
}
$("photo").addEventListener("change", event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) void analyze(URL.createObjectURL(file));
});
$("example").addEventListener("click", () => void analyze(source + "faces/aetidf.jpg", true));
$("group").addEventListener("change", showGroup);
$("more").addEventListener("click", appendMatches);
