# BitChord PC stability fork · Engineering handover

Snapshot verified 29 December 2026 local time, 28 December UTC. Begin with [agent.md](agent.md). [todo.md](todo.md) contains the reproduction, priorities and acceptance checks. Paths below are relative to the repository root unless explicitly marked otherwise.

## 1. Product and scope

BitChord PC is an unofficial desktop YouTube Music client with a React renderer and an Electron desktop host. The same application can run on the web with an extension. The user wants an independently maintained, better-tested PC fork. They asked for deep review of existing code, error diagnosis, targeted improvements, a personal GitHub fork, and installers from stability on Windows, Linux and macOS published as a prerelease. They corrected “Bitcode” to BitChord. The Android application and Bitchord-Desktop-Revived are separate projects.

The GitHub fork and prerelease are complete. The stability goal remains open. Work covered high-risk paths, type checking, automated regression tests, packaging and a short Linux launch check. There has been no exhaustive line-by-line audit, native three-OS acceptance pass or long-duration stability certification. The user requested a detailed, transferable record without unrelated edits or secrets. No new product features were requested in the handoff turn.

## 2. Source of truth and Git state

| Item | Verified state |
|---|---|
| Checkout | Run commands at the root of a clone of the stability branch. |
| Personal fork, origin | [sivaramsajeesh/BitChord-PC](https://github.com/sivaramsajeesh/BitChord-PC) |
| Upstream | [TeamBitChord/BitChord-PC](https://github.com/TeamBitChord/BitChord-PC) |
| Active branch | [stability](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) tracks origin/stability. Before the documentation commit, local HEAD and the live remote both pointed to `85351ad217c6227aa17ac66f1e1162d778afcb5b` |
| Default branch | The fork's main is `36bc8d4`. Local main tracks upstream/main. Do not mistake main for this release. |
| Base | Upstream tag v1.12 at `8d66c75`, six commits beyond the originally cloned main. Chosen over the untagged v1.12.1 branch. |
| Application fixes | `281097ca3194a2d62dd582738ccfabcc71bcf0cd` changed 13 files, +289 / −92. No later committed application changes as of this snapshot. |
| Original local copy | Local-only stability-local at `76b4f7f`. The GitHub connector recreated the commit with different metadata. Both trees are `7f0cd1db400fe34afbad6d1f21f458ab0df3fbea`. Do not merge them to recover changes. |
| Packaged sources | `81a0cd70fe85b96bf0c87a8778f76c1d5df12878` for all platforms |
| [Published prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) | Remote tag `v1.12.0-stability.1` targets `2833aa9f581dcb7e546c6dff8d90ef3f40a47497`. Published 2026-12-28 20:24:27 UTC. Public, prerelease true, draft false. The only difference from the build revision is the workflow. |
| Handoff changes | Before documentation, clean working tree, no staged files and no branch divergence. The handoff commit adds only agent.md, handover.md and todo.md at the repository root. No application or workflow files changed. |

The locally available tags at inspection were v1.11 and v1.12. The prerelease tag was verified using git ls-remote. Fetch selectively if needed. The repository contains a GPLv3 license and upstream attribution. Preserve them.

```bash
git status --short --branch
git diff --stat
git diff --cached --stat
git branch -vv
git ls-remote origin refs/heads/stability refs/tags/v1.12.0-stability.1
git fetch origin tag v1.12.0-stability.1
git diff --stat 8d66c75 281097c
git diff --name-only 81a0cd7 2833aa9
git diff --name-only 2833aa9 85351ad
git show 281097c -- desktop/src/downloads.ts
```

A fresh clone of the stability branch includes all three documents. The earlier prerelease tag does not. The older local source and Linux tarballs, Stability-review.md and local SHA256SUMS in the parent outputs folder predate the Actions publication. The GitHub release has its own checksums. Use the live branch for development.

## 3. Architecture and ownership

**Runtime flow.** Electron initializes privileged app and local-media protocols, a browser-compatible bridge, tray/settings, Connect, updates, models and scrobbling. It opens a sandboxed, context-isolated window. Development serves the renderer from localhost port 5173. The packaged app serves its own renderer from app://bitchord. The preload exposes desktop features through IPC. The renderer uses shared request/response types and a desktop adapter, with the WXT extension providing the alternative browser bridge. Keep filesystem, native device and window operations in the desktop process and verify IPC senders.

**Stack.** pnpm workspaces for app, desktop, shared and extension. Strict TypeScript 7, React 19, React Router 8, Zustand 5, TanStack Query 5, Tailwind 4, Vite 8, Vitest 5 and happy-dom. Electron 45.5.0 with esbuild main/preload bundling, electron-builder 26.18.0 packaging and a Windows-only C++ N-API engine. WXT 0.21.x packages the extension for Chromium and Firefox. The renderer uses youtubei.js, googlevideo, Shaka Player, hls.js, Web Audio, Essentia.js and ONNX Runtime Web. See manifests and pnpm-lock.yaml for exact resolutions. The repository includes a pnpm patch for @uimaxbai/am-lyrics. Do not discard it.

| Files | Responsibilities and tracing guidance |
|---|---|
| package.json, pnpm-workspace.yaml, pnpm-lock.yaml, tsconfig.base.json | Root scripts, workspace members, dependency/build-script policy, overrides and strict TS defaults |
| app/src/main.tsx, routes.tsx, pageRegistry.tsx, shell/AppShell.tsx | React root, query provider and routing. AppShell starts party sync, history, scrobbling, presence, settings, Connect and playback restoration. Check effect cleanup on remount. |
| app/src/data/music/, pages/, components/, shell/ | Service data mapping, screen components, player, lyrics, controls and dialogs. DownloadsPage.tsx displays the library. |
| app/src/state/player.ts, playback/queue/, playback/youtube/engine.ts | Queue, playback state, deck selection and playhead. The engine handles source loading and transport. During mixing and exclusive playback the HTML audio element alone is insufficient to determine position. |
| app/src/playback/automix/, karaoke/, models.ts, exclusiveTransport.ts | Transitions and analysis, vocal processing, model support and native audio transport. See desktop/src/models.ts and exclusiveAudio.ts. |
| app/src/playback/download.ts, mediaTagger.ts, downloadedStore.ts, localPlayback.test.ts | Download orchestration, media tagging and saved-file records. The returned path determines the actual sidecar stem. Follow calls into desktop/src/downloads.ts. |
| app/src/desktop.ts, desktopConfigSync.ts, desktopPlaybackSync.ts | Typed desktop access, user settings sync, track/queue restoration and account-sensitive persistence |
| app/src/connect/session.ts, desktop/src/connect/{ipc,manager,link,discovery}.ts, shared/src/connect/protocol.ts | Phone/PC device state, queue and control messages, paired connections and network discovery. Distinct from server-based Listen Together in app/src/party/. |
| app/src/party/listenTogether.ts, app/src/config.ts, app/vite.config.ts | Party socket, membership, reconnect and server URL. Empty default supports custom configuration. Normal production build checks the URL unless explicitly opted out. |
| shared/src/bridge/{client,protocol,index}.ts, extension/entrypoints/{background,relay.content}.ts, extension/lib/dispatch.ts | Common bridge contract, content relay and request dispatch. The Electron host also compiles extension libraries. |
| desktop/src/main.ts, preload.ts, browserShim.ts, dnr.ts, windows.ts | Protocol and session setup, fromPage checks, IPC, web extension emulation, header rules, controlled auxiliary windows and lifecycle |
| desktop/src/tray.ts, tray.html, trayPreload.ts, thumbar.ts, memory.ts | Tray icon and popup, close/hide behavior, Windows taskbar actions and hidden-window memory policy |
| desktop/src/appPaths.ts, configStore.ts, playbackStore.ts, storage.ts | OS paths, atomic JSON helper, settings and playback caches, browser.storage.local-like file store. These are separate persistence paths. |
| desktop/src/downloads.ts, mediaTags.ts | Filename validation, writes, library and thumbnail indexes, sidecars, deletion, local byte-range serving, embedded tags and covers |
| desktop/src/exclusiveAudio.ts, desktop/native/wasapi_exclusive.cpp, desktop/scripts/build-native.mjs | Device selection, native integration, WASAPI Exclusive/Media Foundation implementation and Windows toolchain support |
| desktop/src/scrobble.ts, scrobbleCore.ts, signOut.ts, addons.ts | Account integration, scrobble delivery and state, sign-out cleanup and add-on handling |
| desktop/src/updateRelease.ts, updates.ts, app/src/shell/UpdateDialog.tsx | Release source and version comparison, platform selection, download verification, installation and UI |
| desktop/scripts/dev.mjs, build.mjs, desktop/electron-builder.yml | Local Vite/Electron launcher, output bundles and renderer copying, installer formats, identity and targets |
| .github/workflows/{checks,desktop,stability}.yml | General checks, upstream release process and fork prerelease process. Review actual triggers before dispatching. |

**Storage.** appRoot() uses the OS Music directory plus BitChord, or BitChord-Dev with --dev. Subdirectories are cache, config, thumbnails, songs and lyrics. If music path lookup throws, it uses home/Music. Settings and playback use config/settings.json and config/playback.json. Reads choose the newest parseable copy between the main path and userData/config. Atomic writes fall back to userData/config on failure. Separate Electron userData files include bitchord-desktop.json and bitchord-extension.json. The development Music directory alone does not isolate every store. Do not bundle any profile data.

**Useful upstream notes.** Check docs/queue-and-player.md, docs/youtube-playback.md, docs/automix.md, docs/youtube-signin.md, docs/lyrics.md, docs/spotify-and-discord.md and desktop/README.md. Prefer executable code if documentation disagrees.

## 4. What changed and why

Most product features above pre-existed. The application patch focused on failure handling. Inspect `git show 281097c` for exact code and test changes.

| Status | Implementation and evidence | Remaining gap |
|---|---|---|
| Implemented and tested | desktop/src/storage.ts validates parsed JSON as a non-array object and uses own-key lookups. Previously null, primitive and array roots caused exceptions or lost writes. storage.test.ts covers five invalid input forms, flush and reopen. | Recovery uses defaults and does not reconstruct lost settings. |
| Implemented and tested | appPaths.ts catches missing OS Music resolution. configStore.test.ts verifies creation and persistence in the home fallback. A fresh-profile Linux run exposed config and playback IPC errors. The rebuilt app persisted settings and survived the timed check. | An unavailable path differs from an existing unwritable directory. Download writes may still fail. The exact cause of the first process signal was not established. |
| Implemented, partial runtime validation | tray.ts catches tray creation and popup load failures, cleans up and turns off hiding if the tray is unusable. main.ts captures the intended window, reports startup or page-load errors and registers second-instance handling after initialization. tray.test.ts simulates a native failure. | The asynchronous popup path, startup hangs and real OS window managers need testing. This does not prove all Windows no-window reports fixed. |
| Implemented and tested | downloads.ts iterates Unicode code points, caps stems at 150 UTF-16 units and 230 UTF-8 bytes, filters reserved Windows stems and preserves numeric sidecar suffixes. Mixed-case extension handling uses the actual extension when stripping. Long-title failures and mismatched lyrics were reproduced. | Total path length and user permissions depend on the machine. |
| Implemented and tested | Exclusive open with wx reserves a song filename, retries EEXIST with numbering, closes the handle and removes failed writes. Four simultaneous synthetic saves verify independent contents. The original race was found by inspection and did not fail reliably before the fix. | Abrupt termination is outside the cleanup guarantee. Lyrics and art do not use the same allocation scheme. |
| Implemented and tested | Song and thumbnail scans run in batches of eight. Per-file tag errors can skip an entry instead of losing the listing. A 120-file test checks completeness. | No large production library benchmark or UI indication for skipped files. |
| Implemented and tested | app/src/connect/session.ts detects new peers, forces state/queue publication, subscribes before awaiting the initial snapshot and ignores that snapshot after a newer device snapshot or teardown. session.mute.test.ts reproduces missed queue and stale initialization responses. | Physical phone timeline, buffering and reconnection are unverified. |
| Implemented and tested | desktop/src/exclusiveAudio.test.ts mocks Electron for pure device-selection tests. app/vite.config.ts explicitly accepts BITCHORD_CUSTOM_SERVER_ONLY=1 to build without a default party endpoint. | Device mocks do not exercise WASAPI. Opting out of the build-time endpoint check does not provision a service. |

## 5. Reproduce locally

Use Bash syntax below. The host used Node v24.24.0 and pnpm 11.25.0. Root package.json asks for Node >=22 and pnpm@12.11.2, whereas stability.yml installs Node 24 and pnpm 11.25.0. Record actual versions. Package manager wrappers may select a different version. Do not rewrite the lockfile solely to silence a mismatch. On a new system install Node 24 with npm and pnpm available. The handoff host had pnpm but no standalone npm or gh executable in PATH. The GitHub connector and browser were used for publication.

```bash
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @bitchord/extension postinstall
pnpm typecheck
pnpm test
```

The explicit WXT preparation is useful if lifecycle scripts were skipped. It generates extension/.wxt/wxt.d.ts used by desktop/tsconfig.json. Missing Browser namespace errors were fixed by this step. With a deliberately script-disabled install, prepare WXT and install the pinned Electron binary before launching. The earlier local setup used `pnpm install --ignore-scripts --frozen-lockfile` and `node desktop/node_modules/electron/install.js`. That requires network and writable package caches.

### Development and diagnostics

```bash
# Full Electron window, supervised Vite on 5173
pnpm start
# Separate alternative for web-only work
pnpm dev
# Separate browser-extension development modes
pnpm dev:ext
pnpm dev:ext:firefox
```

Run alternatives separately. The desktop launcher refuses an occupied port to avoid trusting an unknown renderer with IPC privileges. Use only a dev server you control. A graphical session is required for interactive Electron. For feature-specific checks from the repository root run

```bash
pnpm --dir desktop exec vitest run src/storage.test.ts src/configStore.test.ts src/tray.test.ts src/downloads.test.ts
pnpm --dir desktop exec vitest run src/updateRelease.test.ts src/exclusiveAudio.test.ts
pnpm --dir desktop exec vitest run src/connect/discovery.test.ts
pnpm --dir app exec vitest run src/connect src/desktopPlaybackSync.test.ts
pnpm --dir shared exec vitest run
git diff --check
```

### Build and package without publishing

```bash
# Workspace build including extension. Shell environment applies to this command only.
BITCHORD_CUSTOM_SERVER_ONLY=1 pnpm build
# Include the renderer for desktop. Plain desktop build only bundles the host and preload.
BITCHORD_CUSTOM_SERVER_ONLY=1 pnpm --dir desktop build:app
pnpm --dir desktop exec electron .
# Unpacked Linux app for inspection
pnpm --dir desktop exec electron-builder --linux --dir --publish never
# Choose only the target matching the native build host
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --dir desktop exec electron-builder --linux --publish never
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --dir desktop exec electron-builder --mac --publish never
```

Windows x64, Git Bash, with supported Visual Studio C++ build tools, Windows SDK and Node tooling installed

```bash
npx --yes node-gyp install
BITCHORD_CUSTOM_SERVER_ONLY=1 pnpm --dir desktop build:app
test -s desktop/out/wasapi_exclusive.node
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --dir desktop exec electron-builder --win --publish never
```

Equivalent PowerShell environment assignment is `$env:BITCHORD_CUSTOM_SERVER_ONLY = '1'`. On a matching OS the single command `BITCHORD_CUSTOM_SERVER_ONLY=1 pnpm --dir desktop dist` builds and packages with publication disabled. Use the explicit Windows steps to assert native output. In a disposable build checkout the workflow sets the desktop manifest version with npm pkg set before packaging. The committed desktop/package.json still reads 1.12.0. A plain local package will not automatically have the published prerelease version.

Build outputs include app/dist, desktop/out, desktop/renderer and desktop/release. The original Linux local run used the already installed Electron distribution via `pnpm --dir desktop exec electron-builder --linux --dir --publish never -c.electronDist=node_modules/electron/dist`. Invoking the builder directly first selected missing npm. Running through pnpm with package database access fixed collection. A development sandbox may also block Electron and multicast. Use an appropriate desktop or CI runner without disabling Electron's sandbox.

### Optional isolated Linux startup check

```bash
profile=$(mktemp -d)
HOME="$profile" XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache" \
  timeout 9s desktop/release/linux-unpacked/bitchord \
  --ozone-platform=headless --disable-gpu --enable-logging=stderr
```

A timeout status of 124 only means the time limit was reached. Inspect application errors and generated settings separately. The earlier test logged a portal-registration warning, reached renderer startup and persisted settings. It did not check visible rendering, playback, GPU acceleration or clean user-initiated shutdown.

## 6. Test evidence and unresolved risks

- **At handoff** pnpm typecheck passed for all four workspaces. Fresh Vitest runs on the current checkout produced 493 app passes, 4 shared passes and 78 desktop passes with one skipped multicast test. Total 575 passed, 1 skipped. The focused updater suite separately passed 10 tests included in that count.
- **After Option A update-channel isolation (local, uncommitted until this commit)** build-time `__UPDATE_REPO__` and `__UPDATE_CHANNEL__` are injected via `desktop/scripts/build.mjs` from `BITCHORD_UPDATE_REPO` and `BITCHORD_UPDATE_CHANNEL` (`undefined` defaults to `TeamBitChord/BitChord-PC` and `'stable'`; explicit empty, whitespace-only, or invalid values fail safe to `'disabled'` with `apiUrl: null`). `.github/workflows/stability.yml` sets `BITCHORD_UPDATE_REPO: sivaramsajeesh/BitChord-PC` and `BITCHORD_UPDATE_CHANNEL: disabled` on the `Build desktop` step (triggers, `VERSION`, permissions and publish job unchanged). When disabled, `serveUpdates()` skips `clearUpdatesDir()`, polling timers and `net.fetch`; `bitchord-update:open-release` opens `https://github.com/sivaramsajeesh/BitChord-PC/releases`; `readRelease(..., 'disabled')` returns `null`; and `tagNamesVersion()` matches prerelease suffixes so `v1.12` no longer matches `1.12.0-stability.1` (while `v1.12` still matches `1.12.0`). `versionNotes()` scopes requests and cache key to `${config.repo}@${version}`. Upstream defaults (`UPDATE_REPO`, `LATEST_RELEASE_API`, `RELEASES_PAGE`, `isNewer`, `pickAsset`) remain unchanged and covered by a mocked `stable`-channel test.
  - **Automated/offline verification (Node v24.24.0, pnpm 11.25.0):** `pnpm typecheck` exited 0 across `shared`, `app`, `desktop` and `extension`; Vitest passed **99/99 files, 585/585 tests, 0 failed, 0 skipped** (`desktop` 16/16 files, 88/88 tests including isolated `mkdtempSync` `updates.test.ts` cleaned up in `afterEach`; `shared` 1/1, 4/4; `app` 82/82, 493/493); Node 24 `--experimental-strip-types` checks passed; default and `BITCHORD_UPDATE_REPO=""` esbuild checks passed (`desktop/out` cleaned); `git diff --check` clean.
  - **Still separate from native OS testing:** no Electron launch, installer rebuild/download/install, GUI/tray, WASAPI, macOS/Windows validation or phone test was run for this change. The already-published `v1.12.0-stability.1` prerelease remains immutable and predates this fix.
  - **Out-of-scope follow-ups noted:** `app/src/pages/SettingsPage.tsx` colophon links, `app/src/shell/VersionNotesDialog.tsx` fallback banner, `startDownload()` skipping `size`/`sha256` verification when GitHub omits those fields, and optional opt-in prerelease feed if desired later.
- **With network support** the complete desktop suite previously passed 79 tests. The [Linux Actions job](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52372678704/job/161992823332) passed all 576 tests across 98 files. Extension has no standalone test script. An earlier workspace build and desktop build succeeded. No full build was repeated solely for this documentation pass.
- **Separate BitChord Stability identity, storage isolation, and opt-in copy-only migration (committed on top of `e17804e`):**
  - *Identity & packaging:* `desktop/src/appIdentity.ts` resolves `'upstream'` (default when `BITCHORD_APP_FLAVOR` is unset) vs `'stability'` (`appId: io.github.sivaramsajeesh.bitchord-stability`, `productName: BitChord Stability`, `executableName: bitchord-stability`, `artifactPrefix: BitChord-Stability`, `userDataName: BitChord Stability`, `appRootFolder: BitChord-Stability`, `--dev` suffixes). `desktop/scripts/build.mjs` validates and injects `__APP_FLAVOR__` (declared in `desktop/src/env.d.ts`). `desktop/src/appPaths.ts` *(flagged shared config boundary for Codex integration)* exports `musicDir()`/`appRootFor()` and resolves `appRoot()` via `currentAppIdentity(DEV)`. `desktop/src/main.ts` calls `app.setName()` and `app.setPath('userData', ...)` **strictly on fork builds** before `app.requestSingleInstanceLock()`. `desktop/src/windows.ts` and `desktop/src/tray.ts` read window/balloon titles from `currentAppIdentity()`. `desktop/electron-builder.stability.yml` (`extends: ./electron-builder.yml`) and no-op `desktop/build/installer.stability.nsh` isolate installer identity and avoid the legacy Compose MSI uninstall hook; `.github/workflows/stability.yml` passes `BITCHORD_APP_FLAVOR: stability`, `--config electron-builder.stability.yml`, `BitChord-Stability-${VERSION}-*` verification globs, and updated release notes text (triggers, `VERSION`, permissions unchanged). Upstream `desktop/electron-builder.yml`, `desktop/build/installer.nsh`, default flavor, Option A (`e17804e`), and Connect discovery (`_bitchord._tcp`) are unchanged.
  - *Opt-in copy-only migration:* `desktop/src/migration.ts` (zero Electron imports), `bitchord-migration:preview`/`:copy` IPC in `desktop/src/main.ts` (gated by `fromPage(event)` and fork-only no-op on upstream), `desktop/src/preload.ts`, `app/src/desktop.ts`, and `<MigrationCard />` in `app/src/pages/SettingsPage.tsx` (hidden on upstream or when no upstream data exists). Allowlist only: `settings.json` (newest parseable non-array object), sanitized non-secret `bitchord-desktop.json` (`settings.{closeToTray,bitPerfectAudio,bitPerfectDeviceId,bitPerfectAutoExternalOnly}` and `trayHintShown`), and optional `models/`. Exclusive writes (`wx`/`COPYFILE_EXCL`), symlink skipping, never deletes/moves/overwrites, per-file partial-failure reporting. Hard-excluded: cookies/session/localStorage, `bitchord-extension.json`, `bitchord-addons.json`, `bitchord-connect.json`, `bitchord-scrobbling.json`, `playback.json`, `updates/`, and upstream `songs/`/`thumbnails/`/`lyrics/`.
  - **Automated/offline verification (Node v24.24.0, pnpm 11.25.0):** `pnpm typecheck` exited 0 across 4 workspaces; Vitest passed **102/102 files, 607/607 tests, 0 failed, 0 skipped** (`desktop` 19/19, 110/110 including `appIdentity`, `appPaths`, `migration`, `updateRelease`, `updates`, `connect/discovery`; `shared` 1/1, 4/4; `app` 82/82, 493/493); fork `desktop build:app` and default upstream build both succeeded (`desktop/out`, `desktop/renderer`, `app/dist` cleaned); `app-builder-lib` merged `electron-builder.stability.yml` matches all 5 `stability.yml` asset globs; `git diff --check` clean.
  - **Untested native behavior:** Windows NSIS install/uninstall side-by-side with upstream, `installer.stability.nsh` execution, AppUserModelId/registry/DPAPI/WASAPI; macOS DMG/Keychain/`CFBundleIdentifier`/Gatekeeper/native launch; Linux DEB/AppImage/`libsecret`/desktop-entry/side-by-side launch; live Electron launch showing `<MigrationCard />`; physical phone Connect testing. Already-published `v1.12.0-stability.1` stays immutable and reflects its original pre-`e17804e` build.
  - **Minor non-blocking follow-ups:** add a dedicated `<MigrationCard />` UI test in `SettingsPage.test.tsx`, update stale `Music/BitChord/config` comments in `desktop/src/appPaths.ts`, refine `previewMigration()` empty-`models/` directory check if desired, and bump `VERSION` before any future release.
- **Identity and storage collision audit complete (superseded by implementation above):** `appId`, `productName`, `executableName`, `artifactName`, `installer.nsh` legacy MSI hook, `requestSingleInstanceLock()`, `<userData>` files/session, and `<music>/BitChord` were all isolated on fork builds. Download management and library reliability (Task 3) remain assigned separately to Codex.
- **Missing services** the prerelease has no default Listen Together server. Last.fm and authenticated BitChord add-ons are unavailable. Configuration variable names are documented in desktop/README.md and desktop/scripts/build.mjs. Do not assume the upstream secrets are available to a fork or put real values in source.
- **Unverified** physical phone pairing and timeline, live account and third-party integrations, Windows playback and real DACs, OS-specific tray behavior, native Mac launch, real upgrade/install/uninstall paths, long sessions and large-library performance. No claim that linked upstream issues are closed.

## 7. Published assets and recovery history

[Public download page and SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1). The release API showed all six uploads. Verify individual downloads with the matching line in SHA256SUMS. On Linux use `sha256sum -c SHA256SUMS --ignore-missing` in a directory containing the manifest and the desired files. On macOS use `shasum -a 256 FILE` and on Windows use `Get-FileHash FILE -Algorithm SHA256`. Compare the exact filename and digest.

| Filename after BitChord-1.12.0-stability.1- | Actual build and evidence |
|---|---|
| win-x64.exe | Windows runner, NSIS, native module compiled, unsigned. No Windows installation test. |
| linux-amd64.deb and linux-x86_64.AppImage | Linux runner, both uploaded, unsigned. Early local Linux smoke test covered an unpacked build. |
| mac-arm64.dmg and mac-x64.dmg | Linux runner produced both architectures. Ad-hoc signing, main executable page hashes and image structure checked. No Apple notarization, native codesign assessment or real Mac launch. |

**What happened in CI**

1. GitHub Actions was disabled on the new fork and enabled for the requested builds. The inherited desktop.yml requires upstream service configuration on published releases. The fork's stability.yml uses custom-server mode and separate package/publish permissions. The first run was superseded after correcting Linux suffixes to amd64 for DEB and x86_64 for AppImage.
2. [Run 2](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52372678704) at 81a0cd7 built Windows and Linux. The hosted macos-latest runner failed to provision after 15 minutes. [Run 3](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52374868014) tried macos-15-intel and was also cancelled before acquiring a runner. These were scheduling failures.
3. A malformed generated YAML fallback in fce4218 failed validation. fe3bb35 corrected it. The first cross-build then failed the signing tool's certificate-oriented verification with a missing CMS value. An ad-hoc build has no certificate chain. The next workflow checked the Mach-O ad-hoc flags and main executable SHA-256 page hashes directly. This does not establish Apple trust or validate every nested component.
4. [Run 6](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52376854757) at b3c576c checked out 81a0cd7. Electron Builder made macOS app directories on Linux. rcodesign 0.29.0 signed the bundles with the project entitlements. The Go DMG library github.com/leaanthony/dmg created the disk images. The job checked architecture, executable, app.asar, page hashes, and 7z integrity and contents. The package job passed. The publish job received HTTP 403 creating a release targeting an earlier SHA. The exact permission cause was not established.
5. [Run 7](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52378229745) at 2833aa9 downloaded the preserved artifacts, verified the only changed file was the workflow and created the draft against its current SHA. It validated the five files, generated SHA256SUMS, compared all six digests against GitHub and published with prerelease true and make_latest false. No binary rebuild occurred between runs 6 and 7.
6. 85351ad restored the general three-platform workflow and updated action versions with CI skipped. The historical tag's workflow is a one-time publishing retry referencing old artifacts. The current branch workflow is the reusable version. The Linux macOS fallback is historical and is not present at HEAD.

Inspect historical files without switching branches

```bash
git show 81a0cd7:.github/workflows/stability.yml
git show b3c576c:.github/workflows/stability.yml
git show 2833aa9:.github/workflows/stability.yml
git show HEAD:.github/workflows/stability.yml
```

**Future publication is deliberate.** Current stability.yml responds only to pushes on stability changing that workflow path. The package job checks the fork name and the literal marker `[stability-release]` in the head commit message. There is no manual dispatch trigger on this workflow. Bump VERSION first, update notes, explicitly authorize a new release, and use a fresh version. The marker can publish automatically. Ordinary application commits alone do not run this workflow. Default checks.yml covers main pushes and pull requests. No successful end-to-end run of the final restored workflow has been observed. Do not republish the existing release as a test.

## 8. Resumption record

No live agent session was transferred. No keys are needed to inspect this public code. The prior environment used a GitHub connection for file operations and a signed-in browser for fork creation and Actions enablement. A future agent must check its own access before remote changes. Avoid requesting credentials in chat.

Option A update-channel isolation (`e17804e`) and separate `BitChord Stability` identity/storage isolation with opt-in copy-only migration are implemented and committed locally with passing offline verification (not yet pushed or rebuilt into a published prerelease). Next priorities are native three-OS installer/side-by-side validation (including `<MigrationCard />` in a real Electron window), bumping `VERSION` before any future release, and Codex's separate download-management / library-reliability work. Preserve the existing `v1.12.0-stability.1` prerelease and user libraries.
