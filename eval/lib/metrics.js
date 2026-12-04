const { normalizeTerm } = require('./lexicon');

function toExpectedEntries(expected) {
  return (expected || []).map((entry) => {
    if (typeof entry === 'string') return { name: entry, aliases: [] };
    if (entry && typeof entry.name === 'string') {
      return { name: entry.name, aliases: Array.isArray(entry.aliases) ? entry.aliases : [] };
    }
    throw new Error(`Format expected tidak valid: ${JSON.stringify(entry)}`);
  });
}

function expectedNames(image) {
  return toExpectedEntries(image.expected).map((entry) => entry.name);
}

function containsText(haystack, needle) {
  const h = ` ${normalizeTerm(haystack)} `;
  const n = ` ${normalizeTerm(needle)} `;
  if (!n.trim()) return false;
  return h.includes(n);
}

function matchesExpected(detectedName, expectedEntry) {
  const candidates = [expectedEntry.name, ...expectedEntry.aliases];
  return candidates.some((candidate) => (
    containsText(detectedName, candidate) || containsText(candidate, detectedName)
  ));
}

function safeRatio(numerator, denominator) {
  return denominator === 0 ? null : numerator / denominator;
}

function evaluateImage(image, detectedItems, classifyIngredient, canonicalizeName = (name) => name) {
  const expected = toExpectedEntries(image.expected);
  const partial = Boolean(image.partial);
  const seen = new Set();
  const items = (detectedItems || [])
    .map((item) => {
      const rawName = String(item?.name || '').trim();
      const name = String(canonicalizeName(rawName) || rawName).trim();
      const verdict = classifyIngredient(name);
      return { ...item, name, verdict };
    })
    .filter((item) => {
      if (!item.name) return false;
      const key = normalizeTerm(item.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  const blocked = items.filter((item) => item.verdict === 'blocked');
  const unknown = items.filter((item) => item.verdict === 'unknown');
  const verified = items.filter((item) => item.verdict === 'food');
  const matchable = items.filter((item) => item.verdict !== 'blocked');

  const used = new Set();
  const matched = [];
  const missed = [];

  for (const exp of expected) {
    let foundIndex = -1;
    for (let i = 0; i < matchable.length; i += 1) {
      if (used.has(i)) continue;
      if (matchesExpected(matchable[i].name, exp)) {
        foundIndex = i;
        break;
      }
    }
    if (foundIndex >= 0) {
      used.add(foundIndex);
      matched.push({ expected: exp.name, detected: matchable[foundIndex].name });
    } else {
      missed.push(exp.name);
    }
  }

  const extra = matchable
    .filter((_, index) => !used.has(index))
    .map((item) => item.name);

  const expectedCount = expected.length;
  const matchedCount = matched.length;
  const rawDetectedCount = items.length;
  const detectedCount = matchable.length;

  return {
    file: image.file,
    nonFood: Boolean(image.nonFood),
    notes: image.notes || '',
    expected: expected.map((entry) => entry.name),
    detected: items.map((item) => ({
      name: item.name,
      verdict: item.verdict,
      confidence: Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : null
    })),
    blocked: blocked.map((item) => item.name),
    unknown: unknown.map((item) => item.name),
    verified: verified.map((item) => item.name),
    matched,
    missed,
    extra,
    partial,
    expectedCount,
    matchedCount,
    rawDetectedCount,
    detectedCount,
    recall: safeRatio(matchedCount, expectedCount),
    precision: partial ? null : safeRatio(matchedCount, detectedCount),
    rawPrecision: partial ? null : safeRatio(matchedCount, rawDetectedCount),
    nonFoodFalsePositives: blocked.length,
    postGuardNonFoodFP: image.nonFood ? detectedCount : 0
  };
}

function aggregate(results) {
  const totals = results.reduce((acc, result) => {
    acc.expected += result.expectedCount || 0;
    acc.matched += result.matchedCount || 0;
    acc.rawDetected += result.rawDetectedCount || 0;
    acc.detected += result.detectedCount || 0;
    acc.blocked += (result.blocked || []).length;
    acc.unknown += (result.unknown || []).length;
    acc.verified += (result.verified || []).length;
    acc.latencyMs += result.latencyMs || 0;
    acc.totalTokens += result.totalTokens || 0;
    if (result.error) acc.errors += 1;
    if (result.partial) {
      acc.partialImages += 1;
    } else {
      acc.fullMatched += result.matchedCount || 0;
      acc.fullDetected += result.detectedCount || 0;
      acc.fullRawDetected += result.rawDetectedCount || 0;
    }
    if (result.nonFood) {
      acc.nonFoodImages += 1;
      if ((result.detected || []).length > 0) acc.nonFoodImagesWithRawDetection += 1;
      if (result.postGuardNonFoodFP > 0) acc.nonFoodImagesWithPostGuardDetection += 1;
    }
    return acc;
  }, {
    expected: 0,
    matched: 0,
    rawDetected: 0,
    detected: 0,
    blocked: 0,
    unknown: 0,
    verified: 0,
    latencyMs: 0,
    totalTokens: 0,
    errors: 0,
    fullMatched: 0,
    fullDetected: 0,
    fullRawDetected: 0,
    partialImages: 0,
    nonFoodImages: 0,
    nonFoodImagesWithRawDetection: 0,
    nonFoodImagesWithPostGuardDetection: 0
  });

  return {
    ...totals,
    images: results.length,
    recall: safeRatio(totals.matched, totals.expected),
    precision: safeRatio(totals.fullMatched, totals.fullDetected),
    rawPrecision: safeRatio(totals.fullMatched, totals.fullRawDetected),
    avgLatencyMs: results.length ? totals.latencyMs / results.length : 0,
    nonFoodRawDetectionRate: safeRatio(totals.nonFoodImagesWithRawDetection, totals.nonFoodImages),
    nonFoodPostGuardDetectionRate: safeRatio(totals.nonFoodImagesWithPostGuardDetection, totals.nonFoodImages)
  };
}

function formatPercent(value) {
  return value === null || value === undefined ? '-' : `${(value * 100).toFixed(1)}%`;
}

module.exports = {
  toExpectedEntries,
  expectedNames,
  matchesExpected,
  evaluateImage,
  aggregate,
  formatPercent
};
