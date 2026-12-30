# BitChord PC · Work queue

The published baseline is [v1.12.0-stability.2](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2) at `49e1a6b`. Read [agent.md](agent.md) and [handover.md](handover.md) first. Preserve the two public releases. Record the commit, OS, architecture, fixture, reproduction, observed result and any hardware limitations for each check.

## 1. Validate migration and installation

**Next step** — validate the latest installers on disposable native systems. Start with Windows shortcut and taskbar identity, Linux desktop grouping and Mac launch. Exercise explicit migration, relaunch and uninstall without changing upstream profiles.

```bash
pnpm --dir desktop exec vitest run src/appIdentity.test.ts src/appPaths.test.ts src/migration.test.ts
pnpm --dir app exec vitest run src/pages/SettingsPage.test.tsx src/pages/DownloadsPage.test.tsx
```

- [x] Covered migration preview, selection, partial failure, retry, progress, result labels, empty directories, model preservation, explicit import, stale values, rollback and undo. All 17 SettingsPage tests passed.
- [ ] Extend the isolated Linux smoke test to simultaneous GUI launches, independent locks, credentials and device IDs. Verify re-import, interrupted copy and uninstall in disposable profiles. Earlier synthetic checks preserved 11 upstream hashes. Selected settings survived a headless Linux restart.
- [ ] Download the **published** packages from the release above and match each against its SHA256SUMS entry. Record native launch, playback, settings persistence, tray, relaunch and uninstall results separately from package integrity.
- [ ] **Apple silicon and Intel Macs** — highest uncertainty. Mount each matching DMG. Run `hdiutil verify /path/to/build.dmg`, `codesign --verify --deep --strict --verbose=2 "/path/to/BitChord Stability.app"` and `spctl --assess --type execute --verbose=4 "/path/to/BitChord Stability.app"`. Record signature integrity separately from Gatekeeper policy. Test launch, helper processes, renderer, tray, settings, playback, close and relaunch. Cross-generated image checks cannot establish notarization or native execution. Prefer a native macOS rebuild before promoting.
- [ ] **Windows x64** — run NSIS in a clean VM. Check startup with a fresh profile, disabled tray, normal tray, second launch, a blocked Music folder, malformed settings, Unicode titles and duplicate saves. Test default output and a real WASAPI exclusive device, including seek, pause, device removal and recovery. Native module compilation alone does not prove sound output.
- [ ] **Linux x64** — test the AppImage on Fedora or another compatible system and DEB on Debian/Ubuntu. Exercise Wayland and X11 if available, with and without a tray host. Verify right-click menu, show/hide, quit and shutdown. Test both configured and absent XDG Music paths. Verify playback state survives relaunch. The earlier headless check covered an older unpacked build.
- [ ] Check Windows shortcut and registry isolation, DPAPI, macOS bundle identity and Keychain, and Linux desktop entry and libsecret. Confirm no upstream update prompt or poll on launch. Document pass, reproducible failure or missing hardware for every platform.

## 2. Exercise remaining reliability risks

- [ ] Reproduce [#124](https://github.com/TeamBitChord/BitChord-PC/issues/124) and [#93](https://github.com/TeamBitChord/BitChord-PC/issues/93). Test never receiving ready-to-show, renderer crash, tray popup rejection, shell without tray support and normal shutdown. Add tests for asynchronous failures before considering a startup timeout. Avoid infinite restarts.
- [ ] Reproduce [#109](https://github.com/TeamBitChord/BitChord-PC/issues/109). Separate media resolution, tagging, IPC, directory creation and writing failures. Test denied writes, full disk, interruption, very long full Windows paths, simultaneous identical names and sidecar association. File reservation prevents collisions but a killed process may leave partial data. Settings fallback is not a guaranteed downloads fallback.
- [ ] Repeat the 3,000-file synthetic scanner check with a real, authorized mixed-format library, slow storage, unreadable files, many album covers and files changing throughout a scan. Measure UI responsiveness, memory, descriptors and elapsed time. Verify the retry message and preservation of the last good index. Inspect persistence when browser storage is full.
- [ ] Reproduce [#110](https://github.com/TeamBitChord/BitChord-PC/issues/110) on a paired phone. Compare the player, outgoing state and phone timeline during late join, pause, seek, reconnect, buffering, crossfade, unknown duration and exclusive mode. Exercise out-of-order queues, duplicate IDs, failed sends and network loss during transfer. Verify a single active speaker and recovery at the correct song and position.
- [ ] Test long playback sessions, suspend and resume, gapless transitions, account switching, stream resolution, offline recovery and scrobbling. Check the renderer and extension bridge with authorized services. Investigate the YouTube preflight warnings independently of unit test pass counts.
- [x] Review updater behavior for missing asset size or digest before enabling any feed. Check Settings links and the version-notes fallback for upstream references. Keep the fork disabled by default and preserve upstream behavior. **Done locally:** `desktop/src/updates.ts` (`startDownload`) now fails closed with `{ state: 'failed', message }` before creating files or calling `net.fetch` if `sha256` is missing or `size` is missing/non-positive/non-finite (`updates.test.ts` 6/6; post-download checks and `.part` cleanup preserved). `SettingsPage.tsx` `COLOPHON_LINKS` and `VersionNotesDialog.tsx` `FALLBACK_BANNER` were reviewed as intentional upstream attribution and left intact (`Open on GitHub` already routes to the fork releases page). Fork remains disabled by default.

## 3. Prepare a repeatable build

- [x] [Actions run 52692863791](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52692863791) at `f5ca3b1` passed four jobs and 743 tests. All five CI installers passed SHA-256 checks. No new public release.
- [x] Verified the Windows staging cache exception, Debian package ID and amd64 architecture, exact installer set and dependency-free checksum setup. Local DEB and AppImage checks also passed.
- [ ] Run a native Mac build when separately authorized. Omit the cross-packaging marker. Check signing, Gatekeeper and launch on both architectures. Linux-based checks verified 13 binaries per architecture.
- [x] Integrated release hardening and corrected the little-endian Mach-O header check. All 73 script tests passed locally after integration.
- [x] Antigravity reported 37/37 offline GitHub simulations including policy revocation, interrupted drafts, unexpected assets and digest failures. Real approval enforcement remains unverified.
- [x] Build-only CI now runs all four script suites and the nested Mac verifier. Regression tests cover literal Mach-O bytes and swapped headers.
- [ ] Reproduce Windows AppUserModelID and Linux desktopName concerns before changing application code. Compare actual window grouping to the installed shortcuts. Record whether the issue affects the fork only.
- [ ] Run actionlint when available and retain reproducible mock GitHub rehearsals for subsequent workflow changes.
- [ ] Before any separately authorized publication, verify the stability-release environment, required reviewers, exact stability branch rule and token read access. Confirm the proposed v1.12.0-stability.3 tag is unused, draft state is known, notes are accurate and embedded versions match. Do not reuse older CI installers or historical publishing jobs.
- [ ] Decide with the maintainer whether to provide a party endpoint, authenticated add-ons, Last.fm and platform signing or notarization. Never put credentials in source or handoff files.

## 4. Continue the code review

- [ ] Maintain a subsystem review ledger covering inputs, state ownership, failure modes, recovery, tests and remaining risks. Include service boundaries, storage, IPC, player decks and queue transitions. Compare upstream planner changes before considering a backport. A full line-by-line review remains open.
- [ ] Track CPU and memory over long sessions and repeated scans. Separate synthetic measurements from real-device results. Document any reproducible regression before expanding scope.

## Completed and verified

- [x] Preserved the first stability release and its five packages plus checksums. Implemented updater isolation, distinct app and storage identities, the installer override and opt-in importer.
- [x] Integrated Connect delivery and queue fixes, handoff recovery, desktop resume protection, download collision and deletion handling, bounded library scans, tag parsing limits and correct Music folder labels.
- [x] At stability.2 the synthetic 3,000-file scan and 641 workspace tests passed. At the newer validation baseline 670 workspace tests passed (531 app, 135 desktop and 4 shared), along with typechecking.
- [x] Built Windows and Linux installers and cross-packaged both Mac DMGs. Published five installers and verified [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) against the public asset digests. See [release evidence](handover.md#7-published-assets-and-recovery-history).
- [x] Added fail-closed update integrity, migration UI and model protections, and explicit settings review after first launch. Verified the selected offset and playback statistics on restart with a disposable Linux profile.
- [x] Integrated `b05f682`, `c10d895` and `b6373e2` without changing the release workflow or existing releases.
