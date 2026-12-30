# BitChord PC · Start here

[Stability branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Engineering handover](handover.md) · [Prioritized work](todo.md) · [Current prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2)

## Brief for the next agent

> Start from current origin/stability. Read [handover.md](handover.md) and [todo.md](todo.md). First verify the CI AppImage on Fedora x86-64 with a disposable profile and a real graphical session. Record visible launch, second launch, tray behavior, local playback and clean exit. If a native session is unavailable, record the limitation and continue the offline download interruption investigation in section 2 of todo.md. Keep changes local. No publication, tags, drafts or repository setting changes are authorized.

## Current baseline

- The five installers and [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) are public. The tag targets `49e1a6b`. Installer filenames and embedded version retain `1.12.0-stability.2-ci.49e1a6b`. The [first prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) remains at `2833aa9`.
- [Actions run 52800594911](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52800594911) built `1.12.0-ci.489b676` from the same files as `ff3ced2`. Typechecking and 791 tests passed (717 workspace and 74 release checks). All five installers passed SHA-256 verification. Both Mac DMGs were cross-packaged on Linux and ad-hoc signed. Each architecture passed checks on 13 binaries. Seven-day retention applies. Native launch, notarization, physical phone sync and hardware audio remain unverified.
- Integrated through `ff3ced2` with seven new offline playback regression tests and 31 startup and tray tests. The 1.5-second reveal fallback starts only after successful load. Native tray behavior and crashes after first display still need verification.
- The fork uses `BitChord Stability` for its profile and `Music/BitChord-Stability` for media. Settings → Import from Upstream BitChord → Review settings starts with nothing selected. Raw settings copying over IPC stays blocked. The app now stages downloads, sidecars and model imports in temporary files. Model import requires hard-link support, while song downloads can fall back to exclusive copying.
- **Build with the fork environment** in [handover.md](handover.md#5-reproduce-locally). A plain build defaults to upstream identity and upstream updates. Use `electron-builder.stability.yml` for packaging. Automatic updates are disabled in the published fork.
- The latest public version remains `v1.12.0-stability.2`. The [release safeguards](docs/ci-release-hardening.md) prepare a possible 1.12.0-stability.3. For authorized build-only runs use `stability-build.yml`. Keep publication disabled during validation.

## First five minutes

For a new checkout only, run

```bash
git clone --branch stability https://github.com/sivaramsajeesh/BitChord-PC.git BitChord-PC
cd BitChord-PC
git remote add upstream https://github.com/TeamBitChord/BitChord-PC.git
```

From the repository root, inspect the current work before editing.

```bash
git status --short --branch
git remote -v
git log -6 --oneline
git diff --stat
git diff --cached --stat
git diff --name-only 49e1a6b HEAD
git ls-remote origin refs/heads/stability 'refs/tags/v1.12.0-stability.*'
```

Inspect `git worktree list` and avoid replaying the native QA and download commits already integrated through `ff3ced2`. The validation branch carries a trigger commit with the same file tree. Run `node --test scripts/{release-guards,verify-release-workflow,verify-stability-artifacts,verify-macos-bundle}.test.mjs` separately from `pnpm test` in Bash. See [remaining risks](todo.md#2-exercise-remaining-reliability-risks).

## Working preferences

- The user wants a thorough, code-based stability review for Windows, Linux and macOS. Keep the scope on TeamBitChord's PC client. Preserve unrelated edits and coordinate overlapping work with other agents.
- Reproduce defects before fixing them when possible. Add focused tests beside the affected code. Preserve renderer isolation, IPC sender checks, upstream defaults and lockfile integrity. Keep a record of failed approaches and why they failed.
- Preserve `main`, existing tags and release assets. Verify the target fork and branch before any authorized push. A future release, signing change or migration of personal data needs its own authorization.
- Use isolated profiles and authorized media. Keep credentials, signing keys, cookies, personal logs, configuration and service secrets out of commits and handoffs.
- No live session transfer is required. A public clone and these files are sufficient to resume. The prior Morph inspection found no direct running-session transfer, and no project or conversation was sent to Morph.
