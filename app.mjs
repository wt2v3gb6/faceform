import { normalize, parseReferences, rank } from "./matching.mjs?v=face";
import { estimatePhotoTraits } from "./photo-traits.mjs";
import { estimateFaceMeasurements } from "./face-measurements.mjs";
import { combinePhotos } from "./photo-consensus.mjs?v=face";
import { setupRegionPicker } from "./region-map.mjs";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const source = "https://cdn.jsdelivr.net/gh/sidstuff/phenotypes@2bcde916dcf854d2606959c745a9d13a1055ee43/";
const pageSize = 20;
const number = new Intl.NumberFormat("sl", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const percent = new Intl.NumberFormat("sl", { style: "percent", maximumFractionDigits: 1 });
const groupNames = { f: "ženska", m: "moška" };
const maxPhotos = 3;
const traitLabels = {
  noseWidth: "širina nosu",
  noseLength: "dolžina nosu",
  noseProfile: "oblika nosu",
  eyeColor: "barva oči",
  hairTexture: "tekstura las",
  hairColor: "barva las",
};
const proportionLabels = {
  eyeSpacing: "razmik oči",
  cheekRatio: "širina ličnic",
  jawTaper: "zoženje čeljusti",
};
let resources;
let processing = false;
let selectionMode = "replace";
const overrides = new Set();
let analysis;
let region;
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
    const geography = fetch("./geography.json").then(response => {
      if (!response.ok) throw new Error("Could not load reference areas");
      return response.json();
    }).catch(() => undefined);
    const faceMeasures = fetch("./face-reference.json").then(response => {
      if (!response.ok) throw new Error("Could not load reference face proportions");
      return response.json();
    }).catch(() => undefined);
    const [index, traits, locations, referenceMeasurements] = await Promise.all([
      references,
      descriptions,
      geography,
      faceMeasures,
      api.nets.ssdMobilenetv1.loadFromUri(models),
      api.nets.faceLandmark68Net.loadFromUri(models),
      api.nets.faceRecognitionNet.loadFromUri(models),
      api.nets.ageGenderNet.loadFromUri(models),
    ]);
    return { api, index, traits, locations, referenceMeasurements };
  })().catch(error => {
    resources = undefined;
    throw error;
  });
  return resources;
}

function showProportions({ measurements, referenceMeasurements }) {
  const summary = $("face-proportions");
  summary.hidden = false;
  if (!referenceMeasurements) {
    summary.textContent = "Referenčne mere obraza trenutno niso dosegljive.";
  } else if (!measurements) {
    summary.textContent = "Za primerjavo proporcev izberi jasen posnetek od spredaj.";
  } else {
    const { eyeSpacing, cheekRatio, jawTaper } = measurements;
    summary.textContent = "Mere s fotografije · razmik oči " + percent.format(eyeSpacing)
      + " širine lic · širina lic " + percent.format(cheekRatio)
      + " razdalje od oči do brade · širina spodnje čeljusti " + percent.format(jawTaper) + " širine lic.";
  }
}
function comparisonLabel({ trait, expected }) {
  if (!trait.startsWith("nose")) return traitLabels[trait];
  const options = Array.from($(trait).options);
  const descriptions = expected.map(value => options.find(option => option.value === value)?.textContent.toLowerCase());
  return traitLabels[trait] + " (" + descriptions.filter(Boolean).join(" / ") + ")";
}

function renderPreview() {
  const shot = analysis.shots[Number($("preview-photo").value)];
  canvas.width = shot.canvas.width;
  canvas.height = shot.canvas.height;
  context.drawImage(shot.canvas, 0, 0);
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
    const similarProportions = match.proportions.filter(item => item.agreement >= 0.8);
    const differentProportions = match.proportions.filter(item => item.agreement <= 0.3);
    if (similarProportions.length || differentProportions.length) {
      const proportions = document.createElement("small");
      proportions.className = "match-comparisons";
      const labels = items => items.map(item => proportionLabels[item.trait]).join(", ");
      proportions.textContent = [
        similarProportions.length && "Podobne mere – " + labels(similarProportions),
        differentProportions.length && "Odstopajo – " + labels(differentProportions),
      ].filter(Boolean).join(" · ");
      details.append(proportions);
    }
    if (match.regionBonus >= 0.005) {
      const location = document.createElement("small");
      location.className = "match-comparisons";
      location.textContent = "Prednost območja +" + number.format(match.regionBonus) + " točke";
      details.append(location);
    }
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
  const { query, index, traits, locations, measurements, referenceMeasurements } = analysis;
  const observed = Object.fromEntries(Object.keys(traitLabels).map(trait => [trait, $(trait).value]));
  matches = rank(query, index, $("group").value, traits, observed, {
    region, locations, measurements, referenceMeasurements,
  });
  showProportions(analysis);
  $("location-comparison").hidden = !region;
  $("location-comparison").textContent = locations
    ? "Upoštevana je bližina izbranega območja."
    : "Podatki o območjih trenutno niso dosegljivi.";
  const compared = matches.filter(match => match.comparisons.length).length;
  let summary = "Za primerjavo z opisi izberi vsaj eno vidno lastnost.";
  if (!traits) {
    summary = "Opisi trenutno niso dosegljivi.";
  } else if (compared) {
    summary = "Primerjava z opisom pri " + compared + " od " + matches.length + " zadetkov.";
  } else if (Object.values(observed).some(Boolean)) {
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
      maleProbability: face.gender === "male" ? face.genderProbability : 1 - face.genderProbability,
      eyeColor: withTraits ? estimatePhotoTraits(photo, face.landmarks).eyeColor : undefined,
      measurements: estimateFaceMeasurements(face.landmarks, photo),
    },
  };
}

function presentAnalysis(shots, { index, traits, locations, referenceMeasurements }, keepSettings) {
  const preview = keepSettings ? Number($("preview-photo").value) : 0;
  if (!keepSettings) {
    overrides.clear();
    for (const trait of Object.keys(traitLabels)) $(trait).value = "";
  }
  analysis = { shots, index, traits, locations, referenceMeasurements, ...combinePhotos(shots) };
  const { group, eyeColor } = analysis;
  if (!overrides.has("group")) $("group").value = group;
  $("estimate").textContent = "Ocenjena skupina " + group + " – " + groupNames[group] + ".";
  $("nose-controls").hidden = !traits;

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
for (const field of ["group", ...Object.keys(traitLabels)]) {
  $(field).addEventListener("change", () => {
    overrides.add(field);
    showGroup();
  });
}
$("more").addEventListener("click", appendMatches);
void setupRegionPicker(next => {
  region = next;
  showGroup();
});
