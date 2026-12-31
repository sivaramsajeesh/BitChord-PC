import { afterEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => void;

class FakeEmitter {
  private listeners = new Map<string, Listener[]>();

  on(event: string, listener: Listener): this {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return this;
  }

  once(event: string, listener: Listener): this {
    const wrapper: Listener = (...args) => {
      this.off(event, wrapper);
      listener(...args);
    };
    return this.on(event, wrapper);
  }

  off(event: string, listener: Listener): this {
    const list = this.listeners.get(event);
    if (!list) return this;
    this.listeners.set(event, list.filter((item) => item !== listener));
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args);
    }
  }
}

interface FakeWindow extends FakeEmitter {
  isDestroyed: ReturnType<typeof vi.fn<() => boolean>>;
  isVisible: ReturnType<typeof vi.fn<() => boolean>>;
  isMinimized: ReturnType<typeof vi.fn<() => boolean>>;
  show: ReturnType<typeof vi.fn<() => void>>;
  hide: ReturnType<typeof vi.fn<() => void>>;
  restore: ReturnType<typeof vi.fn<() => void>>;
  focus: ReturnType<typeof vi.fn<() => void>>;
  destroy: ReturnType<typeof vi.fn<() => void>>;
  setAlwaysOnTop: ReturnType<typeof vi.fn>;
  setBounds: ReturnType<typeof vi.fn>;
  setSize: ReturnType<typeof vi.fn>;
  loadFile: ReturnType<typeof vi.fn<() => Promise<void>>>;
  webContents: FakeEmitter & {
    send: ReturnType<typeof vi.fn>;
  };
  _state: { destroyed: boolean; visible: boolean; minimized: boolean };
}

function createFakeWindow(options?: {
  visible?: boolean;
  minimized?: boolean;
  loadFile?: () => Promise<void>;
}): FakeWindow {
  const win = new FakeEmitter() as FakeWindow;
  win._state = {
    destroyed: false,
    visible: options?.visible ?? false,
    minimized: options?.minimized ?? false,
  };
  win.isDestroyed = vi.fn(() => win._state.destroyed);
  win.isVisible = vi.fn(() => win._state.visible);
  win.isMinimized = vi.fn(() => win._state.minimized);
  win.show = vi.fn(() => {
    win._state.visible = true;
    win.emit('show');
  });
  win.hide = vi.fn(() => {
    win._state.visible = false;
    win.emit('hide');
  });
  win.restore = vi.fn(() => {
    win._state.minimized = false;
    win.emit('restore');
  });
  win.focus = vi.fn();
  win.destroy = vi.fn(() => {
    if (win._state.destroyed) return;
    win._state.destroyed = true;
    win._state.visible = false;
    win.emit('closed');
  });
  win.setAlwaysOnTop = vi.fn();
  win.setBounds = vi.fn();
  win.setSize = vi.fn();
  win.loadFile = vi.fn(options?.loadFile ?? (() => Promise.resolve()));
  const webContents = new FakeEmitter() as FakeEmitter & { send: ReturnType<typeof vi.fn> };
  webContents.send = vi.fn();
  win.webContents = webContents;
  return win;
}

interface FakeTray extends FakeEmitter {
  destroyed: boolean;
  destroy: ReturnType<typeof vi.fn<() => void>>;
  isDestroyed: ReturnType<typeof vi.fn<() => boolean>>;
  setToolTip: ReturnType<typeof vi.fn>;
  setContextMenu: ReturnType<typeof vi.fn>;
  getBounds: ReturnType<typeof vi.fn>;
  displayBalloon: ReturnType<typeof vi.fn>;
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(count = 6): Promise<void> {
  for (let i = 0; i < count; i++) await Promise.resolve();
}

interface HarnessOptions {
  desktop?: string;
  platform?: NodeJS.Platform;
  trayThrows?: () => Error | null;
  onCreatePopup?: (index: number) => { loadFile?: () => Promise<void> } | void;
  storageData?: Record<string, unknown>;
  storageGet?: (key: string) => Promise<Record<string, unknown>>;
  storageSet?: (patch: Record<string, unknown>) => Promise<void>;
}

async function loadTrayHarness(options: HarnessOptions = {}) {
  vi.resetModules();
  vi.stubEnv('XDG_CURRENT_DESKTOP', options.desktop ?? '');

  const originalPlatform = process.platform;
  if (options.platform) {
    Object.defineProperty(process, 'platform', { value: options.platform, configurable: true });
  }

  const appEmitter = new FakeEmitter();
  const powerEmitter = new FakeEmitter();
  const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const ipcListeners = new Map<string, Listener[]>();
  const trays: FakeTray[] = [];
  const popups: FakeWindow[] = [];
  const storageData: Record<string, unknown> = { ...(options.storageData ?? {}) };

  const storageGet = vi.fn(
    options.storageGet ?? (async (key: string) => ({ [key]: storageData[key] })),
  );
  const storageSet = vi.fn(
    options.storageSet ??
      (async (patch: Record<string, unknown>) => {
        Object.assign(storageData, patch);
      }),
  );
  const storageFlush = vi.fn();

  class MockTray extends FakeEmitter {
    destroyed = false;
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
    isDestroyed = vi.fn(() => this.destroyed);
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    getBounds = vi.fn(() => ({ x: 1760, y: 1036, width: 24, height: 40 }));
    displayBalloon = vi.fn();

    constructor() {
      super();
      const err = options.trayThrows?.();
      if (err) throw err;
      trays.push(this as unknown as FakeTray);
    }
  }

  class MockBrowserWindow {
    constructor() {
      const idx = popups.length;
      const cfg = options.onCreatePopup?.(idx);
      const win = createFakeWindow({ loadFile: cfg?.loadFile });
      popups.push(win);
      return win;
    }
  }

  vi.doMock('electron', () => ({
    app: {
      getPath: () => '/tmp/bitchord-test',
      on: (event: string, listener: Listener) => appEmitter.on(event, listener),
      whenReady: () => Promise.resolve(),
      quit: vi.fn(),
    },
    BrowserWindow: MockBrowserWindow,
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        ipcHandlers.set(channel, handler);
      },
      on: (channel: string, listener: Listener) => {
        const list = ipcListeners.get(channel) ?? [];
        list.push(listener);
        ipcListeners.set(channel, list);
      },
    },
    Menu: {
      buildFromTemplate: (items: unknown[]) => items,
    },
    nativeImage: {
      createFromPath: () => ({}),
    },
    powerMonitor: {
      on: (event: string, listener: Listener) => powerEmitter.on(event, listener),
    },
    screen: {
      getCursorScreenPoint: () => ({ x: 1772, y: 1050 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1032 } }),
    },
    Tray: MockTray,
  }));

  vi.doMock('./storage', () => ({
    FileStorage: class {
      get = storageGet;
      set = storageSet;
      flush = storageFlush;
    },
  }));

  vi.doMock('./configStore', () => ({
    configSet: vi.fn(),
  }));

  vi.doMock('./appIdentity', () => ({
    currentAppIdentity: () => ({
      productName: 'BitChord',
      isFork: false,
      appRootFolder: 'BitChord',
      userDataName: 'BitChord',
      windowTitle: 'BitChord',
      upstreamAppRootFolder: 'BitChord',
      upstreamUserDataName: 'BitChord',
    }),
  }));

  const trayModule = await import('./tray');

  return {
    trayModule,
    appEmitter,
    powerEmitter,
    ipcHandlers,
    ipcListeners,
    trays,
    popups,
    storageData,
    storageGet,
    storageSet,
    storageFlush,
    restorePlatform: () => {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    },
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('tray pure helpers', () => {
  it('normalizes playback state and sanitizes artwork URLs safely', async () => {
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);
    const { normalizeTrayState } = h.trayModule;

    expect(normalizeTrayState(null)).toBeNull();
    expect(
      normalizeTrayState({
        hasTrack: 1,
        playing: 1,
        hasNext: 0,
        shuffle: 1,
        repeat: 'one',
        muted: 1,
        canRate: 1,
        canRadio: 1,
        radioActive: 1,
        liked: 1,
        title: '  Let Down  ',
        artist: '  Radiohead  ',
        artworkUrl: 'https://lh3.googleusercontent.com/cover.jpg',
      }),
    ).toEqual({
      hasTrack: true,
      playing: true,
      hasNext: false,
      shuffle: true,
      repeat: 'one',
      muted: true,
      canRate: true,
      canRadio: true,
      radioActive: true,
      liked: true,
      title: 'Let Down',
      artist: 'Radiohead',
      artworkUrl: 'https://lh3.googleusercontent.com/cover.jpg',
    });

    expect(
      normalizeTrayState({
        hasTrack: false,
        playing: false,
        hasNext: false,
        repeat: 'bogus',
        title: '   ',
        artist: undefined,
        artworkUrl: 'javascript:alert(1)',
      }),
    ).toEqual({
      hasTrack: false,
      playing: false,
      hasNext: false,
      shuffle: false,
      repeat: 'off',
      muted: false,
      canRate: false,
      canRadio: false,
      radioActive: false,
      liked: false,
      title: null,
      artist: null,
      artworkUrl: null,
    });
  });

  it('positions the custom glass popup cleanly above bottom taskbars and below top taskbars', async () => {
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);
    const { computeTrayPopupBounds } = h.trayModule;

    const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
    const bottomBounds = computeTrayPopupBounds(
      { x: 1760, y: 1036, width: 24, height: 40 },
      { x: 1772, y: 1050 },
      workArea,
      268,
      290,
    );
    expect(bottomBounds).toEqual({ x: 1638, y: 734, width: 268, height: 290 });

    const topWorkArea = { x: 0, y: 40, width: 1920, height: 1040 };
    const topBounds = computeTrayPopupBounds(
      { x: 1700, y: 0, width: 24, height: 40 },
      { x: 1712, y: 20 },
      topWorkArea,
      268,
      290,
    );
    expect(topBounds.y).toBe(48);
  });

  it('formats tray tooltip with active track or app name', async () => {
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);
    const { formatTrayTooltip } = h.trayModule;

    expect(
      formatTrayTooltip({
        hasTrack: false,
        playing: false,
        hasNext: false,
        shuffle: false,
        repeat: 'off',
        muted: false,
        canRate: false,
        canRadio: false,
        radioActive: false,
        liked: false,
        title: null,
        artist: null,
        artworkUrl: null,
      }),
    ).toBe('BitChord');

    expect(
      formatTrayTooltip({
        hasTrack: true,
        playing: true,
        hasNext: true,
        shuffle: false,
        repeat: 'off',
        muted: false,
        canRate: true,
        canRadio: true,
        radioActive: false,
        liked: false,
        title: 'Paranoid Android',
        artist: 'Radiohead',
        artworkUrl: null,
      }),
    ).toBe('Paranoid Android — Radiohead • BitChord');
  });

  it('builds fallback menu template cleanly', async () => {
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);
    const { buildTrayMenuTemplate, resolveTrayRpc } = h.trayModule;

    const template = buildTrayMenuTemplate(
      {
        hasTrack: true,
        playing: true,
        hasNext: true,
        shuffle: true,
        repeat: 'all',
        muted: false,
        canRate: true,
        canRadio: true,
        radioActive: false,
        liked: false,
        title: 'Simon & Garfunkel',
        artist: 'Bridge Over Troubled Water',
        artworkUrl: null,
      },
      { windowVisible: true, onAction: vi.fn(), onShow: vi.fn(), onHide: vi.fn(), onQuit: vi.fn() },
    );

    expect(template[0]).toMatchObject({
      label: 'Simon && Garfunkel — Bridge Over Troubled Water',
      enabled: false,
    });
    expect(template.find((item) => item.label === 'Minimize to Tray')).toBeDefined();
    expect(() => resolveTrayRpc({ id: 999, ok: true })).not.toThrow();
  });
});

describe('tray lifecycle, failure handling, and intentional hiding', () => {
  it('lets the Hyprland tray host position the native menu and ignores disabled menu actions', async () => {
    const win = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({ platform: 'linux', desktop: 'Hyprland:wlroots' });
    cleanups.push(h.restorePlatform);
    const update = await h.trayModule.setUpTray(() => win as unknown as Electron.BrowserWindow, vi.fn());
    const icon = h.trays[0]!;
    icon.emit('right-click');
    expect(h.popups).toHaveLength(0);
    const items = icon.setContextMenu.mock.calls[0]![0] as { label?: string; click(): void }[];
    const open = items.find(item => item.label === 'Open BitChord')!;
    items.find(item => item.label === 'Minimize to Tray')!.click();
    expect(win.hide).toHaveBeenCalledOnce();
    open.click();
    expect(win.focus).toHaveBeenCalledOnce();
    await update({ closeToTray: false });
    open.click();
    expect(win.focus).toHaveBeenCalledOnce();
  });

  it('disables closeToTray, reveals hidden/minimized main window, and lets close proceed when Tray creation throws', async () => {
    const mainWin = createFakeWindow({ visible: false, minimized: true });
    const h = await loadTrayHarness({
      trayThrows: () => new Error('Tray unavailable'),
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());

    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    expect(mainWin.restore).toHaveBeenCalledTimes(1);
    expect(mainWin.show).toHaveBeenCalledTimes(1);

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('disables tray, destroys popup, and reveals hidden main window when active popup loadFile rejects', async () => {
    const load1 = deferred<void>();
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({
      onCreatePopup: () => ({ loadFile: () => load1.promise }),
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    expect(h.trays).toHaveLength(1);
    expect(h.popups).toHaveLength(1);

    load1.reject(new Error('tray.html failed to load'));
    await flushMicrotasks();

    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    expect(h.trays[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(h.popups[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(mainWin.show).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it('ignores stale popup loadFile rejection after popup was replaced', async () => {
    const load1 = deferred<void>();
    const load2 = deferred<void>();
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      onCreatePopup: (idx) => ({ loadFile: () => (idx === 0 ? load1.promise : load2.promise) }),
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup1 = h.popups[0]!;
    // Simulate popup1 being externally destroyed and replaced via tray right-click.
    popup1._state.destroyed = true;
    h.trays[0]!.emit('right-click');
    expect(h.popups).toHaveLength(2);
    const popup2 = h.popups[1]!;

    // Stale rejection from popup1 must not disable tray or destroy popup2.
    load1.reject(new Error('stale load failure'));
    await flushMicrotasks();

    expect(h.trayModule.settingsNow().closeToTray).toBe(true);
    expect(h.trays[0]!.destroy).not.toHaveBeenCalled();
    expect(popup2.destroy).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('ignores stale popup did-finish-load after popup was replaced', async () => {
    const load1 = deferred<void>();
    const load2 = deferred<void>();
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      onCreatePopup: (idx) => ({ loadFile: () => (idx === 0 ? load1.promise : load2.promise) }),
    });
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup1 = h.popups[0]!;
    popup1._state.destroyed = true;
    h.trays[0]!.emit('right-click');
    const popup2 = h.popups[1]!;

    // Stale popup1 finishes loading after popup2 replaced it.
    popup1.webContents.emit('did-finish-load');
    expect(popup2.webContents.send).not.toHaveBeenCalled();

    // Playback updates before popup2 finishes loading must NOT push to popup2.
    h.trayModule.updateTrayPlayback({
      hasTrack: true,
      playing: true,
      hasNext: false,
      title: 'Karma Police',
      artist: 'Radiohead',
    });
    expect(popup2.webContents.send).not.toHaveBeenCalled();

    // Once popup2 finishes loading, it receives state.
    popup2.webContents.emit('did-finish-load');
    expect(popup2.webContents.send).toHaveBeenCalledWith(
      'bitchord-tray:state',
      expect.objectContaining({ title: 'Karma Police', playing: true }),
    );
  });

  it('ignores stale popup closed event after popup was replaced', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup1 = h.popups[0]!;
    popup1._state.destroyed = true;
    h.trays[0]!.emit('right-click');
    const popup2 = h.popups[1]!;
    popup2.webContents.emit('did-finish-load');
    popup2.webContents.send.mockClear();

    // Stale popup1 emits 'closed' after popup2 is active.
    popup1.emit('closed');

    h.trayModule.updateTrayPlayback({
      hasTrack: true,
      playing: true,
      hasNext: true,
      title: 'No Surprises',
      artist: 'Radiohead',
    });
    expect(popup2.webContents.send).toHaveBeenCalledWith(
      'bitchord-tray:state',
      expect.objectContaining({ title: 'No Surprises' }),
    );
  });

  it('ignores stale popup close event so old popup is not kept hidden forever', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup1 = h.popups[0]!;
    popup1._state.destroyed = true;
    h.trays[0]!.emit('right-click');

    const preventDefault = vi.fn();
    popup1.emit('close', { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('does not disable tray or reopen a hidden window when loadFile rejects during quit or onSessionEnd', async () => {
    const load1 = deferred<void>();
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({
      onCreatePopup: () => ({ loadFile: () => load1.promise }),
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    h.trayModule.onSessionEnd();
    expect(h.trayModule.isQuitting()).toBe(true);

    load1.reject(new Error('aborted during shutdown'));
    await flushMicrotasks();

    expect(h.trayModule.settingsNow().closeToTray).toBe(true);
    expect(mainWin.show).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('allows default close and does not hide window when closeToTray is false', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      storageData: { settings: { closeToTray: false } },
    });
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    expect(h.trays).toHaveLength(0);
    expect(h.trayModule.settingsNow().closeToTray).toBe(false);

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(mainWin.hide).not.toHaveBeenCalled();
  });

  it('falls back safely when Tray throws after toggling closeToTray on', async () => {
    let shouldThrow = false;
    const mainWin = createFakeWindow({ visible: false, minimized: true });
    const h = await loadTrayHarness({
      storageData: { settings: { closeToTray: false } },
      trayThrows: () => (shouldThrow ? new Error('Shell tray unsupported') : null),
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const update = await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    expect(h.trays).toHaveLength(0);

    shouldThrow = true;
    const next = await update({ closeToTray: true });
    expect(next.closeToTray).toBe(false);
    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    expect(mainWin.restore).toHaveBeenCalledTimes(1);
    expect(mainWin.show).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it('lets the window close if the native tray icon has disappeared', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const update = await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    h.trays[0]!.destroy();
    const preventDefault = vi.fn();
    h.trayModule.closeToTray(mainWin as unknown as Electron.BrowserWindow, { preventDefault } as unknown as Electron.Event);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(mainWin.hide).not.toHaveBeenCalled();
    expect(h.trays[0]!.destroy).toHaveBeenCalledOnce();
    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    await update({ closeToTray: true });
    expect(h.trays).toHaveLength(2);
  });

  it('restores a hidden window when refreshing a native tray icon fails', async () => {
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    h.trays[0]!.setToolTip.mockImplementationOnce(() => { throw new Error('icon lost'); });
    h.trayModule.updateTrayPlayback({ hasTrack: true, playing: true, title: 'Test' });
    expect(mainWin.show).toHaveBeenCalledOnce();
    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
  });

  it('keeps the player reachable if tray disable finishes after the window hides', async () => {
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    const update = await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    h.trays[0]!.destroy();
    await update({ closeToTray: false });
    expect(h.trays[0]!.destroy).toHaveBeenCalledOnce();
    expect(mainWin.isVisible()).toBe(true);
    expect(mainWin.focus).not.toHaveBeenCalled();
  });

  it('hides on close when tray is active, restores on tray click, and does not reopen on background playback updates', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      platform: 'linux',
      storageData: { trayHintShown: true },
    });
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    expect(h.trays).toHaveLength(1);

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mainWin.hide).toHaveBeenCalledTimes(1);
    expect(mainWin.isVisible()).toBe(false);

    // Background playback updates must not reopen the intentionally hidden window.
    h.trayModule.updateTrayPlayback({
      hasTrack: true,
      playing: true,
      hasNext: true,
      title: 'Everything In Its Right Place',
      artist: 'Radiohead',
    });
    expect(mainWin.show).not.toHaveBeenCalled();
    expect(mainWin.isVisible()).toBe(false);

    // Left-clicking the tray icon restores and focuses the window.
    h.trays[0]!.emit('click');
    expect(mainWin.show).toHaveBeenCalledTimes(1);
    expect(mainWin.focus).toHaveBeenCalledTimes(1);
    expect(mainWin.isVisible()).toBe(true);
  });

  it.each(['quit', 'disable'])('ignores delayed tray clicks after %s', async (action) => {
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    const update = await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const icon = h.trays[0]!;
    if (action === 'quit') h.appEmitter.emit('before-quit');
    else await update({ closeToTray: false });

    icon.emit('click');
    icon.emit('right-click');
    expect(h.popups).toHaveLength(1);
    expect(h.popups[0]!.show).not.toHaveBeenCalled();
    expect(mainWin.focus).not.toHaveBeenCalled();
  });

  it('sets quitting on before-quit, lets window close, and clears pending RPC timers', async () => {
    vi.useFakeTimers();
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness();
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup = h.popups[0]!;
    const getPlaylistsHandler = h.ipcHandlers.get('bitchord-tray:get-playlists');
    expect(getPlaylistsHandler).toBeTypeOf('function');

    const rpcPromise = getPlaylistsHandler!({ sender: popup.webContents }) as Promise<{ ok: boolean; error?: string }>;
    expect(vi.getTimerCount()).toBe(1);

    h.appEmitter.emit('before-quit');
    expect(h.trayModule.isQuitting()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const rpcResult = await rpcPromise;
    expect(rpcResult.ok).toBe(false);

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(mainWin.hide).not.toHaveBeenCalled();
  });

  it('does not display balloon if quitting becomes true or tray is destroyed while awaiting trayHintShown', async () => {
    const hintRead1 = deferred<Record<string, unknown>>();
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      platform: 'win32',
      storageGet: async (key: string) => {
        if (key === 'trayHintShown') return hintRead1.promise;
        return {};
      },
    });
    cleanups.push(h.restorePlatform);

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const tray = h.trays[0]!;

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    expect(preventDefault).toHaveBeenCalledTimes(1);

    // Quit while storage read is in flight.
    h.trayModule.onSessionEnd();
    hintRead1.resolve({ trayHintShown: false });
    await flushMicrotasks();

    expect(tray.displayBalloon).not.toHaveBeenCalled();
  });

  it('does not emit unhandled rejection if trayHintShown storage read rejects', async () => {
    const mainWin = createFakeWindow({ visible: true });
    const h = await loadTrayHarness({
      platform: 'win32',
      storageGet: async (key: string) => {
        if (key === 'trayHintShown') throw new Error('disk read failed');
        return {};
      },
    });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    cleanups.push(() => process.off('unhandledRejection', unhandled));

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());

    const preventDefault = vi.fn();
    h.trayModule.closeToTray(
      mainWin as unknown as Electron.BrowserWindow,
      { preventDefault } as unknown as Electron.Event,
    );
    await flushMicrotasks();
    await new Promise((r) => setTimeout(r, 10));

    expect(unhandled).not.toHaveBeenCalled();
    expect(h.trays[0]!.displayBalloon).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('disables tray and reveals hidden main window if active tray popup renderer crashes', async () => {
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup = h.popups[0]!;
    popup.webContents.emit('did-finish-load');
    popup.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });

    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    expect(popup.destroy).toHaveBeenCalledTimes(1);
    expect(h.trays[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(mainWin.show).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it('disables tray and reveals hidden main window on main-frame popup did-fail-load', async () => {
    const mainWin = createFakeWindow({ visible: false });
    const h = await loadTrayHarness({ platform: 'linux' });
    cleanups.push(h.restorePlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await h.trayModule.setUpTray(() => mainWin as unknown as Electron.BrowserWindow, vi.fn());
    const popup = h.popups[0]!;
    // Subframe or ERR_ABORTED (-3) must not disable the tray.
    popup.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'file:///tray.html', true);
    popup.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///sub', false);
    expect(h.trayModule.settingsNow().closeToTray).toBe(true);

    popup.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///tray.html', true);
    expect(h.trayModule.settingsNow().closeToTray).toBe(false);
    expect(popup.destroy).toHaveBeenCalledTimes(1);
    expect(mainWin.show).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });
});
