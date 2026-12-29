import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentAppIdentity, resolveAppIdentity } from './appIdentity';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('appIdentity', () => {
  it('defaults to upstream identity when flavor is undefined', () => {
    expect(resolveAppIdentity()).toEqual({
      flavor: 'upstream',
      isFork: false,
      productName: 'BitChord',
      appId: 'in.bitchord.desktop',
      executableName: 'bitchord',
      artifactPrefix: 'BitChord',
      userDataName: 'BitChord',
      appRootFolder: 'BitChord',
      windowTitle: 'BitChord',
      upstreamUserDataName: 'BitChord',
      upstreamAppRootFolder: 'BitChord',
    });
    expect(resolveAppIdentity(undefined, true)).toMatchObject({
      flavor: 'upstream',
      isFork: false,
      userDataName: 'BitChord',
      appRootFolder: 'BitChord-Dev',
    });
  });

  it('resolves isolated stability fork identity for packaged and dev runs', () => {
    expect(resolveAppIdentity('stability', false)).toEqual({
      flavor: 'stability',
      isFork: true,
      productName: 'BitChord Stability',
      appId: 'io.github.sivaramsajeesh.bitchord-stability',
      executableName: 'bitchord-stability',
      artifactPrefix: 'BitChord-Stability',
      userDataName: 'BitChord Stability',
      appRootFolder: 'BitChord-Stability',
      windowTitle: 'BitChord Stability',
      upstreamUserDataName: 'BitChord',
      upstreamAppRootFolder: 'BitChord',
    });
    expect(resolveAppIdentity('stability', true)).toMatchObject({
      flavor: 'stability',
      isFork: true,
      userDataName: 'BitChord Stability Dev',
      appRootFolder: 'BitChord-Stability-Dev',
    });
  });

  it('throws on any invalid explicit flavor', () => {
    for (const bad of ['', '   ', 'nightly', 'STABILITY', 'fork']) {
      expect(() => resolveAppIdentity(bad)).toThrow(/BITCHORD_APP_FLAVOR/);
    }
  });

  it('reads __APP_FLAVOR__ safely when global is absent or defined', () => {
    expect(currentAppIdentity().flavor).toBe('upstream');
    vi.stubGlobal('__APP_FLAVOR__', 'stability');
    expect(currentAppIdentity()).toMatchObject({
      flavor: 'stability',
      isFork: true,
      appRootFolder: 'BitChord-Stability',
      userDataName: 'BitChord Stability',
    });
    expect(currentAppIdentity(true)).toMatchObject({
      flavor: 'stability',
      appRootFolder: 'BitChord-Stability-Dev',
      userDataName: 'BitChord Stability Dev',
    });
  });
});
