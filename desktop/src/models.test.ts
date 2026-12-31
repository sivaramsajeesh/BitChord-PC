import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runMigration } from './migration';
import { MODELS, serveModels } from './models';

let profile: string;
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename), rm: vi.fn(fs.rm), mkdir: vi.fn(fs.mkdir) };
});
vi.mock('electron', () => ({
  app: { getPath: () => profile },
  ipcMain: { handle: vi.fn() },
  net: {},
}));

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'bitchord-models-'));
});
afterEach(() => rmSync(profile, { recursive: true, force: true }));

it('cleans only interrupted downloads and keeps other files and directories on relaunch', () => {
  const dir = join(profile, 'models');
  mkdirSync(join(dir, 'nested'), { recursive: true });
  const partial = join(dir, MODELS[0]!.file + '.part');
  writeFileSync(partial, 'incomplete');
  const preserved = ['previous.onnx', 'nested/copy.onnx', 'unrelated.part', MODELS[1]!.file];
  for (const name of preserved) {
    writeFileSync(join(dir, name), name);
  }
  serveModels(() => null, () => false);
  expect(existsSync(partial)).toBe(false);
  for (const name of preserved) {
    expect(readFileSync(join(dir, name), 'utf8')).toBe(name);
  }
});

it('does not abort startup when the models path is occupied by a file', () => {
  const path = join(profile, 'models');
  writeFileSync(path, 'preserve');
  expect(() => serveModels(() => null, () => false)).not.toThrow();
  expect(readFileSync(path, 'utf8')).toBe('preserve');
});

it('retains migrated files across model startup and skips them on a repeat import', () => {
  const paths = {
    sourceUserData: join(profile, 'upstream'),
    sourceAppRoot: join(profile, 'music', 'BitChord'),
    targetAppRoot: join(profile, 'music', 'BitChord-Stability'),
    targetUserData: profile,
  };
  const source = join(paths.sourceUserData, 'models');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'previous.onnx'), 'synthetic model');
  expect(runMigration(paths, ['models']).summary.copiedFiles).toBe(1);
  serveModels(() => null, () => false);
  expect(runMigration(paths, ['models']).summary.skippedExisting).toBe(1);
  expect(readFileSync(join(profile, 'models', 'previous.onnx'), 'utf8')).toBe('synthetic model');
  expect(readFileSync(join(source, 'previous.onnx'), 'utf8')).toBe('synthetic model');
});

async function downloadFixture() {
  vi.resetModules();
  const { ipcMain, net } = await import('electron');
  vi.mocked(ipcMain.handle).mockClear();
  const { MODELS, serveModels } = await import('./models');
  const bytes = Buffer.from('fixture');
  const { createHash } = await import('node:crypto');
  const model = MODELS[0]!;
  model.bytes = bytes.length;
  model.sha256 = createHash('sha256').update(bytes).digest('hex');
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(bytes));
  Object.assign(net, { fetch });
  serveModels(() => null, () => true);
  const handler = (name: string) => vi.mocked(ipcMain.handle).mock.calls
    .find(([channel]) => channel === 'bitchord-models:' + name)![1];
  const download = () => handler('download')({} as Electron.IpcMainInvokeEvent, [model.file]);
  const snapshot = () => handler('snapshot')({} as Electron.IpcMainInvokeEvent);
  const dir = join(profile, 'models');
  const remove = () => handler('remove')({} as Electron.IpcMainInvokeEvent);
  return { remove, download, snapshot, dir, target: join(dir, model.file), bytes, fetch };
}

it('starts a new download after a cache-only request', async () => {
  const { dir, target, bytes, download, fetch } = await downloadFixture();
  mkdirSync(dir);
  writeFileSync(target, bytes);
  expect(await download()).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  rmSync(target);
  expect(await download()).toBe(true);
  expect(readFileSync(target)).toEqual(bytes);
});

it('reports a blocked cache and retries without restarting', async () => {
  const { dir, download, snapshot } = await downloadFixture();
  writeFileSync(dir, 'blocked');
  await expect(download()).resolves.toBe(false);
  expect(await snapshot()).toMatchObject({ downloading: null, failed: expect.any(String), failureKind: 'storage' });
  rmSync(dir);
  expect(await download()).toBe(true);
  expect((await snapshot()).failed).toBeNull();
});

it('shares a multi-chunk download across simultaneous requests', async () => {
  const { download, bytes, fetch, target } = await downloadFixture();
  fetch.mockResolvedValueOnce(new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 2));
      controller.enqueue(bytes.subarray(2));
      controller.close();
    },
  })));
  expect(await Promise.all([download(), download()])).toEqual([true, true]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(readFileSync(target)).toEqual(bytes);
  expect(existsSync(target + '.part')).toBe(false);
});

it('cancels oversized responses, preserves the old cache and allows retry', async () => {
  const { dir, download, snapshot, target, fetch, bytes } = await downloadFixture();
  mkdirSync(dir);
  writeFileSync(target, 'old');
  const cancel = vi.fn();
  fetch.mockImplementation(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(bytes.length + 1)); },
    cancel,
  })));
  expect(await download()).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(2);
  expect((await snapshot()).failed).toMatch(/expected size/);
  expect(readFileSync(target, 'utf8')).toBe('old');
  expect(existsSync(target + '.part')).toBe(false);
  fetch.mockResolvedValueOnce(new Response(bytes));
  expect(await download()).toBe(true);
  expect(readFileSync(target)).toEqual(bytes);
});

it('leaves a staging file owned by another writer untouched', async () => {
  const { dir, download, target, fetch } = await downloadFixture();
  mkdirSync(dir);
  writeFileSync(target + '.part', 'in progress');
  expect(await download()).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  expect(readFileSync(target + '.part', 'utf8')).toBe('in progress');
});

it('keeps the previous file if committing the verified replacement fails', async () => {
  const { dir, download, target } = await downloadFixture();
  mkdirSync(dir);
  writeFileSync(target, 'old');
  const fs = await import('node:fs/promises');
  const blocked = vi.mocked(fs.rename).mockRejectedValue(new Error('locked'));
  try {
    expect(await download()).toBe(false);
    expect(blocked).toHaveBeenCalled();
    expect(readFileSync(target, 'utf8')).toBe('old');
    expect(existsSync(target + '.part')).toBe(false);
  } finally {
    blocked.mockReset();
  }
});

it('discards a same-size checksum mismatch and uses the second mirror', async () => {
  const { download, fetch, bytes, target } = await downloadFixture();
  fetch.mockResolvedValueOnce(new Response(new Uint8Array(bytes.length)));
  expect(await download()).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(readFileSync(target)).toEqual(bytes);
});

it('abandons an unresponsive mirror and completes on the next one', async () => {
  const { download, fetch, target, bytes } = await downloadFixture();
  let start!: () => void;
  const started = new Promise<void>((resolve) => { start = resolve; });
  fetch.mockImplementationOnce((_url, options) => new Promise<Response>((_resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    start();
  }));
  vi.useFakeTimers();
  try {
    const result = download();
    await started;
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await result).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readFileSync(target)).toEqual(bytes);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('restarts a stalled body from scratch on the second mirror', async () => {
  const { download, fetch, target, bytes } = await downloadFixture();
  let waiting!: () => void;
  const stalled = new Promise<void>((resolve) => { waiting = resolve; });
  fetch.mockImplementationOnce(async (_url, options) => {
    let first = true;
    return new Response(new ReadableStream({
      pull(stream) {
        if (first) {
          first = false;
          stream.enqueue(bytes.subarray(0, 2));
        } else {
          options.signal?.addEventListener('abort', () => stream.error(new Error('aborted')), { once: true });
          waiting();
        }
      },
    }, { highWaterMark: 0 }));
  });
  vi.useFakeTimers();
  try {
    const result = download();
    await stalled;
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await result).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readFileSync(target)).toEqual(bytes);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('rejects same-size cache corruption in Settings and playback, then repairs on request', async () => {
  const { dir, target, bytes, download, snapshot, fetch } = await downloadFixture();
  const { handleModelRequest, MODELS } = await import('./models');
  const request = new Request('bitchord-model://local/' + MODELS[0]!.file);
  mkdirSync(dir);
  writeFileSync(target, bytes);
  expect((await snapshot()).files[0].present).toBe(true);
  rmSync(target);
  writeFileSync(target, Buffer.alloc(bytes.length));
  expect((await snapshot()).files[0].present).toBe(false);
  expect((await handleModelRequest(request)).status).toBe(404);
  expect(await download()).toBe(true);
  expect(fetch).toHaveBeenCalledOnce();
  const response = await handleModelRequest(request);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect((await snapshot()).files[0].present).toBe(true);
});

it('returns a missing response for malformed model URLs', async () => {
  const { handleModelRequest } = await import('./models');
  const response = await handleModelRequest(new Request('bitchord-model://local/%ZZ'));
  expect(response.status).toBe(404);
});

it('does not count a corrupt file as a successful download when both mirrors fail', async () => {
  const { dir, target, bytes, download, snapshot, fetch } = await downloadFixture();
  mkdirSync(dir);
  const old = Buffer.alloc(bytes.length);
  writeFileSync(target, old);
  fetch.mockRejectedValue(new Error('offline'));
  expect(await download()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await snapshot()).files[0].present).toBe(false);
  expect(readFileSync(target)).toEqual(old);
});

it('reports partial deletion and allows a safe retry without removing directories', async () => {
  const { remove, download, target, dir, snapshot } = await downloadFixture();
  const { MODELS } = await import('./models');
  expect(await download()).toBe(true);
  const blocked = join(dir, MODELS[1]!.file);
  mkdirSync(blocked);
  writeFileSync(join(blocked, 'keep'), 'preserved');
  expect(await remove()).toMatchObject({ failureKind: 'remove', failed: expect.any(String) });
  expect((await snapshot()).failureKind).toBe('remove');
  expect(existsSync(target)).toBe(false);
  expect(readFileSync(join(blocked, 'keep'), 'utf8')).toBe('preserved');
  rmSync(blocked, { recursive: true });
  expect((await remove()).failed).toBeNull();
  expect((await snapshot()).failureKind).toBeUndefined();
});

it('distinguishes a full disk from a network failure', async () => {
  const { download, snapshot } = await downloadFixture();
  const fs = await import('node:fs/promises');
  const rename = vi.mocked(fs.rename).mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
  try {
    expect(await download()).toBe(false);
    expect((await snapshot()).failureKind).toBe('space');
  } finally {
    rename.mockReset();
  }
});

it.each(['read', 'download', 'remove'])('refuses to %s through a linked model directory', async (action) => {
  const { dir, bytes, snapshot, download, remove, fetch } = await downloadFixture();
  const { MODELS, handleModelRequest } = await import('./models');
  const other = join(profile, 'other-models');
  mkdirSync(other);
  symlinkSync(other, dir, 'junction');
  const name = MODELS[0]!.file;
  const original = action === 'download' ? Buffer.from('old') : bytes;
  const file = join(other, name);
  writeFileSync(file, original);
  if (action === 'read') {
    expect((await snapshot()).files[0].present).toBe(false);
    expect((await handleModelRequest(new Request('bitchord-model://local/' + name))).status).toBe(404);
  } else if (action === 'download') {
    expect(await download()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect((await snapshot()).failureKind).toBe('storage');
  } else {
    expect((await remove()).failureKind).toBe('remove');
  }
  expect(readFileSync(file)).toEqual(original);
});

it('leaves a replacement cache and its staging file untouched during a transfer', async () => {
  const { dir, target, bytes, download, fetch } = await downloadFixture();
  fetch.mockImplementationOnce(async () => {
    renameSync(dir, dir + '-previous');
    mkdirSync(dir);
    writeFileSync(target + '.part', 'another writer');
    return new Response(bytes);
  });
  expect(await download()).toBe(false);
  expect(fetch).toHaveBeenCalledOnce();
  expect(existsSync(target)).toBe(false);
  expect(readFileSync(target + '.part', 'utf8')).toBe('another writer');
});

it('honors a new download requested while deletion is still in progress', async () => {
  const { remove, download, target, bytes, fetch } = await downloadFixture();
  expect(await download()).toBe(true);
  const fs = await import('node:fs/promises');
  const original = await vi.importActual<typeof fs>('node:fs/promises');
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let entered!: () => void;
  const deleting = new Promise<void>((resolve) => { entered = resolve; });
  vi.mocked(fs.rm).mockImplementationOnce(async (path, options) => {
    entered();
    await blocked;
    await original.rm(path, options);
  });
  const removal = remove();
  await deleting;
  vi.mocked(fs.mkdir).mockClear();
  const pending = download();
  try {
    expect(fs.mkdir).not.toHaveBeenCalled();
  } finally {
    release();
  }
  await removal;
  expect(await pending).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(readFileSync(target)).toEqual(bytes);
});
