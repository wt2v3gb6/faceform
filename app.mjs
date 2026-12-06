import { normalize, parseReferences, rank } from "./matching.mjs?v=proportions";
import { estimatePhotoTraits } from "./photo-traits.mjs";
import { estimateNoseGeometry } from "./nose-geometry.mjs";
import { combinePhotos } from "./photo-consensus.mjs";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const source = "https://cdn.jsdelivr.net/gh/sidstuff/phenotypes@2bcde916dcf854d2606959c745a9d13a1055ee43/";
const pageSize = 20;
const number = new Intl.NumberFormat("sl", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const percent = new Intl.NumberFormat("sl", { style: "percent", maximumFractionDigits: 1 });
const groupNames = { f: "ženska", m: "moška" };
const maxPhotos = 3;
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
let processing = false;
let selectionMode = "replace";
const overrides = new Set();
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
  for (const trait of measuredTraits) {
    const field = $(trait);
    for (const option of field.options) {
      if (option.value === "auto") option.disabled = !measurement;
      else if (option.value) option.disabled = !hasDescriptions;
    }
    if (!overrides.has(trait) || (field.value === "auto" && !measurement)) {
      field.value = measurement ? "auto" : "";
    }
  }

  if (!measurement) {
    $("nose-estimate").textContent = "Za samodejno meritev uporabi ostro fotografijo od spredaj, s kamero v višini oči.";
    return;
  }

  const categories = measuredTraits.flatMap(trait => Array.from($(trait).options)
    .filter(option => option.value === measurement[trait])
    .map(option => option.textContent.toLowerCase()));
  const estimate = categories.length ? " Približna ocena: " + categories.join(", ") + "." : "";
  const measuredCount = analysis.measuredCount;
  $("nose-estimate").textContent = (measuredCount > 1
    ? "Združene mere iz " + measuredCount + " posnetkov."
    : "Približne mere iz enega posnetka.") + estimate;
  for (const [id, ratio] of [
    ["nose-relative-width", measurement.widthToFace],
    ["nose-relative-length", measurement.lengthToFace],
    ["nose-width-length", measurement.widthToLength],
  ]) {
    $(id).textContent = Number.isFinite(ratio) ? percent.format(ratio) : "—";
  }
}

function renderPreview() {
  const shot = analysis.shots[Number($("preview-photo").value)];
  canvas.width = shot.canvas.width;
  canvas.height = shot.canvas.height;
  context.drawImage(shot.canvas, 0, 0);

  const { geometry } = shot;
  $("nose-guide-toggle").hidden = !geometry;
  const overlay = $("nose-guides");
  overlay.hidden = !geometry || !$("show-nose-guides").checked;
  if (!geometry) return;
  overlay.width = canvas.width;
  overlay.height = canvas.height;
  const drawing = overlay.getContext("2d");
  drawing.lineWidth = Math.max(3, canvas.width / 190);
  drawing.lineCap = "round";
  for (const [dimension, color] of [["width", "#c9efa1"], ["length", "#a9dcfb"]]) {
    const [start, end] = geometry.guides[dimension];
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

async function decodePhoto(file) {
  const image = new Image();
  if (!file) image.crossOrigin = "anonymous";
  const url = file ? URL.createObjectURL(file) : source + "faces/aetidf.jpg";
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
    const photo = document.createElement("canvas");
    photo.width = Math.max(1, Math.round(image.naturalWidth * scale));
    photo.height = Math.max(1, Math.round(image.naturalHeight * scale));
    photo.getContext("2d").drawImage(image, 0, 0, photo.width, photo.height);
    return photo;
  } finally {
    if (file) URL.revokeObjectURL(url);
  }
}

async function inspectPhoto(photo, api, existing, withTraits) {
  const faces = await api.detectAllFaces(photo).withFaceLandmarks().withAgeAndGender().withFaceDescriptors();
  if (!faces.length) return { reason: "Na fotografiji ni bil zaznan obraz." };
  if (faces.length > 1) return { reason: "Zaznanih je več obrazov. Izberi fotografijo z eno osebo." };

  const face = faces[0];
  const distances = existing.map(shot => api.euclideanDistance(face.descriptor, shot.descriptor));
  if (distances.some(distance => distance < 0.000001)) return { reason: "Podvojeni posnetek je bil izpuščen." };
  // FaceMatcher's default threshold applies to raw descriptors.
  if (distances.some(distance => distance >= 0.6)) {
    return { reason: "Posnetek se preveč razlikuje od drugih. Izberi jasne selfije iste osebe." };
  }
  return {
    shot: {
      canvas: photo,
      descriptor: face.descriptor,
      query: normalize(face.descriptor),
      geometry: estimateNoseGeometry(face.landmarks, photo),
      maleProbability: face.gender === "male" ? face.genderProbability : 1 - face.genderProbability,
      eyeColor: withTraits ? estimatePhotoTraits(photo, face.landmarks).eyeColor : undefined,
    },
  };
}

function presentAnalysis(shots, { index, traits, referenceGeometry }, keepSettings) {
  const preview = keepSettings ? Number($("preview-photo").value) : 0;
  if (!keepSettings) {
    overrides.clear();
    for (const trait of Object.keys(traitLabels)) $(trait).value = "";
  }
  analysis = { shots, index, traits, referenceGeometry, ...combinePhotos(shots) };
  const { group, geometry, eyeColor } = analysis;
  if (!overrides.has("group")) $("group").value = group;
  $("estimate").textContent = "Ocenjena skupina " + group + " – " + groupNames[group] + ".";
  presentNose(geometry, Boolean(traits), Boolean(referenceGeometry));

  $("trait-controls").hidden = !traits;
  if (traits) {
    const eye = $("eyeColor");
    if (!overrides.has("eyeColor")) eye.value = eyeColor ?? "";
    const label = Array.from(eye.options).find(option => option.value === eyeColor);
    $("eye-estimate").textContent = label
      ? "Po oceni s fotografij so oči " + label.textContent.toLowerCase() + ". Po potrebi popravi izbiro."
      : "Samodejna ocena barve oči ni na voljo. Izbereš jo lahko spodaj.";
  }
  $("preview-photo").replaceChildren(...shots.map((_, i) => new Option("Posnetek " + (i + 1), i)));
  $("preview-photo").value = Math.min(preview, shots.length - 1);
  $("photo-count").textContent = "Upoštevani posnetki " + shots.length + "/" + maxPhotos;
  $("photo-count").hidden = false;
  $("photo-navigation").hidden = shots.length < 2;
  $("placeholder").hidden = true;
  $("replace").hidden = false;
  $("add").hidden = shots.length >= maxPhotos;
  $("results").hidden = false;
  $("empty").hidden = true;
  renderPreview();
  showGroup();
}

async function analyzePhotos(files, append = false) {
  if (processing) return;
  processing = true;
  const controls = ["choose", "replace", "add", "example", "first-only"];
  for (const id of controls) $(id).disabled = true;
  const shots = append ? analysis.shots.slice() : [];
  const before = shots.length;
  const reasons = new Set();
  let data;
  try {
    let considered = 0;
    for (const [i, file] of files.slice(0, maxPhotos).entries()) {
      if (shots.length >= maxPhotos) break;
      considered++;
      $("status").textContent = "Odpiram posnetek " + (i + 1) + " …";
      let photo;
      try {
        photo = await decodePhoto(file);
      } catch {
        reasons.add("Fotografije ni bilo mogoče odpreti. Poskusi z datoteko JPEG ali PNG.");
        continue;
      }

      if (!data) {
        $("status").textContent = "Nalagam modele in reference …";
        data = await loadResources();
      }
      $("status").textContent = "Primerjam posnetek " + (i + 1) + " …";
      try {
        const { shot, reason } = await inspectPhoto(photo, data.api, shots, Boolean(data.traits));
        if (shot) shots.push(shot);
        else reasons.add(reason);
      } catch {
        reasons.add("Analiza fotografije ni uspela. Poskusi z drugo fotografijo.");
      }
    }

    if (files.length > considered) reasons.add("Za primerjavo izberi največ tri posnetke.");
    if (shots.length > before) {
      presentAnalysis(shots, data, append);
      $("status").textContent = ["Primerjava končana.", ...reasons].join(" ");
    } else {
      $("status").textContent = Array.from(reasons).join(" ");
    }
  } catch {
    $("status").textContent = "Modelov ali referenc ni bilo mogoče naložiti. Poskusi znova.";
  } finally {
    for (const id of controls) $(id).disabled = false;
    processing = false;
  }
}

for (const id of ["choose", "replace", "add"]) {
  $(id).addEventListener("click", () => {
    selectionMode = id === "add" ? "append" : "replace";
    $("photo").click();
  });
}
$("photo").addEventListener("change", event => {
  const files = Array.from(event.target.files);
  const append = selectionMode === "append" && Boolean(analysis);
  selectionMode = "replace";
  event.target.value = "";
  if (files.length) void analyzePhotos(files, append);
});
$("example").addEventListener("click", () => void analyzePhotos([null]));
$("preview-photo").addEventListener("change", renderPreview);
$("first-only").addEventListener("click", () => {
  presentAnalysis(analysis.shots.slice(0, 1), analysis, true);
  $("status").textContent = "Primerjava končana.";
});
$("show-nose-guides").addEventListener("change", event => {
  $("nose-guides").hidden = !event.target.checked;
});
for (const field of ["group", ...Object.keys(traitLabels)]) {
  $(field).addEventListener("change", () => {
    if ($(field).value === "auto") overrides.delete(field);
    else overrides.add(field);
    showGroup();
  });
}
$("more").addEventListener("click", appendMatches);
