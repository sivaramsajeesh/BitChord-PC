// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '@/config';
import type { MigrationItemId, MigrationPreview, MigrationResult } from '@/desktop';

const { mockOpenExternal, mockDesktop } = vi.hoisted(() => {
  const openExternal = vi.fn();
  const desktop = {
    platform: 'win32',
    migration: undefined as NonNullable<typeof import('@/desktop').desktop>['migration'],
    openExternal: (...args: unknown[]) => openExternal(...args),
  };
  return { mockOpenExternal: openExternal, mockDesktop: desktop };
});

vi.mock('@/config', async (importOriginal) => {
  const { config } = await importOriginal<typeof import('@/config')>();
  return { config: { ...config, get desktop() { return true; } } };
});

vi.mock('@/desktop', () => ({
  desktop: mockDesktop,
}));

vi.mock('@/shell/softwareUpdate', () => ({
  useSoftwareUpdate: () => ({ currentVersion: '1.11.0' }),
}));

vi.mock('@/addons/store', () => ({
  ensureAddonsLoaded: vi.fn().mockResolvedValue(undefined),
  useAddons: (selector: (s: { sources: unknown[]; loaded: boolean }) => unknown) =>
    selector({ sources: [], loaded: true }),
}));

vi.mock('@/party/useParty', () => ({
  useParty: () => ({ code: null }),
}));

import { useLyricsSettings } from '@/lyrics/settings';
import SettingsPage from './SettingsPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mockOpenExternal.mockClear();
  mockDesktop.migration = undefined;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root.render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function search(value: string) {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Search settings"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('SettingsPage colophon', () => {
  it('renders BitChord Desktop with its version in the footer, and hides it during search', () => {
    act(renderSettings);

    const footer = host.querySelector('footer');
    expect(footer).not.toBeNull();
    expect(footer!.textContent).toContain('BitChord Desktop v1.11.0');
    expect(footer!.textContent).toContain('GitHub');
    expect(footer!.textContent).toContain('Developer');
    expect(footer!.textContent).toContain('Discord');
    expect(footer!.textContent).toContain('Website');
    expect(footer!.textContent).toContain('~YouTube Music & Listen Together Backend');

    const githubLink = Array.from(footer!.querySelectorAll('a')).find((a) => a.textContent === 'GitHub')!;
    act(() => githubLink.click());
    expect(mockOpenExternal).toHaveBeenCalledWith('https://github.com/TeamBitChord/BitChord-PC');

    const devLink = Array.from(footer!.querySelectorAll('a')).find((a) => a.textContent === 'Developer')!;
    act(() => devLink.click());
    expect(mockOpenExternal).toHaveBeenCalledWith('https://github.com/TeamBitChord/BitChord-PC/graphs/contributors');

    act(() => search('downloads'));
    expect(host.querySelector('footer')).toBeNull();
  });
});

describe('SettingsPage upstream import', () => {
  const heading = 'Import from Upstream BitChord';
  const preview = vi.fn<() => Promise<MigrationPreview>>();
  const copy = vi.fn<(ids: MigrationItemId[]) => Promise<MigrationResult>>();
  const boxes = () => Array.from(host.querySelectorAll<HTMLInputElement>('section input[type="checkbox"]'));
  const button = (text = 'Copy Selected') =>
    Array.from(host.querySelectorAll('button')).find((node) => node.textContent === text)!;

  const labels = { settings: 'App settings', 'desktop-prefs': 'Tray preferences', models: 'Audio models' };

  function listing(existing: MigrationItemId[] = []): MigrationPreview {
    return {
      available: true,
      sourceAppRoot: '/old', sourceUserData: '/old/user', targetAppRoot: '/new', targetUserData: '/new/user',
      items: (['settings', 'desktop-prefs', 'models'] as const).map((id) => ({
        id, label: labels[id], kind: id === 'models' ? 'directory' : 'file',
        sourcePath: '/old/' + id, destPath: '/new/' + id, existsInTarget: existing.includes(id),
        sizeBytes: 2048, fileCount: id === 'models' ? 3 : 1, selectedByDefault: id !== 'models',
      })),
      excluded: [{ label: 'Pairing keys', reason: 'Device specific' }],
    };
  }

  function outcome(partial = false): MigrationResult {
    const items: MigrationResult['items'] = [{
      id: 'settings', status: 'copied', sourcePath: '/old/settings', destPath: '/new/settings',
      copiedFiles: 1, skippedFiles: 0, failedFiles: 0, errors: [],
    }];
    if (partial) items.push({
      id: 'models', status: 'partial', sourcePath: '/old/models', destPath: '/new/models',
      copiedFiles: 1, skippedFiles: 1, failedFiles: 1, errors: ['model.bin denied'],
    });
    return {
      items,
      summary: {
        copied: 1, skippedExisting: 0, missing: 0, failed: 0, partial: partial ? 1 : 0,
        copiedFiles: partial ? 2 : 1, failedFiles: partial ? 1 : 0, skippedFiles: partial ? 1 : 0,
        errors: partial ? ['model.bin denied'] : [],
      },
    };
  }

  beforeEach(() => {
    preview.mockReset().mockResolvedValue(listing(['desktop-prefs']));
    copy.mockReset().mockResolvedValue(outcome());
    mockDesktop.migration = { preview, copy };
  });

  it('hides the importer without a bridge', async () => {
    mockDesktop.migration = undefined;
    await act(async () => renderSettings());
    expect(host.textContent).not.toContain(heading);
    expect(preview).not.toHaveBeenCalled();
  });

  it('does not contact the bridge in web mode', async () => {
    vi.spyOn(config, 'desktop', 'get').mockReturnValue(false);
    await act(async () => renderSettings());
    expect(host.textContent).not.toContain(heading);
    expect(preview).not.toHaveBeenCalled();
  });

  it('can retry an initial preview failure without automatically copying', async () => {
    preview.mockRejectedValueOnce(new Error('disconnected'));
    await act(async () => renderSettings());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('disconnected');
    await act(async () => button('Retry preview').click());
    expect(boxes()).toHaveLength(3);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  });

  it('hides an unavailable preview without copying', async () => {
    preview.mockResolvedValueOnce({ ...listing(), items: [], available: false });
    await act(async () => renderSettings());
    expect(host.textContent).not.toContain(heading);
    expect(copy).not.toHaveBeenCalled();
  });

  it('labels choices, skips existing files and permits missing models in an existing folder', async () => {
    preview.mockResolvedValue(listing(['desktop-prefs', 'models']));
    await act(async () => renderSettings());
    expect(host.textContent).toContain('Pairing keys');
    expect(host.textContent).toContain('3 files · 2.0 KB');
    expect(boxes().map((box) => box.checked)).toEqual([true, false, false]);
    expect(boxes().map((box) => box.disabled)).toEqual([false, true, false]);
    expect(boxes().map((box) => box.getAttribute('aria-label'))).toEqual(Object.values(labels));
    expect(host.textContent).toContain('Only missing files');
    expect(copy).not.toHaveBeenCalled();
    await act(async () => boxes()[0]!.click());
    expect(button().disabled).toBe(true);
    await act(async () => boxes()[2]!.click());
    copy.mockRejectedValueOnce(new Error('busy'));
    await act(async () => button().click());
    expect(copy).toHaveBeenCalledWith(['models']);
  });

  it('issues one copy for rapid clicks and clears completed selections after refreshing', async () => {
    let resolve!: (result: MigrationResult) => void;
    copy.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await act(async () => renderSettings());
    const submit = button();
    await act(async () => { submit.click(); submit.click(); });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith(['settings']);
    expect(boxes().every((box) => box.disabled)).toBe(true);
    preview.mockResolvedValueOnce(listing(['settings', 'desktop-prefs']));
    await act(async () => resolve(outcome()));
    expect(preview).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('1 copied');
    expect(boxes()[0]!.checked).toBe(false);
    expect(button().disabled).toBe(true);
  });

  it('reports partial file errors and retries only the incomplete selection', async () => {
    copy.mockResolvedValueOnce(outcome(true));
    await act(async () => renderSettings());
    await act(async () => boxes()[2]!.click());
    preview.mockResolvedValue(listing(['settings', 'desktop-prefs', 'models']));
    await act(async () => button().click());
    expect(host.textContent).toContain('1 partial');
    expect(host.textContent).toContain('model.bin denied');
    expect(host.textContent).toContain('1 copied, 1 skipped, 1 failed');
    await act(async () => button().click());
    expect(copy.mock.calls).toEqual([[['settings', 'models']], [['models']]]);
  });

  it('retries failed files without resubmitting skipped or missing items', async () => {
    preview.mockResolvedValueOnce(listing());
    const result = outcome();
    result.items = listing().items.map(({ id, sourcePath, destPath }) => ({
      id, sourcePath, destPath, copiedFiles: 0,
      status: id === 'settings' ? 'failed' : id === 'models' ? 'missing' : 'skipped-existing',
      failedFiles: id === 'settings' ? 1 : 0, skippedFiles: id === 'desktop-prefs' ? 1 : 0,
      errors: id === 'settings' ? ['settings unavailable'] : [],
    }));
    result.summary = {
      copied: 0, skippedExisting: 1, partial: 0, missing: 1, failed: 1,
      copiedFiles: 0, skippedFiles: 1, failedFiles: 1, errors: ['settings unavailable'],
    };
    copy.mockResolvedValueOnce(result);
    await act(async () => renderSettings());
    await act(async () => boxes()[2]!.click());
    await act(async () => button().click());
    const report = host.querySelector('[role="status"]')!.textContent;
    expect(report).toContain('settings unavailable');
    expect(report).toContain('Tray preferences: skipped (already exists)');
    expect(report).toContain('Audio models: missing');
    expect(boxes().map((box) => box.checked)).toEqual([true, false, false]);
    await act(async () => button().click());
    expect(copy).toHaveBeenLastCalledWith(['settings']);
  });

  it('keeps a copy error retryable and removes the error on success', async () => {
    copy.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => renderSettings());
    await act(async () => button().click());
    expect(host.textContent).toContain('disk full');
    expect(button().disabled).toBe(false);
    await act(async () => button().click());
    expect(copy).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain('disk full');
    expect(host.textContent).toContain('1 copied');
  });

  it('shows progress while refreshing and keeps the original labels when the preview changes', async () => {
    await act(async () => renderSettings());
    let finish!: (value: MigrationPreview) => void;
    preview.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => button().click());
    expect(host.textContent).toContain('Refreshing import preview');
    expect(host.textContent).toContain('App settings: copied');
    expect(button()).toBeUndefined();
    const next = listing();
    next.items = next.items.filter((item) => item.id !== 'settings');
    await act(async () => finish(next));
    expect(host.textContent).not.toContain('Refreshing import preview');
    expect(host.textContent).toContain('App settings: copied');
    expect(button().disabled).toBe(true);
  });

  it('keeps the result if the source disappears after copying', async () => {
    await act(async () => renderSettings());
    preview.mockResolvedValueOnce({ ...listing(), items: [], available: false });
    await act(async () => button().click());
    expect(host.textContent).toContain('1 copied');
    expect(boxes()).toHaveLength(0);
  });

  it('retries a failed refresh without repeating the successful copy', async () => {
    await act(async () => renderSettings());
    preview.mockRejectedValueOnce(new Error('preview offline'));
    await act(async () => button().click());
    expect(host.textContent).toContain('1 copied');
    expect(host.textContent).toContain('preview offline');
    await act(async () => button('Retry preview').click());
    expect(preview).toHaveBeenCalledTimes(3);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain('preview offline');
  });

  it('preserves opt-outs across a settings search', async () => {
    await act(async () => renderSettings());
    await act(async () => boxes()[0]!.click());
    await act(async () => search('downloads'));
    expect(host.textContent).not.toContain(heading);
    await act(async () => search(''));
    expect(button().disabled).toBe(true);
    expect(preview).toHaveBeenCalledTimes(1);
  });
});

describe('explicit settings import', () => {
  const copy = vi.fn();
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === name)!;
  const click = async (name: string) => act(async () => button(name).click());
  const offset = () => host.querySelector<HTMLInputElement>('input[aria-label="Lyrics offset"]')!;

  beforeEach(() => {
    useLyricsSettings.getState().hydrate({ offsetMs: 0, preferSyllables: false });
    copy.mockClear();
    mockDesktop.migration = {
      preview: async () => ({
        available: true, sourceAppRoot: '/old', sourceUserData: '/old/user',
        targetAppRoot: '/new', targetUserData: '/new/user', excluded: [],
        items: [{
          id: 'settings', label: 'App settings', kind: 'file', sourcePath: '/old/settings.json',
          destPath: '/new/settings.json', existsInTarget: true, selectedByDefault: false,
          fileCount: 1, sizeBytes: 100, preferences: { offsetMs: 700, preferSyllables: true },
        }],
      }),
      copy,
    };
  });

  afterEach(() => {
    useLyricsSettings.getState().hydrate({ offsetMs: 0, preferSyllables: false });
  });

  it('requires explicit selection, persists only checked fields and supports undo', async () => {
    await act(async () => renderSettings());
    expect(button('Copy Selected')).toBeUndefined();
    await click('Review settings');
    expect(offset().checked).toBe(false);
    expect(button('Import selected settings').disabled).toBe(true);
    expect(host.textContent).toContain('0 ms → 700 ms');
    await act(async () => offset().click());
    await click('Cancel');
    expect(useLyricsSettings.getState().offsetMs).toBe(0);
    await click('Review settings');
    expect(offset().checked).toBe(false);
    await act(async () => offset().click());
    await click('Import selected settings');
    expect(useLyricsSettings.getState()).toMatchObject({ offsetMs: 700, preferSyllables: false });
    expect(JSON.parse(localStorage.getItem('bitchord:lyrics')!).offsetMs).toBe(700);
    expect(copy).not.toHaveBeenCalled();
    await click('Undo import');
    expect(useLyricsSettings.getState().offsetMs).toBe(0);
    expect(JSON.parse(localStorage.getItem('bitchord:lyrics')!).offsetMs).toBe(0);
  });

  it('rolls back a partially applied selection on storage failure and allows retry', async () => {
    await act(async () => renderSettings());
    await click('Review settings');
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Syllable timing"]')!.click());
    await act(async () => offset().click());
    const save = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(localStorage, 'setItem')
      .mockImplementationOnce(save)
      .mockImplementationOnce(() => { throw new Error('Storage full'); });
    await click('Import selected settings');
    storage.mockRestore();
    expect(host.textContent).toContain('Previous values restored');
    expect(useLyricsSettings.getState()).toMatchObject({ offsetMs: 0, preferSyllables: false });
    expect(JSON.parse(localStorage.getItem('bitchord:lyrics')!)).toMatchObject({ offsetMs: 0, preferSyllables: false });
    await click('Import selected settings');
    expect(useLyricsSettings.getState()).toMatchObject({ offsetMs: 700, preferSyllables: true });
  });

  it('protects local edits made during review or after import', async () => {
    await act(async () => renderSettings());
    await click('Review settings');
    await act(async () => offset().click());
    useLyricsSettings.getState().setOffsetMs(200);
    await click('Import selected settings');
    expect(useLyricsSettings.getState().offsetMs).toBe(200);
    expect(host.textContent).toContain('changed');
    await click('Review settings');
    await act(async () => offset().click());
    await click('Import selected settings');
    useLyricsSettings.getState().setOffsetMs(300);
    await click('Undo import');
    expect(useLyricsSettings.getState().offsetMs).toBe(300);
    expect(copy).not.toHaveBeenCalled();
  });
});
