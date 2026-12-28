# BitChord PC · Start here

You are taking over the user's **BitChord PC desktop stability fork**. Read [handover.md](handover.md) for evidence, architecture and commands, then [todo.md](todo.md) for the ordered work and acceptance criteria. These three lowercase files form the handoff. If your tool looks for AGENTS.md, explicitly load this file. No agent-specific plugin is required.

## Paste this into the next coding agent

> Continue the BitChord PC stability project in sivaramsajeesh/BitChord-PC on branch stability. Read agent.md, handover.md and todo.md before editing. Compare the checkout to the recorded baseline. First reproduce the update-channel problem offline and run the existing updater tests. Report the exact behavior and propose the smallest tested fix that prevents the fork from offering to replace itself with upstream. Preserve the official update behavior for upstream builds. Treat the existing prerelease as published and immutable. Do not publish, push, change signing settings or migrate user data as part of this investigation. Clearly separate automated results from native OS and device testing.

## Mission and boundaries

- The user corrected the project name to **BitChord**. Work on the PC version from TeamBitChord, independent of the mobile app and the older Desktop Revived project.
- The user wants thorough code-level investigation, reproducible errors, focused improvements and a stable Windows, Linux and macOS version. The requested personal fork, branch push and first GitHub Actions prerelease have already happened. The user is changing agents due to usage limits. No need to restart the project.
- The current request is documentation only. The user asked for exact filenames, detail grounded in code, no unnecessary code changes and no credentials. The next development plan is a recommendation, not an instruction to publish another release.
- Use the personal fork as origin and TeamBitChord as upstream. Preserve main, release tags and unrelated work. Read the diff before writing. Keep tests next to the relevant module. Preserve package boundaries, renderer isolation and the frozen lockfile unless a change requires otherwise.
- Do not include local profiles, cookies, environment files, signing material, settings, personal media, service tokens or raw private logs in prompts, archives, commits or diagnostics. Use synthetic fixtures and an isolated desktop profile. Only use authorized media for manual playback tests.
- Say what was actually tested. A built installer, a successful checksum, a passing unit test and a working native application are different claims. No exhaustive manual review of every source line was completed.

## First five minutes

If opening these files separately, obtain the source. The handoff ZIP contains documentation only.

```bash
git clone --branch stability https://github.com/sivaramsajeesh/BitChord-PC.git BitChord-PC
cd BitChord-PC
git remote add upstream https://github.com/TeamBitChord/BitChord-PC.git
```

In an existing checkout, skip cloning and adding remotes. From the repository root run

```bash
git status --short --branch
git remote -v
git log -1 --oneline
git diff --stat 281097c HEAD
git diff --name-only 2833aa9 HEAD
git grep -nE 'UPDATE_REPO|LATEST_RELEASE_API|isNewer|prerelease' -- desktop/src/updateRelease.ts
```

The pre-documentation baseline was **85351ad**. At the handoff commit both comparisons show `.github/workflows/stability.yml` and the three handoff documents. If newer changes exist, review them and adapt. Do not reset. If dependencies are absent, follow setup in handover.md. Then start task 1 in todo.md.

## What to preserve

[Public prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) · [Working branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Application fixes](https://github.com/sivaramsajeesh/BitChord-PC/commit/281097ca3194a2d62dd582738ccfabcc71bcf0cd)

All five installers and SHA256SUMS are live. The macOS disk images were cross-packaged on Linux. Real Mac launch testing is outstanding. Windows and Linux are unsigned. This is an unofficial **prerelease**, with no stable-release certification.

Morph 0.6.16 was found locally. Its help listed chat, compact, apply and search, with no direct running-session transfer command. No conversation, project or credentials were sent to Morph. An incoming agent must have its own repository access. A public clone is enough to begin.
