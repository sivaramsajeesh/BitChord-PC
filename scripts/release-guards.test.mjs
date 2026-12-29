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
  validateReleaseMarker,
  verifyRemoteReleaseAssets,
} from './release-guards.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./release-guards.mjs', import.meta.url));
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

function writeFullSet(dir, version = '1.12.0-stability.3') {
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

function makeRemoteAssets(version, manifestFile) {
  const names = [
    `BitChord-Stability-${version}-win-x64.exe`,
    `BitChord-Stability-${version}-linux-amd64.deb`,
    `BitChord-Stability-${version}-linux-x86_64.AppImage`,
    `BitChord-Stability-${version}-mac-arm64.dmg`,
    `BitChord-Stability-${version}-mac-x64.dmg`,
  ];
  const assets = names.map((name, i) => ({
    id: i + 1,
    name,
    state: 'uploaded',
    digest: `sha256:${sha256(`payload:${name}`)}`,
  }));
  assets.push({
    id: 6,
    name: 'SHA256SUMS',
    state: 'uploaded',
    digest: `sha256:${sha256(readFileSync(manifestFile))}`,
  });
  return assets;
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

describe('validateReleaseMarker', () => {
  it('accepts exact standalone line or non-revert subject suffix', () => {
    assert.equal(validateReleaseMarker('[stability-release]').requested, true);
    assert.equal(validateReleaseMarker('release: prepare v1.12.0-stability.3\n\n[stability-release]\n').requested, true);
    assert.equal(validateReleaseMarker('release: prepare v1.12.0-stability.3 [stability-release]').requested, true);
    assert.equal(validateReleaseMarker('  [stability-release]  \nbody line').requested, true);
  });

  it('rejects empty, missing, revert, negated/meta, and mid-sentence markers', () => {
    const rejected = [
      '',
      'chore: bump docs only',
      'Revert "release: v1.12.0-stability.3 [stability-release]"',
      'Revert "release"\n\n[stability-release]',
      'docs: explain [stability-release]',
      'ci: do not trigger [stability-release]',
      'ci: test without [stability-release]',
      'ci: avoid [stability-release]',
      'ci: skip [stability-release]',
      'docs: mention [stability-release]',
      'foo [stability-release] bar',
      'release: no-op [stability-release]',
    ];
    for (const msg of rejected) {
      const res = validateReleaseMarker(msg);
      assert.equal(res.requested, false, `expected requested=false for ${JSON.stringify(msg)}`);
      assert.ok(res.reason.length > 0);
    }
  });
});

describe('evaluateReleasePreflight', () => {
  const base = {
    version: '1.12.0-stability.3',
    sha: VALID_SHA,
    repository: REPO,
    ref: REF,
    commitMessage: 'release: v1.12.0-stability.3 [stability-release]',
    tagExists: false,
    releases: [],
  };

  it('returns create-draft for a clean new prerelease', () => {
    assert.deepEqual(evaluateReleasePreflight(base), {
      mode: 'create-draft',
      tag: 'v1.12.0-stability.3',
      releaseId: null,
      apiUrl: null,
      staleAssets: [],
    });
  });

  it('rejects wrong repository, wrong ref, non-prerelease, malformed version, invalid SHA, or unrequested marker', () => {
    assert.throws(() => evaluateReleasePreflight({ ...base, repository: 'TeamBitChord/BitChord-PC' }), /repo/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, ref: 'refs/heads/main' }), /ref/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, version: '1.12.0' }), /prerelease/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, version: 'v1.12.0-stability.3' }), /invalid.*version/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, sha: 'ABCDEF' }), /sha/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, sha: 'A'.repeat(40) }), /sha/i);
    assert.throws(() => evaluateReleasePreflight({ ...base, commitMessage: 'docs: mention [stability-release]' }), /marker/i);
  });

  it('rejects existing tag, published release, different-SHA draft, non-prerelease draft, and duplicate drafts', () => {
    assert.throws(() => evaluateReleasePreflight({ ...base, tagExists: true }), /already exists/i);
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [{ id: 10, tag_name: 'v1.12.0-stability.3', draft: false, prerelease: true, target_commitish: VALID_SHA }],
        }),
      /published/i,
    );
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [{ id: 11, tag_name: 'v1.12.0-stability.3', draft: true, prerelease: true, target_commitish: OTHER_SHA }],
        }),
      /target_commitish|sha/i,
    );
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [{ id: 12, tag_name: 'v1.12.0-stability.3', draft: true, prerelease: false, target_commitish: VALID_SHA }],
        }),
      /prerelease/i,
    );
    assert.throws(
      () =>
        evaluateReleasePreflight({
          ...base,
          releases: [
            { id: 13, tag_name: 'v1.12.0-stability.3', draft: true, prerelease: true, target_commitish: VALID_SHA },
            { id: 14, tag_name: 'v1.12.0-stability.3', draft: true, prerelease: true, target_commitish: VALID_SHA },
          ],
        }),
      /multiple draft/i,
    );
  });

  it('recovers a matching same-SHA prerelease draft and supports --slurp array-of-arrays', () => {
    const slurped = [
      [{ id: 1, tag_name: 'v1.12.0-stability.2', draft: false, prerelease: true, target_commitish: OTHER_SHA }],
      [
        {
          id: 99,
          tag_name: 'v1.12.0-stability.3',
          draft: true,
          prerelease: true,
          target_commitish: VALID_SHA,
          url: 'https://api.github.com/repos/sivaramsajeesh/BitChord-PC/releases/99',
          assets: [
            { id: 501, name: 'old.exe' },
            { id: 502, name: 'SHA256SUMS' },
          ],
        },
      ],
    ];
    assert.deepEqual(evaluateReleasePreflight({ ...base, releases: slurped }), {
      mode: 'recover-draft',
      tag: 'v1.12.0-stability.3',
      releaseId: 99,
      apiUrl: 'https://api.github.com/repos/sivaramsajeesh/BitChord-PC/releases/99',
      staleAssets: [
        { id: 501, name: 'old.exe' },
        { id: 502, name: 'SHA256SUMS' },
      ],
    });
  });
});

describe('verifyRemoteReleaseAssets', () => {
  const version = '1.12.0-stability.3';

  function seedValid() {
    writeFullSet(installersDir, version);
    const verified = verifyArtifacts({ dir: installersDir, expectedVersion: version });
    generateChecksums(verified, manifestPath, installersDir);
    return makeRemoteAssets(version, manifestPath);
  }

  it('accepts exact 6 uploaded assets (flat and --slurp paginated arrays)', () => {
    const assets = seedValid();
    assert.equal(
      verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets }).count,
      6,
    );
    const slurped = [assets.slice(0, 3), assets.slice(3)];
    assert.equal(
      verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: slurped }).count,
      6,
    );
  });

  it('rejects wrong count, bad state, missing/null/uppercase digest, duplicate, extra, and mismatched digests', () => {
    const assets = seedValid();

    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: assets.slice(0, 5) }),
      /count|6/i,
    );
    assert.throws(
      () =>
        verifyRemoteReleaseAssets({
          dir: installersDir,
          manifestPath,
          expectedVersion: version,
          assets: [...assets, { id: 7, name: 'extra.exe', state: 'uploaded', digest: `sha256:${'a'.repeat(64)}` }],
        }),
      /count|6|extra/i,
    );

    const starter = assets.map((a, i) => (i === 0 ? { ...a, state: 'starter' } : a));
    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: starter }),
      /state/i,
    );

    for (const badDigest of [null, undefined, 'a'.repeat(64), `sha256:${'A'.repeat(64)}`]) {
      const broken = assets.map((a, i) => (i === 0 ? { ...a, digest: badDigest } : a));
      assert.throws(
        () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: broken }),
        /digest/i,
      );
    }

    const dup = assets.map((a, i) => (i === 1 ? { ...a, name: assets[0].name } : a));
    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: dup }),
      /duplicate|missing/i,
    );

    const extraSwap = assets.map((a, i) => (i === 0 ? { ...a, name: 'wrong.exe' } : a));
    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: extraSwap }),
      /extra|missing/i,
    );

    const badInstallerDigest = assets.map((a, i) => (i === 0 ? { ...a, digest: `sha256:${'0'.repeat(64)}` } : a));
    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: badInstallerDigest }),
      /mismatch/i,
    );

    const badManifestDigest = assets.map((a) => (a.name === 'SHA256SUMS' ? { ...a, digest: `sha256:${'0'.repeat(64)}` } : a));
    assert.throws(
      () => verifyRemoteReleaseAssets({ dir: installersDir, manifestPath, expectedVersion: version, assets: badManifestDigest }),
      /mismatch.*SHA256SUMS|SHA256SUMS.*mismatch/i,
    );
  });
});

describe('release-guards CLI', () => {
  it('supports validate-version, check-marker, preflight, and verify-assets subcommands', () => {
    const version = '1.12.0-stability.3';
    writeFullSet(installersDir, version);
    const verified = verifyArtifacts({ dir: installersDir, expectedVersion: version });
    generateChecksums(verified, manifestPath, installersDir);

    const msgFile = join(tempRoot, 'msg.txt');
    const outFile = join(tempRoot, 'github_output.txt');
    writeFileSync(msgFile, 'release: v1.12.0-stability.3 [stability-release]');

    assert.equal(
      spawnSync(process.execPath, [SCRIPT_PATH, 'validate-version', '--version', version, '--require-prerelease']).status,
      0,
    );
    assert.notEqual(
      spawnSync(process.execPath, [SCRIPT_PATH, 'validate-version', '--version', '1.12.0', '--require-prerelease']).status,
      0,
    );

    const markerOk = spawnSync(process.execPath, [SCRIPT_PATH, 'check-marker', '--message-file', msgFile, '--out-output', outFile], {
      encoding: 'utf8',
    });
    assert.equal(markerOk.status, 0, markerOk.stderr);
    assert.equal(readFileSync(outFile, 'utf8'), 'release_requested=true\n');

    const releasesFile = join(tempRoot, 'releases.json');
    const preflightOut = join(tempRoot, 'preflight.json');
    writeFileSync(releasesFile, '[]');
    const pf = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        'preflight',
        '--version',
        version,
        '--sha',
        VALID_SHA,
        '--repo',
        REPO,
        '--ref',
        REF,
        '--message-file',
        msgFile,
        '--tag-exists',
        'false',
        '--releases-json',
        releasesFile,
        '--out-json',
        preflightOut,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(pf.status, 0, pf.stderr);
    assert.equal(JSON.parse(readFileSync(preflightOut, 'utf8')).mode, 'create-draft');

    const assetsFile = join(tempRoot, 'assets.json');
    writeFileSync(assetsFile, JSON.stringify(makeRemoteAssets(version, manifestPath)));
    const va = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        'verify-assets',
        '--dir',
        installersDir,
        '--manifest',
        manifestPath,
        '--expected-version',
        version,
        '--assets-json',
        assetsFile,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(va.status, 0, va.stderr);
  });
});
