import type { ImportablePreferences } from '@bitchord/shared';
import {
  closeSync,
  constants as fsConstants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

/**
 * Pure, copy-only, opt-in migration from an upstream BitChord PC installation
 * to a separate fork installation. Zero Electron imports so it can be tested
 * directly against isolated temp directories.
 *
 * Security & safety invariants:
 * - Strict allowlist only (`settings`, `desktop-prefs`, `models`).
 * - Never moves, deletes, or modifies any source file.
 * - Never overwrites an existing destination file (`wx` / `COPYFILE_EXCL`).
 * - Skips symlinks when reading files or walking directories.
 * - Sanitizes `bitchord-desktop.json` to allowlisted non-secret keys only.
 * - Refuses self-migration when source and target resolve to the same folder.
 */

export type MigrationItemId = 'settings' | 'desktop-prefs' | 'models';

export interface MigrationPaths {
  sourceAppRoot: string;
  sourceUserData: string;
  targetAppRoot: string;
  targetUserData: string;
}

export interface MigrationExcludedItem {
  label: string;
  reason: string;
}

export const MIGRATION_EXCLUDED: readonly MigrationExcludedItem[] = [
  {
    label: 'Browser cookies and session/localStorage',
    reason: 'Contains Google, YouTube, Spotify, and Discord sign-in sessions; sign in fresh in the fork.',
  },
  {
    label: 'Extension storage (bitchord-extension.json)',
    reason: 'May contain Discord auth tokens and browser-bridge session identifiers.',
  },
  {
    label: 'Add-on credentials (bitchord-addons.json)',
    reason: 'Contains add-on state sealed to the upstream OS keychain identity.',
  },
  {
    label: 'Paired phone Connect keys and device identity (bitchord-connect.json)',
    reason: 'Duplicating deviceId and pairing keys causes identity conflicts with upstream Connect.',
  },
  {
    label: 'Scrobbling tokens and queue (bitchord-scrobbling.json)',
    reason: 'Contains Last.fm, ListenBrainz, and Resonance credentials sealed to upstream.',
  },
  {
    label: 'Playback state (playback.json)',
    reason: 'Account-bound resume position and history snapshot; starts fresh in the fork.',
  },
  {
    label: 'Update download cache (updates/)',
    reason: 'May contain staged upstream installers.',
  },
  {
    label: 'Upstream Music library (songs/, thumbnails/, lyrics/)',
    reason: 'Left untouched in place; never copied or moved automatically.',
  },
] as const;

export interface MigrationPreviewItem {
  preferences?: ImportablePreferences;
  id: MigrationItemId;
  label: string;
  kind: 'file' | 'directory';
  sourcePath: string;
  destPath: string;
  existsInTarget: boolean;
  sizeBytes: number;
  fileCount: number;
  selectedByDefault: boolean;
}

export interface MigrationPreview {
  available: boolean;
  sourceAppRoot: string;
  sourceUserData: string;
  targetAppRoot: string;
  targetUserData: string;
  items: MigrationPreviewItem[];
  excluded: readonly MigrationExcludedItem[];
}

export type MigrationItemStatus = 'copied' | 'skipped-existing' | 'missing' | 'partial' | 'failed';

export interface MigrationItemResult {
  id: MigrationItemId;
  status: MigrationItemStatus;
  sourcePath: string | null;
  destPath: string | null;
  copiedFiles: number;
  skippedFiles: number;
  failedFiles: number;
  errors: string[];
}

export interface MigrationSummary {
  copied: number;
  skippedExisting: number;
  missing: number;
  partial: number;
  failed: number;
  copiedFiles: number;
  skippedFiles: number;
  failedFiles: number;
  errors: string[];
}

export interface MigrationResult {
  items: MigrationItemResult[];
  summary: MigrationSummary;
}

interface ItemMeta {
  label: string;
  kind: 'file' | 'directory';
  selectedByDefault: boolean;
}

const ITEM_META: Record<MigrationItemId, ItemMeta> = {
  settings: {
    label: 'App settings (settings.json)',
    kind: 'file',
    selectedByDefault: false,
  },
  'desktop-prefs': {
    label: 'Tray and audio preferences (bitchord-desktop.json)',
    kind: 'file',
    selectedByDefault: true,
  },
  models: {
    label: 'Downloaded audio models (models/)',
    kind: 'directory',
    selectedByDefault: false,
  },
};

const ALLOWLISTED_IDS: readonly MigrationItemId[] = ['settings', 'desktop-prefs', 'models'];
const ALLOWED_ID_SET = new Set<string>(ALLOWLISTED_IDS);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSamePath(a: string, b: string): boolean {
  return resolve(a) === resolve(b);
}

function isSelfMigration(paths: MigrationPaths): boolean {
  return isSamePath(paths.sourceAppRoot, paths.targetAppRoot) && isSamePath(paths.sourceUserData, paths.targetUserData);
}

function pathExists(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isEexist(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'EEXIST';
}

/**
 * Finds the newest parseable non-array JSON object between the primary
 * `<appRoot>/config/settings.json` and fallback `<userData>/config/settings.json`.
 * Skips symlinks and corrupt or non-object JSON files.
 */
function findNewestValidSettings(paths: MigrationPaths): { path: string; raw: Buffer } | null {
  const primary = join(paths.sourceAppRoot, 'config', 'settings.json');
  const fallback = join(paths.sourceUserData, 'config', 'settings.json');
  const candidates = isSamePath(primary, fallback) ? [primary] : [primary, fallback];

  let newest: { mtimeMs: number; path: string; raw: Buffer } | null = null;
  for (const file of candidates) {
    try {
      const stat = lstatSync(file);
      if (!stat.isFile()) continue;
      const raw = readFileSync(file);
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      if (!isPlainObject(parsed)) continue;
      if (!newest || stat.mtimeMs > newest.mtimeMs) {
        newest = { mtimeMs: stat.mtimeMs, path: file, raw };
      }
    } catch {
      // Missing, unreadable, symlink, or corrupt — check next location.
    }
  }
  return newest ? { path: newest.path, raw: newest.raw } : null;
}

// Never expose raw config through IPC. Skip private endpoints, service credentials,
// account activity settings and options that can change the active queue or volume.
function reviewPreferences(raw: Buffer): ImportablePreferences {
  const source: Record<string, unknown> = JSON.parse(raw.toString('utf8'));
  const result: ImportablePreferences = {};
  const { player, spotify, apple, lyrics } = source;
  if (isPlainObject(player)) {
    const { showNerdStats, automixBars, automixSameAlbum, crossfadeSec } = player;
    if (typeof showNerdStats === 'boolean') result.showNerdStats = showNerdStats;
    if (typeof automixSameAlbum === 'boolean') result.automixSameAlbum = automixSameAlbum;
    if (automixBars === 4 || automixBars === 8 || automixBars === 16) result.automixBars = automixBars;
    if (crossfadeSec === 0 || crossfadeSec === 3 || crossfadeSec === 6 || crossfadeSec === 9 || crossfadeSec === 12) {
      result.crossfadeSec = crossfadeSec;
    }
  }
  if (isPlainObject(spotify) && typeof spotify.canvas === 'boolean') result.canvas = spotify.canvas;
  if (isPlainObject(apple)) {
    const { artistArt, motion, motionQuality } = apple;
    if (typeof artistArt === 'boolean') result.artistArt = artistArt;
    if (typeof motion === 'boolean') result.motion = motion;
    if (motionQuality === 'auto' || motionQuality === 'high' || motionQuality === 'low') result.motionQuality = motionQuality;
  }
  if (isPlainObject(lyrics)) {
    const { offsetMs, preferSyllables } = lyrics;
    if (typeof preferSyllables === 'boolean') result.preferSyllables = preferSyllables;
    if (typeof offsetMs === 'number' && Number.isInteger(offsetMs) && Math.abs(offsetMs) <= 5000) result.offsetMs = offsetMs;
  }
  return result;
}

/**
 * Sanitizes `bitchord-desktop.json` strictly to the non-secret fields owned by
 * `desktop/src/tray.ts`: `settings.{closeToTray,bitPerfectAudio,bitPerfectDeviceId,bitPerfectAutoExternalOnly}`
 * and `trayHintShown`.
 */
function sanitizeDesktopPrefs(parsed: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (Object.hasOwn(parsed, 'settings') && isPlainObject(parsed.settings)) {
    const rawSettings = parsed.settings;
    const settings: Record<string, unknown> = {};
    if (Object.hasOwn(rawSettings, 'closeToTray') && typeof rawSettings.closeToTray === 'boolean') {
      settings.closeToTray = rawSettings.closeToTray;
    }
    if (Object.hasOwn(rawSettings, 'bitPerfectAudio') && typeof rawSettings.bitPerfectAudio === 'boolean') {
      settings.bitPerfectAudio = rawSettings.bitPerfectAudio;
    }
    if (
      Object.hasOwn(rawSettings, 'bitPerfectDeviceId') &&
      (typeof rawSettings.bitPerfectDeviceId === 'string' || rawSettings.bitPerfectDeviceId === null)
    ) {
      settings.bitPerfectDeviceId = rawSettings.bitPerfectDeviceId;
    }
    if (
      Object.hasOwn(rawSettings, 'bitPerfectAutoExternalOnly') &&
      typeof rawSettings.bitPerfectAutoExternalOnly === 'boolean'
    ) {
      settings.bitPerfectAutoExternalOnly = rawSettings.bitPerfectAutoExternalOnly;
    }
    if (Object.keys(settings).length > 0) out.settings = settings;
  }
  if (Object.hasOwn(parsed, 'trayHintShown') && typeof parsed.trayHintShown === 'boolean') {
    out.trayHintShown = parsed.trayHintShown;
  }
  return out;
}

function readAndSanitizeDesktopPrefs(file: string): Buffer {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isPlainObject(parsed)) {
    throw new Error('bitchord-desktop.json does not contain a JSON object');
  }
  return Buffer.from(JSON.stringify(sanitizeDesktopPrefs(parsed), null, 2), 'utf8');
}

interface DirStats {
  fileCount: number;
  sizeBytes: number;
}

function measureDirectory(dir: string): DirStats {
  let fileCount = 0;
  let sizeBytes = 0;
  const walk = (current: string): void => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && !entry.name.endsWith('.part')) {
        try {
          sizeBytes += lstatSync(full).size;
          fileCount += 1;
        } catch {
          // Ignore unreadable entries in preview.
        }
      }
    }
  };
  walk(dir);
  return { fileCount, sizeBytes };
}

/** Writes [data] exclusively to [dest] using `wx`, cleaning up partial data only if we created the file. */
function writeExclusiveFile(dest: string, data: Buffer): 'copied' | 'skipped-existing' {
  if (pathExists(dest)) return 'skipped-existing';
  mkdirSync(dirname(dest), { recursive: true });
  let fd: number | undefined;
  try {
    fd = openSync(dest, 'wx');
  } catch (error) {
    if (isEexist(error)) return 'skipped-existing';
    throw error;
  }
  try {
    writeFileSync(fd, data);
    closeSync(fd);
    fd = undefined;
    return 'copied';
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure during rollback.
      }
    }
    try {
      rmSync(dest, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
}

export function previewMigration(paths: MigrationPaths): MigrationPreview {
  const base: MigrationPreview = {
    available: false,
    sourceAppRoot: paths.sourceAppRoot,
    sourceUserData: paths.sourceUserData,
    targetAppRoot: paths.targetAppRoot,
    targetUserData: paths.targetUserData,
    items: [],
    excluded: MIGRATION_EXCLUDED,
  };
  if (isSelfMigration(paths)) return base;

  const items: MigrationPreviewItem[] = [];

  // 1. settings.json
  const settings = findNewestValidSettings(paths);
  const settingsDest = join(paths.targetAppRoot, 'config', 'settings.json');
  if (settings && !isSamePath(settings.path, settingsDest)) {
    items.push({
      id: 'settings',
      ...ITEM_META.settings,
      preferences: reviewPreferences(settings.raw),
      sourcePath: settings.path,
      destPath: settingsDest,
      existsInTarget: pathExists(settingsDest),
      sizeBytes: settings.raw.byteLength,
      fileCount: 1,
    });
  }

  // 2. bitchord-desktop.json
  const prefsSrc = join(paths.sourceUserData, 'bitchord-desktop.json');
  const prefsDest = join(paths.targetUserData, 'bitchord-desktop.json');
  if (!isSamePath(prefsSrc, prefsDest)) {
    try {
      const stat = lstatSync(prefsSrc);
      if (stat.isFile()) {
        let sizeBytes = stat.size;
        try {
          sizeBytes = readAndSanitizeDesktopPrefs(prefsSrc).byteLength;
        } catch {
          // Keep raw size so corrupt file remains visible and fails cleanly when run.
        }
        items.push({
          id: 'desktop-prefs',
          ...ITEM_META['desktop-prefs'],
          sourcePath: prefsSrc,
          destPath: prefsDest,
          existsInTarget: pathExists(prefsDest),
          sizeBytes,
          fileCount: 1,
        });
      }
    } catch {
      // Missing or unreadable.
    }
  }

  // 3. models/
  const modelsSrc = join(paths.sourceUserData, 'models');
  const modelsDest = join(paths.targetUserData, 'models');
  if (!isSamePath(modelsSrc, modelsDest)) {
    try {
      const stat = lstatSync(modelsSrc);
      if (stat.isDirectory()) {
        const stats = measureDirectory(modelsSrc);
        if (stats.fileCount > 0) {
          let existsInTarget = false;
          try {
            existsInTarget = lstatSync(modelsDest).isDirectory();
          } catch {
            existsInTarget = false;
          }
          items.push({
            id: 'models',
            ...ITEM_META.models,
            sourcePath: modelsSrc,
            destPath: modelsDest,
            existsInTarget,
            sizeBytes: stats.sizeBytes,
            fileCount: stats.fileCount,
          });
        }
      }
    } catch {
      // Missing or unreadable.
    }
  }

  return {
    ...base,
    available: items.length > 0,
    items,
  };
}

function migrateSettings(paths: MigrationPaths): MigrationItemResult {
  const destPath = join(paths.targetAppRoot, 'config', 'settings.json');
  const settings = findNewestValidSettings(paths);
  if (!settings) {
    return {
      id: 'settings',
      status: 'missing',
      sourcePath: null,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      errors: [],
    };
  }
  if (isSamePath(settings.path, destPath)) {
    return {
      id: 'settings',
      status: 'failed',
      sourcePath: settings.path,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 1,
      errors: ['Refusing to copy settings.json onto itself'],
    };
  }
  try {
    const outcome = writeExclusiveFile(destPath, settings.raw);
    return {
      id: 'settings',
      status: outcome,
      sourcePath: settings.path,
      destPath,
      copiedFiles: outcome === 'copied' ? 1 : 0,
      skippedFiles: outcome === 'skipped-existing' ? 1 : 0,
      failedFiles: 0,
      errors: [],
    };
  } catch (error) {
    return {
      id: 'settings',
      status: 'failed',
      sourcePath: settings.path,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 1,
      errors: [`settings.json: ${errorMessage(error)}`],
    };
  }
}

function migrateDesktopPrefs(paths: MigrationPaths): MigrationItemResult {
  const sourcePath = join(paths.sourceUserData, 'bitchord-desktop.json');
  const destPath = join(paths.targetUserData, 'bitchord-desktop.json');
  if (isSamePath(sourcePath, destPath)) {
    return {
      id: 'desktop-prefs',
      status: 'failed',
      sourcePath,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 1,
      errors: ['Refusing to copy bitchord-desktop.json onto itself'],
    };
  }
  try {
    const stat = lstatSync(sourcePath);
    if (!stat.isFile()) {
      return {
        id: 'desktop-prefs',
        status: 'missing',
        sourcePath: null,
        destPath,
        copiedFiles: 0,
        skippedFiles: 0,
        failedFiles: 0,
        errors: [],
      };
    }
  } catch {
    return {
      id: 'desktop-prefs',
      status: 'missing',
      sourcePath: null,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      errors: [],
    };
  }
  if (pathExists(destPath)) {
    return {
      id: 'desktop-prefs',
      status: 'skipped-existing',
      sourcePath,
      destPath,
      copiedFiles: 0,
      skippedFiles: 1,
      failedFiles: 0,
      errors: [],
    };
  }
  try {
    const sanitized = readAndSanitizeDesktopPrefs(sourcePath);
    const outcome = writeExclusiveFile(destPath, sanitized);
    return {
      id: 'desktop-prefs',
      status: outcome,
      sourcePath,
      destPath,
      copiedFiles: outcome === 'copied' ? 1 : 0,
      skippedFiles: outcome === 'skipped-existing' ? 1 : 0,
      failedFiles: 0,
      errors: [],
    };
  } catch (error) {
    return {
      id: 'desktop-prefs',
      status: 'failed',
      sourcePath,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 1,
      errors: [`bitchord-desktop.json: ${errorMessage(error)}`],
    };
  }
}

function copyModelFileAtomically(srcFile: string, dstFile: string): void {
  // A valid model filename can already occupy the entire component limit.
  for (let attempt = 0; attempt < 3; attempt++) {
    const temp = join(dirname(dstFile), `.bitchord-${randomBytes(12).toString('hex')}.part`);
    try {
      copyFileSync(srcFile, temp, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      // Only EEXIST from the final link means another writer won the model name.
      if (isEexist(error)) continue;
      throw error;
    }
    try {
      linkSync(temp, dstFile);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'EPERM') {
        throw new Error(
          `Model import requires hard links (${code}). Check folder permissions and filesystem support, or download the model in BitChord Stability.`,
        );
      }
      throw error;
    } finally {
      try {
        rmSync(temp, { force: true });
      } catch {
        // An ignored .part must not change the outcome of the final link.
      }
    }
  }
  throw new Error('Could not reserve a temporary model file. Try importing again.');
}

function migrateModels(paths: MigrationPaths): MigrationItemResult {
  const sourcePath = join(paths.sourceUserData, 'models');
  const destPath = join(paths.targetUserData, 'models');
  if (isSamePath(sourcePath, destPath)) {
    return {
      id: 'models',
      status: 'failed',
      sourcePath,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 1,
      errors: ['Refusing to copy models/ onto itself'],
    };
  }
  try {
    const stat = lstatSync(sourcePath);
    if (!stat.isDirectory()) {
      return {
        id: 'models',
        status: 'missing',
        sourcePath: null,
        destPath,
        copiedFiles: 0,
        skippedFiles: 0,
        failedFiles: 0,
        errors: [],
      };
    }
  } catch {
    return {
      id: 'models',
      status: 'missing',
      sourcePath: null,
      destPath,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      errors: [],
    };
  }

  let copiedFiles = 0;
  let skippedFiles = 0;
  let failedFiles = 0;
  const errors: string[] = [];

  const walk = (srcDir: string, dstDir: string, relPrefix: string): void => {
    let entries;
    try {
      // Check each destination level before descending. Recursive mkdir follows links.
      const destination = lstatSync(dstDir, { throwIfNoEntry: false });
      if (destination && !destination.isDirectory()) {
        throw new Error('destination is not a regular directory');
      }
      entries = readdirSync(srcDir, { withFileTypes: true });
    } catch (error) {
      failedFiles += 1;
      errors.push(`${relPrefix || 'models/'}: ${errorMessage(error)}`);
      return;
    }

    for (const entry of entries) {
      // Never follow symlinks out of the source directory.
      if (entry.isSymbolicLink()) continue;
      const rel = relPrefix ? join(relPrefix, entry.name) : entry.name;
      const srcFile = join(srcDir, entry.name);
      const dstFile = join(dstDir, entry.name);

      if (entry.isDirectory()) {
        walk(srcFile, dstFile, rel);
        continue;
      }
      if (!entry.isFile() || entry.name.endsWith('.part')) continue;

      try {
        const existing = lstatSync(dstFile);
        if (existing.isDirectory()) {
          failedFiles += 1;
          errors.push(`${rel}: destination is a directory`);
          continue;
        }
        skippedFiles += 1;
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          failedFiles += 1;
          errors.push(`${rel}: ${errorMessage(error)}`);
          continue;
        }
      }

      try {
        mkdirSync(dstDir, { recursive: true });
        copyModelFileAtomically(srcFile, dstFile);
        copiedFiles += 1;
      } catch (error) {
        if (isEexist(error)) {
          try {
            if (lstatSync(dstFile).isDirectory()) {
              failedFiles += 1;
              errors.push(`${rel}: destination is a directory`);
              continue;
            }
          } catch {
            // Fall through to skipped if stat fails right after EEXIST.
          }
          skippedFiles += 1;
        } else {
          failedFiles += 1;
          errors.push(`${rel}: ${errorMessage(error)}`);
        }
      }
    }
  };

  walk(sourcePath, destPath, '');

  let status: MigrationItemStatus;
  if (copiedFiles === 0 && skippedFiles === 0 && failedFiles === 0) {
    status = 'missing';
  } else if (failedFiles === 0 && copiedFiles > 0) {
    status = 'copied';
  } else if (failedFiles === 0) {
    status = 'skipped-existing';
  } else if (copiedFiles > 0 || skippedFiles > 0) {
    status = 'partial';
  } else {
    status = 'failed';
  }

  return {
    id: 'models',
    status,
    sourcePath,
    destPath,
    copiedFiles,
    skippedFiles,
    failedFiles,
    errors,
  };
}

function buildSummary(items: MigrationItemResult[], extraErrors: string[] = []): MigrationSummary {
  const summary: MigrationSummary = {
    copied: 0,
    skippedExisting: 0,
    missing: 0,
    partial: 0,
    failed: 0,
    copiedFiles: 0,
    skippedFiles: 0,
    failedFiles: 0,
    errors: [...extraErrors],
  };
  for (const item of items) {
    switch (item.status) {
      case 'copied':
        summary.copied += 1;
        break;
      case 'skipped-existing':
        summary.skippedExisting += 1;
        break;
      case 'missing':
        summary.missing += 1;
        break;
      case 'partial':
        summary.partial += 1;
        break;
      case 'failed':
        summary.failed += 1;
        break;
    }
    summary.copiedFiles += item.copiedFiles;
    summary.skippedFiles += item.skippedFiles;
    summary.failedFiles += item.failedFiles;
    summary.errors.push(...item.errors);
  }
  return summary;
}

export function runMigration(paths: MigrationPaths, selectedIds: readonly MigrationItemId[]): MigrationResult {
  const uniqueAllowed: MigrationItemId[] = [];
  const seen = new Set<string>();
  const rejectedErrors: string[] = [];

  for (const rawId of selectedIds) {
    const id = String(rawId);
    if (!ALLOWED_ID_SET.has(id)) {
      rejectedErrors.push(`Rejected unknown migration item: ${id}`);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    uniqueAllowed.push(id as MigrationItemId);
  }

  if (isSelfMigration(paths)) {
    const items: MigrationItemResult[] = uniqueAllowed.map((id) => ({
      id,
      status: 'failed',
      sourcePath: null,
      destPath: null,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      errors: ['Refusing to migrate onto the same directory'],
    }));
    return { items, summary: buildSummary(items, rejectedErrors) };
  }

  const items: MigrationItemResult[] = uniqueAllowed.map((id) => {
    switch (id) {
      case 'settings':
        return migrateSettings(paths);
      case 'desktop-prefs':
        return migrateDesktopPrefs(paths);
      case 'models':
        return migrateModels(paths);
    }
  });

  return { items, summary: buildSummary(items, rejectedErrors) };
}
