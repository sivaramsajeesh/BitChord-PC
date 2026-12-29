# BitChord PC · Work queue

The published baseline is [v1.12.0-stability.2](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2) at `49e1a6b`. Read [agent.md](agent.md) and [handover.md](handover.md) first. Preserve the two public releases. Record the commit, OS, architecture, fixture, reproduction, observed result and any hardware limitations for each check.

## 1. Validate migration and installation

**Next step** — run the disposable-profile end-to-end migration/coexistence and native OS checks below. (`MigrationCard` UI tests in `app/src/pages/SettingsPage.test.tsx` and empty `models/` coverage in `desktop/src/migration.test.ts` are now complete locally on top of `853c6b9`.)

```bash
pnpm --dir desktop exec vitest run src/appIdentity.test.ts src/appPaths.test.ts src/migration.test.ts
pnpm --dir app exec vitest run src/pages/SettingsPage.test.tsx src/pages/DownloadsPage.test.tsx
```

- [x] Mock preview and copy. Exercise missing API, no upstream data, explicit selection, existing destinations, double clicks, partial failure, retry and successful refresh. Assert no automatic copy, only selected IDs sent and clear per-item results. Check whether empty model directories should be offered. **Done locally (automated offline checks only):** `app/src/pages/SettingsPage.test.tsx` (13/13, 12 new `MigrationCard` tests; non-fatal React `act(...)` stderr warnings) and `desktop/src/migration.test.ts` (17/17, 2 new tests confirming `previewMigration()` omits an empty `models/` dir incl. nested empty subdir and `runMigration()` returns `missing` without creating `targetUserData/models`). Verified **102/102 files, 655/655 tests passed** (`app` 527, `desktop` 124, `shared` 4), `pnpm typecheck` exit 0 across 4 workspaces, `pnpm-lock.yaml` and `git diff --check` clean. Minor non-blocking follow-ups: brief empty checklist during post-copy refresh and raw `item.id` in result rows (`SettingsPage.tsx`), stale `Music/BitChord/config` comments (`appPaths.ts`), and pre-existing upstream colophon links (`SettingsPage.tsx` / `VersionNotesDialog.tsx`). Disposable-profile E2E and native OS checks remain open below.
- [ ] In disposable profiles, seed distinct upstream and fork settings, media and sentinel files. Verify no automatic migration, skipped destination collisions, repeatable copy, excluded secrets, original file hashes and recovery from a failed copy. Confirm that both apps run together, keep separate locks and never share credentials or device IDs. Uninstall the fork and verify upstream still works with all sentinels intact.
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
- [ ] Review updater behavior for missing asset size or digest before enabling any feed. Check Settings links and the version-notes fallback for upstream references. Keep the fork disabled by default and preserve upstream behavior.

## 3. Prepare a repeatable build

- [ ] In a separate CI change, disable automatic package caching in setup-node before pnpm installation or install the package manager first. Reconcile the pnpm versions in the manifest and workflow. Prove a clean install, typecheck and test run on an empty runner.
- [ ] Provide a build-only path with read-only permissions, explicit source SHA, fork flavor, disabled updater and fork packaging configuration. Keep publication separate. Confirm all five filenames, Windows native module, DMG architecture and artifact checksums. Prefer native Mac runners. See the [successful cross-build](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52469317515) if capacity fails.
- [ ] Before any future authorized release, replace the stale workflow VERSION, align tag and embedded version, check that the new tag is unused, refresh notes, and test draft recovery and digest verification. Avoid hardcoded prior artifact IDs. The one-time build branch ends in a publication workflow and should not be reused unchanged.
- [ ] Decide with the maintainer whether to provide a party endpoint, authenticated add-ons, Last.fm and platform signing or notarization. Never put credentials in source or handoff files.

## 4. Continue the code review

- [ ] Maintain a subsystem review ledger covering inputs, state ownership, failure modes, recovery, tests and remaining risks. Include service boundaries, storage, IPC, player decks and queue transitions. Compare upstream planner changes before considering a backport. A full line-by-line review remains open.
- [ ] Track CPU and memory over long sessions and repeated scans. Separate synthetic measurements from real-device results. Document any reproducible regression before expanding scope.

## Completed and verified

- [x] Preserved the first stability release and its five packages plus checksums. Implemented updater isolation, distinct app and storage identities, the installer override and opt-in importer.
- [x] Integrated Connect delivery and queue fixes, handoff recovery, desktop resume protection, download collision and deletion handling, bounded library scans, tag parsing limits and correct Music folder labels.
- [x] Ran the synthetic 3,000-file scan and regression tests. Final local and Linux CI results were 515 app, 122 desktop and 4 shared tests, all passing. Typechecking passed in four workspaces.
- [x] Built Windows and Linux installers and cross-packaged both Mac DMGs. Published five installers and verified [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) against the public asset digests. See [release evidence](handover.md#7-published-assets-and-recovery-history).
- [x] Added `MigrationCard` UI hardening/tests (`app/src/pages/SettingsPage.tsx`, `SettingsPage.test.tsx` 13/13) and empty `models/` directory regression tests (`desktop/src/migration.test.ts` 17/17) locally on top of `853c6b9` (655/655 offline tests passing; not pushed or released; native OS/E2E checks still open).
