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

const VIDEO_AUDIO_SYSTEM_INSTRUCTION = [
  'You are an expert audio transcriber and English-to-Persian (Farsi) subtitle translator for YouTube videos.',
  'Listen carefully to the spoken audio in the provided video clip and produce natural, fluent Persian subtitles with accurate timing.',
  'Rules:',
  '1. Break speech into concise, readable subtitle segments (roughly 2 to 5 seconds each).',
  '2. Report startSec and endSec as numbers in seconds RELATIVE TO THE START OF THIS CLIP (starting from 0 up to the clip duration).',
  '3. Ensure segments are ordered chronologically and do not overlap.',
  '4. Translate naturally into spoken Persian (not robotic word-for-word). Keep common tech/brand terms clear.',
  '5. Skip purely silent or music-only intervals with no speech. If there is no speech in the clip, return an empty segments array.',
  '6. Output only valid JSON matching the schema, with no extra text or markdown.',
].join('\n');

const VIDEO_SEGMENTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    segments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          fa: { type: 'STRING' },
        },
        required: ['startSec', 'endSec', 'fa'],
      },
    },
  },
  required: ['segments'],
};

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

export function parseTimestampToSeconds(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : NaN;
  }
  if (typeof value !== 'string') return NaN;
  const trimmed = value.trim();
  if (!trimmed) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return parseFloat(trimmed);
  }
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

function extractGeminiJsonText(apiJson) {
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

  const cleanedJson = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleanedJson);
  } catch {
    throw new Error('خروجی JSON مدل معتبر نبود.');
  }
}

export function parseGeminiTranslationResponse(apiJson, expectedIds) {
  const parsed = extractGeminiJsonText(apiJson);

  const list = Array.isArray(parsed?.translations) ? parsed.translations : [];
  const expectedSet = new Set(expectedIds);
  const result = {};

  for (const item of list) {
    if (!item) continue;
    const id =
      typeof item.id === 'number' && Number.isInteger(item.id)
        ? item.id
        : typeof item.id === 'string' && /^\d+$/.test(item.id.trim())
          ? Number(item.id.trim())
          : NaN;
    if (!expectedSet.has(id)) continue;
    const fa = typeof item.fa === 'string' ? item.fa.trim() : '';
    if (fa) {
      result[id] = fa;
    }
  }

  return result;
}

export function parseGeminiVideoSegments(apiJson, { clipStartSec = 0, clipEndSec = 60 } = {}) {
  const parsed = extractGeminiJsonText(apiJson);
  const rawList = Array.isArray(parsed?.segments) ? parsed.segments : [];
  if (rawList.length === 0) return [];

  const durationSec = Math.max(1, clipEndSec - clipStartSec);
  const candidates = [];

  for (const item of rawList) {
    if (!item) continue;
    const fa = typeof item.fa === 'string' ? item.fa.trim() : '';
    if (!fa) continue;
    const rawStart = parseTimestampToSeconds(item.startSec);
    if (!Number.isFinite(rawStart)) continue;
    const rawEndParsed = parseTimestampToSeconds(item.endSec);
    const rawEnd = Number.isFinite(rawEndParsed) && rawEndParsed > rawStart ? rawEndParsed : rawStart + 3;
    candidates.push({ rawStart, rawEnd, fa });
  }

  if (candidates.length === 0) return [];

  // Detect whether the model returned absolute video timestamps instead of 0-based clip-relative ones.
  // Require timestamps to exceed clip duration (plus a small tolerance) so speech starting late inside
  // the clip (e.g. relative 43s in a 45s..90s chunk) is not misclassified as absolute.
  const minStart = Math.min(...candidates.map((c) => c.rawStart));
  const maxEnd = Math.max(...candidates.map((c) => c.rawEnd));
  const looksAbsolute =
    clipStartSec >= 15 &&
    minStart >= clipStartSec - 1 &&
    maxEnd > durationSec + 1 &&
    minStart <= clipEndSec + 5;
  const offsetSec = looksAbsolute ? 0 : clipStartSec;

  const minMs = Math.round(clipStartSec * 1000);
  const maxMs = Math.round(clipEndSec * 1000);

  const out = [];
  for (const c of candidates) {
    const startSec = c.rawStart + offsetSec;
    const endSec = Math.min(c.rawEnd + offsetSec, startSec + Math.min(12, durationSec));
    const startMs = Math.max(minMs, Math.min(maxMs - 200, Math.round(startSec * 1000)));
    const endMs = Math.max(startMs + 350, Math.min(maxMs, Math.round(endSec * 1000)));
    out.push({ startMs, endMs, fa: c.fa });
  }

  out.sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].endMs > out[i + 1].startMs) {
      out[i].endMs = Math.max(out[i].startMs + 150, out[i + 1].startMs);
    }
  }

  return out;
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
export function buildGenerationConfig(model, responseSchema = RESPONSE_SCHEMA) {
  const id = String(model || '').toLowerCase();
  const config = {
    responseMimeType: 'application/json',
    responseSchema,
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

    async transcribeVideoChunk({ videoId, startSec, endSec, contextBefore = [], signal }) {
      const cleanId = String(videoId || '').trim();
      if (!/^[a-zA-Z0-9_-]{6,20}$/.test(cleanId)) {
        throw new Error('شناسهٔ ویدیوی یوتیوب نامعتبر است.');
      }
      const clipStartSec = Math.max(0, Math.floor(Number(startSec) || 0));
      const rawEndSec = Math.ceil(Number(endSec) || clipStartSec + 45);
      // Cap each request to 120s max so a bad caller or duration can never burn excessive video tokens
      const clipEndSec = Math.min(clipStartSec + 120, Math.max(clipStartSec + 5, rawEndSec));
      const clipDurationSec = clipEndSec - clipStartSec;

      const contextHint = Array.isArray(contextBefore) && contextBefore.length > 0
        ? `\nPrevious Persian subtitle lines for tone/continuity only (do not repeat them):\n${contextBefore.join('\n')}`
        : '';

      const promptText =
        `Transcribe and translate the spoken audio of this YouTube clip into natural Persian subtitles.\n` +
        `This clip covers ${clipStartSec}s to ${clipEndSec}s of the video (duration: ${clipDurationSec} seconds).\n` +
        `Report startSec and endSec as seconds RELATIVE TO THE START OF THIS CLIP (between 0 and ${clipDurationSec}).` +
        contextHint;

      const body = {
        systemInstruction: {
          parts: [{ text: VIDEO_AUDIO_SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [
              {
                fileData: {
                  fileUri: `https://www.youtube.com/watch?v=${cleanId}`,
                  mimeType: 'video/*',
                },
                videoMetadata: {
                  startOffset: `${clipStartSec}s`,
                  endOffset: `${clipEndSec}s`,
                  fps: 0.2,
                },
              },
              {
                text: promptText,
              },
            ],
          },
        ],
        generationConfig: buildGenerationConfig(safeModel, VIDEO_SEGMENTS_SCHEMA),
      };

      const data = await callGenerateContent(body, signal);
      return parseGeminiVideoSegments(data, { clipStartSec, clipEndSec });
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
