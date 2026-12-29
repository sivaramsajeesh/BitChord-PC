import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateChecksums, verifyArtifacts } from './verify-stability-artifacts.mjs';
import {
  evaluateReleasePreflight,
  expectedReleaseAssetNames,
  loadExpectedDigests,
  unwrapPaginatedArray,
  validateAssetRecord,
  validateDispatchTrigger,
  validateEnvironmentProtection,
  validateReleaseMarker,
  validateReleaseRecord,
  validateTagRefResponse,
  verifyRemoteReleaseAssets,
} from './release-guards.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./release-guards.mjs', import.meta.url));
const VERSION = '1.12.0-stability.3';
const TAG = `v${VERSION}`;
const VALID_SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const REPO = 'sivaramsajeesh/BitChord-PC';
const REF = 'refs/heads/stability';

let tempRoot = '';
let installersDir = '';
let manifestPath = '';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function writeFullSet(dir, version = VERSION) {
  const names = [
    `BitChord-Stability-${version}-win-x64.exe`,
    `BitChord-Stability-${version}-linux-amd64.deb`,
    `BitChord-Stability-${version}-linux-x86_64.AppImage`,
    `BitChord-Stability-${version}-mac-arm64.dmg`,
    `BitChord-Stability-${version}-mac-x64.dmg`,
  ];
  for (const name of names) {
    writeFileSync(join(dir, name), `payload:${name}`);
  }
  return names;
}

function seedInstallersAndManifest(version = VERSION) {
  writeFullSet(installersDir, version);
  const verified = verifyArtifacts({ dir: installersDir, expectedVersion: version });
  generateChecksums(verified, manifestPath, installersDir);
  return loadExpectedDigests(installersDir, manifestPath, version);
}

function makeRemoteAssetsFromDigests(digestMap) {
  return [...digestMap.entries()].map(([name, digest], idx) => ({
    id: 100 + idx,
    name,
    state: 'uploaded',
    digest,
  }));
}

function makeValidRelease(overrides = {}) {
  const id = overrides.id ?? 99;
  return {
    id,
    tag_name: TAG,
    draft: true,
    prerelease: true,
    target_commitish: VALID_SHA,
    url: `https://api.github.com/repos/${REPO}/releases/${id}`,
    assets: [],
    ...overrides,
  };
}

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'bitchord-release-guards-'));
  installersDir = join(tempRoot, 'installers');
  manifestPath = join(tempRoot, 'SHA256SUMS');
  mkdirSync(installersDir, { recursive: true });
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('Defect C — strict release trigger validation', () => {
  it('accepts exact version-pinned subject line and detects Recover-Draft-Replace trailer', () => {
    const clean = validateReleaseMarker(`release(stability): v${VERSION}`, { expectedVersion: VERSION, parentCount: 1 });
    assert.equal(clean.requested, true);
    assert.equal(clean.version, VERSION);
    assert.equal(clean.allowDraftReplace, false);

    const withTrailer = validateReleaseMarker(
      `release(stability): v${VERSION}\n\nRecover interrupted draft.\n\nRecover-Draft-Replace: v${VERSION}\n`,
      { expectedVersion: VERSION, parentCount: 1 },
    );
    assert.equal(withTrailer.requested, true);
    assert.equal(withTrailer.allowDraftReplace, true);

    const wrongTrailer = validateReleaseMarker(
      `release(stability): v${VERSION}\n\nRecover-Draft-Replace: v1.12.0-stability.2`,
      { expectedVersion: VERSION },
    );
    assert.equal(wrongTrailer.requested, true);
    assert.equal(wrongTrailer.allowDraftReplace, false);
  });

  it('rejects body-only, legacy, quoted, revert, merge, multiline, and docs triggers', () => {
    const nonTriggers = [
      '',
      'chore: update docs',
      'Update example in documentation\n\n[stability-release]',
      '"[stability-release]"',
      '`[stability-release]`',
      '> [stability-release]',
      'feat: something [stability-release]',
      '[stability-release]',
      `Revert "release(stability): v${VERSION}"`,
      `Merge branch 'x' into stability`,
      `docs: notes\n\nrelease(stability): v${VERSION}`,
      `docs: mention release(stability): v${VERSION}`,
      `release(stability): v${VERSION} extra`,
      `  release(stability): v${VERSION}`,
    ];
    for (const msg of nonTriggers) {
      const res = validateReleaseMarker(msg, { expectedVersion: VERSION });
      assert.equal(res.requested, false, `expected requested=false for ${JSON.stringify(msg)}`);
    }

    const mergeParent = validateReleaseMarker(`release(stability): v${VERSION}`, {
      expectedVersion: VERSION,
      parentCount: 2,
    });
    assert.equal(mergeParent.requested, false);
    assert.match(mergeParent.reason, /merge/i);
  });

  it('throws loudly on mismatched or malformed version in exact release subject', () => {
    assert.throws(
      () => validateReleaseMarker('release(stability): v1.12.0-stability.2', { expectedVersion: VERSION }),
      /does not match/i,
    );
    assert.throws(
      () => validateReleaseMarker('release(stability): v1.12.0', { expectedVersion: VERSION }),
      /prerelease/i,
    );
    assert.throws(
      () => validateReleaseMarker('release(stability): v1.12.0--1', { expectedVersion: VERSION }),
      /invalid.*version/i,
    );
  });

  it('validates workflow_dispatch confirmation version', () => {
    assert.deepEqual(validateDispatchTrigger({ version: VERSION, confirmVersion: VERSION }), {
      requested: true,
      version: VERSION,
      allowDraftReplace: false,
      reason: 'Dispatch confirmation version matched.',
    });
    assert.throws(
      () => validateDispatchTrigger({ version: VERSION, confirmVersion: '1.12.0-stability.2' }),
      /does not match/i,
    );
    assert.throws(
      () => validateDispatchTrigger({ version: '1.12.0', confirmVersion: '1.12.0' }),
      /prerelease/i,
    );
  });
});

describe('Defect A — safe draft recovery (no blind deletions)', () => {
  const base = {
    version: VERSION,
    sha: VALID_SHA,
    repository: REPO,
    ref: REF,
    commitMessage: `release(stability): v${VERSION}`,
    tagExists: false,
    releases: [],
  };

  it('returns create-draft with all 6 expected upload names', () => {
    const res = evaluateReleasePreflight(base);
    assert.equal(res.mode, 'create-draft');
    assert.deepEqual(res.preservedAssets, []);
    assert.deepEqual(res.replaceAssets, []);
    assert.deepEqual(res.uploadNames, expectedReleaseAssetNames(VERSION));
  });

  it('refuses unknown draft assets and duplicate draft assets', () => {
    const digests = seedInstallersAndManifest();
    const withManual = makeValidRelease({
      assets: [{ id: 1, name: 'manual-notes.txt', state: 'uploaded', digest: `sha256:${'a'.repeat(64)}` }],
    });
    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [withManual], expectedDigests: digests }),
      /Unexpected draft asset "manual-notes\.txt"/,
    );

    const names = expectedReleaseAssetNames(VERSION);
    const dupAssets = makeValidRelease({
      assets: [
        { id: 1, name: names[0], state: 'uploaded', digest: digests.get(names[0]) },
        { id: 2, name: names[0], state: 'uploaded', digest: digests.get(names[0]) },
      ],
    });
    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [dupAssets], expectedDigests: digests }),
      /Duplicate draft asset/,
    );
  });

  it('preserves matching uploaded assets and resumes missing assets without deletion', () => {
    const digests = seedInstallersAndManifest();
    const allAssets = makeRemoteAssetsFromDigests(digests);
    const existing = allAssets.slice(0, 4);
    const missingNames = allAssets.slice(4).map((a) => a.name).sort();

    const res = evaluateReleasePreflight({
      ...base,
      releases: [makeValidRelease({ assets: existing })],
      expectedDigests: digests,
    });
    assert.equal(res.mode, 'recover-draft');
    assert.equal(res.preservedAssets.length, 4);
    assert.deepEqual(res.replaceAssets, []);
    assert.deepEqual(res.uploadNames, missingNames);
  });

  it('blocks mismatched or interrupted known assets without authorization and allows replacement with authorization', () => {
    const digests = seedInstallersAndManifest();
    const allAssets = makeRemoteAssetsFromDigests(digests);
    const badAssets = allAssets.map((a, idx) =>
      idx === 0
        ? { ...a, state: 'starter', digest: null }
        : idx === 1
          ? { ...a, digest: `sha256:${'0'.repeat(64)}` }
          : a,
    );

    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [makeValidRelease({ assets: badAssets })], expectedDigests: digests }),
      /explicit recovery authorization/i,
    );

    const authorized = evaluateReleasePreflight({
      ...base,
      allowDraftReplace: true,
      releases: [makeValidRelease({ assets: badAssets })],
      expectedDigests: digests,
    });
    assert.equal(authorized.preservedAssets.length, 4);
    assert.deepEqual(
      authorized.replaceAssets.map((a) => a.name).sort(),
      [allAssets[0].name, allAssets[1].name].sort(),
    );
    assert.deepEqual(
      authorized.uploadNames.sort(),
      [allAssets[0].name, allAssets[1].name].sort(),
    );

    // Also works via exact body trailer on push.
    const viaTrailer = evaluateReleasePreflight({
      ...base,
      commitMessage: `release(stability): v${VERSION}\n\nRecover-Draft-Replace: v${VERSION}`,
      releases: [makeValidRelease({ assets: badAssets })],
      expectedDigests: digests,
    });
    assert.equal(viaTrailer.replaceAssets.length, 2);
  });

  it('always rejects published releases, existing tags, wrong-SHA drafts, and non-prerelease drafts', () => {
    assert.throws(() => evaluateReleasePreflight({ ...base, tagExists: true }), /already exists/i);
    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [makeValidRelease({ draft: false })] }),
      /published/i,
    );
    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [makeValidRelease({ target_commitish: OTHER_SHA })] }),
      /target_commitish/i,
    );
    assert.throws(
      () => evaluateReleasePreflight({ ...base, releases: [makeValidRelease({ prerelease: false })] }),
      /prerelease/i,
    );
  });
});

describe('Defect B — strict GitHub API schema validation', () => {
  it('rejects malformed paginated arrays and release records', () => {
    assert.throws(() => unwrapPaginatedArray({}, 'releases'), /array/i);
    assert.throws(() => unwrapPaginatedArray([[], {}], 'releases'), /mix/i);
    assert.throws(() => unwrapPaginatedArray([null], 'releases'), /object/i);
    assert.throws(() => unwrapPaginatedArray([[[]]], 'releases'), /object/i);

    assert.throws(() => validateReleaseRecord({}, 0, REPO), /id/i);
    assert.throws(() => validateReleaseRecord({ id: 1 }, 0, REPO), /tag_name/i);
    assert.throws(() => validateReleaseRecord(makeValidRelease({ draft: 'true' }), 0, REPO), /draft/i);
    assert.throws(() => validateReleaseRecord(makeValidRelease({ prerelease: 1 }), 0, REPO), /prerelease/i);
    assert.throws(() => validateReleaseRecord(makeValidRelease({ target_commitish: '' }), 0, REPO), /target_commitish/i);
    assert.throws(
      () => validateReleaseRecord(makeValidRelease({ url: `https://api.github.com/repos/TeamBitChord/BitChord-PC/releases/99` }), 0, REPO),
      /url/i,
    );
    assert.throws(() => validateReleaseRecord(makeValidRelease({ assets: null }), 0, REPO), /assets/i);

    assert.throws(() => validateAssetRecord({ id: 0, name: 'a', state: 'uploaded', digest: null }, 0), /id/i);
    assert.throws(() => validateAssetRecord({ id: 1, name: '../x', state: 'uploaded', digest: null }, 0), /name/i);
    assert.throws(() => validateAssetRecord({ id: 1, name: 'a', state: 'deleted', digest: null }, 0), /state/i);
    assert.throws(() => validateAssetRecord({ id: 1, name: 'a', state: 'uploaded', digest: `sha256:${'A'.repeat(64)}` }, 0), /digest/i);
    assert.throws(() => validateAssetRecord({ id: 1, name: 'a', state: 'uploaded', digest: undefined }, 0), /digest/i);
  });

  it('rejects duplicate release IDs and ambiguous tag matches across paginated responses', () => {
    const base = {
      version: VERSION,
      sha: VALID_SHA,
      repository: REPO,
      ref: REF,
      commitMessage: `release(stability): v${VERSION}`,
      tagExists: false,
    };

    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [[makeValidRelease({ id: 50, tag_name: 'v1.12.0-stability.1' })], [makeValidRelease({ id: 50, tag_name: 'v1.12.0-stability.2' })]],
        }),
      /duplicate release id/i,
    );
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [makeValidRelease({ id: 1, draft: true }), makeValidRelease({ id: 2, draft: false })],
        }),
      /multiple releases/i,
    );
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [makeValidRelease({ id: 1, draft: true }), makeValidRelease({ id: 2, draft: true })],
        }),
      /multiple releases/i,
    );
  });

  it('validates tag ref responses strictly', () => {
    assert.deepEqual(
      validateTagRefResponse({ ref: { ref: `refs/tags/${TAG}`, object: { sha: VALID_SHA } }, expectedTag: TAG }),
      { ref: `refs/tags/${TAG}`, sha: VALID_SHA },
    );
    assert.throws(() => validateTagRefResponse({ ref: null, expectedTag: TAG }), /object/i);
    assert.throws(() => validateTagRefResponse({ ref: { ref: 'refs/tags/other', object: { sha: VALID_SHA } }, expectedTag: TAG }), /mismatch/i);
    assert.throws(() => validateTagRefResponse({ ref: { ref: `refs/tags/${TAG}`, object: { sha: 'bad' } }, expectedTag: TAG }), /sha/i);
  });
});

describe('Defect D — environment protection validation', () => {
  const validEnv = {
    name: 'stability-release',
    protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 1, login: 'owner' } }] }],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  };

  const rule = { id: 1, name: 'stability', type: 'branch' };
  const pages = (...rules) => [{ total_count: rules.length, branch_policies: rules }];
  const withReviewer = (reviewer) => ({
    ...validEnv,
    protection_rules: [{ type: 'required_reviewers', reviewers: [reviewer] }],
  });

  it('accepts the gh --paginate --slurp response for a single stability branch rule', () => {
    const res = validateEnvironmentProtection({
      environment: validEnv,
      customBranchPolicies: pages(rule),
    });
    assert.equal(res.ok, true);
    assert.equal(res.reviewerCount, 1);
  });

  it('checks the actual shell guard with offline gh responses and propagates API errors', () => {
    const run = (policies, fail = '') => spawnSync('bash', ['-c', `
      gh() {
        case "$*" in
          "api /repos/$GITHUB_REPOSITORY/environments/stability-release")
            [[ "$FAIL" != env ]] || return 22
            echo "$ENV_JSON" ;;
          "api --paginate --slurp /repos/$GITHUB_REPOSITORY/environments/stability-release/deployment-branch-policies")
            [[ "$FAIL" != policy ]] || return 23
            echo "$POLICY_JSON" ;;
          *) return 99 ;;
        esac
      }
      source scripts/check-release-environment.sh
    `], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: { PATH: process.env.PATH, RUNNER_TEMP: tempRoot, GITHUB_REPOSITORY: REPO,
        ENV_JSON: JSON.stringify(validEnv), POLICY_JSON: JSON.stringify(policies), FAIL: fail },
    }).status;
    assert.equal(run(pages(rule)), 0);
    assert.equal(run(pages(rule), 'env'), 22);
    assert.equal(run(pages(rule), 'policy'), 23);
    assert.equal(run(pages(rule, { ...rule, id: 2, name: 'main' })), 1);
  });

  it('accepts a team reviewer and a legacy policy without a type', () => {
    const result = validateEnvironmentProtection({
      environment: withReviewer({ type: 'Team', reviewer: { id: 42 } }),
      customBranchPolicies: pages({ id: 2, name: 'stability' }),
    });
    assert.equal(result.ok, true);
  });

  it('rejects malformed reviewers even with a restricted deployment branch', () => {
    for (const reviewer of [null, {}, { type: 'User' }, { type: 'Team', reviewer: { id: 0 } },
      { type: 'Other', reviewer: { id: 1 } }, { type: 'User', reviewer: { id: '1' } }]) {
      assert.throws(
        () => validateEnvironmentProtection({ environment: withReviewer(reviewer), customBranchPolicies: pages(rule) }),
        /reviewer/i,
      );
    }
  });

  it('rejects missing, malformed, inconsistent and overly broad policy responses', () => {
    const main = { ...rule, id: 2, name: 'main' };
    const tag = { ...rule, id: 3, type: 'tag' };
    for (const customBranchPolicies of [
      undefined, null, [], [null], [{}], [rule], [[rule]], pages(),
      [{ total_count: 1, branch_policies: null }],
      [{ total_count: 2, branch_policies: [rule] }],
      [{ total_count: '1', branch_policies: [rule] }],
      [{ total_count: 1, branch_policies: [rule, main] }],
      [{ total_count: 2, branch_policies: [rule] }, { total_count: 2, branch_policies: [main] }],
      pages(null), pages(tag), pages(rule, tag), pages(rule, main),
    ]) {
      assert.throws(
        () => validateEnvironmentProtection({ environment: validEnv, customBranchPolicies }),
        /stability|policy|policies|branch/i,
        JSON.stringify(customBranchPolicies),
      );
    }
    assert.throws(() => validateEnvironmentProtection({
      environment: { ...validEnv, deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } },
    }), /stability|policy|policies|branch/i);
  });

  it('rejects missing environment, missing reviewers, empty reviewers, unrestricted branches, and wildcards', () => {
    assert.throws(() => validateEnvironmentProtection({ environment: null }), /object/i);
    assert.throws(() => validateEnvironmentProtection({ environment: { ...validEnv, name: 'other' } }), /name/i);
    assert.throws(() => validateEnvironmentProtection({ environment: { ...validEnv, protection_rules: [] } }), /reviewer/i);
    assert.throws(
      () => validateEnvironmentProtection({ environment: { ...validEnv, protection_rules: [{ type: 'required_reviewers', reviewers: [] }] } }),
      /reviewer/i,
    );
    assert.throws(
      () => validateEnvironmentProtection({ environment: { ...validEnv, deployment_branch_policy: null } }),
      /restrict|stability|policy|policies|branch/i,
    );
    assert.throws(
      () =>
        validateEnvironmentProtection({
          environment: { ...validEnv, deployment_branch_policy: { protected_branches: false, custom_branch_policies: false } },
        }),
      /restrict|stability|policy|policies|branch/i,
    );
    assert.throws(
      () => validateEnvironmentProtection({ environment: validEnv, customBranchPolicies: pages({ ...rule, name: '*' }) }),
      /stability|policy|policies|branch/i,
    );
    assert.throws(
      () => validateEnvironmentProtection({ environment: validEnv, customBranchPolicies: pages({ ...rule, name: 'main' }) }),
      /stability/i,
    );
  });
});

describe('verifyRemoteReleaseAssets', () => {
  it('accepts exact 6 uploaded assets (flat and --slurp) and rejects bad state/digest/count/duplicates', () => {
    const digests = seedInstallersAndManifest();
    const assets = makeRemoteAssetsFromDigests(digests);

    assert.equal(
      verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: VERSION, assets }).count,
      6,
    );
    assert.equal(
      verifyRemoteReleaseAssets({
        dir: installersDir,
        manifestPath,
        expectedVersion: VERSION,
        assets: [assets.slice(0, 3), assets.slice(3)],
      }).count,
      6,
    );

    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: VERSION, assets: assets.slice(0, 5) }),
      /count 6/i,
    );
    assert.throws(
      () =>
        verifyRemoteReleaseAssets({
          dir: installersDir,
          manifestPath,
          expectedVersion: VERSION,
          assets: assets.map((a, i) => (i === 0 ? { ...a, state: 'starter' } : a)),
        }),
      /state/i,
    );
    assert.throws(
      () =>
        verifyRemoteReleaseAssets({
          dir: installersDir,
          manifestPath,
          expectedVersion: VERSION,
          assets: assets.map((a, i) => (i === 0 ? { ...a, digest: null } : a)),
        }),
      /digest/i,
    );
    assert.throws(
      () =>
        verifyRemoteReleaseAssets({
          dir: installersDir,
          manifestPath,
          expectedVersion: VERSION,
          assets: assets.map((a, i) => (i === 0 ? { ...a, digest: `sha256:${'0'.repeat(64)}` } : a)),
        }),
      /mismatch/i,
    );
    assert.throws(
      () =>
        verifyRemoteReleaseAssets({
          dir: installersDir,
          manifestPath,
          expectedVersion: VERSION,
          assets: assets.map((a) => (a.name === 'SHA256SUMS' ? { ...a, digest: `sha256:${'0'.repeat(64)}` } : a)),
        }),
      /SHA256SUMS/,
    );
  });
});

describe('release-guards CLI', () => {
  it('supports check-marker, check-dispatch, validate-tag-ref, check-environment, preflight, and verify-assets', () => {
    const digests = seedInstallersAndManifest();
    const msgFile = join(tempRoot, 'msg.txt');
    const outFile = join(tempRoot, 'github_output.txt');
    writeFileSync(msgFile, `release(stability): v${VERSION}\n\nRecover-Draft-Replace: v${VERSION}\n`);

    const marker = spawnSync(
      process.execPath,
      [SCRIPT_PATH, 'check-marker', '--message-file', msgFile, '--expected-version', VERSION, '--parent-count', '1', '--out-output', outFile],
      { encoding: 'utf8' },
    );
    assert.equal(marker.status, 0, marker.stderr);
    assert.equal(readFileSync(outFile, 'utf8'), 'release_requested=true\nallow_draft_replace=true\n');

    assert.equal(
      spawnSync(process.execPath, [SCRIPT_PATH, 'check-dispatch', '--version', VERSION, '--confirm-version', VERSION]).status,
      0,
    );
    assert.notEqual(
      spawnSync(process.execPath, [SCRIPT_PATH, 'check-dispatch', '--version', VERSION, '--confirm-version', '1.12.0-stability.2']).status,
      0,
    );

    const tagFile = join(tempRoot, 'tag.json');
    writeFileSync(tagFile, JSON.stringify({ ref: `refs/tags/${TAG}`, object: { sha: VALID_SHA } }));
    assert.equal(
      spawnSync(process.execPath, [SCRIPT_PATH, 'validate-tag-ref', '--tag-json', tagFile, '--expected-tag', TAG]).status,
      0,
    );

    const envFile = join(tempRoot, 'env.json');
    const polFile = join(tempRoot, 'policies.json');
    writeFileSync(
      envFile,
      JSON.stringify({
        name: 'stability-release',
        protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 1 } }] }],
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      }),
    );
    writeFileSync(polFile, JSON.stringify([{ total_count: 1, branch_policies: [{ id: 1, name: 'stability', type: 'branch' }] }]));
    assert.equal(
      spawnSync(process.execPath, [SCRIPT_PATH, 'check-environment', '--env-json', envFile, '--branch-policies-json', polFile]).status,
      0,
    );

    writeFileSync(polFile, JSON.stringify([{ total_count: 2, branch_policies: [{ id: 1, name: 'stability', type: 'branch' }] }]));
    assert.equal(
      spawnSync(process.execPath, [SCRIPT_PATH, 'check-environment', '--env-json', envFile, '--branch-policies-json', polFile]).status,
      1,
    );

    const releasesFile = join(tempRoot, 'releases.json');
    const preflightOut = join(tempRoot, 'preflight.json');
    writeFileSync(releasesFile, '[]');
    const pf = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        'preflight',
        '--version',
        VERSION,
        '--sha',
        VALID_SHA,
        '--repo',
        REPO,
        '--ref',
        REF,
        '--trigger',
        'dispatch',
        '--confirm-version',
        VERSION,
        '--tag-exists',
        'false',
        '--releases-json',
        releasesFile,
        '--dir',
        installersDir,
        '--manifest',
        manifestPath,
        '--out-json',
        preflightOut,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(pf.status, 0, pf.stderr);
    const parsedPf = JSON.parse(readFileSync(preflightOut, 'utf8'));
    assert.equal(parsedPf.mode, 'create-draft');
    assert.equal(parsedPf.uploadNames.length, 6);

    const assetsFile = join(tempRoot, 'assets.json');
    writeFileSync(assetsFile, JSON.stringify(makeRemoteAssetsFromDigests(digests)));
    assert.equal(
      spawnSync(
        process.execPath,
        [SCRIPT_PATH, 'verify-assets', '--dir', installersDir, '--manifest', manifestPath, '--expected-version', VERSION, '--assets-json', assetsFile],
      ).status,
      0,
    );
  });
});
