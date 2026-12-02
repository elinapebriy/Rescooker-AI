const assert = require('assert');

const { loadLexicon, createClassifier } = require('./lib/lexicon');
const { evaluateImage, aggregate, formatPercent } = require('./lib/metrics');
const { generateContent, parseJsonText, AuthError } = require('./lib/gemini');
const promptDefs = require('./prompts');

const classifier = createClassifier(loadLexicon());

assert.strictEqual(classifier('mobil'), 'blocked');
assert.strictEqual(classifier('sabun susu'), 'blocked');
assert.strictEqual(classifier('kangkung layu'), 'food');
assert.strictEqual(classifier('kayu manis'), 'food');
assert.strictEqual(classifier('labu botol'), 'unknown');

const perfect = evaluateImage(
  { file: 'perfect.jpg', expected: ['kangkung', 'tempe'] },
  [{ name: 'Kangkung Hijau' }, { name: 'Tempe Papan' }, { name: 'mobil' }],
  classifier
);
assert.strictEqual(perfect.matchedCount, 2);
assert.strictEqual(perfect.detectedCount, 2);
assert.strictEqual(perfect.blocked.length, 1);
assert.strictEqual(perfect.extra.length, 0);
assert.strictEqual(perfect.recall, 1);
assert.strictEqual(perfect.precision, 1);
assert.strictEqual(perfect.nonFoodFalsePositives, 1);

const alias = evaluateImage(
  { file: 'alias.jpg', expected: [{ name: 'kangkung', aliases: ['sayur kangkung'] }] },
  [{ name: 'Sayur Kangkung' }],
  classifier
);
assert.strictEqual(alias.matchedCount, 1);

const containment = evaluateImage(
  { file: 'containment.jpg', expected: ['telur'] },
  [{ name: 'Telur Ayam' }],
  classifier
);
assert.strictEqual(containment.matchedCount, 1);

const partial = evaluateImage(
  { file: 'partial.jpg', expected: ['kangkung', 'tempe'] },
  [{ name: 'Kangkung' }],
  classifier
);
assert.strictEqual(partial.matchedCount, 1);
assert.deepStrictEqual(partial.missed, ['tempe']);
assert.strictEqual(partial.recall, 0.5);

const extra = evaluateImage(
  { file: 'extra.jpg', expected: ['kangkung'] },
  [{ name: 'Kangkung' }, { name: 'Bayam' }],
  classifier
);
assert.deepStrictEqual(extra.extra, ['Bayam']);
assert.strictEqual(extra.precision, 0.5);

const nonFoodBlocked = evaluateImage(
  { file: 'car.jpg', expected: [], nonFood: true },
  [{ name: 'mobil' }],
  classifier
);
assert.strictEqual(nonFoodBlocked.detectedCount, 0);
assert.strictEqual(nonFoodBlocked.blocked.length, 1);
assert.strictEqual(nonFoodBlocked.nonFoodFalsePositives, 1);
assert.strictEqual(nonFoodBlocked.postGuardNonFoodFP, 0);

const nonFoodUnknown = evaluateImage(
  { file: 'unknown.jpg', expected: [], nonFood: true },
  [{ name: 'labu botol' }],
  classifier
);
assert.strictEqual(nonFoodUnknown.detectedCount, 1);
assert.strictEqual(nonFoodUnknown.unknown.length, 1);
assert.strictEqual(nonFoodUnknown.postGuardNonFoodFP, 1);

const summary = aggregate([perfect, partial, extra, nonFoodBlocked, nonFoodUnknown]);
assert.strictEqual(summary.expected, 5);
assert.strictEqual(summary.matched, 4);
assert.strictEqual(summary.recall, 4 / 5);
assert.strictEqual(summary.nonFoodImages, 2);
assert.strictEqual(summary.nonFoodImagesWithRawDetection, 2);
assert.strictEqual(summary.nonFoodImagesWithPostGuardDetection, 1);
assert.strictEqual(formatPercent(null), '-');
assert.strictEqual(formatPercent(0.5), '50.0%');

(async () => {
  assert.deepStrictEqual(
    parseJsonText('```json\n{"items":[{"name":"kangkung"}]}\n```'),
    { items: [{ name: 'kangkung' }] }
  );
  assert.strictEqual(promptDefs.v1.parse([{ name: 'x' }]).length, 1);
  assert.strictEqual(promptDefs.v2.parse({ items: [{ name: 'x' }] }).length, 1);

  const originalFetch = global.fetch;

  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: '{"items":[{"name":"kangkung"}]}' }] } }],
      usageMetadata: { totalTokenCount: 12 }
    })
  });
  const ok = await generateContent({
    apiKey: 'test',
    model: 'test-model',
    prompt: 'test',
    schema: {},
    imageBase64: '',
    mimeType: 'image/jpeg'
  });
  assert.strictEqual(ok.json.usageMetadata.totalTokenCount, 12);

  global.fetch = async () => ({
    ok: false,
    status: 400,
    text: async () => 'bad key'
  });
  await assert.rejects(
    () => generateContent({
      apiKey: 'test',
      model: 'test-model',
      prompt: 'test',
      schema: {},
      imageBase64: '',
      mimeType: 'image/jpeg'
    }),
    (error) => error instanceof AuthError && error.status === 400
  );

  global.fetch = originalFetch;
  console.log('selftest OK');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
