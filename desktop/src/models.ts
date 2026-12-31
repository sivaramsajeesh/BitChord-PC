import { app, ipcMain, net, type BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, unlinkSync } from 'node:fs';
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

/**
 * Automix's two ONNX models (Beat This! and the open-unmix vocal mask, which Karaoke's cut
 * also runs on), fetched once from the BitChord (Android) release instead of riding in every
 * installer, as the phone's AutomixModels.kt does.
 *
 * They are 32 MB between them and most installs never turn either feature on. Each is
 * fetched the first time its feature asks for it (or from Settings), kept in the app's
 * user-data folder, and only kept if it matches the size and SHA-256 below, so new weights
 * need a new app version, not just new release assets. The page reads them at
 * bitchord-model://local/<file>.
 */

export const MODEL_SCHEME = 'bitchord-model';

export interface ModelFile {
  file: string;
  bytes: number;
  sha256: string;
}

/** The same files, sizes and hashes as the phone's (AutomixModels.BEAT, VOCALS). */
export const MODELS: ModelFile[] = [
  { file: 'beat_this_final0_q8.onnx', bytes: 23_138_816, sha256: '7801f9c1adfd5ff193f37ececa3320bf1fda1ddee2bf7de341cea4c25ffd0acd' },
  { file: 'vocals_umxhq_int8.onnx', bytes: 9_054_206, sha256: 'a2be987b55a29bc149d3a6ae99b08175d81f85ee292a8ea21f96c3a473bc94cb' },
];

/**
 * The phone's releases attach each model as `model_<file>`. The repo is moving to the
 * TeamBitChord organization, so both are asked, the new one first (as the phone's update
 * checker does); the hash check makes either as good as the other.
 */
const SOURCES = [
  'https://github.com/TeamBitChord/BitChord/releases/latest/download/model_',
  'https://github.com/kushagrasinghx/BitChord/releases/latest/download/model_',
];

const PROGRESS_INTERVAL_MS = 250;
const MODEL_IDLE_MS = 45_000;

export interface ModelsSnapshot {
  files: { file: string; bytes: number; present: boolean }[];
  /** What is being fetched now, 0–1 over everything asked for; null when nothing is. */
  downloading: number | null;
  /** Why the last fetch failed, until the next one starts. */
  failureKind?: 'remove' | 'storage' | 'space';
  failed: string | null;
}

type FromPage = (event: { sender: Electron.WebContents; senderFrame?: Electron.WebFrameMain | null }) => boolean;

let push: (snapshot: ModelsSnapshot) => void = () => {};
let downloading: number | null = null;
let failure: Pick<ModelsSnapshot, 'failed' | 'failureKind'> = { failed: null };

function recordDownloadError(error: unknown): void {
  const code = (error as NodeJS.ErrnoException)?.code ?? '';
  const failed = error instanceof Error ? error.message : 'Download failed';
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    failure = { failed, failureKind: 'space' };
  } else if (['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EISDIR', 'EEXIST', 'EBUSY', 'EIO'].includes(code)) {
    failure = { failed, failureKind: 'storage' };
  } else {
    failure = { failed };
  }
}
/** The fetch under way, which a later ask joins. */
let running: Promise<void> | null = null;
let removing: Promise<void> | null = null;
let queued = new Set<string>();

function modelsDir(): string {
  return join(app.getPath('userData'), 'models');
}

// Never follow a cache directory link into a different profile. A download
// may outlive the directory it started in, so recheck before committing or cleaning up.
function cacheIdentity(): string | undefined {
  const dir = modelsDir();
  const info = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory()) throw Object.assign(new Error('Invalid model directory'), { code: 'ENOTDIR' });
  return `${dir}:${info.dev}:${info.ino}`;
}

// Progress events are frequent. Hash each installed file asynchronously and
// reuse the result only while the file identity and change timestamps match.
const verified = new Map<string, string>();

function fingerprint(model: ModelFile): string | undefined {
  const path = join(modelsDir(), model.file);
  try {
    if (!cacheIdentity()) return;
    const info = lstatSync(path, { bigint: true });
    if (!info.isFile() || info.size !== BigInt(model.bytes)) return;
    return [path, info.dev, info.ino, info.ctimeNs, info.mtimeNs, model.sha256].join(':');
  } catch {
    return;
  }
}

function isPresent(model: ModelFile): boolean {
  const key = fingerprint(model);
  return !!key && verified.get(model.file) === key;
}

async function verifyCached(model: ModelFile): Promise<boolean> {
  const key = fingerprint(model);
  if (!key) return false;
  if (verified.get(model.file) === key) return true;
  try {
    const hash = createHash('sha256');
    const stream = createReadStream(join(modelsDir(), model.file), { end: model.bytes - 1 });
    for await (const chunk of stream) hash.update(chunk);
    if (hash.digest('hex') !== model.sha256 || fingerprint(model) !== key) return false;
    verified.set(model.file, key);
    return true;
  } catch {
    return false;
  }
}

async function checkedSnapshot(): Promise<ModelsSnapshot> {
  await Promise.all(MODELS.map(verifyCached));
  return snapshot();
}

function snapshot(): ModelsSnapshot {
  return {
    files: MODELS.map((m) => ({ file: m.file, bytes: m.bytes, present: isPresent(m) })),
    downloading,
    ...failure,
  };
}

const changed = () => push(snapshot());

async function writeModel(url: string, model: ModelFile, out: FileHandle, onBytes: (n: number) => void) {
  let written = 0;
  // Bound each network wait separately. Slow transfers can still make progress,
  // and time spent writing a chunk to disk does not count against the mirror.
  const controller = new AbortController();
  async function receive<T>(read: () => Promise<T>): Promise<T> {
    const timer = setTimeout(() => controller.abort(), MODEL_IDLE_MS);
    try {
      return await read();
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Model download timed out');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  const response = await receive(() => net.fetch(url, { cache: 'no-store', signal: controller.signal }));
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${response.status}`);
  }
  const hash = createHash('sha256');
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await receive(() => reader.read());
      if (done) break;
      if (written + value.byteLength > model.bytes) throw new Error('the download exceeded its expected size');
      await out.writeFile(value);
      hash.update(value);
      written += value.byteLength;
      onBytes(value.byteLength);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (written !== model.bytes || hash.digest('hex') !== model.sha256) throw new Error('the download did not match');
}

async function fetchOne(model: ModelFile, onBytes: (n: number) => void): Promise<void> {
  const target = join(modelsDir(), model.file);
  const partial = `${target}.part`;
  const identity = cacheIdentity();
  const checkDirectory = () => {
    if (!identity || cacheIdentity() !== identity) {
      throw Object.assign(new Error('Model directory changed'), { code: 'ENOTDIR' });
    }
  };
  let lastError: unknown = null;
  for (const source of SOURCES) {
    let written = 0;
    let ownsPartial = false;
    try {
      checkDirectory();
      const out = await open(partial, 'wx');
      ownsPartial = true;
      try {
        await writeModel(`${source}${model.file}`, model, out, (bytes) => {
          written += bytes;
          onBytes(bytes);
        });
      } finally {
        await out.close();
      }
      checkDirectory();
      await rename(partial, target);
      if (!(await verifyCached(model))) throw new Error('Could not verify the installed model');
      return;
    } catch (error) {
      onBytes(-written);
      checkDirectory();
      if (ownsPartial) await rm(partial, { force: true }).catch(() => {});
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Download failed');
}

/** Fetches whichever of [files] are missing; true once all of them are on disk. */
function download(files: string[]): Promise<boolean> {
  // A cache hit during deletion could otherwise report success just before unlink.
  if (removing) return removing.then(() => download(files));
  const ready = () => files.every((f) => MODELS.some((m) => m.file === f && isPresent(m)));
  for (const f of files) if (MODELS.some((m) => m.file === f)) queued.add(f);
  if (running) return running.then(ready);
  running = (async () => {
    failure = { failed: null };
    try {
      // Yield before even a cache hit can finish and clear the shared promise.
      await mkdir(modelsDir(), { recursive: true });
      while (queued.size > 0) {
        await Promise.all(MODELS.map(verifyCached));
        const wanted = MODELS.filter((m) => queued.has(m.file) && !isPresent(m));
        queued = new Set();
        if (wanted.length === 0) break;
        const total = wanted.reduce((sum, m) => sum + m.bytes, 0);
        let done = 0;
        let lastReport = 0;
        downloading = 0;
        changed();
        for (const model of wanted) {
          try {
            await fetchOne(model, (n) => {
              done += n;
              const now = Date.now();
              if (now - lastReport >= PROGRESS_INTERVAL_MS) {
                lastReport = now;
                downloading = Math.min(1, Math.max(0, done / total));
                changed();
              }
            });
          } catch (error) {
            recordDownloadError(error);
            console.warn('[models] could not fetch', model.file, error);
          }
        }
      }
    } catch (error) {
      queued.clear();
      recordDownloadError(error);
    } finally {
      downloading = null;
      running = null;
      changed();
    }
  })();
  return running.then(ready);
}

async function removeAll(): Promise<void> {
  await running?.catch(() => {});
  failure = { failed: null };
  for (const m of MODELS) {
    try {
      if (cacheIdentity()) await rm(join(modelsDir(), m.file), { force: true });
    } catch {
      failure = { failed: 'Could not remove all models', failureKind: 'remove' };
    }
  }
  changed();
}

/** bitchord-model://local/<file>: a model on disk, for the page and its workers. */
export async function handleModelRequest(request: Request): Promise<Response> {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  const missing = () => new Response('not downloaded', { status: 404, headers: cors });
  let name: string;
  try {
    name = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
  } catch {
    return missing();
  }
  const model = MODELS.find((m) => m.file === name);
  if (!model || !(await verifyCached(model))) return missing();
  const body = Readable.toWeb(createReadStream(join(modelsDir(), model.file))) as ReadableStream;
  return new Response(body, {
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/octet-stream', 'Content-Length': String(model.bytes) },
  });
}

/** Imported models may belong to another version. Only clean up our own interrupted downloads. */
function removeInterruptedDownloads(): void {
  const dir = modelsDir();
  for (const model of MODELS) {
    try {
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
      const partial = join(dir, model.file + '.part');
      if (lstatSync(partial, { throwIfNoEntry: false })?.isFile()) unlinkSync(partial);
    } catch {
      // A locked or inaccessible cache must not block desktop startup.
    }
  }
}

export function serveModels(window: () => BrowserWindow | null, fromPage: FromPage): void {
  removeInterruptedDownloads();
  push = (value) => {
    const contents = window()?.webContents;
    if (contents && !contents.isDestroyed()) contents.send('bitchord-models:event', value);
  };
  ipcMain.handle('bitchord-models:snapshot', (event) => (fromPage(event) ? checkedSnapshot() : null));
  ipcMain.handle('bitchord-models:download', (event, files: unknown) =>
    fromPage(event) && Array.isArray(files) ? download(files.filter((f): f is string => typeof f === 'string')) : false,
  );
  ipcMain.handle('bitchord-models:remove', async (event) => {
    if (!fromPage(event)) return null;
    removing ??= removeAll().finally(() => { removing = null; });
    await removing;
    return snapshot();
  });
}
