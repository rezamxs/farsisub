(function initYouTubePersianSubtitles() {
  'use strict';

  const Subtitles = globalThis.YTFaSubtitles;
  const Scheduler = globalThis.YTFaScheduler;
  if (!Subtitles || !Scheduler) return;

  const EVENT_TIMEDTEXT = 'yt-fa-sub:timedtext';
  const EVENT_STATUS = 'yt-fa-sub:caption-status';
  const EVENT_REQUEST = 'yt-fa-sub:request-captions';
  const AUDIO_CHUNK_SEC = 45;

  const state = {
    enabled: true,
    autoTranslate: false,
    activatedForVideo: false,
    fontSize: 'medium',
    subtitleStyle: 'glass',
    videoId: null,
    mode: 'captions', // 'captions' | 'ai-audio'
    noCaptionsAvailable: false,
    trackKey: null,
    cues: [],
    translatedMap: new Map(),
    inFlightIds: new Set(),
    audioSegmentsByChunk: new Map(),
    audioChunksDone: new Set(),
    audioChunksInFlight: new Set(),
    generation: 0,
    activeCueId: null,
    lastRenderedText: '',
    statusText: '',
    statusKind: 'info', // 'info' | 'error'
    showAudioAction: false,
    hasErrorStop: false,
    retryAfterMs: 0,
    rafId: null,
    videoEl: null,
    overlayEl: null,
    textEl: null,
    statusEl: null,
    actionBtn: null,
    toggleBtn: null,
    lastDomCheckMs: 0,
    lastScheduleCheckMs: 0,
  };

  function getVideoIdFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') {
        return url.searchParams.get('v') || null;
      }
      if (url.pathname.startsWith('/shorts/')) {
        return url.pathname.split('/')[2] || null;
      }
      return null;
    } catch {
      return null;
    }
  }

  function sendBackground(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || '';
            if (/context invalidated/i.test(msg)) {
              state.hasErrorStop = true;
              setStatus('افزونه به‌روزرسانی شده است — صفحهٔ یوتیوب را یک‌بار Refresh (F5) کنید.', 'error');
            }
            resolve({ ok: false, error: msg });
            return;
          }
          resolve(response || { ok: false, error: 'پاسخی دریافت نشد.' });
        });
      } catch (err) {
        const msg = err?.message || 'خطا در ارتباط با افزونه.';
        if (/context invalidated/i.test(msg)) {
          state.hasErrorStop = true;
          setStatus('افزونه به‌روزرسانی شده است — صفحهٔ یوتیوب را یک‌بار Refresh (F5) کنید.', 'error');
        }
        resolve({ ok: false, error: msg });
      }
    });
  }

  function getPlayerContainer() {
    return document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
  }

  function ensureOverlay() {
    const player = getPlayerContainer();
    if (!player) return null;

    if (state.overlayEl && player.contains(state.overlayEl)) {
      applyOverlaySettings(player);
      return state.overlayEl;
    }

    if (state.overlayEl) {
      state.overlayEl.remove();
    }

    const overlay = document.createElement('div');
    overlay.className = 'yt-fa-sub-overlay';
    overlay.setAttribute('dir', 'rtl');
    overlay.setAttribute('lang', 'fa');

    const statusWrap = document.createElement('div');
    statusWrap.className = 'yt-fa-sub-status-row';

    const statusEl = document.createElement('div');
    statusEl.className = 'yt-fa-sub-status';
    statusEl.hidden = true;

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'yt-fa-sub-action-btn';
    actionBtn.textContent = 'تولید زیرنویس از صدا (Gemini)';
    actionBtn.hidden = true;
    actionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startAudioMode();
    });

    statusWrap.appendChild(statusEl);
    statusWrap.appendChild(actionBtn);

    const textEl = document.createElement('div');
    textEl.className = 'yt-fa-sub-text';
    textEl.hidden = true;

    overlay.appendChild(statusWrap);
    overlay.appendChild(textEl);
    player.appendChild(overlay);

    state.overlayEl = overlay;
    state.statusEl = statusEl;
    state.actionBtn = actionBtn;
    state.textEl = textEl;
    // New empty elements: force the next render to repaint the current subtitle and status
    state.lastRenderedText = '';
    const active = isVideoActive();
    if (state.statusText && active) {
      statusEl.hidden = false;
      statusEl.textContent = state.statusText;
      statusEl.classList.toggle('yt-fa-sub-status-error', state.statusKind === 'error');
    }
    actionBtn.hidden = !(state.showAudioAction && active);

    applyOverlaySettings(player);
    return overlay;
  }

  function isVideoActive() {
    return Boolean(state.enabled && state.videoId && state.activatedForVideo);
  }

  function applyOverlaySettings(player) {
    const targetPlayer = player || getPlayerContainer();
    const active = isVideoActive();
    if (targetPlayer) {
      // Only hide YouTube's native captions when our Persian overlay is actively running (not paused or errored)
      const hideNative = Boolean(active && !state.hasErrorStop);
      targetPlayer.classList.toggle('yt-fa-sub-active', hideNative);
    }
    if (state.overlayEl) {
      state.overlayEl.hidden = !active;
      state.overlayEl.dataset.size = state.fontSize || 'medium';
      state.overlayEl.dataset.style = state.subtitleStyle || 'glass';
    }
    if (state.actionBtn) {
      state.actionBtn.hidden = !(state.showAudioAction && active);
    }
    if (state.toggleBtn) {
      state.toggleBtn.setAttribute('aria-pressed', String(active));
      state.toggleBtn.classList.toggle('yt-fa-sub-btn-on', active);
      state.toggleBtn.title = active
        ? 'توقف زیرنویس فارسی برای این ویدیو'
        : 'ترجمهٔ این ویدیو به فارسی';
    }
  }

  async function activateCurrentVideo() {
    if (!state.videoId) {
      checkNavigation();
    }
    if (!state.videoId) return false;

    if (!state.enabled) {
      state.enabled = true;
      await sendBackground({ type: 'SAVE_SETTINGS', settings: { enabled: true } });
    }

    state.activatedForVideo = true;
    state.hasErrorStop = false;
    state.retryAfterMs = 0;
    applyOverlaySettings();

    if (state.mode === 'ai-audio') {
      renderFrame(true);
      pumpAudioQueue();
    } else if (state.cues.length === 0) {
      requestCaptionsForCurrentVideo();
    } else {
      renderFrame(true);
      pumpTranslationQueue();
    }
    return true;
  }

  function deactivateCurrentVideo() {
    state.activatedForVideo = false;
    state.generation++;
    state.inFlightIds.clear();
    state.audioChunksInFlight.clear();
    sendBackground({ type: 'CANCEL_TAB_REQUESTS' });
    setSubtitleText('');
    applyOverlaySettings();
  }

  function ensurePlayerToggleButton() {
    const controls = document.querySelector('.ytp-right-controls');
    if (!controls) return;

    const existing = controls.querySelector('.yt-fa-sub-toggle-btn');
    if (existing) {
      state.toggleBtn = existing;
      applyOverlaySettings();
      return;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ytp-button yt-fa-sub-toggle-btn';
    btn.textContent = 'فا';
    btn.setAttribute('aria-label', 'شروع یا توقف زیرنویس فارسی این ویدیو');
    btn.addEventListener('click', () => {
      if (isVideoActive()) {
        deactivateCurrentVideo();
      } else {
        activateCurrentVideo();
      }
    });

    const ccBtn = controls.querySelector('.ytp-subtitles-button');
    if (ccBtn && ccBtn.parentNode === controls) {
      controls.insertBefore(btn, ccBtn);
    } else {
      controls.prepend(btn);
    }

    state.toggleBtn = btn;
    applyOverlaySettings();
  }

  function getVideoDurationSec() {
    const d = state.videoEl?.duration;
    return Number.isFinite(d) && d > 0 ? Math.ceil(d) : Infinity;
  }

  function formatClock(totalSec) {
    const sec = Math.max(0, Math.floor(totalSec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function getStatusSnapshot() {
    let translatedCount = 0;
    for (const val of state.translatedMap.values()) {
      if (val) translatedCount++;
    }
    const durationSec = getVideoDurationSec();
    const totalAudioChunks = Number.isFinite(durationSec)
      ? Math.max(1, Math.ceil(durationSec / AUDIO_CHUNK_SEC))
      : 0;

    return {
      videoId: state.videoId,
      enabled: state.enabled,
      autoTranslate: state.autoTranslate,
      activatedForVideo: state.activatedForVideo,
      mode: state.mode,
      noCaptionsAvailable: state.noCaptionsAvailable,
      trackKey: state.trackKey,
      cuesCount: state.cues.length,
      translatedCount,
      inFlightCount: state.mode === 'ai-audio' ? state.audioChunksInFlight.size : state.inFlightIds.size,
      audioChunksDone: state.audioChunksDone.size,
      totalAudioChunks,
      statusText: state.statusText,
      statusKind: state.statusKind,
      hasErrorStop: state.hasErrorStop,
    };
  }

  function setAudioActionVisible(visible) {
    state.showAudioAction = Boolean(visible);
    ensureOverlay();
    if (state.actionBtn) {
      state.actionBtn.hidden = !(state.showAudioAction && isVideoActive());
    }
  }

  function setStatus(text, kind = 'info') {
    const nextText = text || '';
    const active = isVideoActive();
    // Skip redundant DOM work: renderFrame may request the same status on every animation frame
    if (
      nextText === state.statusText &&
      kind === state.statusKind &&
      state.statusEl?.isConnected &&
      state.statusEl.textContent === (active ? nextText : '')
    ) {
      return;
    }
    state.statusText = nextText;
    state.statusKind = kind;
    ensureOverlay();
    if (!state.statusEl) return;

    if (!state.statusText || !active) {
      state.statusEl.hidden = true;
      state.statusEl.textContent = '';
      return;
    }

    state.statusEl.hidden = false;
    state.statusEl.textContent = state.statusText;
    state.statusEl.classList.toggle('yt-fa-sub-status-error', kind === 'error');
  }

  function setSubtitleText(text) {
    if (!state.textEl) return;
    if (text === state.lastRenderedText) return;
    state.lastRenderedText = text;

    if (!text) {
      state.textEl.hidden = true;
      state.textEl.textContent = '';
    } else {
      state.textEl.hidden = false;
      state.textEl.textContent = text;
    }
  }

  function clearVideoState() {
    state.generation++;
    state.activatedForVideo = false;
    state.mode = 'captions';
    state.noCaptionsAvailable = false;
    state.trackKey = null;
    state.cues = [];
    state.translatedMap.clear();
    state.inFlightIds.clear();
    state.audioSegmentsByChunk.clear();
    state.audioChunksDone.clear();
    state.audioChunksInFlight.clear();
    state.activeCueId = null;
    state.hasErrorStop = false;
    state.retryAfterMs = 0;
    setAudioActionVisible(false);
    setSubtitleText('');
    setStatus('');
    sendBackground({ type: 'CANCEL_TAB_REQUESTS' });
  }

  function attachVideoListeners() {
    const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!video || video === state.videoEl) return;

    if (state.videoEl) {
      state.videoEl.removeEventListener('seeked', onVideoSeeked);
      state.videoEl.removeEventListener('play', onVideoPlay);
    }

    state.videoEl = video;
    video.addEventListener('seeked', onVideoSeeked);
    video.addEventListener('play', onVideoPlay);
  }

  function onVideoSeeked() {
    if (!isVideoActive()) return;

    if (state.mode === 'ai-audio') {
      const currentSec = state.videoEl?.currentTime || 0;
      const curChunk = Math.floor(Math.max(0, currentSec) / AUDIO_CHUNK_SEC);
      if (!state.audioChunksDone.has(curChunk) && !state.audioChunksInFlight.has(curChunk)) {
        state.generation++;
        state.audioChunksInFlight.clear();
        state.hasErrorStop = false;
        state.retryAfterMs = 0;
        sendBackground({ type: 'CANCEL_TAB_REQUESTS' });
      }
      renderFrame(true);
      pumpAudioQueue();
      return;
    }

    if (state.cues.length === 0) return;
    const currentMs = Math.round((state.videoEl?.currentTime || 0) * 1000);
    const activeCue = Subtitles.findCueAtTime(state.cues, currentMs);

    // If jumped to an untranslated section, cancel stale prefetch and prioritize here immediately
    if (!activeCue || !state.translatedMap.has(activeCue.id)) {
      state.generation++;
      state.inFlightIds.clear();
      state.hasErrorStop = false;
      state.retryAfterMs = 0;
      sendBackground({ type: 'CANCEL_TAB_REQUESTS' });
    }
    renderFrame(true);
    pumpTranslationQueue();
  }

  function onVideoPlay() {
    if (!isVideoActive()) return;
    if (state.mode === 'ai-audio') {
      pumpAudioQueue();
    } else if (state.cues.length > 0) {
      pumpTranslationQueue();
    }
  }

  function rebuildAudioCues() {
    const combined = [];
    for (const segments of state.audioSegmentsByChunk.values()) {
      if (!Array.isArray(segments)) continue;
      for (const seg of segments) {
        if (!seg || !seg.fa || !Number.isFinite(seg.startMs)) continue;
        combined.push({
          startMs: Math.max(0, Math.round(seg.startMs)),
          endMs: Math.max(Math.round(seg.startMs) + 300, Math.round(seg.endMs || seg.startMs + 2500)),
          fa: String(seg.fa).trim(),
        });
      }
    }

    combined.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < combined.length - 1; i++) {
      if (combined[i].endMs > combined[i + 1].startMs) {
        combined[i].endMs = Math.max(combined[i].startMs + 150, combined[i + 1].startMs);
      }
    }

    const nextCues = [];
    const nextMap = new Map();
    for (let i = 0; i < combined.length; i++) {
      nextCues.push({ id: i, startMs: combined[i].startMs, endMs: combined[i].endMs, text: '' });
      nextMap.set(i, combined[i].fa);
    }

    state.cues = nextCues;
    state.translatedMap = nextMap;
  }

  function hydrateAudioChunksFromCache(chunksObj) {
    if (!chunksObj || typeof chunksObj !== 'object') return 0;
    let count = 0;
    for (const [idxStr, segments] of Object.entries(chunksObj)) {
      const idx = Number(idxStr);
      if (Number.isInteger(idx) && idx >= 0 && Array.isArray(segments)) {
        state.audioSegmentsByChunk.set(idx, segments);
        state.audioChunksDone.add(idx);
        count++;
      }
    }
    if (count > 0) {
      rebuildAudioCues();
    }
    return count;
  }

  function getPreviousAudioLines(chunkIndex) {
    const prevSegments = state.audioSegmentsByChunk.get(chunkIndex - 1);
    if (!Array.isArray(prevSegments) || prevSegments.length === 0) return [];
    return prevSegments.slice(-3).map((s) => s.fa).filter(Boolean);
  }

  async function startAudioMode() {
    if (!state.videoId) return;
    if (!state.enabled) {
      state.enabled = true;
      await sendBackground({ type: 'SAVE_SETTINGS', settings: { enabled: true } });
    }
    state.activatedForVideo = true;
    state.mode = 'ai-audio';
    state.trackKey = 'ai-audio';
    state.hasErrorStop = false;
    state.retryAfterMs = 0;
    state.generation++;
    state.cues = [];
    state.translatedMap.clear();
    state.inFlightIds.clear();
    state.audioChunksInFlight.clear();
    state.audioSegmentsByChunk.clear();
    state.audioChunksDone.clear();
    state.activeCueId = null;
    setSubtitleText('');
    setAudioActionVisible(false);
    applyOverlaySettings();

    const gen = state.generation;
    const videoId = state.videoId;
    setStatus('در حال آماده‌سازی تولید زیرنویس از صدا (Gemini)...', 'info');

    const cacheRes = await sendBackground({ type: 'LOAD_AUDIO_CACHE', videoId });
    if (gen !== state.generation || videoId !== state.videoId) return;

    if (cacheRes.ok && cacheRes.chunks) {
      hydrateAudioChunksFromCache(cacheRes.chunks);
    }

    renderFrame(true);
    pumpAudioQueue();
  }

  async function pumpAudioQueue() {
    if (!isVideoActive() || state.mode !== 'ai-audio' || state.hasErrorStop) return;
    if (Date.now() < state.retryAfterMs) return;
    if (state.audioChunksInFlight.size > 0) return;

    const currentSec = Math.max(0, state.videoEl?.currentTime || 0);
    const durationSec = getVideoDurationSec();
    // Wait until video metadata is loaded before requesting audio chunks so short videos don't overshoot duration
    if (!state.videoEl || state.videoEl.readyState < 1 || !Number.isFinite(durationSec)) return;
    const curChunk = Math.floor(currentSec / AUDIO_CHUNK_SEC);

    // Process current 45s chunk first, then prefetch 1 chunk ahead
    let targetChunk = -1;
    for (const candidate of [curChunk, curChunk + 1]) {
      const startSec = candidate * AUDIO_CHUNK_SEC;
      if (startSec >= durationSec) continue;
      if (!state.audioChunksDone.has(candidate) && !state.audioChunksInFlight.has(candidate)) {
        targetChunk = candidate;
        break;
      }
    }

    if (targetChunk === -1) {
      if (state.statusKind !== 'error') setStatus('');
      return;
    }

    const startSec = targetChunk * AUDIO_CHUNK_SEC;
    const endSec = Number.isFinite(durationSec)
      ? Math.min(durationSec, startSec + AUDIO_CHUNK_SEC)
      : startSec + AUDIO_CHUNK_SEC;

    if (endSec - startSec < 2) {
      state.audioChunksDone.add(targetChunk);
      return;
    }

    const gen = state.generation;
    const videoId = state.videoId;
    const isUrgent = targetChunk === curChunk;

    state.audioChunksInFlight.add(targetChunk);
    if (isUrgent && !state.lastRenderedText) {
      setStatus(
        `در حال گوش‌دادن و ساخت زیرنویس (${formatClock(startSec)} تا ${formatClock(endSec)})...`,
        'info'
      );
    }

    const res = await sendBackground({
      type: 'TRANSCRIBE_VIDEO_CHUNK',
      videoId,
      chunkIndex: targetChunk,
      startSec,
      endSec,
      contextBefore: getPreviousAudioLines(targetChunk),
    });

    if (gen !== state.generation || videoId !== state.videoId) return;
    state.audioChunksInFlight.delete(targetChunk);

    if (res.aborted) return;

    if (!res.ok) {
      if (res.transient) {
        state.retryAfterMs = Date.now() + 6000;
        setStatus('سرویس Gemini موقتاً شلوغ است؛ تلاش مجدد تا چند ثانیه دیگر...', 'info');
        return;
      }
      state.hasErrorStop = true;
      setStatus(res.error || 'خطا در تولید زیرنویس از صدای ویدیو.', 'error');
      return;
    }

    state.retryAfterMs = 0;
    state.audioSegmentsByChunk.set(targetChunk, Array.isArray(res.segments) ? res.segments : []);
    state.audioChunksDone.add(targetChunk);
    rebuildAudioCues();

    if (state.statusKind !== 'error') {
      setStatus('');
    }
    renderFrame(true);

    if (state.enabled && !state.hasErrorStop && state.mode === 'ai-audio') {
      pumpAudioQueue();
    }
  }

  async function pumpTranslationQueue() {
    if (!isVideoActive() || state.cues.length === 0 || state.hasErrorStop) return;
    if (Date.now() < state.retryAfterMs) return;

    // Limit to 1 concurrent Gemini request per tab to avoid rate limits and keep order predictable
    if (state.inFlightIds.size > 0) return;

    const currentMs = Math.round((state.videoEl?.currentTime || 0) * 1000);
    const plan = Scheduler.planNextBatch({
      cues: state.cues,
      translatedMap: state.translatedMap,
      inFlightIds: state.inFlightIds,
      currentTimeMs: currentMs,
    });

    if (!plan) {
      if (state.statusKind !== 'error') setStatus('');
      return;
    }

    const gen = state.generation;
    const videoId = state.videoId;
    const trackKey = state.trackKey;

    for (const item of plan.cues) {
      state.inFlightIds.add(item.id);
    }

    if (plan.isUrgent && !state.lastRenderedText) {
      setStatus('در حال ترجمهٔ زیرنویس فارسی...', 'info');
    }

    const res = await sendBackground({
      type: 'TRANSLATE_BATCH',
      videoId,
      trackKey,
      cues: plan.cues,
      contextBefore: plan.contextBefore,
    });

    if (gen !== state.generation || videoId !== state.videoId) {
      return;
    }

    for (const item of plan.cues) {
      state.inFlightIds.delete(item.id);
    }

    if (res.aborted) {
      return;
    }

    if (!res.ok) {
      if (res.transient) {
        state.retryAfterMs = Date.now() + 5000;
        setStatus('سرویس Gemini موقتاً شلوغ است؛ تلاش مجدد تا چند ثانیه دیگر...', 'info');
        return;
      }
      state.hasErrorStop = true;
      setStatus(res.error || 'خطا در ترجمهٔ زیرنویس.', 'error');
      return;
    }

    state.retryAfterMs = 0;

    const translations = res.translations || {};
    let receivedCount = 0;
    for (const [idStr, faText] of Object.entries(translations)) {
      const id = Number(idStr);
      if (Number.isFinite(id) && typeof faText === 'string' && faText.trim()) {
        state.translatedMap.set(id, faText.trim());
        receivedCount++;
      }
    }

    // Mark any cue skipped by the model as empty so we don't infinite-loop on that batch
    for (const item of plan.cues) {
      if (!state.translatedMap.has(item.id)) {
        state.translatedMap.set(item.id, '');
      }
    }

    if (receivedCount > 0 && state.statusKind !== 'error') {
      setStatus('');
    }

    renderFrame(true);

    // Continue prefetching up to the horizon
    if (state.enabled && !state.hasErrorStop) {
      pumpTranslationQueue();
    }
  }

  function renderFrame(forceCheck = false) {
    if (!isVideoActive() || !state.videoEl) {
      setSubtitleText('');
      return;
    }

    const currentMs = Math.round(state.videoEl.currentTime * 1000);
    const cue = Subtitles.findCueAtTime(state.cues, currentMs);

    if (!cue) {
      state.activeCueId = null;
      setSubtitleText('');
    } else {
      state.activeCueId = cue.id;
      const fa = state.translatedMap.get(cue.id);
      if (typeof fa === 'string' && fa.length > 0) {
        setSubtitleText(fa);
        if (state.statusKind === 'info' && state.statusText) {
          setStatus('');
        }
      } else {
        setSubtitleText('');
        if (state.inFlightIds.has(cue.id) && state.statusKind !== 'error') {
          setStatus('در حال ترجمهٔ این بخش...', 'info');
        }
      }
    }

    const now = performance.now();
    if (forceCheck || now - state.lastScheduleCheckMs > 1200) {
      state.lastScheduleCheckMs = now;
      if (state.mode === 'ai-audio') {
        if (state.audioChunksInFlight.size === 0 && !state.hasErrorStop) {
          pumpAudioQueue();
        }
      } else if (state.cues.length > 0 && state.inFlightIds.size === 0 && !state.hasErrorStop) {
        pumpTranslationQueue();
      }
    }
  }

  function startSyncLoop() {
    if (state.rafId !== null) return;
    const tick = () => {
      const now = performance.now();
      const needsDomCheck =
        !state.videoEl?.isConnected ||
        !state.overlayEl?.isConnected ||
        !state.toggleBtn?.isConnected ||
        now - state.lastDomCheckMs > 1000;

      if (needsDomCheck) {
        state.lastDomCheckMs = now;
        attachVideoListeners();
        ensureOverlay();
        ensurePlayerToggleButton();
      }
      renderFrame(false);
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function readEventDetail(event) {
    const raw = event?.detail;
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }
    return raw && typeof raw === 'object' ? raw : null;
  }

  function requestCaptionsForCurrentVideo() {
    if (!isVideoActive()) return;
    setStatus('در حال دریافت زیرنویس انگلیسی ویدیو...', 'info');
    window.dispatchEvent(
      new CustomEvent(EVENT_REQUEST, {
        detail: JSON.stringify({ videoId: state.videoId }),
      })
    );
  }

  async function onTimedTextCaptured(event) {
    const detail = readEventDetail(event);
    if (!detail || !detail.videoId || detail.videoId !== state.videoId) return;
    if (!isVideoActive() || state.mode === 'ai-audio') return;

    const incomingTrackKey = `${detail.lang || 'en'}:${detail.kind || 'manual'}`;
    // Skip duplicate re-delivery of the exact same track
    if (state.trackKey === incomingTrackKey && state.cues.length > 0) return;
    // Keep manual track if we already loaded it
    if (state.trackKey && !state.trackKey.endsWith(':asr') && incomingTrackKey.endsWith(':asr')) {
      return;
    }

    const parsedCues = Subtitles.parseCaptions(detail.body);
    if (parsedCues.length === 0) return;

    state.generation++;
    state.mode = 'captions';
    state.noCaptionsAvailable = false;
    state.inFlightIds.clear();
    state.translatedMap.clear();
    state.hasErrorStop = false;
    state.retryAfterMs = 0;
    state.trackKey = incomingTrackKey;
    state.cues = parsedCues;
    setAudioActionVisible(false);
    applyOverlaySettings();

    const gen = state.generation;
    const videoId = state.videoId;

    const cacheRes = await sendBackground({
      type: 'LOAD_CACHE',
      videoId,
      trackKey: incomingTrackKey,
    });

    if (gen !== state.generation || videoId !== state.videoId) return;

    if (cacheRes.ok && cacheRes.translations) {
      for (const [idStr, faText] of Object.entries(cacheRes.translations)) {
        const id = Number(idStr);
        if (Number.isFinite(id) && typeof faText === 'string') {
          state.translatedMap.set(id, faText);
        }
      }
    }

    setStatus('');
    renderFrame(true);
    pumpTranslationQueue();
  }

  async function onCaptionStatus(event) {
    const detail = readEventDetail(event);
    if (!detail || detail.videoId !== state.videoId) return;
    if (!isVideoActive() || state.cues.length > 0 || state.mode === 'ai-audio') return;

    if (detail.status === 'no-english-captions') {
      state.noCaptionsAvailable = true;
      const gen = state.generation;
      const videoId = state.videoId;

      // If this video already has cached AI audio subtitles, load them seamlessly without asking
      const cacheRes = await sendBackground({ type: 'LOAD_AUDIO_CACHE', videoId });
      if (gen !== state.generation || videoId !== state.videoId) return;
      if (cacheRes.ok && cacheRes.chunks && Object.keys(cacheRes.chunks).length > 0) {
        state.mode = 'ai-audio';
        state.trackKey = 'ai-audio';
        hydrateAudioChunksFromCache(cacheRes.chunks);
        setAudioActionVisible(false);
        setStatus('');
        renderFrame(true);
        pumpAudioQueue();
        return;
      }

      setStatus('این ویدیو زیرنویس انگلیسی در یوتیوب ندارد.', 'info');
      setAudioActionVisible(true);
    } else if (detail.status === 'fetch-failed') {
      state.noCaptionsAvailable = true;
      setStatus('دریافت زیرنویس از یوتیوب ناموفق بود. می‌توانید از صدا زیرنویس بسازید یا دکمه CC را بزنید.', 'error');
      setAudioActionVisible(true);
    } else if (detail.status === 'player-unavailable') {
      setStatus('پلیر یوتیوب هنوز آماده نیست — صفحه را یک‌بار Refresh (F5) کنید.', 'error');
    }
  }

  function checkNavigation() {
    const newVideoId = getVideoIdFromUrl();
    if (newVideoId === state.videoId) return;

    clearVideoState();
    state.videoId = newVideoId;
    if (newVideoId && state.enabled && state.autoTranslate) {
      state.activatedForVideo = true;
    }
    applyOverlaySettings();

    if (newVideoId && isVideoActive()) {
      // Short delay so YouTube finishes swapping playerResponse on SPA transition
      setTimeout(() => {
        if (state.videoId === newVideoId && isVideoActive() && state.cues.length === 0) {
          requestCaptionsForCurrentVideo();
        }
      }, 150);
    }
  }

  async function bootstrap() {
    const res = await sendBackground({ type: 'GET_SETTINGS' });
    if (res.ok && res.settings) {
      state.enabled = Boolean(res.settings.enabled);
      state.autoTranslate = Boolean(res.settings.autoTranslate);
      state.fontSize = res.settings.fontSize || 'medium';
      state.subtitleStyle = res.settings.subtitleStyle || 'glass';
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.autoTranslate) {
        state.autoTranslate = Boolean(changes.autoTranslate.newValue);
        if (state.autoTranslate && state.enabled && state.videoId && !state.activatedForVideo) {
          activateCurrentVideo();
        }
      }
      if (changes.enabled) {
        state.enabled = Boolean(changes.enabled.newValue);
        state.hasErrorStop = false;
        state.retryAfterMs = 0;
        if (!state.enabled) {
          deactivateCurrentVideo();
        } else if (state.autoTranslate && state.videoId) {
          activateCurrentVideo();
        } else {
          applyOverlaySettings();
        }
      }
      if (changes.fontSize) {
        state.fontSize = changes.fontSize.newValue || 'medium';
        applyOverlaySettings();
      }
      if (changes.subtitleStyle) {
        state.subtitleStyle = changes.subtitleStyle.newValue || 'glass';
        applyOverlaySettings();
      }
      if (changes.apiKey || changes.model) {
        state.hasErrorStop = false;
        state.retryAfterMs = 0;
        if (isVideoActive()) {
          if (state.mode === 'ai-audio') {
            startAudioMode();
          } else if (state.cues.length === 0) {
            requestCaptionsForCurrentVideo();
          } else {
            // Reload cache for possibly changed model and resume
            state.translatedMap.clear();
            state.inFlightIds.clear();
            state.generation++;
            const gen = state.generation;
            const vid = state.videoId;
            sendBackground({ type: 'CANCEL_TAB_REQUESTS' });
            sendBackground({
              type: 'LOAD_CACHE',
              videoId: vid,
              trackKey: state.trackKey,
            }).then((cacheRes) => {
              if (gen !== state.generation || vid !== state.videoId) return;
              if (cacheRes.ok && cacheRes.translations) {
                for (const [idStr, faText] of Object.entries(cacheRes.translations)) {
                  const id = Number(idStr);
                  if (Number.isFinite(id) && typeof faText === 'string') {
                    state.translatedMap.set(id, faText);
                  }
                }
              }
              setStatus('');
              renderFrame(true);
              pumpTranslationQueue();
            });
          }
        }
      }
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'GET_STATUS') {
        sendResponse({ ok: true, status: getStatusSnapshot() });
        return true;
      }
      if (message?.type === 'START_VIDEO_TRANSLATION') {
        activateCurrentVideo().then((started) => {
          sendResponse(started ? { ok: true } : { ok: false, error: 'این صفحه ویدیوی یوتیوب نیست.' });
        });
        return true;
      }
      if (message?.type === 'START_AUDIO_MODE') {
        if (!state.videoId) {
          checkNavigation();
        }
        if (state.videoId) {
          startAudioMode();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: 'این صفحه ویدیوی یوتیوب نیست.' });
        }
        return true;
      }
      if (message?.type === 'RETRY_TRANSLATION') {
        state.hasErrorStop = false;
        state.retryAfterMs = 0;
        state.inFlightIds.clear();
        state.audioChunksInFlight.clear();
        if (!state.videoId) {
          checkNavigation();
        }
        if (state.videoId) {
          if (!state.activatedForVideo) {
            activateCurrentVideo();
          } else {
            applyOverlaySettings();
            if (state.mode === 'ai-audio') {
              setStatus('در حال تلاش مجدد برای ساخت زیرنویس از صدا...', 'info');
              pumpAudioQueue();
            } else if (state.cues.length === 0) {
              requestCaptionsForCurrentVideo();
            } else {
              setStatus('در حال تلاش مجدد برای ترجمه...', 'info');
              pumpTranslationQueue();
            }
          }
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: 'این صفحه ویدیوی یوتیوب نیست.' });
        }
        return true;
      }
      return false;
    });

    window.addEventListener(EVENT_TIMEDTEXT, onTimedTextCaptured);
    window.addEventListener(EVENT_STATUS, onCaptionStatus);
    window.addEventListener('yt-navigate-finish', checkNavigation);
    window.addEventListener('popstate', checkNavigation);

    // Fallback check for YouTube SPA transitions that skip yt-navigate-finish
    setInterval(checkNavigation, 1000);

    checkNavigation();
    startSyncLoop();
  }

  bootstrap();
})();
