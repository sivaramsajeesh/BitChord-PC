import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { FileStorage } from './storage';

vi.mock('electron', () => ({ app: {} }));

it.each(['null', '42', '[]', '"oops"', '{'])('recovers from invalid settings root %s', async raw => {
  const dir = mkdtempSync(join(tmpdir(), 'bitchord-settings-'));
  try {
    const file = join(dir, 'settings.json');
    writeFileSync(file, raw);
    const store = new FileStorage(file);
    expect(await store.get('settings')).toEqual({});
    await store.set({ settings: { closeToTray: false } });
    store.flush();
    expect(await new FileStorage(file).get()).toEqual({ settings: { closeToTray: false } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
