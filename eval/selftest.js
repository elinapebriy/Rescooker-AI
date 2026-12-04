const assert = require('assert');

const { loadLexicon, createClassifier, canonicalize } = require('./lib/lexicon');
const { evaluateImage, aggregate, formatPercent } = require('./lib/metrics');
const { generateContent, parseJsonText, AuthError } = require('./lib/gemini');
const { generateInferHub, extractInferHubText, normalizeUsage } = require('./lib/inferhub');
const promptDefs = require('./prompts');

const lexicon = loadLexicon();
const classifier = createClassifier(lexicon);

assert.strictEqual(classifier('mobil'), 'blocked');
assert.strictEqual(classifier('sabun susu'), 'blocked');
assert.strictEqual(classifier('kangkung layu'), 'food');
assert.strictEqual(classifier('kayu manis'), 'food');
assert.strictEqual(classifier('labu sinar'), 'unknown');

// Frasa makanan harus menang atas kata non-makanan yang lebih pendek.
assert.strictEqual(classifier('sawi sendok'), 'food');
assert.strictEqual(classifier('bunga pepaya'), 'food');
assert.strictEqual(classifier('kacang tanah'), 'food');
assert.strictEqual(classifier('temu kunci'), 'food');
assert.strictEqual(classifier('jeruk kunci'), 'food');
assert.strictEqual(classifier('cabe burung'), 'food');
assert.strictEqual(classifier('daun paku'), 'food');
assert.strictEqual(classifier('bunga lawang'), 'food');
assert.strictEqual(classifier('bunga pekak'), 'food');
assert.strictEqual(classifier('kacang tanah goreng tumbuk kasar'), 'food');

// Frasa non-makanan yang lebih panjang tetap menang.
assert.strictEqual(classifier('minyak kayu putih'), 'blocked');
assert.strictEqual(classifier('ayam peliharaan'), 'blocked');
assert.strictEqual(classifier('ikan hias'), 'blocked');
assert.strictEqual(classifier('air keras'), 'blocked');
assert.strictEqual(classifier('sendok'), 'blocked');
assert.strictEqual(classifier('bunga'), 'blocked');
assert.strictEqual(classifier('kunci'), 'blocked');
assert.strictEqual(classifier('paku'), 'blocked');

// Alias dan ejaan umum.
assert.strictEqual(classifier('caisim'), 'food');
assert.strictEqual(classifier('bawang bombai'), 'food');
assert.strictEqual(classifier('telor'), 'food');
assert.strictEqual(classifier('terigu'), 'food');
assert.strictEqual(classifier('jinten'), 'food');
assert.strictEqual(classifier('kemiri'), 'food');
assert.strictEqual(classifier('pete'), 'food');
assert.strictEqual(classifier('daging'), 'food');
assert.strictEqual(classifier('saori'), 'food');
assert.strictEqual(classifier('saus teriyaki'), 'food');
assert.strictEqual(canonicalize('caisim', lexicon), 'Sawi sendok');
assert.strictEqual(canonicalize('telor', lexicon), 'Telur');
assert.strictEqual(canonicalize('saori', lexicon), 'Saus teriyaki');
assert.strictEqual(canonicalize('kacang tanah', lexicon), 'kacang tanah');

// Umbi-umbian dan nama daerah.
assert.strictEqual(classifier('kimpul'), 'food');
assert.strictEqual(classifier('bentul'), 'food');
assert.strictEqual(classifier('belitung'), 'food');
assert.strictEqual(classifier('keladi'), 'food');
assert.strictEqual(classifier('ganyong'), 'food');
assert.strictEqual(classifier('garut'), 'food');
assert.strictEqual(classifier('uwi'), 'food');
assert.strictEqual(classifier('gembili'), 'food');
assert.strictEqual(classifier('porang'), 'food');
assert.strictEqual(classifier('iles-iles'), 'food');
assert.strictEqual(classifier('suweg'), 'food');
assert.strictEqual(classifier('mbothe'), 'food');
assert.strictEqual(classifier('bengkuang'), 'food');
assert.strictEqual(classifier('ketela pohon'), 'food');
assert.strictEqual(classifier('ubi kayu'), 'food');
assert.strictEqual(classifier('ketela rambat'), 'food');
assert.strictEqual(classifier('ubi ungu'), 'food');
assert.strictEqual(classifier('ubi cilembu'), 'food');
assert.strictEqual(classifier('kentang baby'), 'food');
assert.strictEqual(canonicalize('bentul', lexicon), 'Kimpul');
assert.strictEqual(canonicalize('ketela pohon', lexicon), 'Singkong');
assert.strictEqual(canonicalize('ubi cilembu', lexicon), 'Ubi jalar');
assert.strictEqual(canonicalize('keladi', lexicon), 'Talas');
assert.strictEqual(canonicalize('tomat merah', lexicon), 'Tomat');
assert.strictEqual(canonicalize('tomat cherry', lexicon), 'Tomat');
assert.strictEqual(classifier('tomat merah'), 'food');

const tomatoVariants = evaluateImage(
  { file: 'tomato.jpg', expected: ['tomat'] },
  [
    { name: 'tomat merah' },
    { name: 'tomat cherry' },
    { name: 'tomat hijau' }
  ],
  classifier,
  (name) => canonicalize(name, lexicon)
);
assert.strictEqual(tomatoVariants.detectedCount, 1);
assert.strictEqual(tomatoVariants.matchedCount, 1);
assert.strictEqual(tomatoVariants.extra.length, 0);
assert.strictEqual(tomatoVariants.detected[0].name, 'Tomat');

// Bahan umum Indonesia.
assert.strictEqual(classifier('jengkol'), 'food');
assert.strictEqual(classifier('daun gelang'), 'food');
assert.strictEqual(classifier('bongkrek'), 'food');
assert.strictEqual(classifier('pepes'), 'food');
assert.strictEqual(classifier('otak-otak'), 'food');
assert.strictEqual(classifier('bakwan'), 'food');
assert.strictEqual(classifier('bumbu pecel'), 'food');
assert.strictEqual(classifier('bumbu gado-gado'), 'food');
assert.strictEqual(classifier('bumbu rujak'), 'food');
assert.strictEqual(classifier('bumbu kacang'), 'food');
assert.strictEqual(classifier('bebek'), 'food');
assert.strictEqual(classifier('bebek goreng'), 'food');
assert.strictEqual(classifier('bakmi'), 'food');
assert.strictEqual(classifier('ifumie'), 'food');
assert.strictEqual(classifier('ketoprak'), 'food');
assert.strictEqual(classifier('gado-gado'), 'food');
assert.strictEqual(classifier('pecel'), 'food');
assert.strictEqual(classifier('karedok'), 'food');
assert.strictEqual(classifier('lotek'), 'food');
assert.strictEqual(classifier('rujak'), 'food');
assert.strictEqual(classifier('asinan'), 'food');
assert.strictEqual(classifier('lalapan'), 'food');
assert.strictEqual(classifier('urap'), 'food');
assert.strictEqual(classifier('kecap inggris'), 'food');
assert.strictEqual(classifier('saus barbeque'), 'food');
assert.strictEqual(classifier('saus cabai'), 'food');
assert.strictEqual(classifier('pasta tomat'), 'food');
assert.strictEqual(classifier('susu kedelai'), 'food');
assert.strictEqual(classifier('susu almond'), 'food');
assert.strictEqual(classifier('susu oat'), 'food');
assert.strictEqual(classifier('bubur bayi'), 'food');
assert.strictEqual(classifier('cereal bayi'), 'food');
assert.strictEqual(classifier('mpasi'), 'food');
assert.strictEqual(classifier('sirup'), 'food');
assert.strictEqual(classifier('soda'), 'food');
assert.strictEqual(classifier('cola'), 'food');
assert.strictEqual(classifier('sprite'), 'food');
assert.strictEqual(classifier('fanta'), 'food');
assert.strictEqual(canonicalize('itik', lexicon), 'Bebek');
assert.strictEqual(canonicalize('gula aren', lexicon), 'Gula merah');
assert.strictEqual(canonicalize('susu uht', lexicon), 'Susu');
assert.strictEqual(canonicalize('saus kacang', lexicon), 'Bumbu kacang');
assert.strictEqual(canonicalize('makanan pendamping asi', lexicon), 'Mpasi');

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
  [{ name: 'labu sinar' }],
  classifier
);
assert.strictEqual(nonFoodUnknown.detectedCount, 1);
assert.strictEqual(nonFoodUnknown.unknown.length, 1);
assert.strictEqual(nonFoodUnknown.postGuardNonFoodFP, 1);

const mixedPartial = evaluateImage(
  { file: 'mixed.jpg', expected: ['tomat', 'wortel'], partial: true },
  [{ name: 'Tomat' }, { name: 'Wortel' }, { name: 'Bawang merah' }],
  classifier
);
assert.strictEqual(mixedPartial.matchedCount, 2);
assert.strictEqual(mixedPartial.extra.length, 1);
assert.strictEqual(mixedPartial.partial, true);
assert.strictEqual(mixedPartial.precision, null);
assert.strictEqual(mixedPartial.rawPrecision, null);
const partialSummary = aggregate([mixedPartial]);
assert.strictEqual(partialSummary.recall, 1);
assert.strictEqual(partialSummary.precision, null);
assert.strictEqual(partialSummary.partialImages, 1);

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

  assert.strictEqual(
    extractInferHubText({ choices: [{ message: { content: '{"items":[]}' } }] }),
    '{"items":[]}'
  );
  assert.strictEqual(
    extractInferHubText({ choices: [{ message: { content: [{ type: 'text', text: '{"a":1}' }] } }] }),
    '{"a":1}'
  );
  assert.deepStrictEqual(
    normalizeUsage({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
    { promptTokens: 10, candidateTokens: 5, totalTokens: 15 }
  );

  const originalBase = process.env.INFERHUB_API_BASE;
  process.env.INFERHUB_API_BASE = 'http://mock.local/v1';

  global.fetch = async (url, options) => {
    assert.strictEqual(url, 'http://mock.local/v1/chat/completions');
    assert.strictEqual(options.headers.Authorization, 'Bearer test');
    const body = JSON.parse(options.body);
    assert.strictEqual(body.response_format.type, 'json_schema');
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"items":[{"name":"kangkung"}]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      })
    };
  };
  const inferhubOk = await generateInferHub({
    apiKey: 'test',
    model: 'mock',
    prompt: 'test',
    schema: { type: 'OBJECT' },
    imageBase64: '',
    mimeType: 'image/jpeg'
  });
  assert.strictEqual(inferhubOk.json.usage.total_tokens, 15);
  assert.strictEqual(typeof inferhubOk.latencyMs, 'number');

  let fallbackCalls = 0;
  global.fetch = async (url, options) => {
    fallbackCalls += 1;
    const body = JSON.parse(options.body);
    if (fallbackCalls === 1) {
      assert.strictEqual(body.response_format.type, 'json_schema');
      return {
        ok: false,
        status: 400,
        text: async () => 'response_format json_schema not supported'
      };
    }
    assert.strictEqual(body.response_format.type, 'json_object');
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"items":[]}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      })
    };
  };
  const inferhubFallback = await generateInferHub({
    apiKey: 'test',
    model: 'mock',
    prompt: 'test',
    schema: { type: 'OBJECT' },
    imageBase64: '',
    mimeType: 'image/jpeg'
  });
  assert.strictEqual(fallbackCalls, 2);
  assert.strictEqual(inferhubFallback.json.usage.total_tokens, 2);

  if (originalBase === undefined) delete process.env.INFERHUB_API_BASE;
  else process.env.INFERHUB_API_BASE = originalBase;

  global.fetch = originalFetch;
  console.log('selftest OK');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
