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
const DEFAULT_ENVIRONMENT_NAME = 'stability-release';
const DEFAULT_ENVIRONMENT_BRANCH = 'stability';
const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;
const REMOTE_DIGEST_PATTERN = /^sha256:([0-9a-f]{64})$/;
const RELEASE_SUBJECT_PATTERN = /^release\(stability\): v([^\s]+)$/;
const MANIFEST_LINE_PATTERN = /^([0-9a-f]{64})  ([^/\r\n\\]+)$/;
const ALLOWED_ASSET_STATES = new Set(['uploaded', 'starter', 'open']);
const HASH_CHUNK_BYTES = 1024 * 1024;

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isSafeFileName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !/[/\\\r\n]/.test(name)
  );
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

function digestsEqual(expectedHex, actualHex) {
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');
  return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Returns the exact 6 expected release asset filenames for [version] in
 * deterministic ASCII order (5 installers + `SHA256SUMS`).
 */
export function expectedReleaseAssetNames(version) {
  validateSemverVersion(version);
  return [
    `BitChord-Stability-${version}-linux-amd64.deb`,
    `BitChord-Stability-${version}-linux-x86_64.AppImage`,
    `BitChord-Stability-${version}-mac-arm64.dmg`,
    `BitChord-Stability-${version}-mac-x64.dmg`,
    `BitChord-Stability-${version}-win-x64.exe`,
    'SHA256SUMS',
  ].sort(asciiCompare);
}

/**
 * Strictly unwraps either a flat JSON array of objects OR a `--slurp`
 * array-of-arrays (one level deep). Rejects mixed arrays, 3D arrays, nulls,
 * and primitives.
 */
export function unwrapPaginatedArray(raw, label) {
  if (!Array.isArray(raw)) {
    throw new Error(`${label} must be a JSON array.`);
  }
  if (raw.length === 0) return [];

  const firstIsArray = Array.isArray(raw[0]);
  if (firstIsArray) {
    const out = [];
    for (let pageIdx = 0; pageIdx < raw.length; pageIdx++) {
      const page = raw[pageIdx];
      if (!Array.isArray(page)) {
        throw new Error(`${label} mixes paginated arrays and non-array entries at index ${pageIdx}.`);
      }
      for (let itemIdx = 0; itemIdx < page.length; itemIdx++) {
        const item = page[itemIdx];
        if (!isPlainObject(item)) {
          throw new Error(`${label}[${pageIdx}][${itemIdx}] must be a plain object.`);
        }
        out.push(item);
      }
    }
    return out;
  }

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isPlainObject(item)) {
      throw new Error(`${label}[${i}] must be a plain object (no mixed arrays, nulls, or primitives).`);
    }
  }
  return [...raw];
}

/**
 * Strictly validates a GitHub Release Asset API record.
 */
export function validateAssetRecord(asset, index, label = 'asset') {
  if (!isPlainObject(asset)) {
    throw new Error(`${label}[${index}] must be a plain object.`);
  }
  if (!isPositiveSafeInt(asset.id)) {
    throw new Error(`${label}[${index}] has invalid id: ${String(asset.id)}`);
  }
  if (!isSafeFileName(asset.name)) {
    throw new Error(`${label}[${index}] has invalid name: ${String(asset.name)}`);
  }
  if (typeof asset.state !== 'string' || !ALLOWED_ASSET_STATES.has(asset.state)) {
    throw new Error(`${label}[${index}] (${asset.name}) has invalid state: ${String(asset.state)}`);
  }
  if (asset.digest !== null) {
    if (typeof asset.digest !== 'string' || !REMOTE_DIGEST_PATTERN.test(asset.digest)) {
      throw new Error(
        `${label}[${index}] (${asset.name}) has invalid digest: ${String(asset.digest)} (expected null or sha256:<64-lowercase-hex>).`,
      );
    }
  }
  return {
    id: asset.id,
    name: asset.name,
    state: asset.state,
    digest: asset.digest,
  };
}

/**
 * Strictly validates a GitHub Release API record against [expectedRepo].
 */
export function validateReleaseRecord(release, index, expectedRepo = DEFAULT_EXPECTED_REPO) {
  if (!isPlainObject(release)) {
    throw new Error(`releases[${index}] must be a plain object.`);
  }
  if (!isPositiveSafeInt(release.id)) {
    throw new Error(`releases[${index}] has invalid id: ${String(release.id)}`);
  }
  if (typeof release.tag_name !== 'string' || release.tag_name.length === 0) {
    throw new Error(`releases[${index}] is missing a valid tag_name.`);
  }
  if (typeof release.draft !== 'boolean') {
    throw new Error(`releases[${index}] (${release.tag_name}) has non-boolean draft field.`);
  }
  if (typeof release.prerelease !== 'boolean') {
    throw new Error(`releases[${index}] (${release.tag_name}) has non-boolean prerelease field.`);
  }
  if (typeof release.target_commitish !== 'string' || release.target_commitish.length === 0) {
    throw new Error(`releases[${index}] (${release.tag_name}) is missing a valid target_commitish.`);
  }
  const expectedUrlPattern = new RegExp(
    `^https://api\\.github\\.com/repos/${escapeRegex(expectedRepo)}/releases/${release.id}$`,
  );
  if (typeof release.url !== 'string' || !expectedUrlPattern.test(release.url)) {
    throw new Error(
      `releases[${index}] (${release.tag_name}) has invalid url: ${String(release.url)}`,
    );
  }
  if (!Array.isArray(release.assets)) {
    throw new Error(`releases[${index}] (${release.tag_name}) is missing an assets array.`);
  }
  const assets = release.assets.map((asset, assetIdx) =>
    validateAssetRecord(asset, assetIdx, `releases[${index}].assets`),
  );
  return {
    id: release.id,
    tag_name: release.tag_name,
    draft: release.draft,
    prerelease: release.prerelease,
    target_commitish: release.target_commitish,
    url: release.url,
    assets,
  };
}

/**
 * Validates an HTTP 200 response from `/git/ref/tags/<expectedTag>`.
 */
export function validateTagRefResponse({ ref, expectedTag }) {
  if (!isPlainObject(ref)) {
    throw new Error('Tag ref response must be a plain object.');
  }
  if (typeof expectedTag !== 'string' || expectedTag.length === 0) {
    throw new Error('Missing expectedTag.');
  }
  const expectedRef = `refs/tags/${expectedTag}`;
  if (ref.ref !== expectedRef) {
    throw new Error(`Tag ref mismatch: found "${String(ref.ref)}", expected "${expectedRef}".`);
  }
  if (!isPlainObject(ref.object) || typeof ref.object.sha !== 'string' || !FULL_SHA_PATTERN.test(ref.object.sha)) {
    throw new Error('Tag ref response is missing a valid 40-hex object.sha.');
  }
  return { ref: ref.ref, sha: ref.object.sha };
}

/**
 * Strict version-pinned push trigger check. Inspects ONLY line 1 (subject) so
 * documentation examples, body lines, quotes, legacy `[stability-release]`,
 * reverts, and merge commits never trigger a release accidentally.
 *
 * Accepted exact subject format: `release(stability): v<semver-prerelease>`.
 * Optional destructive draft replacement trailer (exact standalone body line):
 * `Recover-Draft-Replace: v<version>`.
 */
export function validateReleaseMarker(commitMessage, { expectedVersion = undefined, parentCount = undefined } = {}) {
  if (parentCount !== undefined) {
    if (!Number.isInteger(parentCount) || parentCount < 0) {
      throw new Error(`Invalid parentCount: ${String(parentCount)}`);
    }
    if (parentCount > 1) {
      return {
        requested: false,
        version: null,
        allowDraftReplace: false,
        reason: 'Merge commit cannot trigger a release.',
      };
    }
  }
  if (typeof commitMessage !== 'string' || commitMessage.trim().length === 0) {
    return {
      requested: false,
      version: null,
      allowDraftReplace: false,
      reason: 'Commit message is empty.',
    };
  }

  const lines = commitMessage.replace(/\r\n?/g, '\n').split('\n');
  const subject = lines[0] ?? '';

  const match = RELEASE_SUBJECT_PATTERN.exec(subject);
  if (!match) {
    return {
      requested: false,
      version: null,
      allowDraftReplace: false,
      reason: 'Subject line does not match exact format "release(stability): v<version>".',
    };
  }

  const version = match[1];
  validateSemverVersion(version, { requirePrerelease: true });
  if (expectedVersion !== undefined && version !== expectedVersion) {
    throw new Error(`Release trigger version v${version} does not match workflow VERSION v${expectedVersion}.`);
  }

  const trailer = `Recover-Draft-Replace: v${expectedVersion ?? version}`;
  const allowDraftReplace = lines.slice(1).some((line) => line === trailer);

  return {
    requested: true,
    version,
    allowDraftReplace,
    reason: 'Exact version-pinned release subject matched.',
  };
}

export const evaluateReleaseTrigger = validateReleaseMarker;

/**
 * Validates `workflow_dispatch` confirmation version against workflow VERSION.
 */
export function validateDispatchTrigger({ version, confirmVersion, allowDraftReplace = false }) {
  validateSemverVersion(version, { requirePrerelease: true });
  if (confirmVersion !== version) {
    throw new Error(
      `Dispatch confirm_version "${String(confirmVersion)}" does not match workflow VERSION "${version}".`,
    );
  }
  return {
    requested: true,
    version,
    allowDraftReplace: Boolean(allowDraftReplace),
    reason: 'Dispatch confirmation version matched.',
  };
}

/**
 * Validates GitHub Environment protection rules (`required_reviewers` >= 1 and
 * branch restrictions restricting deployment to [expectedBranch] without `*`).
 */
export function validateEnvironmentProtection({
  environment,
  customBranchPolicies = undefined,
  expectedName = DEFAULT_ENVIRONMENT_NAME,
  expectedBranch = DEFAULT_ENVIRONMENT_BRANCH,
}) {
  if (!isPlainObject(environment)) {
    throw new Error('Environment response must be a plain object.');
  }
  if (environment.name !== expectedName) {
    throw new Error(`Environment name mismatch: found "${String(environment.name)}", expected "${expectedName}".`);
  }
  if (!Array.isArray(environment.protection_rules)) {
    throw new Error(`Environment "${expectedName}" is missing a protection_rules array.`);
  }
  const reviewerRule = environment.protection_rules.find((rule) => isPlainObject(rule) && rule.type === 'required_reviewers');
  if (!reviewerRule || !Array.isArray(reviewerRule.reviewers) || reviewerRule.reviewers.length < 1) {
    throw new Error(`Environment "${expectedName}" must require at least 1 reviewer.`);
  }
  for (const entry of reviewerRule.reviewers) {
    if (!isPlainObject(entry) || !['User', 'Team'].includes(entry.type) || !isPositiveSafeInt(entry.reviewer?.id)) {
      throw new Error('Invalid required reviewer identity.');
    }
  }
  const policy = environment.deployment_branch_policy;
  if (!isPlainObject(policy) || policy.custom_branch_policies !== true || policy.protected_branches !== false) {
    throw new Error(`Environment "${expectedName}" must restrict deployments to the "${expectedBranch}" branch.`);
  }
  // gh api --paginate --slurp wraps each response object in an outer array.
  // Exactly one rule can only occupy one page. Reject partial or extra pages.
  const page = Array.isArray(customBranchPolicies) && customBranchPolicies.length === 1
    ? customBranchPolicies[0] : null;
  if (!isPlainObject(page) || page.total_count !== 1 ||
      !Array.isArray(page.branch_policies) || page.branch_policies.length !== 1) {
    throw new Error(`Expected one deployment branch policy for "${expectedBranch}".`);
  }
  const entry = page.branch_policies[0];
  if (!isPlainObject(entry) || !isPositiveSafeInt(entry.id) || entry.name !== expectedBranch ||
      (entry.type !== undefined && entry.type !== 'branch')) {
    throw new Error(`Require the exact "${expectedBranch}" branch policy without wildcards or tags.`);
  }
  return {
    ok: true,
    name: environment.name,
    reviewerCount: reviewerRule.reviewers.length,
    protectedBranches: policy.protected_branches === true,
    customBranchPolicies: policy.custom_branch_policies === true,
  };
}

function normalizeExpectedDigests(expectedDigests, expectedNames) {
  const map = new Map();
  const entries = expectedDigests instanceof Map ? [...expectedDigests.entries()] : Object.entries(expectedDigests);
  for (const [name, digest] of entries) {
    if (typeof digest !== 'string' || !REMOTE_DIGEST_PATTERN.test(digest)) {
      throw new Error(`Expected digest for "${name}" is invalid: ${String(digest)}`);
    }
    map.set(name, digest);
  }
  const expectedSet = new Set(expectedNames);
  if (map.size !== expectedNames.length) {
    throw new Error(`Expected exactly ${expectedNames.length} expectedDigests entries, got ${map.size}.`);
  }
  for (const name of expectedSet) {
    if (!map.has(name)) {
      throw new Error(`Missing expected digest for "${name}".`);
    }
  }
  return map;
}

export function loadExpectedDigests(dir, manifestPath, expectedVersion) {
  const verified = verifyArtifacts({ dir, expectedVersion });
  verifyChecksums(verified, manifestPath);
  const expectedByName = new Map();
  const manifestRaw = readFileSync(manifestPath, 'utf8');
  for (const line of manifestRaw.slice(0, -1).split('\n')) {
    const match = MANIFEST_LINE_PATTERN.exec(line);
    if (!match) {
      throw new Error(`Malformed manifest line: ${line}`);
    }
    expectedByName.set(match[2], `sha256:${match[1]}`);
  }
  expectedByName.set('SHA256SUMS', `sha256:${sha256FileHex(manifestPath)}`);
  return expectedByName;
}

/**
 * Validates release preconditions and resolves safe draft-creation or
 * non-destructive draft-recovery actions.
 */
export function evaluateReleasePreflight({
  version,
  sha,
  repository,
  ref,
  trigger = 'push',
  commitMessage = undefined,
  confirmVersion = undefined,
  parentCount = undefined,
  expectedRepo = DEFAULT_EXPECTED_REPO,
  expectedRef = DEFAULT_EXPECTED_REF,
  tagExists,
  releases,
  expectedDigests = undefined,
  allowDraftReplace = false,
}) {
  if (repository !== expectedRepo) {
    throw new Error(`Unexpected repository "${String(repository)}" (expected "${expectedRepo}").`);
  }
  if (ref !== expectedRef) {
    throw new Error(`Unexpected ref "${String(ref)}" (expected "${expectedRef}").`);
  }
  validateSemverVersion(version, { requirePrerelease: true });
  if (typeof sha !== 'string' || !FULL_SHA_PATTERN.test(sha)) {
    throw new Error(`Invalid commit SHA "${String(sha)}" (expected 40 lowercase hex characters).`);
  }

  let effectiveAllowDraftReplace = Boolean(allowDraftReplace);
  if (trigger === 'dispatch') {
    const dispatch = validateDispatchTrigger({ version, confirmVersion, allowDraftReplace });
    effectiveAllowDraftReplace = dispatch.allowDraftReplace;
  } else if (trigger === 'push') {
    if (commitMessage !== undefined) {
      const marker = validateReleaseMarker(commitMessage, { expectedVersion: version, parentCount });
      if (!marker.requested) {
        throw new Error(`Release trigger rejected: ${marker.reason}`);
      }
      effectiveAllowDraftReplace = effectiveAllowDraftReplace || marker.allowDraftReplace;
    }
  } else {
    throw new Error(`Invalid trigger "${String(trigger)}" (expected "push" or "dispatch").`);
  }

  const tag = `v${version}`;
  if (tagExists === true) {
    throw new Error(`Tag ${tag} already exists.`);
  }

  const rawReleases = unwrapPaginatedArray(releases, 'releases');
  const validatedReleases = rawReleases.map((r, idx) => validateReleaseRecord(r, idx, expectedRepo));
  const seenReleaseIds = new Set();
  for (const r of validatedReleases) {
    if (seenReleaseIds.has(r.id)) {
      throw new Error(`Duplicate release id ${r.id} across paginated responses.`);
    }
    seenReleaseIds.add(r.id);
  }

  const matching = validatedReleases.filter((entry) => entry.tag_name === tag);
  if (matching.length > 1) {
    throw new Error(`Multiple releases exist for ${tag} (${matching.map((r) => r.id).join(', ')}).`);
  }

  const expectedNames = expectedReleaseAssetNames(version);
  const expectedNameSet = new Set(expectedNames);

  if (matching.length === 1) {
    const draft = matching[0];
    if (draft.draft !== true) {
      throw new Error(`Published release ${tag} already exists.`);
    }
    if (draft.prerelease !== true) {
      throw new Error(`Existing draft for ${tag} is not marked as prerelease.`);
    }
    if (draft.target_commitish !== sha) {
      throw new Error(
        `Existing draft for ${tag} targets ${draft.target_commitish}, expected target_commitish ${sha}.`,
      );
    }

    const seenAssetNames = new Map();
    for (const asset of draft.assets) {
      if (seenAssetNames.has(asset.name)) {
        throw new Error(`Duplicate draft asset "${asset.name}" on ${tag}.`);
      }
      if (!expectedNameSet.has(asset.name)) {
        throw new Error(`Unexpected draft asset "${asset.name}" — refusing automatic deletion.`);
      }
      seenAssetNames.set(asset.name, asset);
    }

    if (expectedDigests === undefined) {
      return {
        mode: 'recover-draft',
        tag,
        releaseId: draft.id,
        apiUrl: draft.url,
        preservedAssets: [],
        replaceAssets: [],
        uploadNames: [...expectedNames],
      };
    }

    const digestMap = normalizeExpectedDigests(expectedDigests, expectedNames);
    const preservedAssets = [];
    const replaceAssets = [];
    const preservedNames = new Set();

    for (const asset of [...seenAssetNames.values()].sort((a, b) => asciiCompare(a.name, b.name))) {
      const expectedDigest = digestMap.get(asset.name);
      const expectedHex = expectedDigest.slice('sha256:'.length);
      if (
        asset.state === 'uploaded' &&
        asset.digest !== null &&
        digestsEqual(expectedHex, asset.digest.slice('sha256:'.length))
      ) {
        preservedAssets.push(asset);
        preservedNames.add(asset.name);
      } else {
        replaceAssets.push(asset);
      }
    }

    if (replaceAssets.length > 0 && !effectiveAllowDraftReplace) {
      throw new Error(
        `Draft ${tag} requires destructive replacement of [${replaceAssets.map((a) => a.name).join(', ')}]; explicit recovery authorization is required.`,
      );
    }

    const uploadNames = expectedNames.filter((name) => !preservedNames.has(name));
    return {
      mode: 'recover-draft',
      tag,
      releaseId: draft.id,
      apiUrl: draft.url,
      preservedAssets,
      replaceAssets,
      uploadNames,
    };
  }

  return {
    mode: 'create-draft',
    tag,
    releaseId: null,
    apiUrl: null,
    preservedAssets: [],
    replaceAssets: [],
    uploadNames: [...expectedNames],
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
  const expectedByName = loadExpectedDigests(dir, manifestPath, expectedVersion);
  const rawAssets = unwrapPaginatedArray(assets, 'assets');
  const flatAssets = rawAssets.map((asset, idx) => validateAssetRecord(asset, idx, 'assets'));

  const errors = [];
  if (flatAssets.length !== 6) {
    errors.push(`Expected remote asset count 6 (5 installers + SHA256SUMS), got ${flatAssets.length}.`);
  }

  const seen = new Map();
  for (const asset of flatAssets) {
    if (seen.has(asset.name)) {
      errors.push(`Duplicate remote asset name: ${asset.name}`);
      continue;
    }
    seen.set(asset.name, asset);
  }

  for (const name of seen.keys()) {
    if (!expectedByName.has(name)) {
      errors.push(`Unexpected extra remote asset: ${name}`);
    }
  }

  const verifiedAssets = [];
  for (const [name, expectedDigest] of [...expectedByName.entries()].sort((a, b) => asciiCompare(a[0], b[0]))) {
    const asset = seen.get(name);
    if (!asset) {
      errors.push(`Missing remote asset: ${name}`);
      continue;
    }
    if (asset.state !== 'uploaded') {
      errors.push(`Remote asset ${name} has invalid state "${asset.state}" (expected "uploaded").`);
      continue;
    }
    if (asset.digest === null) {
      errors.push(`Remote asset ${name} is missing a SHA-256 digest.`);
      continue;
    }
    const expectedHex = expectedDigest.slice('sha256:'.length);
    const actualHex = asset.digest.slice('sha256:'.length);
    if (!digestsEqual(expectedHex, actualHex)) {
      errors.push(`SHA-256 digest mismatch for remote asset ${name}: expected ${expectedHex}, got ${actualHex}`);
      continue;
    }
    verifiedAssets.push(asset);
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

function parseBooleanFlag(value, name) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`Invalid --${name} value "${String(value)}" (expected true or false).`);
}

function parseNonNegativeIntFlag(value, name) {
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`Invalid --${name} value "${String(value)}" (expected non-negative integer).`);
  }
  return Number.parseInt(value, 10);
}

function appendOutputs(outPath, entries) {
  const resolved = resolve(outPath);
  mkdirSync(dirname(resolved), { recursive: true });
  const content = Object.entries(entries)
    .map(([key, val]) => `${key}=${val}\n`)
    .join('');
  appendFileSync(resolved, content, 'utf8');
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
      const expectedVersion = requireFlag(options, 'expected-version');
      const parentCount =
        options['parent-count'] !== undefined
          ? parseNonNegativeIntFlag(options['parent-count'], 'parent-count')
          : undefined;
      const result = validateReleaseMarker(readFileSync(messageFile, 'utf8'), {
        expectedVersion,
        parentCount,
      });
      if (options['out-output']) {
        appendOutputs(options['out-output'], {
          release_requested: result.requested,
          allow_draft_replace: result.allowDraftReplace,
        });
      }
      console.log(
        `release-guards: release_requested=${result.requested} allow_draft_replace=${result.allowDraftReplace} (${result.reason})`,
      );
      return;
    }
    case 'check-dispatch': {
      const options = parseFlags(rest);
      const version = requireFlag(options, 'version');
      const confirmVersion = requireFlag(options, 'confirm-version');
      const allowDraftReplace =
        options['allow-draft-replace'] !== undefined
          ? parseBooleanFlag(options['allow-draft-replace'], 'allow-draft-replace')
          : false;
      const result = validateDispatchTrigger({ version, confirmVersion, allowDraftReplace });
      if (options['out-output']) {
        appendOutputs(options['out-output'], {
          release_requested: result.requested,
          allow_draft_replace: result.allowDraftReplace,
        });
      }
      console.log(`release-guards: dispatch ok (version=${result.version}, allow_draft_replace=${result.allowDraftReplace})`);
      return;
    }
    case 'validate-tag-ref': {
      const options = parseFlags(rest);
      const ref = JSON.parse(readFileSync(requireFlag(options, 'tag-json'), 'utf8'));
      const result = validateTagRefResponse({
        ref,
        expectedTag: requireFlag(options, 'expected-tag'),
      });
      console.log(`release-guards: valid tag ref ${result.ref} -> ${result.sha}`);
      return;
    }
    case 'check-environment': {
      const options = parseFlags(rest);
      const environment = JSON.parse(readFileSync(requireFlag(options, 'env-json'), 'utf8'));
      const customBranchPolicies = options['branch-policies-json']
        ? JSON.parse(readFileSync(options['branch-policies-json'], 'utf8'))
        : undefined;
      const result = validateEnvironmentProtection({
        environment,
        customBranchPolicies,
        expectedName: options.name ?? DEFAULT_ENVIRONMENT_NAME,
        expectedBranch: options['expected-branch'] ?? DEFAULT_ENVIRONMENT_BRANCH,
      });
      console.log(
        `release-guards: environment ${result.name} ok (reviewers=${result.reviewerCount}, customBranchPolicies=${result.customBranchPolicies}, protectedBranches=${result.protectedBranches})`,
      );
      return;
    }
    case 'preflight': {
      const options = parseFlags(rest);
      const version = requireFlag(options, 'version');
      const tagExists = parseBooleanFlag(requireFlag(options, 'tag-exists'), 'tag-exists');
      const allowDraftReplace =
        options['allow-draft-replace'] !== undefined
          ? parseBooleanFlag(options['allow-draft-replace'], 'allow-draft-replace')
          : false;
      const parentCount =
        options['parent-count'] !== undefined
          ? parseNonNegativeIntFlag(options['parent-count'], 'parent-count')
          : undefined;
      const releases = JSON.parse(readFileSync(requireFlag(options, 'releases-json'), 'utf8'));
      const hasDir = options.dir !== undefined;
      const hasManifest = options.manifest !== undefined;
      if (hasDir !== hasManifest) {
        throw new Error('Both --dir and --manifest must be supplied together.');
      }
      const expectedDigests =
        hasDir && hasManifest ? loadExpectedDigests(options.dir, options.manifest, version) : undefined;
      const commitMessage = options['message-file']
        ? readFileSync(options['message-file'], 'utf8')
        : undefined;
      const result = evaluateReleasePreflight({
        version,
        sha: requireFlag(options, 'sha'),
        repository: requireFlag(options, 'repo'),
        ref: requireFlag(options, 'ref'),
        trigger: options.trigger ?? 'push',
        commitMessage,
        confirmVersion: options['confirm-version'],
        parentCount,
        expectedRepo: options['expected-repo'] ?? DEFAULT_EXPECTED_REPO,
        expectedRef: options['expected-ref'] ?? DEFAULT_EXPECTED_REF,
        tagExists,
        releases,
        expectedDigests,
        allowDraftReplace,
      });
      if (options['out-json']) {
        const outJson = resolve(options['out-json']);
        mkdirSync(dirname(outJson), { recursive: true });
        writeFileSync(outJson, JSON.stringify(result, null, 2) + '\n', 'utf8');
      }
      console.log(
        `release-guards: preflight ok (mode=${result.mode}, tag=${result.tag}, preserved=${result.preservedAssets.length}, replace=${result.replaceAssets.length}, upload=${result.uploadNames.length})`,
      );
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
        `Unknown subcommand "${String(command)}" (expected validate-version, check-marker, check-dispatch, validate-tag-ref, check-environment, preflight, or verify-assets).`,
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
