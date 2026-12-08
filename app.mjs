import { normalize, parseReferences, rank } from "./matching.mjs?v=skin-cheeks";
import { estimatePhotoTraits } from "./photo-traits.mjs";
import { estimateFaceMeasurements } from "./face-measurements.mjs";
import { combinePhotos } from "./photo-consensus.mjs?v=skin-cheeks";
import { setupRegionPicker } from "./region-map.mjs?v=map-only";
import { combineSkinTones, estimateSkinTone, skinToneBand, skinToneBands } from "./skin-tone.mjs?v=skin-cheeks";
import { drawFaceMarkers } from "./face-markers.mjs?v=jaw-angles";
import { detectFaceOutline, loadFaceOutlineModel } from "./face-outline.mjs?v=jaw-angles";

const $ = id => document.getElementById(id);
const canvas = $("preview");
const context = canvas.getContext("2d");
const source = "https://cdn.jsdelivr.net/gh/sidstuff/phenotypes@2bcde916dcf854d2606959c745a9d13a1055ee43/";
const pageSize = 20;
const number = new Intl.NumberFormat("sl", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const percent = new Intl.NumberFormat("sl", { style: "percent", maximumFractionDigits: 1 });
const closeMatchGap = 1;
const groupNames = { f: "ženska", m: "moška" };
const maxPhotos = 3;
const photoSlots = Array.from(document.querySelectorAll("[data-photo-slot]"));
const groupButtons = Array.from($("group").querySelectorAll("[data-reference-group]"));
const dropZone = $("preview-drop");
const photoInput = $("photo");
const previewAction = $("preview-action");
const faceMarkers = $("face-markers");
const markerToggle = $("show-face-markers");
const status = $("status");
const skinSelect = $("skinTone");
skinSelect.append(...skinToneBands.map(band => new Option(band.label, band.value)));
const traitLabels = {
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
let previewIndex = 0;
let referenceGroup;
const overrides = new Set();
let analysis;
let region;
let matches = [];
let shown = 0;

function loadResources() {
  resources ??= (async () => {
    const api = window.faceapi;
    if (!api) throw new Error("Missing face-api");
    void loadFaceOutlineModel();
    // Same pinned commit as the script and reference images, served by the CDN.
    const models = source + "models";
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
    const skinSamples = fetch("./skin-reference.json?v=skin-cheeks").then(response => {
      if (!response.ok) throw new Error("Could not load reference skin samples");
      return response.json();
    }).catch(() => undefined);
    const outlineSamples = fetch("./outline-reference.json?v=jaw-angles").then(response => {
      if (!response.ok) throw new Error("Could not load reference outlines");
      return response.json();
    }).catch(() => undefined);
    const [index, traits, locations, referenceMeasurements, referenceSkin, referenceOutlines] = await Promise.all([
      references,
      descriptions,
      geography,
      faceMeasures,
      skinSamples,
      outlineSamples,
      api.nets.ssdMobilenetv1.loadFromUri(models),
      api.nets.faceLandmark68Net.loadFromUri(models),
      api.nets.faceRecognitionNet.loadFromUri(models),
      api.nets.ageGenderNet.loadFromUri(models),
    ]);
    return { api, index, traits, locations, referenceMeasurements, referenceSkin, referenceOutlines };
  })().catch(error => {
    resources = undefined;
    throw error;
  });
  return resources;
}

function showProportions({ measurements, referenceMeasurements }) {
  const summary = $("face-proportions");
  const hasMeasurements = Boolean(measurements && referenceMeasurements);
  $("measurement-values").hidden = !hasMeasurements;
  summary.hidden = hasMeasurements;
  if (!referenceMeasurements) {
    summary.textContent = "Referenčne mere obraza trenutno niso dosegljive.";
  } else if (!measurements) {
    summary.textContent = "Za primerjavo proporcev izberi jasen posnetek od spredaj.";
  } else {
    for (const trait of Object.keys(proportionLabels)) {
      $("measurement-" + trait).textContent = percent.format(measurements[trait]);
    }
  }
}

function renderPreview() {
  const shot = analysis.shots[previewIndex];
  canvas.width = shot.canvas.width;
  canvas.height = shot.canvas.height;
  context.drawImage(shot.canvas, 0, 0);
  faceMarkers.width = canvas.width;
  faceMarkers.height = canvas.height;
  drawFaceMarkers(faceMarkers, shot.landmarks, shot.outline);
  $("marker-controls").hidden = false;
  for (const slot of photoSlots) {
    const index = Number(slot.dataset.photoSlot);
    if (analysis.shots[index]) slot.setAttribute("aria-pressed", String(index === previewIndex));
    else slot.removeAttribute("aria-pressed");
  }
}

function updatePhotoSlots(shots) {
  for (const slot of photoSlots) {
    const index = Number(slot.dataset.photoSlot);
    const shot = shots[index];
    const thumbnail = slot.querySelector(".shot-preview");
    const label = slot.querySelector(".shot-label");
    thumbnail.hidden = !shot;
    label.hidden = Boolean(shot);
    slot.setAttribute("aria-label", shot
      ? "Pokaži posnetek " + (index + 1)
      : "Dodaj fotografije");
    if (!shot) continue;

    const scale = Math.min(1, 200 / Math.max(shot.canvas.width, shot.canvas.height));
    thumbnail.width = Math.max(1, Math.round(shot.canvas.width * scale));
    thumbnail.height = Math.max(1, Math.round(shot.canvas.height * scale));
    thumbnail.getContext("2d").drawImage(shot.canvas, 0, 0, thumbnail.width, thumbnail.height);
  }
}

function appendMatches(closeMatch = false) {
  const fragment = document.createDocumentFragment();
  for (const [index, match] of matches.slice(shown, shown + pageSize).entries()) {
    const position = shown + index + 1;
    const featured = position === 1;
    const row = document.createElement("li");
    row.className = featured ? "match-row featured-match" : "match-row";
    if (!featured) {
      const label = document.createElement("span");
      label.className = "match-index";
      label.setAttribute("aria-hidden", "true");
      label.textContent = position;
      row.append(label);
    }
    const image = new Image();
    image.src = source + "faces_lowres/" + match.path;
    image.alt = "";
    image.loading = featured ? "eager" : "lazy";
    image.width = featured ? 96 : 44;
    image.height = image.width;
    const details = document.createElement("div");
    details.className = "match-details";
    if (featured) {
      const label = document.createElement("span");
      label.className = "match-eyebrow";
      label.textContent = closeMatch ? "Med najbližjimi zadetki" : "Najvišja ocena podobnosti";
      details.append(label);
    }
    const description = document.createElement("a");
    description.className = "match-link";
    const section = match.path.startsWith("basic/") ? "basic/" : "p/";
    description.href = "https://phenotypes.net/" + section + encodeURIComponent(match.name);
    description.target = "_blank";
    description.rel = "noopener noreferrer";
    description.textContent = match.name;
    const score = document.createElement("strong");
    score.className = "match-score";
    score.textContent = number.format(match.similarity) + " %";
    if (featured) {
      const title = document.createElement("div");
      title.className = "match-title";
      title.append(description, score);
      details.append(title);
    } else {
      details.append(description);
    }
    if (!featured) {
      const bar = document.createElement("div");
      bar.className = "match-bar";
      bar.setAttribute("aria-hidden", "true");
      const fill = document.createElement("span");
      fill.style.width = match.similarity + "%";
      bar.append(fill);
      details.append(bar);
    }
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
    if (match.skinAgreement >= 0.8 || match.skinAgreement <= 0.3) {
      const tone = document.createElement("small");
      tone.className = "match-comparisons";
      tone.textContent = match.skinAgreement >= 0.8 ? "Podoben ton kože" : "Ton kože odstopa";
      details.append(tone);
    }
    if (match.outlineAgreement >= 0.8 || match.outlineAgreement <= 0.32) {
      const outline = document.createElement("small");
      outline.className = "match-comparisons";
      outline.textContent = match.outlineAgreement >= 0.8 ? "Podoben obris obraza" : "Obris obraza odstopa";
      details.append(outline);
    }
    if (match.jawAngleAgreement >= 0.8 || match.jawAngleAgreement <= 0.32) {
      const jaw = document.createElement("small");
      jaw.className = "match-comparisons";
      jaw.textContent = match.jawAngleAgreement >= 0.8 ? "Podobna kota čeljusti" : "Kota čeljusti odstopata";
      details.append(jaw);
    }
    if (match.comparisons.length) {
      const compared = document.createElement("small");
      compared.className = "match-comparisons";
      const labels = agrees => match.comparisons.filter(item => item.agrees === agrees)
        .map(item => traitLabels[item.trait]).join(", ");
      const agreed = labels(true);
      const differed = labels(false);
      compared.textContent = [
        agreed && "Ujemanje: " + agreed,
        differed && "Razlika: " + differed,
      ].filter(Boolean).join(" · ");
      details.append(compared);
    }
    row.append(image, details);
    if (!featured) row.append(score);
    fragment.append(row);
  }
  $("matches").append(fragment);
  shown = $("matches").childElementCount;
  $("more").hidden = shown >= matches.length;
  $("more").textContent = "Prikaži več zadetkov (" + shown + "/" + matches.length + ")";
}

function showGroup() {
  if (!analysis) return;
  const { query, index, traits, locations, measurements, referenceMeasurements, referenceSkin, outline, referenceOutlines } = analysis;
  const observed = Object.fromEntries(Object.keys(traitLabels).map(trait => [trait, $(trait).value]));
  const manualTone = skinToneBands.find(band => band.value === skinSelect.value);
  const skinTone = skinSelect.value === "auto" ? analysis.skinTone
    : manualTone && { lightness: manualTone.center, quality: 1 };
  // A few types have both an overview and a detailed page with nearly identical
  // images. Keep the higher-ranked entry so a type does not compete with itself.
  const listed = new Set();
  matches = rank(query, index, referenceGroup, traits, observed, {
    region, locations, measurements, referenceMeasurements, skinTone, referenceSkin, outline, referenceOutlines,
  }).filter(match => {
    if (listed.has(match.name)) return false;
    listed.add(match.name);
    return true;
  });
  const gap = matches.length > 1 ? matches[0].similarity - matches[1].similarity : Infinity;
  const closeMatch = gap <= closeMatchGap;
  const closeMatches = $("close-matches");
  closeMatches.hidden = !closeMatch;
  closeMatches.textContent = !closeMatch ? "" : gap < 0.005
    ? "Prva dva zadetka imata praktično enako oceno."
    : "Prva dva zadetka sta si po oceni blizu. Razlika je " + number.format(gap) + " točke.";
  showProportions(analysis);
  $("outline-comparison").textContent = referenceOutlines
    ? outline ? "Upoštevan je obris z najjasnejšega posnetka od spredaj, vključno s širino čela, položajem in kotoma čeljusti."
      : "Obris za primerjavo ni dovolj zanesljiv. Najbolje deluje celoten obraz na posnetku od spredaj."
    : "Referenčni obrisi trenutno niso dosegljivi.";
  const jawAngles = $("jaw-angles");
  const angles = outline?.jawAngles;
  jawAngles.hidden = !angles;
  if (angles) jawAngles.textContent = "Kota čeljusti na fotografiji sta približno " +
    Math.round(angles[0]) + "° levo in " + Math.round(angles[1]) + "° desno.";
  $("location-comparison").hidden = !region;
  $("location-comparison").textContent = locations
    ? "Bližina ročno označenega območja prispeva do dveh točk k oceni podobnosti."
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
  appendMatches(closeMatch);
  $("results-title").closest(".results-panel").scrollTop = 0;
}

async function decodePhoto(file) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
    const photo = document.createElement("canvas");
    photo.width = Math.max(1, Math.round(image.naturalWidth * scale));
    photo.height = Math.max(1, Math.round(image.naturalHeight * scale));
    // Skin, eye and outline estimates read pixels from this canvas many times.
    photo.getContext("2d", { willReadFrequently: true }).drawImage(image, 0, 0, photo.width, photo.height);
    return photo;
  } finally {
    URL.revokeObjectURL(url);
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
      landmarks: face.landmarks.positions,
      query: normalize(face.descriptor),
      maleProbability: face.gender === "male" ? face.genderProbability : 1 - face.genderProbability,
      eyeColor: withTraits ? estimatePhotoTraits(photo, face.landmarks).eyeColor : undefined,
      skinTone: estimateSkinTone(photo, face.landmarks),
      measurements: estimateFaceMeasurements(face.landmarks, photo),
      outline: await detectFaceOutline(photo, face.landmarks.positions),
    },
  };
}

function presentAnalysis(shots, { index, traits, locations, referenceMeasurements, referenceSkin, referenceOutlines }, keepSettings, preview) {
  if (!keepSettings) {
    overrides.clear();
    for (const trait of Object.keys(traitLabels)) $(trait).value = "";
    skinSelect.value = "auto";
  }
  analysis = { shots, index, traits, locations, referenceMeasurements, referenceSkin, referenceOutlines,
    skinTone: combineSkinTones(shots), ...combinePhotos(shots) };
  const { group, eyeColor } = analysis;
  if (!overrides.has("group")) referenceGroup = group;
  for (const button of groupButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.referenceGroup === referenceGroup));
  }
  $("group").hidden = false;
  $("estimate").textContent = "Ocenjena skupina " + group + " – " + groupNames[group] + ".";
  $("trait-controls").hidden = !traits;
  $("traits-empty").hidden = Boolean(traits);
  if (!traits) $("traits-empty").textContent = "Opisi lastnosti trenutno niso dosegljivi.";
  if (traits) {
    const eye = $("eyeColor");
    if (!overrides.has("eyeColor")) eye.value = eyeColor ?? "";
    const label = Array.from(eye.options).find(option => option.value === eyeColor);
    $("eye-estimate").textContent = label
      ? "Po oceni s fotografij so oči " + label.textContent.toLowerCase() + ". Po potrebi popravi izbiro."
      : "Samodejna ocena barve oči ni na voljo. Izbereš jo lahko spodaj.";
    const band = skinToneBand(analysis.skinTone?.lightness);
    $("skin-estimate").textContent = band
      ? "Vidna svetlost kože na licih kaže na " + band.label.toLowerCase() + " ton. Osvetlitev lahko vpliva na oceno."
      : "Ton kože s fotografije ni dovolj zanesljivo razviden. Lahko ga izbereš ročno.";
  }
  previewIndex = Math.min(preview ?? (keepSettings ? previewIndex : 0), shots.length - 1);
  updatePhotoSlots(shots);
  $("photo-count").textContent = shots.length + " / " + maxPhotos + " posnetkov";
  $("first-only").hidden = shots.length < 2;
  $("placeholder").hidden = true;
  previewAction.hidden = false;
  $("results").hidden = false;
  $("empty").hidden = true;
  renderPreview();
  showGroup();
}

async function analyzePhotos(files, mode = "replace", target = previewIndex) {
  if (processing) return;
  processing = true;
  status.dataset.state = "pending";
  const controls = [$("choose"), previewAction, $("first-only"), ...photoSlots];
  for (const control of controls) control.disabled = true;
  const replacing = mode === "current" && Boolean(analysis);
  const replacedIndex = target;
  const keepOthers = replacing && analysis.shots.length > 1;
  const append = mode === "append" && Boolean(analysis);
  const shots = append ? analysis.shots.slice()
    : keepOthers ? analysis.shots.filter((_, index) => index !== replacedIndex) : [];
  const before = shots.length;
  const limit = replacing ? 1 : maxPhotos;
  const reasons = new Set();
  let data;
  try {
    let considered = 0;
    for (const [i, file] of files.slice(0, limit).entries()) {
      if (shots.length >= maxPhotos) break;
      considered++;
      status.textContent = "Odpiram posnetek " + (i + 1) + " …";
      let photo;
      try {
        photo = await decodePhoto(file);
      } catch {
        reasons.add("Fotografije ni bilo mogoče odpreti. Poskusi z datoteko JPEG ali PNG.");
        continue;
      }

      if (!data) {
        status.textContent = "Nalagam modele in reference …";
        data = await loadResources();
      }
      status.textContent = "Primerjam posnetek " + (i + 1) + " …";
      try {
        const { shot, reason } = await inspectPhoto(photo, data.api, shots, Boolean(data.traits));
        if (shot) shots.push(shot);
        else reasons.add(reason);
      } catch {
        reasons.add("Analiza fotografije ni uspela. Poskusi z drugo fotografijo.");
      }
    }

    if (files.length > considered) reasons.add(replacing
      ? "Za zamenjavo izberi eno fotografijo."
      : "Za primerjavo izberi največ tri posnetke.");
    if (shots.length > before) {
      if (keepOthers) shots.splice(replacedIndex, 0, shots.pop());
      // Show the first new shot so its detected outline can be checked.
      presentAnalysis(shots, data, append || keepOthers, append ? before : keepOthers ? replacedIndex : 0);
      status.dataset.state = "complete";
      status.textContent = ["Primerjava končana.", ...reasons].join(" ");
    } else {
      status.dataset.state = "error";
      status.textContent = Array.from(reasons).join(" ");
    }
  } catch {
    status.dataset.state = "error";
    status.textContent = "Modelov ali referenc ni bilo mogoče naložiti. Poskusi znova.";
  } finally {
    for (const control of controls) control.disabled = false;
    processing = false;
  }
}

function pickPhoto(mode) {
  selectionMode = mode;
  photoInput.multiple = mode !== "current";
  photoInput.click();
}
$("choose").addEventListener("click", () => pickPhoto("replace"));
previewAction.addEventListener("click", () => pickPhoto("current"));
markerToggle.addEventListener("change", () => {
  faceMarkers.hidden = !markerToggle.checked;
  $("marker-key").hidden = !markerToggle.checked;
});
photoInput.addEventListener("change", () => {
  const files = Array.from(photoInput.files);
  const mode = selectionMode;
  selectionMode = "replace";
  photoInput.value = "";
  photoInput.multiple = true;
  if (files.length) void analyzePhotos(files, mode);
});
for (const slot of photoSlots) {
  slot.addEventListener("click", () => {
    const index = Number(slot.dataset.photoSlot);
    if (analysis?.shots[index]) {
      previewIndex = index;
      renderPreview();
    } else {
      pickPhoto(analysis ? "append" : "replace");
    }
  });
}
const carriesFiles = event => event.dataTransfer?.types.includes("Files");
function acceptDrops(target, onDrop) {
  target.addEventListener("dragover", event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = processing ? "none" : "copy";
    target.classList.toggle("is-dragover", !processing);
  });
  target.addEventListener("dragleave", event => {
    if (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget)) {
      target.classList.remove("is-dragover");
    }
  });
  target.addEventListener("drop", event => {
    const files = Array.from(event.dataTransfer.files);
    target.classList.remove("is-dragover");
    if (!files.length) return;
    event.preventDefault();
    if (!processing) onDrop(files);
  });
}
acceptDrops(dropZone, files => void analyzePhotos(files));
for (const slot of photoSlots) {
  acceptDrops(slot, files => {
    const index = Number(slot.dataset.photoSlot);
    if (analysis?.shots[index]) {
      void analyzePhotos(files, "current", index);
    } else {
      void analyzePhotos(files, analysis ? "append" : "replace");
    }
  });
}
// A file dropped beside a drop target would otherwise open in the tab and discard the results.
window.addEventListener("dragover", event => {
  if (event.defaultPrevented || !carriesFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
});
window.addEventListener("drop", event => {
  if (carriesFiles(event)) event.preventDefault();
});
$("first-only").addEventListener("click", () => {
  presentAnalysis(analysis.shots.slice(0, 1), analysis, true);
  status.dataset.state = "complete";
  status.textContent = "Primerjava končana.";
});
for (const button of groupButtons) {
  button.addEventListener("click", () => {
    referenceGroup = button.dataset.referenceGroup;
    overrides.add("group");
    for (const option of groupButtons) option.setAttribute("aria-pressed", String(option === button));
    showGroup();
  });
}
for (const field of Object.keys(traitLabels)) {
  $(field).addEventListener("change", () => {
    overrides.add(field);
    showGroup();
  });
}
$("more").addEventListener("click", () => appendMatches());
skinSelect.addEventListener("change", showGroup);
const workflowLinks = Array.from(document.querySelectorAll(".workflow a"));
function syncWorkflow() {
  const active = workflowLinks.find(link => link.hash === location.hash) ?? workflowLinks[0];
  for (const link of workflowLinks) {
    if (link === active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  if (active.hash === "#traits-area") $("traits-area").open = true;
}
workflowLinks.find(link => link.hash === "#traits-area").addEventListener("click", () => {
  $("traits-area").open = true;
});
window.addEventListener("hashchange", syncWorkflow);
syncWorkflow();
void setupRegionPicker(next => {
  region = next;
  showGroup();
});
