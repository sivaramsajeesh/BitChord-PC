# BitChord PC stability fork · Engineering handover

The latest stable release [v1.12.1-stability](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.1-stability) uses `15b71bf`. [Actions run 53009854508](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/53009854508) used `d554624` with only build workflow differences to package the exact version. Typechecking and 865 tests passed (4 shared, 233 desktop, 554 app and 74 release checks). After publication, all five installers were downloaded without authentication into a fresh directory. The Windows x64 EXE, Linux amd64 DEB and x86-64 AppImage, and Apple Silicon and Intel DMGs matched the original CI manifest and GitHub digests. The downloaded SHA256SUMS matched the original (SHA-256 `d4a4f662f1e983f6262706bac7946691c6da88e58524a85cb2856a39a8f636d4`). The tag resolves to the source commit. Both prior prereleases retained six assets. Desktop was paused during publication and restored immediately afterward.

Linux discovery checks actual default gateways, falls back to /proc/net/route and retries every ten seconds while visible. An earlier Fedora test found a device but did not establish its identity or complete pairing. Repeat on the distributed AppImage. Native Windows WASAPI playback, macOS launch, Hyprland popup placement, one unexplained Fedora exit and a multi-hour resource test remain open. Windows and Linux builds are unsigned. Linux-built Mac bundles have ad-hoc signatures and no notarization.

Earlier 1.12.0 build numbers, artifact deadlines and publication instructions below are historical. Read [agent.md](agent.md) and [todo.md](todo.md) before starting work.

## 1. Product and scope

BitChord PC is an unofficial desktop YouTube Music client with a React renderer and an Electron desktop host. The same application can run on the web with an extension. The user wants an independently maintained, better-tested PC fork. They asked for deep review of existing code, error diagnosis, targeted improvements, a personal GitHub fork, and installers from stability on Windows, Linux and macOS published as a prerelease. They corrected “Bitcode” to BitChord. The Android application and Bitchord-Desktop-Revived are separate projects.

The fork has two public prereleases. Installation on real devices, long-running playback and a complete source audit remain open. Treat each release as immutable. Recheck the branch before starting new work.

## 2. Source of truth and Git state

| Reference | Meaning |
|---|---|
| [sivaramsajeesh/BitChord-PC](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) | Personal fork, `origin/stability`. [TeamBitChord/BitChord-PC](https://github.com/TeamBitChord/BitChord-PC) is upstream. Original base was upstream v1.12 at `8d66c75`. |
| [First prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) | Tag `v1.12.0-stability.1` at `2833aa9`. Packaged `81a0cd7` with the initial fixes from `281097c`. The release tag differed from the packaged source only in workflow code. |
| [Second prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2) | Tag `v1.12.0-stability.2` and all five package checkouts point to `49e1a6bb30ae683832aaaa2b68fa7a61d70f3c44`. Embedded version `1.12.0-stability.2-ci.49e1a6b`. |
| Current integration | Stability commit `ff3ced2edecf2e51eef07e12f7bb2bd7327305c1` and validation commit `489b67654d951cb736ab863fb7123e0ed6cf3350` share tree `f910ca3c69c21bc7f5c809f0bc6509f37cfa0dc8`. The validation commit selects Mac cross-packaging. No merge back is needed. |

### Changes after stability.2

| Fork commit | Change |
|---|---|
| `14570bb` | Migration card tests and empty model directory coverage |
| `beda88b` | Fail-closed updater and initial validation workflow |
| `7b6a500` | Retain import result labels and show refresh progress |
| `34eed17` | Preserve imported models during startup and skip unsafe or incomplete copies |
| `c368a29` | Explicit first-launch preference import and regression tests |
| `8fe0ab7` | Read-only validation matrix, CI version stamp and installer verifier |
| `b05f682` | Accept only matching platform icon cache directories during builder staging |
| `c10d895` | Opt-in Linux cross-packaging for both Mac architectures |
| `b6373e2` | Disable implicit pnpm caching in the Node-only checksum job |
| `caf838f`, `cbe624a` | Integrated release guards, then refreshed the handoff |
| `bbd799f` | Run all four script suites and verify nested Mac binaries in build-only CI |
| `7759cd9` | Handle symlinked verifier invocation and more framework helper layouts |
| `74c417c` | Set and test the Debian package ID and architecture |
| `51e53b9`, `f5ca3b1` | Start cross-packaging with the same application tree, then correct Mach-O byte order and tests |
| `8449044` (local `201cfbd`) | Stage audio, lyrics and animated artwork before exposing them |
| `f6a098a` (local `e3094b9`) | Align the Linux desktop identity and stage model imports |
| `3608798` (local `b1a104f`) | Merge both changes while retaining both parents |
| `afe1170` (local `6a50508`) | Use short temporary model names and retry collisions |
| `5713942` | Record the earlier 758-test baseline and [previous build](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52696892061) |
| `d54e716` (local `4698d26`) | Recheck replaced downloads before offline playback |
| `35dd78a` (local `ec65f43`) | Handle startup, renderer and tray failures |
| `4a46cbd` (local `968603a`) | Merge the two lines of work with both parents intact |
| `ff3ced2` (local `5d05dfb`) | Guard shutdown and late tray clicks |

The four original commits remain on local branch `stability-local-5d05dfb`. The GitHub connector recreated their metadata. All four trees matched individually. The validation branch also includes its previous trigger as a parent. Its build tree matches the integrated source before this documentation update.

The original six local commits are preserved on `stability-local-c47ceec`. GitHub recreated their metadata and each corresponding Git tree matched. Use fork IDs for future work. Avoid replaying the older local copies.

### Earlier release commit map

GitHub's connector also recreated the four local commits for stability.2. The file tree SHA matched for each pair. The original series remains on `stability-local-7c37ab2`.

| Published on stability | Original local ID | Scope |
|---|---|---|
| [387300b](https://github.com/sivaramsajeesh/BitChord-PC/commit/387300ba77835fbfde8b76a633858c3668f526fa) | `e17804e` | Antigravity isolated the updater and release links. |
| [b161d13](https://github.com/sivaramsajeesh/BitChord-PC/commit/b161d130ed807ddd564b89f224d48b76ef140f35) | `b4598f2` | Antigravity isolated identity, paths and packaging and added optional migration. |
| [60d57d8](https://github.com/sivaramsajeesh/BitChord-PC/commit/60d57d8ca90ed145373ff7c600151b4f39b339c3) | `dcd9713` | Codex integrated Connect, playback, downloads, scanning and regression tests. |
| [49e1a6b](https://github.com/sivaramsajeesh/BitChord-PC/commit/49e1a6bb30ae683832aaaa2b68fa7a61d70f3c44) | `7c37ab2` | Codex corrected the displayed download and deletion paths after integration. |

```bash
git status --short --branch
git branch -vv
git diff --stat
git diff --cached --stat
git ls-remote origin refs/heads/stability 'refs/tags/v1.12.0-stability.*'
git log --oneline cf04ff6..49e1a6b
git diff --stat cf04ff6 49e1a6b
git diff --name-only 49e1a6b HEAD
```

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
| .github/workflows/{checks,desktop,stability,stability-build}.yml | General checks, upstream packaging, fork publication and read-only fork validation respectively. |
| desktop/src/appIdentity.ts, desktop/electron-builder.stability.yml, desktop/build/installer.stability.nsh | Runtime profile and product identity, packaging overrides and fork-specific NSIS behavior |
| desktop/src/migration.ts, app/src/pages/SettingsPage.tsx | Preview, selection, copying, per-item outcomes and the migration UI. Main and preload connect the two layers. |

**Storage.** `appPaths.ts` resolves the OS Music directory or falls back to home/Music if lookup throws. The fork uses `BitChord-Stability` and the upstream build uses `BitChord`. Each root contains cache, config, thumbnails, songs and lyrics. Settings and playback read the newest parseable copy of `config/settings.json` or `config/playback.json` across the Music root and userData, with atomic write fallback to userData/config. Settings recovery does not guarantee a writable song directory.

**Useful upstream notes.** Check docs/queue-and-player.md, docs/youtube-playback.md, docs/automix.md, docs/youtube-signin.md, docs/lyrics.md, docs/spotify-and-discord.md and desktop/README.md. Prefer executable code if documentation disagrees.

## 4. What changed and why

### Initial v1.12 fixes

Most product features above pre-existed. The application patch focused on failure handling. Inspect `git show 281097c` for exact code and test changes.

| Status | Implementation and evidence | Remaining gap |
|---|---|---|
| Implemented and tested | desktop/src/storage.ts validates parsed JSON as a non-array object and uses own-key lookups. Previously null, primitive and array roots caused exceptions or lost writes. storage.test.ts covers five invalid input forms, flush and reopen. | Recovery uses defaults and does not reconstruct lost settings. |
| Implemented and tested | appPaths.ts catches missing OS Music resolution. configStore.test.ts verifies creation and persistence in the home fallback. A fresh-profile Linux run exposed config and playback IPC errors. The rebuilt app persisted settings and survived the timed check. | An unavailable path differs from an existing unwritable directory. Download writes may still fail. The exact cause of the first process signal was not established. |
| Implemented, partial runtime validation | tray.ts catches tray creation and popup load failures, cleans up and turns off hiding if the tray is unusable. main.ts captures the intended window, reports startup or page-load errors and registers second-instance handling after initialization. tray.test.ts simulates a native failure. | The asynchronous popup path, startup hangs and real OS window managers need testing. This does not prove all Windows no-window reports fixed. |
| Implemented and tested | downloads.ts iterates Unicode code points, caps stems at 150 UTF-16 units and 230 UTF-8 bytes, filters reserved Windows stems and preserves numeric sidecar suffixes. Mixed-case extension handling uses the actual extension when stripping. Long-title failures and mismatched lyrics were reproduced. | Total path length and user permissions depend on the machine. |
| Implemented and tested | Exclusive open with wx reserves a song filename, retries EEXIST with numbering, closes the handle and removes failed writes. Four simultaneous synthetic saves verify independent contents. The original race was found by inspection and did not fail reliably before the fix. | Abrupt termination is outside the cleanup guarantee. Lyrics and art do not use the same allocation scheme. |
| Implemented and extended | The first scanner limited batches to eight and checked 120 files. The second release keeps recognizable files even when optional tag inspection fails. | Production library performance and inaccessible storage require real-world checks. |
| Implemented and tested | app/src/connect/session.ts detects new peers, forces state/queue publication, subscribes before awaiting the initial snapshot and ignores that snapshot after a newer device snapshot or teardown. session.mute.test.ts reproduces missed queue and stale initialization responses. | Physical phone timeline, buffering and reconnection are unverified. |
| Implemented and tested | desktop/src/exclusiveAudio.test.ts mocks Electron for pure device-selection tests. app/vite.config.ts explicitly accepts BITCHORD_CUSTOM_SERVER_ONLY=1 to build without a default party endpoint. | Device mocks do not exercise WASAPI. Opting out of the build-time endpoint check does not provision a service. |

### Changes in stability.2

**Update isolation.** The previous upstream latest-release endpoint could offer a same-base stable build while ignoring fork prereleases. `desktop/scripts/build.mjs` injects the repo, channel and flavor. `desktop/src/updateRelease.ts` and `updates.ts` preserve upstream stable defaults. Fork builds use `disabled` and the personal repo. Disabled mode skips cleanup of staged updates, timers and network checks. Release links resolve to the fork. Invalid explicit update settings fail closed. Version notes are scoped by repository and version, and bare stable tags no longer match prerelease suffixes. There is no active fork auto-update feed.

**Identity and installer.** `appIdentity.ts` resolves the build flavor. An invalid explicit flavor fails the build. `main.ts` sets the fork's name and userData before the single-instance lock. The profile is `BitChord Stability`, or `BitChord Stability Dev` in development. The development Music root is `BitChord-Stability-Dev`. Windows and tray labels use the resolved identity. The packaging override uses `io.github.sivaramsajeesh.bitchord-stability`, Linux executable `bitchord-stability` and the `BitChord-Stability-` artifact prefix. The NSIS include omits the legacy upstream uninstall hook. Upstream packaging files remain intact. Connect discovery still uses `_bitchord._tcp`.

**Opt-in migration.** The first prerelease shared upstream locations. An empty new library can mean media remains in the old directory. Back up both profiles before manual testing. When data is detected, **Settings → Import from Upstream BitChord** previews preferences and model sizes. **Copy Selected** invokes sender-checked, fork-only IPC. The current importer applies individual app preferences via **Review settings**. **Copy Selected** copies allowlisted non-secret tray/audio preferences and selected models, skips existing destinations and reports per-item outcomes. It leaves originals, songs, artwork, lyrics, cookies, credentials, pairing keys, playback state and update caches alone. Users may separately copy their own media and refresh Downloads. Sign-in and pairing may be required again.

**Download consistency.** `download.ts` guards against stale existence checks, late removal results and old disk listings. Failed removals stay indexed. A linked video ID wins over a duplicate disk ID. Disk-only artist edits refresh names and unrelated album IDs are dropped. `downloads.ts` preserves shared sidecars until the last audio format disappears and avoids deleting them when enumeration fails. The integration pass found hardcoded upstream paths in the deletion prompt. Main passes the resolved Music folder through preload and `DesktopApi` to `DownloadsPage.tsx` and the YouTube playback error message.

**Library scans.** Three overlapping refreshes previously reached 24 simultaneous readers. A running scan now shares one queued follow-up and drains batches of eight. The scanner compares file identity, size and timestamps around tag reads and rechecks directory membership. It retries one unstable snapshot. A second change or an inaccessible directory keeps the previous renderer index and produces guidance. A confirmed empty directory clears the index. Lyrics are indexed with a case-variant filesystem fallback. `mediaTags.ts` checks FLAC block bounds and limits block counts and text sizes for malformed FLAC and MP4 metadata. A change after the final directory check may still require another refresh.

**Connect and recovery.** `session.ts` tracks state and queue deliveries per peer. Failed snapshots retry on later ticks. A late failure cannot invalidate a newer successful attempt. Commands such as Next are never replayed automatically. A stale transfer completion after disconnect cannot take control. When state precedes the queue, the reported song wins, with a single-track fallback for ambiguous matches. Rejected loads restore the paused desktop context. Disconnects recover playable music locally without autoplay. Queue clears and metadata updates propagate, and `player.ts` preserves matching entry IDs. The playhead stops extrapolating after track end and avoids negative elapsed time. Duplicate Play is ignored during loading or buffering. `desktopPlaybackSync.ts` protects buffering tracks during history refreshes and excludes mirrored playback from local resume saves.

## 5. Reproduce locally

Use Bash syntax below. Local verification used Node 24 and pnpm 11.25.0. The root manifest declares pnpm 12.11.2. Packaging jobs use pnpm/action-setup before Node 24 cache setup. Dependency-free jobs disable package-manager caching. Record actual versions and preserve the frozen lockfile.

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

Set these values in the shell used for development or packaging. The defaults otherwise select upstream identity and update behavior. These settings reproduce the fork configuration. They do not change the package version or provision external services.

```bash
export BITCHORD_APP_FLAVOR=stability
export BITCHORD_UPDATE_REPO=sivaramsajeesh/BitChord-PC
export BITCHORD_UPDATE_CHANNEL=disabled
export BITCHORD_CUSTOM_SERVER_ONLY=1
export CSC_IDENTITY_AUTO_DISCOVERY=false
```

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
pnpm --dir desktop exec vitest run src/appIdentity.test.ts src/appPaths.test.ts src/migration.test.ts src/updates.test.ts
pnpm --dir app exec vitest run src/pages/SettingsPage.test.tsx src/pages/DownloadsPage.test.tsx src/playback/download.test.tsx
git diff --check
```

### Build and package without publishing

Use the environment above. Choose the packaging target for your host. On Windows, install the supported Visual Studio C++ tools and Windows SDK, then run `npx --yes node-gyp install` in Git Bash before building. Confirm `desktop/out/wasapi_exclusive.node` exists afterward.

```bash
pnpm --dir desktop build:app
# Optional launch in a disposable desktop profile
pnpm --dir desktop exec electron .
# Choose one native target
pnpm --dir desktop exec electron-builder --config electron-builder.stability.yml --linux --publish never
pnpm --dir desktop exec electron-builder --config electron-builder.stability.yml --mac --publish never
pnpm --dir desktop exec electron-builder --config electron-builder.stability.yml --win --publish never
```

Outputs include `desktop/out`, `desktop/renderer` and `desktop/release`. For an unpacked Linux build use `--linux dir`. The local build used `--config.electronDist=node_modules/electron/dist` with the installed Electron runtime. A restricted package cache blocked module collection on the first attempt. Access to the local cache resolved it. The resulting executable is `linux-unpacked/bitchord-stability`. The local archive is separate from the released Actions packages. CI set the embedded version with `npm pkg set version` in its disposable desktop checkout. Do not edit the tracked manifest just to run tests.

## 6. Test evidence and unresolved risks

### Final integrated results at 49e1a6b

| Check | Local and GitHub Actions evidence |
|---|---|
| TypeScript | `pnpm typecheck` passed for shared, desktop, app and extension. |
| Application | 515 passed in 82 files |
| Desktop | 122 passed in 19 files, including multicast discovery with socket access |
| Shared | 4 passed in 1 file |
| **Total** | **641 passed in 102 files, 0 failed, 0 skipped**. The extension is typechecked. It has no separate Vitest suite in this count. |
| Build | Fork renderer, Electron main and preload built locally. Unpacked Linux packaging and archive verification passed. The Windows CI job checked the native module. See section 7 for the five release packages. |

### Latest validation on the integrated source

[Actions run 52800594911](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911) completed all four jobs for `1.12.0-ci.489b676`. Both local and CI runs passed typechecking and **791 tests**. The workspace total was 717 across 105 files (538 app, 175 desktop and 4 shared). The four release and installer test files passed 74 tests across 11 suites. The local stability desktop and renderer build passed. Earlier local Linux packages have separate checksums. Local happy-dom logged a YouTube preflight rejection. Live streaming remains unverified.

| CI artifact | Evidence |
|---|---|
| [Windows x64 EXE](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911/artifacts/18261661565) | Built and verified on Windows. Installation and WASAPI hardware behavior remain open. |
| [Linux DEB and AppImage](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911/artifacts/18262480259) | Both passed verification. The DEB identity check confirmed `bitchord-stability` and `amd64`. |
| [Apple silicon and Intel DMGs](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911/artifacts/18262475713) | Linux cross-build, ad-hoc signed. Each bundle passed checks on 13 binaries. The verifier checked 55,507 arm64 pages and 56,967 x64 pages and skipped 14 symlinks per bundle. |
| [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911/artifacts/18260804062) | Exact five-file set with matching version, generated and checked manifest, five individual OK results from sha256sum. |

GitHub lists expiration on January 6, 2027 between 17:18 and 17:21 UTC. This run created no release. After expiration, use a fresh authorized build and its own manifest.

**Fedora x86-64 trial.** Download the Linux and SHA256SUMS archives above while signed in to GitHub. Extract both into one empty directory. From that directory, verify the AppImage against the matching entry before running it in a disposable graphical account. Use the AppImage on Fedora and reserve the DEB for Debian-based hosts. Avoid sharing the everyday Stability profile during QA.

```bash
image=BitChord-Stability-1.12.0-ci.489b676-linux-x86_64.AppImage
awk -v file="$image" '$2 == file' SHA256SUMS | sha256sum --check - && chmod +x "$image" && "./$image"
```

**Startup and tray.** In `desktop/src/main.ts`, a successful load schedules a single 1,500 ms fallback if ready-to-show never arrives. Showing or replacing the window cancels it. A renderer exit before first display reports one error and quits. A failed instance lock stops initialization. In `desktop/src/tray.ts`, active popup failure disables close-to-tray and restores a hidden window. Stale popup callbacks are ignored and pending requests settle on shutdown. Integration reproduced three failures involving a delayed settings read and clicks after quit or disable. Guards now prevent those reopenings. The 31 tests in `main.test.ts` and `tray.test.ts` simulate Electron. A hung load, a crash after display and actual shell behavior remain open.

**Offline playback.** In `app/src/playback/downloadedStore.ts`, a delayed file check could prune a replacement or return an old path with new metadata. The resolver checks the path and metadata identity after IPC and retries once. A second change returns no candidate without deleting the entry. A rejected IPC check preserves the candidate. `download.ts` uses the same resolver for verification. Seven new cases in `download.test.tsx` cover these races and removal. Real audio output still needs testing.

**Download recovery.** A scan could list a one-byte song before a simulated full-disk error. `desktop/src/downloads.ts` now stages writes under short random .part names. A hard link publishes a completed song without overwriting a concurrent save. Unsupported volumes use exclusive copying and scans wait for that copy. Lyrics and animated art replace the old file by rename after writing. Tests in `downloads.test.ts` cover full disk, access denial, duplicate names and preservation of old data. A forced exit can leave ignored staging files. The fallback copy can still be interrupted by a process kill.

**Model imports.** `desktop/src/migration.ts` copies into an exclusive sibling .part and hard-links the result into place. A long original name previously exhausted the filename limit. A collision on a temporary name could also be mistaken for a completed import. Short independent names now get up to three attempts, preserving other writers’ files. Repeated staging collisions report failure. See `migration.atomicCopy.test.ts` and `migration.test.ts`. A volume without hard links can reject model imports.

**Linux identity.** `desktop/electron-builder.stability.yml` sets `extraMetadata.desktopName` to `bitchord-stability.desktop` and enables `linux.syncDesktopName`. Inspection of both local packages confirmed `StartupWMClass=bitchord-stability` and the packaged app metadata. Real taskbar grouping on Wayland and X11 still needs observation.

### Earlier macOS verifier validation

[Actions run 52692863791](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791) passed all four jobs for `1.12.0-ci.f5ca3b1`. Linux typechecking passed. The 743 tests comprise 531 app, 135 desktop, 4 shared and 73 release and installer tests. The 73 tests passed again locally after integration. Antigravity separately reported 37 offline mock GitHub scenarios covering policies, triggers and draft recovery. These simulations are outside the 743 count.

| Output | Evidence |
|---|---|
| [Windows x64 EXE](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791/artifacts/18216863031) | Windows runner built and verified the installer |
| [Linux DEB and AppImage](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791/artifacts/18216354934) | Both verified. dpkg-deb confirmed `bitchord-stability` and `amd64` |
| [Apple silicon and Intel DMGs](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791/artifacts/18217385788) | Linux cross-build with ad-hoc signatures. 13 binaries per architecture, 55,507 arm64 and 56,967 x64 pages verified. 14 symlinks skipped per bundle |
| [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791/artifacts/18216267726) | Exact five-file set checked, manifest regenerated and verified, five individual OK results from sha256sum |

Artifacts expire after seven days. Keep these CI files separate from public releases. No native installation or Apple notarization was established.

The [first attempt](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692538916) rejected actual Electron binaries because the verifier and fixtures shared a byte-order mistake. Bytes `cf fa ed fe` decode to `0xfeedfacf` with readUInt32LE. The tests now use literal on-disk bytes and reject the reversed header. No application code changed in this fix.

For Debian packaging, the scoped npm name caused Electron Builder to fall back to the display name with spaces. The fork override now sets `deb.packageName` explicitly. Local Fedora packaging used isolated Debian compatibility libraries and dpkg-deb without a host installation. Local 1.12.0 packages and their hashes are separate from the versioned CI artifacts.

### Earlier release hardening

The earlier merge `caf838f` matched local `4a8890d` (tree `a84f0cf067318a25e8edf945d91d49b4094bf3c3`). It changed the release workflow, scripts and engineering notes.

- `.github/workflows/stability.yml` separates preflight, package, verification and environment-gated publication. Only an exact version-matched non-merge release subject on the workflow path or explicit confirmed dispatch can request a release. Ordinary documentation and integration commits must skip packaging and publication.
- `scripts/check-release-environment.sh` and `scripts/release-guards.mjs` verify reviewer identities and one exact stability deployment branch before packaging and again before writes. The original flat policy fixtures missed GitHub’s paginated object format. Corrected fixtures test missing and malformed data, extra branches and denied API calls. Both parent-count checks fetch two levels of history.
- Draft recovery rejects unrelated assets and preserves matching files. Replacing known mismatches requires explicit authorization. Publication checks uploaded state and digests for five installers plus the manifest. Never rerun historical publishing jobs.
- `scripts/verify-macos-bundle.mjs` checks architecture, main and nested binaries, signed pages and app.asar. Regression coverage includes truncated helpers. Synthetic checks cannot confirm Gatekeeper, notarization or native launch.

**Historical baseline.** The earlier integration passed 670 workspace and 63 release tests. [Run 52542420189](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52542420189) confirmed that an ordinary push skipped packaging, verification and publication. Actual approval and publication remain untested. Run the release suites from the repository root in Bash.

```bash
node --test scripts/{release-guards,verify-release-workflow,verify-stability-artifacts,verify-macos-bundle}.test.mjs
```

### Earlier validation after stability.2

[Actions run 52537133168](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52537133168) at `b6373e2` passed all four jobs. The CI version is `1.12.0-ci.b6373e2`. Linux passed typechecking and 670 tests (531 app, 135 desktop, 4 shared). The local workspace suite passed across 103 files, and the fork desktop build passed. The independent Node verifier suite passed 18/18 locally.

The Windows x64 EXE, Linux amd64 DEB and x86_64 AppImage, and arm64 and x64 Mac DMGs passed per-target validation. The combined job enforced five nonempty regular files with matching versions, generated SHA256SUMS, rechecked it and reported five OK results with `sha256sum -c`. CI artifacts have seven-day retention. No tag or release was created.

- **Fail-closed updater download integrity (`desktop/src/updates.ts`, `desktop/src/updates.test.ts`):** `startDownload()` rejects with `{ state: 'failed', message }` before creating `updates/`/`*.part` or calling `net.fetch` when `asset.sha256` is missing or `asset.size` is missing/non-positive/non-finite. Existing post-download byte-count and SHA-256 checks and `.part` cleanup remain intact. Upstream attribution links in `SettingsPage.tsx` (`COLOPHON_LINKS`) and `VersionNotesDialog.tsx` (`FALLBACK_BANNER`) were reviewed and intentionally preserved (`Open on GitHub` already routes to the fork releases page).
- **Workflow behavior** — `stability-build.yml` runs on pushes to `stability-validate/**` with read-only contents access. Manual dispatch depends on default-branch registration. Build jobs install pnpm before Node 24 cache setup. Publication remains separate.
- **Failures and recovery** — [First attempt](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52535101536) rejected Windows `.icon-ico`. The verifier permits that directory on Windows and `.icon-icns` on Mac only with builder extras enabled. Combined checks stay strict. [Second attempt](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52535871177) passed Windows and Linux but native Mac capacity remained queued. On `stability-validate/ci-check` only, a push message containing `[cross-mac]` selects Ubuntu packaging for Mac. [Third attempt](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52536546856) packaged all five but setup-node tried to cache absent pnpm in checksums. Setting `package-manager-cache: false` there resolved it.
- **Mac evidence** — checked main executable CPU types, ad-hoc signature page hashes, app.asar presence and 7-Zip DMG integrity. Nested signatures, Gatekeeper behavior, notarization and native launch remain open. Windows and Linux packages are unsigned. Treat [the original audit](docs/ci-stability-validation.md) as historical where it predates these fixes.
- **First-launch recovery** — startup created settings.json before file migration. `desktop/src/migration.ts` now exposes ten validated preferences. `app/src/pages/PreferenceImport.tsx` shows only supported differences and applies selected fields through existing stores. It guards against remote playback and stale edits, attempts rollback on synchronous errors and supports undo while mounted. Credentials, custom endpoints and live volume are excluded. In a disposable Linux Electron profile, a 700 ms lyric offset and playback statistics survived restart. Unselected syllable timing stayed off and original bytes were unchanged. Raw IPC copy was blocked.
- **Earlier smoke test** — synthetic migration preserved all 11 upstream file hashes and excluded private values. The earlier whole-file settings collision prompted the explicit import above.
- **Remaining checks** — visible dual-app coexistence, tray, hardware playback, native install and uninstall, OS credential stores and physical phone synchronization. See [the work queue](todo.md).

Run `node --test scripts/verify-stability-artifacts.test.mjs` separately from the workspace suite. The tests exercise child processes including sha256sum. A sandbox EPERM during subprocess startup cleared in an environment permitting local subprocesses.

### Reproduction evidence

- The updater-only checkpoint passed 585 tests. Identity and migration brought that independent checkout to 607. The separate Codex and updater integration passed 619 before adding identity and migration. Use 641 for the final combined source. Do not add these overlapping runs.
- Seven initial Connect regressions, two desktop history/resume regressions and seven initial scanner regressions failed against their respective baselines before fixes. Additional coverage checks stale send failures, rejected transfers, disconnect recovery, empty queues, oversized tags and refresh retries. Inspect `session.playbackStop.test.ts`, `desktopPlaybackSync.test.ts`, `download.test.tsx` and `downloads.test.ts`.
- On Linux, a temporary synthetic fixture produced 3,000 unique paths from 3,000 small mock MP3 files. The initial scan took 252 ms and the final run 241 ms. Both sampled about 8 MiB additional peak RSS and eight extra descriptors via `/proc/self/fd`. These are single runs with tiny files. They do not establish performance on a real collection. The temporary benchmark is separate from the committed 120-file test.
- The local happy-dom run logged rejected YouTube preflight requests (403 and 405) despite passing assertions. Live streaming and authentication remain unverified. Listen Together needs a custom endpoint. Last.fm and add-ons requiring BitChord authentication were unavailable in these builds.
- No native three-OS acceptance pass, real profile migration, two-app coexistence test, physical phone synchronization, Windows WASAPI hardware run or long-duration playback certification has been completed. An earlier headless Linux smoke test used an older unpacked build. It does not validate these installers.

## 7. Published assets and recovery history

### Current prerelease

[Release 501997650](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2) was published on 29 December 2026 at 07:07:56 UTC. It is marked as a prerelease. The GitHub tag omits the CI suffix. The original files retain it. The [published manifest](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) contains exactly these five lines.

```text
bd28b6454297ed8b4a1322a2703feb6b225fb09cac60bc6da05d5703bbc9c225  BitChord-Stability-1.12.0-stability.2-ci.49e1a6b-linux-amd64.deb
4b633529ed005d69b451721bd7c032f44bce2059bc16741d62306f0a3c124da2  BitChord-Stability-1.12.0-stability.2-ci.49e1a6b-linux-x86_64.AppImage
26848018cc16a865bb2877b63427b35cecc536c5e66e83badc6db97de0fa858a  BitChord-Stability-1.12.0-stability.2-ci.49e1a6b-mac-arm64.dmg
9b84cf9efb0ced72e3db555935ac45c6645697e3849ca1b8036f546018506dba  BitChord-Stability-1.12.0-stability.2-ci.49e1a6b-mac-x64.dmg
f201afa0a54e67ca9f98952c950c5a859652322592264f48ef64f2a851ebf6ba  BitChord-Stability-1.12.0-stability.2-ci.49e1a6b-win-x64.exe
```

Use the manifest from the same release as the selected installer. In a clean Linux download directory run `sha256sum -c SHA256SUMS --ignore-missing` and check that the intended filename reports OK. On macOS compare `shasum -a 256 FILE` with its line. In Windows PowerShell compare `Get-FileHash -Algorithm SHA256 -LiteralPath "FILE"` with the same filename. Checksums establish byte integrity. They do not establish platform trust.

| Output | Workflow evidence | Remaining limitation |
|---|---|---|
| Windows x64 NSIS EXE | [Windows job](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52468687372/job/162314841802), artifact `18122214090` | Unsigned. Native installation and WASAPI output untested. |
| Linux amd64 DEB and x86_64 AppImage | [Linux job](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52468687372/job/162314841526), artifact `18123011258` | Unsigned. Desktop sessions and package installation untested. |
| macOS Apple silicon and Intel DMGs | [Cross-build](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52469317515), artifact `18122888196` | Built on Linux, ad-hoc signed and not notarized. Native Mac launch, Keychain and Gatekeeper untested. |

### How the second release was built

1. The regular [stability push](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52468493926) skipped publication. The normal workflow couples packaging to a release marker, so the separate `stability-build-49e1a6b` branch carried build-only jobs with the checkout pinned to the published source. The branch contains workflow changes, not the source tag.
2. The [initial attempt](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52468544246) failed on Linux and Windows because setup-node tried to cache pnpm before installation. [Build workflow 650054a](https://github.com/sivaramsajeesh/BitChord-PC/blob/650054a0ea5adaf013bce671b992bec9b42177a4/.github/workflows/stability.yml) set `package-manager-cache: false`. The [next run](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52468687372) produced Windows and Linux artifacts. The native macOS job remained queued when the fallback was selected.
3. [Mac workflow cd29fcc](https://github.com/sivaramsajeesh/BitChord-PC/blob/cd29fcc3f090345989fc3aa05da212777657e42d/.github/workflows/stability.yml) used Electron Builder on Ubuntu, rcodesign and the DMG builder. It checked architectures, the executable and app.asar, main executable signature page hashes, and both disk images with 7-Zip. These are the Mac packages that shipped.
4. After explicit approval, the [publication job](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52469877978) verified the three archive SHA-256 values and the five expected, nonempty files. It generated SHA256SUMS, staged a draft, compared all six uploaded digests with local values and published with prerelease enabled and latest disabled. A separate public API check matched the downloaded checksum manifest to all five assets and verified both release tags. The previous release ID, metadata, asset IDs, sizes and digests remained unchanged.

**Historical warning.** The old release workflow had stale version and caching settings. The integrated workflow supersedes it. The old one-off publication branch must stay retired.

### First prerelease history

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
6. Commit `85351ad` restored the general three-platform workflow. The later fork-specific changes shipped in the second prerelease. Historical workflow files are useful for diagnosis only.

## 8. Resumption record

Start from origin/stability in an isolated worktree. Verify the Fedora AppImage as described in section 6. Record visible first and second launches, tray close and restore, independent profile state, local playback, persistence and actual exit. Without a graphical host, continue [interrupted download recovery](todo.md#2-exercise-remaining-reliability-risks). The release environment, token access and live approval behavior remain unverified.

The handover is repository-based. Neither a running agent session nor credentials were transferred. Both tools worked in separate checkouts. Fetch the current branch and compare source trees before integrating any outstanding local work. The earlier patches and source archives predate the public commit IDs.
