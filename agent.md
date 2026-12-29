# BitChord PC · Start here

[Stability branch](https://github.com/sivaramsajeesh/BitChord-PC/tree/stability) · [Engineering handover](handover.md) · [Prioritized work](todo.md) · [Current prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.2)

## Brief for the next agent

> Continue the PC fork in `sivaramsajeesh/BitChord-PC` on `stability`. Read these three lowercase documents, inspect the working tree and compare it with `49e1a6b`. The updater, separate identity, optional importer, playback, Connect, downloads and scanner changes shipped in `v1.12.0-stability.2`. Start with the migration UI test in [todo.md](todo.md) unless the user sets a new priority. Use synthetic fixtures. Keep both public prereleases intact. Report what you reproduced, what changed, what passed and what still needs a real device.

## Current baseline

- The five installers and [SHA256SUMS](https://github.com/sivaramsajeesh/BitChord-PC/releases/download/v1.12.0-stability.2/SHA256SUMS) are public. The tag targets `49e1a6b`. Installer filenames and embedded version retain `1.12.0-stability.2-ci.49e1a6b`. The [first prerelease](https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1) remains at `2833aa9`.
- Typechecking passed in all four workspaces. The final local run and Linux CI passed **641 tests** across 102 files. Windows and Linux packages are unsigned. The Mac DMGs were built on Linux and ad-hoc signed. Native installs, real profile migration, physical phone sync and hardware audio still need validation.
- **Storage changed.** The fork uses `BitChord Stability` for its profile and `Music/BitChord-Stability` for media. The first prerelease shared upstream storage. Settings offers a copy-only importer for selected preferences and models. It leaves user media, credentials and device keys in place.
- **Build with the fork environment** in [handover.md](handover.md#5-reproduce-locally). A plain build defaults to upstream identity and upstream updates. Use `electron-builder.stability.yml` for packaging. Automatic updates are disabled in the published fork.
- The checked-in release workflow still has the first version number and the setup-node cache issue. Do not replay a publishing job for validation. See [the CI follow-ups](todo.md#3-prepare-a-repeatable-build).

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

At the documentation refresh, only `agent.md`, `handover.md` and `todo.md` differ from the second release. Inspect later changes before relying on that assumption. Use the fork's published hashes in the handover when comparing another agent's checkout.

## Working preferences

- The user wants a thorough, code-based stability review for Windows, Linux and macOS. Keep the scope on TeamBitChord's PC client. Preserve unrelated edits and coordinate overlapping work with other agents.
- Reproduce defects before fixing them when possible. Add focused tests beside the affected code. Preserve renderer isolation, IPC sender checks, upstream defaults and lockfile integrity. Keep a record of failed approaches and why they failed.
- Preserve `main`, existing tags and release assets. Verify the target fork and branch before any authorized push. A future release, signing change or migration of personal data needs its own authorization.
- Use isolated profiles and authorized media. Keep credentials, signing keys, cookies, personal logs, configuration and service secrets out of commits and handoffs.
- No live session transfer is required. A public clone and these files are sufficient to resume. The prior Morph inspection found no direct running-session transfer, and no project or conversation was sent to Morph.
