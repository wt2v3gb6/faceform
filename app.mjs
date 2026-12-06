import { normalize, parseReferences, rank } from "./matching.mjs?v=proportions";
import { estimatePhotoTraits } from "./photo-traits.mjs";
import { estimateNoseGeometry } from "./nose-geometry.mjs";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const source = "https://cdn.jsdelivr.net/gh/sidstuff/phenotypes@2bcde916dcf854d2606959c745a9d13a1055ee43/";
const pageSize = 20;
const number = new Intl.NumberFormat("sl", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const percent = new Intl.NumberFormat("sl", { style: "percent", maximumFractionDigits: 1 });
const groupNames = { f: "ženska", m: "moška" };
const measuredTraits = ["noseWidth", "noseLength"];
const traitLabels = {
  noseWidth: "širina nosu",
  noseLength: "dolžina nosu",
  noseProfile: "oblika nosu",
  eyeColor: "barva oči",
  hairTexture: "tekstura las",
  hairColor: "barva las",
};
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
    const descriptions = fetch("./traits.json?v=nose").then(response => {
      if (!response.ok) throw new Error("Could not load description traits");
      return response.json();
    }).catch(() => undefined);
    const referenceMeasurements = fetch("./nose-reference.json").then(response => {
      if (!response.ok) throw new Error("Could not load reference measurements");
      return response.json();
    }).catch(() => undefined);
    const [index, traits, referenceGeometry] = await Promise.all([
      references,
      descriptions,
      referenceMeasurements,
      api.nets.ssdMobilenetv1.loadFromUri(models),
      api.nets.faceLandmark68Net.loadFromUri(models),
      api.nets.faceRecognitionNet.loadFromUri(models),
      api.nets.ageGenderNet.loadFromUri(models),
    ]);
    return { api, index, traits, referenceGeometry };
  })().catch(error => {
    resources = undefined;
    throw error;
  });
  return resources;
}

function comparisonLabel({ trait, expected }) {
  if (!trait.startsWith("nose")) return traitLabels[trait];
  const options = Array.from($(trait).options);
  const descriptions = expected.map(value => options.find(option => option.value === value)?.textContent.toLowerCase());
  return traitLabels[trait] + " (" + descriptions.filter(Boolean).join(" / ") + ")";
}

function presentNose(measurement, hasDescriptions, hasReferenceGeometry) {
  $("nose-controls").hidden = false;
  $("nose-traits").hidden = !hasDescriptions && !hasReferenceGeometry;
  $("nose-profile-label").hidden = !hasDescriptions;
  $("noseProfile").hidden = !hasDescriptions;
  $("nose-profile-note").hidden = !hasDescriptions;
  $("nose-metrics").hidden = !measurement;
  $("nose-guides").hidden = !measurement || !$("show-nose-guides").checked;
  for (const trait of measuredTraits) {
    const field = $(trait);
    for (const option of field.options) {
      if (option.value === "auto") option.disabled = !measurement;
      else if (option.value) option.disabled = !hasDescriptions;
    }
    field.value = measurement ? "auto" : "";
  }

  if (!measurement) {
    $("nose-estimate").textContent = "Za samodejno meritev uporabi ostro fotografijo od spredaj, s kamero v višini oči.";
    return;
  }

  const categories = measuredTraits.flatMap(trait => Array.from($(trait).options)
    .filter(option => option.value === measurement[trait])
    .map(option => option.textContent.toLowerCase()));
  $("nose-estimate").textContent = categories.length
    ? "Približna ocena s fotografije: " + categories.join(", ") + "."
    : "Približne mere iz fotografije. Razdalja in kot kamere lahko vplivata na izračun.";
  $("nose-relative-width").textContent = percent.format(measurement.widthToFace);
  $("nose-relative-length").textContent = percent.format(measurement.lengthToFace);
  $("nose-width-length").textContent = percent.format(measurement.widthToLength);
  const overlay = $("nose-guides");
  overlay.width = canvas.width;
  overlay.height = canvas.height;
  const drawing = overlay.getContext("2d");
  drawing.lineWidth = Math.max(3, canvas.width / 190);
  drawing.lineCap = "round";
  for (const [dimension, color] of [["width", "#c9efa1"], ["length", "#a9dcfb"]]) {
    const [start, end] = measurement.guides[dimension];
    drawing.strokeStyle = color;
    drawing.beginPath();
    drawing.moveTo(start.x, start.y);
    drawing.lineTo(end.x, end.y);
    drawing.stroke();
  }
}

function showMeasuredComparison(match) {
  const measured = analysis.referenceGeometry[match.path];
  const dimensions = [];
  if (match.noseGeometry.width) {
    dimensions.push("širina/obraz " + percent.format(measured.widthToFace));
  }
  if (match.noseGeometry.length) {
    dimensions.push("dolžina/koren–brada " + percent.format(measured.lengthToFace));
  }
  const comparison = document.createElement("small");
  comparison.className = "match-comparisons";
  comparison.textContent = "Mere na referenci: " + dimensions.join(" · ");
  return comparison;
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
    const details = document.createElement("div");
    details.className = "match-details";
    const description = document.createElement("a");
    const section = match.path.startsWith("basic/") ? "basic/" : "p/";
    description.href = "https://phenotypes.net/" + section + encodeURIComponent(match.name);
    description.target = "_blank";
    description.rel = "noopener noreferrer";
    description.textContent = match.name;
    details.append(description);
    if (match.noseGeometry) details.append(showMeasuredComparison(match));
    if (match.comparisons.length) {
      const compared = document.createElement("small");
      compared.className = "match-comparisons";
      const labels = agrees => match.comparisons.filter(item => item.agrees === agrees)
        .map(comparisonLabel).join(", ");
      const agreed = labels(true);
      const differed = labels(false);
      compared.textContent = [
        agreed && "Ujemanje: " + agreed,
        differed && "Razlika: " + differed,
      ].filter(Boolean).join(" · ");
      details.append(compared);
    }
    const score = document.createElement("strong");
    score.textContent = number.format(match.similarity) + " %";
    row.append(image, details, score);
    fragment.append(row);
  }
  $("matches").append(fragment);
  shown = $("matches").childElementCount;
  $("more").hidden = shown >= matches.length;
  $("more").textContent = "Prikaži več zadetkov (" + shown + "/" + matches.length + ")";
}

function showGroup() {
  if (!analysis) return;
  const { query, index, traits, geometry, referenceGeometry } = analysis;
  const observed = Object.fromEntries(Object.keys(traitLabels).map(trait => {
    const value = $(trait).value;
    return [trait, value === "auto" ? geometry?.[trait] : value];
  }));
  const manualNoseTraits = new Set(measuredTraits.filter(trait => $(trait).value !== "auto"));
  matches = rank(query, index, $("group").value, traits, observed, { geometry, referenceGeometry, manualNoseTraits });
  const measured = matches.filter(match => match.noseGeometry).length;
  $("geometry-status").textContent = measured
    ? "Primerjava mer nosu neposredno s fotografijo pri " + measured + " od " + matches.length + " zadetkov."
    : "";
  $("geometry-status").hidden = !measured;
  const compared = matches.filter(match => match.comparisons.length).length;
  let summary = "Za primerjavo z opisi izberi vsaj eno vidno lastnost.";
  if (!traits) {
    summary = "Opisi trenutno niso dosegljivi.";
  } else if (compared) {
    summary = "Primerjava z opisom pri " + compared + " od " + matches.length + " zadetkov.";
  } else if (Object.entries(observed).some(([trait, value]) => value && $(trait).value !== "auto")) {
    summary = "Za izbrane lastnosti v opisih ni podatkov.";
  }
  $("trait-status").textContent = summary;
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
  $("trait-controls").hidden = true;
  $("nose-controls").hidden = true;
  $("nose-guides").hidden = true;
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
    const { api, index, traits, referenceGeometry } = await loadResources();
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
    const geometry = estimateNoseGeometry(face.landmarks, canvas);
    analysis = { query: normalize(face.descriptor), index, traits, geometry, referenceGeometry };
    $("group").value = group;
    $("estimate").textContent = "Ocenjena skupina: " + group + " – " + groupNames[group] + ".";
    for (const trait of Object.keys(traitLabels)) $(trait).value = "";
    presentNose(geometry, Boolean(traits), Boolean(referenceGeometry));
    if (traits) {
      const detected = estimatePhotoTraits(canvas, face.landmarks);
      for (const trait of Object.keys(traitLabels)) {
        const value = detected[trait];
        if (value) $(trait).value = value;
      }
      const eyeColor = $("eyeColor");
      $("eye-estimate").textContent = eyeColor.value
        ? "Ocena barve oči s slike: " + eyeColor.selectedOptions[0].textContent.toLowerCase() + ". Po potrebi jo popravi."
        : "Samodejna ocena barve oči ni na voljo. Izbereš jo lahko spodaj.";
      $("trait-controls").hidden = false;
    }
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
$("show-nose-guides").addEventListener("change", event => {
  $("nose-guides").hidden = !event.target.checked;
});
for (const trait of Object.keys(traitLabels)) $(trait).addEventListener("change", showGroup);
$("more").addEventListener("click", appendMatches);
