# BitChord PC · Work queue

Priority reflects risk to existing installations and confidence in the distributed files. The user has not authorized an additional release in this handoff. Start with the offline check below. Keep reproduction notes, before/after results, OS, architecture and commit for every fix.

## 1. P0 · Reproduce and isolate the update channel

**Exact next step** from the repository root after setup. These commands only inspect and test. The inline example loads the pure TypeScript module on Node 24 and makes no network request.

```bash
git status -sb
pnpm --dir desktop exec vitest run src/updateRelease.test.ts
node --experimental-strip-types --input-type=module <<'JS'
import {UPDATE_REPO, LATEST_RELEASE_API, isNewer} from './desktop/src/updateRelease.ts'
console.log({
  repository: UPDATE_REPO,
  feed: LATEST_RELEASE_API,
  sameBaseStableOffered: isNewer('v1.12', '1.12.0-stability.1'),
  nextForkBuildRecognized: isNewer('1.12.0-stability.2', '1.12.0-stability.1')
})
JS
git grep -nE 'UPDATE_REPO|LATEST_RELEASE_API|RELEASES_PAGE|readRelease|tagNamesVersion' -- desktop/src
```

Expected baseline is TeamBitChord/BitChord-PC, true, false. The updater ignores prereleases. This demonstrates the policy in code, not an observed installation or silent replacement. Do not install an upstream update to reproduce.

- [x] Trace main-process update checks, user prompts, installer dispatch and release-note links. Inspect desktop/src/updateRelease.ts, updates.ts, updateRelease.test.ts, desktop/scripts/build.mjs and app/src/shell/UpdateDialog.tsx.
- [x] Add failing tests for fork builds receiving a same-base stable upstream release, newer upstream releases, malformed versions, older fork builds and incorrect platform assets. Preserve tests for official builds.
- [x] Recommended default for this fork until a channel is explicitly selected is to disable automatic upstream offers in fork builds and link users to the fork releases page. **Implemented (Option A):** build-time `__UPDATE_REPO__` and `__UPDATE_CHANNEL__` injected via `desktop/scripts/build.mjs` (`BITCHORD_UPDATE_REPO` / `BITCHORD_UPDATE_CHANNEL`; `undefined` defaults to `TeamBitChord/BitChord-PC` + `'stable'`; explicit empty, whitespace-only, or invalid values fail safe to `'disabled'` with `apiUrl: null`). `.github/workflows/stability.yml` sets `BITCHORD_UPDATE_REPO: sivaramsajeesh/BitChord-PC` and `BITCHORD_UPDATE_CHANNEL: disabled` on `Build desktop` (triggers, `VERSION`, permissions and publish job unchanged). Disabled mode skips `clearUpdatesDir()`, polling timers and `net.fetch`; `:open-release` opens `https://github.com/sivaramsajeesh/BitChord-PC/releases`; `readRelease(..., 'disabled')` returns `null`; `tagNamesVersion()` matches prerelease suffixes so `v1.12` does not match `1.12.0-stability.1` (while `v1.12` still matches `1.12.0`); `versionNotes()` scopes requests and cache key to `${config.repo}@${version}`. Opt-in prerelease feed remains a future option if desired.
- [x] Keep digest and size checks, correct platform selection and user consent for installation. Verify official builds remain unchanged and test without fetching real installers. **Automated/offline verification passed (Node v24.24.0, pnpm 11.25.0):** `pnpm typecheck` exit 0 across 4 workspaces; `desktop` 16/16 (88/88), `shared` 1/1 (4/4), `app` 82/82 (493/493) → **99/99 files, 585/585 tests passed, 0 failed, 0 skipped** (`updates.test.ts` uses isolated `mkdtempSync` temp dir cleaned up in `afterEach` and covers both disabled and mocked `stable` channels); Node 24 `--experimental-strip-types` checks passed; default and `BITCHORD_UPDATE_REPO=""` esbuild checks passed (`desktop/out` cleaned); `git diff --check` clean. Recorded in `handover.md`. Native OS/device testing remains unverified, and the existing `v1.12.0-stability.1` prerelease remains immutable. Out-of-scope follow-ups noted: `SettingsPage.tsx` colophon links, `VersionNotesDialog.tsx` fallback banner, `startDownload()` skipping `size`/`sha256` checks when omitted by GitHub, and optional opt-in prerelease feed.

## 2. P0 · Validate the actual published installers

Use the [release assets](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1), matching SHA256SUMS from that same page and clean disposable accounts. The local tarball from the early test build is different. Do not bypass OS security controls. Log any installation warnings as findings.

- [ ] **Apple silicon and Intel Macs** — highest uncertainty. Mount each matching DMG. Run `hdiutil verify /path/to/build.dmg`, `codesign --verify --deep --strict --verbose=2 /path/to/BitChord.app` and `spctl --assess --type execute --verbose=4 /path/to/BitChord.app`. Record signature integrity separately from Gatekeeper policy. Test launch, helper processes, renderer, tray, settings, playback, close and relaunch. Cross-generated image checks cannot establish notarization or native execution. Prefer a native macOS rebuild before promoting.
- [ ] **Windows x64** — run NSIS in a clean VM. Check startup with a fresh profile, disabled tray, normal tray, second launch, a blocked Music folder, malformed settings, Unicode titles and duplicate saves. Test default output and a real WASAPI exclusive device, including seek, pause, device removal and recovery. Native module compilation alone does not prove sound output.
- [ ] **Linux x64** — test the AppImage on Fedora or another compatible system and DEB on Debian/Ubuntu. Exercise Wayland and X11 if available, with and without a tray host. Verify right-click menu, show/hide, quit and shutdown. Test both configured and absent XDG Music paths. Verify playback state survives relaunch. The prior smoke test was headless with GPU disabled.
- [x] Document whether profiles, updater paths and app identity collide with an upstream install. Propose a separate identity and migration strategy before making any path changes. Never move existing user libraries automatically. **Audit complete (proposal only — no identity/path changes made yet):**
  - *Collides today (even under `--dev` for `userData`):* `appId` (`in.bitchord.desktop`), `productName` (`BitChord`), `executableName` (`bitchord`), `artifactName`, `installer.nsh` legacy MSI hook, `requestSingleInstanceLock()`, `<userData>` root + `bitchord-{desktop,extension,addons,connect,scrobbling}.json` + `models/` + `session.defaultSession` cookies/`localStorage`.
  - *Partially isolated:* `<music>/BitChord` isolates to `BitChord-Dev` only under `--dev` (`userData/config/` fallback remains shared).
  - *Isolated after Option A:* update feed, `open-release` URL, `versionNotes()` repo, and `<userData>/updates/` (no longer cleared on startup when disabled).
  - *Proposed future fork identity:* `io.github.sivaramsajeesh.bitchord-stability`, `BitChord Stability`, `bitchord-stability`, `BitChord-Stability-*` (with `<music>/BitChord-Stability`).
  - *Non-automatic opt-in migration boundary:* only offer copying non-secret settings/desktop prefs/optional media or models leaving originals intact; **never** auto-copy cookies, tokens, paired Connect keys (`deviceId`/keys), scrobbling tokens, `playback.json`, or `updates/`.
  - Native three-OS installer/side-by-side tests remain open above. Download management and library reliability (Section 3) are assigned separately to Codex.

Exit criteria are an explicit pass, failure with reproduction, or blocked hardware requirement for every row. Keep the release marked prerelease while core launch or data integrity remains uncertain.

## 3. P1 · Close the user-facing reliability gaps

- [ ] Reproduce [#124](https://github.com/TeamBitChord/BitChord-PC/issues/124) and [#93](https://github.com/TeamBitChord/BitChord-PC/issues/93). Test never receiving ready-to-show, renderer crash, tray popup rejection, shell without tray support and normal shutdown. Add tests for asynchronous failures before considering a startup timeout. Avoid infinite restarts.
- [ ] Reproduce [#109](https://github.com/TeamBitChord/BitChord-PC/issues/109). Separate media resolution, tagging, IPC, directory creation and writing failures. Test denied writes, full disk, interruption, very long full Windows paths, simultaneous identical names and sidecar association. File reservation prevents collisions but a killed process may leave partial data. Settings fallback is not a guaranteed downloads fallback.
- [ ] Exercise the scanner with thousands of files, disappearing entries, invalid tags, inaccessible directories and changing libraries. Measure time, peak file handles and memory. Check whether silently skipped files need a user-visible explanation. Compare the results with the existing 120-file test.
- [ ] Reproduce [#110](https://github.com/TeamBitChord/BitChord-PC/issues/110) with a physical phone. Trace positionMs, durationMs, stateAt, buffering and rate from player to outgoing state to phone UI. Cover late join, reconnect, pause, seek, crossfade, unknown duration and exclusive mode. Test delayed snapshots after teardown, unsuccessful sends and stale partial state. The initial queue fix alone does not establish that the phone clock advances.
- [ ] Inspect stream failures, buffering recovery, music-only version switches, gapless transitions and scrobbling only with reproducible examples. Use deterministic fixtures before live services. Compare the upstream v1.12.1 planner change against v1.12 before cherry-picking anything. It was not included in this fork.

## 4. P1 · Make the next build repeatable

- [ ] Run a build-only validation of the restored workflow before release. The current marker triggers publication, so use a deliberately nonpublishing test configuration. Validate the exact Node/pnpm pairing against package.json and pnpm-lock.yaml. Check action versions, Windows node-gyp, native macOS signing and architecture names. No successful end-to-end run of the restored HEAD workflow has been recorded.
- [ ] Keep the reusable workflow independent of old run IDs. If macOS capacity fails again, inspect the historical fallback in b3c576c. Validate any fallback with new artifact IDs, pinned inputs and a source comparison. Document the build host in release notes. Never mix binaries built from different application revisions.
- [ ] Consider explicit build-only dispatch, separate approval for publication, retry-safe drafts and per-platform smoke tests. Keep write permission in the publishing job. Check the existing tag/draft before any retry. Never overwrite v1.12.0-stability.1 or reuse its version.
- [ ] Decide with the maintainer whether to configure a custom party endpoint, authorized Last.fm credentials, add-on authentication and legitimate signing/notarization. Keep values out of Markdown, issues, logs and commits. Document missing features when services are absent.

## 5. P2 · Extend the audit

- [ ] Keep a file-by-file review ledger for the user's thorough-review goal. For each subsystem record inputs, state ownership, failure/retry paths, cleanup, tests and open questions. Start with app/src/state/player.ts, playback/youtube/engine.ts, desktop/native/wasapi_exclusive.cpp, desktop/src/main.ts and the persistence and sync paths. Exclude generated dependencies and outputs.
- [ ] Add long-session memory and CPU checks, repeated suspend/resume, network loss and account switching. Verify extension bridge compatibility in both Chromium and Firefox. Separate any environment prerequisites from product defects.

## Already delivered

- [x] Personal GitHub fork, stability branch, regression fixes and tests.
- [x] Five GitHub Actions installers, release checksums and public prerelease.
- [x] Reusable workflow restored after the one-time release job. Source remains unchanged since 281097c.
- [x] Portable three-file handoff. No new feature, signing change or release was made in the documentation pass.
- [x] Option A update-channel isolation committed locally (offline checks green; not pushed or released).
- [x] Task 2 read-only identity and storage collision audit recorded (proposal only; no identity/path edits made).
