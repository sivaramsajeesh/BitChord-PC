import { symlinkSync, truncateSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { copyFile, link, open, readdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockShowItemInFolder = vi.fn();
const mockOpenPath = vi.fn().mockResolvedValue('');
let musicRoot = '';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs, readdir: vi.fn(fs.readdir), open: vi.fn(fs.open), link: vi.fn(fs.link),
    rename: vi.fn(fs.rename), copyFile: vi.fn(fs.copyFile),
  };
});

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'music' ? musicRoot : tmpdir()),
  },
  shell: {
    showItemInFolder: (...args: unknown[]) => mockShowItemInFolder(...args),
    openPath: (...args: unknown[]) => mockOpenPath(...args),
  },
}));

import * as mediaTags from './mediaTags';
import { APP_SUBFOLDERS, ensureAppFolders } from './appPaths';
import { cleanFileName, deleteDownload, downloadExists, findAnimatedArt, handleLocalAudioRequest, handleLocalThumbRequest, listDownloads, readDownloadCover, readLyrics, revealDownload, saveAnimatedArt, saveDownload, saveLyrics } from './downloads';

beforeEach(() => {
  musicRoot = mkdtempSync(join(tmpdir(), 'bitchord-dl-test-'));
  mockShowItemInFolder.mockClear();
  mockOpenPath.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (musicRoot) rmSync(musicRoot, { recursive: true, force: true });
});

describe('desktop downloads storage', () => {
  it('uses songs and lyrics subfolders under BitChord', () => {
    expect(APP_SUBFOLDERS).toContain('songs');
    expect(APP_SUBFOLDERS).toContain('lyrics');
    expect(APP_SUBFOLDERS).not.toContain('downloads');
    const root = ensureAppFolders();
    expect(root).toBe(join(musicRoot, 'BitChord'));
  });

  it('saves songs into BitChord/songs and numbers duplicate names', async () => {
    const first = await saveDownload('Artist - Title?', 'm4a', new Uint8Array([1, 2, 3]));
    const second = await saveDownload('Artist - Title?', 'm4a', new Uint8Array([4, 5, 6]));
    expect(first).toBe(join(musicRoot, 'BitChord', 'songs', 'Artist - Title-.m4a'));
    expect(second).toBe(join(musicRoot, 'BitChord', 'songs', 'Artist - Title- (2).m4a'));
    expect(cleanFileName('COM1')).toBe('Track');
  });

  it('saves TTML and LRC lyrics into BitChord/lyrics and reveals both folders', async () => {
    const lrcPath = await saveLyrics('Artist - Song', 'lrc', '[00:01.00]Hello');
    const ttmlPath = await saveLyrics('Artist - Two', 'ttml', '<tt><body><div><p>Hi</p></div></body></tt>');
    expect(lrcPath).toBe(join(musicRoot, 'BitChord', 'lyrics', 'Artist - Song.lrc'));
    expect(ttmlPath).toBe(join(musicRoot, 'BitChord', 'lyrics', 'Artist - Two.ttml'));
    expect(readFileSync(lrcPath!, 'utf8')).toBe('[00:01.00]Hello');

    expect(revealDownload(ttmlPath)).toBe(true);
    expect(mockShowItemInFolder).toHaveBeenCalledWith(ttmlPath);

    expect(revealDownload(null)).toBe(false);
    expect(mockOpenPath).toHaveBeenCalledWith(join(musicRoot, 'BitChord', 'songs'));

    const songPath = await saveDownload('Track A', 'flac', new Uint8Array([0x66, 0x4c, 0x61, 0x43]));
    const sidecarPath = await saveLyrics('Track A', 'ttml', '<tt/>');
    const motionPath = await saveAnimatedArt('Track A', 'mp4', new Uint8Array([0x00, 0x00, 0x00, 0x18]));
    expect(motionPath).toBe(join(musicRoot, 'BitChord', 'thumbnails', 'Track A.mp4'));
    expect(revealDownload(motionPath)).toBe(true);

    const listed = await listDownloads();
    expect(listed.some((f) => f.stem === 'Track A' && f.ext === 'flac' && f.lyricsExt === 'ttml' && f.animatedArtExt === 'mp4')).toBe(true);

    expect(downloadExists(songPath)).toBe(true);
    expect(await deleteDownload(songPath)).toBe(true);
    expect(downloadExists(songPath)).toBe(false);
    expect(() => readFileSync(sidecarPath!, 'utf8')).toThrow();
    expect(() => readFileSync(motionPath!)).toThrow();
  });

  it('plays indexed titles starting with ellipses while rejecting parent paths', async () => {
    const path = await saveDownload('...And More', 'mp3', Uint8Array.of(1, 2, 3));
    expect((await listDownloads()).map(song => song.path)).toContain(path);
    expect(downloadExists(path)).toBe(true);
    const response = await handleLocalAudioRequest(new Request('bitchord-local://track/...And%20More.mp3'));
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
    const outside = join(musicRoot, 'BitChord', 'outside.mp3');
    writeFileSync(outside, 'unmanaged');
    expect(downloadExists(outside)).toBe(false);
    expect(await deleteDownload(outside)).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe('unmanaged');
    expect(await deleteDownload(path)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('ignores linked media and lyrics consistently with the scanner', async () => {
    const root = ensureAppFolders();
    const track = await saveDownload('Real', 'mp3', Uint8Array.of(1));
    const external = join(musicRoot, 'external.txt');
    writeFileSync(external, 'external');
    symlinkSync(external, join(root, 'songs', 'Linked.mp3'));
    symlinkSync(external, join(root, 'thumbnails', 'Linked.mp4'));
    symlinkSync(external, join(root, 'lyrics', 'Real.ttml'));
    expect((await listDownloads()).map(song => song.fileName)).toEqual(['Real.mp3']);
    expect((await handleLocalAudioRequest(new Request('bitchord-local://track/Linked.mp3'))).status).toBe(404);
    expect((await handleLocalThumbRequest(new Request('bitchord-thumb://track/Linked.mp4'))).status).toBe(404);
    expect(await readLyrics(track)).toBeNull();
  });

  it('skips oversized imported lyrics and reads the next supported sidecar', async () => {
    const song = await saveDownload('Large', 'mp3', Uint8Array.of(1));
    const file = await saveLyrics('Large', 'ttml', 'large');
    truncateSync(file!, 8 * 1024 * 1024 + 1);
    await saveLyrics('Large', 'lrc', 'fallback');
    expect((await listDownloads())[0]?.lyricsExt).toBe('lrc');
    expect((await readLyrics(song))?.ext).toBe('lrc');
  });

  it('extracts embedded tags, duration, and cover artwork from downloaded FLAC files', async () => {
    const streamInfo = Buffer.alloc(34, 0);
    // 44100 Hz sample rate at bits 80..99, 8820000 total samples (200s) at bits 108..143
    streamInfo[10] = (44100 >> 12) & 0xff;
    streamInfo[11] = (44100 >> 4) & 0xff;
    streamInfo[12] = (44100 & 0x0f) << 4;
    streamInfo.writeUInt32BE(8820000, 14);

    const fields = ['TITLE=Starlight', 'ARTIST=Muse', 'ALBUM=Black Holes'].map((entry) => {
      const text = Buffer.from(entry, 'utf8');
      const item = Buffer.alloc(4 + text.byteLength);
      item.writeUInt32LE(text.byteLength, 0);
      text.copy(item, 4);
      return item;
    });
    const vendor = Buffer.from('BitChord', 'utf8');
    const vcHead = Buffer.alloc(8 + vendor.byteLength);
    vcHead.writeUInt32LE(vendor.byteLength, 0);
    vendor.copy(vcHead, 4);
    vcHead.writeUInt32LE(fields.length, 4 + vendor.byteLength);
    const vcPayload = Buffer.concat([vcHead, ...fields]);

    const mime = Buffer.from('image/jpeg', 'ascii');
    const coverBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    const picPayload = Buffer.alloc(4 + 4 + mime.byteLength + 20 + 4 + coverBytes.byteLength);
    let p = 0;
    picPayload.writeUInt32BE(3, p); p += 4;
    picPayload.writeUInt32BE(mime.byteLength, p); p += 4;
    mime.copy(picPayload, p); p += mime.byteLength;
    p += 20;
    picPayload.writeUInt32BE(coverBytes.byteLength, p); p += 4;
    coverBytes.copy(picPayload, p);

    const blockHeader = (type: number, len: number, last: boolean) =>
      Buffer.from([(last ? 0x80 : 0) | type, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    const flacBytes = Buffer.concat([
      Buffer.from('fLaC', 'ascii'),
      blockHeader(0, streamInfo.byteLength, false),
      streamInfo,
      blockHeader(4, vcPayload.byteLength, false),
      vcPayload,
      blockHeader(6, picPayload.byteLength, true),
      picPayload,
      Buffer.from([0xff, 0xf8]),
    ]);

    await saveDownload('Muse - Starlight', 'flac', new Uint8Array(flacBytes));
    const listed = await listDownloads();
    const item = listed.find((f) => f.fileName === 'Muse - Starlight.flac')!;
    expect(item).toMatchObject({
      title: 'Starlight',
      artist: 'Muse',
      album: 'Black Holes',
      durationSec: 200,
      hasCover: true,
      coverUrl: 'bitchord-cover://track/Muse%20-%20Starlight.flac',
    });

    const cover = await readDownloadCover('Muse - Starlight.flac');
    expect(cover?.mime).toBe('image/jpeg');
    expect(Buffer.from(cover!.bytes)).toEqual(coverBytes);
    expect(await readDownloadCover('../outside.flac')).toBeNull();
  });

  it('serves local downloaded audio over HTTP 200 and 206 byte ranges safely', async () => {
    const sample = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 10, 20, 30, 40]);
    await saveDownload('Local Song', 'flac', sample);

    const fullRes = await handleLocalAudioRequest(new Request('bitchord-local://track/Local%20Song.flac'));
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('content-type')).toBe('audio/flac');
    expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
    expect(new Uint8Array(await fullRes.arrayBuffer())).toEqual(sample);

    const rangeRes = await handleLocalAudioRequest(
      new Request('bitchord-local://track/Local%20Song.flac', { headers: { range: 'bytes=2-5' } }),
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe('bytes 2-5/8');
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(new Uint8Array([0x61, 0x43, 10, 20]));

    const badRange = await handleLocalAudioRequest(
      new Request('bitchord-local://track/Local%20Song.flac', { headers: { range: 'bytes=50-60' } }),
    );
    expect(badRange.status).toBe(416);

    const traversal = await handleLocalAudioRequest(new Request('bitchord-local://track/..%2Foutside.flac'));
    expect(traversal.status).toBe(404);
  });

  it('reads saved sidecar lyrics (preferring .ttml then .lrc) safely from Music/BitChord/lyrics', async () => {
    const songPath = await saveDownload('Offline Track', 'm4a', new Uint8Array([1, 2, 3, 4]));
    expect(await readLyrics(songPath)).toBeNull();

    await saveLyrics('Offline Track', 'lrc', '[00:01.00]From LRC');
    expect(await readLyrics(songPath)).toEqual({ ext: 'lrc', content: '[00:01.00]From LRC' });

    await saveLyrics('Offline Track', 'ttml', '<tt><body><div><p begin="1s" end="3s">From TTML</p></div></body></tt>');
    expect(await readLyrics(songPath)).toEqual({
      ext: 'ttml',
      content: '<tt><body><div><p begin="1s" end="3s">From TTML</p></div></body></tt>',
    });

    expect(await readLyrics(join(musicRoot, 'outside.m4a'))).toBeNull();
  });

  it.each(['Custom Named Clip', 'Track One'])('keeps shared album art named %s and serves thumbnail ranges', async (artName) => {
    const atom = (type: string, body: Buffer) => {
      const hdr = Buffer.alloc(8);
      hdr.writeUInt32BE(8 + body.byteLength, 0);
      hdr.write(type, 4, 'ascii');
      return Buffer.concat([hdr, body]);
    };
    const dataAtom = (val: string) => {
      const payload = Buffer.from(val, 'utf8');
      const hdr = Buffer.alloc(8);
      hdr.writeUInt32BE(1, 0);
      return atom('data', Buffer.concat([hdr, payload]));
    };
    const ilst = atom('ilst', Buffer.concat([
      atom('©alb', dataAtom('Shared Album')),
      atom('©ART', dataAtom('Album Artist')),
    ]));
    const metaBody = Buffer.concat([Buffer.alloc(4), ilst]);
    const mp4 = Buffer.concat([
      atom('ftyp', Buffer.from('mp42\0\0\0\0', 'ascii')),
      atom('moov', atom('udta', atom('meta', metaBody))),
      atom('mdat', Buffer.from([1, 2, 3, 4])),
    ]);

    const song1 = (await saveDownload('Track One', 'm4a', mp4))!;
    const song2 = (await saveDownload('Track Two', 'm4a', mp4))!;
    await saveAnimatedArt(artName, 'mp4', mp4);

    // Both tracks (and an album lookup without songPath) resolve the same shared album MP4 by embedded album metadata.
    const hit1 = await findAnimatedArt({ songPath: song1 });
    const hit2 = await findAnimatedArt({ songPath: song2 });
    const hitByAlbum = await findAnimatedArt({ album: 'Shared Album', artist: 'Featured Artist' });
    expect(hit1?.url).toBe(`bitchord-thumb://track/${encodeURIComponent(artName)}.mp4`);
    expect(hit2?.url).toBe(hit1?.url);
    expect(hitByAlbum?.url).toBe(hit1?.url);

    const listed = await listDownloads();
    expect(listed.every((item) => item.animatedArtExt === 'mp4')).toBe(true);

    const thumbRes = await handleLocalThumbRequest(new Request(hit1!.url));
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await thumbRes.arrayBuffer())).toEqual(mp4);

    // Deleting one song keeps the shared album animated art alive for Track Two; deleting Track Two cleans it up.
    await deleteDownload(song1);
    expect(await findAnimatedArt({ songPath: song2 })).not.toBeNull();
    await deleteDownload(song2);
    expect(await findAnimatedArt({ album: 'Shared Album' })).toBeNull();
  });
});

describe('download publication', () => {
  const ioError = (code: string) => Object.assign(new Error(code), { code });

  it('keeps a partial song out of library scans and cleans up after a full disk', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    let visible: string[] | undefined;
    vi.mocked(open).mockImplementationOnce(async (path, flags) => {
      const file = await fs.open(path, flags);
      vi.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
        await file.write(Uint8Array.of(1));
        visible = (await listDownloads()).map(item => item.fileName);
        throw ioError('ENOSPC');
      });
      return file;
    });
    await expect(saveDownload('Incomplete', 'mp3', Uint8Array.of(1, 2))).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(visible).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
    expect(await saveDownload('Incomplete', 'mp3', Uint8Array.of(3))).toBe(join(dir, 'Incomplete.mp3'));
  });

  it('leaves existing files alone when creating or publishing a download fails', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    writeFileSync(join(dir, 'Existing.mp3'), 'keep');
    vi.mocked(open).mockRejectedValueOnce(ioError('EACCES'));
    await expect(saveDownload('Existing', 'mp3', Uint8Array.of(2))).rejects.toMatchObject({ code: 'EACCES' });
    vi.mocked(link).mockRejectedValueOnce(ioError('EIO'));
    await expect(saveDownload('New', 'mp3', Uint8Array.of(2))).rejects.toMatchObject({ code: 'EIO' });
    expect(await readdir(dir)).toEqual(['Existing.mp3']);
    expect(readFileSync(join(dir, 'Existing.mp3'), 'utf8')).toBe('keep');
  });

  it('preserves old lyrics and art if the final replacement is denied', async () => {
    const lyrics = await saveLyrics('Song', 'lrc', 'original');
    const art = await saveAnimatedArt('Song', 'mp4', Uint8Array.of(8));
    vi.mocked(rename).mockRejectedValueOnce(ioError('EACCES'));
    await expect(saveLyrics('Song', 'lrc', 'replacement')).rejects.toMatchObject({ code: 'EACCES' });
    vi.mocked(rename).mockRejectedValueOnce(ioError('EACCES'));
    await expect(saveAnimatedArt('Song', 'mp4', Uint8Array.of(9))).rejects.toMatchObject({ code: 'EACCES' });
    expect(readFileSync(lyrics!, 'utf8')).toBe('original');
    expect([...readFileSync(art!)]).toEqual([8]);
    expect(await readdir(join(ensureAppFolders(), 'lyrics'))).toEqual(['Song.lrc']);
    expect(await readdir(join(ensureAppFolders(), 'thumbnails'))).toEqual(['Song.mp4']);
  });

  it('ignores abandoned staging files without deleting other writers’ data', async () => {
    const root = ensureAppFolders();
    for (const dir of ['songs', 'lyrics', 'thumbnails']) {
      writeFileSync(join(root, dir, '.bitchord-abandoned.part'), 'incomplete');
    }
    const path = await saveDownload('Recovered', 'mp3', Uint8Array.of(1));
    expect(await listDownloads()).toMatchObject([{ path, lyricsExt: null, animatedArtExt: null }]);
    expect(readFileSync(join(root, 'songs', '.bitchord-abandoned.part'), 'utf8')).toBe('incomplete');
  });

  it('does not retain a failed fallback reservation or overwrite competing saves', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    vi.mocked(link).mockRejectedValue(ioError('EPERM'));
    try {
      vi.mocked(copyFile).mockRejectedValueOnce(ioError('ENOSPC'));
      await expect(saveDownload('Song', 'mp3', Uint8Array.of(3))).rejects.toMatchObject({ code: 'ENOSPC' });
      expect(await readdir(dir)).toEqual([]);
      const paths = await Promise.all([1, 2, 3].map(id => saveDownload('Song', 'mp3', Uint8Array.of(id))));
      expect(paths.map(path => readFileSync(path!)[0])).toEqual([1, 2, 3]);
      expect((await readdir(dir)).sort()).toEqual(['Song (2).mp3', 'Song (3).mp3', 'Song.mp3']);
    } finally {
      vi.mocked(link).mockReset();
    }
  });

  it('keeps interrupted fallback copies out of scans and playback after the in-memory reservation ends', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    const path = join(dir, 'Partial.mp3');
    await saveDownload('Good', 'mp3', Uint8Array.of(7));
    vi.mocked(link).mockRejectedValueOnce(ioError('ENOTSUP'));
    vi.mocked(copyFile).mockImplementationOnce(async () => {
      writeFileSync(path, Uint8Array.of(1));
      throw ioError('ENOSPC');
    });
    await expect(saveDownload('Partial', 'mp3', Uint8Array.of(1, 2))).rejects.toMatchObject({ code: 'ENOSPC' });
    expect((await listDownloads()).map(file => file.fileName)).toEqual(['Good.mp3']);
    expect(downloadExists(path)).toBe(false);
    expect((await handleLocalAudioRequest(new Request('bitchord-local://track/Partial.mp3'))).status).toBe(404);
    expect(await saveDownload('Partial', 'mp3', Uint8Array.of(3, 4))).toBe(join(dir, 'Partial (2).mp3'));
    expect([...readFileSync(path)]).toEqual([1]);
    expect(await listDownloads()).toHaveLength(2);
  });

  it('respects an abandoned marker even when hard links become available again', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    const marker = join(dir, '.Reserved.mp3.bc-part');
    writeFileSync(marker, 'BitChord:200');
    const path = await saveDownload('Reserved', 'mp3', Uint8Array.of(1));
    expect(path).toBe(join(dir, 'Reserved (2).mp3'));
    expect(await listDownloads()).toMatchObject([{ path }]);
    expect(readFileSync(marker, 'utf8')).toBe('BitChord:200');
  });

  it('rejects a short fallback copy even if the filesystem reported success', async () => {
    const path = join(ensureAppFolders(), 'songs', 'Short.mp3');
    vi.mocked(link).mockRejectedValueOnce(ioError('EPERM'));
    vi.mocked(copyFile).mockImplementationOnce(async () => { writeFileSync(path, 'a'); });
    await expect(saveDownload('Short', 'mp3', Uint8Array.of(1, 2))).rejects.toThrow('Incomplete download copy');
    expect(await deleteDownload(path)).toBe(false);
    expect(await listDownloads()).toEqual([]);
  });

  it('recognizes completed copies after interruption before marker cleanup', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    const path = join(dir, 'Complete.mp3');
    writeFileSync(join(dir, '.Complete.mp3.bc-part'), 'BitChord:2');
    writeFileSync(path, Uint8Array.of(1, 2));
    expect(await listDownloads()).toMatchObject([{ path }]);
    expect(downloadExists(path)).toBe(true);
  });

  it('does not expose staged bytes when flushing to storage fails', async () => {
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(open).mockImplementationOnce(async (path, flags) => {
      const file = await fs.open(path, flags);
      vi.spyOn(file, 'sync').mockRejectedValueOnce(ioError('EIO'));
      return file;
    });
    await expect(saveDownload('Flush', 'mp3', Uint8Array.of(1))).rejects.toMatchObject({ code: 'EIO' });
    expect(await readdir(join(ensureAppFolders(), 'songs'))).toEqual([]);
  });

  it('keeps exclusive naming on volumes without hard links', async () => {
    const original = await saveDownload('Song', 'mp3', Uint8Array.of(1));
    vi.mocked(link).mockRejectedValueOnce(ioError('ENOTSUP')).mockRejectedValueOnce(ioError('ENOTSUP'));
    const second = await saveDownload('Song', 'mp3', Uint8Array.of(2));
    expect(copyFile).toHaveBeenCalledWith(expect.any(String), second, expect.any(Number));
    expect(second).toBe(join(ensureAppFolders(), 'songs', 'Song (2).mp3'));
    expect([...readFileSync(original!)]).toEqual([1]);
    expect([...readFileSync(second!)]).toEqual([2]);
  });
});

it('keeps simultaneous saves with identical titles distinct', async () => {
  const ids = [1, 2, 3, 4];
  const paths = await Promise.all(ids.map(id => saveDownload('Same', 'mp3', Uint8Array.of(id))));
  expect(new Set(paths).size).toBe(ids.length);
  expect(paths.map(path => readFileSync(path!)[0])).toEqual(ids);
});

it('fits multilingual names and duplicate suffixes into a filesystem component', async () => {
  const name = '音'.repeat(149) + '🎵';
  const path = await saveDownload(name, 'flac', Uint8Array.of(1));
  expect(readFileSync(path!)[0]).toBe(1);
  expect(cleanFileName('a'.repeat(149) + '🎵')).toBe('a'.repeat(149));
  expect(cleanFileName('CON.live')).toBe('Track');
  expect(cleanFileName('LPT1 .mix')).toBe('Track');
});

it('matches sidecars for numbered long titles and mixed-case file extensions', async () => {
  const name = 'a'.repeat(150);
  await saveDownload(name, 'mp3', Uint8Array.of(1));
  const second = await saveDownload(name, 'mp3', Uint8Array.of(2));
  await saveLyrics(name + ' (2)', 'lrc', 'second');
  expect(await readLyrics(second)).toEqual({ ext: 'lrc', content: 'second' });
  writeFileSync(join(ensureAppFolders(), 'songs', 'Mixed.MP3'), 'data');
  await saveLyrics('Mixed', 'lrc', 'mixed');
  expect(await listDownloads()).toContainEqual(expect.objectContaining({ stem: 'Mixed', lyricsExt: 'lrc' }));
});

it('indexes a library across multiple batches without dropping tracks', async () => {
  const root = ensureAppFolders();
  for (let i = 0; i < 120; i++) writeFileSync(join(root, 'songs', `Song ${i}.mp3`), 'data');
  const files = await listDownloads();
  expect(new Set(files.map(file => file.stem)).size).toBe(120);
});

it('distinguishes an unreadable songs directory from an empty library', async () => {
  vi.mocked(readdir).mockRejectedValueOnce(new Error('permission denied'));
  await expect(listDownloads()).rejects.toThrow('permission denied');
  expect(await listDownloads()).toEqual([]);
});

it('retains lyrics and artwork until the last audio format is deleted', async () => {
  const first = await saveDownload('Shared', 'flac', Uint8Array.of(1));
  const second = await saveDownload('Shared', 'mp3', Uint8Array.of(2));
  const lyrics = await saveLyrics('Shared', 'lrc', 'words');
  const art = await saveAnimatedArt('Shared', 'mp4', Uint8Array.of(3));
  expect(await deleteDownload(first)).toBe(true);
  expect(await readLyrics(second)).toEqual({ ext: 'lrc', content: 'words' });
  expect(readFileSync(art!)[0]).toBe(3);
  expect(await deleteDownload(second)).toBe(true);
  expect(() => readFileSync(lyrics!)).toThrow();
  expect(() => readFileSync(art!)).toThrow();
});

it('keeps a listed song when its metadata is temporarily unavailable', async () => {
  const path = await saveDownload('Readable', 'mp3', Uint8Array.of(1));
  vi.spyOn(mediaTags, 'readMediaTags').mockRejectedValueOnce(new Error('busy'));
  expect(await listDownloads()).toMatchObject([{ path, sizeBytes: 1, title: null }]);
});

it('does not guess which sidecars are unused when listing the remaining songs fails', async () => {
  const path = await saveDownload('Uncertain', 'mp3', Uint8Array.of(2));
  const lyrics = await saveLyrics('Uncertain', 'lrc', 'preserved');
  vi.mocked(readdir).mockRejectedValueOnce(new Error('permission denied'));
  expect(await deleteDownload(path)).toBe(true);
  expect(downloadExists(path)).toBe(false);
  expect(readFileSync(lyrics!, 'utf8')).toBe('preserved');
});

describe('library scan consistency', () => {
  const tags = { title: null, artist: null, album: null, durationSec: 0, hasCover: false };

  it('reconciles songs removed and added while tags are being read', async () => {
    const old = await saveDownload('Old', 'mp3', Uint8Array.of(1));
    const fresh = join(ensureAppFolders(), 'songs', 'Fresh.mp3');
    vi.spyOn(mediaTags, 'readMediaTags').mockImplementationOnce(async () => {
      rmSync(old!);
      writeFileSync(fresh, 'data');
      return tags;
    });
    expect(await listDownloads()).toMatchObject([{ path: fresh, sizeBytes: 4 }]);
  });

  it('does not combine old size or tags with a replacement file', async () => {
    const path = await saveDownload('Edited', 'mp3', Uint8Array.of(1));
    vi.spyOn(mediaTags, 'readMediaTags').mockImplementationOnce(async () => {
      writeFileSync(path!, 'changed');
      return { ...tags, title: 'Old' };
    }).mockResolvedValue({ ...tags, title: 'New' });
    expect(await listDownloads()).toMatchObject([{ path, title: 'New', sizeBytes: 7 }]);
  });

  it('stops after one retry if files keep changing and allows a later refresh', async () => {
    const path = await saveDownload('Busy', 'mp3', Uint8Array.of(1));
    let size = 1;
    const read = vi.spyOn(mediaTags, 'readMediaTags').mockImplementation(async () => {
      writeFileSync(path!, Buffer.alloc(++size));
      return tags;
    });
    await expect(listDownloads()).rejects.toThrow(/changed/);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRestore();
    expect(await listDownloads()).toMatchObject([{ path, sizeBytes: 3 }]);
  });

  it('bounds tag readers across overlapping refreshes and shares the queued refresh', async () => {
    const dir = join(ensureAppFolders(), 'songs');
    for (let i = 0; i < 16; i++) writeFileSync(join(dir, i + '.mp3'), 'data');
    let active = 0;
    let peak = 0;
    const read = vi.spyOn(mediaTags, 'readMediaTags').mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return tags;
    });
    const lists = await Promise.all([listDownloads(), listDownloads(), listDownloads()]);
    expect(lists.map((files) => files.length)).toEqual([16, 16, 16]);
    expect(peak).toBeLessThanOrEqual(8);
    expect(read.mock.calls.length).toBeLessThanOrEqual(32);
  });

  it('ignores truncated FLAC picture blocks and still indexes the song', async () => {
    await saveDownload('Broken', 'flac', Buffer.from([0x66, 0x4c, 0x61, 0x43, 0x86, 0, 1, 0]));
    expect(await listDownloads()).toMatchObject([{ stem: 'Broken', hasCover: false, coverUrl: null }]);
  });
});

it('runs a queued refresh even if the first directory read fails', async () => {
  await saveDownload('Recovered', 'mp3', Uint8Array.of(1));
  vi.mocked(readdir).mockRejectedValueOnce(new Error('permission denied'));
  const failed = listDownloads();
  const queued = listDownloads();
  await expect(failed).rejects.toThrow('permission denied');
  expect(await queued).toMatchObject([{ stem: 'Recovered' }]);
});

it('skips excessively large text fields without losing later FLAC tags', async () => {
  const u32 = (n: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(n);
    return bytes;
  };
  const title = Buffer.from('TITLE=' + 'x'.repeat(17000));
  const artist = Buffer.from('ARTIST=Valid');
  const block = Buffer.concat([u32(0), u32(2), u32(title.length), title, u32(artist.length), artist]);
  const header = Buffer.from([0x84, 0, 0, 0]);
  header.writeUIntBE(block.length, 1, 3);
  await saveDownload('Tags', 'flac', Buffer.concat([Buffer.from('fLaC'), header, block]));
  expect(await listDownloads()).toMatchObject([{ title: null, artist: 'Valid' }]);
});
