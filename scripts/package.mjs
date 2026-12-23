import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(EXT_ROOT, 'dist');

const FIREFOX_GECKO_ID = 'farsisub@rezamxs.github.io';
const FIREFOX_MIN_VERSION = '128.0';

export function createFirefoxManifest(chromeManifest) {
  const manifest = structuredClone(chromeManifest);

  manifest.background = {
    scripts: [chromeManifest.background.service_worker],
    type: chromeManifest.background.type || 'module',
  };

  const hostSet = new Set(manifest.host_permissions || []);
  hostSet.add('https://www.youtube.com/*');
  hostSet.add('https://m.youtube.com/*');
  manifest.host_permissions = [...hostSet];

  manifest.browser_specific_settings = {
    gecko: {
      id: FIREFOX_GECKO_ID,
      strict_min_version: FIREFOX_MIN_VERSION,
    },
  };

  return manifest;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal pure-Node ZIP writer using POSIX forward slashes so Firefox (.xpi) and Chrome (.zip)
 * work across Windows, macOS, and Linux without external zip binaries.
 */
export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for deterministic builds
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const { name, data } of entries) {
    const normalizedName = name.replace(/\\/g, '/');
    const nameBuf = Buffer.from(normalizedName, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressed.length < rawBuf.length;
    const body = useDeflate ? compressed : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectRuntimeFiles(rootDir) {
  const dirs = ['icons', 'src'];
  const entries = [];

  function walk(dir) {
    const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        entries.push({ name: rel, data: fs.readFileSync(fullPath) });
      }
    }
  }

  for (const sub of dirs) {
    walk(path.join(rootDir, sub));
  }
  return entries;
}

export function buildPackages(rootDir = EXT_ROOT, outDir = DIST_DIR) {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const firefoxManifest = createFirefoxManifest(chromeManifest);
  const version = chromeManifest.version;
  const runtimeFiles = collectRuntimeFiles(rootDir);

  fs.mkdirSync(outDir, { recursive: true });

  const chromeZipPath = path.join(outDir, `farsisub-v${version}-chrome.zip`);
  const firefoxXpiPath = path.join(outDir, `farsisub-v${version}-firefox.xpi`);

  const chromeZip = createZipBuffer([
    { name: 'manifest.json', data: Buffer.from(`${JSON.stringify(chromeManifest, null, 2)}\n`, 'utf8') },
    ...runtimeFiles,
  ]);
  const firefoxXpi = createZipBuffer([
    { name: 'manifest.json', data: Buffer.from(`${JSON.stringify(firefoxManifest, null, 2)}\n`, 'utf8') },
    ...runtimeFiles,
  ]);

  fs.writeFileSync(chromeZipPath, chromeZip);
  fs.writeFileSync(firefoxXpiPath, firefoxXpi);

  return {
    version,
    chromeZipPath,
    firefoxXpiPath,
    chromeBytes: chromeZip.length,
    firefoxBytes: firefoxXpi.length,
    firefoxManifest,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = buildPackages();
  console.log(`Built Chrome package:  ${res.chromeZipPath} (${res.chromeBytes} bytes)`);
  console.log(`Built Firefox package: ${res.firefoxXpiPath} (${res.firefoxBytes} bytes)`);
}
