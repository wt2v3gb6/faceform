export function normalize(vector) {
  const magnitude = Math.hypot(...vector);
  if (!Number.isFinite(magnitude) || magnitude === 0) {
    throw new Error("Invalid face descriptor");
  }
  return vector.map(value => value / magnitude);
}

export function parseReferences(rows) {
  return rows.map(([name, path, encoded]) => {
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const data = new DataView(bytes.buffer);
    const vector = Float32Array.from({ length: bytes.length / 4 }, (_, i) => data.getFloat32(i * 4, true));
    return { name, path, group: path.at(-5), vector: normalize(vector) };
  });
}

const traitWeights = {
  eyeColor: 8,
  hairTexture: 8,
  hairColor: 4,
};
const proportionScales = {
  eyeSpacing: { tolerance: 0.035, points: 1.5 },
  cheekRatio: { tolerance: 0.10, points: 2 },
  jawTaper: { tolerance: 0.025, points: 0.75 },
};

function compareProportions(query, reference) {
  if (!query || !reference) return { comparisons: [], bonus: 0, penalty: 0 };
  const weight = Math.min(query.quality, reference.quality);
  if (!(weight > 0)) return { comparisons: [], bonus: 0, penalty: 0 };

  const comparisons = [];
  let bonus = 0;
  let penalty = 0;
  for (const [trait, { tolerance, points }] of Object.entries(proportionScales)) {
    const observed = query[trait];
    const expected = reference[trait];
    if (!(observed > 0 && expected > 0)) continue;
    const error = Math.log(expected / observed) / tolerance;
    const agreement = Math.exp(-0.5 * error * error);
    // A close measurement is a small positive signal. A large difference
    // is a small penalty, reduced when either face is less clearly visible.
    const adjustment = points * weight * (agreement >= 0.6
      ? (agreement - 0.6) / 0.4
      : (agreement - 0.6) / 0.6);
    bonus += Math.max(0, adjustment);
    penalty += Math.max(0, -adjustment);
    comparisons.push({ trait, agreement });
  }
  return { comparisons, bonus, penalty };
}

function compareTraits(description, observed) {
  const comparisons = [];
  let bonus = 0;
  let penalty = 0;
  for (const [trait, weight] of Object.entries(traitWeights)) {
    const expected = description?.[trait];
    if (!expected?.length || !observed[trait]) continue;

    const agrees = expected.includes(observed[trait]);
    if (agrees) {
      bonus += weight / Math.sqrt(expected.length);
    } else {
      penalty += weight;
    }
    comparisons.push({ trait, agrees });
  }
  return { bonus, penalty, comparisons };
}

function areaBoost(region, locations, score) {
  if (!region || !locations?.length) return 0;
  const radians = Math.PI / 180;
  const [longitude, latitude] = region;
  const originCosine = Math.cos(latitude * radians);
  let nearest = Infinity;
  for (const [lon, lat] of locations) {
    // Great-circle distance keeps nearby points across the date line close.
    const a = Math.sin((lat - latitude) * radians / 2) ** 2 +
      originCosine * Math.cos(lat * radians) * Math.sin((lon - longitude) * radians / 2) ** 2;
    nearest = Math.min(nearest, 12742 * Math.asin(Math.sqrt(Math.min(1, a))));
  }
  const proximity = Math.max(0, 1 - nearest / 4000);
  // Keep the small area preference effective for closely ranked high scores.
  return Math.min(2, (100 - score) / 2) * proximity ** 2;
}

function compareSkinTone(query, reference) {
  if (!query || !reference) return undefined;
  const quality = Math.min(query.quality, reference.quality);
  if (!(quality >= 0.55)) return undefined;
  const difference = (query.lightness - reference.lightness) / 10;
  const agreement = Math.exp(-0.5 * difference * difference);
  const weight = 2 * quality;
  const adjustment = weight * (agreement >= 0.6
    ? (agreement - 0.6) / 0.4
    : (agreement - 0.6) / 0.6);
  return { agreement: quality >= 0.7 ? agreement : undefined, adjustment };
}

const outlineWeights = [0.6, 0.8, 1, 1, 1.15, 1.15, 1, 0.8];
const outlineWeightSum = outlineWeights.reduce((sum, weight) => sum + weight, 0);

function compareOutlines(query, reference) {
  if (query?.widths?.length !== outlineWeights.length || reference?.widths?.length !== outlineWeights.length) return undefined;
  const confidence = Math.min(query.quality, reference.quality);
  if (!(confidence > 0)) return undefined;
  const squaredDistance = outlineWeights.reduce((sum, weight, i) =>
    sum + weight * (query.widths[i] - reference.widths[i]) ** 2, 0) / outlineWeightSum;
  if (!Number.isFinite(squaredDistance)) return undefined;
  const agreement = Math.exp(-0.5 * squaredDistance / 0.052 ** 2);
  const adjustment = 8 * Math.min(1, confidence) * (agreement >= 0.6
    ? (agreement - 0.6) / 0.4
    : (agreement - 0.6) / 0.6);
  return { agreement, adjustment };
}

function compareCorners(query, reference) {
  if (query?.jawAngles?.length !== 2 || reference?.jawAngles?.length !== 2) return undefined;
  const confidence = Math.min(query.quality, reference.quality);
  if (!(confidence > 0)) return undefined;
  // Compare both angles without depending on which side a selfie was mirrored to.
  const sharperDifference = Math.min(...query.jawAngles) - Math.min(...reference.jawAngles);
  const widerDifference = Math.max(...query.jawAngles) - Math.max(...reference.jawAngles);
  const angleError = ((sharperDifference / 6) ** 2 + (widerDifference / 6) ** 2) / 2;
  const positionError = (((query.jawWidth - reference.jawWidth) / 0.065) ** 2 +
    ((query.jawDepth - reference.jawDepth) / 0.045) ** 2 +
    ((query.foreheadWidth - reference.foreheadWidth) / 0.065) ** 2) / 3;
  if (!Number.isFinite(angleError + positionError)) return undefined;
  const angleAgreement = Math.exp(-0.5 * angleError);
  const agreement = 0.72 * angleAgreement + 0.28 * Math.exp(-0.5 * positionError);
  const adjustment = 4.5 * Math.min(1, confidence) * (agreement >= 0.6
    ? (agreement - 0.6) / 0.4
    : (agreement - 0.6) / 0.6);
  return { angleAgreement, adjustment };
}

export function rank(query, references, group, descriptions = {}, observed = {}, options = {}) {
  const { region, locations, measurements, referenceMeasurements, skinTone, referenceSkin, outline, referenceOutlines } = options;
  return references.filter(reference => reference.group === group).map(reference => {
    const cosine = query.reduce((sum, value, i) => sum + value * reference.vector[i], 0);
    const key = reference.path.slice(0, -5);
    const { bonus, penalty, comparisons } = compareTraits(descriptions[key], observed);
    const shape = compareProportions(measurements, referenceMeasurements?.[reference.path]);
    const skin = compareSkinTone(skinTone, referenceSkin?.[reference.path]);
    const skinAdjustment = skin?.adjustment ?? 0;
    const referenceOutline = referenceOutlines?.[reference.path];
    const silhouette = compareOutlines(outline, referenceOutline);
    const corners = compareCorners(outline, referenceOutline);
    const outlineAdjustment = silhouette?.adjustment ?? 0;
    const cornerAdjustment = corners?.adjustment ?? 0;
    const positive = bonus + shape.bonus + Math.max(0, skinAdjustment) + Math.max(0, outlineAdjustment) + Math.max(0, cornerAdjustment);
    const base = Math.min(100, Math.max(0, cosine * 100));
    const remaining = 100 - base;
    const boost = positive > 0 ? remaining * positive / (remaining + positive) : 0;
    const negative = penalty + shape.penalty + Math.max(0, -skinAdjustment) + Math.max(0, -outlineAdjustment) + Math.max(0, -cornerAdjustment);
    const appearance = (base + boost) * (1 - negative / 100);
    const regionBonus = areaBoost(region, locations?.[key], appearance);
    const score = appearance + regionBonus;
    return { ...reference, similarity: score, score, cosine, comparisons, proportions: shape.comparisons,
      skinAgreement: skin?.agreement, outlineAgreement: silhouette?.agreement, jawAngleAgreement: corners?.angleAgreement, regionBonus };
  }).sort((a, b) => b.score - a.score || b.cosine - a.cosine);
}
