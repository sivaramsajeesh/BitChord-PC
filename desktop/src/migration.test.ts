import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MIGRATION_EXCLUDED,
  previewMigration,
  runMigration,
  type MigrationItemId,
  type MigrationPaths,
} from './migration';

let root = '';
let paths: MigrationPaths;

function writeFile(file: string, content: string | Buffer): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, content);
}

function setMtime(file: string, epochMs: number): void {
  const sec = epochMs / 1000;
  utimesSync(file, sec, sec);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bitchord-migration-test-'));
  paths = {
    sourceAppRoot: join(root, 'upstream-music', 'BitChord'),
    sourceUserData: join(root, 'upstream-userdata', 'BitChord'),
    targetAppRoot: join(root, 'fork-music', 'BitChord-Stability'),
    targetUserData: join(root, 'fork-userdata', 'BitChord Stability'),
  };
});

afterEach(() => {
  if (root) {
    // Ensure chmodded files can always be removed.
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      const modelsDir = join(paths.sourceUserData, 'models');
      try {
        if (existsSync(modelsDir)) chmodSync(modelsDir, 0o700);
      } catch {
        // Ignore cleanup helper errors.
      }
      rmSync(root, { recursive: true, force: true });
    }
  }
});

describe('previewMigration', () => {
  it('returns available: false when no allowlisted source items exist', () => {
    const preview = previewMigration(paths);
    expect(preview.available).toBe(false);
    expect(preview.items).toEqual([]);
    expect(preview.excluded).toBe(MIGRATION_EXCLUDED);
    expect(preview.excluded.length).toBeGreaterThanOrEqual(8);
  });

  it('returns available: false when source and target directories are identical', () => {
    writeFile(join(paths.sourceAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'dark' }));
    const selfPaths: MigrationPaths = {
      sourceAppRoot: paths.sourceAppRoot,
      sourceUserData: paths.sourceUserData,
      targetAppRoot: paths.sourceAppRoot,
      targetUserData: paths.sourceUserData,
    };
    const preview = previewMigration(selfPaths);
    expect(preview.available).toBe(false);
    expect(preview.items).toEqual([]);
  });

  it('picks newest parseable settings.json, ignoring newer corrupt or non-object files', () => {
    const primary = join(paths.sourceAppRoot, 'config', 'settings.json');
    const fallback = join(paths.sourceUserData, 'config', 'settings.json');
    writeFile(primary, '{corrupt json');
    writeFile(fallback, JSON.stringify({ theme: 'oled', volume: 0.7 }));
    setMtime(fallback, 1_700_000_000_000);
    setMtime(primary, 1_800_000_000_000);

    const preview = previewMigration(paths);
    expect(preview.available).toBe(true);
    const settings = preview.items.find((item) => item.id === 'settings');
    expect(settings).toMatchObject({
      id: 'settings',
      kind: 'file',
      sourcePath: fallback,
      destPath: join(paths.targetAppRoot, 'config', 'settings.json'),
      existsInTarget: false,
      fileCount: 1,
      selectedByDefault: false,
    });
    expect(settings?.sizeBytes).toBeGreaterThan(0);

    // Array JSON must also be ignored even when newer.
    writeFile(primary, '[1, 2, 3]');
    setMtime(primary, 1_900_000_000_000);
    expect(previewMigration(paths).items.find((item) => item.id === 'settings')?.sourcePath).toBe(fallback);
  });

  it('reports sanitized desktop-prefs, models count/bytes, existsInTarget, and excluded list', () => {
    writeFile(
      join(paths.sourceUserData, 'bitchord-desktop.json'),
      JSON.stringify({
        settings: {
          closeToTray: false,
          bitPerfectAudio: true,
          bitPerfectDeviceId: 'dac-1',
          bitPerfectAutoExternalOnly: false,
          secretToken: 'should-not-leak',
        },
        trayHintShown: true,
        unknownKey: 'drop-me',
      }),
    );
    writeFile(join(paths.sourceUserData, 'models', 'a.onnx'), Buffer.alloc(120, 1));
    writeFile(join(paths.sourceUserData, 'models', 'sub', 'b.onnx'), Buffer.alloc(80, 2));
    writeFile(join(paths.targetUserData, 'bitchord-desktop.json'), JSON.stringify({ existing: true }));

    const preview = previewMigration(paths);
    expect(preview.available).toBe(true);

    const prefs = preview.items.find((item) => item.id === 'desktop-prefs');
    expect(prefs).toMatchObject({
      kind: 'file',
      existsInTarget: true,
      selectedByDefault: true,
      fileCount: 1,
    });
    const expectedSanitizedBytes = Buffer.byteLength(
      JSON.stringify(
        {
          settings: {
            closeToTray: false,
            bitPerfectAudio: true,
            bitPerfectDeviceId: 'dac-1',
            bitPerfectAutoExternalOnly: false,
          },
          trayHintShown: true,
        },
        null,
        2,
      ),
    );
    expect(prefs?.sizeBytes).toBe(expectedSanitizedBytes);

    const models = preview.items.find((item) => item.id === 'models');
    expect(models).toMatchObject({
      kind: 'directory',
      existsInTarget: false,
      selectedByDefault: false,
      fileCount: 2,
      sizeBytes: 200,
    });

    const excludedLabels = preview.excluded.map((e) => e.label).join(' ');
    for (const token of [
      'cookies',
      'bitchord-extension.json',
      'bitchord-addons.json',
      'bitchord-connect.json',
      'bitchord-scrobbling.json',
      'playback.json',
      'updates/',
      'songs/',
    ]) {
      expect(excludedLabels.toLowerCase()).toContain(token.toLowerCase());
    }
  });

  it('excludes symlinks when counting models in preview', () => {
    const outside = join(root, 'outside.bin');
    writeFile(outside, Buffer.alloc(500, 9));
    writeFile(join(paths.sourceUserData, 'models', 'real.onnx'), Buffer.alloc(50, 1));
    symlinkSync(outside, join(paths.sourceUserData, 'models', 'evil.onnx'));

    const preview = previewMigration(paths);
    const models = preview.items.find((item) => item.id === 'models');
    expect(models?.fileCount).toBe(1);
    expect(models?.sizeBytes).toBe(50);
  });

  it('omits an existing empty models directory and empty nested subdirectories', () => {
    mkdirSync(join(paths.sourceUserData, 'models', 'nested-empty'), { recursive: true });

    const onlyEmpty = previewMigration(paths);
    expect(onlyEmpty.available).toBe(false);
    expect(onlyEmpty.items).toEqual([]);

    writeFile(join(paths.sourceAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'dark' }));
    const withSettings = previewMigration(paths);
    expect(withSettings.available).toBe(true);
    expect(withSettings.items.map((item) => item.id)).toEqual(['settings']);
  });
});

describe('runMigration', () => {
  it('copies only selected items, preserves sources byte-for-byte, and strips unknown/secret keys from desktop-prefs', () => {
    const settingsRaw = '{\n  "theme": "oled",\n  "automix": true\n}\n';
    const settingsSrc = join(paths.sourceAppRoot, 'config', 'settings.json');
    const prefsSrc = join(paths.sourceUserData, 'bitchord-desktop.json');
    const prefsRaw = JSON.stringify({
      settings: {
        closeToTray: false,
        bitPerfectAudio: true,
        bitPerfectDeviceId: null,
        bitPerfectAutoExternalOnly: true,
        accessToken: 'TOP_SECRET',
      },
      trayHintShown: true,
      discordToken: 'DISCORD_SECRET',
    });
    const modelSrc = join(paths.sourceUserData, 'models', 'vocals.onnx');

    writeFile(settingsSrc, settingsRaw);
    writeFile(prefsSrc, prefsRaw);
    writeFile(modelSrc, Buffer.from([1, 2, 3, 4]));

    const result = runMigration(paths, ['settings', 'desktop-prefs']);

    expect(result.summary).toMatchObject({
      copied: 2,
      skippedExisting: 0,
      missing: 0,
      partial: 0,
      failed: 0,
      copiedFiles: 2,
      skippedFiles: 0,
      failedFiles: 0,
      errors: [],
    });

    // Originals untouched byte-for-byte.
    expect(readFileSync(settingsSrc, 'utf8')).toBe(settingsRaw);
    expect(readFileSync(prefsSrc, 'utf8')).toBe(prefsRaw);
    expect(existsSync(modelSrc)).toBe(true);

    // Selected destinations copied.
    const settingsDest = join(paths.targetAppRoot, 'config', 'settings.json');
    expect(readFileSync(settingsDest, 'utf8')).toBe(settingsRaw);

    const prefsDest = join(paths.targetUserData, 'bitchord-desktop.json');
    const copiedPrefs = JSON.parse(readFileSync(prefsDest, 'utf8')) as Record<string, unknown>;
    expect(copiedPrefs).toEqual({
      settings: {
        closeToTray: false,
        bitPerfectAudio: true,
        bitPerfectDeviceId: null,
        bitPerfectAutoExternalOnly: true,
      },
      trayHintShown: true,
    });
    expect(readFileSync(prefsDest, 'utf8')).not.toContain('SECRET');

    // Unselected item was NOT copied.
    expect(existsSync(join(paths.targetUserData, 'models', 'vocals.onnx'))).toBe(false);
  });

  it('drops wrong-typed values inside bitchord-desktop.json allowlisted keys', () => {
    writeFile(
      join(paths.sourceUserData, 'bitchord-desktop.json'),
      JSON.stringify({
        settings: {
          closeToTray: 'yes',
          bitPerfectAudio: 1,
          bitPerfectDeviceId: 123,
          bitPerfectAutoExternalOnly: false,
        },
        trayHintShown: 'true',
      }),
    );

    const result = runMigration(paths, ['desktop-prefs']);
    expect(result.items[0]?.status).toBe('copied');
    const copied = JSON.parse(readFileSync(join(paths.targetUserData, 'bitchord-desktop.json'), 'utf8'));
    expect(copied).toEqual({
      settings: {
        bitPerfectAutoExternalOnly: false,
      },
    });
  });

  it('never overwrites existing destination files', () => {
    writeFile(join(paths.sourceAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'upstream' }));
    writeFile(join(paths.targetAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'fork' }));
    writeFile(join(paths.sourceUserData, 'bitchord-desktop.json'), JSON.stringify({ trayHintShown: true }));
    writeFile(join(paths.targetUserData, 'bitchord-desktop.json'), JSON.stringify({ trayHintShown: false }));
    writeFile(join(paths.sourceUserData, 'models', 'keep.onnx'), 'upstream-bytes');
    writeFile(join(paths.targetUserData, 'models', 'keep.onnx'), 'fork-bytes');

    const result = runMigration(paths, ['settings', 'desktop-prefs', 'models']);
    expect(result.summary).toMatchObject({
      copied: 0,
      skippedExisting: 3,
      missing: 0,
      partial: 0,
      failed: 0,
      copiedFiles: 0,
      skippedFiles: 3,
      failedFiles: 0,
    });

    expect(JSON.parse(readFileSync(join(paths.targetAppRoot, 'config', 'settings.json'), 'utf8'))).toEqual({ theme: 'fork' });
    expect(JSON.parse(readFileSync(join(paths.targetUserData, 'bitchord-desktop.json'), 'utf8'))).toEqual({ trayHintShown: false });
    expect(readFileSync(join(paths.targetUserData, 'models', 'keep.onnx'), 'utf8')).toBe('fork-bytes');
  });

  it('never copies hard-excluded files even if passed as selectedIds', () => {
    const excludedUserDataFiles = [
      'bitchord-extension.json',
      'bitchord-addons.json',
      'bitchord-connect.json',
      'bitchord-scrobbling.json',
      'Cookies',
      join('updates', 'installer.exe'),
    ];
    const excludedAppRootFiles = [
      join('config', 'playback.json'),
      join('songs', 'track.m4a'),
    ];
    for (const rel of excludedUserDataFiles) writeFile(join(paths.sourceUserData, rel), 'excluded');
    for (const rel of excludedAppRootFiles) writeFile(join(paths.sourceAppRoot, rel), 'excluded');

    const maliciousIds = [
      'bitchord-extension.json',
      'bitchord-addons.json',
      'bitchord-connect.json',
      'bitchord-scrobbling.json',
      'playback.json',
      'updates',
      'Cookies',
      'songs',
      '__proto__',
    ] as unknown as MigrationItemId[];

    const result = runMigration(paths, maliciousIds);
    expect(result.items).toEqual([]);
    expect(result.summary.copied).toBe(0);
    expect(result.summary.copiedFiles).toBe(0);
    expect(result.summary.errors.length).toBeGreaterThan(0);

    for (const rel of excludedUserDataFiles) expect(existsSync(join(paths.targetUserData, rel))).toBe(false);
    for (const rel of excludedAppRootFiles) expect(existsSync(join(paths.targetAppRoot, rel))).toBe(false);
  });

  it('fails only corrupt desktop-prefs while settings still copies', () => {
    writeFile(join(paths.sourceAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'dark' }));
    writeFile(join(paths.sourceUserData, 'bitchord-desktop.json'), '{not valid json');

    const result = runMigration(paths, ['settings', 'desktop-prefs']);
    expect(result.items.find((i) => i.id === 'settings')?.status).toBe('copied');
    const prefs = result.items.find((i) => i.id === 'desktop-prefs');
    expect(prefs?.status).toBe('failed');
    expect(prefs?.errors.length).toBeGreaterThan(0);
    expect(existsSync(join(paths.targetAppRoot, 'config', 'settings.json'))).toBe(true);
    expect(existsSync(join(paths.targetUserData, 'bitchord-desktop.json'))).toBe(false);
    expect(result.summary.copied).toBe(1);
    expect(result.summary.failed).toBe(1);
  });

  it('handles directory-at-file-path collision in models/ as partial while healthy siblings copy', () => {
    writeFile(join(paths.sourceUserData, 'models', 'good.onnx'), 'ok-model');
    writeFile(join(paths.sourceUserData, 'models', 'collide.onnx'), 'src-file');
    // Pre-existing directory where a file should go.
    mkdirSync(join(paths.targetUserData, 'models', 'collide.onnx'), { recursive: true });

    const result = runMigration(paths, ['models']);
    const models = result.items.find((i) => i.id === 'models');
    expect(models).toMatchObject({
      status: 'partial',
      copiedFiles: 1,
      skippedFiles: 0,
      failedFiles: 1,
    });
    expect(models?.errors.length).toBe(1);
    expect(readFileSync(join(paths.targetUserData, 'models', 'good.onnx'), 'utf8')).toBe('ok-model');
    expect(lstatSync(join(paths.targetUserData, 'models', 'collide.onnx')).isDirectory()).toBe(true);
    expect(result.summary.partial).toBe(1);
    expect(result.summary.copiedFiles).toBe(1);
    expect(result.summary.failedFiles).toBe(1);
  });

  it('skips symlinks inside models/ safely without following targets outside source', () => {
    const outside = join(root, 'secret-outside.txt');
    writeFile(outside, 'do-not-copy');
    writeFile(join(paths.sourceUserData, 'models', 'nested', 'safe.onnx'), 'safe-bytes');
    symlinkSync(outside, join(paths.sourceUserData, 'models', 'escape.onnx'));
    const outsideDir = join(root, 'outside-dir');
    writeFile(join(outsideDir, 'leak.bin'), 'leak');
    symlinkSync(outsideDir, join(paths.sourceUserData, 'models', 'escape-dir'));

    const result = runMigration(paths, ['models']);
    const models = result.items.find((i) => i.id === 'models');
    expect(models).toMatchObject({
      status: 'copied',
      copiedFiles: 1,
      skippedFiles: 0,
      failedFiles: 0,
    });
    expect(readFileSync(join(paths.targetUserData, 'models', 'nested', 'safe.onnx'), 'utf8')).toBe('safe-bytes');
    expect(existsSync(join(paths.targetUserData, 'models', 'escape.onnx'))).toBe(false);
    expect(existsSync(join(paths.targetUserData, 'models', 'escape-dir'))).toBe(false);
  });

  it('refuses self-migration when source equals target', () => {
    writeFile(join(paths.sourceAppRoot, 'config', 'settings.json'), JSON.stringify({ theme: 'dark' }));
    writeFile(join(paths.sourceUserData, 'bitchord-desktop.json'), JSON.stringify({ trayHintShown: true }));
    const selfPaths: MigrationPaths = {
      sourceAppRoot: paths.sourceAppRoot,
      sourceUserData: paths.sourceUserData,
      targetAppRoot: paths.sourceAppRoot,
      targetUserData: paths.sourceUserData,
    };

    const result = runMigration(selfPaths, ['settings', 'desktop-prefs', 'models']);
    expect(result.summary.copied).toBe(0);
    expect(result.summary.failed).toBe(3);
    expect(result.summary.errors.length).toBeGreaterThan(0);
    for (const item of result.items) expect(item.status).toBe('failed');
  });

  it('reports missing status when selected items do not exist in source', () => {
    const result = runMigration(paths, ['settings', 'desktop-prefs', 'models']);
    expect(result.summary).toMatchObject({
      copied: 0,
      skippedExisting: 0,
      missing: 3,
      partial: 0,
      failed: 0,
    });
  });

  it('reports missing and does not create target models directory when source models contains only empty directories', () => {
    mkdirSync(join(paths.sourceUserData, 'models', 'nested-empty'), { recursive: true });

    const result = runMigration(paths, ['models']);
    expect(result.items).toEqual([
      {
        id: 'models',
        status: 'missing',
        sourcePath: join(paths.sourceUserData, 'models'),
        destPath: join(paths.targetUserData, 'models'),
        copiedFiles: 0,
        skippedFiles: 0,
        failedFiles: 0,
        errors: [],
      },
    ]);
    expect(result.summary).toMatchObject({
      copied: 0,
      skippedExisting: 0,
      missing: 1,
      partial: 0,
      failed: 0,
      copiedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      errors: [],
    });
    expect(existsSync(join(paths.targetUserData, 'models'))).toBe(false);
  });

  it('copies models recursively with partial status when a source file is unreadable', () => {
    writeFile(join(paths.sourceUserData, 'models', 'readable.onnx'), 'ok');
    const unreadable = join(paths.sourceUserData, 'models', 'unreadable.onnx');
    writeFile(unreadable, 'secret');
    chmodSync(unreadable, 0o000);

    // Note: if running as root, chmod 000 is still readable; skip chmod assertion in that case.
    let isReadableAsCurrentUser = false;
    try {
      readFileSync(unreadable);
      isReadableAsCurrentUser = true;
    } catch {
      isReadableAsCurrentUser = false;
    }

    const result = runMigration(paths, ['models']);
    chmodSync(unreadable, 0o600);
    const models = result.items.find((i) => i.id === 'models');
    if (isReadableAsCurrentUser) {
      expect(models?.status).toBe('copied');
      expect(models?.copiedFiles).toBe(2);
    } else {
      expect(models).toMatchObject({
        status: 'partial',
        copiedFiles: 1,
        failedFiles: 1,
      });
      expect(models?.errors.length).toBe(1);
    }
    expect(readFileSync(join(paths.targetUserData, 'models', 'readable.onnx'), 'utf8')).toBe('ok');
  });

  it('leaves no destination or .part file after an unreadable model copy and succeeds on retry', () => {
    const src = join(paths.sourceUserData, 'models', 'retry.onnx');
    const dstDir = join(paths.targetUserData, 'models');
    const dst = join(dstDir, 'retry.onnx');
    writeFile(src, 'complete-model-bytes');
    chmodSync(src, 0o000);

    let readable = false;
    try {
      readFileSync(src);
      readable = true;
    } catch {
      readable = false;
    }

    const first = runMigration(paths, ['models']);
    chmodSync(src, 0o600);
    if (!readable) {
      expect(first.items[0]?.status).toBe('failed');
      expect(existsSync(dst)).toBe(false);
      expect(existsSync(dstDir) ? readdirSync(dstDir).filter((name) => name.endsWith('.part')) : []).toEqual([]);
      const second = runMigration(paths, ['models']);
      expect(second.items[0]).toMatchObject({ status: 'copied', copiedFiles: 1, skippedFiles: 0, failedFiles: 0 });
      expect(readFileSync(dst, 'utf8')).toBe('complete-model-bytes');
      expect(readdirSync(dstDir).filter((name) => name.endsWith('.part'))).toEqual([]);
    } else {
      expect(first.items[0]?.status).toBe('copied');
      expect(readdirSync(dstDir).filter((name) => name.endsWith('.part'))).toEqual([]);
    }
  });
});

it('excludes partially downloaded models from both preview and copying', () => {
  writeFile(join(paths.sourceUserData, 'models', 'voice.onnx.part'), 'unfinished');
  writeFile(join(paths.sourceUserData, 'models', 'ready.onnx'), 'ready');
  expect(previewMigration(paths).items).toMatchObject([{ id: 'models', fileCount: 1, sizeBytes: 5 }]);
  expect(runMigration(paths, ['models']).summary.copiedFiles).toBe(1);
  expect(existsSync(join(paths.targetUserData, 'models', 'voice.onnx.part'))).toBe(false);
});

it('keeps copies inside the destination even when a subdirectory is a link', () => {
  const other = join(root, 'other');
  const dest = join(paths.targetUserData, 'models');
  mkdirSync(other);
  mkdirSync(dest, { recursive: true });
  symlinkSync(other, join(dest, 'nested'), 'junction');
  writeFile(join(paths.sourceUserData, 'models', 'nested', 'voice.onnx'), 'fixture');
  writeFile(join(paths.sourceUserData, 'models', 'ready.onnx'), 'ready');
  const result = runMigration(paths, ['models']);
  expect(result.items).toMatchObject([{ status: 'partial', copiedFiles: 1, failedFiles: 1 }]);
  expect(existsSync(join(other, 'voice.onnx'))).toBe(false);
});

describe('preference review', () => {
  it('offers validated values after first launch without copying secrets or overwriting settings', () => {
    const src = join(paths.sourceAppRoot, 'config', 'settings.json');
    const dst = join(paths.targetAppRoot, 'config', 'settings.json');
    const raw = JSON.stringify({
      player: { showNerdStats: true, automixBars: 8, crossfadeSec: 6, volume: 1, muted: false },
      apple: { motion: false, motionQuality: 'high' },
      lyrics: { offsetMs: -500, preferSyllables: true },
      signature: { apiUrl: 'private-url' }, history: { share: true }, token: 'private-data',
    });
    writeFile(src, raw);
    writeFile(dst, '{"player":{"showNerdStats":false}}');
    const item = previewMigration(paths).items.find((entry) => entry.id === 'settings');
    expect(item?.selectedByDefault).toBe(false);
    expect(item?.preferences).toEqual({
      showNerdStats: true, automixBars: 8, crossfadeSec: 6,
      motion: false, motionQuality: 'high', offsetMs: -500, preferSyllables: true,
    });
    expect(runMigration(paths, ['settings']).summary.skippedExisting).toBe(1);
    expect(readFileSync(dst, 'utf8')).toBe('{"player":{"showNerdStats":false}}');
    expect(readFileSync(src, 'utf8')).toBe(raw);
  });

  it('uses the newest valid source and ignores malformed or unsupported settings', () => {
    const src = join(paths.sourceAppRoot, 'config', 'settings.json');
    const fallback = join(paths.sourceUserData, 'config', 'settings.json');
    writeFile(src, '{"spotify":{"canvas":true}}');
    writeFile(fallback, JSON.stringify({
      player: { automixBars: 999, crossfadeSec: -1, showNerdStats: 'true' },
      spotify: { canvas: false }, apple: { motionQuality: 'private-url', motion: 1 },
      lyrics: { offsetMs: 999999, preferSyllables: [] },
    }));
    setMtime(src, 1_700_000_000_000);
    setMtime(fallback, 1_800_000_000_000);
    expect(previewMigration(paths).items[0]?.preferences).toEqual({ canvas: false });
  });
});
