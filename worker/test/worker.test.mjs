import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  normalizeSpeechText,
  escapeXml,
  buildSsml,
  createSilentWav,
  makeCacheKey,
  RateLimitDO
} from '../src/index.mjs';
import {
  buildInferhubVisionPayload,
  callInferhubVision
} from '../src/vision.mjs';
import {
  buildInferhubRecipePayload,
  normalizeRecipeResponse,
  validateRecipeRescuedItems,
  callInferhubRecipe
} from '../src/recipe.mjs';

test('normalizes symbols for speech', () => {
  assert.equal(
    normalizeSpeechText('Sisa < 24 jam. CO₂ 1 kg. Rp 10.000 & hemat.'),
    'Sisa kurang dari 24 jam. CO2 1 kilogram. rupiah 10.000 dan hemat.'
  );
});

test('escapes XML in SSML', () => {
  assert.equal(escapeXml('<b> & "x"</b>'), '&lt;b&gt; &amp; &quot;x&quot;&lt;/b&gt;');
});

test('builds SSML with escaped text', () => {
  const ssml = buildSsml('Sisa < 24 jam & aman', 'id-ID-GadisNeural', 0.95);
  assert.match(ssml, /<voice name="id-ID-GadisNeural">/);
  assert.match(ssml, /<prosody rate="0.95">Sisa &lt; 24 jam &amp; aman<\/prosody>/);
});

test('rejects unsafe voice names', () => {
  assert.throws(() => buildSsml('tes', 'id-ID" onload="x', 0.95), /Voice tidak valid/);
});

test('creates a valid silent WAV header', () => {
  const buffer = createSilentWav(300, 8000);
  const bytes = new Uint8Array(buffer);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(bytes.slice(8, 12)), 'WAVE');
  assert.equal(buffer.byteLength, 44 + 2400 * 2);
});

test('cache key is stable and provider-aware', async () => {
  const input = { provider: 'azure', voice: 'id-ID-GadisNeural', rate: 0.95, text: 'Sisa kurang dari 24 jam.' };
  const first = await makeCacheKey(input);
  const second = await makeCacheKey(input);
  const mock = await makeCacheKey({ ...input, provider: 'mock' });

  assert.equal(first, second);
  assert.match(first, /^v1\/azure\/id-ID-GadisNeural\/0\.95\/[a-f0-9]{64}\.mp3$/);
  assert.match(mock, /\.wav$/);
  assert.notEqual(first, mock);
});

test('mock provider returns WAV with CORS', async () => {
  const cacheStore = new Map();
  globalThis.caches = {
    default: {
      async match(request) { return cacheStore.get(request.url); },
      async put(request, response) { cacheStore.set(request.url, response); }
    }
  };

  const env = {
    TTS_PROVIDER: 'mock',
    ALLOWED_ORIGIN: 'http://localhost:8765',
    TTS_VOICE: 'id-ID-GadisNeural',
    ALLOWED_VOICES: 'id-ID-GadisNeural',
    TTS_RATE: '0.95',
    MAX_CHARS: '300'
  };
  const ctx = { waitUntil(promise) { return promise; } };
  const response = await worker.fetch(new Request('http://worker.local/api/tts?text=Sisa%20%3C%2024%20jam', {
    headers: { Origin: 'http://localhost:8765' }
  }), env, ctx);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:8765');
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF');
});

test('rejects forbidden origin and long text', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  const env = {
    TTS_PROVIDER: 'mock',
    ALLOWED_ORIGIN: 'http://localhost:8765',
    TTS_VOICE: 'id-ID-GadisNeural',
    ALLOWED_VOICES: 'id-ID-GadisNeural',
    TTS_RATE: '0.95',
    MAX_CHARS: '10'
  };
  const ctx = { waitUntil(promise) { return promise; } };

  const forbidden = await worker.fetch(new Request('http://worker.local/api/tts?text=tes', {
    headers: { Origin: 'https://evil.example' }
  }), env, ctx);
  assert.equal(forbidden.status, 403);

  const tooLong = await worker.fetch(new Request('http://worker.local/api/tts?text=abcdefghijk'), env, ctx);
  assert.equal(tooLong.status, 400);
});

test('builds InferHub vision payload with data URI', () => {
  const payload = buildInferhubVisionPayload('abc123', 'image/jpeg', 'zai/glm-4.6v');
  assert.equal(payload.model, 'zai/glm-4.6v');
  assert.equal(payload.temperature, 0.2);
  const content = payload.messages[0].content;
  assert.equal(content[0].type, 'text');
  assert.match(content[0].text, /Computer Vision RESCOOKER AI/);
  assert.equal(content[1].type, 'image_url');
  assert.equal(content[1].image_url.url, 'data:image/jpeg;base64,abc123');
});

test('callInferhubVision maps OpenAI response to Gemini shape', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({
      choices: [{ message: { content: '[{"name":"Kangkung"}]' } }],
      usage: { total_tokens: 12 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const env = {
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_MODEL: 'zai/glm-4.6v',
    INFERHUB_BASE_URL: 'https://api.inferhub.dev/v1'
  };
  const result = await callInferhubVision({
    image: 'abc123',
    mimeType: 'image/jpeg',
    env,
    fetchImpl
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.inferhub.dev/v1/chat/completions');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(payload.model, 'zai/glm-4.6v');
  assert.equal(payload.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,abc123');
  assert.equal(result.candidates[0].content.parts[0].text, '[{"name":"Kangkung"}]');
});

test('callInferhubVision throws on empty content', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '' } }]
  }), { status: 200 });

  await assert.rejects(
    () => callInferhubVision({
      image: 'abc',
      mimeType: 'image/jpeg',
      env: { INFERHUB_API_KEY: 'test-key' },
      fetchImpl
    }),
    /respons kosong/
  );
});

test('callInferhubVision throws without key', async () => {
  await assert.rejects(
    () => callInferhubVision({
      image: 'abc',
      mimeType: 'image/jpeg',
      env: {},
      fetchImpl: async () => new Response('{}', { status: 200 })
    }),
    /INFERHUB_API_KEY/
  );
});

test('vision proxy returns Gemini response', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };

  const env = {
    GEMINI_API_KEY: 'test-key',
    GEMINI_VISION_MODEL: 'test-model',
    ALLOWED_ORIGIN: 'http://localhost:8765',
    MAX_IMAGE_CHARS: '8000000'
  };

  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '[]' }] } }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765'
    },
    body: JSON.stringify({ image: 'abc123', mimeType: 'image/jpeg' })
  }), env, { waitUntil(promise) { return promise; } });

  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(captured.url, /models\/test-model:generateContent/);
  assert.equal(captured.body.contents[0].parts[1].inlineData.data, 'abc123');
  assert.equal(captured.body.generationConfig.responseSchema.type, 'ARRAY');
  assert.equal(body.candidates[0].content.parts[0].text, '[]');
});

test('vision proxy validates input', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  const env = { GEMINI_API_KEY: 'test-key', ALLOWED_ORIGIN: 'http://localhost:8765' };
  const ctx = { waitUntil(promise) { return promise; } };

  const missing = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    body: JSON.stringify({ mimeType: 'image/jpeg' })
  }), env, ctx);
  assert.equal(missing.status, 400);

  const badMime = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    body: JSON.stringify({ image: 'abc', mimeType: 'image/gif' })
  }), env, ctx);
  assert.equal(badMime.status, 400);

  const noKey = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    body: JSON.stringify({ image: 'abc', mimeType: 'image/jpeg' })
  }), {}, ctx);
  assert.equal(noKey.status, 502);
});

test('vision proxy routes to InferHub provider', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };

  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      choices: [{ message: { content: '[{"name":"Kangkung"}]' } }],
      usage: { total_tokens: 10 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const env = {
    VISION_PROVIDER: 'inferhub',
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_MODEL: 'zai/glm-4.6v',
    ALLOWED_ORIGIN: 'http://localhost:8765'
  };

  const response = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765'
    },
    body: JSON.stringify({ image: 'abc123', mimeType: 'image/jpeg' })
  }), env, { waitUntil(promise) { return promise; } });

  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(captured.url, /chat\/completions$/);
  assert.equal(captured.options.headers.Authorization, 'Bearer test-key');
  assert.equal(body.candidates[0].content.parts[0].text, '[{"name":"Kangkung"}]');
});

const VALID_RECIPE_TEXT = JSON.stringify([{
  title: 'Tempe Goreng',
  servings: 2,
  prepTime: '15 menit, wajan',
  rescuedItems: ['Tempe'],
  extraPantry: ['Bawang putih', 'Garam'],
  steps: ['Potong tempe', 'Panaskan wajan', 'Goreng hingga matang'],
  zeroWasteTip: 'Simpan sisa tempe di wadah tertutup',
  allergens: ['kedelai'],
  halalStatus: 'perlu_dicek',
  safetyWarnings: []
}]);

test('builds InferHub recipe payload with safety prompt', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const payload = buildInferhubRecipePayload({
    ingredients,
    tool: 'Wajan',
    timeBudget: 'Praktis',
    model: 'ag/gemini-3.8-flash-high'
  });

  assert.equal(payload.model, 'ag/gemini-3.8-flash-high');
  assert.equal(payload.temperature, 0.3);
  assert.match(payload.messages[0].content, /TEPAT SATU objek/);
  assert.match(payload.messages[0].content, /safetyWarnings/);
  assert.match(payload.messages[0].content, /perlu_dicek/);
});

test('callInferhubRecipe maps OpenAI response to Gemini shape', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({
      choices: [{ message: { content: VALID_RECIPE_TEXT } }],
      usage: { total_tokens: 15 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const env = {
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_RECIPE_MODEL: 'ag/gemini-3.8-flash-high',
    INFERHUB_BASE_URL: 'https://api.inferhub.dev/v1',
    RECIPE_TIMEOUT_MS: '45000'
  };
  const result = await callInferhubRecipe({
    ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
    tool: 'Wajan',
    timeBudget: 'Praktis',
    env,
    fetchImpl
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.inferhub.dev/v1/chat/completions');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(payload.model, 'ag/gemini-3.8-flash-high');
  assert.match(payload.messages[0].content, /safetyWarnings/);
  assert.equal(result.candidates[0].content.parts[0].text, VALID_RECIPE_TEXT);
  assert.equal(result.usageMetadata.totalTokenCount, 15);
});

test('callInferhubRecipe falls back when primary model has no capacity', async () => {
  const calls = [];
  const responses = [
    () => new Response(JSON.stringify({
      error: { message: 'no available provider for ag/gemini-3.8-flash-high', type: 'no_capacity' }
    }), { status: 503, headers: { 'Content-Type': 'application/json' } }),
    () => new Response(JSON.stringify({
      choices: [{ message: { content: VALID_RECIPE_TEXT } }],
      usage: { total_tokens: 18 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  ];

  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return responses[calls.length - 1]();
  };

  const env = {
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_RECIPE_MODEL: 'ag/gemini-3.8-flash-high',
    INFERHUB_RECIPE_FALLBACK_MODELS: 'ag/gemini-4-hydrogen,zai/glm-5.3-flash',
    INFERHUB_BASE_URL: 'https://api.inferhub.dev/v1',
    RECIPE_TIMEOUT_MS: '45000'
  };
  const result = await callInferhubRecipe({
    ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
    tool: 'Wajan',
    timeBudget: 'Praktis',
    env,
    fetchImpl
  });

  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[0].options.body).model, 'ag/gemini-3.8-flash-high');
  assert.equal(JSON.parse(calls[1].options.body).model, 'ag/gemini-4-hydrogen');
  assert.equal(result.model, 'ag/gemini-4-hydrogen');
  assert.equal(result.candidates[0].content.parts[0].text, VALID_RECIPE_TEXT);
  assert.equal(result.usageMetadata.totalTokenCount, 18);
});

test('normalizes and validates one recipe response', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const recipes = normalizeRecipeResponse('```json\n' + VALID_RECIPE_TEXT + '\n```', ingredients);

  assert.equal(recipes.length, 1);
  assert.equal(recipes[0].title, 'Tempe Goreng');
  assert.deepEqual(recipes[0].rescuedItems, ['Tempe']);
  assert.deepEqual(recipes[0].allergens, ['kedelai']);
  assert.equal(recipes[0].halalStatus, 'perlu_dicek');
});

test('rejects multiple recipe responses', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const rawText = JSON.stringify([JSON.parse(VALID_RECIPE_TEXT)[0], JSON.parse(VALID_RECIPE_TEXT)[0]]);

  assert.throws(
    () => normalizeRecipeResponse(rawText, ingredients),
    /tepat satu/
  );
});

test('rejects invalid recipe allergens', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const recipe = JSON.parse(VALID_RECIPE_TEXT)[0];
  recipe.allergens = ['udang'];
  const rawText = JSON.stringify([recipe]);

  assert.throws(
    () => normalizeRecipeResponse(rawText, ingredients),
    /Allergen tidak valid/
  );
});

test('normalizes scalar optional recipe arrays', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const recipe = JSON.parse(VALID_RECIPE_TEXT)[0];
  recipe.allergens = 'Kedelai';
  recipe.safetyWarnings = 'Periksa tanggal kedaluwarsa';
  const recipes = normalizeRecipeResponse(JSON.stringify([recipe]), ingredients);

  assert.deepEqual(recipes[0].allergens, ['kedelai']);
  assert.deepEqual(recipes[0].safetyWarnings, ['Periksa tanggal kedaluwarsa']);
});

test('callInferhubRecipe throws without key', async () => {
  await assert.rejects(
    () => callInferhubRecipe({
      ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
      tool: 'Wajan',
      timeBudget: 'Praktis',
      env: {},
      fetchImpl: async () => new Response('{}', { status: 200 })
    }),
    /INFERHUB_API_KEY/
  );
});

test('rejects rescued items outside provided ingredients', () => {
  const ingredients = [{ name: 'Tempe' }, { name: 'Kangkung' }];
  const recipes = [
    { rescuedItems: ['Tempe', 'Kangkung'] },
    { rescuedItems: ['Tempe Goreng'] }
  ];
  const invalid = validateRecipeRescuedItems(recipes, ingredients);
  assert.deepEqual(invalid, ['Tempe Goreng']);
});

test('recipe proxy routes to InferHub', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };

  const env = {
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_RECIPE_MODEL: 'ag/gemini-3.8-flash-high',
    INFERHUB_BASE_URL: 'https://api.inferhub.dev/v1',
    ALLOWED_ORIGIN: 'http://localhost:8765'
  };

  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      choices: [{ message: { content: VALID_RECIPE_TEXT } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await worker.fetch(new Request('http://worker.local/api/recipe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765'
    },
    body: JSON.stringify({
      ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
      tool: 'Wajan',
      timeBudget: 'Praktis'
    })
  }), env, { waitUntil(promise) { return promise; } });

  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(captured.url, /chat\/completions$/);
  assert.equal(captured.body.model, 'ag/gemini-3.8-flash-high');
  assert.match(captured.body.messages[0].content, /perlu_dicek/);
  assert.deepEqual(JSON.parse(body.candidates[0].content.parts[0].text), JSON.parse(VALID_RECIPE_TEXT));
});

test('recipe proxy rejects rescued items outside provided ingredients', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  const invalidRecipe = JSON.parse(VALID_RECIPE_TEXT)[0];
  invalidRecipe.title = 'Ayam Goreng';
  invalidRecipe.rescuedItems = ['Ayam'];
  invalidRecipe.allergens = [];
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify([invalidRecipe]) } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const env = {
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_RECIPE_MODEL: 'ag/gemini-3.8-flash-high',
    ALLOWED_ORIGIN: 'http://localhost:8765'
  };
  const response = await worker.fetch(new Request('http://worker.local/api/recipe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765'
    },
    body: JSON.stringify({
      ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
      tool: 'Wajan',
      timeBudget: 'Praktis'
    })
  }), env, { waitUntil(promise) { return promise; } });

  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error, 'recipe_failed');
});

function createRateLimiter({ success = true } = {}) {
  const calls = [];
  return {
    calls,
    limit(request) {
      calls.push(request);
      return { success };
    }
  };
}

test('rate limits text to speech per client and endpoint', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  const limiter = createRateLimiter({ success: false });
  const env = {
    TTS_PROVIDER: 'mock',
    ALLOWED_ORIGIN: 'http://localhost:8765',
    ALLOWED_VOICES: 'id-ID-GadisNeural',
    TTS_RATE: '0.95',
    TTS_RATE_LIMITER: limiter
  };
  const ctx = { waitUntil(promise) { return promise; } };
  const makeRequest = () => worker.fetch(new Request('http://worker.local/api/tts?text=Halo', {
    headers: {
      Origin: 'http://localhost:8765',
      'CF-Connecting-IP': '203.0.113.10'
    }
  }), env, ctx);

  const blocked = await makeRequest();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '60');
  const body = await blocked.json();
  assert.equal(body.error, 'rate_limited');
  assert.deepEqual(limiter.calls, [{ key: 'tts:203.0.113.10' }]);
});

test('strictly counts rate limit windows in Durable Object storage', async () => {
  const storage = new Map();
  const alarms = [];
  const state = {
    storage: {
      async get(key) { return storage.get(key); },
      async put(key, value) { storage.set(key, value); },
      async delete(key) { return storage.delete(key); },
      async list() { return storage; },
      async getAlarm() { return alarms.at(-1) || null; },
      async setAlarm(time) { alarms.push(time); }
    }
  };
  const rateLimitDO = new RateLimitDO(state, {});
  const request = (ip) => new Request('https://rate-limit.internal/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: `recipe:${ip}`, limit: 2, periodSeconds: 60 })
  });

  const first = await rateLimitDO.fetch(request('203.0.113.20'));
  const second = await rateLimitDO.fetch(request('203.0.113.20'));
  const third = await rateLimitDO.fetch(request('203.0.113.20'));
  const otherClient = await rateLimitDO.fetch(request('203.0.113.21'));

  assert.deepEqual([...storage.keys()], ['recipe:203.0.113.20', 'recipe:203.0.113.21']);
  const stored = storage.get('recipe:203.0.113.20');
  assert.equal(stored.count, 3);
  assert.equal(stored.resetAt, alarms.at(-1) - 1000);
  assert.equal((await first.json()).success, true);
  assert.equal((await second.json()).success, true);
  assert.equal((await third.json()).success, false);
  assert.equal((await otherClient.json()).success, true);
});

test('allows different clients and endpoints with independent rate limit keys', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  const visionLimiter = createRateLimiter();
  const recipeLimiter = createRateLimiter();
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: VALID_RECIPE_TEXT } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const env = {
    ALLOWED_ORIGIN: 'http://localhost:8765',
    VISION_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'test-key',
    VISION_RATE_LIMITER: visionLimiter,
    RECIPE_RATE_LIMITER: recipeLimiter,
    INFERHUB_API_KEY: 'test-key',
    INFERHUB_RECIPE_MODEL: 'ag/gemini-3.8-flash-high'
  };
  const ctx = { waitUntil(promise) { return promise; } };

  const visionResponse = await worker.fetch(new Request('http://worker.local/api/vision', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765',
      'CF-Connecting-IP': '203.0.113.10'
    },
    body: JSON.stringify({ image: 'abc123', mimeType: 'image/jpeg' })
  }), env, ctx);
  assert.equal(visionResponse.status, 200);
  assert.deepEqual(visionLimiter.calls, [{ key: 'vision:203.0.113.10' }]);

  const recipeResponse = await worker.fetch(new Request('http://worker.local/api/recipe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8765',
      'CF-Connecting-IP': '203.0.113.11'
    },
    body: JSON.stringify({
      ingredients: [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }],
      tool: 'Wajan',
      timeBudget: 'Praktis'
    })
  }), env, ctx);
  assert.equal(recipeResponse.status, 200);
  assert.deepEqual(recipeLimiter.calls, [{ key: 'recipe:203.0.113.11' }]);
});
