export const DEFAULT_MODEL = 'gemini-3.8-flash';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const SYSTEM_INSTRUCTION = [
  'You are an expert English-to-Persian (Farsi) subtitle translator for YouTube videos.',
  'Translate the numbered English subtitle cues into natural, fluent, idiomatic Persian suitable for spoken video.',
  'Rules:',
  '1. Read all cues together to understand full sentences, idioms, humor, and technical meaning across cue boundaries.',
  '2. Map the Persian translation back onto the EXACT same cue id numbers so each subtitle appears at the exact second it is spoken.',
  '3. Never omit or merge cue ids; return one object per input cue id.',
  '4. Use natural Persian phrasing (avoid robotic word-for-word translation). Keep well-known tech/brand terms (like API, Python, React, Git, AI, YouTube) in English or standard Persian where clearest.',
  '5. Do not add explanations, notes, or markdown. Output only the JSON matching the schema.',
  '6. If contextBefore is provided, use it ONLY for continuity and tone; do NOT include contextBefore items in your output.',
].join('\n');

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    translations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'INTEGER' },
          fa: { type: 'STRING' },
        },
        required: ['id', 'fa'],
      },
    },
  },
  required: ['translations'],
};

export function sanitizeModelName(model) {
  const cleaned = String(model || DEFAULT_MODEL)
    .trim()
    .replace(/^models\//, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(cleaned)) {
    throw new Error('نام مدل نامعتبر است.');
  }
  return cleaned;
}

export function buildTranslationPrompt(cues, contextBefore = []) {
  const payload = {
    contextBefore: contextBefore.map((c) => ({
      en: c.text,
      fa: c.fa || undefined,
    })),
    cues: cues.map((c) => ({
      id: c.id,
      en: c.text,
    })),
  };
  return JSON.stringify(payload);
}

export function parseGeminiTranslationResponse(apiJson, expectedIds) {
  const parts = apiJson?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .filter((p) => p && !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim()
    : '';

  if (!text) {
    const blockReason = apiJson?.promptFeedback?.blockReason || apiJson?.candidates?.[0]?.finishReason;
    throw new Error(blockReason ? `پاسخی از مدل دریافت نشد (${blockReason}).` : 'پاسخ مدل خالی بود.');
  }

  let parsed;
  try {
    const cleanedJson = text
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    parsed = JSON.parse(cleanedJson);
  } catch {
    throw new Error('خروجی JSON مدل معتبر نبود.');
  }

  const list = Array.isArray(parsed?.translations) ? parsed.translations : [];
  const expectedSet = new Set(expectedIds);
  const result = {};

  for (const item of list) {
    if (!item || typeof item.id !== 'number' || !expectedSet.has(item.id)) continue;
    const fa = typeof item.fa === 'string' ? item.fa.trim() : '';
    if (fa) {
      result[item.id] = fa;
    }
  }

  return result;
}

export function isTransientStatus(status) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export function formatGeminiHttpError(status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || '';
  } catch {
    detail = (bodyText || '').slice(0, 140);
  }

  if (status === 400) {
    return detail ? `درخواست یا نام مدل نامعتبر است: ${detail}` : 'درخواست یا نام مدل نامعتبر است.';
  }
  if (status === 401 || status === 403) {
    return 'کلید Gemini API نامعتبر است یا دسترسی به این مدل را ندارد.';
  }
  if (status === 404) {
    return 'مدل انتخاب‌شده در Gemini API پیدا نشد. نام مدل را در تنظیمات بررسی کنید.';
  }
  if (status === 429) {
    return 'محدودیت تعداد درخواست (Rate Limit) یا سهمیه API پر شده است. کمی بعد دوباره امتحان کنید.';
  }
  if (status === 503) {
    return 'این مدل در Gemini موقتاً بسیار شلوغ است (کد 503). چند ثانیه بعد دوباره امتحان کنید یا یک مدل سبک‌تر (مثل flash-lite) انتخاب کنید.';
  }
  return detail ? `خطای سرویس Gemini (کد ${status}): ${detail}` : `خطای سرویس Gemini (کد ${status}).`;
}

function parseVersionScore(modelId) {
  const m = /gemini-(\d+)(?:\.(\d+))?/i.exec(modelId);
  if (!m) return 0;
  return parseInt(m[1], 10) * 100 + parseInt(m[2] || '0', 10);
}

function isSubtitleSuitableModel(model) {
  if (!model || typeof model.name !== 'string') return false;
  const methods = Array.isArray(model.supportedGenerationMethods)
    ? model.supportedGenerationMethods
    : [];
  if (!methods.includes('generateContent')) return false;

  const id = model.name.replace(/^models\//, '').toLowerCase();
  if (!id.startsWith('gemini-')) return false;
  if (/(image|tts|audio|embedding|aqa|robotics|computer-use|veo|lyria)/.test(id)) return false;
  return true;
}

function fetchWithTimeout(fetchImpl, url, options, timeoutMs = 15000) {
  const controller = new AbortController();
  const externalSignal = options?.signal;

  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
  } else if (externalSignal) {
    externalSignal.addEventListener('abort', () => controller.abort(externalSignal.reason), {
      once: true,
    });
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return fetchImpl(url, { ...options, signal: controller.signal })
    .catch((err) => {
      if (timedOut) {
        const timeoutErr = new Error('پاسخ از سرور Gemini طول کشید (Timeout). اینترنت یا فیلترشکن را بررسی کنید.');
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      throw err;
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

export async function listAvailableModels({ apiKey, fetchImpl = fetch, signal, timeoutMs = 12000 }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('کلید Gemini API تنظیم نشده است.');
  }

  const response = await fetchWithTimeout(
    fetchImpl,
    `${GEMINI_API_BASE}?pageSize=200`,
    {
      method: 'GET',
      headers: {
        'x-goog-api-key': cleanKey,
      },
      signal,
    },
    timeoutMs
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const error = new Error(formatGeminiHttpError(response.status, errText));
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  const rawModels = Array.isArray(data?.models) ? data.models : [];

  return rawModels
    .filter(isSubtitleSuitableModel)
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      displayName: m.displayName || m.name.replace(/^models\//, ''),
    }))
    .sort((a, b) => {
      const aFlash = /flash/i.test(a.id) ? 1 : 0;
      const bFlash = /flash/i.test(b.id) ? 1 : 0;
      if (aFlash !== bFlash) return bFlash - aFlash;

      // Prefer stable GA models over preview/exp models which frequently hit 503 overload
      const aPreview = /(preview|exp)/i.test(a.id) ? 1 : 0;
      const bPreview = /(preview|exp)/i.test(b.id) ? 1 : 0;
      if (aPreview !== bPreview) return aPreview - bPreview;

      const verDiff = parseVersionScore(b.id) - parseVersionScore(a.id);
      if (verDiff !== 0) return verDiff;

      const aLite = /lite/i.test(a.id) ? 1 : 0;
      const bLite = /lite/i.test(b.id) ? 1 : 0;
      if (aLite !== bLite) return aLite - bLite;

      return a.id.localeCompare(b.id);
    });
}

/**
 * Clean Translator interface so a public Backend Proxy can later replace Gemini direct calls
 * without touching content script or scheduling code.
 */
export function buildGenerationConfig(model) {
  const id = String(model || '').toLowerCase();
  const config = {
    responseMimeType: 'application/json',
    responseSchema: RESPONSE_SCHEMA,
  };

  // Disable or minimize thinking for low-latency subtitle translation (Gemini 3/4 default is medium/high)
  if (/^gemini-2\.5-flash/.test(id)) {
    config.thinkingConfig = { thinkingBudget: 0 };
  } else if (
    /^gemini-3(?:\.\d+)?-flash-lite/.test(id) ||
    /^gemini-3\.(?:5|6)-flash/.test(id) ||
    /^gemini-3-flash/.test(id)
  ) {
    config.thinkingConfig = { thinkingLevel: 'minimal' };
  } else if (/^gemini-(?:3|4)/.test(id)) {
    config.thinkingConfig = { thinkingLevel: 'low' };
  }

  return config;
}

export function createGeminiTranslator({
  apiKey,
  model = DEFAULT_MODEL,
  fetchImpl = fetch,
  timeoutMs = 30000,
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('کلید Gemini API تنظیم نشده است. روی آیکون افزونه کلیک کرده و کلید را وارد کنید.');
  }
  const safeModel = sanitizeModelName(model);
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`;

  async function callGenerateContent(body, signal) {
    const response = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify(body),
        signal,
      },
      timeoutMs
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const error = new Error(formatGeminiHttpError(response.status, errText));
      error.status = response.status;
      throw error;
    }

    return response.json();
  }

  return {
    model: safeModel,

    async translateBatch(cues, contextBefore = [], signal) {
      if (!Array.isArray(cues) || cues.length === 0) return {};

      const body = {
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: buildTranslationPrompt(cues, contextBefore) }],
          },
        ],
        generationConfig: buildGenerationConfig(safeModel),
      };

      const data = await callGenerateContent(body, signal);
      return parseGeminiTranslationResponse(
        data,
        cues.map((c) => c.id)
      );
    },

    async testConnection(signal) {
      const sample = [{ id: 0, text: 'Hello, this is a quick connection test.' }];
      const res = await this.translateBatch(sample, [], signal);
      if (!res[0]) {
        throw new Error('اتصال برقرار شد ولی ترجمهٔ آزمایشی برنگشت.');
      }
      return res[0];
    },
  };
}
