import { readConfigJson, writeConfigJson } from './appPaths';

const SETTINGS_FILE = 'settings.json';

let cache: Record<string, unknown> = {};
let loaded = false;
let dirty = false;
let writing: ReturnType<typeof setTimeout> | undefined;

function load(): void {
  if (loaded) return;
  loaded = true;
  const raw = readConfigJson(SETTINGS_FILE);
  cache = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

/** A snapshot of everything saved so far. */
export function configGet(): Record<string, unknown> {
  load();
  return structuredClone(cache);
}

/** Merges [patch] into the saved config and schedules a debounced write. */
export function configSet(patch: Record<string, unknown>): void {
  load();
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    try {
      // IPC accepts cycles and BigInts. Keep the last usable value for a bad key.
      const copy = structuredClone(value);
      JSON.stringify(copy);
      Object.defineProperty(cache, key, { value: copy, enumerable: true, writable: true, configurable: true });
      changed = true;
    } catch {
      console.error('BitChord: skipped an unserializable setting');
    }
  }
  if (!changed) return;
  dirty = true;
  scheduleFlush();
}

/** Writes immediately if there are pending changes, for quitting. */
export function configFlush(): void {
  if (writing) {
    clearTimeout(writing);
    writing = undefined;
  }
  if (!dirty) return;
  dirty = !writeConfigJson(SETTINGS_FILE, cache);
}

function scheduleFlush(): void {
  if (writing) clearTimeout(writing);
  writing = setTimeout(() => {
    writing = undefined;
    configFlush();
  }, 250);
}