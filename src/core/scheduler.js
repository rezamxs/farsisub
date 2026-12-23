(function initSchedulerCore(root) {
  'use strict';

  const FIRST_BATCH_SIZE = 8;
  const PREFETCH_BATCH_SIZE = 20;
  const CONTEXT_BEFORE_COUNT = 3;
  const PREFETCH_HORIZON_MS = 90000;

  /**
   * Computes the next untranslated batch starting around currentTimeMs.
   * Uses a smaller batch when the immediate cue is missing so subtitles appear fast,
   * then uses larger batches for prefetching ahead.
   */
  function planNextBatch({
    cues,
    translatedMap,
    inFlightIds,
    currentTimeMs,
    firstBatchSize = FIRST_BATCH_SIZE,
    prefetchBatchSize = PREFETCH_BATCH_SIZE,
    contextCount = CONTEXT_BEFORE_COUNT,
    horizonMs = PREFETCH_HORIZON_MS,
  }) {
    if (!Array.isArray(cues) || cues.length === 0) return null;

    const startIdx = findAnchorIndex(cues, currentTimeMs);
    if (startIdx < 0) return null;

    const horizonEndMs = Math.max(0, currentTimeMs) + horizonMs;

    // Find first cue within horizon that is neither translated nor in-flight
    let firstMissingIdx = -1;
    for (let i = startIdx; i < cues.length; i++) {
      if (i > startIdx && cues[i].startMs > horizonEndMs) break;
      const id = cues[i].id;
      if (!translatedMap.has(id) && !inFlightIds.has(id)) {
        firstMissingIdx = i;
        break;
      }
    }

    if (firstMissingIdx === -1) return null;

    // If the missing cue is right at playback time (within 8 seconds), prioritize a small fast batch
    const isUrgent = cues[firstMissingIdx].startMs <= Math.max(0, currentTimeMs) + 8000;
    const targetSize = isUrgent ? firstBatchSize : prefetchBatchSize;

    const batch = [];
    for (let i = firstMissingIdx; i < cues.length && batch.length < targetSize; i++) {
      const cue = cues[i];
      if (translatedMap.has(cue.id) || inFlightIds.has(cue.id)) {
        if (batch.length > 0) break;
        continue;
      }
      batch.push({ id: cue.id, text: cue.text });
    }

    if (batch.length === 0) return null;

    const ctxStart = Math.max(0, firstMissingIdx - contextCount);
    const contextBefore = [];
    for (let i = ctxStart; i < firstMissingIdx; i++) {
      contextBefore.push({
        id: cues[i].id,
        text: cues[i].text,
        fa: translatedMap.get(cues[i].id) || '',
      });
    }

    return {
      isUrgent,
      startIndex: firstMissingIdx,
      cues: batch,
      contextBefore,
    };
  }

  function findAnchorIndex(cues, timeMs) {
    const safeTime = Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;
    let lo = 0;
    let hi = cues.length - 1;
    let ans = cues.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].endMs > safeTime) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return ans < cues.length ? ans : -1;
  }

  const api = {
    FIRST_BATCH_SIZE,
    PREFETCH_BATCH_SIZE,
    CONTEXT_BEFORE_COUNT,
    PREFETCH_HORIZON_MS,
    planNextBatch,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.YTFaScheduler = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
