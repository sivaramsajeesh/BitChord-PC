import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let musicPath = '/mock/Music';
let homePath = '/mock/home';
let missingMusic = false;
const originalArgv = [...process.argv];

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'music') {
        if (missingMusic) throw new Error('Music folder unavailable');
        return musicPath;
      }
      if (name === 'home') return homePath;
      return '/mock/userData';
    },
  },
}));

beforeEach(() => {
  musicPath = '/mock/Music';
  homePath = '/mock/home';
  missingMusic = false;
  process.argv = originalArgv.filter((arg) => arg !== '--dev');
  vi.unstubAllGlobals();
  vi.resetModules();
});

afterEach(() => {
  process.argv = [...originalArgv];
  vi.unstubAllGlobals();
});

describe('appPaths identity isolation', () => {
  it('uses BitChord and BitChord-Dev for upstream builds', async () => {
    let mod = await import('./appPaths');
    expect(mod.appRoot()).toBe(join(musicPath, 'BitChord'));

    process.argv.push('--dev');
    vi.resetModules();
    mod = await import('./appPaths');
    expect(mod.appRoot()).toBe(join(musicPath, 'BitChord-Dev'));
  });

  it('uses BitChord-Stability and BitChord-Stability-Dev for stability builds', async () => {
    vi.stubGlobal('__APP_FLAVOR__', 'stability');
    let mod = await import('./appPaths');
    expect(mod.appRoot()).toBe(join(musicPath, 'BitChord-Stability'));
    expect(mod.appRootFor('BitChord')).toBe(join(musicPath, 'BitChord'));

    process.argv.push('--dev');
    vi.resetModules();
    mod = await import('./appPaths');
    expect(mod.appRoot()).toBe(join(musicPath, 'BitChord-Stability-Dev'));
  });

  it('falls back to home/Music when Electron cannot resolve music path', async () => {
    missingMusic = true;
    vi.stubGlobal('__APP_FLAVOR__', 'stability');
    const mod = await import('./appPaths');
    expect(mod.musicDir()).toBe(join(homePath, 'Music'));
    expect(mod.appRoot()).toBe(join(homePath, 'Music', 'BitChord-Stability'));
    expect(mod.appRootFor('BitChord')).toBe(join(homePath, 'Music', 'BitChord'));
  });
});
