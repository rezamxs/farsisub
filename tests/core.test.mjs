import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import os from 'node:os';
import { buildPackages, createFirefoxManifest } from '../scripts/package.mjs';

import {
  buildGenerationConfig,
  createGeminiTranslator,
  isTransientStatus,
  listAvailableModels,
  parseGeminiTranslationResponse,
  parseGeminiVideoSegments,
  parseTimestampToSeconds,
  sanitizeModelName,
  formatGeminiHttpError,
} from '../src/core/translator.js';
import { checkForUpdate, isNewerVersion } from '../src/core/update-check.js';

const require = createRequire(import.meta.url);
const Subtitles = require('../src/core/subtitles.js');
const Scheduler = require('../src/core/scheduler.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');

test('manifest.json is valid MV3 and references existing files', () => {
  const manifestPath = path.join(extRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
  assert.ok(fs.existsSync(path.join(extRoot, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(extRoot, manifest.action.default_popup)));

  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(extRoot, iconPath)), `Missing icon: ${iconPath}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js || []) {
      assert.ok(fs.existsSync(path.join(extRoot, jsFile)), `Missing content script: ${jsFile}`);
    }
    for (const cssFile of cs.css || []) {
      assert.ok(fs.existsSync(path.join(extRoot, cssFile)), `Missing CSS: ${cssFile}`);
    }
  }
});

test('createFirefoxManifest produces valid Firefox MV3 manifest with gecko settings', () => {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  const ffManifest = createFirefoxManifest(chromeManifest);

  assert.equal(ffManifest.manifest_version, 3);
  assert.equal(ffManifest.background.service_worker, undefined);
  assert.deepEqual(ffManifest.background.scripts, ['src/background.js']);
  assert.equal(ffManifest.background.type, 'module');
  assert.equal(ffManifest.browser_specific_settings.gecko.id, 'farsisub@rezamxs.github.io');
  assert.equal(ffManifest.browser_specific_settings.gecko.strict_min_version, '128.0');
  assert.ok(ffManifest.host_permissions.includes('https://www.youtube.com/*'));
  assert.ok(ffManifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
});

test('buildPackages writes valid Chrome .zip and Firefox .xpi archives with POSIX paths', () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'farsisub-pkg-'));
  try {
    const res = buildPackages(extRoot, tmpOut);
    assert.ok(fs.existsSync(res.chromeZipPath));
    assert.ok(fs.existsSync(res.firefoxXpiPath));
    assert.ok(res.chromeBytes > 1000);
    assert.ok(res.firefoxBytes > 1000);

    for (const archivePath of [res.chromeZipPath, res.firefoxXpiPath]) {
      const buf = fs.readFileSync(archivePath);
      assert.equal(buf.readUInt32LE(0), 0x04034b50, 'Valid ZIP local file header signature');
      assert.ok(!buf.includes(Buffer.from('src\\')), 'Must use POSIX forward slashes, not backslashes');
      assert.ok(buf.includes(Buffer.from('src/background.js')));
      assert.ok(buf.includes(Buffer.from('manifest.json')));
    }
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('popup.html contains every element id that popup.js looks up, and version tags match', () => {
  const html = fs.readFileSync(path.join(extRoot, 'src/popup.html'), 'utf8');
  const js = fs.readFileSync(path.join(extRoot, 'src/popup.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));

  const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(ids.length > 10);
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `popup.html is missing #${id}`);
  }
  assert.match(html, /<html lang="fa" dir="rtl">/);
  assert.ok(html.includes(`v${manifest.version}`), 'popup version tag must match manifest version');
});

test('parseGeminiTranslationResponse tolerates markdown code fences around JSON', () => {
  const apiJson = {
    candidates: [
      {
        content: {
          parts: [{ text: '```json\n{"translations":[{"id":3,"fa":"درود"}]}\n```' }],
        },
      },
    ],
  };
  assert.deepEqual(parseGeminiTranslationResponse(apiJson, [3]), { 3: 'درود' });
});

test('parseJson3 handles word-level ASR captions without overlap and preserves pauses', () => {
  const sampleJson3 = {
    events: [
      {
        tStartMs: 1000,
        dDurationMs: 4000,
        segs: [
          { utf8: 'Hello' },
          { utf8: ' everyone,', tOffsetMs: 300 },
          { utf8: ' welcome', tOffsetMs: 700 },
          { utf8: ' back.', tOffsetMs: 1100 },
        ],
      },
      {
        tStartMs: 2600,
        dDurationMs: 500,
        aAppend: 1,
        segs: [{ utf8: '\n' }],
      },
      {
        tStartMs: 4200,
        dDurationMs: 3000,
        segs: [
          { utf8: 'Today' },
          { utf8: ' we', tOffsetMs: 300 },
          { utf8: ' build', tOffsetMs: 600 },
          { utf8: ' an', tOffsetMs: 900 },
          { utf8: ' extension.', tOffsetMs: 1200 },
        ],
      },
    ],
  };

  const cues = Subtitles.parseJson3(sampleJson3);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello everyone, welcome back.');
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[1].text, 'Today we build an extension.');
  assert.equal(cues[1].startMs, 4200);
  assert.ok(cues[0].endMs <= cues[1].startMs, 'Cues must not overlap');
});

test('parseJson3 clamps overlapping manual cues and deduplicates repeats', () => {
  const manualJson3 = {
    events: [
      { tStartMs: 0, dDurationMs: 5000, segs: [{ utf8: 'First line\ncontinued' }] },
      { tStartMs: 500, dDurationMs: 4500, segs: [{ utf8: 'First line continued' }] },
      { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'Second &amp; final line' }] },
    ],
  };

  const cues = Subtitles.parseJson3(manualJson3);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'First line continued');
  assert.equal(cues[0].endMs, 3000);
  assert.equal(cues[1].text, 'Second & final line');
  assert.equal(cues[1].startMs, 3000);
  assert.equal(cues[1].endMs, 5000);
});

test('parseJson3 merges identical-startMs cues and keeps strict non-overlap invariant', () => {
  const json3 = {
    events: [
      { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Speaker A' }] },
      { tStartMs: 1000, dDurationMs: 2500, segs: [{ utf8: 'Speaker B' }] },
      { tStartMs: 1050, dDurationMs: 1500, segs: [{ utf8: 'Next line' }] },
    ],
  };
  const cues = Subtitles.parseJson3(json3);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Speaker A Speaker B');
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 1050);
  assert.equal(cues[1].startMs, 1050);
  assert.ok(cues[0].endMs <= cues[1].startMs);
});

test('parseXml parses YouTube XML captions and decodes HTML entities', () => {
  const xml = `
    <transcript>
      <text start="1.5" dur="2.0">It&#39;s &quot;fast&quot; &amp; clean</text>
      <text start="4.0" dur="1.5">Second line</text>
    </transcript>
  `;
  const cues = Subtitles.parseCaptions(xml);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1500);
  assert.equal(cues[0].endMs, 3500);
  assert.equal(cues[0].text, `It's "fast" & clean`);
  assert.equal(cues[1].startMs, 4000);
});

test('parseCaptions supports WebVTT and XSSI-prefixed json3 payloads', () => {
  const vtt = `WEBVTT

00:01.000 --> 00:03.500
Hello from WebVTT

00:04.000 --> 00:06.250
Second VTT line
`;
  const vttCues = Subtitles.parseCaptions(vtt);
  assert.equal(vttCues.length, 2);
  assert.equal(vttCues[0].startMs, 1000);
  assert.equal(vttCues[0].text, 'Hello from WebVTT');

  const xssiJson3 = `)]}'\n{"events":[{"tStartMs":500,"dDurationMs":1500,"segs":[{"utf8":"Hi there"}]}]}`;
  const xssiCues = Subtitles.parseCaptions(xssiJson3);
  assert.equal(xssiCues.length, 1);
  assert.equal(xssiCues[0].text, 'Hi there');
});

test('findCueAtTime finds exact second cue via binary search and returns null in gaps', () => {
  const cues = [
    { id: 0, startMs: 1000, endMs: 3000, text: 'A' },
    { id: 1, startMs: 4000, endMs: 6500, text: 'B' },
    { id: 2, startMs: 6500, endMs: 9000, text: 'C' },
  ];

  assert.equal(Subtitles.findCueAtTime(cues, 500), null);
  assert.equal(Subtitles.findCueAtTime(cues, 1000)?.id, 0);
  assert.equal(Subtitles.findCueAtTime(cues, 2999)?.id, 0);
  assert.equal(Subtitles.findCueAtTime(cues, 3000), null);
  assert.equal(Subtitles.findCueAtTime(cues, 6500)?.id, 2);
  assert.equal(Subtitles.findCueAtTime(cues, 9000), null);
});

test('scheduler chooses small urgent batch first, then larger prefetch batch with context', () => {
  const cues = Array.from({ length: 40 }, (_, i) => ({
    id: i,
    startMs: i * 2500,
    endMs: (i + 1) * 2500,
    text: `Line ${i}`,
  }));

  const translatedMap = new Map();
  const inFlightIds = new Set();

  // At t=0, urgent first batch should be small (8 cues)
  const firstPlan = Scheduler.planNextBatch({
    cues,
    translatedMap,
    inFlightIds,
    currentTimeMs: 0,
  });
  assert.ok(firstPlan);
  assert.equal(firstPlan.isUrgent, true);
  assert.equal(firstPlan.cues.length, Scheduler.FIRST_BATCH_SIZE);
  assert.equal(firstPlan.cues[0].id, 0);
  assert.equal(firstPlan.contextBefore.length, 0);

  // Mark first 8 cues translated; next prefetch batch should be larger (20 cues) with 3 context cues
  for (let i = 0; i < 8; i++) translatedMap.set(i, `خط ${i}`);
  const secondPlan = Scheduler.planNextBatch({
    cues,
    translatedMap,
    inFlightIds,
    currentTimeMs: 1000,
  });
  assert.ok(secondPlan);
  assert.equal(secondPlan.isUrgent, false);
  assert.equal(secondPlan.cues.length, Scheduler.PREFETCH_BATCH_SIZE);
  assert.equal(secondPlan.cues[0].id, 8);
  assert.equal(secondPlan.contextBefore.length, 3);
  assert.equal(secondPlan.contextBefore[0].id, 5);
  assert.equal(secondPlan.contextBefore[2].fa, 'خط 7');

  // Seeking forward to cue 32 should immediately plan urgent small batch at 32
  const seekPlan = Scheduler.planNextBatch({
    cues,
    translatedMap,
    inFlightIds,
    currentTimeMs: 32 * 2500 + 100,
  });
  assert.ok(seekPlan);
  assert.equal(seekPlan.isUrgent, true);
  assert.equal(seekPlan.cues[0].id, 32);
  assert.equal(seekPlan.cues.length, 8);
});

test('createGeminiTranslator sends x-goog-api-key header, structured schema, and maps JSON output', async () => {
  let capturedUrl = '';
  let capturedOptions = null;

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      translations: [
                        { id: 10, fa: 'سلام به همه' },
                        { id: 11, fa: 'بیایید شروع کنیم' },
                        { id: 999, fa: 'شناسه اضافی باید نادیده گرفته شود' },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const translator = createGeminiTranslator({
    apiKey: 'AIza-test-key',
    model: 'models/gemini-2.5-flash',
    fetchImpl: mockFetch,
  });

  const out = await translator.translateBatch(
    [
      { id: 10, text: 'Hello everyone' },
      { id: 11, text: "Let's get started" },
    ],
    [{ id: 9, text: 'Intro', fa: 'مقدمه' }]
  );

  assert.equal(
    capturedUrl,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
  );
  assert.equal(capturedOptions.headers['x-goog-api-key'], 'AIza-test-key');
  const sentBody = JSON.parse(capturedOptions.body);
  assert.equal(sentBody.generationConfig.responseMimeType, 'application/json');
  assert.equal(sentBody.generationConfig.responseSchema.type, 'OBJECT');
  assert.equal(sentBody.generationConfig.temperature, undefined);
  assert.deepEqual(sentBody.generationConfig.thinkingConfig, { thinkingBudget: 0 });

  assert.deepEqual(out, {
    10: 'سلام به همه',
    11: 'بیایید شروع کنیم',
  });
});

test('translator validates inputs and maps HTTP errors cleanly', () => {
  assert.throws(() => createGeminiTranslator({ apiKey: '' }), /تنظیم نشده/);
  assert.throws(() => sanitizeModelName('gemini/../../bad'), /نامعتبر/);
  assert.equal(sanitizeModelName('models/gemini-2.5-flash-lite'), 'gemini-2.5-flash-lite');
  assert.match(formatGeminiHttpError(403, '{}'), /نامعتبر/);
  assert.match(formatGeminiHttpError(429, '{}'), /Rate Limit/);
  assert.match(formatGeminiHttpError(503, '{}'), /503/);
  assert.equal(isTransientStatus(503), true);
  assert.equal(isTransientStatus(429), true);
  assert.equal(isTransientStatus(404), false);
  assert.throws(() => parseGeminiTranslationResponse({}, [0]), /خالی/);
});

test('buildGenerationConfig sets minimal/low thinking per model family without deprecated temperature', () => {
  const g38 = buildGenerationConfig('gemini-3.8-flash');
  assert.deepEqual(g38.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(g38.temperature, undefined);

  const g36 = buildGenerationConfig('gemini-3.6-flash');
  assert.deepEqual(g36.thinkingConfig, { thinkingLevel: 'minimal' });

  const g35Lite = buildGenerationConfig('gemini-3.5-flash-lite');
  assert.deepEqual(g35Lite.thinkingConfig, { thinkingLevel: 'minimal' });

  const g25 = buildGenerationConfig('gemini-2.5-flash');
  assert.deepEqual(g25.thinkingConfig, { thinkingBudget: 0 });

  const g20 = buildGenerationConfig('gemini-2.0-flash');
  assert.equal(g20.thinkingConfig, undefined);
});

test('parseGeminiTranslationResponse ignores thinking parts before JSON output', () => {
  const apiJson = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'Let me translate this carefully...' },
            { text: JSON.stringify({ translations: [{ id: 0, fa: 'سلام دنیا' }, { id: '2', fa: 'خط دوم' }] }) },
          ],
        },
      },
    ],
  };
  assert.deepEqual(parseGeminiTranslationResponse(apiJson, [0, 2]), { 0: 'سلام دنیا', 2: 'خط دوم' });
});

test('parseTimestampToSeconds handles numbers, decimals, MM:SS, and HH:MM:SS', () => {
  assert.equal(parseTimestampToSeconds(12.5), 12.5);
  assert.equal(parseTimestampToSeconds('01:15'), 75);
  assert.equal(parseTimestampToSeconds('01:02:03.5'), 3723.5);
  assert.ok(Number.isNaN(parseTimestampToSeconds(-5)));
  assert.ok(Number.isNaN(parseTimestampToSeconds('bad')));
});

test('parseGeminiVideoSegments shifts relative offsets, detects absolute offsets, and prevents overlaps', () => {
  const relJson = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                segments: [
                  { startSec: 2, endSec: 6.5, fa: 'سلام به همه' },
                  { startSec: 6, endSec: 9, fa: 'بیایید شروع کنیم' },
                ],
              }),
            },
          ],
        },
      },
    ],
  };
  const relOut = parseGeminiVideoSegments(relJson, { clipStartSec: 45, clipEndSec: 90 });
  assert.equal(relOut.length, 2);
  assert.equal(relOut[0].startMs, 47000);
  assert.equal(relOut[0].endMs, 51000); // clamped to next startMs
  assert.equal(relOut[1].startMs, 51000);
  assert.equal(relOut[1].endMs, 54000);

  // If the model ignored relative instruction and returned absolute timestamps (47s, 52s), keep them absolute
  const absJson = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                segments: [
                  { startSec: 47, endSec: 50, fa: 'بخش اول' },
                  { startSec: 52, endSec: 56, fa: 'بخش دوم' },
                ],
              }),
            },
          ],
        },
      },
    ],
  };
  const absOut = parseGeminiVideoSegments(absJson, { clipStartSec: 45, clipEndSec: 90 });
  assert.equal(absOut[0].startMs, 47000);
  assert.equal(absOut[1].startMs, 52000);

  // Late relative timestamps (43s..44.5s inside 45s..90s chunk) must stay relative (+45s -> 88s..89.5s)
  const lateRelJson = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                segments: [{ startSec: 43, endSec: 44.5, fa: 'جملهٔ آخر بازه' }],
              }),
            },
          ],
        },
      },
    ],
  };
  const lateRelOut = parseGeminiVideoSegments(lateRelJson, { clipStartSec: 45, clipEndSec: 90 });
  assert.equal(lateRelOut.length, 1);
  assert.equal(lateRelOut[0].startMs, 88000);
  assert.equal(lateRelOut[0].endMs, 89500);
});

test('transcribeVideoChunk sends YouTube fileUri with videoMetadata clipping and low fps', async () => {
  let capturedBody = null;
  const mockFetch = async (_url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      segments: [{ startSec: 1.5, endSec: 4.5, fa: 'تست صدای ویدیو' }],
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  const translator = createGeminiTranslator({
    apiKey: 'AIza-test',
    model: 'gemini-3.6-flash',
    fetchImpl: mockFetch,
  });

  const segments = await translator.transcribeVideoChunk({
    videoId: 'TeinGOyKQGQ',
    startSec: 0,
    endSec: 45,
  });

  assert.equal(
    capturedBody.contents[0].parts[0].fileData.fileUri,
    'https://www.youtube.com/watch?v=TeinGOyKQGQ'
  );
  assert.deepEqual(capturedBody.contents[0].parts[0].videoMetadata, {
    startOffset: '0s',
    endOffset: '45s',
    fps: 0.2,
  });
  assert.equal(capturedBody.generationConfig.responseMimeType, 'application/json');
  assert.equal(segments.length, 1);
  assert.equal(segments[0].startMs, 1500);
  assert.equal(segments[0].fa, 'تست صدای ویدیو');

  await assert.rejects(
    () => translator.transcribeVideoChunk({ videoId: 'bad/../../id', startSec: 0, endSec: 45 }),
    /نامعتبر/
  );
});

test('listAvailableModels filters generateContent Gemini text models and prioritizes stable Flash over preview', async () => {
  let capturedUrl = '';
  let capturedKey = '';

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedKey = options.headers['x-goog-api-key'];
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          models: [
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
            {
              name: 'models/gemini-3.1-flash-lite-image',
              displayName: 'Image Gen',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.9-flash-preview',
              displayName: 'Gemini 3.9 Flash Preview',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.1-pro-preview',
              displayName: 'Gemini 3.1 Pro',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.5-flash-lite',
              displayName: 'Gemini 3.5 Flash-Lite',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        };
      },
    };
  };

  const models = await listAvailableModels({ apiKey: 'AIza-live', fetchImpl: mockFetch });
  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');
  assert.equal(capturedKey, 'AIza-live');
  assert.deepEqual(
    models.map((m) => m.id),
    ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.9-flash-preview', 'gemini-3.1-pro-preview']
  );
});

test('update-check locks only on confirmed newer release and fails open offline', async () => {
  assert.equal(isNewerVersion('v1.3.0', '1.2.1'), true);
  assert.equal(isNewerVersion('1.2.1', '1.2.1'), false);
  assert.equal(isNewerVersion('1.2.0', '1.2.1'), false);

  const data = {};
  const storage = {
    get: async (k) => ({ [k]: data[k] }),
    set: async (obj) => Object.assign(data, obj),
  };

  let fetches = 0;
  const newerFetch = async () => {
    fetches++;
    return {
      ok: true,
      async json() {
        return {
          tag_name: 'v1.3.0',
          html_url: 'https://github.com/rezamxs/farsisub/releases/tag/v1.3.0',
          draft: false,
          prerelease: false,
        };
      },
    };
  };

  const first = await checkForUpdate({ currentVersion: '1.2.1', storage, fetchImpl: newerFetch, now: 1000 });
  assert.equal(first.updateRequired, true);
  assert.equal(first.latestVersion, '1.3.0');
  assert.equal(fetches, 1);

  // Within TTL: served from cache
  const cached = await checkForUpdate({ currentVersion: '1.2.1', storage, fetchImpl: newerFetch, now: 2000 });
  assert.equal(cached.updateRequired, true);
  assert.equal(fetches, 1);

  // After user installs v1.3.0, stale cache for 1.2.1 is ignored
  const upgraded = await checkForUpdate({
    currentVersion: '1.3.0',
    storage,
    fetchImpl: newerFetch,
    now: 2500,
  });
  assert.equal(upgraded.updateRequired, false);
  assert.equal(fetches, 2);

  // Offline check with empty cache fails open
  const freshStorage = { get: async () => ({}), set: async () => {} };
  const offline = await checkForUpdate({
    currentVersion: '1.2.1',
    storage: freshStorage,
    fetchImpl: async () => { throw new Error('offline'); },
  });
  assert.equal(offline.updateRequired, false);
  assert.equal(offline.offline, true);
});
