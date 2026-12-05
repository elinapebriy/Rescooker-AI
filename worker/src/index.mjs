import { callGeminiVision, callInferhubVision } from './vision.mjs';
import { callInferhubRecipe, normalizeRecipeResponse } from './recipe.mjs';

const CACHE_VERSION = 'v1';
const DEFAULT_VOICE = 'id-ID-GadisNeural';
const DEFAULT_RATE = 0.95;
const DEFAULT_MAX_CHARS = 300;

export function normalizeSpeechText(text) {
  return String(text ?? '')
    .replace(/CO₂/g, 'CO2')
    .replace(/</g, 'kurang dari ')
    .replace(/>/g, 'lebih dari ')
    .replace(/\bRp\b/g, 'rupiah')
    .replace(/\bkg\b/gi, 'kilogram')
    .replace(/\bcm\b/gi, 'sentimeter')
    .replace(/&/g, ' dan ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeXml(value) {
  return String(value ?? '').replace(/[<>&'"]/g, (char) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;'
  }[char]));
}

export function buildSsml(text, voice, rate) {
  if (!/^[A-Za-z0-9-]+$/.test(voice)) {
    throw new Error('Voice tidak valid');
  }
  return [
    '<speak version="1.0" xml:lang="id-ID">',
    `<voice name="${escapeXml(voice)}">`,
    `<prosody rate="${rate}">${escapeXml(text)}</prosody>`,
    '</voice>',
    '</speak>'
  ].join('');
}

export function createSilentWav(durationMs = 300, sampleRate = 8000) {
  const sampleCount = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = sampleCount * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  return buffer;
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function makeCacheKey({ provider, voice, rate, text }) {
  const payload = `${provider}|${voice}|${rate}|${text}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const extension = provider === 'mock' ? 'wav' : 'mp3';
  return `${CACHE_VERSION}/${provider}/${voice}/${rate}/${toHex(digest)}.${extension}`;
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = allowedOrigins(env);
  const allowOrigin = origin && allowed.includes(origin) ? origin : (allowed[0] || '*');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin'
  };
}

function isAllowedOrigin(origin, env) {
  if (!origin) return true;
  return allowedOrigins(env).includes(origin);
}

function jsonResponse(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

const RATE_LIMIT_PERIOD_SECONDS = 60;
const RATE_LIMITS = {
  vision: 10,
  recipe: 6,
  tts: 30
};

function getClientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

async function enforceRateLimit(request, env, scope) {
  const limiter = env?.RATE_LIMIT_DO;
  if (!limiter?.idFromName) {
    const fallback = env?.[`${scope.toUpperCase()}_RATE_LIMITER`];
    if (!fallback?.limit) {
      return { success: true };
    }

    return fallback.limit({ key: `${scope}:${getClientIp(request)}` });
  }

  const key = `${scope}:${getClientIp(request)}`;
  const objectId = limiter.idFromName(key);
  const object = limiter.get(objectId);
  const response = await object.fetch('https://rate-limit.internal/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      key: `${scope}:${getClientIp(request)}`,
      limit: RATE_LIMITS[scope],
      periodSeconds: RATE_LIMIT_PERIOD_SECONDS
    })
  });
  const result = await response.json().catch(() => ({}));
  return {
    success: response.ok && result.success === true,
    retryAfterSeconds: result.retryAfterSeconds || RATE_LIMIT_PERIOD_SECONDS
  };
}

function rateLimitExceeded(cors, retryAfterSeconds = RATE_LIMIT_PERIOD_SECONDS) {
  return jsonResponse({ error: 'rate_limited' }, 429, {
    ...cors,
    'Retry-After': String(Math.max(1, retryAfterSeconds))
  });
}

function audioHeaders(contentType, cors, key) {
  return {
    ...cors,
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ETag: `"${key.split('/').pop()}"`
  };
}

async function getCachedAudio(env, ctx, key, cors) {
  const cache = caches.default;
  const cacheRequest = new Request(`https://tts.internal/${key}`, { method: 'GET' });
  const cached = await cache.match(cacheRequest);
  if (cached) {
    return new Response(cached.body, {
      headers: audioHeaders(cached.headers.get('Content-Type') || 'audio/mpeg', cors, key)
    });
  }

  if (!env.TTS_BUCKET) return null;

  const object = await env.TTS_BUCKET.get(key);
  if (!object) return null;

  const contentType = object.httpMetadata?.contentType || 'audio/mpeg';
  const response = new Response(object.body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
  ctx.waitUntil(cache.put(cacheRequest, response.clone()));
  return new Response(response.body, { headers: audioHeaders(contentType, cors, key) });
}

async function putCachedAudio(env, ctx, key, audio, contentType) {
  const cache = caches.default;
  const cacheRequest = new Request(`https://tts.internal/${key}`, { method: 'GET' });
  const response = new Response(audio, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
  ctx.waitUntil(cache.put(cacheRequest, response.clone()));

  if (env.TTS_BUCKET) {
    ctx.waitUntil(env.TTS_BUCKET.put(key, audio, {
      httpMetadata: { contentType }
    }));
  }
}

async function synthesizeAzure(text, voice, rate, env) {
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) {
    throw new Error('AZURE_SPEECH_KEY atau AZURE_SPEECH_REGION belum diset');
  }

  const endpoint = `https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
    },
    body: buildSsml(text, voice, rate)
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Azure HTTP ${response.status}: ${detail.slice(0, 200)}`);
  }

  return {
    audio: await response.arrayBuffer(),
    contentType: response.headers.get('content-type') || 'audio/mpeg'
  };
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

async function handleVision(request, env, cors) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  }

  if (!isAllowedOrigin(request.headers.get('Origin'), env)) {
    return jsonResponse({ error: 'forbidden_origin' }, 403, cors);
  }

  const rateLimit = await enforceRateLimit(request, env, 'vision');
  if (!rateLimit.success) {
    return rateLimitExceeded(cors, rateLimit.retryAfterSeconds);
  }

  const maxChars = Number(env.MAX_IMAGE_CHARS) || 8000000;
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxChars + 1000) {
    return jsonResponse({ error: 'image_too_large', maxChars }, 413, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return jsonResponse({ error: 'invalid_json' }, 400, cors);
  }

  const image = typeof body?.image === 'string' ? body.image.trim() : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';

  if (!image) {
    return jsonResponse({ error: 'image_required' }, 400, cors);
  }
  if (image.startsWith('data:') || image.length > maxChars) {
    return jsonResponse({ error: 'image_too_large', maxChars }, 413, cors);
  }
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    return jsonResponse({ error: 'unsupported_mime' }, 400, cors);
  }
  const visionProvider = String(
    env.VISION_PROVIDER
      || (env.INFERHUB_API_KEY ? 'inferhub' : '')
      || (env.GEMINI_API_KEY ? 'gemini' : '')
      || ''
  ).toLowerCase();

  if (!['gemini', 'inferhub'].includes(visionProvider)) {
    return jsonResponse({ error: 'vision_not_configured' }, 502, cors);
  }

  try {
    const result = visionProvider === 'inferhub'
      ? await callInferhubVision({ image, mimeType, env })
      : await callGeminiVision({ image, mimeType, env });
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        ...cors,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    console.error('Vision provider error:', error.message);
    return jsonResponse({ error: 'vision_failed' }, 502, cors);
  }
}

async function handleRecipe(request, env, cors) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  }

  if (!isAllowedOrigin(request.headers.get('Origin'), env)) {
    return jsonResponse({ error: 'forbidden_origin' }, 403, cors);
  }

  const rateLimit = await enforceRateLimit(request, env, 'recipe');
  if (!rateLimit.success) {
    return rateLimitExceeded(cors, rateLimit.retryAfterSeconds);
  }

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return jsonResponse({ error: 'invalid_json' }, 400, cors);
  }

  const ingredients = Array.isArray(body?.ingredients) ? body.ingredients : [];
  if (ingredients.length === 0 || ingredients.length > 30) {
    return jsonResponse({ error: 'ingredients_required', min: 1, max: 30 }, 400, cors);
  }

  const invalidIngredient = ingredients.some((item) => (
    !item || typeof item !== 'object' ||
    typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 60 ||
    !['HIGH', 'MEDIUM', 'SAFE'].includes(item.priority) ||
    typeof item.shelfLife !== 'string' || item.shelfLife.length > 60
  ));
  if (invalidIngredient) {
    return jsonResponse({ error: 'invalid_ingredient' }, 400, cors);
  }

  const tool = String(body?.tool || '').trim();
  const timeBudget = String(body?.timeBudget || '').trim();
  if (!tool || tool.length > 60 || !timeBudget || timeBudget.length > 60) {
    return jsonResponse({ error: 'invalid_cooking_context' }, 400, cors);
  }

  const safeIngredients = ingredients.map((item) => ({
    name: item.name.trim(),
    priority: item.priority,
    shelfLife: item.shelfLife.trim()
  }));

  if (!env.INFERHUB_API_KEY) {
    return jsonResponse({ error: 'recipe_not_configured' }, 502, cors);
  }

  try {
    const result = await callInferhubRecipe({
      ingredients: safeIngredients,
      tool,
      timeBudget,
      env
    });

    const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const recipes = normalizeRecipeResponse(rawText, safeIngredients);
    const validatedResult = {
      ...result,
      candidates: [{
        content: { parts: [{ text: JSON.stringify(recipes) }] }
      }]
    };

    return new Response(JSON.stringify(validatedResult), {
      status: 200,
      headers: {
        ...cors,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    console.error('Recipe provider error:', error.message);
    return jsonResponse({ error: 'recipe_failed' }, 502, cors);
  }
}

export class RateLimitDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== 'POST') {
      return Response.json({ error: 'method_not_allowed' }, { status: 405 });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'invalid_json' }, { status: 400 });
    }

    const key = String(body?.key || '');
    const limit = Number(body?.limit);
    const periodSeconds = Number(body?.periodSeconds);
    if (!key || key.length > 256 || !Number.isInteger(limit) || limit < 1 || periodSeconds !== 60) {
      return Response.json({ error: 'invalid_rate_limit' }, { status: 400 });
    }

    const now = Date.now();
    const stored = await this.state.storage.get(key);
    const activeWindow = stored?.resetAt && stored.resetAt > now;
    const resetAt = activeWindow ? stored.resetAt : now + periodSeconds * 1000;
    const count = activeWindow ? Number(stored.count) + 1 : 1;
    await this.state.storage.put(key, { count, resetAt });

    if (!await this.state.storage.getAlarm()) {
      await this.state.storage.setAlarm(resetAt + 1000);
    }

    const success = count <= limit;
    return Response.json({
      success,
      count,
      limit,
      resetAt,
      retryAfterSeconds: success ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000))
    });
  }

  async alarm() {
    const now = Date.now();
    const entries = await this.state.storage.list();
    const expiredKeys = [...entries].filter(([, value]) => value?.resetAt <= now).map(([key]) => key);
    if (expiredKeys.length > 0) {
      await this.state.storage.delete(expiredKeys);
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        ttsProvider: env.TTS_PROVIDER || 'azure',
        visionProvider: String(env.VISION_PROVIDER || (env.INFERHUB_API_KEY ? 'inferhub' : (env.GEMINI_API_KEY ? 'gemini' : '')) || 'not_configured'),
        recipeProvider: env.INFERHUB_API_KEY ? 'inferhub' : 'not_configured'
      }, 200, cors);
    }

    if (url.pathname === '/api/vision') {
      return handleVision(request, env, cors);
    }

    if (url.pathname === '/api/recipe') {
      return handleRecipe(request, env, cors);
    }

    if (url.pathname !== '/api/tts') {
      return jsonResponse({ error: 'not_found' }, 404, cors);
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'GET, OPTIONS' });
    }

    if (!isAllowedOrigin(request.headers.get('Origin'), env)) {
      return jsonResponse({ error: 'forbidden_origin' }, 403, cors);
    }

    const rateLimit = await enforceRateLimit(request, env, 'tts');
    if (!rateLimit.success) {
      return rateLimitExceeded(cors, rateLimit.retryAfterSeconds);
    }

    const text = normalizeSpeechText(url.searchParams.get('text') || '');
    const maxChars = Number(env.MAX_CHARS) || DEFAULT_MAX_CHARS;
    if (!text) {
      return jsonResponse({ error: 'text_required' }, 400, cors);
    }
    if (text.length > maxChars) {
      return jsonResponse({ error: 'text_too_long', maxChars }, 400, cors);
    }

    const provider = String(env.TTS_PROVIDER || 'azure').toLowerCase();
    if (!['azure', 'mock'].includes(provider)) {
      return jsonResponse({ error: 'provider_not_supported' }, 500, cors);
    }

    const voice = url.searchParams.get('voice') || env.TTS_VOICE || DEFAULT_VOICE;
    const allowedVoices = String(env.ALLOWED_VOICES || env.TTS_VOICE || DEFAULT_VOICE)
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowedVoices.includes(voice)) {
      return jsonResponse({ error: 'voice_not_allowed' }, 400, cors);
    }

    const requestedRate = Number(env.TTS_RATE) || DEFAULT_RATE;
    const rate = Math.min(2, Math.max(0.5, requestedRate));
    const key = await makeCacheKey({ provider, voice, rate, text });

    const cached = await getCachedAudio(env, ctx, key, cors);
    if (cached) return cached;

    let audio;
    let contentType;

    try {
      if (provider === 'mock') {
        audio = createSilentWav();
        contentType = 'audio/wav';
      } else {
        const result = await synthesizeAzure(text, voice, rate, env);
        audio = result.audio;
        contentType = result.contentType;
      }
    } catch (error) {
      console.error('TTS provider error:', error.message);
      return jsonResponse({ error: 'tts_failed' }, 502, cors);
    }

    await putCachedAudio(env, ctx, key, audio, contentType);
    return new Response(audio, {
      headers: audioHeaders(contentType, cors, key)
    });
  }
};
