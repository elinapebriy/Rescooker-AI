class MissingKeyError extends Error {}
class AuthError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}
class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateContent({
  apiKey,
  model,
  prompt,
  schema,
  imageBase64,
  mimeType,
  maxOutputTokens = 2048,
  temperature = 0.2,
  maxRetries = 2
}) {
  if (!apiKey) throw new MissingKeyError('GEMINI_API_KEY belum diisi');

  const baseUrl = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: prompt },
        { inlineData: { mimeType, data: imageBase64 } }
      ]
    }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json',
      responseSchema: schema,
      maxOutputTokens
    }
  };

  let delay = 1000;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const startedAt = Date.now();
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (networkError) {
      if (attempt === maxRetries) throw networkError;
      await sleep(delay);
      delay *= 2;
      continue;
    }

    if (response.ok) {
      const json = await response.json();
      return { json, latencyMs: Date.now() - startedAt };
    }

    const errorText = await response.text().catch(() => '');
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new AuthError(`Gemini menolak permintaan (${response.status}): ${errorText.slice(0, 300)}`, response.status);
    }

    if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
      await sleep(delay);
      delay *= 2;
      continue;
    }

    throw new ApiError(`Gemini HTTP ${response.status}: ${errorText.slice(0, 300)}`, response.status);
  }

  throw new Error('Permintaan Gemini tidak selesai');
}

function extractText(json) {
  const parts = json?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((part) => typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

function parseJsonText(text) {
  const cleaned = String(text || '').replace(/```json\s*|```\s*/gi, '').trim();
  if (!cleaned) throw new Error('Respons model kosong');
  return JSON.parse(cleaned);
}

module.exports = {
  MissingKeyError,
  AuthError,
  ApiError,
  generateContent,
  extractText,
  parseJsonText
};
