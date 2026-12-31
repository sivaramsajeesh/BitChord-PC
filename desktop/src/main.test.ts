import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWebContents extends EventEmitter {
  id = 1;
  send = vi.fn();
  reload = vi.fn();
  setWindowOpenHandler = vi.fn();
  openDevTools = vi.fn();
  setBackgroundThrottling = vi.fn();
}

class FakeBrowserWindow extends EventEmitter {
  webContents: FakeWebContents;
  destroyed = false;
  minimized = false;
  maximized = false;
  fullScreen = false;
  visible = false;
  loadURL = vi.fn<() => Promise<void>>();
  show = vi.fn(() => {
    this.visible = true;
  });
  focus = vi.fn();
  restore = vi.fn(() => {
    this.minimized = false;
  });
  minimize = vi.fn(() => {
    this.minimized = true;
  });
  maximize = vi.fn(() => {
    this.maximized = true;
  });
  unmaximize = vi.fn(() => {
    this.maximized = false;
  });
  close = vi.fn();
  setFullScreen = vi.fn((on: boolean) => {
    this.fullScreen = on;
  });
  setWindowButtonVisibility = vi.fn();
  isDestroyed = () => this.destroyed;
  isMinimized = () => this.minimized;
  isMaximized = () => this.maximized;
  isFullScreen = () => this.fullScreen;
  isVisible = () => this.visible;
  options: Record<string, unknown>;

  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents();
    this.webContents.id = nextWindowId++;
    this.loadURL.mockResolvedValue(undefined);
    createdWindows.push(this);
  }
}

let nextWindowId = 1;
let createdWindows: FakeBrowserWindow[] = [];
let singleInstanceLock = true;
let quitting = false;
let resolveWhenReady: (() => void) | null = null;
let readyPromise: Promise<void>;

const appEvents = new EventEmitter();
const appMock = {
  userAgentFallback: '',
  commandLine: { appendSwitch: vi.fn() },
  setName: vi.fn(),
  setPath: vi.fn(),
  getPath: vi.fn((name: string) => `/tmp/bitchord-${name}`),
  getVersion: vi.fn(() => '1.12.0'),
  requestSingleInstanceLock: vi.fn(() => singleInstanceLock),
  whenReady: vi.fn(() => readyPromise),
  quit: vi.fn(() => {
    // Electron emits before-quit asynchronously; tests can emit it explicitly.
  }),
  on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
    appEvents.on(event, listener);
    return appMock;
  }),
  removeListener: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
    appEvents.removeListener(event, listener);
    return appMock;
  }),
};

const dialogMock = {
  showErrorBox: vi.fn(),
};

const ipcMainMock = {
  handle: vi.fn(),
  on: vi.fn(),
};

const protocolMock = {
  registerSchemesAsPrivileged: vi.fn(),
  handle: vi.fn(),
};

const trayMock = {
  attachTrayWindow: vi.fn(),
  closeToTray: vi.fn(),
  flushDesktopSettings: vi.fn(),
  isQuitting: vi.fn(() => quitting),
  onSessionEnd: vi.fn(),
  resolveTrayRpc: vi.fn(),
  settingsNow: vi.fn(() => ({
    closeToTray: true,
    bitPerfectAudio: false,
    bitPerfectDeviceId: null,
    bitPerfectAutoExternalOnly: true,
  })),
  setUpTray: vi.fn(async () => vi.fn(async () => trayMock.settingsNow())),
  updateTrayPlayback: vi.fn(),
};

const discordMock = {
  AVAILABLE: false,
  onDiscordState: vi.fn(),
  discordState: vi.fn(async () => ({})),
  connectFromTab: vi.fn(async () => {}),
  allPagesClosed: vi.fn(),
};

const browserWindowsMock = vi.fn(() => [] as { id: number }[]);
const closeBrowserWindowMock = vi.fn();
const ensureAppFoldersMock = vi.fn(() => '/tmp/bitchord-root');

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: FakeBrowserWindow,
  dialog: dialogMock,
  ipcMain: ipcMainMock,
  net: { fetch: vi.fn() },
  protocol: protocolMock,
  session: { defaultSession: {} },
}));

vi.mock('./browserShim', () => ({
  chromeUserAgent: () => 'Chrome/120',
  EXTENSION_ORIGIN: 'chrome-extension://test',
  extensionStorage: () => ({ onChanged: vi.fn(), flush: vi.fn() }),
  setTabsHost: vi.fn(),
}));

vi.mock('./addons', () => ({
  handleAddonRequest: vi.fn(),
  isAddonRequest: () => false,
  mediaScheme: { scheme: 'bitchord-media', privileges: {} },
  serveAddonMedia: vi.fn(),
}));

vi.mock('../../extension/lib/discord', () => discordMock);
vi.mock('../../extension/lib/dispatch', () => ({
  createCookieWatcher: () => vi.fn(),
  createDispatcher: () => vi.fn(async () => ({})),
}));
vi.mock('../../extension/lib/lyricHosts', () => ({ LYRIC_ORIGINS: [] }));
vi.mock('../../extension/lib/rules', () => ({ installRules: vi.fn(async () => {}) }));
vi.mock('./dnr', () => ({ installEngine: vi.fn() }));
vi.mock('./memory', () => ({ releaseMemoryWhileHidden: vi.fn() }));
vi.mock('./tray', () => trayMock);
vi.mock('./thumbar', () => ({
  setUpThumbar: () => ({ attach: vi.fn(), update: vi.fn(), apply: vi.fn(), dispose: vi.fn() }),
}));
vi.mock('./appPaths', () => ({
  appRootFor: (name: string) => `/tmp/${name}`,
  ensureAppFolders: ensureAppFoldersMock,
}));
vi.mock('./appIdentity', () => ({
  currentAppIdentity: () => ({
    isFork: false,
    productName: 'BitChord',
    windowTitle: 'BitChord',
    userDataName: 'BitChord',
    appRootFolder: 'BitChord',
    upstreamUserDataName: 'BitChord',
    upstreamAppRootFolder: 'BitChord',
  }),
}));
vi.mock('./migration', () => ({
  previewMigration: vi.fn(),
  runMigration: vi.fn(),
}));
vi.mock('./deviceInfo', () => ({ detectDesktopLogHeading: () => 'Linux' }));
vi.mock('./downloads', () => ({
  deleteDownload: vi.fn(),
  downloadExists: vi.fn(),
  findAnimatedArt: vi.fn(),
  handleLocalAudioRequest: vi.fn(),
  handleLocalThumbRequest: vi.fn(),
  listDownloads: vi.fn(),
  readDownloadCover: vi.fn(),
  readLyrics: vi.fn(),
  revealDownload: vi.fn(),
  saveAnimatedArt: vi.fn(),
  saveDownload: vi.fn(),
  saveLyrics: vi.fn(),
}));
vi.mock('./configStore', () => ({ configFlush: vi.fn(), configGet: vi.fn(), configSet: vi.fn() }));
vi.mock('./playbackStore', () => ({
  playbackFlush: vi.fn(),
  playbackGet: vi.fn(),
  playbackSaveNow: vi.fn(),
  playbackSet: vi.fn(),
}));
vi.mock('./signOut', () => ({ forgetSession: vi.fn(), signOutOf: () => null }));
vi.mock('./windows', () => ({
  browserWindows: browserWindowsMock,
  closeBrowserWindow: closeBrowserWindowMock,
  openBrowserWindow: vi.fn(() => ({ webContents: { id: 99 } })),
  openExternally: vi.fn(),
  opensInApp: () => false,
}));
vi.mock('./exclusiveAudio', () => ({
  disposeExclusiveSync: vi.fn(),
  getExclusiveCapabilities: vi.fn(),
  getExclusivePlaybackState: vi.fn(),
  isExclusiveSupported: vi.fn(() => false),
  listExclusiveDevices: vi.fn(() => []),
  onExclusiveState: vi.fn(),
  pauseExclusivePlayback: vi.fn(),
  resumeExclusivePlayback: vi.fn(),
  seekExclusivePlayback: vi.fn(),
  startExclusivePlayback: vi.fn(),
  stopExclusivePlayback: vi.fn(),
}));
vi.mock('./connect/ipc', () => ({ serveConnect: vi.fn() }));
vi.mock('./updates', () => ({ serveUpdates: vi.fn() }));
vi.mock('./models', () => ({
  handleModelRequest: vi.fn(),
  MODEL_SCHEME: 'bitchord-model',
  serveModels: vi.fn(),
}));
vi.mock('./scrobble', () => ({ serveScrobbling: vi.fn() }));

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

async function bootMain(options?: { lock?: boolean }): Promise<void> {
  singleInstanceLock = options?.lock ?? true;
  quitting = false;
  vi.stubGlobal('__BRIDGE_VERSION__', '1.0.0');
  vi.stubGlobal('browser', { cookies: { onChanged: { addListener: vi.fn() } } });
  await import('./main');
  resolveWhenReady?.();
  await flushMicrotasks(12);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  createdWindows = [];
  nextWindowId = 1;
  singleInstanceLock = true;
  quitting = false;
  appEvents.removeAllListeners();
  readyPromise = new Promise<void>((resolve) => {
    resolveWhenReady = resolve;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('main startup and renderer lifecycle', () => {
  it('shows the main window once on normal ready-to-show launch', async () => {
    await bootMain();
    expect(createdWindows).toHaveLength(1);
    const win = createdWindows[0]!;
    expect(win.options.show).toBe(false);
    expect(win.show).not.toHaveBeenCalled();

    win.webContents.emit('did-finish-load');
    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
  });

  it('reveals the window via bounded fallback when did-finish-load succeeds without ready-to-show', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    expect(win.show).not.toHaveBeenCalled();

    win.webContents.emit('did-finish-load');
    expect(win.show).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
  });

  it('does not prematurely show a blank window before load finishes', async () => {
    let resolveLoad!: () => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show') {
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((resolve) => {
            resolveLoad = resolve;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();
    const win = createdWindows[0]!;

    await vi.advanceTimersByTimeAsync(30_000);
    expect(win.show).not.toHaveBeenCalled();

    resolveLoad();
    await flushMicrotasks();
    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalledTimes(1);
  });

  it('reports startup error and quits on non-ERR_ABORTED loadURL rejection', async () => {
    let rejectLoad!: (err: unknown) => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show') {
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((_, reject) => {
            rejectLoad = reject;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();

    rejectLoad(Object.assign(new Error('ERR_FAILED'), { code: 'ERR_FAILED' }));
    await flushMicrotasks();

    expect(dialogMock.showErrorBox).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox).toHaveBeenCalledWith('BitChord could not start', 'ERR_FAILED');
    expect(appMock.quit).toHaveBeenCalledTimes(1);
  });

  it('ignores expected ERR_ABORTED loadURL rejection without showing error box', async () => {
    let rejectLoad!: (err: unknown) => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show') {
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((_, reject) => {
            rejectLoad = reject;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();

    rejectLoad(Object.assign(new Error('Aborted'), { code: 'ERR_ABORTED' }));
    await flushMicrotasks();

    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
    expect(appMock.quit).not.toHaveBeenCalled();
  });

  it('handles render-process-gone before first display with actionable error and no reload loop', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    expect(win.show).not.toHaveBeenCalled();

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    await flushMicrotasks();

    expect(dialogMock.showErrorBox).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox.mock.calls[0]?.[1]).toMatch(/crashed/i);
    expect(appMock.quit).toHaveBeenCalledTimes(1);
    expect(createdWindows).toHaveLength(1);
    expect(win.loadURL).toHaveBeenCalledTimes(1);
  });

  it('ignores stale callbacks after the main window has been replaced', async () => {
    let rejectFirstLoad!: (err: unknown) => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    let firstWindowSeen = false;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show' && !firstWindowSeen) {
        firstWindowSeen = true;
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((_, reject) => {
            rejectFirstLoad = reject;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();
    const first = createdWindows[0]!;

    // Simulate mainWindow being destroyed (not yet nulled) and replaced via activate.
    first.destroyed = true;
    appEvents.emit('activate');
    expect(createdWindows).toHaveLength(2);
    const second = createdWindows[1]!;

    // Stale events from first window must not affect the second or show errors.
    first.emit('ready-to-show');
    expect(first.show).not.toHaveBeenCalled();

    first.emit('maximize');
    first.emit('enter-full-screen');
    expect(second.webContents.send).not.toHaveBeenCalled();

    rejectFirstLoad(Object.assign(new Error('stale load failure'), { code: 'ERR_FAILED' }));
    await flushMicrotasks();
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();

    // Stale closed event must not clear active second window or call allPagesClosed.
    first.emit('closed');
    expect(discordMock.allPagesClosed).not.toHaveBeenCalled();

    // Second window should still be active and receive activate without creating a 3rd window.
    appEvents.emit('activate');
    expect(createdWindows).toHaveLength(2);
    expect(second.show).toHaveBeenCalledTimes(1);
  });

  it('deduplicates multiple startup failure signals into a single error box', async () => {
    let rejectLoad!: (err: unknown) => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show') {
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((_, reject) => {
            rejectLoad = reject;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();
    const win = createdWindows[0]!;

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    win.webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'app://bitchord/', true);
    rejectLoad(Object.assign(new Error('ERR_NAME_NOT_RESOLVED'), { code: 'ERR_NAME_NOT_RESOLVED' }));
    await flushMicrotasks();

    expect(dialogMock.showErrorBox).toHaveBeenCalledTimes(1);
    expect(appMock.quit).toHaveBeenCalledTimes(1);
  });

  it('exits immediately without initializing app or creating a window when single-instance lock fails', async () => {
    await bootMain({ lock: false });

    expect(appMock.quit).toHaveBeenCalledTimes(1);
    expect(ensureAppFoldersMock).not.toHaveBeenCalled();
    expect(trayMock.setUpTray).not.toHaveBeenCalled();
    expect(createdWindows).toHaveLength(0);
  });

  it('recreates the main window when showMainWindow is called on a destroyed window', async () => {
    await bootMain();
    const first = createdWindows[0]!;
    first.destroyed = true;

    appEvents.emit('second-instance');
    expect(createdWindows).toHaveLength(2);
    expect(first.show).not.toHaveBeenCalled();
  });

  it('stops startup if shutdown begins while desktop settings are loading', async () => {
    trayMock.setUpTray.mockImplementationOnce(async () => {
      appEvents.emit('before-quit');
      return vi.fn(async () => trayMock.settingsNow());
    });
    await bootMain();
    expect(trayMock.setUpTray).toHaveBeenCalledOnce();
    expect(createdWindows).toHaveLength(0);
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
  });

  it('suppresses fallback reveal and recovery dialogs during shutdown', async () => {
    let rejectLoad!: (err: unknown) => void;
    const origOnce = FakeBrowserWindow.prototype.once;
    const spy = vi.spyOn(FakeBrowserWindow.prototype, 'once').mockImplementation(function (this: FakeBrowserWindow, event, listener) {
      if (event === 'ready-to-show') {
        this.loadURL.mockReturnValueOnce(
          new Promise<void>((_, reject) => {
            rejectLoad = reject;
          }),
        );
      }
      return origOnce.call(this, event, listener);
    });

    await bootMain();
    spy.mockRestore();
    const win = createdWindows[0]!;

    win.webContents.emit('did-finish-load');
    quitting = true;
    appEvents.emit('before-quit');

    await vi.advanceTimersByTimeAsync(10_000);
    expect(win.show).not.toHaveBeenCalled();

    win.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 0 });
    rejectLoad(Object.assign(new Error('ERR_FAILED'), { code: 'ERR_FAILED' }));
    await flushMicrotasks();

    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
  });

  it('reloads once on post-display render-process-gone and fails with one error box on repeat crash', async () => {
    await bootMain();
    const win = createdWindows[0]!;

    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalledTimes(1);

    // First unexpected post-display crash triggers one bounded reload without error box or quit.
    win.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 137 });
    await flushMicrotasks();
    expect(win.webContents.reload).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
    expect(appMock.quit).not.toHaveBeenCalled();

    // Repeat crash after the single reload reports one actionable error and quits (no reload loop).
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    win.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 2 });
    await flushMicrotasks();
    expect(win.webContents.reload).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox).toHaveBeenCalledTimes(1);
    expect(dialogMock.showErrorBox.mock.calls[0]?.[1]).toMatch(/crashed/i);
    expect(appMock.quit).toHaveBeenCalledTimes(1);
  });

  it('reports a failed recovery navigation exactly once without reloading again', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    win.emit('ready-to-show');
    const page = win.webContents;
    page.emit('did-finish-load');
    page.emit('render-process-gone', {}, { reason: 'crashed' });
    page.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true);
    page.emit('did-fail-load', {}, -2, 'ERR_FAILED', '', false);
    expect(appMock.quit).not.toHaveBeenCalled();
    page.emit('did-fail-load', {}, -2, 'ERR_FAILED', '', true);
    page.emit('did-fail-load', {}, -2, 'ERR_FAILED', '', true);
    expect(page.reload).toHaveBeenCalledOnce();
    expect(dialogMock.showErrorBox).toHaveBeenCalledOnce();
    expect(appMock.quit).toHaveBeenCalledOnce();
  });

  it('bounds an aborted recovery that never completes or reports a terminal failure', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    win.emit('ready-to-show');
    win.webContents.emit('render-process-gone', {}, { reason: 'killed' });
    win.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(appMock.quit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(dialogMock.showErrorBox.mock.calls[0]?.[1]).toMatch(/timed out/i);
    expect(appMock.quit).toHaveBeenCalledOnce();
    expect(win.webContents.reload).toHaveBeenCalledOnce();
  });

  it('cancels the recovery deadline when the window closes', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    win.emit('ready-to-show');
    win.webContents.emit('render-process-gone', {}, { reason: 'killed' });
    win.emit('closed');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
  });

  it('handles a synchronous renderer reload failure', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    win.emit('ready-to-show');
    win.webContents.reload.mockImplementationOnce(() => { throw new Error('Reload failed'); });
    win.webContents.emit('render-process-gone', {}, { reason: 'killed' });
    expect(dialogMock.showErrorBox).toHaveBeenCalledOnce();
    expect(appMock.quit).toHaveBeenCalledOnce();
  });

  it('stops handling navigation failures as recovery errors after reload succeeds', async () => {
    await bootMain();
    const win = createdWindows[0]!;
    win.emit('ready-to-show');
    win.webContents.emit('did-finish-load');
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    win.webContents.emit('did-finish-load');
    win.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', '', true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(appMock.quit).not.toHaveBeenCalled();
  });

  it('ignores clean-exit render-process-gone after the window is visible', async () => {
    await bootMain();
    const win = createdWindows[0]!;

    win.emit('ready-to-show');
    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
    await flushMicrotasks();

    expect(win.webContents.reload).not.toHaveBeenCalled();
    expect(dialogMock.showErrorBox).not.toHaveBeenCalled();
    expect(appMock.quit).not.toHaveBeenCalled();
  });
});
