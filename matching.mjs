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
  let adjustment = 0;
  for (const [trait, weight] of Object.entries(traitWeights)) {
    const expected = description?.[trait];
    if (!expected?.length || !observed[trait]) continue;

    const agrees = expected.includes(observed[trait]);
    const scale = noseScales[trait];
    if (scale && expected.length === scale.length) continue;
    if (agrees) {
      adjustment += weight / Math.sqrt(expected.length);
    } else if (scale) {
      const position = scale.indexOf(observed[trait]);
      const steps = Math.min(...expected.map(value => Math.abs(scale.indexOf(value) - position)));
      adjustment -= steps === 1 ? weight / 2 : weight;
    } else {
      adjustment -= weight;
    }
    comparisons.push({ trait, agrees, expected });
  }
  return { adjustment, comparisons };
}

export function rank(query, references, group, descriptions = {}, observed = {}) {
  return references.filter(reference => reference.group === group).map(reference => {
    const cosine = query.reduce((sum, value, i) => sum + value * reference.vector[i], 0);
    const description = descriptions[reference.path.slice(0, -5)];
    const { adjustment, comparisons } = compareTraits(description, observed);
    const score = cosine * 100 + adjustment;
    const similarity = Math.min(100, Math.max(0, score));
    return { ...reference, similarity, score, cosine, comparisons };
  }).sort((a, b) => b.score - a.score || b.cosine - a.cosine);
}
