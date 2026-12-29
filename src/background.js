import {
  createGeminiTranslator,
  DEFAULT_MODEL,
  isTransientStatus,
  listAvailableModels,
  sanitizeModelName,
} from './core/translator.js';
import {
  clearCache,
  getCachedTranslations,
  getCacheStats,
  makeCacheKey,
  mergeCachedTranslations,
} from './cache.js';
import { checkForUpdate } from './core/update-check.js';

async function checkExtensionUpdate(force = false) {
  return checkForUpdate({
    currentVersion: chrome.runtime?.getManifest?.()?.version || '0.0.0',
    force,
  });
}

function updateBlockedResponse(update) {
  return {
    ok: false,
    updateRequired: true,
    currentVersion: update.currentVersion,
    latestVersion: update.latestVersion,
    releaseUrl: update.releaseUrl,
    error: `نسخهٔ جدید فارسی‌ساب (v${update.latestVersion}) منتشر شده است. برای ادامهٔ استفاده، افزونه را به‌روزرسانی کنید.`,
  };
}

const DEFAULT_SETTINGS = {
  apiKey: '',
  model: DEFAULT_MODEL,
  enabled: true,
  autoTranslate: false,
  fontSize: 'medium',
  subtitleStyle: 'glass',
  cachedModels: [],
};

// Track active AbortControllers per tab so seeks cancel stale API calls promptly
const activeControllers = new Map();
// Incremented on CLEAR_CACHE so in-flight requests do not repopulate cleared cache
let cacheEpoch = 0;

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
  };
}

async function saveSettings(partial) {
  const next = {};
  if (typeof partial.apiKey === 'string') next.apiKey = partial.apiKey.trim();
  if (typeof partial.model === 'string') next.model = sanitizeModelName(partial.model);
  if (typeof partial.enabled === 'boolean') next.enabled = partial.enabled;
  if (typeof partial.autoTranslate === 'boolean') next.autoTranslate = partial.autoTranslate;
  if (partial.fontSize === 'small' || partial.fontSize === 'medium' || partial.fontSize === 'large') {
    next.fontSize = partial.fontSize;
  }
  if (
    partial.subtitleStyle === 'glass' ||
    partial.subtitleStyle === 'solid' ||
    partial.subtitleStyle === 'outline'
  ) {
    next.subtitleStyle = partial.subtitleStyle;
  }
  if (Array.isArray(partial.cachedModels)) {
    next.cachedModels = partial.cachedModels
      .filter((m) => m && typeof m.id === 'string')
      .slice(0, 40)
      .map((m) => ({ id: m.id, displayName: String(m.displayName || m.id) }));
  }
  await chrome.storage.local.set(next);
  return getSettings();
}

function registerController(tabId, controller) {
  const key = tabId ?? 'global';
  if (!activeControllers.has(key)) {
    activeControllers.set(key, new Set());
  }
  activeControllers.get(key).add(controller);
}

function unregisterController(tabId, controller) {
  const key = tabId ?? 'global';
  const set = activeControllers.get(key);
  if (!set) return;
  set.delete(controller);
  if (set.size === 0) activeControllers.delete(key);
}

function cancelTabRequests(tabId) {
  const key = tabId ?? 'global';
  const set = activeControllers.get(key);
  if (!set) return;
  for (const controller of set) {
    controller.abort();
  }
  activeControllers.delete(key);
}

function waitWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

async function runWithRetry(fn, signal, delaysMs = [1000, 2200]) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw err;
      if (attempt < delaysMs.length && isTransientStatus(err?.status)) {
        await waitWithAbort(delaysMs[attempt], signal);
        attempt++;
        continue;
      }
      throw err;
    }
  }
}

async function handleMessage(message, sender) {
  if (!message || typeof message.type !== 'string') {
    return { ok: false, error: 'پیام نامعتبر است.' };
  }

  switch (message.type) {
    case 'CHECK_UPDATE': {
      const update = await checkExtensionUpdate(Boolean(message.force));
      return { ok: true, ...update };
    }

    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return { ok: true, settings };
    }

    case 'SAVE_SETTINGS': {
      const settings = await saveSettings(message.settings || {});
      return { ok: true, settings };
    }

    case 'LIST_MODELS': {
      const settings = await getSettings();
      const apiKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : settings.apiKey;
      const models = await listAvailableModels({ apiKey });
      await saveSettings({ cachedModels: models });
      return { ok: true, models };
    }

    case 'TEST_CONNECTION': {
      const settings = await getSettings();
      const apiKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : settings.apiKey;
      const requestedModel = typeof message.model === 'string' && message.model.trim()
        ? message.model.trim()
        : settings.model;

      const translator = createGeminiTranslator({ apiKey, model: requestedModel, timeoutMs: 20000 });
      try {
        const sample = await translator.testConnection();
        const availableModels = await listAvailableModels({ apiKey, timeoutMs: 10000 }).catch(() => []);
        if (availableModels.length > 0) {
          await saveSettings({ cachedModels: availableModels });
        }
        return { ok: true, sample, model: translator.model, availableModels };
      } catch (err) {
        // On 404/429/503/504, discover live models and try up to 5 healthy alternatives
        if (err?.status === 404 || err?.status === 429 || err?.status === 503 || err?.status === 504) {
          const availableModels = await listAvailableModels({ apiKey, timeoutMs: 10000 }).catch(() => []);
          if (availableModels.length > 0) {
            await saveSettings({ cachedModels: availableModels });
          }
          const candidates = availableModels
            .filter((m) => m.id !== translator.model)
            .slice(0, 5);

          const tried = [`${translator.model} (${err.status})`];
          for (const candidate of candidates) {
            try {
              const fallbackTranslator = createGeminiTranslator({
                apiKey,
                model: candidate.id,
                timeoutMs: 20000,
              });
              const sample = await fallbackTranslator.testConnection();
              return {
                ok: true,
                sample,
                model: fallbackTranslator.model,
                autoSwitchedFrom: translator.model,
                autoSwitchReason: err.status === 404 ? 'not-found' : 'overloaded',
                availableModels,
              };
            } catch (candErr) {
              tried.push(`${candidate.id} (${candErr?.status || 'err'})`);
            }
          }

          return {
            ok: false,
            error: `${err.message} — مدل‌های بررسی‌شده: ${tried.join('، ')}`,
            availableModels,
          };
        }
        throw err;
      }
    }

    case 'LOAD_CACHE': {
      const settings = await getSettings();
      const key = makeCacheKey(message.videoId, message.trackKey, settings.model);
      const translations = await getCachedTranslations(key);
      return { ok: true, translations, model: settings.model };
    }

    case 'LOAD_AUDIO_CACHE': {
      const settings = await getSettings();
      const key = makeCacheKey(message.videoId, 'ai-audio', settings.model);
      const chunks = await getCachedTranslations(key);
      return { ok: true, chunks, model: settings.model };
    }

    case 'TRANSCRIBE_VIDEO_CHUNK': {
      const update = await checkExtensionUpdate(false);
      if (update.updateRequired) return updateBlockedResponse(update);

      const chunkIndex = Number(message.chunkIndex);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
        return { ok: false, error: 'شمارهٔ بخش ویدیو نامعتبر است.' };
      }

      const settings = await getSettings();
      const translator = createGeminiTranslator({
        apiKey: settings.apiKey,
        model: settings.model,
        timeoutMs: 65000,
      });

      const controller = new AbortController();
      const tabId = sender?.tab?.id;
      const epoch = cacheEpoch;
      registerController(tabId, controller);

      try {
        const segments = await runWithRetry(
          () =>
            translator.transcribeVideoChunk({
              videoId: message.videoId,
              startSec: message.startSec,
              endSec: message.endSec,
              contextBefore: message.contextBefore || [],
              signal: controller.signal,
            }),
          controller.signal,
          [1500]
        );

        if (epoch === cacheEpoch) {
          const key = makeCacheKey(message.videoId, 'ai-audio', translator.model);
          await mergeCachedTranslations(key, { [String(chunkIndex)]: segments });
        }

        return { ok: true, chunkIndex, segments, model: translator.model };
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return { ok: false, aborted: true };
        }
        return {
          ok: false,
          transient: isTransientStatus(err?.status),
          error: err?.message || 'خطا در تولید زیرنویس از صدای ویدیو.',
        };
      } finally {
        unregisterController(tabId, controller);
      }
    }

    case 'CANCEL_TAB_REQUESTS': {
      cancelTabRequests(sender?.tab?.id);
      return { ok: true };
    }

    case 'TRANSLATE_BATCH': {
      const update = await checkExtensionUpdate(false);
      if (update.updateRequired) return updateBlockedResponse(update);

      if (!Array.isArray(message.cues) || message.cues.length === 0) {
        return { ok: true, translations: {} };
      }
      const settings = await getSettings();
      const translator = createGeminiTranslator({
        apiKey: settings.apiKey,
        model: settings.model,
      });

      const controller = new AbortController();
      const tabId = sender?.tab?.id;
      const epoch = cacheEpoch;
      registerController(tabId, controller);

      try {
        const translations = await runWithRetry(
          () => translator.translateBatch(message.cues, message.contextBefore || [], controller.signal),
          controller.signal
        );

        if (epoch === cacheEpoch) {
          const key = makeCacheKey(message.videoId, message.trackKey, translator.model);
          await mergeCachedTranslations(key, translations);
        }

        return { ok: true, translations, model: translator.model };
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return { ok: false, aborted: true };
        }
        return {
          ok: false,
          transient: isTransientStatus(err?.status),
          error: err?.message || 'خطا در ترجمهٔ زیرنویس.',
        };
      } finally {
        unregisterController(tabId, controller);
      }
    }

    case 'GET_ACTIVE_TAB_STATUS': {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) return { ok: true, status: null };
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'GET_STATUS' });
        return { ok: true, tabId: activeTab.id, status: res?.status || null };
      } catch {
        return { ok: true, tabId: activeTab.id, status: null };
      }
    }

    case 'RETRY_ACTIVE_TAB': {
      const update = await checkExtensionUpdate(false);
      if (update.updateRequired) return updateBlockedResponse(update);
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) return { ok: false, error: 'تب فعال یوتیوب پیدا نشد.' };
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'RETRY_TRANSLATION' });
        return res || { ok: true };
      } catch {
        return {
          ok: false,
          error: 'صفحهٔ یوتیوب متصل نیست. یک‌بار روی صفحهٔ یوتیوب Refresh (F5) بزنید.',
        };
      }
    }

    case 'START_VIDEO_ACTIVE_TAB': {
      const update = await checkExtensionUpdate(false);
      if (update.updateRequired) return updateBlockedResponse(update);
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) return { ok: false, error: 'تب فعال یوتیوب پیدا نشد.' };
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'START_VIDEO_TRANSLATION' });
        return res || { ok: true };
      } catch {
        return {
          ok: false,
          error: 'صفحهٔ یوتیوب متصل نیست. یک‌بار روی صفحهٔ یوتیوب Refresh (F5) بزنید.',
        };
      }
    }

    case 'START_AUDIO_MODE_ACTIVE_TAB': {
      const update = await checkExtensionUpdate(false);
      if (update.updateRequired) return updateBlockedResponse(update);
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) return { ok: false, error: 'تب فعال یوتیوب پیدا نشد.' };
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'START_AUDIO_MODE' });
        return res || { ok: true };
      } catch {
        return {
          ok: false,
          error: 'صفحهٔ یوتیوب متصل نیست. یک‌بار روی صفحهٔ یوتیوب Refresh (F5) بزنید.',
        };
      }
    }

    case 'GET_CACHE_STATS': {
      const stats = await getCacheStats();
      return { ok: true, ...stats };
    }

    case 'CLEAR_CACHE': {
      cacheEpoch++;
      await clearCache();
      return { ok: true };
    }

    default:
      return { ok: false, error: 'نوع درخواست پشتیبانی نمی‌شود.' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err?.message || 'خطای غیرمنتظره رخ داد.' });
    });
  return true;
});

chrome.tabs.onRemoved?.addListener((tabId) => {
  cancelTabRequests(tabId);
});
