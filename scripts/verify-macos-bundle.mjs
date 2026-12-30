/**
 * Pure Node 24 ESM Mach-O bundle verifier for macOS cross-packaging and
 * nested helper validation.
 *
 * Zero external dependencies (`node:fs`, `node:path`, `node:crypto`, `node:url`).
 *
 * IMPORTANT: This verifies **structural ad-hoc Mach-O integrity only** —
 * NOT Apple Developer ID certificates, notarization, Gatekeeper (`spctl`), or
 * native macOS execution.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MH_MAGIC_64 = 0xcffaedfe;
const FAT_MAGIC = 0xcafebabe;
const CPU_TYPE_ARM64 = 0x0100000c;
const CPU_TYPE_X86_64 = 0x01000007;
const LC_CODE_SIGNATURE = 0x1d;
const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0;
const CSMAGIC_CODEDIRECTORY = 0xfade0c02;
const CSSLOT_CODEDIRECTORY = 0;
const CS_ADHOC = 0x02;
const CS_HASHTYPE_SHA256 = 2;
const SHA256_SIZE = 32;

const ARCH_TO_CPUTYPE = Object.freeze({
  arm64: CPU_TYPE_ARM64,
  x64: CPU_TYPE_X86_64,
  x86_64: CPU_TYPE_X86_64,
});

function expectedCpuType(arch) {
  if (typeof arch !== 'string' || !Object.hasOwn(ARCH_TO_CPUTYPE, arch)) {
    throw new Error(`Invalid --arch "${String(arch)}" (expected arm64, x64, or x86_64).`);
  }
  return ARCH_TO_CPUTYPE[arch];
}

function cpuTypeName(cputype) {
  if (cputype === CPU_TYPE_ARM64) return 'arm64';
  if (cputype === CPU_TYPE_X86_64) return 'x86_64';
  return `0x${cputype.toString(16)}`;
}

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hasMachOMagic(filePath) {
  const header = Buffer.alloc(4);
  const fd = openSync(filePath, 'r');
  try {
    const read = readSync(fd, header, 0, 4, 0);
    if (read < 4) return false;
  } finally {
    closeSync(fd);
  }
  const le = header.readUInt32LE(0);
  const be = header.readUInt32BE(0);
  return le === MH_MAGIC_64 || be === FAT_MAGIC;
}

/**
 * Verifies a single 64-bit little-endian Mach-O slice buffer for [arch] and
 * validates its embedded SHA-256 CodeDirectory page hashes.
 */
export function verifyMachOSlice(slice, arch, { allowNonAdhoc = false } = {}) {
  const targetCpu = expectedCpuType(arch);
  if (!Buffer.isBuffer(slice) && !(slice instanceof Uint8Array)) {
    throw new Error('Mach-O slice must be a Buffer or Uint8Array.');
  }
  const buf = Buffer.isBuffer(slice) ? slice : Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength);
  if (buf.length < 32) {
    throw new Error(`Truncated Mach-O header (${buf.length} bytes).`);
  }
  const magic = buf.readUInt32LE(0);
  if (magic !== MH_MAGIC_64) {
    throw new Error(`Unsupported Mach-O magic 0x${magic.toString(16)} (expected MH_MAGIC_64).`);
  }
  const cputype = buf.readUInt32LE(4);
  if (cputype !== targetCpu) {
    throw new Error(
      `Mach-O CPU arch mismatch: found ${cpuTypeName(cputype)} (cputype 0x${cputype.toString(16)}), expected ${arch}.`,
    );
  }

  const ncmds = buf.readUInt32LE(16);
  const sizeofcmds = buf.readUInt32LE(20);
  const cmdsEnd = 32 + sizeofcmds;
  if (cmdsEnd > buf.length) {
    throw new Error(`Load commands extend past slice end (${cmdsEnd} > ${buf.length}).`);
  }

  let offset = 32;
  let sigCmd = null;
  for (let i = 0; i < ncmds; i++) {
    if (offset + 8 > cmdsEnd) {
      throw new Error(`Truncated load command ${i} at offset ${offset}.`);
    }
    const cmd = buf.readUInt32LE(offset);
    const cmdsize = buf.readUInt32LE(offset + 4);
    if (cmdsize < 8 || offset + cmdsize > cmdsEnd) {
      throw new Error(`Invalid load command size ${cmdsize} at offset ${offset}.`);
    }
    if (cmd === LC_CODE_SIGNATURE) {
      if (cmdsize < 16) {
        throw new Error('Truncated LC_CODE_SIGNATURE load command.');
      }
      sigCmd = {
        dataoff: buf.readUInt32LE(offset + 8),
        datasize: buf.readUInt32LE(offset + 12),
      };
    }
    offset += cmdsize;
  }

  if (!sigCmd) {
    throw new Error('Missing LC_CODE_SIGNATURE load command.');
  }
  const { dataoff, datasize } = sigCmd;
  if (dataoff + datasize > buf.length || datasize < 12) {
    throw new Error(`Invalid LC_CODE_SIGNATURE bounds (dataoff=${dataoff}, datasize=${datasize}, len=${buf.length}).`);
  }

  const sb = buf.subarray(dataoff, dataoff + datasize);
  const sbMagic = sb.readUInt32BE(0);
  if (sbMagic !== CSMAGIC_EMBEDDED_SIGNATURE) {
    throw new Error(`Invalid signature superblob magic 0x${sbMagic.toString(16)}.`);
  }
  const sbLength = sb.readUInt32BE(4);
  const sbCount = sb.readUInt32BE(8);
  if (sbLength < 12 || sbLength > sb.length || 12 + sbCount * 8 > sbLength) {
    throw new Error(`Invalid signature superblob bounds (length=${sbLength}, count=${sbCount}).`);
  }

  let cdOffset = null;
  for (let i = 0; i < sbCount; i++) {
    const idxPos = 12 + i * 8;
    const slotType = sb.readUInt32BE(idxPos);
    const slotOffset = sb.readUInt32BE(idxPos + 4);
    if (slotType === CSSLOT_CODEDIRECTORY) {
      cdOffset = slotOffset;
      break;
    }
  }
  if (cdOffset === null) {
    throw new Error('Missing CSSLOT_CODEDIRECTORY in signature superblob.');
  }
  if (cdOffset + 44 > sbLength) {
    throw new Error(`Truncated CodeDirectory header at superblob offset ${cdOffset}.`);
  }

  const cd = sb.subarray(cdOffset, sbLength);
  const cdMagic = cd.readUInt32BE(0);
  if (cdMagic !== CSMAGIC_CODEDIRECTORY) {
    throw new Error(`Invalid CodeDirectory magic 0x${cdMagic.toString(16)}.`);
  }
  const cdLength = cd.readUInt32BE(4);
  if (cdLength < 44 || cdLength > cd.length) {
    throw new Error(`Invalid CodeDirectory length ${cdLength}.`);
  }
  const flags = cd.readUInt32BE(12);
  const adhoc = (flags & CS_ADHOC) !== 0;
  if (!adhoc && !allowNonAdhoc) {
    throw new Error('CodeDirectory is missing the ad-hoc flag (CS_ADHOC); pass --allow-non-adhoc to permit.');
  }

  const hashOffset = cd.readUInt32BE(16);
  const nCodeSlots = cd.readUInt32BE(28);
  const codeLimit = cd.readUInt32BE(32);
  const hashSize = cd.readUInt8(36);
  const hashType = cd.readUInt8(37);
  const pageShift = cd.readUInt8(39);

  if (codeLimit !== dataoff) {
    throw new Error(`CodeDirectory codeLimit (${codeLimit}) does not match LC_CODE_SIGNATURE dataoff (${dataoff}).`);
  }
  if (hashType !== CS_HASHTYPE_SHA256 || hashSize !== SHA256_SIZE) {
    throw new Error(`Unsupported CodeDirectory hash algorithm (hashType=${hashType}, hashSize=${hashSize}; expected SHA-256).`);
  }
  if (pageShift <= 0 || pageShift > 16) {
    throw new Error(`Invalid CodeDirectory pageSize shift ${pageShift} (expected 1..16).`);
  }

  const pageSize = 1 << pageShift;
  const expectedSlots = Math.ceil(codeLimit / pageSize);
  if (nCodeSlots !== expectedSlots) {
    throw new Error(`CodeDirectory nCodeSlots (${nCodeSlots}) does not match expected ${expectedSlots}.`);
  }
  if (hashOffset + nCodeSlots * SHA256_SIZE > cdLength) {
    throw new Error('CodeDirectory hash slots extend past CodeDirectory length.');
  }

  for (let i = 0; i < nCodeSlots; i++) {
    const start = i * pageSize;
    const end = Math.min(start + pageSize, codeLimit);
    const actual = createHash('sha256').update(buf.subarray(start, end)).digest();
    const expected = cd.subarray(hashOffset + i * SHA256_SIZE, hashOffset + (i + 1) * SHA256_SIZE);
    if (!timingSafeEqual(actual, expected)) {
      throw new Error(`SHA-256 page hash mismatch at page ${i} (bytes ${start}..${end}).`);
    }
  }

  return {
    archOk: true,
    signed: true,
    adhoc,
    pagesVerified: nCodeSlots,
  };
}

/**
 * Verifies a Mach-O 64-bit file or universal fat binary on disk for [arch].
 */
export function verifyMachOFile(filePath, arch, { allowNonAdhoc = false } = {}) {
  const targetCpu = expectedCpuType(arch);
  const buf = readFileSync(filePath);
  if (buf.length < 8) {
    throw new Error(`File too small to be Mach-O (${buf.length} bytes): ${filePath}`);
  }

  const beMagic = buf.readUInt32BE(0);
  if (beMagic === FAT_MAGIC) {
    const nfat = buf.readUInt32BE(4);
    if (nfat === 0 || nfat > 64 || 8 + nfat * 20 > buf.length) {
      throw new Error(`Invalid fat binary header (nfat=${nfat}): ${filePath}`);
    }
    let matchedSlice = null;
    for (let i = 0; i < nfat; i++) {
      const pos = 8 + i * 20;
      const cputype = buf.readUInt32BE(pos);
      const offset = buf.readUInt32BE(pos + 8);
      const size = buf.readUInt32BE(pos + 12);
      if (offset + size > buf.length) {
        throw new Error(`Fat binary slice ${i} extends past file end: ${filePath}`);
      }
      if (cputype === targetCpu) {
        matchedSlice = buf.subarray(offset, offset + size);
        break;
      }
    }
    if (!matchedSlice) {
      throw new Error(`Fat binary is missing required ${arch} slice: ${filePath}`);
    }
    return verifyMachOSlice(matchedSlice, arch, { allowNonAdhoc });
  }

  return verifyMachOSlice(buf, arch, { allowNonAdhoc });
}

function readMainExecutableFromPlist(infoPlistPath) {
  const plist = readFileSync(infoPlistPath, 'utf8');
  const match = /<key>\s*CFBundleExecutable\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/.exec(plist);
  if (!match || !match[1]) {
    throw new Error(`Could not find CFBundleExecutable in ${infoPlistPath}`);
  }
  return match[1];
}

function classifyCandidate(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  if (/\.node$/i.test(normalized)) return 'node';
  if (/\.dylib$/i.test(normalized)) return 'dylib';
  if (/\.framework\/Versions\/[^/]+\/Helpers\/[^/]+$/.test(normalized)) return 'helper';
  if (/\.framework\/(?:Versions\/[^/]+\/)?([^/]+)$/.test(normalized)) {
    const parts = normalized.split('/');
    const fwPart = [...parts].reverse().find((p) => p.endsWith('.framework'));
    if (fwPart && parts[parts.length - 1] === fwPart.slice(0, -'.framework'.length)) {
      return 'framework';
    }
    return null;
  }
  if (/\.app\/Contents\/MacOS\/[^/]+$/.test(normalized)) return 'helper';
  return null;
}

/**
 * Verifies a macOS `.app` bundle structurally for [arch]: `app.asar`, main
 * executable from `Info.plist`, and nested Mach-O helpers/frameworks/dylibs/node
 * addons. Skips symlinks while counting them.
 */
export function verifyAppBundle({ appPath, arch, allowNonAdhoc = false, mainExec = undefined }) {
  expectedCpuType(arch);
  if (!appPath || typeof appPath !== 'string') {
    throw new Error('Missing required --app <path/to/App.app>.');
  }
  const resolvedApp = resolve(appPath);
  const appStat = lstatSync(resolvedApp);
  if (appStat.isSymbolicLink() || !appStat.isDirectory()) {
    throw new Error(`Bundle path is not a regular directory: ${resolvedApp}`);
  }

  const contentsDir = join(resolvedApp, 'Contents');
  const asarPath = join(contentsDir, 'Resources', 'app.asar');
  let asarStat;
  try {
    asarStat = lstatSync(asarPath);
  } catch {
    throw new Error(`Missing Contents/Resources/app.asar in ${resolvedApp}`);
  }
  if (asarStat.isSymbolicLink() || !asarStat.isFile()) {
    throw new Error(`Contents/Resources/app.asar is not a regular file in ${resolvedApp}`);
  }
  if (asarStat.size <= 0) {
    throw new Error(`Contents/Resources/app.asar is empty in ${resolvedApp}`);
  }

  const execName = mainExec ?? readMainExecutableFromPlist(join(contentsDir, 'Info.plist'));
  const mainExecPath = join(contentsDir, 'MacOS', execName);
  const mainRel = relative(resolvedApp, mainExecPath);
  const results = [];
  const errors = [];
  let skippedSymlinks = 0;

  try {
    const mainStat = lstatSync(mainExecPath);
    if (mainStat.isSymbolicLink() || !mainStat.isFile()) {
      throw new Error(`Main executable is not a regular file: ${mainRel}`);
    }
    const check = verifyMachOFile(mainExecPath, arch, { allowNonAdhoc });
    results.push({ relPath: mainRel, kind: 'main', ...check, errors: [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ relPath: mainRel, kind: 'main', archOk: false, signed: false, adhoc: false, pagesVerified: 0, errors: [message] });
    errors.push(`${mainRel}: ${message}`);
  }

  const walk = (dir) => {
    for (const name of readdirSync(dir).sort(asciiCompare)) {
      const fullPath = join(dir, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        skippedSymlinks++;
        continue;
      }
      if (stat.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!stat.isFile() || fullPath === mainExecPath) continue;

      const relPath = relative(resolvedApp, fullPath);
      const kind = classifyCandidate(relPath);
      if (!kind) continue;
      // A damaged header must not hide a known binary. Only ignore non-executable
      // sidecars beside the helper, never the helper named for its .app bundle.
      if (kind === 'helper' && !(stat.mode & 0o111)) {
        const bundleName = basename(resolve(dir, '../..'), '.app');
        if (name !== bundleName && !hasMachOMagic(fullPath)) continue;
      }

      try {
        const check = verifyMachOFile(fullPath, arch, { allowNonAdhoc });
        results.push({ relPath, kind, ...check, errors: [] });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ relPath, kind, archOk: false, signed: false, adhoc: false, pagesVerified: 0, errors: [message] });
        errors.push(`${relPath}: ${message}`);
      }
    }
  };
  walk(contentsDir);

  if (errors.length > 0) {
    throw new Error(`macOS bundle verification failed for ${basename(resolvedApp)} (${arch}):\n${errors.join('\n')}`);
  }

  const pagesVerified = results.reduce((sum, item) => sum + item.pagesVerified, 0);
  return {
    ok: true,
    appPath: resolvedApp,
    arch,
    mainExecutable: mainRel,
    binariesChecked: results.length,
    pagesVerified,
    skippedSymlinks,
    results,
  };
}

function parseArgs(argv) {
  const options = {
    app: undefined,
    arch: undefined,
    mainExec: undefined,
    allowNonAdhoc: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-non-adhoc') {
      options.allowNonAdhoc = true;
      continue;
    }
    const readValue = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      return next;
    };
    switch (arg) {
      case '--app':
        options.app = readValue();
        break;
      case '--arch':
        options.arch = readValue();
        break;
      case '--main-exec':
        options.mainExec = readValue();
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const summary = verifyAppBundle({
    appPath: options.app,
    arch: options.arch,
    mainExec: options.mainExec,
    allowNonAdhoc: options.allowNonAdhoc,
  });
  console.log(
    `verify-macos-bundle: ok ${basename(summary.appPath)} (${summary.arch}): ` +
      `${summary.binariesChecked} binaries, ${summary.pagesVerified} pages verified, ` +
      `${summary.skippedSymlinks} symlinks skipped`,
  );
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
