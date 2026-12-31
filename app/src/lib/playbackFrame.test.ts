// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestPlaybackFrame } from './playbackFrame';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
});
afterEach(() => vi.useRealTimers());

it('shares the wakeup and paints multiple views on the same frame', () => {
  const first = vi.fn();
  const second = vi.fn();
  requestPlaybackFrame(first);
  vi.advanceTimersByTime(30);
  requestPlaybackFrame(second);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(19);
  expect(first).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20);
  expect(first).toHaveBeenCalledOnce();
  expect(second.mock.calls).toEqual(first.mock.calls);
  expect(vi.getTimerCount()).toBe(0);
});

it('cancels independently before the wakeup and before paint', () => {
  const removed = vi.fn();
  const live = vi.fn();
  const cancelEarly = requestPlaybackFrame(removed);
  const cancelLate = requestPlaybackFrame(removed);
  requestPlaybackFrame(live);
  cancelEarly();
  vi.advanceTimersByTime(50);
  cancelLate();
  vi.advanceTimersByTime(30);
  expect(removed).not.toHaveBeenCalled();
  expect(live).toHaveBeenCalledOnce();
  requestPlaybackFrame(live)();
  expect(vi.getTimerCount()).toBe(0);
});

it('limits recurring paints even on high refresh displays', () => {
  let count = 0;
  function draw() {
    count++;
    cancel = requestPlaybackFrame(draw);
  }
  let cancel = requestPlaybackFrame(draw);
  vi.advanceTimersByTime(1000);
  cancel();
  expect(count).toBeGreaterThan(10);
  expect(count).toBeLessThanOrEqual(20);
  expect(vi.getTimerCount()).toBe(0);
});
