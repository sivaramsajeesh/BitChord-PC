/**
 * Pure Node 24 ESM release guards for `.github/workflows/stability.yml`.
 *
 * Zero external dependencies (`node:fs`, `node:path`, `node:crypto`, `node:url`).
 * Reuses `validateSemverVersion`, `verifyArtifacts`, and `verifyChecksums` from
 * `./verify-stability-artifacts.mjs`.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateSemverVersion,
  verifyArtifacts,
  verifyChecksums,
} from './verify-stability-artifacts.mjs';

const DEFAULT_EXPECTED_REPO = 'sivaramsajeesh/BitChord-PC';
const DEFAULT_EXPECTED_REF = 'refs/heads/stability';
const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;
const REMOTE_DIGEST_PATTERN = /^sha256:([0-9a-f]{64})$/;
const STANDALONE_MARKER_PATTERN = /^\s*\[stability-release\]\s*$/;
const SUBJECT_SUFFIX_MARKER_PATTERN = /^(?!revert\b)[^\n]* \[stability-release\]\s*$/i;
const NEGATED_OR_META_MARKER_PATTERN =
  /\b(?:not|no|without|avoid|skip|never|remove|removing|document|documents|documenting|mention|mentions|mentioning|explain|explaining)\b.*\[stability-release\]/i;
const MANIFEST_LINE_PATTERN = /^([0-9a-f]{64})  ([^/\r\n\\]+)$/;
const HASH_CHUNK_BYTES = 1024 * 1024;

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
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

function flattenSlurpedArray(raw, label) {
  if (!Array.isArray(raw)) {
    throw new Error(`${label} must be a JSON array.`);
  }
  const flattened = raw.flat(1);
  for (const item of flattened) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`${label} contains a non-object entry.`);
    }
  }
  return flattened;
}

function digestsEqual(expectedHex, actualHex) {
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');
  return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Determines whether [commitMessage] explicitly requests a stability release.
 * Accepts an exact standalone `[stability-release]` line or a non-revert
 * subject suffix `... [stability-release]`, while rejecting reverts, negated
 * or meta descriptions, and mid-sentence occurrences.
 */
export function validateReleaseMarker(commitMessage) {
  if (typeof commitMessage !== 'string' || commitMessage.trim().length === 0) {
    return { requested: false, reason: 'Commit message is empty.' };
  }
  const lines = commitMessage.replace(/\r\n?/g, '\n').split('\n');
  const subject = lines[0] ?? '';

  if (/^\s*revert\b/i.test(subject)) {
    return { requested: false, reason: 'Revert commits cannot trigger a stability release.' };
  }
  if (!lines.some((line) => line.includes('[stability-release]') || line.toLowerCase().includes('[stability-release]'))) {
    return { requested: false, reason: 'No [stability-release] marker found.' };
  }

  for (const line of lines) {
    if (line.toLowerCase().includes('[stability-release]') && NEGATED_OR_META_MARKER_PATTERN.test(line)) {
      return {
        requested: false,
        reason: `Marker appears in a negated or meta context: ${line.trim()}`,
      };
    }
  }

  if (SUBJECT_SUFFIX_MARKER_PATTERN.test(subject.trimStart())) {
    return { requested: true, reason: 'Explicit [stability-release] subject suffix accepted.' };
  }
  if (lines.some((line) => STANDALONE_MARKER_PATTERN.test(line))) {
    return { requested: true, reason: 'Explicit standalone [stability-release] line accepted.' };
  }

  return {
    requested: false,
    reason: 'Marker must appear as a standalone line or as the end of a non-revert subject line.',
  };
}

/**
 * Validates release preconditions and resolves whether to create a new draft
 * or recover an identical-SHA prerelease draft.
 */
export function evaluateReleasePreflight({
  version,
  sha,
  repository,
  ref,
  commitMessage,
  expectedRepo = DEFAULT_EXPECTED_REPO,
  expectedRef = DEFAULT_EXPECTED_REF,
  tagExists,
  releases,
}) {
  if (repository !== expectedRepo) {
    throw new Error(`Unexpected repository "${String(repository)}" (expected "${expectedRepo}").`);
  }
  if (ref !== expectedRef) {
    throw new Error(`Unexpected ref "${String(ref)}" (expected "${expectedRef}").`);
  }
  if (commitMessage !== undefined) {
    const marker = validateReleaseMarker(commitMessage);
    if (!marker.requested) {
      throw new Error(`Release marker rejected: ${marker.reason}`);
    }
  }
  validateSemverVersion(version, { requirePrerelease: true });
  if (typeof sha !== 'string' || !FULL_SHA_PATTERN.test(sha)) {
    throw new Error(`Invalid commit SHA "${String(sha)}" (expected 40 lowercase hex characters).`);
  }

  const tag = `v${version}`;
  if (tagExists === true) {
    throw new Error(`Tag ${tag} already exists.`);
  }

  const allReleases = flattenSlurpedArray(releases, 'releases');
  const matching = allReleases.filter((entry) => entry.tag_name === tag);

  if (matching.some((entry) => entry.draft !== true)) {
    throw new Error(`Published release ${tag} already exists.`);
  }
  if (matching.length > 1) {
    throw new Error(`Multiple draft releases exist for ${tag}.`);
  }
  if (matching.length === 1) {
    const draft = matching[0];
    if (draft.prerelease !== true) {
      throw new Error(`Existing draft for ${tag} is not marked as prerelease.`);
    }
    if (draft.target_commitish !== sha) {
      throw new Error(
        `Existing draft for ${tag} targets ${String(draft.target_commitish)}, expected target_commitish ${sha}.`,
      );
    }
    const staleAssets = Array.isArray(draft.assets)
      ? draft.assets.map((asset) => ({ id: asset.id, name: asset.name }))
      : [];
    return {
      mode: 'recover-draft',
      tag,
      releaseId: draft.id,
      apiUrl: draft.url ?? null,
      staleAssets,
    };
  }

  return {
    mode: 'create-draft',
    tag,
    releaseId: null,
    apiUrl: null,
    staleAssets: [],
  };
}

/**
 * Verifies local installers + SHA256SUMS, then verifies the exact 6 uploaded
 * remote GitHub Release assets (5 installers + SHA256SUMS itself).
 */
export function verifyRemoteReleaseAssets({
  dir,
  manifestPath,
  expectedVersion,
  assets,
}) {
  const verified = verifyArtifacts({ dir, expectedVersion });
  verifyChecksums(verified, manifestPath);

  const expectedByName = new Map();
  const manifestRaw = readFileSync(manifestPath, 'utf8');
  for (const line of manifestRaw.slice(0, -1).split('\n')) {
    const match = MANIFEST_LINE_PATTERN.exec(line);
    if (!match) {
      throw new Error(`Malformed manifest line: ${line}`);
    }
    expectedByName.set(match[2], match[1]);
  }
  expectedByName.set('SHA256SUMS', sha256FileHex(manifestPath));

  const flatAssets = flattenSlurpedArray(assets, 'assets');
  const errors = [];
  if (flatAssets.length !== 6) {
    errors.push(`Expected remote asset count 6 (5 installers + SHA256SUMS), got ${flatAssets.length}.`);
  }

  const seen = new Map();
  for (const asset of flatAssets) {
    const name = asset.name;
    if (typeof name !== 'string' || name.length === 0) {
      errors.push('Remote asset is missing a valid name.');
      continue;
    }
    if (seen.has(name)) {
      errors.push(`Duplicate remote asset name: ${name}`);
      continue;
    }
    seen.set(name, asset);
  }

  for (const name of seen.keys()) {
    if (!expectedByName.has(name)) {
      errors.push(`Unexpected extra remote asset: ${name}`);
    }
  }

  const verifiedAssets = [];
  for (const [name, expectedHex] of [...expectedByName.entries()].sort((a, b) => asciiCompare(a[0], b[0]))) {
    const asset = seen.get(name);
    if (!asset) {
      errors.push(`Missing remote asset: ${name}`);
      continue;
    }
    if (asset.state !== 'uploaded') {
      errors.push(`Remote asset ${name} has invalid state "${String(asset.state)}" (expected "uploaded").`);
      continue;
    }
    const digestMatch = typeof asset.digest === 'string' ? REMOTE_DIGEST_PATTERN.exec(asset.digest) : null;
    if (!digestMatch) {
      errors.push(`Remote asset ${name} has missing or malformed digest: ${String(asset.digest)}`);
      continue;
    }
    const actualHex = digestMatch[1];
    if (!digestsEqual(expectedHex, actualHex)) {
      errors.push(`SHA-256 digest mismatch for remote asset ${name}: expected ${expectedHex}, got ${actualHex}`);
      continue;
    }
    verifiedAssets.push({ id: asset.id ?? null, name, state: asset.state, digest: asset.digest });
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return {
    ok: true,
    count: verifiedAssets.length,
    version: expectedVersion,
    assets: verifiedAssets,
  };
}

function parseFlags(argv, booleanFlags = []) {
  const booleans = new Set(booleanFlags);
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
    if (booleans.has(arg)) {
      options[arg.slice(2)] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for flag ${arg}`);
    }
    options[arg.slice(2)] = value;
  }
  return options;
}

function requireFlag(options, name) {
  const value = options[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing required flag --${name}`);
  }
  return value;
}

function main(argv) {
  const [command, ...rest] = argv;
  switch (command) {
    case 'validate-version': {
      const options = parseFlags(rest, ['--require-prerelease']);
      const version = requireFlag(options, 'version');
      validateSemverVersion(version, { requirePrerelease: Boolean(options['require-prerelease']) });
      console.log(`release-guards: valid version ${version}`);
      return;
    }
    case 'check-marker': {
      const options = parseFlags(rest);
      const messageFile = requireFlag(options, 'message-file');
      const result = validateReleaseMarker(readFileSync(messageFile, 'utf8'));
      if (options['out-output']) {
        mkdirSync(dirname(resolve(options['out-output'])), { recursive: true });
        appendFileSync(options['out-output'], `release_requested=${result.requested}\n`, 'utf8');
      }
      console.log(`release-guards: release_requested=${result.requested} (${result.reason})`);
      return;
    }
    case 'preflight': {
      const options = parseFlags(rest);
      const tagExistsRaw = requireFlag(options, 'tag-exists');
      if (tagExistsRaw !== 'true' && tagExistsRaw !== 'false') {
        throw new Error(`Invalid --tag-exists value "${tagExistsRaw}" (expected true or false).`);
      }
      const releases = JSON.parse(readFileSync(requireFlag(options, 'releases-json'), 'utf8'));
      const result = evaluateReleasePreflight({
        version: requireFlag(options, 'version'),
        sha: requireFlag(options, 'sha'),
        repository: requireFlag(options, 'repo'),
        ref: requireFlag(options, 'ref'),
        commitMessage: readFileSync(requireFlag(options, 'message-file'), 'utf8'),
        expectedRepo: options['expected-repo'] ?? DEFAULT_EXPECTED_REPO,
        expectedRef: options['expected-ref'] ?? DEFAULT_EXPECTED_REF,
        tagExists: tagExistsRaw === 'true',
        releases,
      });
      if (options['out-json']) {
        const outJson = resolve(options['out-json']);
        mkdirSync(dirname(outJson), { recursive: true });
        writeFileSync(outJson, JSON.stringify(result, null, 2) + '\n', 'utf8');
      }
      console.log(`release-guards: preflight ok (mode=${result.mode}, tag=${result.tag})`);
      return;
    }
    case 'verify-assets': {
      const options = parseFlags(rest);
      const assets = JSON.parse(readFileSync(requireFlag(options, 'assets-json'), 'utf8'));
      const result = verifyRemoteReleaseAssets({
        dir: requireFlag(options, 'dir'),
        manifestPath: requireFlag(options, 'manifest'),
        expectedVersion: requireFlag(options, 'expected-version'),
        assets,
      });
      console.log(`release-guards: verified ${result.count} remote assets for ${result.version}`);
      return;
    }
    default:
      throw new Error(
        `Unknown subcommand "${String(command)}" (expected validate-version, check-marker, preflight, or verify-assets).`,
      );
  }
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
