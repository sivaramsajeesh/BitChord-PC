// Batch small indicators into the same paint at most 20 times per second.
// Separate animation callbacks keep cancellation and errors local to each view.
const pending = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function schedulePaint() {
  timer = undefined;
  for (const schedule of pending) schedule();
  pending.clear();
}

export function requestPlaybackFrame(callback: FrameRequestCallback): () => void {
  let frame: number | undefined;
  const schedule = () => { frame = requestAnimationFrame(callback); };
  pending.add(schedule);
  timer ??= setTimeout(schedulePaint, 50);
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (pending.delete(schedule) && !pending.size) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}
