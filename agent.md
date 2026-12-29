# BitChord PC · Start here

[Stability branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Engineering handover](handover.md) · [Prioritized work](todo.md) · [Current prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2)

## Brief for the next agent

> Continue on the fork’s `stability` branch. Read [handover.md](handover.md) and [todo.md](todo.md), inspect Git status and check active worktrees. The last public prerelease is still `v1.12.0-stability.2`. The newer application and CI fixes through `b6373e2` passed validation. Keep release hardening separate until reviewed. No release, tag, draft or modification to existing assets is authorized.

## Current baseline

- The five installers and [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) are public. The tag targets `49e1a6b`. Installer filenames and embedded version retain `1.12.0-stability.2-ci.49e1a6b`. The [first prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) remains at `2833aa9`.
- [Actions run 52537133168](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/52537133168) passed at `b6373e2`. Linux typechecking and 670 tests passed. Windows EXE, Linux DEB and AppImage, and both Mac DMGs passed the combined SHA-256 check. The 18 separate verifier tests passed locally. CI artifacts expire after seven days. Mac images were cross-packaged on Linux and ad-hoc signed. Native installation, notarization, phone sync and hardware audio remain unverified.
- The fork uses `BitChord Stability` for its profile and `Music/BitChord-Stability` for media. In Settings → Import from Upstream BitChord → Review settings, select individual differences. Nothing starts checked. Raw settings copying through desktop IPC is blocked. Desktop preferences and models still use a separate copy-only path.
- **Build with the fork environment** in [handover.md](handover.md#5-reproduce-locally). A plain build defaults to upstream identity and upstream updates. Use `electron-builder.stability.yml` for packaging. Automatic updates are disabled in the published fork.
- Use `.github/workflows/stability-build.yml` for authorized validation pushes to `stability-validate/**`. The separate release workflow `stability.yml` still has a stale version and setup issues. Do not replay publication jobs. See [CI follow-ups](todo.md#3-prepare-a-repeatable-build).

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

Use `git worktree list` before assigning tasks. Antigravity has separate release hardening work on `ci/release-hardening`. Check its current base and preserve pending edits. The CI fixes through `b6373e2` are already integrated. Compare against `origin/stability` before merging or cherry-picking. Run `node --test scripts/verify-stability-artifacts.test.mjs` separately from `pnpm test`.

## Working preferences

- The user wants a thorough, code-based stability review for Windows, Linux and macOS. Keep the scope on TeamBitChord's PC client. Preserve unrelated edits and coordinate overlapping work with other agents.
- Reproduce defects before fixing them when possible. Add focused tests beside the affected code. Preserve renderer isolation, IPC sender checks, upstream defaults and lockfile integrity. Keep a record of failed approaches and why they failed.
- Preserve `main`, existing tags and release assets. Verify the target fork and branch before any authorized push. A future release, signing change or migration of personal data needs its own authorization.
- Use isolated profiles and authorized media. Keep credentials, signing keys, cookies, personal logs, configuration and service secrets out of commits and handoffs.
- No live session transfer is required. A public clone and these files are sufficient to resume. The prior Morph inspection found no direct running-session transfer, and no project or conversation was sent to Morph.
