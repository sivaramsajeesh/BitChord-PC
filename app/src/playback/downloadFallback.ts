import type { DownloadedTrackMeta } from './downloadedStore';

export function fallbackTrackFromPath(videoId: string, path: string): DownloadedTrackMeta {
  const fileName = path.split(/[/\\]/).pop() ?? videoId;
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : 'm4a';
  const splitAt = stem.indexOf(' - ');
  const artistName = splitAt > 0 ? stem.slice(0, splitAt).trim() : '';
  const title = splitAt > 0 ? stem.slice(splitAt + 3).trim() : stem;
  return {
    track: {
      videoId,
      title: title || stem,
      artists: artistName ? [{ id: null, name: artistName }] : [],
      album: null,
      durationSec: 0,
      explicit: false,
      thumbnail: null,
      index: null,
      plays: null,
    },
    ext,
    sizeBytes: 0,
    downloadedAt: 0,
    lyricsExt: null,
    animatedArtExt: null,
  };
}
