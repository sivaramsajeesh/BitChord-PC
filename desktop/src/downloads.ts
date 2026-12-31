import { shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { constants, createReadStream, existsSync, lstatSync, readFileSync } from 'node:fs';
import { copyFile, link, lstat, open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { ensureAppFolders } from './appPaths';
import { readEmbeddedCover, readMediaTags, type EmbeddedCover, type MediaFileTags } from './mediaTags';

/**
 * Saved songs land in `Music/BitChord/songs` and matching lyrics land in
 * `Music/BitChord/lyrics`. The page sends a name and bytes/text; filenames are
 * sanitised here and only files inside those folders can be revealed.
 */
const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_LYRICS_BYTES = 8 * 1024 * 1024;
const MAX_ANIMATED_ART_BYTES = 128 * 1024 * 1024;
const AUDIO_EXTENSIONS = new Set(['.flac', '.m4a', '.mp3', '.opus', '.ogg', '.webm', '.wav', '.aac', '.alac', '.mp4']);
const LYRICS_EXTENSIONS = new Set(['.ttml', '.lrc']);
const ANIMATED_ART_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ts']);

function songsDir(): string {
  return join(ensureAppFolders(), 'songs');
}

function lyricsDir(): string {
  return join(ensureAppFolders(), 'lyrics');
}

function thumbnailsDir(): string {
  return join(ensureAppFolders(), 'thumbnails');
}

/** "AC/DC: Back in Black?" → "AC-DC- Back in Black", trimmed of what Windows refuses. */
export function cleanFileName(name: string, sidecar = false): string {
  // Sidecars receive the already numbered song stem. Preserve the suffix.
  const suffix = sidecar ? / \(\d{1,10}\)$/.exec(name)?.[0] ?? '' : '';
  const safe = name.slice(0, name.length - suffix.length).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '-').trim();
  // Keep room for numbering and the extension even on 255-byte filesystems.
  let stem = '';
  let bytes = 0;
  for (const char of safe) {
    bytes += Buffer.byteLength(char);
    if (bytes > 230 || stem.length + char.length > 150) break;
    stem += char;
  }
  const cleaned = stem.replace(/[. ]+$/g, '');
  return /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(cleaned) || !cleaned ? 'Track' : cleaned + suffix;
}

// Keep incomplete writes out of the media and sidecar indexes. Use a short
// sibling name so long titles don't exceed the filesystem component limit.
async function stageDownload(dir: string, bytes: Uint8Array, publish: (temp: string) => Promise<string>) {
  const temp = join(dir, `.bitchord-${randomUUID()}.part`);
  const file = await open(temp, 'wx');
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    return await publish(temp);
  } finally {
    // rename moves a sidecar, whereas link leaves the temporary name behind.
    await unlink(temp).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') console.warn('BitChord: download cleanup failed', error.code);
    });
  }
}

async function replaceSidecar(dir: string, name: string, bytes: Uint8Array) {
  const path = join(dir, name);
  return stageDownload(dir, bytes, async (temp) => {
    await rename(temp, path);
    return path;
  });
}

// On volumes without hard links a process exit can leave a short file under
// its final name. Flush the expected length before starting the exclusive copy.
// Never remove an ambiguous destination or another writer's marker.
const pendingCopies = new Map<string, Promise<void>>();
const markerName = (name: string) => `.${name}.bc-part`;
const markerPath = (path: string) => join(dirname(path), markerName(basename(path)));

function isShortCopy(record: string, size: number): boolean {
  const match = /^BitChord:([1-9]\d{0,9})$/.exec(record);
  return !!match && size < Number(match[1]);
}

function incompleteCopy(path: string, size: number): boolean {
  const marker = markerPath(path);
  try {
    const info = lstatSync(marker, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 32) return false;
    return isShortCopy(readFileSync(marker, 'utf8'), size);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENAMETOOLONG') return false;
    throw error;
  }
}

async function copySong(temp: string, path: string, size: number) {
  const marker = markerPath(path);
  const file = await open(marker, 'wx');
  let retain = false;
  try {
    try {
      await file.writeFile(`BitChord:${size}`);
      await file.sync();
    } finally {
      await file.close();
    }
    retain = true;
    try {
      await copyFile(temp, path, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' || await songInfo(path).catch(() => undefined) === null) {
        retain = false;
      }
      throw error;
    }
    const copied = await lstat(path);
    if (!copied.isFile() || copied.size !== size) throw new Error('Incomplete download copy');
    retain = false;
  } finally {
    if (!retain) await unlink(marker).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') console.warn('BitChord: copy marker cleanup failed', error.code);
    });
  }
}

async function publishSong(temp: string, path: string, size: number) {
  try {
    // Atomic create-if-absent. A plain rename could overwrite another download.
    await link(temp, path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'ENOSYS' && code !== 'EPERM') throw error;
    if (await songInfo(path) || pendingCopies.has(path)) {
      throw Object.assign(new Error('Name in use'), { code: 'EEXIST' });
    }
    const copy = copySong(temp, path, size);
    pendingCopies.set(path, copy);
    try {
      await copy;
    } finally {
      pendingCopies.delete(path);
    }
  }
}

/** Writes [bytes] as [name].[extension] into `BitChord/songs` and returns its full path, or null if refused. */
export async function saveDownload(name: unknown, extension: unknown, bytes: unknown): Promise<string | null> {
  if (typeof name !== 'string' || typeof extension !== 'string' || !(bytes instanceof Uint8Array)) return null;
  const ext = `.${extension.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (!AUDIO_EXTENSIONS.has(ext) || bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  const dir = songsDir();
  const base = cleanFileName(name);
  return stageDownload(dir, bytes, async (temp) => {
    for (let n = 1; ; n++) {
      const path = join(dir, n === 1 ? base + ext : `${base} (${n})${ext}`);
      // An earlier process may have stopped between marker creation and copy.
      if (await songInfo(markerPath(path))) continue;
      try {
        await publishSong(temp, path, bytes.byteLength);
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  });
}

/** Writes [content] as [name].[extension] (`.ttml` or `.lrc`) into `BitChord/lyrics`. */
export async function saveLyrics(name: unknown, extension: unknown, content: unknown): Promise<string | null> {
  if (typeof name !== 'string' || typeof extension !== 'string' || typeof content !== 'string') return null;
  const ext = `.${extension.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (!LYRICS_EXTENSIONS.has(ext) || !content.trim()) return null;
  const encoded = Buffer.from(content, 'utf8');
  if (encoded.byteLength > MAX_LYRICS_BYTES) return null;
  return replaceSidecar(lyricsDir(), cleanFileName(name, true) + ext, encoded);
}

/** Writes [bytes] as [name].[extension] animated cover video into `BitChord/thumbnails`. */
export async function saveAnimatedArt(name: unknown, extension: unknown, bytes: unknown): Promise<string | null> {
  if (typeof name !== 'string' || typeof extension !== 'string' || !(bytes instanceof Uint8Array)) return null;
  const ext = `.${extension.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (!ANIMATED_ART_EXTENSIONS.has(ext) || bytes.byteLength === 0 || bytes.byteLength > MAX_ANIMATED_ART_BYTES) {
    return null;
  }
  return replaceSidecar(thumbnailsDir(), cleanFileName(name, true) + ext, bytes);
}

function isInside(parent: string, target: string, allowed: Set<string>): boolean {
  const rel = relative(parent, target);
  // On Windows a path on another drive comes back from relative() absolute ("D:\\x.flac"), with no "..": refuse it.
  return Boolean(
    rel &&
      !isAbsolute(rel) &&
      rel !== '..' &&
      !rel.startsWith(`..${sep}`) &&
      allowed.has(extname(target).toLowerCase()) &&
      existsSync(target),
  );
}

/** Shows [path] in the file manager, if it's a saved song, lyrics, or animated art file; otherwise opens `BitChord/songs`. */
export function revealDownload(path: unknown): boolean {
  const songs = songsDir();
  const lyrics = lyricsDir();
  const thumbnails = thumbnailsDir();
  if (typeof path === 'string') {
    const target = normalize(path);
    if (
      isInside(songs, target, AUDIO_EXTENSIONS) ||
      isInside(lyrics, target, LYRICS_EXTENSIONS) ||
      isInside(thumbnails, target, ANIMATED_ART_EXTENSIONS)
    ) {
      shell.showItemInFolder(target);
      return true;
    }
  }
  void shell.openPath(songs);
  return false;
}

/** Whether [path] still points to an existing downloaded song inside `BitChord/songs`. */
export function downloadExists(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const target = normalize(path);
  if (!isInside(songsDir(), target, AUDIO_EXTENSIONS) || pendingCopies.has(target)) return false;
  const info = lstatSync(target, { throwIfNoEntry: false });
  return !!info?.isFile() && !incompleteCopy(target, info.size);
}

export interface ListedDownloadFile {
  path: string;
  fileName: string;
  stem: string;
  ext: string;
  sizeBytes: number;
  mtimeMs: number;
  lyricsExt: 'ttml' | 'lrc' | null;
  animatedArtExt: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  durationSec: number;
  hasCover: boolean;
  coverUrl: string | null;
}

export interface ResolvedLocalAudio {
  path: string;
  mime: string;
  sizeBytes: number;
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.alac': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.wav': 'audio/wav',
};

const THUMB_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ts': 'video/mp2t',
};

function normMeta(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Validates and resolves a file inside a managed media directory for HTTP Range streaming. */
async function resolveLocalDirFile(
  dir: string,
  allowedExtensions: Set<string>,
  mimeByExt: Record<string, string>,
  fileName: unknown,
): Promise<ResolvedLocalAudio | null> {
  if (typeof fileName !== 'string' || !fileName || basename(fileName) !== fileName) return null;
  const target = normalize(join(dir, fileName));
  if (!isInside(dir, target, allowedExtensions)) return null;
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile()) return null;
  if (allowedExtensions === AUDIO_EXTENSIONS && (pendingCopies.has(target) || incompleteCopy(target, info.size))) return null;
  const ext = extname(fileName).toLowerCase();
  return {
    path: target,
    mime: mimeByExt[ext] ?? 'application/octet-stream',
    sizeBytes: info.size,
  };
}

/** Validates and resolves a downloaded audio file inside `BitChord/songs` for streaming playback. */
export function resolveLocalAudioFile(fileName: unknown): Promise<ResolvedLocalAudio | null> {
  return resolveLocalDirFile(songsDir(), AUDIO_EXTENSIONS, AUDIO_MIME_BY_EXT, fileName);
}

function parseByteRange(header: string, sizeBytes: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    start = Math.max(0, sizeBytes - suffix);
    end = sizeBytes - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Math.min(sizeBytes - 1, Number(rawEnd)) : sizeBytes - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= sizeBytes || end < start) {
    return 'unsatisfiable';
  }
  return { start, end };
}

/** Serves a validated local file with HTTP 200/206 byte ranges and CORS headers. */
async function serveRangeRequest(
  request: Request,
  resolve: (fileName: string) => Promise<ResolvedLocalAudio | null>,
): Promise<Response> {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Type, Accept-Ranges',
    'Accept-Ranges': 'bytes',
  };
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Range' },
    });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: cors });
  }

  let fileName = '';
  try {
    fileName = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
  } catch {
    return new Response(null, { status: 400, headers: cors });
  }
  const file = await resolve(fileName);
  if (!file) return new Response(null, { status: 404, headers: cors });

  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, file.sizeBytes);
    if (parsed === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: { ...cors, 'Content-Range': `bytes */${file.sizeBytes}` },
      });
    }
    if (parsed) {
      const length = parsed.end - parsed.start + 1;
      const headers = {
        ...cors,
        'Content-Type': file.mime,
        'Content-Length': String(length),
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${file.sizeBytes}`,
      };
      if (request.method === 'HEAD') return new Response(null, { status: 206, headers });
      const body = Readable.toWeb(createReadStream(file.path, { start: parsed.start, end: parsed.end })) as ReadableStream;
      return new Response(body, { status: 206, headers });
    }
  }

  const headers = {
    ...cors,
    'Content-Type': file.mime,
    'Content-Length': String(file.sizeBytes),
  };
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const body = Readable.toWeb(createReadStream(file.path)) as ReadableStream;
  return new Response(body, { status: 200, headers });
}

/** Handles `bitchord-local://track/<fileName>` with HTTP Range support and CORS headers. */
export function handleLocalAudioRequest(request: Request): Promise<Response> {
  return serveRangeRequest(request, resolveLocalAudioFile);
}

/** Handles `bitchord-thumb://track/<fileName>` for saved animated cover art videos. */
export function handleLocalThumbRequest(request: Request): Promise<Response> {
  return serveRangeRequest(request, (name) =>
    resolveLocalDirFile(thumbnailsDir(), ANIMATED_ART_EXTENSIONS, THUMB_MIME_BY_EXT, name),
  );
}

export interface AnimatedArtLookupQuery {
  songPath?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
}

export interface FoundAnimatedArt {
  fileName: string;
  ext: string;
  url: string;
}

interface IndexedThumb {
  fileName: string;
  fullPath: string;
  stem: string;
  ext: string;
  tags: MediaFileTags;
}

// Keep large libraries from opening every song or thumbnail at once.
async function scanEntries<T, R>(entries: T[], inspect: (entry: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const batchSize = 8;
  for (let i = 0; i < entries.length; i += batchSize) {
    // Drain the whole batch before a failed scan hands its slot to the next refresh.
    const batch = await Promise.allSettled(entries.slice(i, i + batchSize).map(inspect));
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
      results.push(result.value);
    }
  }
  return results;
}

async function indexThumbnails(): Promise<IndexedThumb[]> {
  const dir = thumbnailsDir();
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const items = await scanEntries(entries, async (entry): Promise<IndexedThumb | null> => {
    if (!entry.isFile()) return null;
    const extDot = extname(entry.name).toLowerCase();
    if (!ANIMATED_ART_EXTENSIONS.has(extDot)) return null;
    const fullPath = join(dir, entry.name);
    const tags = await readMediaTags(fullPath).catch(() => null);
    if (!tags) return null;
    return {
      fileName: entry.name,
      fullPath,
      stem: basename(entry.name, extname(entry.name)),
      ext: extDot.slice(1),
      tags,
    };
  });
  return items.filter((item): item is IndexedThumb => item !== null);
}

function matchAlbumThumb(thumbs: IndexedThumb[], album: string, artist: string): IndexedThumb | null {
  const wantAlbum = normMeta(album);
  if (!wantAlbum) return null;
  const wantArtist = normMeta(artist);
  const albumStem = normMeta(cleanFileName(album));
  const fullStem = artist ? normMeta(cleanFileName(`${artist} - ${album}`)) : '';

  let fallback: IndexedThumb | null = null;
  for (const item of thumbs) {
    const tagAlbum = normMeta(item.tags.album);
    const tagArtist = normMeta(item.tags.artist);
    const stemNorm = normMeta(item.stem);
    const albumMatches =
      tagAlbum === wantAlbum ||
      stemNorm === albumStem ||
      (fullStem !== '' && stemNorm === fullStem) ||
      stemNorm.endsWith(` - ${albumStem}`);
    if (!albumMatches) continue;
    if (wantArtist && (tagArtist === wantArtist || (fullStem !== '' && stemNorm === fullStem))) {
      return item;
    }
    fallback ??= item;
  }
  return fallback;
}

/** Looks up saved animated cover art by track stem or embedded/named album metadata in `BitChord/thumbnails`. */
export async function findAnimatedArt(query: unknown): Promise<FoundAnimatedArt | null> {
  if (!query || typeof query !== 'object') return null;
  const q = query as AnimatedArtLookupQuery;
  const thumbs = await indexThumbnails();
  if (!thumbs.length) return null;

  let songStem = '';
  let album = typeof q.album === 'string' ? q.album.trim() : '';
  let artist = typeof q.artist === 'string' ? q.artist.trim() : '';
  let title = typeof q.title === 'string' ? q.title.trim() : '';

  if (typeof q.songPath === 'string' && q.songPath) {
    const target = normalize(q.songPath);
    if (downloadExists(target)) {
      songStem = normMeta(basename(target, extname(target)));
      const direct = thumbs.find((t) => normMeta(t.stem) === songStem);
      if (direct) {
        return {
          fileName: direct.fileName,
          ext: direct.ext,
          url: `bitchord-thumb://track/${encodeURIComponent(direct.fileName)}`,
        };
      }
      if (!album || !artist || !title) {
        const songTags = await readMediaTags(target);
        if (!album && songTags.album) album = songTags.album;
        if (!artist && songTags.artist) artist = songTags.artist;
        if (!title && songTags.title) title = songTags.title;
      }
    }
  }

  if (album) {
    const albumHit = matchAlbumThumb(thumbs, album, artist);
    if (albumHit) {
      return {
        fileName: albumHit.fileName,
        ext: albumHit.ext,
        url: `bitchord-thumb://track/${encodeURIComponent(albumHit.fileName)}`,
      };
    }
  }

  if (title) {
    const wantTitle = normMeta(title);
    const titleStem = normMeta(cleanFileName(title));
    const fullTitleStem = artist ? normMeta(cleanFileName(`${artist} - ${title}`)) : '';
    const titleHit = thumbs.find(
      (item) =>
        normMeta(item.tags.title) === wantTitle ||
        normMeta(item.stem) === titleStem ||
        (fullTitleStem !== '' && normMeta(item.stem) === fullTitleStem),
    );
    if (titleHit) {
      return {
        fileName: titleHit.fileName,
        ext: titleHit.ext,
        url: `bitchord-thumb://track/${encodeURIComponent(titleHit.fileName)}`,
      };
    }
  }

  return null;
}

/** Reads embedded cover art for a file inside `BitChord/songs`, guarding against path traversal. */
export async function readDownloadCover(fileName: unknown): Promise<EmbeddedCover | null> {
  if (typeof fileName !== 'string' || !fileName || basename(fileName) !== fileName) return null;
  const songs = songsDir();
  const target = normalize(join(songs, fileName));
  if (!downloadExists(target)) return null;
  return readEmbeddedCover(target);
}

// A refresh requested during a scan needs a fresh snapshot. Collapse bursts
// into one follow-up instead of multiplying the per-batch file handle budget.
let activeScan: Promise<ListedDownloadFile[]> | null = null;
let queuedScan: Promise<ListedDownloadFile[]> | null = null;

export function listDownloads(): Promise<ListedDownloadFile[]> {
  if (activeScan) {
    const followUp = () => {
      queuedScan = null;
      return listDownloads();
    };
    queuedScan ??= activeScan.then(followUp, followUp);
    return queuedScan;
  }
  activeScan = scanLibrary().finally(() => { activeScan = null; });
  return activeScan;
}

async function audioNames(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const markers = new Set(entries.filter(entry => entry.name.endsWith('.bc-part')).map(entry => entry.name));
  const names = entries.filter(entry => entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map(entry => entry.name);
  if (!markers.size) return names;
  const visible = await scanEntries(names, async name => {
    if (!markers.has(markerName(name))) return name;
    const path = join(dir, name);
    await pendingCopies.get(path)?.catch(() => {});
    // Only marked entries need extra I/O. Keep it off the main thread.
    const marker = markerPath(path);
    const record = await songInfo(marker);
    if (!record?.isFile() || record.size > 32) return name;
    const info = await songInfo(path);
    if (!info) return null;
    try {
      return isShortCopy(await readFile(marker, 'utf8'), info.size) ? null : name;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return name;
      throw error;
    }
  });
  return visible.filter(name => name !== null);
}

async function songInfo(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function scanLibrary(): Promise<ListedDownloadFile[]> {
  const songs = songsDir();
  const lyrics = lyricsDir();
  const names = await audioNames(songs);
  const [thumbs, lyricEntries] = await Promise.all([
    indexThumbnails(),
    readdir(lyrics, { withFileTypes: true }).catch(() => null),
  ]);
  const thumbByStem = new Map(thumbs.map((t) => [normMeta(t.stem), t]));
  // Avoid two synchronous filesystem probes per track. Let the filesystem
  // resolve case variants on volumes with case-insensitive names.
  const lyricNames = lyricEntries && new Set(lyricEntries.filter((e) => e.isFile()).map((e) => e.name));
  const foldedNames = lyricNames && new Set([...lyricNames].map((name) => name.toLowerCase()));
  const hasLyrics = async (name: string) => {
    if (foldedNames && !foldedNames.has(name.toLowerCase())) return false;
    return usableLyrics(join(lyrics, name));
  };
  const first = await scanSongs(songs, names, thumbs, thumbByStem, hasLyrics);
  if (first) return first;
  const retry = await scanSongs(songs, await audioNames(songs), thumbs, thumbByStem, hasLyrics);
  if (retry) return retry;
  // An incomplete list would erase previously indexed tracks in the renderer.
  throw new Error('Library changed during refresh. Try again after file changes finish.');
}

async function scanSongs(
  songs: string,
  names: string[],
  thumbs: IndexedThumb[],
  thumbByStem: Map<string, IndexedThumb>,
  hasLyrics: (name: string) => Promise<boolean>,
): Promise<ListedDownloadFile[] | null> {
  const results = await scanEntries(names, async (name): Promise<ListedDownloadFile | null> => {
    const extDot = extname(name).toLowerCase();
    const fullPath = join(songs, name);
    const copy = pendingCopies.get(fullPath);
    if (copy) await copy.catch(() => {}); // A failed copy may have removed the entry. Recheck below.
    const info = await songInfo(fullPath);
    if (!info?.isFile()) return null;
    const tags = await readMediaTags(fullPath).catch(() => null);
    const after = await songInfo(fullPath);
    if (!after?.isFile() || info.ino !== after.ino || info.size !== after.size ||
        info.mtimeMs !== after.mtimeMs || info.ctimeMs !== after.ctimeMs) return null;
    const stem = basename(name, extname(name));
    const lyricsExt = await hasLyrics(stem + '.ttml') ? 'ttml' : await hasLyrics(stem + '.lrc') ? 'lrc' : null;
    const thumbMatch =
      thumbByStem.get(normMeta(stem)) ?? (tags?.album ? matchAlbumThumb(thumbs, tags.album, tags.artist ?? '') : null);
    const animatedArtExt = thumbMatch?.ext ?? null;
    return {
      path: fullPath,
      fileName: name,
      stem,
      ext: extDot.slice(1),
      sizeBytes: info.size,
      mtimeMs: info.mtimeMs,
      lyricsExt,
      animatedArtExt,
      title: tags?.title ?? null,
      artist: tags?.artist ?? null,
      album: tags?.album ?? null,
      durationSec: tags?.durationSec ?? 0,
      hasCover: tags?.hasCover ?? false,
      coverUrl: tags?.hasCover ? `bitchord-cover://track/${encodeURIComponent(name)}` : null,
    };
  });
  const files = results.filter((item): item is ListedDownloadFile => item !== null);
  if (files.length !== names.length) return null;
  const remaining = new Set(await audioNames(songs));
  if (remaining.size !== files.length || files.some((file) => !remaining.has(file.fileName))) return null;
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.fileName.localeCompare(b.fileName));
}

// Imported sidecars can bypass the size limit enforced by saveLyrics.
async function usableLyrics(path: string): Promise<boolean> {
  const info = await lstat(path).catch(() => null);
  return !!info?.isFile() && info.size > 0 && info.size <= MAX_LYRICS_BYTES;
}

/** Reads sidecar lyrics (`.ttml` or `.lrc`) saved alongside a downloaded song in `BitChord/lyrics`. */
export async function readLyrics(songPath: unknown): Promise<{ ext: 'ttml' | 'lrc'; content: string } | null> {
  if (typeof songPath !== 'string' || !songPath) return null;
  const target = normalize(songPath);
  if (!downloadExists(target)) return null;
  const stem = basename(target, extname(target));
  const lyrics = lyricsDir();
  for (const ext of ['ttml', 'lrc'] as const) {
    const sidecar = join(lyrics, `${stem}.${ext}`);
    if (!(await usableLyrics(sidecar))) continue;
    const content = await readFile(sidecar, 'utf8').catch(() => '');
    if (content.trim()) return { ext, content };
  }
  return null;
}

/** Deletes [path] from `BitChord/songs` along with unshared lyrics and animated art sidecars. */
export async function deleteDownload(path: unknown): Promise<boolean> {
  if (typeof path !== 'string') return false;
  const target = normalize(path);
  const songs = songsDir();
  if (!downloadExists(target)) return false;
  const deletedTags = await readMediaTags(target).catch(() => null);
  await unlink(target);
  // The audio removal already succeeded. A cleanup failure cannot undo it.
  await removeUnusedSidecars(songs, basename(target, extname(target)), deletedTags).catch((error: unknown) => {
    console.warn('BitChord: sidecar cleanup failed', error);
  });
  return true;
}

async function removeUnusedSidecars(songs: string, stem: string, deletedTags: MediaFileTags | null): Promise<void> {
  const lyrics = lyricsDir();
  const thumbnails = thumbnailsDir();
  const album = deletedTags?.album?.trim();
  const hasLyrics = [...LYRICS_EXTENSIONS].some(ext => existsSync(join(lyrics, stem + ext)));
  const hasArt = [...ANIMATED_ART_EXTENSIONS].some(ext => existsSync(join(thumbnails, stem + ext)));
  if (!hasLyrics && !hasArt && !album) return;

  // Only remove unshared sidecars. If the library cannot be enumerated, preserve them.
  const entries = await readdir(songs, { withFileTypes: true }).catch(() => null);
  if (!entries) return;
  const remaining = entries.filter(entry => entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()));
  const stems = new Set(remaining.map(entry => normMeta(basename(entry.name, extname(entry.name)))));
  if (stems.has(normMeta(stem))) return;

  const removeSidecars = async (dir: string, extensions: Set<string>) => {
    for (const ext of extensions) {
      await unlink(join(dir, stem + ext)).catch(() => {});
    }
  };
  if (hasLyrics) await removeSidecars(lyrics, LYRICS_EXTENSIONS);

  // An album cover can also have the same name as the track being deleted.
  if (album) {
    const shared = matchAlbumThumb(await indexThumbnails(), album, deletedTags?.artist ?? '');
    if (shared) {
      let inUse = stems.has(normMeta(shared.stem));
      for (const entry of remaining) {
        if (inUse) break;
        const tags = await readMediaTags(join(songs, entry.name)).catch(() => null);
        inUse = !tags || normMeta(tags.album) === normMeta(album);
      }
      if (inUse && normMeta(shared.stem) === normMeta(stem)) return;
      if (!inUse) await unlink(shared.fullPath).catch(() => {});
    }
  }
  if (hasArt) await removeSidecars(thumbnails, ANIMATED_ART_EXTENSIONS);
}
