import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runMigration } from './migration';
import { MODELS, serveModels } from './models';

let profile: string;
vi.mock('electron', () => ({
  app: { getPath: () => profile },
  ipcMain: { handle: vi.fn() },
  net: {},
}));

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'bitchord-models-'));
});
afterEach(() => rmSync(profile, { recursive: true, force: true }));

it('cleans only interrupted downloads and keeps other files and directories on relaunch', () => {
  const dir = join(profile, 'models');
  mkdirSync(join(dir, 'nested'), { recursive: true });
  const partial = join(dir, MODELS[0]!.file + '.part');
  writeFileSync(partial, 'incomplete');
  const preserved = ['previous.onnx', 'nested/copy.onnx', 'unrelated.part', MODELS[1]!.file];
  for (const name of preserved) {
    writeFileSync(join(dir, name), name);
  }
  serveModels(() => null, () => false);
  expect(existsSync(partial)).toBe(false);
  for (const name of preserved) {
    expect(readFileSync(join(dir, name), 'utf8')).toBe(name);
  }
});

it('does not abort startup when the models path is occupied by a file', () => {
  const path = join(profile, 'models');
  writeFileSync(path, 'preserve');
  expect(() => serveModels(() => null, () => false)).not.toThrow();
  expect(readFileSync(path, 'utf8')).toBe('preserve');
});

it('retains migrated files across model startup and skips them on a repeat import', () => {
  const paths = {
    sourceUserData: join(profile, 'upstream'),
    sourceAppRoot: join(profile, 'music', 'BitChord'),
    targetAppRoot: join(profile, 'music', 'BitChord-Stability'),
    targetUserData: profile,
  };
  const source = join(paths.sourceUserData, 'models');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'previous.onnx'), 'synthetic model');
  expect(runMigration(paths, ['models']).summary.copiedFiles).toBe(1);
  serveModels(() => null, () => false);
  expect(runMigration(paths, ['models']).summary.skippedExisting).toBe(1);
  expect(readFileSync(join(profile, 'models', 'previous.onnx'), 'utf8')).toBe('synthetic model');
  expect(readFileSync(join(source, 'previous.onnx'), 'utf8')).toBe('synthetic model');
});
