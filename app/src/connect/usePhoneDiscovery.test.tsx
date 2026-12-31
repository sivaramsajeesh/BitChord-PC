// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { usePhoneDiscovery } from './usePhoneDiscovery';
const search = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('./session', () => ({ rescan: search }));

function Panel({ enabled }: { enabled: boolean }) {
  usePhoneDiscovery(enabled);
  return null;
}

it('rechecks late phones only while the discovery panel is active and visible', () => {
  vi.useFakeTimers();
  const root = createRoot(document.createElement('div'));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  try {
    flushSync(() => root.render(<Panel enabled />));
    expect(search).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10_000);
    expect(search).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue('hidden');
    vi.advanceTimersByTime(20_000);
    expect(search).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(search).toHaveBeenCalledTimes(3);
    flushSync(() => root.render(<Panel enabled={false} />));
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(10_000);
    expect(search).toHaveBeenCalledTimes(3);
  } finally {
    root.unmount();
    visibility.mockRestore();
    vi.useRealTimers();
  }
});
