import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyAppBundle, verifyMachOFile, verifyMachOSlice } from './verify-macos-bundle.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./verify-macos-bundle.mjs', import.meta.url));
const CPU_ARM64 = 0x0100000c;
const CPU_X86_64 = 0x01000007;
const FAT_MAGIC = 0xcafebabe;
const LC_CODE_SIGNATURE = 0x1d;
const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0;
const CSMAGIC_CODEDIRECTORY = 0xfade0c02;

/**
 * Builds a minimal valid 64-bit little-endian Mach-O slice with optional
 * SHA-256 LC_CODE_SIGNATURE superblob & CodeDirectory page hashes.
 */
function buildMachOSlice({
  cputype = CPU_ARM64,
  codeBytes = 9000,
  signed = true,
  adhoc = true,
  pageShift = 12, // 4096-byte pages
  ident = 'test.binary',
} = {}) {
  const headerSize = 32;
  const cmdSize = signed ? 16 : 0;
  const codePayloadStart = headerSize + cmdSize;
  const paddedCodeLen = Math.max(codePayloadStart, codeBytes);
  const codeBuf = Buffer.alloc(paddedCodeLen, 0x90);

  // mach_header_64 (LE)
  // Raw header bytes from a little-endian 64-bit Electron executable.
  codeBuf.set([0xcf, 0xfa, 0xed, 0xfe], 0);
  codeBuf.writeUInt32LE(cputype, 4);
  codeBuf.writeUInt32LE(0, 8); // cpusubtype
  codeBuf.writeUInt32LE(2, 12); // MH_EXECUTE
  codeBuf.writeUInt32LE(signed ? 1 : 0, 16); // ncmds
  codeBuf.writeUInt32LE(cmdSize, 20); // sizeofcmds
  codeBuf.writeUInt32LE(0, 24); // flags
  codeBuf.writeUInt32LE(0, 28); // reserved

  if (!signed) return codeBuf;

  const dataoff = codeBuf.length;
  // linkedit_data_command (LC_CODE_SIGNATURE, LE)
  codeBuf.writeUInt32LE(LC_CODE_SIGNATURE, headerSize);
  codeBuf.writeUInt32LE(16, headerSize + 4);
  codeBuf.writeUInt32LE(dataoff, headerSize + 8);

  const pageSize = 1 << pageShift;
  const nCodeSlots = Math.ceil(dataoff / pageSize);
  const identBytes = Buffer.from(`${ident}\0`, 'utf8');
  const cdHeaderLen = 44;
  const identOffset = cdHeaderLen;
  const hashOffset = identOffset + identBytes.length;
  const cdLength = hashOffset + nCodeSlots * 32;

  const sbHeaderLen = 12 + 8; // header + 1 index entry
  const totalSigLen = sbHeaderLen + cdLength;
  codeBuf.writeUInt32LE(totalSigLen, headerSize + 12);

  // Now compute SHA-256 page hashes over codeBuf[0..dataoff] (including finalized LC_CODE_SIGNATURE!).
  const cd = Buffer.alloc(cdLength);
  cd.writeUInt32BE(CSMAGIC_CODEDIRECTORY, 0);
  cd.writeUInt32BE(cdLength, 4);
  cd.writeUInt32BE(0x20400, 8); // version
  cd.writeUInt32BE(adhoc ? 0x02 : 0x00, 12); // CS_ADHOC
  cd.writeUInt32BE(hashOffset, 16);
  cd.writeUInt32BE(identOffset, 20);
  cd.writeUInt32BE(0, 24); // nSpecialSlots
  cd.writeUInt32BE(nCodeSlots, 28);
  cd.writeUInt32BE(dataoff, 32); // codeLimit
  cd.writeUInt8(32, 36); // hashSize
  cd.writeUInt8(2, 37); // CS_HASHTYPE_SHA256
  cd.writeUInt8(0, 38); // platform
  cd.writeUInt8(pageShift, 39); // pageSize shift
  cd.writeUInt32BE(0, 40); // spare2
  identBytes.copy(cd, identOffset);

  for (let i = 0; i < nCodeSlots; i++) {
    const start = i * pageSize;
    const end = Math.min(start + pageSize, dataoff);
    const digest = createHash('sha256').update(codeBuf.subarray(start, end)).digest();
    digest.copy(cd, hashOffset + i * 32);
  }

  const sb = Buffer.alloc(totalSigLen);
  sb.writeUInt32BE(CSMAGIC_EMBEDDED_SIGNATURE, 0);
  sb.writeUInt32BE(totalSigLen, 4);
  sb.writeUInt32BE(1, 8); // count
  sb.writeUInt32BE(0, 12); // CSSLOT_CODEDIRECTORY
  sb.writeUInt32BE(sbHeaderLen, 16); // cd offset
  cd.copy(sb, sbHeaderLen);

  return Buffer.concat([codeBuf, sb]);
}

function buildFatBinary(slices) {
  const headerSize = 8 + slices.length * 20;
  let offset = headerSize;
  const entries = slices.map(({ cputype, data }) => {
    const entry = { cputype, offset, size: data.length, data };
    offset += data.length;
    return entry;
  });
  const header = Buffer.alloc(headerSize);
  header.writeUInt32BE(FAT_MAGIC, 0);
  header.writeUInt32BE(slices.length, 4);
  entries.forEach((entry, idx) => {
    const pos = 8 + idx * 20;
    header.writeUInt32BE(entry.cputype, pos);
    header.writeUInt32BE(0, pos + 4);
    header.writeUInt32BE(entry.offset, pos + 8);
    header.writeUInt32BE(entry.size, pos + 12);
    header.writeUInt32BE(0, pos + 16);
  });
  return Buffer.concat([header, ...entries.map((e) => e.data)]);
}

function buildTestAppBundle(root, {
  appName = 'BitChord Stability.app',
  mainExec = 'BitChord Stability',
  cputype = CPU_ARM64,
  helperSigned = true,
  asarContent = 'asar-payload',
  createAsar = true,
  adhoc = true,
  includeSymlink = true,
} = {}) {
  const appPath = join(root, appName);
  const macosDir = join(appPath, 'Contents', 'MacOS');
  const resDir = join(appPath, 'Contents', 'Resources');
  const helperMacos = join(appPath, 'Contents', 'Frameworks', 'BitChord Helper.app', 'Contents', 'MacOS');
  const fwDir = join(appPath, 'Contents', 'Frameworks', 'Sample.framework', 'Versions', 'A');
  const dylibDir = join(appPath, 'Contents', 'Frameworks');
  const nodeDir = join(resDir, 'app.asar.unpacked', 'out');

  for (const d of [macosDir, resDir, helperMacos, fwDir, nodeDir]) {
    mkdirSync(d, { recursive: true });
  }

  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>${mainExec}</string>
</dict></plist>`;
  writeFileSync(join(appPath, 'Contents', 'Info.plist'), plist);

  if (createAsar) {
    writeFileSync(join(resDir, 'app.asar'), asarContent);
  }

  writeFileSync(join(macosDir, mainExec), buildMachOSlice({ cputype, codeBytes: 10000, adhoc, ident: 'main' }));
  writeFileSync(join(helperMacos, 'BitChord Helper'), buildMachOSlice({ cputype, signed: helperSigned, adhoc, ident: 'helper' }));
  writeFileSync(join(fwDir, 'Sample'), buildMachOSlice({ cputype, adhoc, ident: 'fw' }));
  writeFileSync(join(dylibDir, 'libaudio.dylib'), buildMachOSlice({ cputype, adhoc, ident: 'dylib' }));
  writeFileSync(join(nodeDir, 'native.node'), buildMachOSlice({ cputype, adhoc, ident: 'node' }));

  if (includeSymlink) {
    symlinkSync('A', join(appPath, 'Contents', 'Frameworks', 'Sample.framework', 'Versions', 'Current'));
  }
  return appPath;
}

let tempRoot = '';

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'bitchord-verify-macos-'));
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('verify-macos-bundle', () => {
  it('rejects byte-swapped magic on a little-endian arm64 slice', () => {
    const slice = buildMachOSlice({ cputype: CPU_ARM64 });
    slice.set([0xfe, 0xed, 0xfa, 0xcf], 0);
    assert.throws(() => verifyMachOSlice(slice, 'arm64'), /Unsupported Mach-O magic/);
  });

  it('verifies a signed arm64 .app bundle including nested helper, framework, dylib, node, and app.asar', () => {
    const appPath = buildTestAppBundle(tempRoot, { cputype: CPU_ARM64 });
    const res = verifyAppBundle({ appPath, arch: 'arm64' });
    assert.equal(res.ok, true);
    assert.equal(res.arch, 'arm64');
    assert.equal(res.binariesChecked, 5);
    assert.ok(res.pagesVerified >= 15);
    assert.equal(res.skippedSymlinks, 1);
  });

  it('verifies universal fat binaries containing both arm64 and x86_64 slices', () => {
    const fat = buildFatBinary([
      { cputype: CPU_ARM64, data: buildMachOSlice({ cputype: CPU_ARM64, codeBytes: 5000, ident: 'arm' }) },
      { cputype: CPU_X86_64, data: buildMachOSlice({ cputype: CPU_X86_64, codeBytes: 6000, ident: 'x64' }) },
    ]);
    const fatPath = join(tempRoot, 'universal');
    writeFileSync(fatPath, fat);

    const armRes = verifyMachOFile(fatPath, 'arm64');
    const x64Res = verifyMachOFile(fatPath, 'x64');
    assert.equal(armRes.archOk, true);
    assert.equal(armRes.adhoc, true);
    assert.equal(armRes.pagesVerified, 2);
    assert.equal(x64Res.archOk, true);
    assert.equal(x64Res.adhoc, true);
    assert.equal(x64Res.pagesVerified, 2);
  });

  it('rejects a fat binary missing the requested arch slice or with a tampered slice', () => {
    const x64Only = buildFatBinary([
      { cputype: CPU_X86_64, data: buildMachOSlice({ cputype: CPU_X86_64, codeBytes: 5000, ident: 'x64' }) },
    ]);
    const x64OnlyPath = join(tempRoot, 'x64-only-fat');
    writeFileSync(x64OnlyPath, x64Only);
    assert.throws(() => verifyMachOFile(x64OnlyPath, 'arm64'), /missing required arm64 slice/i);

    const armSlice = buildMachOSlice({ cputype: CPU_ARM64, codeBytes: 5000, ident: 'arm' });
    armSlice[120] ^= 0xff;
    const tamperedFat = buildFatBinary([
      { cputype: CPU_ARM64, data: armSlice },
      { cputype: CPU_X86_64, data: buildMachOSlice({ cputype: CPU_X86_64, codeBytes: 5000, ident: 'x64' }) },
    ]);
    const tamperedPath = join(tempRoot, 'tampered-fat');
    writeFileSync(tamperedPath, tamperedFat);
    assert.throws(() => verifyMachOFile(tamperedPath, 'arm64'), /page hash|mismatch/i);
  });

  it('rejects unsigned binaries in unversioned frameworks and framework Helpers/', () => {
    const helperDir = join(
      tempRoot,
      'fw-helper.app',
      'Contents',
      'Frameworks',
      'Sample.framework',
      'Versions',
      'A',
      'Helpers',
    );
    const appPath = buildTestAppBundle(tempRoot, { appName: 'fw-helper.app', cputype: CPU_ARM64 });
    mkdirSync(helperDir, { recursive: true });
    writeFileSync(join(helperDir, 'crashpad_handler'), buildMachOSlice({ cputype: CPU_ARM64, signed: false }));
    assert.throws(() => verifyAppBundle({ appPath, arch: 'arm64' }), /crashpad_handler/);

    const unversionedDir = join(tempRoot, 'fw-flat.app', 'Contents', 'Frameworks', 'Flat.framework');
    const flatApp = buildTestAppBundle(tempRoot, { appName: 'fw-flat.app', cputype: CPU_ARM64 });
    mkdirSync(unversionedDir, { recursive: true });
    writeFileSync(join(unversionedDir, 'Flat'), buildMachOSlice({ cputype: CPU_ARM64, signed: false }));
    assert.throws(() => verifyAppBundle({ appPath: flatApp, arch: 'arm64' }), /Flat\.framework\/Flat/);
  });

  it('fails page hash verification when a code byte is tampered', () => {
    const slice = buildMachOSlice({ cputype: CPU_ARM64, codeBytes: 9000 });
    slice[4200] ^= 0xff; // flip a byte in page 1
    assert.throws(() => verifyMachOSlice(slice, 'arm64'), /page hash|mismatch/i);
  });

  it('fails when CPU architecture does not match target arch', () => {
    const x64Slice = buildMachOSlice({ cputype: CPU_X86_64, codeBytes: 5000 });
    assert.throws(() => verifyMachOSlice(x64Slice, 'arm64'), /arch|cputype/i);
  });

  it('fails closed naming a nested helper missing LC_CODE_SIGNATURE', () => {
    const appPath = buildTestAppBundle(tempRoot, { cputype: CPU_ARM64, helperSigned: false });
    assert.throws(
      () => verifyAppBundle({ appPath, arch: 'arm64' }),
      /BitChord Helper/,
    );
  });

  it('rejects corrupt nested binaries even when no Mach-O magic remains', () => {
    for (const [relativePath, contents] of [
      ['Frameworks/BitChord Helper.app/Contents/MacOS/BitChord Helper', ''],
      ['Frameworks/Sample.framework/Versions/A/Sample', 'bad'],
      ['Frameworks/libaudio.dylib', 'invalid header'.repeat(4)],
      ['Resources/app.asar.unpacked/out/native.node', 'bad'],
    ]) {
      const appPath = buildTestAppBundle(mkdtempSync(join(tempRoot, 'corrupt-')));
      writeFileSync(join(appPath, 'Contents', relativePath), contents);
      for (const allowNonAdhoc of [false, true]) {
        assert.throws(() => verifyAppBundle({ appPath, arch: 'arm64', allowNonAdhoc }),
          (error) => error.message.includes(relativePath) && /Mach-O/.test(error.message));
      }
    }
  });

  it('ignores ordinary non-executable files beside helper binaries', () => {
    const appPath = buildTestAppBundle(tempRoot);
    writeFileSync(join(appPath, 'Contents/Frameworks/BitChord Helper.app/Contents/MacOS/NOTICE.txt'), 'notice');
    assert.equal(verifyAppBundle({ appPath, arch: 'arm64' }).binariesChecked, 5);
  });

  it('fails closed when app.asar is missing or empty', () => {
    const missing = buildTestAppBundle(mkdtempSync(join(tempRoot, 'no-asar-')), { createAsar: false });
    assert.throws(() => verifyAppBundle({ appPath: missing, arch: 'arm64' }), /app\.asar/i);

    const empty = buildTestAppBundle(mkdtempSync(join(tempRoot, 'empty-asar-')), { asarContent: '' });
    assert.throws(() => verifyAppBundle({ appPath: empty, arch: 'arm64' }), /app\.asar.*empty/i);
  });

  it('rejects non-ad-hoc flag by default and allows it with allowNonAdhoc', () => {
    const appPath = buildTestAppBundle(tempRoot, { cputype: CPU_ARM64, adhoc: false });
    assert.throws(() => verifyAppBundle({ appPath, arch: 'arm64' }), /ad-hoc/i);

    const allowed = verifyAppBundle({ appPath, arch: 'arm64', allowNonAdhoc: true });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.results.every((r) => r.adhoc === false), true);
  });

  it('still rejects missing LC_CODE_SIGNATURE and tampered page hashes when allowNonAdhoc is true', () => {
    const unsignedSlice = buildMachOSlice({ cputype: CPU_ARM64, signed: false });
    assert.throws(() => verifyMachOSlice(unsignedSlice, 'arm64', { allowNonAdhoc: true }), /LC_CODE_SIGNATURE/);

    const tampered = buildMachOSlice({ cputype: CPU_ARM64, codeBytes: 9000, adhoc: false });
    tampered[4200] ^= 0xff;
    assert.throws(() => verifyMachOSlice(tampered, 'arm64', { allowNonAdhoc: true }), /page hash|mismatch/i);

    const unsignedHelperApp = buildTestAppBundle(mkdtempSync(join(tempRoot, 'unsigned-helper-')), {
      cputype: CPU_ARM64,
      adhoc: false,
      helperSigned: false,
    });
    assert.throws(() => verifyAppBundle({ appPath: unsignedHelperApp, arch: 'arm64', allowNonAdhoc: true }), /BitChord Helper/);
  });

  it('supports CLI exit code 0 and non-zero smoke tests', () => {
    const goodApp = buildTestAppBundle(tempRoot, { cputype: CPU_ARM64 });
    const ok = spawnSync(process.execPath, [SCRIPT_PATH, '--app', goodApp, '--arch', 'arm64'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /BitChord Stability/);

    const badArch = spawnSync(process.execPath, [SCRIPT_PATH, '--app', goodApp, '--arch', 'x64'], { encoding: 'utf8' });
    assert.notEqual(badArch.status, 0);
    assert.match(badArch.stderr, /arch|cputype/i);

    const tampered = readFileSync(join(goodApp, 'Contents', 'MacOS', 'BitChord Stability'));
    tampered[200] ^= 0x01;
    writeFileSync(join(goodApp, 'Contents', 'MacOS', 'BitChord Stability'), tampered);
    const badHash = spawnSync(process.execPath, [SCRIPT_PATH, '--app', goodApp, '--arch', 'arm64'], { encoding: 'utf8' });
    assert.notEqual(badHash.status, 0);
    assert.match(badHash.stderr, /page hash|mismatch/i);
  });
});
