/**
 * What an update check reads from GitHub, kept free of Electron so it can be
 * tested on its own: which release is newer than the running app, and which
 * of its installers this machine takes. updates.ts does the fetching,
 * downloading and installing.
 *
 * Releases come from this repository only (TeamBitChord/BitChord-PC): the
 * Android app's releases in kushagrasinghx/BitChord carry their own
 * version numbers and never a desktop installer to update to.
 */

export const UPDATE_REPO = 'TeamBitChord/BitChord-PC';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases/latest`;

export type UpdateChannel = 'stable' | 'disabled';

export interface UpdateConfig {
  repo: string;
  channel: UpdateChannel;
  /** GitHub API URL for update checks, or null when automatic updates are disabled. */
  apiUrl: string | null;
  /** Human-readable releases page for this build's repository. */
  releasesPage: string;
}

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isValidRepo(repo: string): boolean {
  if (!REPO_PATTERN.test(repo)) return false;
  const [owner, name] = repo.split('/');
  return owner !== '.' && owner !== '..' && name !== '.' && name !== '..';
}

/**
 * Resolves the update source and channel for this build. Unset values default
 * to official upstream stable; invalid repos or unknown non-empty channels
 * fail safe to `'disabled'` rather than polling upstream.
 */
export function resolveUpdateConfig(rawRepo?: string, rawChannel?: string): UpdateConfig {
  const repoCandidate = rawRepo === undefined ? UPDATE_REPO : rawRepo.trim();
  if (!isValidRepo(repoCandidate)) {
    return {
      repo: UPDATE_REPO,
      channel: 'disabled',
      apiUrl: null,
      releasesPage: `https://github.com/${UPDATE_REPO}/releases`,
    };
  }
  const channel: UpdateChannel =
    rawChannel === undefined ? 'stable' : rawChannel.trim().toLowerCase() === 'stable' ? 'stable' : 'disabled';
  if (channel === 'disabled') {
    return {
      repo: repoCandidate,
      channel: 'disabled',
      apiUrl: null,
      releasesPage: `https://github.com/${repoCandidate}/releases`,
    };
  }
  return {
    repo: repoCandidate,
    channel: 'stable',
    apiUrl: `https://api.github.com/repos/${repoCandidate}/releases/latest`,
    releasesPage: `https://github.com/${repoCandidate}/releases/latest`,
  };
}

/** The installer this machine takes from a release. */
export interface UpdateAsset {
  name: string;
  url: string;
  size: number | null;
  /** SHA-256 GitHub published for the file, without the `sha256:` prefix. */
  sha256: string | null;
}

/** How this copy of the app was installed, which decides the installer it takes. */
export type InstallKind = 'nsis' | 'dmg' | 'appimage' | 'deb';

export interface AvailableUpdate {
  /** The release's tag without its `v`, as GitHub shows it: `1.12`. */
  version: string;
  releaseUrl: string;
  /** The release's Markdown body, shown as "What's new". */
  notes: string | null;
  /** Null when the release has no installer for this machine: the dialog sends the user to the release page. */
  asset: UpdateAsset | null;
}

interface ParsedVersion {
  parts: number[];
  preRelease: boolean;
}

function parseVersion(raw: string): ParsedVersion {
  const value = raw.trim().replace(/^v/i, '');
  const dash = value.indexOf('-');
  const base = dash >= 0 ? value.slice(0, dash) : value;
  return { parts: base.split('.').map((part) => Number.parseInt(part, 10) || 0), preRelease: dash >= 0 };
}

/**
 * Whether [latest] is newer than [current]: numeric and dot-separated, so
 * 1.10 outranks 1.9 and 1.11 equals 1.11.0, and, as on Android, a
 * `-beta` build counts as older than the release with the same numbers.
 */
export function isNewer(latest: string, current: string): boolean {
  const l = parseVersion(latest);
  const c = parseVersion(current);
  for (let i = 0; i < Math.max(l.parts.length, c.parts.length); i++) {
    const a = l.parts[i] ?? 0;
    const b = c.parts[i] ?? 0;
    if (a !== b) return a > b;
  }
  return c.preRelease && !l.preRelease;
}

/** The release asset names CI writes (electron-builder.yml's artifactName), per install kind and CPU. */
function assetPatterns(kind: InstallKind, arch: string): RegExp[] {
  switch (kind) {
    case 'nsis':
      // x64 only; Windows on Arm runs it emulated.
      return [/-win-x64\.exe$/i];
    case 'dmg':
      // Apple silicon takes its own build first, and runs the Intel one under Rosetta.
      return arch === 'arm64' ? [/-mac-arm64\.dmg$/i, /-mac-x64\.dmg$/i] : [/-mac-x64\.dmg$/i];
    case 'appimage':
      return arch === 'x64' ? [/-linux-x86_64\.AppImage$/i] : [];
    case 'deb':
      return arch === 'x64' ? [/-linux-amd64\.deb$/i] : [];
  }
}

/** This machine's installer among a release's assets, or null. */
export function pickAsset(assets: unknown, kind: InstallKind, arch: string): UpdateAsset | null {
  if (!Array.isArray(assets)) return null;
  const uploaded = assets.flatMap((raw): UpdateAsset[] => {
    if (!raw || typeof raw !== 'object') return [];
    const asset = raw as Record<string, unknown>;
    if (typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') return [];
    if (asset.state !== undefined && asset.state !== 'uploaded') return [];
    const digest = typeof asset.digest === 'string' ? asset.digest.replace(/^sha256:/, '') : null;
    return [
      {
        name: asset.name,
        url: asset.browser_download_url,
        size: typeof asset.size === 'number' ? asset.size : null,
        sha256: digest && /^[0-9a-f]{64}$/i.test(digest) ? digest.toLowerCase() : null,
      },
    ];
  });
  for (const pattern of assetPatterns(kind, arch)) {
    const match = uploaded.find((asset) => pattern.test(asset.name));
    if (match) return match;
  }
  return null;
}

/**
 * The numeric version a release tag names: 'v1.11', 'BitChord v1.11' and
 * '1.11.0' all give [1, 11] / [1, 11, 0]. Null when the tag names no number.
 */
export function tagVersion(tag: string): number[] | null {
  const found = tag.match(/\d+(?:\.\d+)*/);
  return found ? found[0].split('.').map((part) => Number.parseInt(part, 10) || 0) : null;
}

function tagPrerelease(tag: string): string | null {
  const match = tag.match(/\d+(?:\.\d+)*(?:-([0-9A-Za-z.-]+))?/);
  return match?.[1]?.toLowerCase() ?? null;
}

/**
 * Whether [tag] names [version]: numerically equal (a missing part counting as
 * zero) with matching prerelease suffix, so the release tagged `v1.11` is the
 * app's `1.11.0`, `v1.11.1` is not, and `v1.12` does not match `1.12.0-stability.1`.
 */
export function tagNamesVersion(tag: string, version: string): boolean {
  const t = tagVersion(tag);
  const v = tagVersion(version);
  if (!t || !v) return false;
  for (let i = 0; i < Math.max(t.length, v.length); i++) {
    if ((t[i] ?? 0) !== (v[i] ?? 0)) return false;
  }
  return tagPrerelease(tag) === tagPrerelease(version);
}

/**
 * The update [release] (GitHub's `releases/latest` answer) offers this app,
 * or null when updates are disabled, it isn't newer than [currentVersion], or
 * it isn't a usable release.
 */
export function readRelease(
  release: unknown,
  currentVersion: string,
  kind: InstallKind,
  arch: string,
  channel: UpdateChannel = 'stable',
): AvailableUpdate | null {
  if (channel !== 'stable') return null;
  if (!release || typeof release !== 'object') return null;
  const r = release as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  if (typeof r.tag_name !== 'string' || typeof r.html_url !== 'string') return null;
  const version = r.tag_name.trim().replace(/^v/i, '');
  if (!/^\d/.test(version) || !isNewer(version, currentVersion)) return null;
  return {
    version,
    releaseUrl: r.html_url,
    notes: typeof r.body === 'string' && r.body.trim() ? r.body : null,
    asset: pickAsset(r.assets, kind, arch),
  };
}
