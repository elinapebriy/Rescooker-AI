// OpenAI-compatible client for InferHub.
// Docs: https://inferhub.dev/docs/api
// Endpoint: POST https://api.inferhub.dev/v1/chat/completions

class MissingInferHubKeyError extends Error {}
class InferHubAuthError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'InferHubAuthError';
    this.status = status;
  }
}
class InferHubApiError extends Error {
  constructor(message, status, body = '') {
    super(message);
    this.name = 'InferHubApiError';
    this.status = status;
    this.body = body;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractInferHubText(json) {
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (typeof part?.text === 'string') return part.text;
      return '';
    }).join('');
  }
  return '';
}

function normalizeUsage(json) {
  const usage = json?.usage || {};
  return {
    promptTokens: Number(usage.prompt_tokens) || 0,
    candidateTokens: Number(usage.completion_tokens) || 0,
    totalTokens: Number(usage.total_tokens) || 0
  };
}

async function requestOnce({ url, apiKey, body, timeoutMs }) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (response.ok) return await response.json();

    const errorText = await response.text().catch(() => '');
    if (response.status === 401 || response.status === 403) {
      throw new InferHubAuthError(`InferHub menolak key (${response.status}): ${errorText.slice(0, 300)}`, response.status);
    }
    throw new InferHubApiError(`InferHub HTTP ${response.status}: ${errorText.slice(0, 300)}`, response.status, errorText);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function requestWithRetry({ url, apiKey, body, maxRetries, timeoutMs }) {
  let delay = 1000;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await requestOnce({ url, apiKey, body, timeoutMs });
    } catch (error) {
      if (error instanceof InferHubAuthError) throw error;

      const retryable = error?.name === 'AbortError'
        || (error instanceof InferHubApiError && (error.status === 429 || error.status >= 500));
      if (!retryable || attempt === maxRetries) throw error;

      await sleep(delay);
      delay *= 2;
    }
  }

  throw new Error('Permintaan InferHub tidak selesai');
}

async function generateInferHub({
  apiKey,
  model,
  prompt,
  schema,
  imageBase64,
  mimeType,
  maxOutputTokens = 2048,
  temperature = 0.2,
  maxRetries = 2,
  timeoutMs = 30000
}) {
  if (!apiKey) throw new MissingInferHubKeyError('INFERHUB_API_KEY belum diisi');

  const baseUrl = (process.env.INFERHUB_API_BASE || 'https://api.inferhub.dev/v1').replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const baseBody = {
    model,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } }
      ]
    }],
    temperature,
    max_tokens: maxOutputTokens
  };

  // Prefer JSON schema. Some upstream models only support json_object,
  // and a few do not support response_format at all.
  const formats = [
    { type: 'json_schema', json_schema: { name: 'rescooker_vision', strict: true, schema } },
    { type: 'json_object' },
    null
  ];

  let lastError;
  for (let index = 0; index < formats.length; index += 1) {
    const format = formats[index];
    const body = format ? { ...baseBody, response_format: format } : baseBody;
    const startedAt = Date.now();

    try {
      const json = await requestWithRetry({ url, apiKey, body, maxRetries, timeoutMs });
      return { json, latencyMs: Date.now() - startedAt };
    } catch (error) {
      lastError = error;
      const schemaRejected = error instanceof InferHubApiError
        && error.status === 400
        && index < formats.length - 1
        && /response_format|json_schema|structured|schema/i.test(`${error.body || ''} ${error.message}`);
      if (!schemaRejected) throw error;
    }
  }

  throw lastError;
}

module.exports = {
  MissingInferHubKeyError,
  InferHubAuthError,
  InferHubApiError,
  generateInferHub,
  extractInferHubText,
  normalizeUsage
};
