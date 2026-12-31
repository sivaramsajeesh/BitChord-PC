// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ModelsRow } from './ModelSettings';

const state = vi.hoisted(() => ({
  failureKind: '',
  remove: vi.fn(),
  download: vi.fn(),
}));

vi.mock('@/playback/models', () => ({
  modelsDownloaded: true,
  useModels: () => ({ failed: 'internal error', failureKind: state.failureKind, downloading: null }),
  modelSizes: () => ({ totalMb: 32, presentMb: 0, missingMb: 32 }),
  downloadAllModels: state.download,
  removeModels: state.remove,
}));
vi.mock('@/playback/karaoke/store', () => ({}));
vi.mock('@/state/player', () => ({}));
vi.mock('./IntegrationSettings', () => ({}));
vi.mock('@/components/ConfirmDialog', () => ({ ConfirmDialog: () => null }));

it.each([
  ['remove', /delete/i],
  ['space', /space/i],
  ['storage', /permissions/i],
  ['', /connection/i],
] as const)('offers the correct retry for a %s failure', (kind, message) => {
  vi.clearAllMocks();
  state.failureKind = kind;
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    flushSync(() => root.render(<ModelsRow />));
    expect(element.querySelector('[role=status]')?.textContent).toMatch(message);
    element.querySelector('button')!.click();
    expect(state.remove).toHaveBeenCalledTimes(kind === 'remove' ? 1 : 0);
    expect(state.download).toHaveBeenCalledTimes(kind === 'remove' ? 0 : 1);
  } finally {
    root.unmount();
  }
});
