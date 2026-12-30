/**
 * Pure Node 24 ESM verifier and SHA-256 manifest tool for BitChord Stability
 * release/validation installers matching `desktop/electron-builder.stability.yml`.
 *
 * Zero external dependencies (`node:fs`, `node:path`, `node:crypto`, `node:url`).
 * Fails closed on missing slots, duplicates, empty files, symlinks, directories,
 * unexpected extra files, invalid versions, cross-target version drift, and
 * malformed/tampered checksum manifests.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SLOT_SPECS = Object.freeze({
  win: Object.freeze([
    Object.freeze({ id: 'win-x64', pattern: /^BitChord-Stability-(.+)-win-x64\.exe$/ }),
  ]),
  linux: Object.freeze([
    Object.freeze({ id: 'linux-amd64', pattern: /^BitChord-Stability-(.+)-linux-amd64\.deb$/ }),
    Object.freeze({ id: 'linux-x86_64', pattern: /^BitChord-Stability-(.+)-linux-x86_64\.AppImage$/ }),
  ]),
  mac: Object.freeze([
    Object.freeze({ id: 'mac-arm64', pattern: /^BitChord-Stability-(.+)-mac-arm64\.dmg$/ }),
    Object.freeze({ id: 'mac-x64', pattern: /^BitChord-Stability-(.+)-mac-x64\.dmg$/ }),
  ]),
});

const VERSION_PATTERN =
  /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?$/;

function isValidSemverVersion(version) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) return false;
  const dash = version.indexOf('-');
  if (dash < 0) return true;
  // Also reject leading-hyphen prerelease identifiers (e.g. `1.12.0--1`).
  return !version
    .slice(dash + 1)
    .split('.')
    .some((id) => id.startsWith('-'));
}

/**
 * Validates that [version] is a strict SemVer 2.0 version (without build
 * metadata, leading `v`, or leading-hyphen prerelease identifiers). Optionally
 * requires a prerelease identifier.
 */
export function validateSemverVersion(version, { requirePrerelease = false } = {}) {
  if (!isValidSemverVersion(version)) {
    throw new Error(`Invalid SemVer version "${String(version)}".`);
  }
  if (requirePrerelease && !version.includes('-')) {
    throw new Error(`Version "${version}" must include a prerelease identifier.`);
  }
  return version;
}
const MANIFEST_LINE_PATTERN = /^([0-9a-f]{64})  ([^/\r\n\\]+)$/;
const BUILDER_EXTRA_FILE_PATTERNS = [
  /\.blockmap$/i,
  /^latest(?:-[a-z0-9-]+)?\.yml$/i,
  /^builder-debug\.yml$/i,
  /^builder-effective-config\.yaml$/i,
];
const BUILDER_EXTRA_DIR_PATTERNS = [
  /-unpacked$/,
  /^mac(?:-(?:arm64|x64))?$/,
];

const HASH_CHUNK_BYTES = 1024 * 1024;

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function slotsForTarget(target) {
  if (target === 'all') return [...SLOT_SPECS.win, ...SLOT_SPECS.linux, ...SLOT_SPECS.mac];
  if (target === 'win' || target === 'linux' || target === 'mac') return [...SLOT_SPECS[target]];
  throw new Error(`Invalid --target value "${target}" (expected all, win, linux, or mac).`);
}

function isAllowedBuilderExtraFile(name) {
  return BUILDER_EXTRA_FILE_PATTERNS.some((pattern) => pattern.test(name));
}

function isAllowedBuilderExtraDir(name, target) {
  // Electron Builder converts the PNG icon in a platform-specific cache.
  if (target === 'win' && name === '.icon-ico') return true;
  if (target === 'mac' && name === '.icon-icns') return true;
  return BUILDER_EXTRA_DIR_PATTERNS.some((pattern) => pattern.test(name));
}

function sha256FileHex(filePath) {
  const hash = createHash('sha256');
  const fd = openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function matchSlot(name, slots) {
  for (const slot of slots) {
    const match = slot.pattern.exec(name);
    if (match) return { slot, version: match[1] };
  }
  return null;
}

/**
 * Verifies the installer files inside [dir] for [target].
 * Throws an Error describing all discovered problems.
 */
export function verifyArtifacts({
  dir,
  target = 'all',
  expectedVersion = undefined,
  allowBuilderExtras = false,
}) {
  if (!dir || typeof dir !== 'string') {
    throw new Error('Missing required --dir <path>.');
  }
  const slots = slotsForTarget(target);
  if (expectedVersion !== undefined && !isValidSemverVersion(expectedVersion)) {
    throw new Error(`Invalid --expected-version "${expectedVersion}".`);
  }

  const rootStat = lstatSync(dir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Artifact directory is not a regular directory: ${dir}`);
  }

  const allowExtras = allowBuilderExtras && target !== 'all';
  const entries = readdirSync(dir).sort(asciiCompare);
  const matched = new Map();
  const errors = [];

  for (const name of entries) {
    const fullPath = join(dir, name);
    const stat = lstatSync(fullPath);

    if (stat.isSymbolicLink()) {
      errors.push(`Refusing symlink entry: ${name}`);
      continue;
    }
    if (stat.isDirectory()) {
      if (allowExtras && isAllowedBuilderExtraDir(name, target)) continue;
      errors.push(`Unexpected directory entry: ${name}`);
      continue;
    }
    if (!stat.isFile()) {
      errors.push(`Unexpected non-regular file entry: ${name}`);
      continue;
    }

    const slotMatch = matchSlot(name, slots);
    if (!slotMatch) {
      if (allowExtras && isAllowedBuilderExtraFile(name)) continue;
      errors.push(`Unexpected file entry: ${name}`);
      continue;
    }

    const { slot, version } = slotMatch;
    if (!isValidSemverVersion(version)) {
      errors.push(`Invalid version "${version}" in filename: ${name}`);
      continue;
    }
    if (stat.size <= 0) {
      errors.push(`Empty installer file (${stat.size} bytes): ${name}`);
      continue;
    }
    if (matched.has(slot.id)) {
      errors.push(`Duplicate artifact for slot "${slot.id}": ${matched.get(slot.id).name} and ${name}`);
      continue;
    }

    matched.set(slot.id, {
      slot: slot.id,
      name,
      path: fullPath,
      size: stat.size,
      version,
    });
  }

  const missingSlots = slots.filter((slot) => !matched.has(slot.id)).map((slot) => slot.id);
  if (missingSlots.length > 0) {
    errors.push(`Missing required artifact slot(s): ${missingSlots.join(', ')}`);
  }

  const files = [...matched.values()].sort((a, b) => asciiCompare(a.name, b.name));
  const versions = [...new Set(files.map((file) => file.version))].sort(asciiCompare);
  if (versions.length > 1) {
    errors.push(`Cross-target version mismatch across artifacts: ${versions.join(', ')}`);
  } else if (versions.length === 1 && expectedVersion !== undefined && versions[0] !== expectedVersion) {
    errors.push(`Version mismatch: found ${versions[0]}, expected version ${expectedVersion}`);
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return {
    dir: resolve(dir),
    target,
    version: versions[0],
    files,
  };
}

/**
 * Generates a deterministic ASCII-sorted, LF-terminated SHA256SUMS manifest
 * compatible with `sha256sum -c`. Refuses to write inside the scanned [dir].
 */
export function generateChecksums(result, outPath, dir = result.dir) {
  if (!outPath || typeof outPath !== 'string') {
    throw new Error('Missing required --out <path>.');
  }
  const resolvedDir = resolve(dir);
  const resolvedOut = resolve(outPath);
  const resolvedOutDir = dirname(resolvedOut);
  if (resolvedOutDir === resolvedDir || resolvedOut.startsWith(resolvedDir + sep)) {
    throw new Error(`Refusing to write --out inside --dir (${resolvedDir}): ${resolvedOut}`);
  }

  const sortedFiles = [...result.files].sort((a, b) => asciiCompare(a.name, b.name));
  const entries = sortedFiles.map((file) => ({
    name: file.name,
    sha256: sha256FileHex(file.path),
  }));
  const content = entries.map((entry) => `${entry.sha256}  ${entry.name}`).join('\n') + '\n';

  mkdirSync(resolvedOutDir, { recursive: true });
  writeFileSync(resolvedOut, content, 'utf8');
  return { outPath: resolvedOut, content, entries };
}

/**
 * Strictly verifies an existing SHA256SUMS manifest against [result].
 * Rejects CRLF, blank/malformed lines, duplicates, extra/missing entries,
 * and SHA-256 mismatches (compared via `crypto.timingSafeEqual`).
 */
export function verifyChecksums(result, checkPath) {
  if (!checkPath || typeof checkPath !== 'string') {
    throw new Error('Missing required --check <path>.');
  }
  const raw = readFileSync(checkPath, 'utf8');
  if (raw.includes('\r')) {
    throw new Error(`Malformed manifest (contains CR line ending): ${checkPath}`);
  }
  if (raw.length === 0) {
    throw new Error(`Malformed manifest (empty file): ${checkPath}`);
  }
  if (!raw.endsWith('\n')) {
    throw new Error(`Malformed manifest (missing trailing LF): ${checkPath}`);
  }

  const lines = raw.slice(0, -1).split('\n');
  const seen = new Map();
  const errors = [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.length === 0) {
      errors.push(`Malformed manifest line ${index + 1}: blank line`);
      continue;
    }
    const match = MANIFEST_LINE_PATTERN.exec(line);
    if (!match) {
      errors.push(`Malformed manifest line ${index + 1}: ${line}`);
      continue;
    }
    const [, digest, name] = match;
    if (seen.has(name)) {
      errors.push(`Duplicate manifest entry for file: ${name}`);
      continue;
    }
    seen.set(name, digest);
  }

  const expectedByName = new Map(result.files.map((file) => [file.name, file]));
  for (const name of seen.keys()) {
    if (!expectedByName.has(name)) {
      errors.push(`Unexpected extra manifest entry: ${name}`);
    }
  }
  for (const [name, file] of expectedByName.entries()) {
    if (!seen.has(name)) {
      errors.push(`Missing manifest entry for file: ${name}`);
      continue;
    }
    const expectedHex = seen.get(name);
    const actualHex = sha256FileHex(file.path);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(actualHex, 'hex');
    if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
      errors.push(`SHA-256 mismatch for ${name}: expected ${expectedHex}, got ${actualHex}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return { verified: expectedByName.size };
}

function parseArgs(argv) {
  const options = {
    dir: undefined,
    target: 'all',
    expectedVersion: undefined,
    allowBuilderExtras: false,
    out: undefined,
    check: undefined,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-builder-extras') {
      options.allowBuilderExtras = true;
      continue;
    }
    const readValue = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      return next;
    };
    switch (arg) {
      case '--dir':
        options.dir = readValue();
        break;
      case '--target':
        options.target = readValue();
        break;
      case '--expected-version':
        options.expectedVersion = readValue();
        break;
      case '--out':
        options.out = readValue();
        break;
      case '--check':
        options.check = readValue();
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const result = verifyArtifacts({
    dir: options.dir,
    target: options.target,
    expectedVersion: options.expectedVersion,
    allowBuilderExtras: options.allowBuilderExtras,
  });

  if (options.out) {
    generateChecksums(result, options.out, options.dir);
  }
  if (options.check) {
    verifyChecksums(result, options.check);
  }

  const actions = [
    `verified ${result.files.length} ${result.target} artifact(s) for version ${result.version}`,
    ...(options.out ? [`wrote ${resolve(options.out)}`] : []),
    ...(options.check ? [`checked ${resolve(options.check)}`] : []),
  ];
  console.log(`verify-stability-artifacts: ${actions.join('; ')}`);
}

const realpathSafe = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const isMainModule =
  process.argv[1] && realpathSafe(process.argv[1]) === realpathSafe(fileURLToPath(import.meta.url));
if (isMainModule) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
