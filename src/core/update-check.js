export const UPDATE_CACHE_KEY = 'update_check_v1';
export const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000;
export const LATEST_RELEASE_API = 'https://api.github.com/repos/rezamxs/farsisub/releases/latest';
export const LATEST_RELEASE_PAGE = 'https://github.com/rezamxs/farsisub/releases/latest';

export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(String(value || '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isNewerVersion(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

let inFlight = null;

export async function checkForUpdate({
  currentVersion,
  storage = globalThis.chrome?.storage?.local,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  force = false,
} = {}) {
  const version = String(currentVersion || '').trim();
  if (!parseVersion(version) || !storage?.get || typeof fetchImpl !== 'function') {
    return { updateRequired: false, currentVersion: version || '0.0.0', latestVersion: null, releaseUrl: LATEST_RELEASE_PAGE };
  }

  let cached = null;
  try {
    const stored = await storage.get(UPDATE_CACHE_KEY);
    const raw = stored?.[UPDATE_CACHE_KEY];
    if (raw && typeof raw === 'object' && raw.currentVersion === version) {
      cached = raw;
    }
  } catch {
    // Ignore storage read errors and fall through to network check.
  }

  if (!force && cached && Number.isFinite(cached.checkedAt) && now - cached.checkedAt < UPDATE_CHECK_TTL_MS) {
    return {
      updateRequired: Boolean(cached.updateRequired && isNewerVersion(cached.latestVersion, version)),
      currentVersion: version,
      latestVersion: cached.latestVersion || null,
      releaseUrl: cached.releaseUrl || LATEST_RELEASE_PAGE,
      checkedAt: cached.checkedAt,
    };
  }

  if (inFlight && !force) return inFlight;

  const task = (async () => {
    try {
      const res = await fetchImpl(LATEST_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Update check HTTP ${res.status}`);
      const data = await res.json();
      const latestVersion = typeof data?.tag_name === 'string' ? data.tag_name.replace(/^v/i, '').trim() : '';
      if (!parseVersion(latestVersion)) throw new Error('Invalid release version');
      const releaseUrl =
        typeof data?.html_url === 'string' && data.html_url.startsWith('https://github.com/rezamxs/farsisub/releases/')
          ? data.html_url
          : LATEST_RELEASE_PAGE;
      const updateRequired = !data?.draft && !data?.prerelease && isNewerVersion(latestVersion, version);
      const record = {
        checkedAt: now,
        currentVersion: version,
        latestVersion,
        releaseUrl,
        updateRequired,
      };
      await storage.set?.({ [UPDATE_CACHE_KEY]: record }).catch?.(() => {});
      return record;
    } catch {
      // Fail open on network/rate-limit errors, unless a newer release was already confirmed for this version.
      if (cached && cached.updateRequired && isNewerVersion(cached.latestVersion, version)) {
        return {
          updateRequired: true,
          currentVersion: version,
          latestVersion: cached.latestVersion,
          releaseUrl: cached.releaseUrl || LATEST_RELEASE_PAGE,
          checkedAt: cached.checkedAt,
          offline: true,
        };
      }
      return {
        updateRequired: false,
        currentVersion: version,
        latestVersion: null,
        releaseUrl: LATEST_RELEASE_PAGE,
        offline: true,
      };
    }
  })().finally(() => {
    inFlight = null;
  });

  if (!force) inFlight = task;
  return task;
}
