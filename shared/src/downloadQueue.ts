/** Store only local library IDs. Retain repeated tracks and their exact cursor. */
export interface SavedDownloadQueue {
  ids: string[];
  /** Older snapshots contain only context entries. */
  tiers?: ('context' | 'user')[];
  index: number;
}

export const MAX_DOWNLOAD_QUEUE = 3000;

export function readDownloadQueue(raw: unknown, current: string): SavedDownloadQueue | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { ids, index, tiers } = raw as Partial<SavedDownloadQueue>;
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > MAX_DOWNLOAD_QUEUE) return;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= ids.length || ids[index] !== current) return;
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.length > 1024) return;
  }
  if (tiers === undefined) return { ids: [...ids], index };
  if (!Array.isArray(tiers) || tiers.length !== ids.length) return;
  for (const tier of tiers) {
    if (tier !== 'context' && tier !== 'user') return;
  }
  return { ids: [...ids], index, tiers: [...tiers] };
}
