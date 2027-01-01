# BitChord PC · Work queue

[v1.12.1-stability](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.1-stability) at `15b71bf` passed 865 automated checks. All five public downloads and the checksum file were verified. Preserve the stable release and both previous prereleases. Record the exact artifact hash, OS, test setup and observed results. Treat older CI artifact deadlines below as historical.

## 1. Verify hotspot pairing and native installation

**Next task** — use a disposable Fedora profile and the verified 1.12.1 AppImage. Enable Connect on the phone and Find Phones on This Network on PC. Check Search again, automatic retries, matching codes, encrypted session, queue handoff, seek and volume in both directions, then toggle the hotspot and verify reconnection. Record the phone platform and app version without pairing secrets.

Repeat tray-disabled closing and renderer recovery on Hyprland, test a long playback session for process leaks and check Windows audio and native Mac launch. Keep model inference and interrupted downloads in the manual test plan.

```bash
pnpm --dir desktop exec vitest run src/main.test.ts src/tray.test.ts
pnpm --dir app exec vitest run src/playback/download.test.tsx
pnpm --dir desktop exec vitest run src/appIdentity.test.ts src/appPaths.test.ts src/migration.test.ts src/migration.atomicCopy.test.ts src/downloads.test.ts
pnpm --dir app exec vitest run src/pages/SettingsPage.test.tsx src/pages/DownloadsPage.test.tsx
```

- [x] Covered migration preview, selection, partial failure, retry, progress, result labels, empty directories, model preservation, explicit import, stale values, rollback and undo. All 17 SettingsPage tests passed.
- [ ] Extend the isolated Linux smoke test to simultaneous GUI launches, independent locks, credentials and device IDs. Verify re-import, interrupted copy and uninstall in disposable profiles. Earlier synthetic checks preserved 11 upstream hashes. Selected settings survived a headless Linux restart.
- [ ] Record native launch, playback, settings persistence, tray, relaunch and uninstall separately for each platform. Distinguish CI build `1.12.0-ci.489b676` from published stability.2. Check each set against its own SHA256SUMS.
- [ ] **Apple silicon and Intel Macs** — highest uncertainty. Mount each matching DMG. Run `hdiutil verify /path/to/build.dmg`, `codesign --verify --deep --strict --verbose=2 "/path/to/BitChord Stability.app"` and `spctl --assess --type execute --verbose=4 "/path/to/BitChord Stability.app"`. Record signature integrity separately from Gatekeeper policy. Test launch, helper processes, renderer, tray, settings, playback, close and relaunch. Cross-generated image checks cannot establish notarization or native execution. Prefer a native macOS rebuild before promoting.
- [ ] **Windows x64** — run NSIS in a clean VM. Check startup with a fresh profile, disabled tray, normal tray, second launch, a blocked Music folder, malformed settings, Unicode titles and duplicate saves. Test default output and a real WASAPI exclusive device, including seek, pause, device removal and recovery. Native module compilation alone does not prove sound output.
- [ ] **Linux x64** — test the AppImage on Fedora or another compatible system and DEB on Debian/Ubuntu. Exercise Wayland and X11 if available, with and without a tray host. Verify right-click menu, show/hide, quit and shutdown. Test both configured and absent XDG Music paths. Verify playback state survives relaunch. The earlier headless check covered an older unpacked build.
- [ ] Check Windows shortcut and registry isolation, DPAPI, macOS bundle identity and Keychain, and Linux desktop entry and libsecret. Confirm no upstream update prompt or poll on launch. Document pass, reproducible failure or missing hardware for every platform.

## 2. Exercise remaining reliability risks

- [x] Covered missing ready-to-show after load, renderer failure before display, duplicate launch, rejected popup loads, failed tray creation, stale events, pending tray requests and shutdown during settings loading in 31 Electron mock tests.
- [ ] Validate [#124](https://github.com/TeamBitChord/BitChord-PC/issues/124) and [#93](https://github.com/TeamBitChord/BitChord-PC/issues/93) on native desktops. Investigate a page that never finishes loading and renderer loss after first display separately. Avoid restart loops.
- [x] Fixed offline playback selecting an obsolete path or pruning a replacement. Covered same-name replacement, removal, repeated changes, confirmed absence and rejected IPC in seven new tests.
- [x] Staged song and sidecar writes. Regression tests cover scan visibility, full disk, permission failures, duplicate names, fallback copying and abandoned staging files.
- [ ] Continue [#109](https://github.com/TeamBitChord/BitChord-PC/issues/109) with real interruptions on disposable volumes, especially during exclusive copy. Exercise long Windows paths, denied directories, sidecar association, tagging and IPC errors. Check the UI reports failures and supports retry.
- [x] Staged model imports and tested long filenames, retries, copy and link failures, cleanup and concurrent writers.
- [ ] Test model import on a disposable volume without hard links. Verify an actionable error and preservation of both profiles. Do not remove another writer’s temporary files.
- [ ] Repeat the 3,000-file synthetic scanner check with a real, authorized mixed-format library, slow storage, unreadable files, many album covers and files changing throughout a scan. Measure UI responsiveness, memory, descriptors and elapsed time. Verify the retry message and preservation of the last good index. Inspect persistence when browser storage is full.
- [ ] Reproduce [#110](https://github.com/TeamBitChord/BitChord-PC/issues/110) on a paired phone. Compare the player, outgoing state and phone timeline during late join, pause, seek, reconnect, buffering, crossfade, unknown duration and exclusive mode. Exercise out-of-order queues, duplicate IDs, failed sends and network loss during transfer. Verify a single active speaker and recovery at the correct song and position.
- [ ] Test long playback sessions, suspend and resume, gapless transitions, account switching, stream resolution, offline recovery and scrobbling. Check the renderer and extension bridge with authorized services. Investigate the YouTube preflight warnings independently of unit test pass counts.
- [x] Review updater behavior for missing asset size or digest before enabling any feed. Check Settings links and the version-notes fallback for upstream references. Keep the fork disabled by default and preserve upstream behavior. **Done locally:** `desktop/src/updates.ts` (`startDownload`) now fails closed with `{ state: 'failed', message }` before creating files or calling `net.fetch` if `sha256` is missing or `size` is missing/non-positive/non-finite (`updates.test.ts` 6/6; post-download checks and `.part` cleanup preserved). `SettingsPage.tsx` `COLOPHON_LINKS` and `VersionNotesDialog.tsx` `FALLBACK_BANNER` were reviewed as intentional upstream attribution and left intact (`Open on GitHub` already routes to the fork releases page). Fork remains disabled by default.

## 3. Prepare a repeatable build

- [x] [Actions run 52800594911](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911) passed four jobs for `1.12.0-ci.489b676`. Its tree matches `ff3ced2`. All 791 tests and five installer SHA-256 checks passed. No release was published.
- [x] Verified the Windows staging cache exception, Debian package ID and amd64 architecture, exact installer set and dependency-free checksum setup. Local DEB and AppImage checks also passed.
- [ ] Run a native Mac build when separately authorized. Omit the cross-packaging marker. Check signing, Gatekeeper and launch on both architectures. Linux-based checks verified 13 binaries per architecture.
- [x] Integrated release hardening and corrected the little-endian Mach-O header check. The expanded release suite passes 74 tests locally and in CI.
- [x] Antigravity reported 37/37 offline GitHub simulations including policy revocation, interrupted drafts, unexpected assets and digest failures. Real approval enforcement remains unverified.
- [x] Build-only CI now runs all four script suites and the nested Mac verifier. Regression tests cover literal Mach-O bytes and swapped headers.
- [x] Aligned the fork desktopName and verified StartupWMClass in the local DEB and AppImage.
- [ ] Check actual Linux window grouping on X11 and Wayland. Reproduce any Windows AppUserModelID mismatch against the NSIS shortcut before changing runtime identity.
- [ ] Run actionlint when available and retain reproducible mock GitHub rehearsals for subsequent workflow changes.
- [ ] Before any separately authorized publication, verify the stability-release environment, required reviewers, exact stability branch rule and token read access. Confirm the proposed v1.12.0-stability.3 tag is unused, draft state is known, notes are accurate and embedded versions match. Do not reuse older CI installers or historical publishing jobs.
- [ ] Decide with the maintainer whether to provide a party endpoint, authenticated add-ons, Last.fm and platform signing or notarization. Never put credentials in source or handoff files.

## 4. Continue the code review

- [ ] Maintain a subsystem review ledger covering inputs, state ownership, failure modes, recovery, tests and remaining risks. Include service boundaries, storage, IPC, player decks and queue transitions. Compare upstream planner changes before considering a backport. A full line-by-line review remains open.
- [ ] Track CPU and memory over long sessions and repeated scans. Separate synthetic measurements from real-device results. Document any reproducible regression before expanding scope.

## Completed and verified

- [x] Preserved the first stability release and its five packages plus checksums. Implemented updater isolation, distinct app and storage identities, the installer override and opt-in importer.
- [x] Integrated Connect delivery and queue fixes, handoff recovery, desktop resume protection, download collision and deletion handling, bounded library scans, tag parsing limits and correct Music folder labels.
- [x] The synthetic 3,000-file scan and 641 tests passed at stability.2. The latest run passed 717 workspace tests (538 app, 175 desktop and 4 shared) plus 74 release checks and typechecking.
- [x] Built Windows and Linux installers and cross-packaged both Mac DMGs. Published five installers and verified [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) against the public asset digests. See [release evidence](handover.md#7-published-assets-and-recovery-history).
- [x] Added fail-closed update integrity, migration UI and model protections, and explicit settings review after first launch. Verified the selected offset and playback statistics on restart with a disposable Linux profile.
- [x] Integrated `b05f682`, `c10d895` and `b6373e2` without changing the release workflow or existing releases.
