# Stability Release Workflow Hardening

Engineering reference for the hardened 4-stage prerelease pipeline (`.github/workflows/stability.yml`), prepared for **`1.12.0-stability.3`** (**not** published by this branch).

> **Scope & verification boundary:** Offline verification covers YAML syntax, structural workflow tests, pure Node guard/artifact/Mach-O unit tests, and mocked CLI/API dry runs. **Structural Mach-O verification is NOT Apple Developer ID signing, notarization, Gatekeeper (`spctl`) assessment, or native macOS testing.** No Windows/Linux installer execution or real release publication was performed.

---

## 1. Review Findings Addressed (Defects A–D & Prior CI Fixes)

Prior commits preserved via merge `6c2ea06`: `b05f682` (`.icon-ico`/`.icon-icns` staging-only icon caches), `c10d895` (opt-in Linux DMG cross-packaging fallback), and `b6373e2` (`package-manager-cache: false` on dependency-free `actions/setup-node@v5` jobs).

| Finding | Risk | Fix |
|---|---|---|
| **Defect A — Blind draft asset deletion** | Recovering a draft by deleting `staleAssets` could delete unrelated manual uploads (e.g. `manual-notes.txt`) or re-upload already-verified assets | `release-guards.mjs preflight` rejects unknown/duplicate draft assets, preserves matching uploaded assets (`preservedAssets`), refuses destructive replacement unless `allow_draft_replace=true`, and deletes/re-uploads **only** `replaceAssets` / `uploadNames` |
| **Defect B — Unvalidated GitHub API payloads** | Empty/malformed JSON (`releases = [{}]`, invalid tag ref objects, wrong-repo URLs, bad asset states/digests) could bypass checks | `unwrapPaginatedArray`, `validateReleaseRecord`, `validateAssetRecord`, and strict HTTP 200 tag-ref checks (`ref === 'refs/tags/vX'` + 40-hex `object.sha`) fail closed on any malformed payload or non-404 API error |
| **Defect C — Ambiguous release trigger** | Scanning commit bodies for `[stability-release]` allowed documentation examples, quotes, or merge commits to accidentally trigger releases | Push trigger now requires a non-merge commit (`parent_count <= 1`) whose **first line (subject)** exactly equals `release(stability): v1.12.0-stability.3`. Draft replacement requires explicit body trailer `Recover-Draft-Replace: v1.12.0-stability.3`. Also adds explicit `workflow_dispatch` (`confirm_version`, `allow_draft_replace`, `macos_mode`) |
| **Defect D — Unverified human approval gate** | `environment: stability-release` in YAML alone does nothing if the GitHub Environment does not exist or lacks required reviewers / branch restrictions | `preflight` calls `/environments/stability-release` (+ `/deployment-branch-policies` when `custom_branch_policies === true`) and runs `release-guards.mjs check-environment` — failing closed on 404, 403, missing `required_reviewers`, empty `reviewers`, or missing/wildcard branch restriction |

---

## 2. Hardened 4-Stage Pipeline (`.github/workflows/stability.yml`)

```text
preflight (contents: read, 5m)
  └─▶ package (ubuntu-latest 30m | windows-latest 40m | macos-15 25m [or opt-in cross-linux], contents: read)
        └─▶ verify (contents: read, 10m)
              └─▶ publish (environment: stability-release, contents: write, 15m)
```

- **Least privilege & cancellation safety:** Top-level `permissions: contents: read`; only `publish` elevates to `contents: write`. Both `stability-prerelease` and `stability-release-publish` set `cancel-in-progress: false`. All 4 jobs check `github.repository == 'sivaramsajeesh/BitChord-PC' && github.ref == 'refs/heads/stability'`, set explicit `timeout-minutes`, and use `defaults.run.shell: bash`.
- **`workflow_dispatch` note:** GitHub only indexes `workflow_dispatch` in the UI/API after `.github/workflows/stability.yml` exists on the default branch (`main`). Keep `main` untouched until explicitly authorized.
- **All 4 offline test suites in CI:** On Linux `package`, the workflow ensures Python `PyYAML` is installed and runs:
  ```bash
  node --test \
    scripts/verify-stability-artifacts.test.mjs \
    scripts/release-guards.test.mjs \
    scripts/verify-macos-bundle.test.mjs \
    scripts/verify-release-workflow.test.mjs
  ```

---

## 3. `pnpm` Setup & Caching Matrix

`package.json:5` and `pnpm-lock.yaml:2,8-11` pin **`pnpm@12.11.2`** (`lockfileVersion: '9.0'`, `packageManagerDependencies.pnpm: 12.11.2`).

| Job | `pnpm/action-setup@v4` | `actions/setup-node@v5` | Reason |
|---|---|---|---|
| `preflight` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only Node built-in scripts and `gh api` (`b6373e2` fix) |
| `package` | Yes (before `setup-node`) | `node-version: 24`, `cache: pnpm` | Runs `pnpm install --frozen-lockfile` and prepares `@bitchord/extension` types |
| `verify` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only `verify-stability-artifacts.mjs` and `sha256sum -c` |
| `publish` | No | `node-version: 24`, **`package-manager-cache: false`** | Runs only `verify-stability-artifacts.mjs`, `release-guards.mjs`, `sha256sum -c`, and `gh` |

---

## 4. macOS Packaging: Native `macos-15` vs Opt-In `cross-linux-adhoc`

- **Primary path (`macos_mode: native`, default):** Runs on `macos-15` (Apple Silicon; `macos-14` retired Nov 2, 2026) with `CSC_IDENTITY_AUTO_DISCOVERY: 'false'`. After `electron-builder --config electron-builder.stability.yml --mac --publish never`, verifies **both** architectures with:
  ```bash
  node scripts/verify-macos-bundle.mjs --app "desktop/release/mac-arm64/BitChord Stability.app" --arch arm64 --allow-non-adhoc
  node scripts/verify-macos-bundle.mjs --app "desktop/release/mac/BitChord Stability.app" --arch x64 --allow-non-adhoc
  ```
- **Opt-in fallback (`workflow_dispatch` with `macos_mode: cross-linux-adhoc`):** Runs on `ubuntu-latest` using SHA-256-pinned `rcodesign 0.29.0` (`dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002`) and pinned Go `github.com/leaanthony/dmg/dmg@v0.0.0-20260731075144-3d3581c3dfa3` (`go mod verify`), then runs **strict ad-hoc** `node scripts/verify-macos-bundle.mjs --app "$app" --arch "$arch"` (no `--allow-non-adhoc`), plus `7z t` / `7z l`.
- **Coverage of `scripts/verify-macos-bundle.mjs`:** Checks main executable **plus** nested `.app` helpers, `.framework` binaries, `.dylib`, and `.node` modules (CPU arch `arm64`/`x86_64`, `LC_CODE_SIGNATURE`, ad-hoc flag unless `--allow-non-adhoc`, `codeLimit`, every SHA-256 page hash, and non-empty regular `Contents/Resources/app.asar`).
- **Explicit limitation:** **Structural verification is NOT Apple Developer ID certificate signing, notarization, Gatekeeper (`spctl`) assessment, or native macOS execution.**

---

## 5. Manual GitHub Environment Configuration (Required Before Publishing)

Create the **`stability-release`** environment in GitHub **Settings → Environments**:

1. **Required reviewers:** Add at least one maintainer reviewer (mandatory — `check-environment` fails if absent or empty).
2. **Wait timer:** Optional (e.g. `5` minutes) for an extra abort window before upload/publish.
3. **Deployment branches and tags:** Enable **Selected branches and tags** (`custom_branch_policies: true`) with exact rule **`stability`** (wildcard `*` is rejected by `check-environment`).
4. **Token read-access caveat:** `preflight` queries `/repos/${GITHUB_REPOSITORY}/environments/stability-release` with `github.token`. If the repository's default token cannot read environment protection metadata (HTTP 403/404), **`preflight` fails closed by design** — verify permissions or provide a scoped read-only check before triggering a release.

---

## 6. Remaining Risks & Release-Readiness Assessment

- **Ready for review/merge into `stability` (CI hardening only).** Not yet executed on a live GitHub Actions release run.
- **Unsigned / ad-hoc binaries:** Windows NSIS and Linux DEB/AppImage are unsigned; macOS DMGs are ad-hoc signed and unnotarized.
- **Unverified native runtime behavior:** Side-by-side upstream/fork install & uninstall, live `<MigrationCard />` profile testing, physical-phone Connect pairing/clocking, native macOS launch/Gatekeeper, and Windows WASAPI Exclusive hardware playback remain untested.
- **Published prereleases remain immutable:** Never overwrite `v1.12.0-stability.1` (`2833aa9`) or `v1.12.0-stability.2` (`49e1a6b`).

---

## 7. Safe Integration Procedure

```bash
# 1. Run all offline checks in the hardening worktree
node --test \
  scripts/verify-stability-artifacts.test.mjs \
  scripts/release-guards.test.mjs \
  scripts/verify-macos-bundle.test.mjs \
  scripts/verify-release-workflow.test.mjs

# 2. Integrate into stability (do NOT touch main or stability-validate/ci-check)
git -C /path/to/BitChord-PC checkout stability
git -C /path/to/BitChord-PC merge --no-ff ci/release-hardening

# 3. Remove the temporary worktree once integrated
git -C /path/to/BitChord-PC worktree remove /home/sivaram/Documents/Codex/2026-12-29/fork/work/antigravity-release-hardening
```

Triggering an authorized `1.12.0-stability.3` prerelease requires: (1) configuring the `stability-release` GitHub Environment above, (2) confirming `v1.12.0-stability.3` does not exist on `origin`, (3) pushing a non-merge commit touching `.github/workflows/stability.yml` with exact subject `release(stability): v1.12.0-stability.3` (or dispatching `workflow_dispatch` once on `main`), and (4) approving `publish` after `preflight`, `package`, and `verify` pass.
