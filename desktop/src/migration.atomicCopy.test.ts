import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { MigrationPaths } from './migration';

const mocks = vi.hoisted(() => ({
  copyFileSync: vi.fn(),
  linkSync: vi.fn(),
  rmSync: vi.fn(),
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    copyFileSync: (...args: Parameters<typeof actual.copyFileSync>) => mocks.copyFileSync(...args),
    linkSync: (...args: Parameters<typeof actual.linkSync>) => mocks.linkSync(...args),
    rmSync: (...args: Parameters<typeof actual.rmSync>) => mocks.rmSync(...args),
  };
});

import { runMigration } from './migration';

let root = '';
let paths: MigrationPaths;
let realFs: typeof import('node:fs');

beforeEach(async () => {
  realFs = await vi.importActual<typeof import('node:fs')>('node:fs');
  root = mkdtempSync(join(tmpdir(), 'bitchord-migration-atomic-'));
  paths = {
    sourceAppRoot: join(root, 'up-music', 'BitChord'),
    sourceUserData: join(root, 'up-data', 'BitChord'),
    targetAppRoot: join(root, 'fork-music', 'BitChord-Stability'),
    targetUserData: join(root, 'fork-data', 'BitChord Stability'),
  };
  mkdirSync(join(paths.sourceUserData, 'models'), { recursive: true });
  writeFileSync(join(paths.sourceUserData, 'models', 'voice.onnx'), 'complete-bytes');

  mocks.copyFileSync.mockReset().mockImplementation(realFs.copyFileSync);
  mocks.linkSync.mockReset().mockImplementation(realFs.linkSync);
  mocks.rmSync.mockReset().mockImplementation(realFs.rmSync);
});

afterEach(() => {
  if (root) realFs.rmSync(root, { recursive: true, force: true });
});

describe('atomic model copy staging', () => {
  it('stages through a .part file, commits via linkSync, and cleans up the .part file', () => {
    const result = runMigration(paths, ['models']);
    const dstDir = join(paths.targetUserData, 'models');
    const dst = join(dstDir, 'voice.onnx');

    expect(result.items[0]).toMatchObject({ status: 'copied', copiedFiles: 1, skippedFiles: 0, failedFiles: 0 });
    expect(mocks.copyFileSync).toHaveBeenCalledTimes(1);
    const stagedPath = String(mocks.copyFileSync.mock.calls[0]?.[1]);
    expect(stagedPath.endsWith('.part')).toBe(true);
    expect(dirname(stagedPath)).toBe(dstDir);
    expect(mocks.linkSync).toHaveBeenCalledWith(stagedPath, dst);
    expect(mocks.rmSync).toHaveBeenCalledWith(stagedPath, { force: true });
    expect(readFileSync(dst, 'utf8')).toBe('complete-bytes');
    expect(readdirSync(dstDir).filter((n) => n.endsWith('.part'))).toEqual([]);
  });

  it('cleans up the .part file and never writes dstFile when linkSync fails with EEXIST', () => {
    const dstDir = join(paths.targetUserData, 'models');
    const dst = join(dstDir, 'voice.onnx');
    mocks.linkSync.mockImplementationOnce((_tmp: string, target: string) => {
      writeFileSync(target, 'concurrent-winner');
      const err = new Error('EEXIST') as NodeJS.ErrnoException;
      err.code = 'EEXIST';
      throw err;
    });

    const result = runMigration(paths, ['models']);
    expect(result.items[0]).toMatchObject({ status: 'skipped-existing', copiedFiles: 0, skippedFiles: 1, failedFiles: 0 });
    expect(readFileSync(dst, 'utf8')).toBe('concurrent-winner');
    expect(readdirSync(dstDir).filter((n) => n.endsWith('.part'))).toEqual([]);
  });

  it('fails closed without overwriting dstFile when linkSync fails with EPERM', () => {
    const dstDir = join(paths.targetUserData, 'models');
    const dst = join(dstDir, 'voice.onnx');
    mocks.linkSync.mockImplementationOnce(() => {
      const err = new Error('EPERM') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      throw err;
    });

    const result = runMigration(paths, ['models']);
    expect(result.items[0]).toMatchObject({ status: 'failed', copiedFiles: 0, skippedFiles: 0, failedFiles: 1 });
    expect(existsSync(dst)).toBe(false);
    expect(readdirSync(dstDir).filter((n) => n.endsWith('.part'))).toEqual([]);
  });

  it.each(['ENOTSUP', 'EOPNOTSUPP', 'EPERM'])('explains %s and preserves both profiles on retry', (code) => {
    const dstDir = join(paths.targetUserData, 'models');
    mkdirSync(dstDir, { recursive: true });
    writeFileSync(join(dstDir, 'existing.onnx'), 'keep');
    writeFileSync(join(dstDir, 'other.part'), 'busy');
    mocks.linkSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('link failed'), { code });
    });

    const result = runMigration(paths, ['models']);
    expect(result.items[0]?.status).toBe('failed');
    const message = result.items[0]?.errors[0];
    expect(message).toContain(code);
    expect(message).toMatch(/hard links/i);
    expect(message).toMatch(/permissions|download/i);
    expect(readdirSync(dstDir).sort()).toEqual(['existing.onnx', 'other.part']);
    expect(readFileSync(join(paths.sourceUserData, 'models', 'voice.onnx'), 'utf8')).toBe('complete-bytes');
    expect(runMigration(paths, ['models']).items[0]?.status).toBe('copied');
    expect(readFileSync(join(dstDir, 'voice.onnx'), 'utf8')).toBe('complete-bytes');
    expect(readFileSync(join(dstDir, 'existing.onnx'), 'utf8')).toBe('keep');
    expect(readFileSync(join(dstDir, 'other.part'), 'utf8')).toBe('busy');
  });

  it('retries a staging name collision without deleting another writer’s file', () => {
    let other = '';
    mocks.copyFileSync.mockImplementationOnce((_src: string, temp: string) => {
      other = temp;
      writeFileSync(other, 'in progress');
      throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
    });

    const result = runMigration(paths, ['models']);
    expect(result.items[0]).toMatchObject({ status: 'copied', copiedFiles: 1, skippedFiles: 0 });
    expect(readFileSync(other, 'utf8')).toBe('in progress');
    expect(readFileSync(join(paths.targetUserData, 'models', 'voice.onnx'), 'utf8')).toBe('complete-bytes');
  });

  it('reports repeated staging collisions as a failure instead of an existing model', () => {
    mocks.copyFileSync.mockImplementation(() => {
      throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
    });
    expect(runMigration(paths, ['models']).items[0]).toMatchObject({ status: 'failed', failedFiles: 1 });
    expect(mocks.rmSync).not.toHaveBeenCalled();
  });

  it('can import a long valid filename without extending it for staging', () => {
    const name = '音'.repeat(80) + '.onnx';
    writeFileSync(join(paths.sourceUserData, 'models', name), 'model');
    expect(runMigration(paths, ['models']).items[0]).toMatchObject({ status: 'copied', copiedFiles: 2 });
    expect(readFileSync(join(paths.targetUserData, 'models', name), 'utf8')).toBe('model');
  });

  it('does not mask a successful commit if removing the .part file throws', () => {
    mocks.rmSync.mockImplementationOnce(() => {
      throw new Error('EBUSY');
    });

    const result = runMigration(paths, ['models']);
    const dst = join(paths.targetUserData, 'models', 'voice.onnx');
    expect(result.items[0]).toMatchObject({ status: 'copied', copiedFiles: 1, skippedFiles: 0, failedFiles: 0 });
    expect(readFileSync(dst, 'utf8')).toBe('complete-bytes');
  });
});
