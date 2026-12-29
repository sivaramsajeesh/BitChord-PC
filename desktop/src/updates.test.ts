import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_RELEASE_API, RELEASES_PAGE, resolveUpdateConfig } from './updateRelease';

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown;

const handlers = new Map<string, Handler>();
const netFetchMock = vi.fn();
const openExternallyMock = vi.fn();
let userDataDir = '';
let mockVersion = '1.12.0-stability.1';

vi.mock('electron', () => ({
  app: {
    getVersion: () => mockVersion,
    getPath: () => userDataDir,
    isPackaged: true,
  },
  ipcMain: {
    handle: (channel: string, handler: Handler) => {
      handlers.set(channel, handler);
    },
  },
  net: {
    fetch: (...args: unknown[]) => netFetchMock(...args),
  },
  shell: {
    openPath: vi.fn(),
    showItemInFolder: vi.fn(),
  },
}));

vi.mock('./windows', () => ({
  openExternally: (...args: unknown[]) => openExternallyMock(...args),
}));

const { checkForUpdate, serveUpdates } = await import('./updates');

const fromPage = () => true;
const event = { sender: {} };

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'bitchord-updates-test-'));
  mockVersion = '1.12.0-stability.1';
  handlers.clear();
  netFetchMock.mockReset();
  openExternallyMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  rmSync(userDataDir, { recursive: true, force: true });
});

describe('updates', () => {
  it('disabled fork channel skips clearUpdatesDir, registers no polling timers, never fetches updates, and opens the fork releases page', async () => {
    const updatesDir = join(userDataDir, 'updates');
    const sentinel = join(updatesDir, 'keep-me.part');
    mkdirSync(updatesDir, { recursive: true });
    writeFileSync(sentinel, 'untouched');

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const forkConfig = resolveUpdateConfig('sivaramsajeesh/BitChord-PC', 'disabled');

    serveUpdates(() => null, fromPage, forkConfig);

    expect(existsSync(updatesDir)).toBe(true);
    expect(existsSync(sentinel)).toBe(true);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(setIntervalSpy).not.toHaveBeenCalled();

    await checkForUpdate(forkConfig);
    expect(netFetchMock).not.toHaveBeenCalled();

    const checked = (await handlers.get('bitchord-update:check')!(event)) as { available: unknown };
    expect(checked.available).toBeNull();
    expect(netFetchMock).not.toHaveBeenCalled();

    const snap = (await handlers.get('bitchord-update:snapshot')!(event)) as { available: unknown; currentVersion: string };
    expect(snap.available).toBeNull();
    expect(snap.currentVersion).toBe('1.12.0-stability.1');

    handlers.get('bitchord-update:open-release')!(event);
    expect(openExternallyMock).toHaveBeenCalledWith('https://github.com/sivaramsajeesh/BitChord-PC/releases');

    netFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        {
          tag_name: 'v1.12.0-stability.1',
          html_url: 'https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1',
          body: 'Fork stability notes',
        },
      ],
    });
    const notes = await handlers.get('bitchord-update:notes')!(event);
    expect(netFetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/sivaramsajeesh/BitChord-PC/releases?per_page=30',
      expect.any(Object),
    );
    expect(notes).toEqual({
      version: '1.12.0-stability.1',
      notes: 'Fork stability notes',
      releaseUrl: 'https://github.com/sivaramsajeesh/BitChord-PC/releases/tag/v1.12.0-stability.1',
    });
  });

  it('stable upstream channel clears stale updates, schedules polling, checks latest API, surfaces release, and opens release URLs', async () => {
    mockVersion = '1.11.0';
    const updatesDir = join(userDataDir, 'updates');
    const sentinel = join(updatesDir, 'stale.part');
    mkdirSync(updatesDir, { recursive: true });
    writeFileSync(sentinel, 'stale');

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const stableConfig = resolveUpdateConfig();

    serveUpdates(() => null, fromPage, stableConfig);

    expect(existsSync(sentinel)).toBe(false);
    expect(setTimeoutSpy).toHaveBeenCalledOnce();
    expect(setIntervalSpy).toHaveBeenCalledOnce();

    handlers.get('bitchord-update:open-release')!(event);
    expect(openExternallyMock).toHaveBeenLastCalledWith(RELEASES_PAGE);

    const releaseUrl = 'https://github.com/TeamBitChord/BitChord-PC/releases/tag/v1.12';
    netFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        tag_name: 'v1.12',
        html_url: releaseUrl,
        body: 'Upstream notes',
        draft: false,
        prerelease: false,
        assets: [],
      }),
    });

    await handlers.get('bitchord-update:check')!(event);
    expect(netFetchMock).toHaveBeenCalledWith(LATEST_RELEASE_API, expect.any(Object));

    const snap = (await handlers.get('bitchord-update:snapshot')!(event)) as {
      currentVersion: string;
      available: { version: string; releaseUrl: string; notes: string | null; asset: null } | null;
    };
    expect(snap.currentVersion).toBe('1.11.0');
    expect(snap.available).toEqual({
      version: '1.12',
      releaseUrl,
      notes: 'Upstream notes',
      asset: null,
    });

    handlers.get('bitchord-update:open-release')!(event);
    expect(openExternallyMock).toHaveBeenLastCalledWith(releaseUrl);
  });
});

function makeAssets(extra: Record<string, unknown> = {}) {
  const names = [
    'BitChord-1.12.0-win-x64.exe',
    'BitChord-1.12.0-mac-arm64.dmg',
    'BitChord-1.12.0-mac-x64.dmg',
    'BitChord-1.12.0-linux-x86_64.AppImage',
    'BitChord-1.12.0-linux-amd64.deb',
  ];
  return names.map((name) => ({
    name,
    browser_download_url: `https://github.com/TeamBitChord/BitChord-PC/releases/download/v1.12/${name}`,
    state: 'uploaded',
    size: 11,
    digest: `sha256:${createHash('sha256').update('hello world').digest('hex')}`,
    ...extra,
  }));
}

function byteStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe('updates download integrity', () => {
  const getSnap = async () =>
    (await handlers.get('bitchord-update:snapshot')!(event)) as {
      available: { asset: { name: string } | null } | null;
      download: { state: string; message?: string };
    };

  async function seedRelease(assetExtra: Record<string, unknown>, version = '1.12') {
    vi.useRealTimers();
    mockVersion = '1.11.0';
    serveUpdates(() => null, fromPage, resolveUpdateConfig('sivaramsajeesh/BitChord-PC', 'disabled'));
    serveUpdates(() => null, fromPage, resolveUpdateConfig());
    netFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        tag_name: `v${version}`,
        html_url: `https://github.com/TeamBitChord/BitChord-PC/releases/tag/v${version}`,
        body: 'Upstream notes',
        draft: false,
        prerelease: false,
        assets: makeAssets(assetExtra),
      }),
    });
    await handlers.get('bitchord-update:check')!(event);
    netFetchMock.mockClear();
  }

  it('refuses to download when sha256 digest is missing', async () => {
    await seedRelease({ digest: undefined });

    handlers.get('bitchord-update:download')!(event);
    await vi.waitFor(async () => expect((await getSnap()).download.state).toBe('failed'));

    expect(netFetchMock).not.toHaveBeenCalled();
    expect((await getSnap()).download.message).toMatch(/SHA-256/i);
    expect(existsSync(join(userDataDir, 'updates'))).toBe(false);
  });

  it('refuses to download when asset size is null or zero', async () => {
    for (const badSize of [null, 0]) {
      await seedRelease({ size: badSize });

      handlers.get('bitchord-update:download')!(event);
      await vi.waitFor(async () => expect((await getSnap()).download.state).toBe('failed'));

      expect(netFetchMock).not.toHaveBeenCalled();
      expect((await getSnap()).download.message).toMatch(/file size/i);
      expect(existsSync(join(userDataDir, 'updates'))).toBe(false);
    }
  });

  it('downloads and verifies a payload with matching size and sha256', async () => {
    const payload = Buffer.from('hello world');
    const digest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    await seedRelease({ size: payload.byteLength, digest });
    const assetName = (await getSnap()).available!.asset!.name;

    netFetchMock.mockResolvedValueOnce({ ok: true, body: byteStream(payload) });
    handlers.get('bitchord-update:download')!(event);
    await vi.waitFor(async () => expect((await getSnap()).download.state).toBe('ready'));

    const finalFile = join(userDataDir, 'updates', assetName);
    expect(existsSync(finalFile)).toBe(true);
    expect(readFileSync(finalFile)).toEqual(payload);
    expect(existsSync(`${finalFile}.part`)).toBe(false);
  });

  it('fails and removes .part when sha256 or byte count mismatches', async () => {
    const payload = Buffer.from('hello world');
    const goodDigest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    await seedRelease({ size: payload.byteLength, digest: `sha256:${'0'.repeat(64)}` });
    const assetName = (await getSnap()).available!.asset!.name;
    const target = join(userDataDir, 'updates', assetName);

    netFetchMock.mockResolvedValueOnce({ ok: true, body: byteStream(payload) });
    handlers.get('bitchord-update:download')!(event);
    await vi.waitFor(async () => expect((await getSnap()).download.state).toBe('failed'));
    expect((await getSnap()).download.message).toMatch(/SHA-256/i);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);

    await seedRelease({ size: payload.byteLength + 5, digest: goodDigest });
    netFetchMock.mockResolvedValueOnce({ ok: true, body: byteStream(payload) });
    handlers.get('bitchord-update:download')!(event);
    await vi.waitFor(async () => expect((await getSnap()).download.state).toBe('failed'));
    expect((await getSnap()).download.message).toMatch(/incomplete/i);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);
  });
});
