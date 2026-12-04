import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  normalizeSpeechText,
  escapeXml,
  buildSsml,
  createSilentWav,
  makeCacheKey
} from '../src/index.mjs';
import {
  buildInferhubVisionPayload,
  callInferhubVision
} from '../src/vision.mjs';
import {
  buildRecipePayload,
  validateRecipeRescuedItems,
  callGeminiRecipe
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

test('builds recipe payload with safety schema', () => {
  const ingredients = [{ name: 'Tempe', priority: 'MEDIUM', shelfLife: '2-3 hari' }];
  const payload = buildRecipePayload({
    ingredients,
    tool: 'Wajan',
    timeBudget: 'Praktis'
  });

  assert.match(payload.contents[0].parts[0].text, /safetyWarnings/);
  assert.match(payload.contents[0].parts[0].text, /perlu_dicek/);
  assert.equal(payload.generationConfig.responseSchema.items.properties.allergens.type, 'ARRAY');
  assert.ok(payload.generationConfig.responseSchema.items.required.includes('safetyWarnings'));
});

test('rejects rescued items outside provided ingredients', () => {
  const ingredients = [{ name: 'Tempe' }, { name: 'Kangkung' }];
  const recipes = [
    { rescuedItems: ['Tempe', 'Kangkung'] },
    { rescuedItems: ['Ayam goreng'] }
  ];
  const invalid = validateRecipeRescuedItems(recipes, ingredients);
  assert.deepEqual(invalid, ['Ayam goreng']);
});

test('recipe proxy returns Gemini response', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };

  const env = {
    GEMINI_API_KEY: 'test-key',
    GEMINI_RECIPE_MODEL: 'test-model',
    ALLOWED_ORIGIN: 'http://localhost:8765'
  };

  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '[{"title":"Tempe Goreng","rescuedItems":["Tempe"]}]' } ] } }],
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
  assert.match(captured.url, /models\/test-model:generateContent/);
  assert.equal(captured.body.generationConfig.responseSchema.items.properties.halalStatus.enum[0], 'perlu_dicek');
  assert.equal(body.candidates[0].content.parts[0].text, '[{"title":"Tempe Goreng","rescuedItems":["Tempe"]}]');
});

test('recipe proxy rejects rescued items outside provided ingredients', async () => {
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {}
    }
  };
  globalThis.fetch = async () => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: '[{"title":"Ayam Goreng","rescuedItems":["Ayam"]}]' } ] } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const env = { GEMINI_API_KEY: 'test-key', ALLOWED_ORIGIN: 'http://localhost:8765' };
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
