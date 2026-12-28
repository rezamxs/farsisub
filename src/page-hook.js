(function installYouTubeCaptionHook() {
  'use strict';

  if (window.__YT_FA_SUB_HOOK_INSTALLED__) return;
  window.__YT_FA_SUB_HOOK_INSTALLED__ = true;

  const EVENT_TIMEDTEXT = 'yt-fa-sub:timedtext';
  const EVENT_STATUS = 'yt-fa-sub:caption-status';
  const EVENT_REQUEST = 'yt-fa-sub:request-captions';

  // Serialize CustomEvent payloads as JSON strings so Firefox Xray wrappers never block cross-world access
  function emitEvent(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail) }));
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

  // Keep the latest intercepted English caption body per videoId (capped to 10 videos)
  const interceptedCache = new Map();
  let activeRequestedVideoId = null;
  const originalFetch = window.fetch.bind(window);

  function getCurrentUrlVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') return url.searchParams.get('v') || null;
      if (url.pathname.startsWith('/shorts/')) return url.pathname.split('/')[2] || null;
      return null;
    } catch {
      return null;
    }
  }

  function isRequestStillCurrent(videoId) {
    return activeRequestedVideoId === videoId && getCurrentUrlVideoId() === videoId;
  }

  function isEnglishLang(lang) {
    if (!lang) return false;
    const lower = String(lang).toLowerCase();
    return lower === 'en' || lower.startsWith('en-');
  }

  function parseTimedTextUrl(rawUrl) {
    try {
      const url = new URL(rawUrl, window.location.origin);
      if (!url.pathname.includes('/api/timedtext')) return null;
      const videoId = url.searchParams.get('v') || '';
      const lang = url.searchParams.get('lang') || '';
      const tlang = url.searchParams.get('tlang') || '';
      const kind = url.searchParams.get('kind') || '';
      return { url: url.toString(), videoId, lang, tlang, kind };
    } catch {
      return null;
    }
  }

  // Avoid infinite recursion when we re-fetch a signed URL without tlang
  const refetchedVideos = new Set();

  function storeAndEmit(info, body) {
    if (!info || !info.videoId || !body || !body.trim()) return;
    if (!isEnglishLang(info.lang)) return;

    // If YouTube requested an auto-translated caption (tlang != en), reuse its signed URL (with PO token!) without tlang
    if (info.tlang && !isEnglishLang(info.tlang)) {
      if (!interceptedCache.has(info.videoId) && info.url && !refetchedVideos.has(info.videoId)) {
        refetchedVideos.add(info.videoId);
        try {
          const cleanUrl = new URL(info.url);
          cleanUrl.searchParams.delete('tlang');
          cleanUrl.searchParams.set('fmt', 'json3');
          originalFetch(cleanUrl.toString(), { credentials: 'include' })
            .then((r) => (r.ok ? r.text() : ''))
            .then((cleanBody) => {
              if (cleanBody && cleanBody.trim()) {
                storeAndEmit({ ...info, tlang: '' }, cleanBody);
              }
            })
            .catch((err) => {
              console.warn('[FarsiSub] Failed to refetch unsigned English track:', err);
            })
            .finally(() => {
              setTimeout(() => refetchedVideos.delete(info.videoId), 5000);
            });
        } catch {
          refetchedVideos.delete(info.videoId);
        }
      }
      return;
    }

    const record = {
      videoId: info.videoId,
      lang: info.lang,
      kind: info.kind || 'manual',
      body,
    };

    const existing = interceptedCache.get(info.videoId);
    // Prefer manual track over auto-generated if we already captured manual
    if (existing && existing.kind !== 'asr' && record.kind === 'asr') {
      return;
    }

    interceptedCache.set(info.videoId, record);
    if (interceptedCache.size > 10) {
      const oldestKey = interceptedCache.keys().next().value;
      interceptedCache.delete(oldestKey);
    }

    emitEvent(EVENT_TIMEDTEXT, record);
  }

  // Intercept window.fetch for /api/timedtext responses
  window.fetch = async function patchedFetch(input, init) {
    const response = await originalFetch(input, init);
    try {
      const reqUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input?.url;
      const info = parseTimedTextUrl(reqUrl);
      if (info && response && response.ok) {
        response
          .clone()
          .text()
          .then((body) => storeAndEmit(info, body))
          .catch(() => {});
      }
    } catch {
      // Never interfere with YouTube's own requests
    }
    return response;
  };

  // Intercept XMLHttpRequest for /api/timedtext responses
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedOpen(method, url) {
    try {
      this.__ytFaTimedTextInfo = parseTimedTextUrl(url);
    } catch {
      this.__ytFaTimedTextInfo = null;
    }
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function patchedSend() {
    if (this.__ytFaTimedTextInfo) {
      const info = this.__ytFaTimedTextInfo;
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
              storeAndEmit(info, this.responseText);
            }
          } catch {
            // Ignore non-text XHR responses
          }
        },
        { once: true }
      );
    }
    return origSend.apply(this, arguments);
  };

  function getPlayerResponse(videoId) {
    const player = document.getElementById('movie_player');
    if (player && typeof player.getPlayerResponse === 'function') {
      try {
        const pr = player.getPlayerResponse();
        if (pr?.videoDetails?.videoId === videoId) {
          return pr;
        }
      } catch {
        // Fallback below
      }
    }

    const flexy = document.querySelector('ytd-watch-flexy');
    const flexyPr = flexy?.playerData || flexy?.data?.playerResponse;
    if (flexyPr?.videoDetails?.videoId === videoId) {
      return flexyPr;
    }

    const initial = window.ytInitialPlayerResponse;
    if (initial?.videoDetails?.videoId === videoId) {
      return initial;
    }
    return null;
  }

  function pickBestEnglishTrack(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const english = tracks.filter((t) => isEnglishLang(t?.languageCode));
    if (english.length === 0) return null;
    return english.find((t) => t.kind !== 'asr') || english[0];
  }

  function buildJson3Url(baseUrl) {
    const url = new URL(baseUrl, window.location.origin);
    url.searchParams.set('fmt', 'json3');
    return url.toString();
  }

  function selectTrackOnPlayer(player, track) {
    if (!player || typeof player.setOption !== 'function') return;
    let targetTrack = {
      languageCode: track.languageCode,
      vssId: track.vssId,
      translationLanguage: null,
    };
    try {
      if (typeof player.getOption === 'function') {
        const tracklist = player.getOption('captions', 'tracklist');
        if (Array.isArray(tracklist) && tracklist.length > 0) {
          const matched =
            tracklist.find((t) => t?.vssId === track.vssId) ||
            tracklist.find((t) => isEnglishLang(t?.languageCode) && t?.kind !== 'asr') ||
            tracklist.find((t) => isEnglishLang(t?.languageCode));
          if (matched) {
            targetTrack = { ...matched, translationLanguage: null };
          }
        }
      }
    } catch {
      // Use fallback targetTrack
    }

    try {
      player.setOption('captions', 'track', targetTrack);
    } catch {
      // Ignore
    }
  }

  function nudgePlayerToFetchEnglish(track, videoId) {
    if (!isRequestStillCurrent(videoId)) return;
    const player = document.getElementById('movie_player');
    if (!player) return;

    try {
      if (typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }
      selectTrackOnPlayer(player, track);
    } catch {
      // Best-effort nudge
    }

    // Force YouTube's player to issue a fresh signed /api/timedtext request (handles both CC off and already-on states)
    try {
      const ccBtn = document.querySelector('.ytp-subtitles-button');
      if (ccBtn) {
        const isPressed = ccBtn.getAttribute('aria-pressed') === 'true';
        if (isPressed) {
          ccBtn.click();
          setTimeout(() => {
            if (!isRequestStillCurrent(videoId)) return;
            try {
              ccBtn.click();
              setTimeout(() => {
                if (isRequestStillCurrent(videoId)) selectTrackOnPlayer(player, track);
              }, 200);
            } catch {
              // Ignore
            }
          }, 220);
        } else {
          ccBtn.click();
          setTimeout(() => {
            if (isRequestStillCurrent(videoId)) selectTrackOnPlayer(player, track);
          }, 250);
        }
      }
    } catch {
      // Ignore
    }
  }

  async function handleCaptionRequest(videoId) {
    if (!videoId) return;
    activeRequestedVideoId = videoId;

    const cached = interceptedCache.get(videoId);
    if (cached) {
      emitEvent(EVENT_TIMEDTEXT, cached);
      return;
    }

    // Wait briefly if playerResponse is still hydrating after SPA navigation
    let playerResponse = getPlayerResponse(videoId);
    for (let attempt = 0; !playerResponse && attempt < 10; attempt++) {
      await new Promise((r) => setTimeout(r, 250));
      if (!isRequestStillCurrent(videoId)) return;
      playerResponse = getPlayerResponse(videoId);
    }

    if (!isRequestStillCurrent(videoId)) return;

    const cachedAfterWait = interceptedCache.get(videoId);
    if (cachedAfterWait) {
      emitEvent(EVENT_TIMEDTEXT, cachedAfterWait);
      return;
    }

    if (!playerResponse) {
      emitEvent(EVENT_STATUS, { videoId, status: 'player-unavailable' });
      return;
    }

    const tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const track = pickBestEnglishTrack(tracks);

    if (!track || !track.baseUrl) {
      emitEvent(EVENT_STATUS, { videoId, status: 'no-english-captions' });
      return;
    }

    // Attempt 1: direct fetch in page context (fast, works when PO token isn't enforced)
    try {
      const json3Url = buildJson3Url(track.baseUrl);
      const res = await originalFetch(json3Url, { credentials: 'include' });
      if (res.ok) {
        const body = await res.text();
        if (body && body.trim().length > 0) {
          storeAndEmit(
            {
              videoId,
              lang: track.languageCode,
              kind: track.kind || 'manual',
              tlang: '',
            },
            body
          );
          return;
        }
      }
    } catch {
      // Fall through to player nudge
    }

    // Wait briefly if an ad is playing so we don't prematurely fail caption capture
    const playerEl = document.getElementById('movie_player');
    if (playerEl?.classList?.contains('ad-showing')) {
      for (let i = 0; i < 40 && playerEl.classList.contains('ad-showing'); i++) {
        await new Promise((r) => setTimeout(r, 500));
        if (!isRequestStillCurrent(videoId)) return;
        if (interceptedCache.has(videoId)) return;
      }
    }

    if (!isRequestStillCurrent(videoId)) return;

    // Attempt 2: ask YouTube's own player to load the English track so it attaches its signed PO token
    nudgePlayerToFetchEnglish(track, videoId);

    // Wait up to 4.5 seconds for the fetch/XHR hook to capture the player's request
    for (let i = 0; i < 18; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (!isRequestStillCurrent(videoId)) return;
      if (interceptedCache.has(videoId)) {
        return;
      }
    }

    if (!isRequestStillCurrent(videoId)) return;
    emitEvent(EVENT_STATUS, { videoId, status: 'fetch-failed' });
  }

  window.addEventListener(EVENT_REQUEST, (event) => {
    const detail = readEventDetail(event);
    const videoId = detail?.videoId;
    if (videoId) {
      handleCaptionRequest(videoId).catch(() => {});
    }
  });
})();
