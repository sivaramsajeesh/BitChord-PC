# BitChord PC · Start here

[Stability branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Engineering handover](handover.md) · [Prioritized work](todo.md) · [Previous prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2)

## Brief for the next agent

> Start from origin/stability. Read [handover.md](handover.md) and [todo.md](todo.md). First test phone pairing on a real hotspot with an isolated PC profile. Preserve personal data and both prior prereleases.

## Current baseline

Download the installer and [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.1-stability/SHA256SUMS) from the same release. Verify the exact filename before installing.

- [v1.12.1-stability](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.1-stability) at `15b71bf`. [Actions run 53009854508](https://github.com/sivaramsajeesh/BitChord-PC/actions/runs/53009854508) passed typechecking and 865 checks. Hotspot discovery, playback and queue restoration, renderer recovery and storage handling changed. Device discovery alone does not prove pairing.
- The fork uses `BitChord Stability` for its profile and `Music/BitChord-Stability` for media. Settings → Import from Upstream BitChord → Review settings starts with nothing selected. Raw settings copying over IPC stays blocked. The app now stages downloads, sidecars and model imports in temporary files. Model import requires hard-link support, while song downloads can fall back to exclusive copying.
- **Build with the fork environment** in [handover.md](handover.md#5-reproduce-locally). A plain build defaults to upstream identity and upstream updates. Use `electron-builder.stability.yml` for packaging. Automatic updates are disabled in the published fork.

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
