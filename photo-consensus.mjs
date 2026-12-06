import { normalize } from "./matching.mjs?v=proportions";

const ratioNames = ["widthToFace", "lengthToFace", "widthToLength"];

function majority(values) {
  const known = values.filter(Boolean);
  return known.find(value => known.filter(candidate => candidate === value).length > known.length / 2);
}

function stableRatio(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 2 && sorted[1] > sorted[0] * 1.2) return undefined;
  if (sorted.length === 3 && sorted[1] > sorted[0] * 1.2 && sorted[2] > sorted[1] * 1.2) return undefined;
  return sorted.length === 2 ? (sorted[0] + sorted[1]) / 2 : sorted[middle];
}

export function combinePhotos(photos) {
  const measured = photos.filter(photo => photo.geometry);
  const ratios = Object.fromEntries(ratioNames.map(name => [
    name, stableRatio(measured.map(photo => photo.geometry[name])),
  ]));
  const geometry = Object.values(ratios).some(Number.isFinite) ? {
    ...ratios,
    noseWidth: ratios.widthToLength === undefined ? undefined : majority(measured.map(photo => photo.geometry.noseWidth)),
    noseLength: ratios.lengthToFace === undefined ? undefined : majority(measured.map(photo => photo.geometry.noseLength)),
  } : undefined;
  const query = photos.length === 1 ? photos[0].query : normalize(Float32Array.from(photos[0].query,
    (_, i) => photos.reduce((sum, photo) => sum + photo.query[i], 0)));
  const maleTotal = photos.reduce((sum, photo) => sum + photo.maleProbability, 0);
  return {
    query,
    geometry,
    measuredCount: measured.length,
    group: maleTotal >= photos.length / 2 ? "m" : "f",
    eyeColor: majority(photos.map(photo => photo.eyeColor)),
  };
}
