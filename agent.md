# BitChord PC · Start here

[Stability branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Engineering handover](handover.md) · [Prioritized work](todo.md) · [Current prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2)

## Brief for the next agent

> Continue from the latest origin/stability. Read [handover.md](handover.md) and [todo.md](todo.md). Release hardening is integrated. The last published version remains v1.12.0-stability.2. The next task is a local build and offline pipeline rehearsal with disposable fixtures. Do not publish, tag, create drafts or change repository settings.

## Current baseline

- The five installers and [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) are public. The tag targets `49e1a6b`. Installer filenames and embedded version retain `1.12.0-stability.2-ci.49e1a6b`. The [first prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) remains at `2833aa9`.
- [Actions run 52537133168](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52537133168) passed at `b6373e2`. Linux typechecking and 670 tests passed. Windows EXE, Linux DEB and AppImage, and both Mac DMGs passed the combined SHA-256 check. The 18 separate verifier tests passed locally. CI artifacts expire after seven days. Mac images were cross-packaged on Linux and ad-hoc signed. Native installation, notarization, phone sync and hardware audio remain unverified.
- The fork uses `BitChord Stability` for its profile and `Music/BitChord-Stability` for media. In Settings → Import from Upstream BitChord → Review settings, select individual differences. Nothing starts checked. Raw settings copying through desktop IPC is blocked. Desktop preferences and models still use a separate copy-only path.
- **Build with the fork environment** in [handover.md](handover.md#5-reproduce-locally). A plain build defaults to upstream identity and upstream updates. Use `electron-builder.stability.yml` for packaging. Automatic updates are disabled in the published fork.
- The integrated [release safeguards](docs/ci-release-hardening.md) prepare 1.12.0-stability.3. Only the older validation revision b6373e2 has five verified CI installers. For future authorized build-only runs use stability-build.yml. Never use the publication workflow for smoke tests.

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

Use `git worktree list` and start from current origin/stability. The local ci/release-hardening tip 4a8890d has already been integrated. Its 63 release tests passed again after merging. The same source passed 670 workspace tests, typechecking and a local desktop build. See [CI follow-ups](todo.md#3-prepare-a-repeatable-build).

## Working preferences

- The user wants a thorough, code-based stability review for Windows, Linux and macOS. Keep the scope on TeamBitChord's PC client. Preserve unrelated edits and coordinate overlapping work with other agents.
- Reproduce defects before fixing them when possible. Add focused tests beside the affected code. Preserve renderer isolation, IPC sender checks, upstream defaults and lockfile integrity. Keep a record of failed approaches and why they failed.
- Preserve `main`, existing tags and release assets. Verify the target fork and branch before any authorized push. A future release, signing change or migration of personal data needs its own authorization.
- Use isolated profiles and authorized media. Keep credentials, signing keys, cookies, personal logs, configuration and service secrets out of commits and handoffs.
- No live session transfer is required. A public clone and these files are sufficient to resume. The prior Morph inspection found no direct running-session transfer, and no project or conversation was sent to Morph.
