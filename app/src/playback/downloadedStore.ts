import { create } from 'zustand';
import type { Track } from '@/data/music/types';
import { desktop } from '@/desktop';

const DOWNLOADED_KEY = 'bitchord:downloaded-tracks';
const DOWNLOADED_META_KEY = 'bitchord:downloaded-meta';

export interface DownloadedTrackMeta {
  track: Track;
  ext: string;
  sizeBytes: number;
  downloadedAt: number;
  lyricsExt?: 'ttml' | 'lrc' | null;
  animatedArtExt?: string | null;
}

export interface CollectionDownload {
  albumId: string;
  title: string;
  total: number;
  completed: number;
  failed: number;
  trackIds: string[];
}

export interface ResolvedLocalDownload {
  videoId: string;
  path: string;
  url: string;
  ext: string;
  meta: DownloadedTrackMeta | null;
}

/** Tracks being saved, completed paths, rich metadata, failure reasons, and active album batches. */
export interface DownloadsState {
  active: Record<string, number>;
  activeMeta: Record<string, Track>;
  downloaded: Record<string, string>;
  meta: Record<string, DownloadedTrackMeta>;
  failed: Record<string, string>;
  collections: Record<string, CollectionDownload>;
}

function loadDownloaded(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DOWNLOADED_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function loadDownloadedMeta(): Record<string, DownloadedTrackMeta> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DOWNLOADED_META_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, DownloadedTrackMeta> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && 'track' in v) {
        out[k] = v as DownloadedTrackMeta;
      }
    }
    return out;
  } catch {
    return {};
  }
}

// Keep the video-to-file mapping ahead of rebuildable metadata. A failed
// path write must never pair the previous paths with a newer metadata cache.
export function persistDownloadIndex(
  downloaded: Record<string, string>,
  meta: Record<string, DownloadedTrackMeta>,
): void {
  try {
    const paths = JSON.stringify(downloaded);
    try {
      localStorage.setItem(DOWNLOADED_KEY, paths);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') return;
      // Prefer stable video IDs over cached tags when both no longer fit.
      localStorage.removeItem(DOWNLOADED_META_KEY);
      localStorage.setItem(DOWNLOADED_KEY, paths);
    }
  } catch {
    return;
  }
  try {
    localStorage.setItem(DOWNLOADED_META_KEY, JSON.stringify(meta));
  } catch {
    // Discard stale tags after the path update. A later scan retries both.
    try {
      localStorage.removeItem(DOWNLOADED_META_KEY);
    } catch {
      // Storage may have become unavailable. Keep the live index usable.
    }
  }
}

export const useDownloads = create<DownloadsState>()(() => ({
  active: {},
  activeMeta: {},
  downloaded: loadDownloaded(),
  meta: loadDownloadedMeta(),
  failed: {},
  collections: {},
}));

export function setDownloadedEntry(videoId: string, path: string | null, entryMeta?: DownloadedTrackMeta): void {
  useDownloads.setState((s) => {
    const downloaded = { ...s.downloaded };
    const meta = { ...s.meta };
    if (path === null) {
      delete downloaded[videoId];
      delete meta[videoId];
    } else {
      downloaded[videoId] = path;
      if (entryMeta) meta[videoId] = entryMeta;
    }
    persistDownloadIndex(downloaded, meta);
    return { downloaded, meta };
  });
}

/** Custom scheme URL served directly from `Music/BitChord/songs` by the desktop main process. */
export function localDownloadUrlForPath(savedPath: string): string {
  const fileName = savedPath.split(/[/\\]/).pop() ?? savedPath;
  return `bitchord-local://track/${encodeURIComponent(fileName)}`;
}

/** Fast synchronous check for whether [videoId] has a local downloaded copy on desktop. */
export function hasLocalDownload(videoId: string): boolean {
  return Boolean(desktop?.downloads && videoId in useDownloads.getState().downloaded);
}

/**
 * Resolves a verified local downloaded file URL for offline/local-first playback.
 * Clears stale entries if the user removed the file outside the app.
 */
export async function resolveLocalDownload(videoId: string): Promise<ResolvedLocalDownload | null> {
  if (!desktop?.downloads) return null;
  // Retry once if a save or rescan replaced this entry during IPC. Under
  // repeated changes let the caller fall back without pruning an unchecked file.
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = useDownloads.getState();
    const savedPath = snapshot.downloaded[videoId];
    if (!savedPath) return null;
    const meta = snapshot.meta[videoId] ?? null;
    if (desktop.downloads.exists) {
      const stillThere = await desktop.downloads.exists(savedPath).catch(() => true);
      const current = useDownloads.getState();
      if (current.downloaded[videoId] !== savedPath || (current.meta[videoId] ?? null) !== meta) continue;
      if (!stillThere) {
        setDownloadedEntry(videoId, null);
        return null;
      }
    }
    return {
      videoId,
      path: savedPath,
      url: localDownloadUrlForPath(savedPath),
      ext: meta?.ext || savedPath.split('.').pop()?.toLowerCase() || 'm4a',
      meta,
    };
  }
  return null;
}
