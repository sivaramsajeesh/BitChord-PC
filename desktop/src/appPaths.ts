import { app } from 'electron';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { currentAppIdentity } from './appIdentity';

/** Dev builds (launched with --dev) get their own folder, so they never clobber a release install's data. */
export const DEV = process.argv.includes('--dev');

/** The user's Music directory, falling back to `home/Music` before an OS music path is configured. */
export function musicDir(): string {
  // Electron may throw before an OS music folder has been configured.
  // Keep settings and playback usable even in a fresh desktop profile.
  try {
    return app.getPath('music');
  } catch {
    return join(app.getPath('home'), 'Music');
  }
}

/** Resolves a named app folder inside the user's Music directory (used by both active app and opt-in migration). */
export function appRootFor(folderName: string): string {
  return join(musicDir(), folderName);
}

/** The app's own folder in the user's Music directory. */
export function appRoot(): string {
  return appRootFor(currentAppIdentity(DEV).appRootFolder);
}

/** The subfolders created inside it on first run. */
export const APP_SUBFOLDERS = ['cache', 'config', 'thumbnails', 'songs', 'lyrics'] as const;

/** Creates the app folder and its subfolders. Returns the root path. */
export function ensureAppFolders(): string {
  const root = appRoot();
  mkdirSync(root, { recursive: true });
  for (const name of APP_SUBFOLDERS) mkdirSync(join(root, name), { recursive: true });
  return root;
}

/** Writes [content] atomically via a sibling temp file, cleaning up the temp file on failure. */
export function writeFileAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, content);
    renameSync(temp, file);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Ignore cleanup failure when the folder itself is blocked.
    }
    throw error;
  }
}

function configPaths(fileName: string): string[] {
  const primary = join(appRoot(), 'config', fileName);
  const fallback = join(app.getPath('userData'), 'config', fileName);
  return primary === fallback ? [primary] : [primary, fallback];
}

/** Reads [fileName] from `Music/BitChord/config` or the `userData/config` fallback, picking the newer copy. */
export function readConfigJson(fileName: string): unknown {
  let newest: { mtimeMs: number; value: unknown } | undefined;
  for (const file of configPaths(fileName)) {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      const mtimeMs = statSync(file).mtimeMs;
      if (!newest || mtimeMs > newest.mtimeMs) newest = { mtimeMs, value };
    } catch {
      // Missing, unreadable, or corrupt — check the next location.
    }
  }
  return newest?.value;
}

/**
 * Writes [data] as JSON to `Music/BitChord/config/[fileName]`, falling back to
 * `userData/config/[fileName]` when the Music folder is blocked (e.g. Windows
 * Controlled Folder Access). Logs instead of throwing into timer callbacks.
 */
export function writeConfigJson(fileName: string, data: unknown): boolean {
  let payload: string;
  let paths: string[];
  try {
    payload = JSON.stringify(data, null, 2);
    paths = configPaths(fileName);
  } catch {
    console.error(`BitChord: failed preparing ${fileName} for storage`);
    return false;
  }
  let lastError: unknown;
  for (const file of paths) {
    try {
      writeFileAtomic(file, payload);
      return true;
    } catch (error) {
      lastError = error;
    }
  }
  console.error(`BitChord: failed saving ${fileName}`, lastError);
  return false;
}