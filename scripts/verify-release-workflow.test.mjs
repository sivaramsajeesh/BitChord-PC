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

  it('configures explicit push and workflow_dispatch triggers and never cancels publication', () => {
    const triggers = stability.on ?? stability['true'];
    assert.deepEqual(triggers.push, {
      branches: ['stability'],
      paths: ['.github/workflows/stability.yml'],
    });
    assert.equal(triggers.workflow_dispatch.inputs.confirm_version.required, true);
    assert.equal(triggers.workflow_dispatch.inputs.allow_draft_replace.default, false);
    assert.deepEqual(triggers.workflow_dispatch.inputs.macos_mode.options, ['native', 'cross-linux-adhoc']);
    assert.equal(triggers.workflow_dispatch.inputs.macos_mode.default, 'native');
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

  it('forbids legacy [stability-release] triggers, staleAssets deletion, direct interpolation, and ./* uploads', () => {
    assert.doesNotMatch(stabilityText, /\[stability-release\]/);
    assert.doesNotMatch(stabilityText, /staleAssets/);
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

  it('disables package-manager-cache on dependency-free setup-node jobs and runs all 4 test files', () => {
    for (const jobName of ['preflight', 'verify', 'publish']) {
      const nodeStep = stability.jobs[jobName].steps.find((s) => s.uses === 'actions/setup-node@v5');
      assert.ok(nodeStep, `${jobName} missing actions/setup-node@v5`);
      assert.equal(nodeStep.with['node-version'], 24, `${jobName} must use node-version: 24`);
      assert.equal(nodeStep.with['package-manager-cache'], false, `${jobName} must set package-manager-cache: false`);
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

    const scriptTests = pkgSteps.find((s) => typeof s.name === 'string' && s.name.includes('workflow invariants')).run;
    for (const file of [
      'scripts/verify-stability-artifacts.test.mjs',
      'scripts/release-guards.test.mjs',
      'scripts/verify-macos-bundle.test.mjs',
      'scripts/verify-release-workflow.test.mjs',
    ]) {
      assert.ok(scriptTests.includes(file), `Linux package tests missing ${file}`);
    }

    const macLeg = stability.jobs.package.strategy.matrix.include.find((m) => m.target === 'mac');
    assert.equal(macLeg?.os, 'macos-15');
    assert.ok(macLeg?.timeout_minutes > 0);
    assert.match(stability.jobs.package['runs-on'], /inputs\.macos_mode == 'cross-linux-adhoc'/);

    for (const jobName of ['preflight', 'package', 'verify', 'publish']) {
      const checkout = stability.jobs[jobName].steps.find((s) => s.uses === 'actions/checkout@v5');
      assert.ok(checkout, `${jobName} missing actions/checkout@v5`);
      assert.equal(checkout.with?.['persist-credentials'], false, `${jobName} must set persist-credentials: false`);
    }
  });

  it('verifies both arm64 and x64 macOS bundles with verify-macos-bundle.mjs on native and cross-linux paths', () => {
    const pkgSteps = stability.jobs.package.steps;
    const nativeMac = pkgSteps.find((s) => s.name === 'Package native macOS DMGs (ad-hoc, no publish)');
    assert.equal(nativeMac.if, "matrix.target == 'mac' && runner.os == 'macOS'");
    assert.match(nativeMac.run, /verify-macos-bundle\.mjs --app "desktop\/release\/mac-arm64\/BitChord Stability\.app" --arch arm64 --allow-non-adhoc/);
    assert.match(nativeMac.run, /verify-macos-bundle\.mjs --app "desktop\/release\/mac\/BitChord Stability\.app" --arch x64 --allow-non-adhoc/);

    const crossMac = pkgSteps.find((s) => s.name === 'Cross-package macOS DMGs on Linux (opt-in ad-hoc fallback)');
    assert.equal(crossMac.if, "matrix.target == 'mac' && runner.os == 'Linux'");
    assert.match(crossMac.run, /dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002/);
    assert.match(crossMac.run, /github\.com\/leaanthony\/dmg\/dmg@v0\.0\.0-20260731075144-3d3581c3dfa3/);
    assert.match(crossMac.run, /go mod verify/);
    assert.match(crossMac.run, /verify-macos-bundle\.mjs" --app "\$app" --arch "\$arch"/);
    assert.doesNotMatch(crossMac.run, /--allow-non-adhoc/);
    assert.doesNotMatch(crossMac.run, /cffaedfe/);
  });

  it('uses strict preflight trigger, environment protection, and tag ref checks', () => {
    const preflightSteps = stability.jobs.preflight.steps;
    const triggerStep = preflightSteps.find((s) => s.id === 'trigger');
    assert.equal(triggerStep.env.HEAD_COMMIT_MESSAGE, '${{ github.event.head_commit.message }}');
    assert.match(triggerStep.run, /release-guards\.mjs check-dispatch/);
    assert.match(triggerStep.run, /release-guards\.mjs check-marker/);
    assert.match(triggerStep.run, /--parent-count "\$parent_count"/);
    assert.match(triggerStep.run, /--expected-version "\$VERSION"/);

    const collisionStep = preflightSteps.find((s) => s.id === 'collision');
    assert.equal(collisionStep.if, "steps.trigger.outputs.release_requested == 'true'");
    assert.match(collisionStep.run, /release-guards\.mjs validate-version/);
    assert.match(collisionStep.run, /bash scripts\/check-release-environment\.sh/);
    assert.match(collisionStep.run, /HTTP 404/);
    assert.match(collisionStep.run, /refs\/tags\/v/);
    assert.match(collisionStep.run, /gh api --paginate --slurp "\/repos\/\$\{GITHUB_REPOSITORY\}\/releases\?per_page=100"/);
    assert.match(collisionStep.run, /release-guards\.mjs preflight/);
  });

  it('checks parent history twice and rechecks environment policy before writing', () => {
    for (const job of [stability.jobs.preflight, stability.jobs.publish]) {
      const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
      assert.equal(checkout.with['fetch-depth'], 2);
    }
    const run = stability.jobs.publish.steps.find((s) => s.run?.includes('gh release create')).run;
    const guard = run.indexOf('bash scripts/check-release-environment.sh');
    assert.ok(guard >= 0 && guard < run.search(/gh release create|gh api --method/));
  });

  it('uses per-target verification, read-only verify bundle, and safe selective draft recovery in publish', () => {
    const pkgSteps = stability.jobs.package.steps;
    const verifyTargetStep = pkgSteps.find((s) => s.name === 'Verify produced target installers');
    assert.match(verifyTargetStep.run, /scripts\/verify-stability-artifacts\.mjs/);
    assert.match(verifyTargetStep.run, /--allow-builder-extras/);
    assert.match(verifyTargetStep.run, /--expected-version "\$VERSION"/);

    const uploadNames = pkgSteps
      .filter((s) => s.uses === 'actions/upload-artifact@v6')
      .map((s) => s.with.name)
      .sort();
    assert.deepEqual(uploadNames, ['installer-linux', 'installer-mac', 'installer-win']);

    const verifySteps = stability.jobs.verify.steps;
    const verifyDl = verifySteps.find((s) => s.uses === 'actions/download-artifact@v7');
    assert.equal(verifyDl.with['merge-multiple'], true);
    assert.equal(verifyDl.with.path, 'artifacts/installers');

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
    const reverifyIdx = pubSteps.findIndex((s) => typeof s.name === 'string' && s.name.includes('Re-verify installers'));
    const publishIdx = pubSteps.findIndex((s) => typeof s.name === 'string' && s.name.includes('publish prerelease'));
    assert.ok(reverifyIdx >= 0 && publishIdx > reverifyIdx, 'publish must re-verify checksums before any GitHub write');

    const publishRun = pubSteps[publishIdx].run;
    assert.match(publishRun, /--dir artifacts\/installers/);
    assert.match(publishRun, /--manifest artifacts\/SHA256SUMS/);
    assert.match(publishRun, /--allow-draft-replace "\$ALLOW_DRAFT_REPLACE"/);
    assert.match(publishRun, /replaceAssets/);
    assert.match(publishRun, /uploadNames/);
    assert.match(publishRun, /release-guards\.mjs verify-assets/);
    assert.match(publishRun, /gh api --method PATCH "\$api" -F draft=false -F prerelease=true -f make_latest=false/);
    assert.ok(
      publishRun.indexOf('release-guards.mjs verify-assets') < publishRun.indexOf('-F draft=false -F prerelease=true -f make_latest=false'),
      'verify-assets must run before flipping draft=false',
    );
  });
});

describe('.github/workflows/stability-build.yml parity', () => {
  const buildText = readFileSync(BUILD_YML_PATH, 'utf8');

  it('stays strictly read-only with zero publication triggers or environment approvals', () => {
    assert.deepEqual(buildOnly.permissions, { contents: 'read' });
    assert.equal(buildOnly.jobs.build.permissions, undefined);
    assert.equal(buildOnly.jobs.checksums.permissions, undefined);
    assert.equal(buildOnly.jobs.build.environment, undefined);
    assert.equal(buildOnly.jobs.checksums.environment, undefined);
    assert.doesNotMatch(buildText, /contents:\s*write/);
    assert.doesNotMatch(buildText, /gh release/);
    assert.doesNotMatch(buildText, /release\(stability\):/);
    assert.doesNotMatch(buildText, /\[stability-release\]/);

    const triggers = buildOnly.on ?? buildOnly['true'];
    assert.deepEqual(triggers.push, { branches: ['stability-validate/**'] });
    assert.ok(triggers.workflow_dispatch);
  });

  it('keeps pnpm/Node setup parity, package-manager-cache: false on checksums, and persist-credentials: false', () => {
    const buildSteps = buildOnly.jobs.build.steps;
    const findUses = (steps, prefix) => steps.findIndex((s) => typeof s.uses === 'string' && s.uses.startsWith(prefix));
    const pnpmIdx = findUses(buildSteps, 'pnpm/action-setup@v4');
    const nodeIdx = findUses(buildSteps, 'actions/setup-node@v5');
    assert.ok(pnpmIdx >= 0 && nodeIdx > pnpmIdx);
    assert.equal(buildSteps[nodeIdx].with['node-version'], 24);
    assert.equal(buildSteps[nodeIdx].with.cache, 'pnpm');

    const checksumNode = buildOnly.jobs.checksums.steps.find((s) => s.uses === 'actions/setup-node@v5');
    assert.ok(checksumNode);
    assert.equal(checksumNode.with['node-version'], 24);
    assert.equal(checksumNode.with['package-manager-cache'], false);

    for (const jobName of ['build', 'checksums']) {
      const checkout = buildOnly.jobs[jobName].steps.find((s) => s.uses === 'actions/checkout@v5');
      assert.ok(checkout, `${jobName} missing actions/checkout@v5`);
      assert.equal(checkout.with?.['persist-credentials'], false, `${jobName} must set persist-credentials: false`);
    }
  });

  it('runs PyYAML, bash -n check-release-environment.sh, and all 4 script test suites on Linux', () => {
    const step = buildOnly.jobs.build.steps.find((s) => typeof s.name === 'string' && s.name.includes('workflow invariants'));
    assert.ok(step, 'missing Linux release script/workflow test step');
    assert.equal(step.if, "matrix.target == 'linux' && (github.event_name == 'push' || inputs.run_tests)");
    assert.match(step.run, /import yaml/);
    assert.match(step.run, /bash -n scripts\/check-release-environment\.sh/);
    for (const file of [
      'scripts/verify-stability-artifacts.test.mjs',
      'scripts/release-guards.test.mjs',
      'scripts/verify-macos-bundle.test.mjs',
      'scripts/verify-release-workflow.test.mjs',
    ]) {
      assert.ok(step.run.includes(file), `Linux build-only tests missing ${file}`);
    }
  });

  it('verifies native and cross-packaged macOS bundles with verify-macos-bundle.mjs', () => {
    const steps = buildOnly.jobs.build.steps;
    const pkgStep = steps.find((s) => s.name === 'Package installers (no publish)');
    assert.match(pkgStep.run, /--publish never/);

    const nativeVerify = steps.find((s) => s.name === 'Verify native macOS bundles');
    assert.ok(nativeVerify, 'missing native macOS bundle verification step');
    assert.equal(nativeVerify.if, "matrix.target == 'mac' && runner.os == 'macOS'");
    assert.match(nativeVerify.run, /verify-macos-bundle\.mjs --app "desktop\/release\/mac-arm64\/BitChord Stability\.app" --arch arm64 --allow-non-adhoc/);
    assert.match(nativeVerify.run, /verify-macos-bundle\.mjs --app "desktop\/release\/mac\/BitChord Stability\.app" --arch x64 --allow-non-adhoc/);

    const crossMac = steps.find((s) => s.name === 'Cross-package both macOS DMGs on Linux (ad-hoc, no notarization)');
    assert.equal(crossMac.if, "matrix.target == 'mac' && runner.os == 'Linux'");
    assert.match(crossMac.run, /dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002/);
    assert.match(crossMac.run, /github\.com\/leaanthony\/dmg\/dmg@v0\.0\.0-20260731075144-3d3581c3dfa3/);
    assert.match(crossMac.run, /go mod verify/);
    assert.match(crossMac.run, /verify-macos-bundle\.mjs" --app "\$app" --arch "\$arch"/);
    assert.doesNotMatch(crossMac.run, /--allow-non-adhoc/);
    assert.doesNotMatch(crossMac.run, /cffaedfe/);
  });

  it('retains per-target --allow-builder-extras, exact uploads, and 5-file SHA256SUMS verification', () => {
    const steps = buildOnly.jobs.build.steps;
    const verifyTarget = steps.find((s) => s.name === 'Verify produced target installers');
    assert.match(verifyTarget.run, /scripts\/verify-stability-artifacts\.mjs/);
    assert.match(verifyTarget.run, /--allow-builder-extras/);
    assert.match(verifyTarget.run, /--expected-version "\$BUILD_VERSION"/);

    const uploadNames = steps
      .filter((s) => s.uses === 'actions/upload-artifact@v6')
      .map((s) => s.with.name)
      .sort();
    assert.deepEqual(uploadNames, ['stability-build-linux', 'stability-build-mac', 'stability-build-win']);

    const checksumSteps = buildOnly.jobs.checksums.steps;
    const dl = checksumSteps.find((s) => s.uses === 'actions/download-artifact@v7');
    assert.equal(dl.with['merge-multiple'], true);
    assert.equal(dl.with.path, 'artifacts/installers');
    const verifyAll = checksumSteps.find((s) => typeof s.name === 'string' && s.name.includes('Verify exact 5 installers'));
    assert.match(verifyAll.run, /--out artifacts\/SHA256SUMS/);
    assert.match(verifyAll.run, /--check artifacts\/SHA256SUMS/);
    assert.match(verifyAll.run, /sha256sum -c \.\.\/SHA256SUMS/);
  });
});

describe('Stability Linux packaging', () => {
  it('uses the fork executable name as a valid Debian package ID', () => {
    const config = loadYaml(resolve(REPO_ROOT, 'desktop/electron-builder.stability.yml'));
    assert.equal(config.deb?.packageName, 'bitchord-stability');
    assert.equal(config.deb.packageName, config.linux.executableName);
    assert.equal(config.productName, 'BitChord Stability');
  });

  it('sets fork desktopName and syncDesktopName without modifying desktop/package.json', () => {
    const config = loadYaml(resolve(REPO_ROOT, 'desktop/electron-builder.stability.yml'));
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'desktop/package.json'), 'utf8'));
    assert.equal(config.extraMetadata?.desktopName, 'bitchord-stability.desktop');
    assert.equal(config.linux?.syncDesktopName, true);
    assert.equal(pkg.name, '@bitchord/desktop');
    assert.equal(pkg.desktopName, undefined);
  });
});
