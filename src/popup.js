const DEFAULT_MODEL = 'gemini-3.8-flash';
const DEFAULT_PRESETS = [
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
  { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' },
];

const enabledToggle = document.getElementById('enabledToggle');
const autoTranslateToggle = document.getElementById('autoTranslateToggle');
const apiKeyInput = document.getElementById('apiKeyInput');
const toggleKeyVisibility = document.getElementById('toggleKeyVisibility');
const modelSelect = document.getElementById('modelSelect');
const customModelInput = document.getElementById('customModelInput');
const refreshModelsBtn = document.getElementById('refreshModelsBtn');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const feedback = document.getElementById('feedback');
const cacheInfo = document.getElementById('cacheInfo');
const clearCacheBtn = document.getElementById('clearCacheBtn');
const statusDot = document.getElementById('statusDot');
const videoStatusHeadline = document.getElementById('videoStatusHeadline');
const videoStatusDetail = document.getElementById('videoStatusDetail');
const progressBar = document.getElementById('progressBar');
const startVideoBtn = document.getElementById('startVideoBtn');
const audioModeBtn = document.getElementById('audioModeBtn');
const retryVideoBtn = document.getElementById('retryVideoBtn');
const previewFrame = document.getElementById('previewFrame');
const sizeButtons = Array.from(document.querySelectorAll('.seg-btn'));
const styleButtons = Array.from(document.querySelectorAll('.style-btn'));
const updateGate = document.getElementById('updateGate');
const updateDetail = document.getElementById('updateDetail');
const updateLink = document.getElementById('updateLink');
const recheckUpdateBtn = document.getElementById('recheckUpdateBtn');

let selectedFontSize = 'medium';
let selectedSubtitleStyle = 'glass';
let updateBlocked = false;

function applyUpdateGate(info) {
  const blocked = Boolean(info?.updateRequired);
  updateBlocked = blocked;
  updateGate.hidden = !blocked;
  if (blocked) {
    updateDetail.textContent = `نسخهٔ فعلی: v${info.currentVersion} · نسخهٔ جدید: v${info.latestVersion}. برای ادامهٔ استفاده، نسخهٔ جدید را نصب کنید.`;
    if (info.releaseUrl) updateLink.href = info.releaseUrl;
  }
  const controls = [
    enabledToggle,
    autoTranslateToggle,
    startVideoBtn,
    audioModeBtn,
    retryVideoBtn,
    saveBtn,
    testBtn,
  ];
  for (const el of controls) {
    if (el) el.disabled = blocked;
  }
}

const REQUIRED_ORIGINS = ['https://generativelanguage.googleapis.com/*'];

async function ensureHostPermission() {
  if (!chrome.permissions?.contains || !chrome.permissions?.request) return true;
  try {
    const has = await chrome.permissions.contains({ origins: REQUIRED_ORIGINS });
    if (has) return true;
    return await chrome.permissions.request({ origins: REQUIRED_ORIGINS });
  } catch {
    return true;
  }
}

function sendBg(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false, error: 'پاسخی از پس‌زمینه دریافت نشد.' });
    });
  });
}

function showFeedback(text, type = 'ok') {
  feedback.hidden = false;
  feedback.textContent = text;
  feedback.className = `feedback ${type}`;
}

function setFontSizeUI(size) {
  selectedFontSize = size;
  previewFrame.dataset.size = size;
  for (const btn of sizeButtons) {
    const active = btn.dataset.size === size;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  }
}

function setSubtitleStyleUI(style) {
  selectedSubtitleStyle = style;
  previewFrame.dataset.style = style;
  for (const btn of styleButtons) {
    const active = btn.dataset.style === style;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  }
}

function populateModelOptions(models, selectedModel) {
  const list = Array.isArray(models) && models.length > 0
    ? models.map((m) => ({
        id: m.id,
        label: m.displayName && m.displayName !== m.id ? `${m.id} — ${m.displayName}` : m.id,
      }))
    : DEFAULT_PRESETS;

  modelSelect.textContent = '';
  const ids = new Set();

  for (const item of list) {
    if (!item.id || ids.has(item.id)) continue;
    ids.add(item.id);
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.label;
    modelSelect.appendChild(opt);
  }

  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'مدل دلخواه...';
  modelSelect.appendChild(customOpt);

  if (selectedModel && ids.has(selectedModel)) {
    modelSelect.value = selectedModel;
    customModelInput.value = '';
  } else if (selectedModel) {
    modelSelect.value = 'custom';
    customModelInput.value = selectedModel;
  } else {
    modelSelect.value = list[0]?.id || DEFAULT_MODEL;
    customModelInput.value = '';
  }

  syncCustomModelVisibility();
}

function getSelectedModel() {
  if (modelSelect.value === 'custom') {
    return customModelInput.value.trim();
  }
  return modelSelect.value;
}

function syncCustomModelVisibility() {
  customModelInput.hidden = modelSelect.value !== 'custom';
}

async function refreshCacheStats() {
  const res = await sendBg({ type: 'GET_CACHE_STATS' });
  if (res.ok) {
    cacheInfo.textContent = `حافظهٔ نهان: ${res.count} ویدیو`;
  } else {
    cacheInfo.textContent = 'حافظهٔ نهان: نامشخص';
  }
}

async function refreshVideoStatus() {
  const res = await sendBg({ type: 'GET_ACTIVE_TAB_STATUS' });
  if (!res.ok || !res.status) {
    statusDot.className = 'status-dot idle';
    videoStatusHeadline.textContent = 'ویدیوی یوتیوب فعالی متصل نیست';
    videoStatusDetail.textContent = 'اگر ویدیو باز است، صفحه را یک‌بار F5 بزنید.';
    progressBar.style.width = '0%';
    startVideoBtn.hidden = true;
    audioModeBtn.hidden = true;
    return;
  }

  const s = res.status;
  if (!s.videoId) {
    statusDot.className = 'status-dot idle';
    videoStatusHeadline.textContent = 'در صفحهٔ ویدیو نیستید';
    videoStatusDetail.textContent = 'یک ویدیوی انگلیسی در یوتیوب باز کنید.';
    progressBar.style.width = '0%';
    startVideoBtn.hidden = true;
    audioModeBtn.hidden = true;
    return;
  }

  if (!s.enabled) {
    statusDot.className = 'status-dot idle';
    videoStatusHeadline.textContent = 'افزونه خاموش است';
    videoStatusDetail.textContent = `شناسهٔ ویدیو: ${s.videoId}`;
    progressBar.style.width = '0%';
    startVideoBtn.hidden = true;
    audioModeBtn.hidden = true;
    return;
  }

  if (!s.activatedForVideo) {
    statusDot.className = 'status-dot idle';
    videoStatusHeadline.textContent = 'آماده (حالت دستی)';
    videoStatusDetail.textContent = 'برای ترجمهٔ این ویدیو روی «شروع ترجمه» یا دکمهٔ «فا» در پلیر بزنید.';
    progressBar.style.width = '0%';
    startVideoBtn.hidden = false;
    audioModeBtn.hidden = true;
    return;
  }

  startVideoBtn.hidden = true;
  audioModeBtn.hidden = !(s.noCaptionsAvailable && s.mode !== 'ai-audio');

  const pct =
    s.mode === 'ai-audio' && s.totalAudioChunks > 0
      ? Math.min(100, Math.round((s.audioChunksDone / s.totalAudioChunks) * 100))
      : s.cuesCount > 0
        ? Math.min(100, Math.round((s.translatedCount / s.cuesCount) * 100))
        : 0;
  progressBar.style.width = `${pct}%`;

  if (s.hasErrorStop || s.statusKind === 'error') {
    statusDot.className = 'status-dot error';
    videoStatusHeadline.textContent = 'نیاز به بررسی';
    videoStatusDetail.textContent = s.statusText || 'خطا در ترجمهٔ این ویدیو.';
    return;
  }

  if (s.mode === 'ai-audio') {
    const working = s.inFlightCount > 0;
    statusDot.className = `status-dot ${working ? 'working' : 'ready'}`;
    videoStatusHeadline.textContent = working
      ? `ساخت از صدا (${s.translatedCount} خط آماده)`
      : `آماده از صدا (${s.translatedCount} خط)`;
    videoStatusDetail.textContent =
      s.statusText ||
      (s.totalAudioChunks > 0
        ? `حالت شنیداری Gemini — ${s.audioChunksDone} از ${s.totalAudioChunks} بخش پردازش شد`
        : 'حالت شنیداری Gemini فعال است');
    return;
  }

  if (s.noCaptionsAvailable) {
    statusDot.className = 'status-dot idle';
    videoStatusHeadline.textContent = 'زیرنویس انگلیسی ندارد';
    videoStatusDetail.textContent = 'برای ساخت زیرنویس از صدای ویدیو روی «تولید از صدا» بزنید.';
    return;
  }

  if (s.cuesCount > 0) {
    const working = s.inFlightCount > 0;
    statusDot.className = `status-dot ${working ? 'working' : 'ready'}`;
    videoStatusHeadline.textContent = working
      ? `در حال ترجمه (${s.translatedCount} از ${s.cuesCount} خط)`
      : `آماده و هم‌زمان (${s.translatedCount} از ${s.cuesCount} خط)`;
    videoStatusDetail.textContent = s.statusText || `زیرنویس منبع: ${s.trackKey || 'en'}`;
    return;
  }

  statusDot.className = 'status-dot working';
  videoStatusHeadline.textContent = 'در انتظار زیرنویس انگلیسی...';
  videoStatusDetail.textContent = s.statusText || `ویدیو: ${s.videoId}`;
}

async function loadState() {
  const updateRes = await sendBg({ type: 'CHECK_UPDATE' });
  applyUpdateGate(updateRes);
  const res = await sendBg({ type: 'GET_SETTINGS' });
  if (res.ok && res.settings) {
    enabledToggle.checked = Boolean(res.settings.enabled);
    autoTranslateToggle.checked = Boolean(res.settings.autoTranslate);
    apiKeyInput.value = res.settings.apiKey || '';
    setFontSizeUI(res.settings.fontSize || 'medium');
    setSubtitleStyleUI(res.settings.subtitleStyle || 'glass');
    populateModelOptions(res.settings.cachedModels, res.settings.model || DEFAULT_MODEL);
  } else {
    populateModelOptions(null, DEFAULT_MODEL);
  }
  if (!updateBlocked) {
    await Promise.all([refreshCacheStats(), refreshVideoStatus()]);
  } else {
    await refreshCacheStats();
  }
}

recheckUpdateBtn.addEventListener('click', async () => {
  recheckUpdateBtn.disabled = true;
  const res = await sendBg({ type: 'CHECK_UPDATE', force: true });
  recheckUpdateBtn.disabled = false;
  applyUpdateGate(res);
  if (!res.updateRequired) {
    showFeedback('افزونه به‌روز است.', 'ok');
    await refreshVideoStatus();
  }
});

toggleKeyVisibility.addEventListener('click', () => {
  const isPassword = apiKeyInput.type === 'password';
  apiKeyInput.type = isPassword ? 'text' : 'password';
  toggleKeyVisibility.textContent = isPassword ? 'مخفی' : 'نمایش';
});

modelSelect.addEventListener('change', async () => {
  syncCustomModelVisibility();
  if (modelSelect.value !== 'custom') {
    const nextSettings = { model: modelSelect.value };
    const typedKey = apiKeyInput.value.trim();
    if (typedKey) {
      nextSettings.apiKey = typedKey;
    }
    const res = await sendBg({
      type: 'SAVE_SETTINGS',
      settings: nextSettings,
    });
    if (res.ok) {
      showFeedback(`مدل روی «${modelSelect.value}» ذخیره شد.`, 'ok');
    }
  }
});

autoTranslateToggle.addEventListener('change', async () => {
  const res = await sendBg({
    type: 'SAVE_SETTINGS',
    settings: { autoTranslate: autoTranslateToggle.checked },
  });
  if (res.ok) {
    showFeedback(
      autoTranslateToggle.checked
        ? 'ترجمهٔ خودکار ویدیوها روشن شد.'
        : 'حالت دستی فعال شد؛ فقط وقتی روی «فا» یا «شروع ترجمه» بزنید ترجمه می‌شود.',
      'ok'
    );
    setTimeout(refreshVideoStatus, 300);
  }
});

startVideoBtn.addEventListener('click', async () => {
  startVideoBtn.disabled = true;
  const granted = await ensureHostPermission();
  if (!granted) {
    startVideoBtn.disabled = false;
    showFeedback('برای ترجمه، دسترسی سرویس Gemini باید تأیید شود.', 'error');
    return;
  }
  const res = await sendBg({ type: 'START_VIDEO_ACTIVE_TAB' });
  startVideoBtn.disabled = false;
  if (res.ok) {
    showFeedback('ترجمهٔ این ویدیو شروع شد.', 'ok');
    setTimeout(refreshVideoStatus, 500);
  } else {
    showFeedback(res.error || 'شروع ترجمه روی تب یوتیوب ناموفق بود.', 'error');
  }
});

audioModeBtn.addEventListener('click', async () => {
  audioModeBtn.disabled = true;
  const granted = await ensureHostPermission();
  if (!granted) {
    audioModeBtn.disabled = false;
    showFeedback('برای ساخت زیرنویس از صدا، دسترسی سرویس Gemini باید تأیید شود.', 'error');
    return;
  }
  const res = await sendBg({ type: 'START_AUDIO_MODE_ACTIVE_TAB' });
  audioModeBtn.disabled = false;
  if (res.ok) {
    showFeedback('ساخت زیرنویس فارسی از صدای ویدیو با Gemini شروع شد.', 'ok');
    setTimeout(refreshVideoStatus, 600);
  } else {
    showFeedback(res.error || 'شروع حالت شنیداری ناموفق بود.', 'error');
  }
});

retryVideoBtn.addEventListener('click', async () => {
  retryVideoBtn.disabled = true;
  const res = await sendBg({ type: 'RETRY_ACTIVE_TAB' });
  retryVideoBtn.disabled = false;
  if (res.ok) {
    showFeedback('درخواست ترجمهٔ مجدد ارسال شد.', 'ok');
    setTimeout(refreshVideoStatus, 800);
    setTimeout(refreshVideoStatus, 2500);
  } else {
    showFeedback(res.error || 'ارسال درخواست به تب یوتیوب ناموفق بود.', 'error');
  }
});

for (const btn of sizeButtons) {
  btn.addEventListener('click', async () => {
    setFontSizeUI(btn.dataset.size);
    await sendBg({
      type: 'SAVE_SETTINGS',
      settings: { fontSize: btn.dataset.size },
    });
  });
}

for (const btn of styleButtons) {
  btn.addEventListener('click', async () => {
    setSubtitleStyleUI(btn.dataset.style);
    await sendBg({
      type: 'SAVE_SETTINGS',
      settings: { subtitleStyle: btn.dataset.style },
    });
  });
}

refreshModelsBtn.addEventListener('click', async () => {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    showFeedback('اول کلید Gemini API را وارد کنید.', 'error');
    return;
  }

  refreshModelsBtn.disabled = true;
  const granted = await ensureHostPermission();
  if (!granted) {
    refreshModelsBtn.disabled = false;
    showFeedback('برای دریافت مدل‌ها، دسترسی اتصال به سرویس Gemini باید تأیید شود.', 'error');
    return;
  }
  showFeedback('در حال دریافت لیست مدل‌های فعال اکانت شما...', 'ok');

  const res = await sendBg({ type: 'LIST_MODELS', apiKey });
  refreshModelsBtn.disabled = false;

  if (res.ok && Array.isArray(res.models) && res.models.length > 0) {
    const current = getSelectedModel();
    const keepCurrent = res.models.some((m) => m.id === current) ? current : res.models[0].id;
    populateModelOptions(res.models, keepCurrent);
    await sendBg({
      type: 'SAVE_SETTINGS',
      settings: { apiKey, model: keepCurrent },
    });
    showFeedback(`${res.models.length} مدل فعال یافت شد و «${keepCurrent}» انتخاب شد.`, 'ok');
  } else {
    showFeedback(res.error || 'مدل فعالی برای این کلید یافت نشد.', 'error');
  }
});

enabledToggle.addEventListener('change', async () => {
  const res = await sendBg({
    type: 'SAVE_SETTINGS',
    settings: { enabled: enabledToggle.checked },
  });
  if (res.ok) {
    showFeedback(enabledToggle.checked ? 'زیرنویس فارسی فعال شد.' : 'زیرنویس فارسی خاموش شد.', 'ok');
    setTimeout(refreshVideoStatus, 250);
  }
});

saveBtn.addEventListener('click', async () => {
  const model = getSelectedModel();
  if (!model) {
    showFeedback('لطفاً نام مدل را وارد کنید.', 'error');
    return;
  }

  saveBtn.disabled = true;
  const res = await sendBg({
    type: 'SAVE_SETTINGS',
    settings: {
      apiKey: apiKeyInput.value.trim(),
      model,
      enabled: enabledToggle.checked,
      fontSize: selectedFontSize,
      subtitleStyle: selectedSubtitleStyle,
    },
  });
  saveBtn.disabled = false;

  if (res.ok) {
    showFeedback('تغییرات ذخیره شد.', 'ok');
    setTimeout(refreshVideoStatus, 300);
  } else {
    showFeedback(res.error || 'خطا در ذخیرهٔ تغییرات.', 'error');
  }
});

testBtn.addEventListener('click', async () => {
  const apiKey = apiKeyInput.value.trim();
  const model = getSelectedModel();
  if (!apiKey) {
    showFeedback('اول کلید Gemini API را وارد کنید.', 'error');
    return;
  }
  if (!model) {
    showFeedback('نام مدل را مشخص کنید.', 'error');
    return;
  }

  testBtn.disabled = true;
  const granted = await ensureHostPermission();
  if (!granted) {
    testBtn.disabled = false;
    showFeedback('برای تست اتصال، دسترسی به سرویس Gemini در مرورگر باید تأیید شود.', 'error');
    return;
  }
  showFeedback('در حال بررسی اتصال به Gemini...', 'ok');

  // Test first without writing to storage so an active YouTube tab is not interrupted by a failing test
  const res = await sendBg({
    type: 'TEST_CONNECTION',
    apiKey,
    model,
  });

  testBtn.disabled = false;

  if (res.ok) {
    if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
      populateModelOptions(res.availableModels, res.model);
    }
    await sendBg({
      type: 'SAVE_SETTINGS',
      settings: {
        apiKey,
        model: res.model,
        enabled: enabledToggle.checked,
        fontSize: selectedFontSize,
        subtitleStyle: selectedSubtitleStyle,
      },
    });
    let switchNote = `اتصال موفق (${res.model}) — `;
    if (res.autoSwitchedFrom) {
      switchNote =
        res.autoSwitchReason === 'overloaded'
          ? `مدل «${res.autoSwitchedFrom}» شلوغ بود و به «${res.model}» تغییر کرد — `
          : `مدل «${res.autoSwitchedFrom}» یافت نشد و به «${res.model}» تغییر کرد — `;
    }
    showFeedback(`${switchNote}نمونه ترجمه: «${res.sample}»`, 'ok');
    setTimeout(refreshVideoStatus, 400);
  } else {
    if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
      populateModelOptions(res.availableModels, res.availableModels[0].id);
    }
    showFeedback(res.error || 'اتصال برقرار نشد.', 'error');
  }
});

clearCacheBtn.addEventListener('click', async () => {
  clearCacheBtn.disabled = true;
  const res = await sendBg({ type: 'CLEAR_CACHE' });
  clearCacheBtn.disabled = false;
  if (res.ok) {
    showFeedback('حافظهٔ نهان پاک شد.', 'ok');
    await refreshCacheStats();
  } else {
    showFeedback(res.error || 'پاک‌کردن کش ناموفق بود.', 'error');
  }
});

loadState();
// Keep the live progress strip fresh while the popup is open
setInterval(() => {
  if (!updateBlocked) refreshVideoStatus();
}, 1500);
