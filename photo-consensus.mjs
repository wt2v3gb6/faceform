import { normalize } from "./matching.mjs?v=outline-shape";

function majority(values) {
  const known = values.filter(Boolean);
  return known.find(value => known.filter(candidate => candidate === value).length > known.length / 2);
}

export function combinePhotos(photos) {
  const query = photos.length === 1 ? photos[0].query : normalize(Float32Array.from(photos[0].query,
    (_, i) => photos.reduce((sum, photo) => sum + photo.query[i], 0)));
  const maleTotal = photos.reduce((sum, photo) => sum + photo.maleProbability, 0);
  const measurements = photos.reduce((best, photo) => {
    const candidate = photo.measurements;
    return candidate && (!best || candidate.quality > best.quality) ? candidate : best;
  }, undefined);
  const outline = photos.reduce((best, photo) => {
    const candidate = photo.outline?.shape;
    return candidate && (!best || candidate.quality > best.quality) ? candidate : best;
  }, undefined);
  return {
    query,
    group: maleTotal >= photos.length / 2 ? "m" : "f",
    eyeColor: majority(photos.map(photo => photo.eyeColor)),
    measurements,
    outline,
  };
}
