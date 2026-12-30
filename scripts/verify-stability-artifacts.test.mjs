import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SLOT_SPECS,
  generateChecksums,
  validateSemverVersion,
  verifyArtifacts,
  verifyChecksums,
} from './verify-stability-artifacts.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./verify-stability-artifacts.mjs', import.meta.url));

let tempRoot = '';
let installersDir = '';
let outDir = '';

function writeArtifact(dir, name, content = `payload:${name}`) {
  writeFileSync(join(dir, name), content);
}

function writeFullSet(dir, version = '1.12.0') {
  const names = [
    `BitChord-Stability-${version}-win-x64.exe`,
    `BitChord-Stability-${version}-linux-amd64.deb`,
    `BitChord-Stability-${version}-linux-x86_64.AppImage`,
    `BitChord-Stability-${version}-mac-arm64.dmg`,
    `BitChord-Stability-${version}-mac-x64.dmg`,
  ];
  for (const name of names) writeArtifact(dir, name);
  return names;
}

function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

function hasSha256Sum() {
  const res = spawnSync('sha256sum', ['--version'], { stdio: 'ignore' });
  return res.status === 0;
}

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'bitchord-verify-artifacts-'));
  installersDir = join(tempRoot, 'installers');
  outDir = join(tempRoot, 'out');
  mkdirSync(installersDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('verify-stability-artifacts', () => {
  it('exports all 5 expected artifact slots', () => {
    assert.deepEqual(
      SLOT_SPECS.win.map((s) => s.id),
      ['win-x64'],
    );
    assert.deepEqual(
      SLOT_SPECS.linux.map((s) => s.id),
      ['linux-amd64', 'linux-x86_64'],
    );
    assert.deepEqual(
      SLOT_SPECS.mac.map((s) => s.id),
      ['mac-arm64', 'mac-x64'],
    );
  });

  for (const version of ['1.12.0', '1.12.0-stability.3', '1.12.0-stability.10', '1.12.0-ci.abcdef0', '1.12.0-stability.3-ci.abcdef0']) {
    it(`accepts a valid 5-file set for ${version} and produces/verifies deterministic SHA256SUMS`, () => {
      const names = writeFullSet(installersDir, version);
      const result = verifyArtifacts({ dir: installersDir, expectedVersion: version });
      assert.equal(result.version, version);
      assert.equal(result.files.length, 5);

      const manifestPath = join(outDir, 'SHA256SUMS');
      generateChecksums(result, manifestPath, installersDir);

      const raw = readFileSync(manifestPath, 'utf8');
      const sortedNames = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const expectedContent =
        sortedNames.map((name) => `${sha256Hex(`payload:${name}`)}  ${name}`).join('\n') + '\n';
      assert.equal(raw, expectedContent);

      verifyChecksums(result, manifestPath);

      if (hasSha256Sum()) {
        execFileSync('sha256sum', ['-c', manifestPath], { cwd: installersDir, stdio: 'pipe' });
      }
    });
  }

  it('rejects a missing installer and names the missing slot', () => {
    const names = writeFullSet(installersDir, '1.12.0');
    rmSync(join(installersDir, names[4])); // remove mac-x64.dmg
    assert.throws(
      () => verifyArtifacts({ dir: installersDir }),
      /missing.*mac-x64/i,
    );
  });

  it('rejects duplicate installers for the same slot', () => {
    writeFullSet(installersDir, '1.12.0');
    writeArtifact(installersDir, 'BitChord-Stability-1.12.1-win-x64.exe');
    assert.throws(
      () => verifyArtifacts({ dir: installersDir }),
      /duplicate.*win-x64/i,
    );
  });

  it('rejects a 0-byte installer', () => {
    const names = writeFullSet(installersDir, '1.12.0');
    writeFileSync(join(installersDir, names[0]), '');
    assert.throws(
      () => verifyArtifacts({ dir: installersDir }),
      /empty/i,
    );
  });

  it('rejects unexpected extra files strictly by default', () => {
    const extras = [
      'BitChord-Stability-1.12.0-win-x64.exe.blockmap',
      'latest.yml',
      'BitChord-1.12.0-win-x64.exe',
      '.DS_Store',
      'SHA256SUMS',
    ];
    for (const extra of extras) {
      const subDir = mkdtempSync(join(tempRoot, 'extra-'));
      writeFullSet(subDir, '1.12.0');
      writeArtifact(subDir, extra, 'extra-data');
      assert.throws(
        () => verifyArtifacts({ dir: subDir }),
        /unexpected/i,
        `expected rejection for extra file ${extra}`,
      );
    }
  });

  it('rejects wrong architecture or naming suffixes', () => {
    const names = writeFullSet(installersDir, '1.12.0');
    rmSync(join(installersDir, names[1])); // linux-amd64.deb
    writeArtifact(installersDir, 'BitChord-Stability-1.12.0-linux-x64.deb');
    assert.throws(() => verifyArtifacts({ dir: installersDir }), /unexpected/i);

    const macSub = mkdtempSync(join(tempRoot, 'wrong-mac-'));
    const macNames = writeFullSet(macSub, '1.12.0');
    rmSync(join(macSub, macNames[4]));
    writeArtifact(macSub, 'BitChord-Stability-1.12.0-mac-x86_64.dmg');
    assert.throws(() => verifyArtifacts({ dir: macSub }), /unexpected/i);
  });

  it('rejects symlinks even when pointing to a valid non-empty target', () => {
    const names = writeFullSet(installersDir, '1.12.0');
    const outsideTarget = join(tempRoot, 'real-exe.bin');
    writeFileSync(outsideTarget, 'real-bytes');
    const slotFile = join(installersDir, names[0]);
    rmSync(slotFile);
    symlinkSync(outsideTarget, slotFile);
    assert.throws(() => verifyArtifacts({ dir: installersDir }), /symlink/i);
  });

  it('rejects subdirectories inside installers dir', () => {
    writeFullSet(installersDir, '1.12.0');
    mkdirSync(join(installersDir, 'nested'));
    assert.throws(() => verifyArtifacts({ dir: installersDir }), /directory/i);
  });

  it('rejects cross-target version mismatch', () => {
    writeFullSet(installersDir, '1.12.0');
    rmSync(join(installersDir, 'BitChord-Stability-1.12.0-mac-x64.dmg'));
    writeArtifact(installersDir, 'BitChord-Stability-1.12.0-ci.abcdef0-mac-x64.dmg');
    assert.throws(() => verifyArtifacts({ dir: installersDir }), /version mismatch/i);
  });

  it('rejects mismatch against --expected-version and rejects invalid version strings', () => {
    writeFullSet(installersDir, '1.12.0');
    assert.throws(
      () => verifyArtifacts({ dir: installersDir, expectedVersion: '1.12.0-ci.abcdef0' }),
      /expected version/i,
    );
    const badVersions = [
      'v1.12.0',
      'V1.12.0',
      '01.2.3',
      '1.02.3',
      '1.2.0-01',
      '1.12.0-',
      '1.12.0-stability.',
      '1.12.0--1',
      '1.12.0-stability..1',
      '1.12.0+build',
    ];
    for (const badVersion of badVersions) {
      assert.throws(
        () => verifyArtifacts({ dir: installersDir, expectedVersion: badVersion }),
        /invalid.*version/i,
        `expected rejection for --expected-version ${badVersion}`,
      );
      assert.throws(
        () => validateSemverVersion(badVersion),
        /invalid.*version/i,
        `expected validateSemverVersion rejection for ${badVersion}`,
      );
    }
    assert.throws(
      () => validateSemverVersion('1.12.0', { requirePrerelease: true }),
      /prerelease/i,
    );
    assert.equal(validateSemverVersion('1.12.0-stability.10', { requirePrerelease: true }), '1.12.0-stability.10');
    assert.equal(validateSemverVersion('1.12.0-stability.3-ci.abcdef0', { requirePrerelease: true }), '1.12.0-stability.3-ci.abcdef0');
    const badSub = mkdtempSync(join(tempRoot, 'bad-ver-'));
    writeFullSet(badSub, 'v1.12.0');
    assert.throws(() => verifyArtifacts({ dir: badSub }), /invalid.*version/i);
  });

  it('rejects spoofed double-suffix filename under --expected-version', () => {
    writeFullSet(installersDir, '1.12.0');
    rmSync(join(installersDir, 'BitChord-Stability-1.12.0-win-x64.exe'));
    writeArtifact(installersDir, 'BitChord-Stability-1.12.0-win-x64-win-x64.exe');
    assert.throws(
      () => verifyArtifacts({ dir: installersDir, expectedVersion: '1.12.0' }),
      /version mismatch/i,
    );
  });

  it('allows only the matching builder icon cache during per-platform verification', () => {
    for (const [target, cache, wrong, names] of [
      ['win', '.icon-ico', '.icon-icns', ['win-x64.exe']],
      ['mac', '.icon-icns', '.icon-ico', ['mac-arm64.dmg', 'mac-x64.dmg']],
    ]) {
      const dir = mkdtempSync(join(tempRoot, 'icon-cache-'));
      for (const name of names) writeArtifact(dir, `BitChord-Stability-1.12.0-${name}`);
      mkdirSync(join(dir, cache));
      assert.equal(verifyArtifacts({ dir, target, allowBuilderExtras: true }).files.length, names.length);
      assert.throws(() => verifyArtifacts({ dir, target }), /unexpected directory/i);
      mkdirSync(join(dir, wrong));
      assert.throws(() => verifyArtifacts({ dir, target, allowBuilderExtras: true }), /unexpected directory/i);
    }
    const dir = mkdtempSync(join(tempRoot, 'strict-icons-'));
    writeFullSet(dir, '1.12.0');
    mkdirSync(join(dir, '.icon-ico'));
    assert.throws(() => verifyArtifacts({ dir, allowBuilderExtras: true }), /unexpected directory/i);
  });

  it('supports target-specific checks with --allow-builder-extras while staying strict on installers', () => {
    const winDir = mkdtempSync(join(tempRoot, 'win-release-'));
    writeArtifact(winDir, 'BitChord-Stability-1.12.0-ci.abcdef0-win-x64.exe');
    writeArtifact(winDir, 'BitChord-Stability-1.12.0-ci.abcdef0-win-x64.exe.blockmap', 'bm');
    writeArtifact(winDir, 'latest.yml', 'version: 1.12.0-ci.abcdef0');
    writeArtifact(winDir, 'builder-debug.yml', 'debug');
    writeArtifact(winDir, 'builder-effective-config.yaml', 'cfg');
    mkdirSync(join(winDir, 'win-unpacked'));

    const res = verifyArtifacts({
      dir: winDir,
      target: 'win',
      expectedVersion: '1.12.0-ci.abcdef0',
      allowBuilderExtras: true,
    });
    assert.equal(res.files.length, 1);

    // Without --allow-builder-extras it fails strictly.
    assert.throws(
      () => verifyArtifacts({ dir: winDir, target: 'win', expectedVersion: '1.12.0-ci.abcdef0' }),
      /unexpected/i,
    );

    // Even with --allow-builder-extras, wrong-version, empty, duplicate, or missing fail.
    const badWin = mkdtempSync(join(tempRoot, 'win-bad-'));
    writeArtifact(badWin, 'BitChord-Stability-1.12.0-win-x64.exe', '');
    writeArtifact(badWin, 'latest.yml', 'x');
    assert.throws(
      () => verifyArtifacts({ dir: badWin, target: 'win', allowBuilderExtras: true }),
      /empty/i,
    );

    const macDir = mkdtempSync(join(tempRoot, 'mac-release-'));
    writeArtifact(macDir, 'BitChord-Stability-1.12.0-ci.abcdef0-mac-arm64.dmg');
    writeArtifact(macDir, 'BitChord-Stability-1.12.0-ci.abcdef0-mac-x64.dmg');
    writeArtifact(macDir, 'latest-mac.yml', 'x');
    mkdirSync(join(macDir, 'mac-arm64'));
    mkdirSync(join(macDir, 'mac'));
    assert.equal(
      verifyArtifacts({
        dir: macDir,
        target: 'mac',
        expectedVersion: '1.12.0-ci.abcdef0',
        allowBuilderExtras: true,
      }).files.length,
      2,
    );

    // Missing one mac arch still fails.
    rmSync(join(macDir, 'BitChord-Stability-1.12.0-ci.abcdef0-mac-x64.dmg'));
    assert.throws(
      () =>
        verifyArtifacts({
          dir: macDir,
          target: 'mac',
          expectedVersion: '1.12.0-ci.abcdef0',
          allowBuilderExtras: true,
        }),
      /missing.*mac-x64/i,
    );

    // --allow-builder-extras is ignored / rejected for --target all.
    const allDir = mkdtempSync(join(tempRoot, 'all-extras-'));
    writeFullSet(allDir, '1.12.0');
    writeArtifact(allDir, 'latest.yml', 'x');
    assert.throws(
      () => verifyArtifacts({ dir: allDir, target: 'all', allowBuilderExtras: true }),
      /unexpected/i,
    );
  });

  it('rejects tampered, missing, duplicate, extra, and malformed manifest lines in --check', () => {
    const names = writeFullSet(installersDir, '1.12.0');
    const result = verifyArtifacts({ dir: installersDir });
    const manifestPath = join(outDir, 'SHA256SUMS');
    generateChecksums(result, manifestPath, installersDir);
    const validLines = readFileSync(manifestPath, 'utf8').trimEnd().split('\n');

    // Tampered digest
    const tampered = [...validLines];
    tampered[0] = `${'0'.repeat(64)}  ${tampered[0].slice(66)}`;
    writeFileSync(manifestPath, tampered.join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /mismatch/i);

    // Missing line
    writeFileSync(manifestPath, validLines.slice(0, 4).join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /missing/i);

    // Duplicate line
    writeFileSync(manifestPath, [...validLines, validLines[0]].join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /duplicate/i);

    // Extra line
    writeFileSync(manifestPath, [...validLines, `${'a'.repeat(64)}  extra.exe`].join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /unexpected|extra/i);

    // Malformed line (single space / CRLF / blank line)
    writeFileSync(manifestPath, validLines.join('\n').replace('  ', ' ') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /malformed/i);

    writeFileSync(manifestPath, validLines.join('\r\n') + '\r\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /malformed|CR/i);

    writeFileSync(manifestPath, validLines.slice(0, 2).join('\n') + '\n\n' + validLines.slice(2).join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /malformed|blank/i);

    // Uppercase hex digest
    const upper = [...validLines];
    upper[0] = upper[0].slice(0, 64).toUpperCase() + upper[0].slice(64);
    writeFileSync(manifestPath, upper.join('\n') + '\n');
    assert.throws(() => verifyChecksums(result, manifestPath), /malformed/i);

    // Missing trailing LF
    writeFileSync(manifestPath, validLines.join('\n'));
    assert.throws(() => verifyChecksums(result, manifestPath), /malformed|trailing LF/i);

    assert.equal(names.length, 5);
  });

  it('refuses to write --out inside the scanned --dir', () => {
    writeFullSet(installersDir, '1.12.0');
    const result = verifyArtifacts({ dir: installersDir });
    assert.throws(
      () => generateChecksums(result, join(installersDir, 'SHA256SUMS'), installersDir),
      /inside|--dir/i,
    );
  });

  it('supports CLI end-to-end exit 0 and non-zero', () => {
    writeFullSet(installersDir, '1.12.0-ci.1234567');
    const manifestPath = join(outDir, 'SHA256SUMS');

    const okGen = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        '--dir',
        installersDir,
        '--expected-version',
        '1.12.0-ci.1234567',
        '--out',
        manifestPath,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(okGen.status, 0, okGen.stderr);

    const okCheck = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        '--dir',
        installersDir,
        '--expected-version',
        '1.12.0-ci.1234567',
        '--check',
        manifestPath,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(okCheck.status, 0, okCheck.stderr);

    const badOut = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        '--dir',
        installersDir,
        '--out',
        resolve(installersDir, 'SHA256SUMS'),
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(badOut.status, 0);
    assert.match(badOut.stderr, /inside|--dir/i);

    const badMissing = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--dir', installersDir, '--expected-version', '9.9.9'],
      { encoding: 'utf8' },
    );
    assert.notEqual(badMissing.status, 0);
    assert.match(badMissing.stderr, /expected version/i);
  });

  it('runs main() when invoked through a symlinked directory', () => {
    const linkDir = join(tempRoot, 'scripts-link');
    symlinkSync(resolve(SCRIPT_PATH, '..'), linkDir);
    const res = spawnSync(process.execPath, [join(linkDir, 'verify-stability-artifacts.mjs')], {
      encoding: 'utf8',
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Missing required --dir/);
  });
});
