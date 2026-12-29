/**
 * Build-time application identity, kept free of Electron so it can be unit
 * tested on its own. Upstream builds default to `'upstream'` and remain
 * identical; fork stability builds set `BITCHORD_APP_FLAVOR=stability` so they
 * coexist safely beside an upstream installation.
 */

export type AppFlavor = 'upstream' | 'stability';

export interface AppIdentity {
  flavor: AppFlavor;
  isFork: boolean;
  productName: string;
  appId: string;
  executableName: string;
  artifactPrefix: string;
  userDataName: string;
  appRootFolder: string;
  windowTitle: string;
  upstreamUserDataName: string;
  upstreamAppRootFolder: string;
}

const UPSTREAM_USER_DATA_NAME = 'BitChord';
const UPSTREAM_APP_ROOT_FOLDER = 'BitChord';

/**
 * Resolves the desktop app identity for [rawFlavor]. `undefined` defaults to
 * `'upstream'`; any explicit value other than `'upstream'` or `'stability'`
 * throws so a misconfigured build can never silently collide with upstream.
 */
export function resolveAppIdentity(rawFlavor?: string, dev = false): AppIdentity {
  const flavor = rawFlavor === undefined ? 'upstream' : rawFlavor;
  if (flavor === 'upstream') {
    return {
      flavor: 'upstream',
      isFork: false,
      productName: 'BitChord',
      appId: 'in.bitchord.desktop',
      executableName: 'bitchord',
      artifactPrefix: 'BitChord',
      userDataName: UPSTREAM_USER_DATA_NAME,
      appRootFolder: dev ? 'BitChord-Dev' : UPSTREAM_APP_ROOT_FOLDER,
      windowTitle: 'BitChord',
      upstreamUserDataName: UPSTREAM_USER_DATA_NAME,
      upstreamAppRootFolder: UPSTREAM_APP_ROOT_FOLDER,
    };
  }
  if (flavor === 'stability') {
    return {
      flavor: 'stability',
      isFork: true,
      productName: 'BitChord Stability',
      appId: 'io.github.sivaramsajeesh.bitchord-stability',
      executableName: 'bitchord-stability',
      artifactPrefix: 'BitChord-Stability',
      userDataName: dev ? 'BitChord Stability Dev' : 'BitChord Stability',
      appRootFolder: dev ? 'BitChord-Stability-Dev' : 'BitChord-Stability',
      windowTitle: 'BitChord Stability',
      upstreamUserDataName: UPSTREAM_USER_DATA_NAME,
      upstreamAppRootFolder: UPSTREAM_APP_ROOT_FOLDER,
    };
  }
  throw new Error(`Invalid BITCHORD_APP_FLAVOR: ${JSON.stringify(rawFlavor)} (expected "upstream" or "stability")`);
}

/** Resolves the identity baked into this build by `desktop/scripts/build.mjs`. */
export function currentAppIdentity(dev = false): AppIdentity {
  return resolveAppIdentity(typeof __APP_FLAVOR__ === 'string' ? __APP_FLAVOR__ : undefined, dev);
}
