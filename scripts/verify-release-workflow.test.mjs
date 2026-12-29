import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { validateSemverVersion } from './verify-stability-artifacts.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const STABILITY_YML_PATH = resolve(REPO_ROOT, '.github/workflows/stability.yml');
const BUILD_YML_PATH = resolve(REPO_ROOT, '.github/workflows/stability-build.yml');

function loadYaml(filePath) {
  const json = execFileSync(
    'python3',
    ['-c', 'import json, sys, yaml; print(json.dumps(yaml.safe_load(open(sys.argv[1], encoding="utf-8"))))', filePath],
    { encoding: 'utf8' },
  );
  return JSON.parse(json);
}

const stabilityText = readFileSync(STABILITY_YML_PATH, 'utf8');
const stability = loadYaml(STABILITY_YML_PATH);
const buildOnly = loadYaml(BUILD_YML_PATH);

describe('.github/workflows/stability.yml structural invariants', () => {
  it('parses both workflows and pins VERSION to valid prerelease 1.12.0-stability.3', () => {
    assert.equal(stability.env.VERSION, '1.12.0-stability.3');
    assert.equal(validateSemverVersion(stability.env.VERSION, { requirePrerelease: true }), '1.12.0-stability.3');
    assert.ok(buildOnly.jobs?.build);
  });

  it('defines the exact 4-stage pipeline graph: preflight -> package -> verify -> publish', () => {
    assert.deepEqual(Object.keys(stability.jobs), ['preflight', 'package', 'verify', 'publish']);
    assert.equal(stability.jobs.preflight.needs, undefined);
    assert.equal(stability.jobs.package.needs, 'preflight');
    assert.deepEqual(stability.jobs.verify.needs, ['preflight', 'package']);
    assert.deepEqual(stability.jobs.publish.needs, ['preflight', 'verify']);
  });

  it('triggers only on stability branch edits to stability.yml and never cancels publication', () => {
    const triggers = stability.on ?? stability['true'];
    assert.deepEqual(triggers, {
      push: {
        branches: ['stability'],
        paths: ['.github/workflows/stability.yml'],
      },
    });
    assert.deepEqual(stability.concurrency, {
      group: 'stability-prerelease',
      'cancel-in-progress': false,
    });
    assert.deepEqual(stability.jobs.publish.concurrency, {
      group: 'stability-release-publish',
      'cancel-in-progress': false,
    });
  });

  it('scopes contents: write strictly to publish and guards all 4 jobs by repo and branch', () => {
    assert.deepEqual(stability.permissions, { contents: 'read' });
    assert.equal(stability.jobs.preflight.permissions, undefined);
    assert.equal(stability.jobs.package.permissions, undefined);
    assert.deepEqual(stability.jobs.verify.permissions, { contents: 'read' });
    assert.deepEqual(stability.jobs.publish.permissions, { contents: 'write' });
    assert.equal(stability.jobs.publish.environment, 'stability-release');

    for (const jobName of ['preflight', 'package', 'verify', 'publish']) {
      const cond = stability.jobs[jobName].if;
      assert.match(cond, /github\.repository == 'sivaramsajeesh\/BitChord-PC'/);
      assert.match(cond, /github\.ref == 'refs\/heads\/stability'/);
    }
    for (const jobName of ['package', 'verify', 'publish']) {
      assert.match(stability.jobs[jobName].if, /needs\.preflight\.outputs\.release_requested == 'true'/);
    }
  });

  it('forbids raw substring marker checks, direct commit interpolation, and ./* release uploads', () => {
    assert.doesNotMatch(stabilityText, /contains\(\s*github\.event\.head_commit\.message/);
    assert.doesNotMatch(stabilityText, /gh release create[^\n]*\.\/\*/);
    assert.doesNotMatch(stabilityText, /printf[^\n]*\$\{\{\s*github\.event\.head_commit\.message/);
  });

  it('sets timeout-minutes and defaults.run.shell: bash on every job', () => {
    for (const jobName of ['preflight', 'package', 'verify', 'publish']) {
      const job = stability.jobs[jobName];
      if (jobName === 'package') {
        assert.equal(job['timeout-minutes'], '${{ matrix.timeout_minutes }}');
        for (const leg of job.strategy.matrix.include) {
          assert.equal(typeof leg.timeout_minutes, 'number', `${leg.target} missing timeout_minutes`);
          assert.ok(leg.timeout_minutes > 0 && leg.timeout_minutes <= 60, `${leg.target} timeout out of bounds`);
        }
      } else {
        assert.equal(typeof job['timeout-minutes'], 'number', `${jobName} missing timeout-minutes`);
        assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 60, `${jobName} timeout out of bounds`);
      }
      assert.equal(job.defaults?.run?.shell, 'bash', `${jobName} missing shell: bash`);
    }
  });

  it('disables package-manager-cache on dependency-free setup-node jobs and matches package setup parity', () => {
    for (const jobName of ['preflight', 'verify', 'publish']) {
      const nodeStep = stability.jobs[jobName].steps.find((s) => s.uses === 'actions/setup-node@v5');
      assert.ok(nodeStep, `${jobName} missing actions/setup-node@v5`);
      assert.equal(nodeStep.with['node-version'], 24, `${jobName} must use node-version: 24`);
      assert.equal(
        nodeStep.with['package-manager-cache'],
        false,
        `${jobName} must set package-manager-cache: false`,
      );
    }

    const pkgSteps = stability.jobs.package.steps;
    const buildSteps = buildOnly.jobs.build.steps;

    const findUses = (steps, prefix) => steps.findIndex((s) => typeof s.uses === 'string' && s.uses.startsWith(prefix));
    const pnpmIdx = findUses(pkgSteps, 'pnpm/action-setup@v4');
    const nodeIdx = findUses(pkgSteps, 'actions/setup-node@v5');
    assert.ok(pnpmIdx >= 0, 'package missing pnpm/action-setup@v4');
    assert.ok(nodeIdx > pnpmIdx, 'pnpm/action-setup@v4 must run before actions/setup-node@v5');
    assert.equal(pkgSteps[nodeIdx].with['node-version'], 24);
    assert.equal(pkgSteps[nodeIdx].with.cache, 'pnpm');

    const buildPnpmIdx = findUses(buildSteps, 'pnpm/action-setup@v4');
    const buildNodeIdx = findUses(buildSteps, 'actions/setup-node@v5');
    assert.equal(pkgSteps[nodeIdx].with['node-version'], buildSteps[buildNodeIdx].with['node-version']);
    assert.equal(pkgSteps[nodeIdx].with.cache, buildSteps[buildNodeIdx].with.cache);
    assert.ok(buildPnpmIdx >= 0 && buildNodeIdx > buildPnpmIdx);

    assert.ok(pkgSteps.some((s) => s.run === 'pnpm install --frozen-lockfile'));
    assert.ok(pkgSteps.some((s) => s.run === 'pnpm --filter @bitchord/extension postinstall'));
    assert.ok(
      pkgSteps.some(
        (s) =>
          typeof s.run === 'string' &&
          s.run.includes(
            'node --test scripts/verify-stability-artifacts.test.mjs scripts/release-guards.test.mjs scripts/verify-macos-bundle.test.mjs',
          ),
      ),
    );

    const macLeg = stability.jobs.package.strategy.matrix.include.find((m) => m.target === 'mac');
    assert.equal(macLeg?.os, 'macos-15');
    assert.ok(macLeg?.timeout_minutes > 0);

    for (const jobName of ['preflight', 'package', 'verify', 'publish']) {
      const checkout = stability.jobs[jobName].steps.find((s) => s.uses === 'actions/checkout@v5');
      assert.ok(checkout, `${jobName} missing actions/checkout@v5`);
      assert.equal(checkout.with?.['persist-credentials'], false, `${jobName} must set persist-credentials: false`);
    }
  });

  it('uses unsigned packaging, per-target verification, read-only verify bundle, and guarded publish', () => {
    const pkgSteps = stability.jobs.package.steps;
    const packageStep = pkgSteps.find((s) => s.name === 'Package installers (unsigned, no publish)');
    assert.equal(packageStep.env.CSC_IDENTITY_AUTO_DISCOVERY, 'false');
    assert.match(packageStep.run, /electron-builder --config electron-builder\.stability\.yml --\$\{\{ matrix\.target \}\} --publish never/);

    const verifyTargetStep = pkgSteps.find((s) => s.name === 'Verify produced target installers');
    assert.match(verifyTargetStep.run, /scripts\/verify-stability-artifacts\.mjs/);
    assert.match(verifyTargetStep.run, /--allow-builder-extras/);
    assert.match(verifyTargetStep.run, /--expected-version "\$VERSION"/);

    const uploadNames = pkgSteps
      .filter((s) => s.uses === 'actions/upload-artifact@v6')
      .map((s) => s.with.name)
      .sort();
    assert.deepEqual(uploadNames, ['installer-linux', 'installer-mac', 'installer-win']);

    for (const step of pkgSteps.filter((s) => s.uses === 'actions/upload-artifact@v6')) {
      assert.equal(step.with['if-no-files-found'], 'error');
      assert.match(step.with.path, /BitChord-Stability-\$\{\{ env\.VERSION \}\}-/);
    }

    const verifySteps = stability.jobs.verify.steps;
    const verifyDl = verifySteps.find((s) => s.uses === 'actions/download-artifact@v7');
    assert.equal(verifyDl.with['merge-multiple'], true);
    assert.equal(verifyDl.with.path, 'artifacts/installers');
    const verifyRun = verifySteps.find((s) => typeof s.name === 'string' && s.name.includes('SHA256SUMS')).run;
    assert.match(verifyRun, /verify-stability-artifacts\.mjs[\s\S]*--out artifacts\/SHA256SUMS/);
    assert.match(verifyRun, /verify-stability-artifacts\.mjs[\s\S]*--check artifacts\/SHA256SUMS/);
    assert.match(verifyRun, /sha256sum -c \.\.\/SHA256SUMS/);

    const bundleUpload = verifySteps.find((s) => s.uses === 'actions/upload-artifact@v6');
    assert.equal(bundleUpload.with.name, 'release-bundle');
    assert.equal(bundleUpload.with['if-no-files-found'], 'error');
    for (const exactPath of [
      'artifacts/installers/BitChord-Stability-${{ env.VERSION }}-linux-amd64.deb',
      'artifacts/installers/BitChord-Stability-${{ env.VERSION }}-linux-x86_64.AppImage',
      'artifacts/installers/BitChord-Stability-${{ env.VERSION }}-mac-arm64.dmg',
      'artifacts/installers/BitChord-Stability-${{ env.VERSION }}-mac-x64.dmg',
      'artifacts/installers/BitChord-Stability-${{ env.VERSION }}-win-x64.exe',
      'artifacts/SHA256SUMS',
    ]) {
      assert.ok(bundleUpload.with.path.includes(exactPath), `release-bundle missing ${exactPath}`);
    }

    const pubSteps = stability.jobs.publish.steps;
    const pubDl = pubSteps.find((s) => s.uses === 'actions/download-artifact@v7');
    assert.equal(pubDl.with.name, 'release-bundle');
    assert.equal(pubDl.with.path, 'artifacts');

    const reverifyIdx = pubSteps.findIndex((s) => typeof s.name === 'string' && s.name.includes('Re-verify installers'));
    const publishIdx = pubSteps.findIndex((s) => typeof s.name === 'string' && s.name.includes('publish prerelease'));
    assert.ok(reverifyIdx >= 0 && publishIdx > reverifyIdx, 'publish must re-verify checksums before any GitHub write');
    assert.match(pubSteps[reverifyIdx].run, /verify-stability-artifacts\.mjs[\s\S]*--check artifacts\/SHA256SUMS/);

    const publishRun = pubSteps[publishIdx].run;
    for (const expectedAsset of [
      'artifacts/installers/BitChord-Stability-${VERSION}-linux-amd64.deb',
      'artifacts/installers/BitChord-Stability-${VERSION}-linux-x86_64.AppImage',
      'artifacts/installers/BitChord-Stability-${VERSION}-mac-arm64.dmg',
      'artifacts/installers/BitChord-Stability-${VERSION}-mac-x64.dmg',
      'artifacts/installers/BitChord-Stability-${VERSION}-win-x64.exe',
      'artifacts/SHA256SUMS',
    ]) {
      assert.ok(publishRun.includes(`"${expectedAsset}"`), `missing exact upload path ${expectedAsset}`);
    }
    assert.match(publishRun, /gh api --paginate --slurp "\/repos\/\$\{GITHUB_REPOSITORY\}\/releases\?per_page=100"/);
    assert.match(publishRun, /gh api --paginate --slurp "\$api\/assets"/);
    assert.match(publishRun, /release-guards\.mjs verify-assets/);
    assert.match(publishRun, /recover-draft/);
    assert.match(publishRun, /gh api --method PATCH "\$api" -F draft=false -F prerelease=true -f make_latest=false/);
    assert.ok(
      publishRun.indexOf('release-guards.mjs verify-assets') < publishRun.indexOf('-F draft=false -F prerelease=true -f make_latest=false'),
      'verify-assets must run before flipping draft=false',
    );
  });

  it('uses strict preflight marker and collision checks before packaging', () => {
    const preflightSteps = stability.jobs.preflight.steps;
    const markerStep = preflightSteps.find((s) => s.id === 'marker');
    assert.equal(markerStep.env.HEAD_COMMIT_MESSAGE, '${{ github.event.head_commit.message }}');
    assert.match(markerStep.run, /release-guards\.mjs check-marker/);

    const collisionStep = preflightSteps.find((s) => s.id === 'collision');
    assert.equal(collisionStep.if, "steps.marker.outputs.release_requested == 'true'");
    assert.match(collisionStep.run, /release-guards\.mjs validate-version/);
    assert.match(collisionStep.run, /HTTP 404/);
    assert.match(collisionStep.run, /gh api --paginate --slurp "\/repos\/\$\{GITHUB_REPOSITORY\}\/releases\?per_page=100"/);
    assert.match(collisionStep.run, /release-guards\.mjs preflight/);
  });
});
