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
function compareTraits(description, observed) {
  const comparisons = [];
  let bonus = 0;
  let penalty = 0;
  for (const [trait, weight] of Object.entries(traitWeights)) {
    const expected = description?.[trait];
    if (!expected?.length || !observed[trait]) continue;

    const scale = noseScales[trait];
    if (scale && expected.length === scale.length) continue;

    const agrees = expected.includes(observed[trait]);
    if (agrees) {
      bonus += weight / Math.sqrt(expected.length);
    } else if (scale) {
      const position = scale.indexOf(observed[trait]);
      const steps = Math.min(...expected.map(value => Math.abs(scale.indexOf(value) - position)));
      penalty += steps === 1 ? weight / 2 : weight;
    } else {
      penalty += weight;
    }
    comparisons.push({ trait, agrees, expected });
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
  return Math.min(2, (100 - score) * 0.1) * proximity ** 2;
}

export function rank(query, references, group, descriptions = {}, observed = {}, options = {}) {
  const { region, locations } = options;
  return references.filter(reference => reference.group === group).map(reference => {
    const cosine = query.reduce((sum, value, i) => sum + value * reference.vector[i], 0);
    const key = reference.path.slice(0, -5);
    const { bonus, penalty, comparisons } = compareTraits(descriptions[key], observed);
    const base = Math.min(100, Math.max(0, cosine * 100));
    const remaining = 100 - base;
    const boost = bonus > 0 ? remaining * bonus / (remaining + bonus) : 0;
    const appearance = (base + boost) * (1 - penalty / 100);
    const regionBonus = areaBoost(region, locations?.[key], appearance);
    const score = appearance + regionBonus;
    return { ...reference, similarity: score, score, cosine, comparisons, regionBonus };
  }).sort((a, b) => b.score - a.score || b.cosine - a.cosine);
}
