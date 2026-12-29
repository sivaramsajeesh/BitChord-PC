# Stability CI Validation & Artifact Verification

Engineering reference for the read-only validation workflow (`.github/workflows/stability-build.yml`), the standalone artifact/checksum verifier (`scripts/verify-stability-artifacts.mjs`), macOS runner fallback trade-offs, and follow-up recommendations for the release workflow (`.github/workflows/stability.yml`).

> **Scope & separation:** Local verification checks syntax, pure Node unit tests, and merged `electron-builder` configuration. It does **not** prove remote GitHub runner execution, macOS/Windows native launches, code signing, or hardware audio.

---

## 1. Issues Found and Fixed in `.github/workflows/stability-build.yml`

The initial `f23d5965` version of `.github/workflows/stability-build.yml` had six concrete defects or blind spots:

| Defect (in `f23d5965`) | Risk | Fix applied |
|---|---|---|
| `checksums` (`L108-123`) hashed `sha256sum -- *` without rejecting extra files, symlinks, dotfiles, or subdirectories; `test -s` succeeds on symlinks and non-empty directories | Stray `.blockmap`, `SHA256SUMS`, symlinks, or duplicate files could be silently included or cause `Is a directory` failures | Replaced inline shell loop with strict `scripts/verify-stability-artifacts.mjs` (`lstatSync`, exact slot count, dotfile-inclusive `readdirSync`, no symlinks/dirs, deterministic ASCII sort) |
| Wildcard `*` in both `upload-artifact` (`L88-93`) and `checksums` (`L111-116`) | Cross-target version mismatch (e.g. `1.12.0` Windows + `1.12.0-ci.abcdef0` macOS) or stale files in `desktop/release/` could pass | Computed `BUILD_VERSION="${base_version}-ci.${GITHUB_SHA::7}"`, stamped it in CI before building, and passed `--expected-version "$BUILD_VERSION"` on every producing job and in `checksums` |
| `desktop/package.json` stayed `"1.12.0"` during build-only runs | Validation installers looked version-identical to upstream `1.12.0` | Validated and applied `npm --prefix desktop pkg set version="$BUILD_VERSION"` in the disposable runner checkout only |
| All 5 globs listed on every matrix leg (`L88-93`) | If `mac` dropped one architecture (`x64.dmg`), `if-no-files-found: error` still passed on the producing leg | Verified each OS leg with `--target "${{ matrix.target }}" --allow-builder-extras` and switched to target-specific `upload-artifact` paths using exact `${{ env.BUILD_VERSION }}` names |
| `macos-latest` with no `checksums` timeout (`L29,L96-99`) | Implicit runner migration risk and unbounded checksum job | Pinned explicit `macos-15` (Apple Silicon) with per-OS timeouts (`linux` 30m, `win` 40m, `mac` 25m, `checksums` 10m) |
| `workflow_dispatch`-only trigger absent from `main` | Workflow cannot be dispatched via GitHub UI or API until present on the default branch | Added `push` trigger for `branches: ['stability-validate/**']` (never touches `main`, `stability`, or `ci/stability-validation`) and gated Linux tests with `github.event_name == 'push' \|\| inputs.run_tests` |

---

## 2. `workflow_dispatch` When Absent from `main`

GitHub only indexes `workflow_dispatch` workflows in the Actions UI and REST API when the workflow file exists on the repository's **default branch** (`main`). At commit `36bc8d4`, `main` contains only:

- `.github/workflows/checks.yml`
- `.github/workflows/desktop.yml`

Neither `stability-build.yml` nor `stability.yml` is on `main`. Two safe options exist:

1. **Recommended (preserves `main` untouched):** Push a disposable validation branch named `stability-validate/<label>` (e.g. `stability-validate/dry-run-1`) pointing at the commit to test. Delete the branch after collecting artifacts.
2. **Optional future step (requires maintainer approval):** Land a minimal `workflow_dispatch` stub on `main` only if UI button triggering is desired later.

---

## 3. Build-Only Safety Guarantees

`.github/workflows/stability-build.yml` is strictly non-publishing:

- **Triggers:** `workflow_dispatch` and `push` on `stability-validate/**` only. Never runs on `main`, `stability`, pull requests, or tags.
- **Permissions:** Top-level `permissions: contents: read` only; no job-level write overrides, no repository secrets, `persist-credentials: false` on every checkout.
- **Packaging:** `BITCHORD_CUSTOM_SERVER_ONLY=1`, `BITCHORD_APP_FLAVOR=stability`, `BITCHORD_UPDATE_REPO=sivaramsajeesh/BitChord-PC`, `BITCHORD_UPDATE_CHANNEL=disabled`, `CSC_IDENTITY_AUTO_DISCOVERY=false`, `--config electron-builder.stability.yml --publish never`.
- **Versioning:** Distinct `${BASE_VERSION}-ci.${GITHUB_SHA::7}` stamped inside the disposable runner checkout only (`desktop/package.json` in Git stays unchanged).
- **Concurrency:** Isolated group `stability-build-${{ github.ref }}` (`cancel-in-progress: true`), never conflicting with `stability-prerelease`.
- **Retention:** Short-lived 7-day artifacts (`stability-build-{linux,win,mac,SHA256SUMS}`), zero release creation, zero tagging, zero reuse of historical artifact IDs.

---

## 4. `pnpm`, Lockfile, and Node 24 Compatibility

| Surface | Observed setting |
|---|---|
| `package.json:5,7` | `"packageManager": "pnpm@12.11.2"`, `"engines": { "node": ">=22" }` |
| `pnpm-lock.yaml:2,8-11` | `lockfileVersion: '9.0'`, `packageManagerDependencies.pnpm: 12.11.2` |
| `.github/workflows/checks.yml:26-31` | `pnpm/action-setup@v4` **before** `actions/setup-node@v4` (`node-version: 22`, `cache: pnpm`) |
| `.github/workflows/stability.yml:35-38` | `actions/setup-node@v5` (`node-version: 24`, no `cache: pnpm`) then `npm install -g pnpm@11.25.0` |
| `.github/workflows/stability-build.yml:47-55` | `pnpm/action-setup@v4` (reads `pnpm@12.11.2` from `package.json`) **before** `actions/setup-node@v5` (`node-version: 24`, `cache: pnpm`) |

Installing `pnpm` before `actions/setup-node` with `cache: pnpm` avoids the missing-`pnpm` cache lookup error.

**Verification boundary:**
- *Verified locally:* Node `v24.24.0` + `pnpm 11.25.0` (frozen lockfile installs, typecheck, and Vitest suites).
- *Untested remotely:* Clean GitHub runner execution with `pnpm/action-setup@v4` installing `pnpm@12.11.2` + `actions/setup-node@v5` `cache: pnpm` + `node-version: 24`. If a clean runner hits a `pnpm@12.11.2` registry/compatibility failure, pin an explicit verified version on `pnpm/action-setup@v4` (with maintainer review against `packageManager`) rather than weakening `--frozen-lockfile`.

---

## 5. Verified Artifact Naming Matrix (`electron-builder` 26.18.0)

From `desktop/electron-builder.stability.yml` (extends `desktop/electron-builder.yml`):

- `appId`: `io.github.sivaramsajeesh.bitchord-stability`
- `productName`: `BitChord Stability`
- `artifactName`: `BitChord-Stability-${version}-${os}-${arch}.${ext}`
- `linux.executableName`: `bitchord-stability`
- `nsis.include`: `build/installer.stability.nsh` (no-op override preventing legacy Compose MSI uninstall)

| Target | `${os}` | `${arch}` | Example (`1.12.0-ci.abcdef0`) | Example (`1.12.0-stability.3`) |
|---|---|---|---|---|
| `win` NSIS `x64` | `win` | `x64` | `BitChord-Stability-1.12.0-ci.abcdef0-win-x64.exe` | `BitChord-Stability-1.12.0-stability.3-win-x64.exe` |
| `linux` `deb` `x64` | `linux` | `amd64` | `BitChord-Stability-1.12.0-ci.abcdef0-linux-amd64.deb` | `BitChord-Stability-1.12.0-stability.3-linux-amd64.deb` |
| `linux` `AppImage` `x64` | `linux` | `x86_64` | `BitChord-Stability-1.12.0-ci.abcdef0-linux-x86_64.AppImage` | `BitChord-Stability-1.12.0-stability.3-linux-x86_64.AppImage` |
| `mac` `dmg` `arm64` | `mac` | `arm64` | `BitChord-Stability-1.12.0-ci.abcdef0-mac-arm64.dmg` | `BitChord-Stability-1.12.0-stability.3-mac-arm64.dmg` |
| `mac` `dmg` `x64` | `mac` | `x64` | `BitChord-Stability-1.12.0-ci.abcdef0-mac-x64.dmg` | `BitChord-Stability-1.12.0-stability.3-mac-x64.dmg` |

Non-installer files emitted in `desktop/release/` (`*.blockmap`, `latest*.yml`, `builder-debug.yml`, `builder-effective-config.yaml`, `*-unpacked/`) are never uploaded and are rejected in strict `checksums` verification.

---

## 6. Artifact & Checksum Verifier

`scripts/verify-stability-artifacts.mjs` uses Node built-ins only (`node:fs`, `node:path`, `node:crypto`) — zero external dependencies, runs even before `pnpm install`.

```bash
# Producing runner (allows electron-builder metadata inside desktop/release/)
node scripts/verify-stability-artifacts.mjs \
  --dir desktop/release \
  --target linux \
  --expected-version 1.12.0-ci.abcdef0 \
  --allow-builder-extras

# Strict all-5 verification + deterministic ASCII-sorted SHA256SUMS generation
node scripts/verify-stability-artifacts.mjs \
  --dir artifacts/installers \
  --expected-version 1.12.0-ci.abcdef0 \
  --out artifacts/SHA256SUMS

# Verify downloaded installers against an existing SHA256SUMS manifest
node scripts/verify-stability-artifacts.mjs \
  --dir artifacts/installers \
  --check artifacts/SHA256SUMS \
  --expected-version 1.12.0-ci.abcdef0

# Run unit tests
node --test scripts/verify-stability-artifacts.test.mjs
```

Strict checks enforce: regular non-empty files only (`lstatSync`, no symlinks/dirs), dotfile detection, zero unexpected/extra files (unless `--allow-builder-extras` in per-target mode), zero missing/duplicate slots, valid semver-like version string (no leading `v`), identical version across all 5 files, refusal to write `--out` inside `--dir`, and strict two-space LF `SHA256SUMS` parsing/matching (compatible with `sha256sum -c`).

---

## 7. macOS Runner Shortage & Opt-In Cross-Packaging Fallback

- **Runner selection:** `macos-15` is pinned explicitly for Apple Silicon (`arm64`) because `macos-14` retired on November 2, 2026. If hosted Apple Silicon capacity stalls, `macos-15-intel` is the x86_64 alternative. `timeout-minutes: 25` fails fast during hangs (note: scheduling queue wait time does not consume execution timeout).
- **Historical fallback evaluation (`b3c576c`):** The `v1.12.0-stability.1` Linux cross-packaging fallback (`b3c576c:.github/workflows/stability.yml`) cannot be reused as-is:
  - Hardcodes `SOURCE: 81a0cd70...`, `VERSION: 1.12.0-stability.1`, `run-id: 52372678704`, and old `artifact-ids`.
  - Hardcodes upstream names `BitChord.app`, `VolumeName: "BitChord"`, and `BitChord-$VERSION-mac-$arch.dmg` instead of `BitChord Stability.app` / `BitChord-Stability-$VERSION-mac-$arch.dmg`.
  - Uses `actions/*@v4` and `npm install -g pnpm@11.25.0`.
- **Requirements for any future opt-in Linux cross-packaging fallback (only if native macOS runners are unavailable):**
  - Keep it in a separate opt-in input/job with `permissions: contents: read`; never hardcode prior run/artifact IDs.
  - Pin `rcodesign 0.29.0` with its SHA-256 (`dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002`) and pin the Go `github.com/leaanthony/dmg/dmg` commit (`v0.0.0-20260731075144-3d3581c3dfa3`) with `go.sum` verification.
  - Target `BitChord Stability.app`, `Contents/MacOS/BitChord Stability`, `VolumeName: "BitChord Stability"`, and `BitChord-Stability-$BUILD_VERSION-mac-$arch.dmg`, then verify with `scripts/verify-stability-artifacts.mjs --target mac`.
  - **Known limitations (must appear in release notes):** Ad-hoc `CodeDirectory` page-hash checks cover the main executable only — nested helpers/frameworks are not checked, there is no Apple Developer ID certificate or notarization, and Gatekeeper/native macOS launch testing remains mandatory before treating a build as verified.

---

## 8. Read-Only Review: `.github/workflows/stability.yml` Recommendations

`.github/workflows/stability.yml` was **not** modified in this task. Before authorizing any future `v1.12.0-stability.3+` prerelease, address:

1. **Stale `VERSION` (`L15`):** Currently `1.12.0-stability.1` (`v1.12.0-stability.2` is already published at `49e1a6b`). Bump only when explicitly authorizing a new unused version.
2. **Version alignment:** Keep `desktop/package.json` as the numeric base version (`1.12.0`); derive CI validation builds as `${BASE}-ci.${SHA7}` and release builds from the authorized prerelease tag (without leading `v`), ensuring tag, `npm pkg set version`, and uploaded filenames match identically.
3. **Duplicate-tag / draft preflight check (`publish` job):** Check `gh release view "$tag"` / existing tags before `gh release create` so retries cannot silently collide or partially overwrite state. Never overwrite `v1.12.0-stability.1` or `v1.12.0-stability.2`.
4. **Exact marker check (`L18`):** Prefer an explicit release gate (or exact token/line check) over substring `contains(github.event.head_commit.message, '[stability-release]')`.
5. **Reconcile `pnpm` & caching (`L35-38`):** Switch to `pnpm/action-setup@v4` before `actions/setup-node@v5` (`cache: pnpm`) to match `checks.yml`, `stability-build.yml`, and `packageManager: pnpm@12.11.2`.
6. **Hardening `publish` (`L69-109`):** Add `timeout-minutes`, replace the `sha256sum -- *` loop with `scripts/verify-stability-artifacts.mjs --expected-version "$VERSION"`, tighten `package` upload globs to target-specific names, and avoid hardcoded historical release notes.

---

## 9. Integration & Cleanup Instructions

These changes live on branch `ci/stability-validation` in the isolated worktree `/home/sivaram/Documents/Codex/2026-12-29/fork/work/antigravity-ci` (branched from `f23d5965`).

```bash
# 1. Verify before integrating (no pnpm install required for the verifier tests)
node --test scripts/verify-stability-artifacts.test.mjs

# 2. Integrate into stability (do NOT modify main)
git -C /path/to/BitChord-PC checkout stability
git -C /path/to/BitChord-PC merge --no-ff ci/stability-validation
# (or cherry-pick the commit SHA once committed on ci/stability-validation)

# 3. Run an optional remote build-only validation (requires maintainer push authorization)
git push origin HEAD:refs/heads/stability-validate/dry-run-1
# Download and inspect artifacts from GitHub Actions, then delete the temporary branch:
git push origin --delete stability-validate/dry-run-1

# 4. Remove the temporary worktree once integrated
git -C /path/to/BitChord-PC worktree remove /home/sivaram/Documents/Codex/2026-12-29/fork/work/antigravity-ci
git -C /path/to/BitChord-PC branch -d ci/stability-validation
```
