# Stability Release Workflow Hardening

Engineering reference for the hardened 4-stage prerelease pipeline (`.github/workflows/stability.yml`), prepared for **`1.12.0-stability.3`** (**not** published by this branch).

> **Scope & verification boundary:** Offline verification covers YAML syntax, structural workflow tests, pure Node guard/artifact/Mach-O unit tests, and fake-`gh` dry runs. **No native macOS testing, Apple Developer ID signing, notarization, Gatekeeper (`spctl`) assessment, Windows/Linux installer execution, or real release publication was performed.**

---

## 1. Prior CI Validation Run & Fixes (`b05f682`, `c10d895`, `b6373e2`)

Validation run `52537133168` (`b6373e2` on `stability-validate/ci-check`) reported 670 passing tests and 5 SHA-256-verified installers after three targeted fixes:

| Commit | Change | Why it mattered |
|---|---|---|
| `b05f682` | `scripts/verify-stability-artifacts.{mjs,test.mjs}` allow platform-specific `.icon-ico` (`win`) and `.icon-icns` (`mac`) caches only under `--allow-builder-extras` | `electron-builder` writes icon caches inside `desktop/release/` during staging; strict download verification continues to reject them |
| `c10d895` | `.github/workflows/stability-build.yml` opt-in `[cross-mac]` Linux DMG cross-packaging scoped to `refs/heads/stability-validate/ci-check` | Worked around queued hosted macOS runners using `BitChord Stability.app`, pinned `rcodesign 0.29.0` SHA-256, and pinned Go `dmg` |
| `b6373e2` | Added `package-manager-cache: false` to `actions/setup-node@v5` in the dependency-free `checksums` job | `actions/setup-node@v5` implicitly enables pnpm caching when `packageManager: pnpm@12.11.2` is present, failing in jobs that do not install `pnpm` |

*(Those three commits are preserved cleanly; `stability.yml` adopts `b6373e2`'s `package-manager-cache: false` pattern on every dependency-free job.)*

---

## 2. Hardened 4-Stage Pipeline (`.github/workflows/stability.yml`)

```text
preflight (contents: read, 5m)
  └─▶ package (ubuntu-latest 30m | windows-latest 40m | macos-15 25m, contents: read)
        └─▶ verify (contents: read, 10m)
              └─▶ publish (environment: stability-release, contents: write, 15m)
```

Key audit findings addressed:

| Finding | Fix |
|---|---|
| Stale `VERSION: 1.12.0-stability.1` collided with immutable published release | Prepared `VERSION: 1.12.0-stability.3` (strict SemVer 2.0 prerelease, **not** published) |
| Raw `contains(head_commit.message, '[stability-release]')` matched reverts, negations, and docs notes | Replaced with `scripts/release-guards.mjs check-marker` via `env:` + `printf` (no direct `${{ ... }}` interpolation in bash) |
| Missing tag/draft/published collision checks & non-idempotent retries | `preflight` (and live re-check inside `publish`) checks tag HTTP status (404 vs 200 vs fail-closed error) and `--paginate --slurp` releases; supports safe same-SHA `recover-draft` (deletes stale asset IDs before re-uploading) |
| `concurrency.cancel-in-progress: true` could abort an in-flight publish | Top-level `stability-prerelease` and publish-level `stability-release-publish` both set `cancel-in-progress: false` |
| Broad `*.exe`/`*.dmg`/`*.deb`/`*.AppImage` globs & `./*` release upload | Per-target `verify-stability-artifacts.mjs --allow-builder-extras`, exact target-specific upload paths, read-only `verify` producing `release-bundle` with exact 6 files, and exact 6-arg `gh release create` / `upload` |
| Unverified remote API assets & missing `SHA256SUMS` check | Fetches `--paginate --slurp "$api/assets"`, verifies exact count `6`, `state === 'uploaded'`, and lowercase `sha256:<64-hex>` digests via `release-guards.mjs verify-assets` **before** flipping `draft=false` |
| Floating `macos-latest`, missing job timeouts, no `verify`/`publish` separation | Explicit `macos-15` (Apple Silicon; `macos-14` retired Nov 2, 2026), explicit `timeout-minutes` and `defaults.run.shell: bash` on every job, read-only `verify` split from `publish`, and `environment: stability-release` approval gate |
| `publish` lacked explicit `github.repository` / `refs/heads/stability` guards | All 4 jobs enforce `github.repository == 'sivaramsajeesh/BitChord-PC' && github.ref == 'refs/heads/stability'` |

---

## 3. Version Management Rules

- **Committed base version:** `desktop/package.json` stays `"1.12.0"`. CI stamps `$VERSION` inside the disposable runner checkout via `npm --prefix desktop pkg set version="$VERSION"`.
- **Strict SemVer 2.0 prerelease:** `scripts/verify-stability-artifacts.mjs` (`validateSemverVersion(version, { requirePrerelease: true })`) rejects leading zeros (`01.2.3`, `1.2.0-01`), uppercase `V`, trailing/double hyphens (`1.12.0-`, `1.12.0--1`), and build metadata (`+build`).
- **Immutability:** Never overwrite, re-tag, or delete published prereleases `v1.12.0-stability.1` (`2833aa9`) or `v1.12.0-stability.2` (`49e1a6b`).
- **Safe draft recovery:** `recover-draft` triggers **only** when a single draft matches `tag`, `prerelease === true`, and `target_commitish === GITHUB_SHA` (and the git tag does not exist yet). Any mismatch fails closed.
- **Prerelease flag:** Final API patch always sends `draft=false`, `prerelease=true`, `make_latest=false`.

---

## 4. `pnpm` Setup & Caching Matrix

`package.json:5` and `pnpm-lock.yaml:2,8-11` pin **`pnpm@12.11.2`** (`lockfileVersion: '9.0'`, `packageManagerDependencies.pnpm: 12.11.2`).

| Job | `pnpm/action-setup@v4` | `actions/setup-node@v5` | Why |
|---|---|---|---|
| `preflight` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only Node 24 built-in scripts and `gh api`; avoids implicit pnpm cache lookup without pnpm installed |
| `package` | Yes (before `setup-node`) | `node-version: 24`, `cache: pnpm` | Installs workspace deps with `pnpm install --frozen-lockfile` and prepares `@bitchord/extension` types |
| `verify` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only `scripts/verify-stability-artifacts.mjs` and `sha256sum -c` |
| `publish` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only `verify-stability-artifacts.mjs`, `release-guards.mjs`, `sha256sum -c`, and `gh` |

`package` on Linux also runs:
```bash
node --test scripts/verify-stability-artifacts.test.mjs scripts/release-guards.test.mjs scripts/verify-macos-bundle.test.mjs
```
*(All three test files use only Node built-ins; `scripts/verify-release-workflow.test.mjs` additionally requires Python `PyYAML` and runs locally / in CI verification.)*

---

## 5. macOS Cross-Packaging Review (`c10d895` vs Native `macos-15`)

- **Default in `stability.yml`:** Native `macos-15` (Apple Silicon, `timeout-minutes: 25`, `CSC_IDENTITY_AUTO_DISCOVERY: 'false'`, ad-hoc signing inherited from `desktop/electron-builder.yml`).
- **What `c10d895` verified (validation-only Linux cross-packaging fallback):**
  - Pinned `rcodesign 0.29.0` (`dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002`) and Go `github.com/leaanthony/dmg/dmg@v0.0.0-20260731075144-3d3581c3dfa3`.
  - Built `BitChord Stability.app` (`VolumeName: "BitChord Stability"`, `BitChord-Stability-$BUILD_VERSION-mac-$arch.dmg`), verified `7z t` / `7z l`, and ran Python SHA-256 `CodeDirectory` page-hash checks on the **main executable only**.
- **What `scripts/verify-macos-bundle.mjs` adds:** Structural Mach-O 64-bit and universal fat verification across the main executable **plus** nested `.app` helpers, `.framework` binaries, `.dylib`, and `.node` modules (CPU architecture, `LC_CODE_SIGNATURE`, ad-hoc flag, `codeLimit`, every SHA-256 page hash, and non-empty regular `Contents/Resources/app.asar`).
- **Critical caveat:** **NO native macOS execution, Apple Developer ID certificate signing, notarization, or Gatekeeper (`spctl`) verification has been performed.** Cross-packaged DMGs must remain clearly labeled as ad-hoc signed, unnotarized prereleases until tested on real Apple silicon and Intel Macs.

---

## 6. Remaining Risks & GitHub Environment Setup

Before authorizing any `1.12.0-stability.3` publication:

1. **Create the `stability-release` GitHub Environment** in repository **Settings → Environments**:
   - Add at least one **Required reviewer** (blocks `publish` until manually approved even when a commit has `[stability-release]`).
   - Restrict **Deployment branches and tags** to `stability` only.
2. **Unsigned / ad-hoc binaries:** Windows NSIS and Linux DEB/AppImage remain unsigned; macOS DMGs remain ad-hoc signed and unnotarized.
3. **Unverified runtime items:** Native OS install/uninstall/side-by-side coexistence with upstream, real `<MigrationCard />` usage on live profiles, physical-phone Connect pairing/clocking, and Windows WASAPI Exclusive hardware output remain untested.
4. **Release notes:** `stability.yml`'s `notes.md` heredoc provides baseline isolation/limitation wording; review or customize highlights before triggering an authorized release.
5. **PyYAML parity:** `scripts/verify-release-workflow.test.mjs` requires Python `PyYAML` and is run locally prior to merging workflow edits.

---

## 7. Integration & Future Release Procedure

`ci/release-hardening` is based on `b05f682` in `/home/sivaram/Documents/Codex/2026-12-29/fork/work/antigravity-release-hardening`.

```bash
# 1. Run all script and workflow tests locally
node --test scripts/verify-stability-artifacts.test.mjs \
  scripts/release-guards.test.mjs \
  scripts/verify-macos-bundle.test.mjs \
  scripts/verify-release-workflow.test.mjs

# 2. Integrate into stability (do NOT touch main or stability-validate/ci-check)
git -C /path/to/BitChord-PC checkout stability
git -C /path/to/BitChord-PC merge --no-ff ci/release-hardening

# 3. Clean up the temporary worktree once integrated
git -C /path/to/BitChord-PC worktree remove /home/sivaram/Documents/Codex/2026-12-29/fork/work/antigravity-release-hardening
```

**To trigger a future authorized `1.12.0-stability.3` prerelease (only after maintainer approval and `stability-release` environment setup):**
1. Confirm `v1.12.0-stability.3` does not exist on `origin` and `VERSION` in `.github/workflows/stability.yml` is unused.
2. Push a commit to `stability` that touches `.github/workflows/stability.yml` with a clean standalone `[stability-release]` line (or subject suffix, never a revert/negation).
3. Approve the `publish` job in the `stability-release` GitHub Environment once `preflight`, `package`, and `verify` succeed.
4. Verify all 6 public assets against `SHA256SUMS` after publication.
