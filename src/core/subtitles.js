(function initSubtitlesCore(root) {
  'use strict';

  const MAX_CUE_DURATION_MS = 3800;
  const MAX_CUE_WORDS = 12;
  const MAX_CUE_CHARS = 84;
  const PAUSE_SPLIT_MS = 650;
  const MIN_CUE_DURATION_MS = 350;

  function decodeHtmlEntities(text) {
    if (!text) return '';
    return text
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ');
  }

  function cleanText(text) {
    if (!text) return '';
    return decodeHtmlEntities(String(text))
      .replace(/<[^>]+>/g, ' ')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function hasWordLevelTiming(events) {
    for (const ev of events) {
      if (!ev || !Array.isArray(ev.segs) || ev.segs.length < 2) continue;
      if (ev.segs.some((seg) => seg && typeof seg.tOffsetMs === 'number' && seg.tOffsetMs > 0)) {
        return true;
      }
    }
    return false;
  }

  function extractWordsFromJson3(events) {
    const words = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;

      const evStart = ev.tStartMs;
      const evDuration = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs : 2500;
      const evEnd = evStart + evDuration;

      for (let j = 0; j < ev.segs.length; j++) {
        const seg = ev.segs[j];
        if (!seg || typeof seg.utf8 !== 'string') continue;
        const text = cleanText(seg.utf8);
        if (!text) continue;

        const offset = typeof seg.tOffsetMs === 'number' ? seg.tOffsetMs : 0;
        const startMs = Math.max(0, evStart + offset);
        words.push({ text, startMs, evEnd });
      }
    }

    words.sort((a, b) => a.startMs - b.startMs);

    for (let i = 0; i < words.length; i++) {
      const next = words[i + 1];
      const fallbackEnd = Math.max(words[i].startMs + 450, Math.min(words[i].evEnd, words[i].startMs + 2500));
      words[i].endMs = next ? Math.max(words[i].startMs + 120, Math.min(fallbackEnd, next.startMs)) : fallbackEnd;
      delete words[i].evEnd;
    }

    return words;
  }

  function groupWordsIntoCues(words) {
    const cues = [];
    let bucket = [];
    let charCount = 0;

    function flush() {
      if (bucket.length === 0) return;
      const text = bucket
        .map((w) => w.text)
        .join(' ')
        .replace(/\s+([,.;:!?])/g, '$1')
        .replace(/\s+('(?:s|t|re|ve|ll|d|m)\b)/gi, '$1')
        .trim();
      if (text) {
        const startMs = bucket[0].startMs;
        const endMs = Math.max(startMs + MIN_CUE_DURATION_MS, bucket[bucket.length - 1].endMs);
        cues.push({ id: cues.length, startMs, endMs, text });
      }
      bucket = [];
      charCount = 0;
    }

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      if (bucket.length > 0) {
        const prev = bucket[bucket.length - 1];
        const first = bucket[0];
        const gap = word.startMs - prev.endMs;
        const projectedDuration = word.endMs - first.startMs;
        const prevEndsSentence = /[.!?]["']?$/.test(prev.text);
        const prevEndsClause = /[,;:]["']?$/.test(prev.text);

        const shouldBreak =
          gap >= PAUSE_SPLIT_MS ||
          prevEndsSentence ||
          (prevEndsClause && bucket.length >= 6) ||
          bucket.length >= MAX_CUE_WORDS ||
          charCount + word.text.length + 1 > MAX_CUE_CHARS ||
          projectedDuration > MAX_CUE_DURATION_MS;

        if (shouldBreak) {
          flush();
        }
      }

      bucket.push(word);
      charCount += word.text.length + 1;
    }

    flush();
    return normalizeCueTiming(cues);
  }

  function normalizeCueTiming(rawCues) {
    const valid = rawCues
      .filter((c) => c && c.text && Number.isFinite(c.startMs))
      .sort((a, b) => a.startMs - b.startMs);

    const out = [];
    for (let i = 0; i < valid.length; i++) {
      const curr = valid[i];
      const text = cleanText(curr.text);
      if (!text) continue;

      const startMs = Math.max(0, Math.round(curr.startMs));
      let endMs = Number.isFinite(curr.endMs) && curr.endMs > startMs
        ? Math.round(curr.endMs)
        : startMs + 2500;

      // Merge cues that share the exact same startMs (or collide within <100ms) so binary search stays non-overlapping
      const prev = out[out.length - 1];
      if (prev && startMs === prev.startMs) {
        if (prev.text !== text && !prev.text.includes(text)) {
          prev.text = `${prev.text} ${text}`.trim();
        }
        prev.endMs = Math.max(prev.endMs, endMs);
        continue;
      }

      // Prevent consecutive duplicate cues emitted by rolling caption updates
      if (prev && prev.text === text && startMs - prev.startMs < 1500) {
        prev.endMs = Math.max(prev.endMs, endMs);
        continue;
      }

      out.push({ id: out.length, startMs, endMs, text });
    }

    for (let i = 0; i < out.length - 1; i++) {
      const nextStart = out[i + 1].startMs;
      if (out[i].endMs > nextStart) {
        out[i].endMs = nextStart;
      }
    }

    return out;
  }

  function parseJson3(jsonOrText) {
    const data = typeof jsonOrText === 'string' ? JSON.parse(jsonOrText) : jsonOrText;
    if (!data || !Array.isArray(data.events)) return [];

    if (hasWordLevelTiming(data.events)) {
      const words = extractWordsFromJson3(data.events);
      return groupWordsIntoCues(words);
    }

    const rawCues = [];
    for (const ev of data.events) {
      if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
      const text = cleanText(ev.segs.map((s) => (s && s.utf8 ? s.utf8 : '')).join(''));
      if (!text) continue;
      const duration = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs : 2500;
      rawCues.push({
        startMs: ev.tStartMs,
        endMs: ev.tStartMs + duration,
        text,
      });
    }

    return normalizeCueTiming(rawCues);
  }

  function parseXml(xmlText) {
    if (!xmlText || typeof xmlText !== 'string') return [];
    const rawCues = [];

    // Format 1: <text start="1.23" dur="2.45">Hello</text>
    const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let match;
    while ((match = textTagRe.exec(xmlText)) !== null) {
      const attrs = match[1];
      const startMatch = /\bstart="([\d.]+)"/i.exec(attrs);
      const durMatch = /\bdur="([\d.]+)"/i.exec(attrs);
      if (!startMatch) continue;

      const startMs = Math.round(parseFloat(startMatch[1]) * 1000);
      const durMs = durMatch ? Math.round(parseFloat(durMatch[1]) * 1000) : 2500;
      const text = cleanText(match[2]);
      if (text) {
        rawCues.push({ startMs, endMs: startMs + durMs, text });
      }
    }

    if (rawCues.length > 0) {
      return normalizeCueTiming(rawCues);
    }

    // Format 2: srv3 <p t="1230" d="2450">...</p>
    const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    while ((match = pTagRe.exec(xmlText)) !== null) {
      const attrs = match[1];
      const tMatch = /\bt="(\d+)"/i.exec(attrs);
      const dMatch = /\bd="(\d+)"/i.exec(attrs);
      if (!tMatch) continue;

      const startMs = parseInt(tMatch[1], 10);
      const durMs = dMatch ? parseInt(dMatch[1], 10) : 2500;
      const text = cleanText(match[2]);
      if (text) {
        rawCues.push({ startMs, endMs: startMs + durMs, text });
      }
    }

    return normalizeCueTiming(rawCues);
  }

  function parseVttTimestamp(ts) {
    const parts = ts.trim().split(':');
    if (parts.length < 2 || parts.length > 3) return NaN;
    const secPart = parts[parts.length - 1].replace(',', '.');
    const sec = parseFloat(secPart);
    const min = parseInt(parts[parts.length - 2], 10);
    const hr = parts.length === 3 ? parseInt(parts[0], 10) : 0;
    if (!Number.isFinite(sec) || !Number.isFinite(min) || !Number.isFinite(hr)) return NaN;
    return Math.round((hr * 3600 + min * 60 + sec) * 1000);
  }

  function parseVtt(vttText) {
    if (!vttText || typeof vttText !== 'string') return [];
    const lines = vttText.replace(/\r\n/g, '\n').split('\n');
    const rawCues = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const arrowIdx = line.indexOf('-->');
      if (arrowIdx === -1) continue;

      const startStr = line.slice(0, arrowIdx).trim();
      const endStr = line.slice(arrowIdx + 3).trim().split(/\s+/)[0];
      const startMs = parseVttTimestamp(startStr);
      const endMs = parseVttTimestamp(endStr);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

      const textLines = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i]);
        i++;
      }
      const text = cleanText(textLines.join(' '));
      if (text) {
        rawCues.push({ startMs, endMs, text });
      }
    }

    return normalizeCueTiming(rawCues);
  }

  function parseCaptions(body) {
    if (!body) return [];
    if (typeof body === 'object') {
      return parseJson3(body);
    }
    const trimmed = String(body)
      .trim()
      .replace(/^\)\]\}'\s*/, '');
    if (!trimmed) return [];
    if (trimmed.startsWith('{')) {
      try {
        return parseJson3(trimmed);
      } catch {
        return [];
      }
    }
    if (trimmed.startsWith('<')) {
      return parseXml(trimmed);
    }
    if (trimmed.startsWith('WEBVTT') || trimmed.includes('-->')) {
      return parseVtt(trimmed);
    }
    return [];
  }

  function findCueAtTime(cues, timeMs) {
    if (!Array.isArray(cues) || cues.length === 0 || !Number.isFinite(timeMs)) return null;
    let lo = 0;
    let hi = cues.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cue = cues[mid];
      if (timeMs < cue.startMs) {
        hi = mid - 1;
      } else if (timeMs >= cue.endMs) {
        lo = mid + 1;
      } else {
        return cue;
      }
    }
    return null;
  }

  function findNextCueIndex(cues, timeMs) {
    if (!Array.isArray(cues) || cues.length === 0) return -1;
    let lo = 0;
    let hi = cues.length - 1;
    let ans = cues.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].endMs > timeMs) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return ans < cues.length ? ans : -1;
  }

  function selectBestEnglishTrack(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const isEnglish = (t) =>
      t &&
      typeof t.languageCode === 'string' &&
      (t.languageCode === 'en' || t.languageCode.toLowerCase().startsWith('en-'));

    const englishTracks = tracks.filter(isEnglish);
    if (englishTracks.length === 0) return null;

    // Prefer manual English captions over auto-generated (asr)
    const manual = englishTracks.find((t) => t.kind !== 'asr');
    return manual || englishTracks[0];
  }

  const api = {
    cleanText,
    decodeHtmlEntities,
    parseJson3,
    parseXml,
    parseVtt,
    parseCaptions,
    findCueAtTime,
    findNextCueIndex,
    selectBestEnglishTrack,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.YTFaSubtitles = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
