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
  noseWidth: 6,
  noseLength: 5,
  noseProfile: 4,
  eyeColor: 8,
  hairTexture: 8,
  hairColor: 4,
};
const noseScales = {
  noseWidth: ["narrow", "medium", "wide"],
  noseLength: ["short", "medium", "long"],
};
const noseChannels = {
  noseWidth: "width",
  noseLength: "length",
};

function ratioAgreement(actual, expected, tolerance) {
  if (!Number.isFinite(actual) || actual <= 0 ||
      !Number.isFinite(expected) || expected <= 0) return undefined;
  const error = Math.log(expected / actual) / tolerance;
  return Math.exp(-0.5 * error * error);
}

function compareNoseGeometry(geometry, reference, manualNoseTraits) {
  if (!geometry || !reference) return undefined;
  // Width-to-length is shown on screen. Using it here as well would count
  // the length measurement twice.
  const width = manualNoseTraits?.has("noseWidth") ? undefined :
    ratioAgreement(geometry.widthToFace, reference.widthToFace, 0.12);
  const length = manualNoseTraits?.has("noseLength") ? undefined :
    ratioAgreement(geometry.lengthToFace, reference.lengthToFace, 0.10);
  const agreements = [width, length].filter(value => value !== undefined);
  if (!agreements.length) return undefined;

  // Agreement of 0.6 is neutral. Each ratio can contribute up to 3 points
  // in either direction, without treating nearby values as separate classes.
  const contributions = agreements.map(value => value >= 0.6
    ? 3 * (value - 0.6) / 0.4
    : 3 * (value - 0.6) / 0.6);
  return {
    width: width !== undefined,
    length: length !== undefined,
    similarity: 100 * agreements.reduce((sum, value) => sum + value, 0) / agreements.length,
    bonus: contributions.reduce((sum, value) => sum + Math.max(0, value), 0),
    penalty: contributions.reduce((sum, value) => sum - Math.min(0, value), 0),
  };
}

function compareTraits(description, observed, noseGeometry, automaticNose) {
  const comparisons = [];
  let bonus = 0;
  let penalty = 0;
  for (const [trait, weight] of Object.entries(traitWeights)) {
    const expected = description?.[trait];
    if (!expected?.length || !observed[trait]) continue;

    const scale = noseScales[trait];
    if (scale && expected.length === scale.length) continue;

    const channel = noseChannels[trait];
    if (channel && noseGeometry?.[channel]) continue;

    // When the matching reference has no measurement, the photo estimate
    // falls back to the corresponding description at a smaller weight.
    const points = channel && automaticNose(trait) ? weight * 0.35 : weight;
    const agrees = expected.includes(observed[trait]);
    if (agrees) {
      bonus += points / Math.sqrt(expected.length);
    } else if (scale) {
      const position = scale.indexOf(observed[trait]);
      const steps = Math.min(...expected.map(value => Math.abs(scale.indexOf(value) - position)));
      penalty += steps === 1 ? points / 2 : points;
    } else {
      penalty += points;
    }
    comparisons.push({ trait, agrees, expected });
  }
  return { bonus, penalty, comparisons };
}

export function rank(query, references, group, descriptions = {}, observed = {}, options = {}) {
  const { geometry, referenceGeometry, manualNoseTraits } = options;
  const automaticNose = trait => manualNoseTraits ? !manualNoseTraits.has(trait) : Boolean(geometry);
  return references.filter(reference => reference.group === group).map(reference => {
    const cosine = query.reduce((sum, value, i) => sum + value * reference.vector[i], 0);
    const noseGeometry = compareNoseGeometry(geometry, referenceGeometry?.[reference.path], manualNoseTraits);
    const description = descriptions[reference.path.slice(0, -5)];
    const traits = compareTraits(description, observed, noseGeometry, automaticNose);
    const bonus = traits.bonus + (noseGeometry?.bonus ?? 0);
    const penalty = traits.penalty + (noseGeometry?.penalty ?? 0);
    const base = Math.min(100, Math.max(0, cosine * 100));
    const remaining = 100 - base;
    const boost = bonus > 0 ? remaining * bonus / (remaining + bonus) : 0;
    const score = (base + boost) * (1 - penalty / 100);
    return { ...reference, similarity: score, score, cosine, comparisons: traits.comparisons, noseGeometry };
  }).sort((a, b) => b.score - a.score || b.cosine - a.cosine);
}
