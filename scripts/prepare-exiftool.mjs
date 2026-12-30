#!/usr/bin/env node
/**
 * Stages a self-contained ExifTool runtime into `src-tauri/vendor/exiftool/`
 * so packaged desktop builds (macOS .dmg, Windows .exe, Linux .deb/.AppImage)
 * and `tauri dev` work out-of-the-box with zero external `exiftool` install.
 *
 * - macOS / Linux: Pinned official `exiftool/exiftool` GitHub tag tarball (pure Perl),
 *   SHA-256 verified, non-executable file modes (0644) for clean macOS codesign/notarization,
 *   executed via `/usr/bin/perl` or `perl`.
 * - Windows: Official standalone 64-bit `exiftool.exe` + `exiftool_files/` bundle
 *   (includes portable Perl DLL/exe so clean Windows PCs need nothing installed).
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const VENDOR_DIR = path.join(ROOT_DIR, "src-tauri", "vendor", "exiftool");

const PERL_EXIFTOOL_VERSION = "13.71";
const PERL_TARBALL_URL = `https://github.com/exiftool/exiftool/archive/refs/tags/${PERL_EXIFTOOL_VERSION}.tar.gz`;
const PERL_TARBALL_SHA256 =
  "271030b6882de268b7a6b45d62289b549b1560bb2803df135c421b78f62856c7";

const WIN_PINNED_VERSION = "13.71";
const WIN_PINNED_SHA256 =
  "5f3fbd6803f8e5850aa7c998e3d482b7c3cd6bd2729d642cfa3d7fd85953bd09";

const targetPlatform =
  process.env.POM_EXIFTOOL_PLATFORM || process.platform;
const isWindows = targetPlatform === "win32";
const STAMP_FILE = path.join(VENDOR_DIR, "VERSION.txt");

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "PicturesOnMap-Build/1.0" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${res.statusText}) for ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
}

function cleanVendorDirExceptReadme() {
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  for (const entry of fs.readdirSync(VENDOR_DIR)) {
    if (entry === "README.md") continue;
    fs.rmSync(path.join(VENDOR_DIR, entry), { recursive: true, force: true });
  }
}

function pruneOptionalBulk(exifToolLibDir) {
  if (!fs.existsSync(exifToolLibDir)) return;
  for (const rel of ["Lang", "Geolocation.dat", "Geolocation.pm"]) {
    fs.rmSync(path.join(exifToolLibDir, rel), { recursive: true, force: true });
  }
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.name.endsWith(".pod")) {
        fs.rmSync(full, { force: true });
      }
    }
  };
  walk(exifToolLibDir);
}

function normalizeResourcePermissions(dir) {
  if (process.platform === "win32") return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      fs.chmodSync(full, 0o755);
      normalizeResourcePermissions(full);
    } else {
      // Keep non-executable (0644) inside Contents/Resources so macOS codesign
      // and Apple notarization seal them as data resources rather than nested executables.
      fs.chmodSync(full, 0o644);
    }
  }
}

function findPerlBin() {
  for (const candidate of ["/usr/bin/perl", "perl"]) {
    try {
      execFileSync(candidate, ["-e", "exit 0"], { stdio: "ignore" });
      return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

function isAlreadyPrepared() {
  if (!fs.existsSync(STAMP_FILE)) return false;
  const stamp = fs.readFileSync(STAMP_FILE, "utf8").trim();
  if (isWindows) {
    return (
      stamp.startsWith("win32-") &&
      fs.existsSync(path.join(VENDOR_DIR, "exiftool.exe")) &&
      fs.existsSync(
        path.join(VENDOR_DIR, "exiftool_files", "exiftool.pl"),
      )
    );
  }
  return (
    stamp === `perl-${PERL_EXIFTOOL_VERSION}` &&
    fs.existsSync(path.join(VENDOR_DIR, "exiftool")) &&
    fs.existsSync(path.join(VENDOR_DIR, "lib", "Image", "ExifTool.pm"))
  );
}

async function preparePerlBundle() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pom-exiftool-"));
  try {
    const tarPath = path.join(tmpDir, `exiftool-${PERL_EXIFTOOL_VERSION}.tar.gz`);
    console.log(
      `[prepare-exiftool] Downloading ExifTool ${PERL_EXIFTOOL_VERSION} (pure Perl)...`,
    );
    await downloadFile(PERL_TARBALL_URL, tarPath);

    const actualHash = sha256File(tarPath);
    if (actualHash !== PERL_TARBALL_SHA256) {
      throw new Error(
        `SHA-256 mismatch for ExifTool ${PERL_EXIFTOOL_VERSION}: expected ${PERL_TARBALL_SHA256}, got ${actualHash}`,
      );
    }

    const extractDir = path.join(tmpDir, "extracted");
    fs.mkdirSync(extractDir, { recursive: true });
    execFileSync("tar", ["-xzf", tarPath, "-C", extractDir, "--strip-components=1"], {
      stdio: "inherit",
    });

    cleanVendorDirExceptReadme();
    fs.copyFileSync(
      path.join(extractDir, "exiftool"),
      path.join(VENDOR_DIR, "exiftool"),
    );
    if (fs.existsSync(path.join(extractDir, "LICENSE"))) {
      fs.copyFileSync(
        path.join(extractDir, "LICENSE"),
        path.join(VENDOR_DIR, "LICENSE"),
      );
    }
    fs.cpSync(path.join(extractDir, "lib"), path.join(VENDOR_DIR, "lib"), {
      recursive: true,
    });

    pruneOptionalBulk(path.join(VENDOR_DIR, "lib", "Image", "ExifTool"));
    normalizeResourcePermissions(VENDOR_DIR);

    const perl = findPerlBin();
    if (perl) {
      const cleanEnv = { ...process.env };
      delete cleanEnv.PERL5OPT;
      delete cleanEnv.PERL5LIB;
      delete cleanEnv.PERLLIB;
      const ver = execFileSync(
        perl,
        ["-I", path.join(VENDOR_DIR, "lib"), path.join(VENDOR_DIR, "exiftool"), "-ver"],
        { encoding: "utf8", env: cleanEnv },
      ).trim();
      if (ver !== PERL_EXIFTOOL_VERSION) {
        throw new Error(
          `Bundled ExifTool version check failed: expected ${PERL_EXIFTOOL_VERSION}, got ${ver}`,
        );
      }
      console.log(`[prepare-exiftool] Verified bundled ExifTool ${ver} via ${perl}`);
    }

    fs.writeFileSync(STAMP_FILE, `perl-${PERL_EXIFTOOL_VERSION}\n`, "utf8");
    normalizeResourcePermissions(VENDOR_DIR);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function extractZip(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  const rootResolved = path.resolve(destDir);
  fs.mkdirSync(rootResolved, { recursive: true });

  let eocd = -1;
  const minSearch = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minSearch; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error(`Invalid ZIP archive (missing EOCD): ${zipPath}`);
  }

  const totalEntries = buf.readUInt16LE(eocd + 10);
  let cdPos = buf.readUInt32LE(eocd + 16);

  for (let idx = 0; idx < totalEntries; idx++) {
    if (buf.readUInt32LE(cdPos) !== 0x02014b50) {
      throw new Error(`Corrupt ZIP central directory entry at ${cdPos}`);
    }
    const method = buf.readUInt16LE(cdPos + 10);
    const compSize = buf.readUInt32LE(cdPos + 20);
    const nameLen = buf.readUInt16LE(cdPos + 28);
    const extraLen = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const localHeaderOffset = buf.readUInt32LE(cdPos + 42);
    const rawName = buf
      .subarray(cdPos + 46, cdPos + 46 + nameLen)
      .toString("utf8")
      .replace(/\\/g, "/");
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (!rawName || rawName === "/") continue;
    const outPath = path.resolve(rootResolved, rawName);
    if (outPath !== rootResolved && !outPath.startsWith(rootResolved + path.sep)) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }

    if (rawName.endsWith("/")) {
      fs.mkdirSync(outPath, { recursive: true });
      continue;
    }

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local header at ${localHeaderOffset}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);

    let fileBytes;
    if (method === 0) {
      fileBytes = compData;
    } else if (method === 8) {
      fileBytes = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${rawName}`);
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, fileBytes);
  }
}

async function prepareWindowsBundle() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pom-exiftool-win-"));
  try {
    let ver = WIN_PINNED_VERSION;
    let zipPath = path.join(tmpDir, `exiftool-${ver}_64.zip`);
    const pinnedUrl = `https://downloads.sourceforge.net/project/exiftool/exiftool-${ver}_64.zip`;

    try {
      console.log(
        `[prepare-exiftool] Downloading Windows standalone ExifTool ${ver}...`,
      );
      await downloadFile(pinnedUrl, zipPath);
      const actualHash = sha256File(zipPath);
      if (actualHash !== WIN_PINNED_SHA256) {
        throw new Error(
          `SHA-256 mismatch for Windows ExifTool ${ver}: expected ${WIN_PINNED_SHA256}, got ${actualHash}`,
        );
      }
    } catch (pinnedErr) {
      console.warn(
        `[prepare-exiftool] Pinned Windows package unavailable (${pinnedErr.message}); querying exiftool.org/ver.txt...`,
      );
      const verRes = await fetch("https://exiftool.org/ver.txt");
      if (!verRes.ok) throw pinnedErr;
      const liveVer = (await verRes.text()).trim();
      if (!/^\d+\.\d+$/.test(liveVer)) throw pinnedErr;
      ver = liveVer;
      zipPath = path.join(tmpDir, `exiftool-${ver}_64.zip`);
      await downloadFile(
        `https://downloads.sourceforge.net/project/exiftool/exiftool-${ver}_64.zip`,
        zipPath,
      );
    }

    const extractDir = path.join(tmpDir, "extracted");
    extractZip(zipPath, extractDir);

    const entries = fs.readdirSync(extractDir, { withFileTypes: true });
    const innerDir =
      entries.length === 1 && entries[0].isDirectory()
        ? path.join(extractDir, entries[0].name)
        : extractDir;

    const exeSrc = fs.existsSync(path.join(innerDir, "exiftool(-k).exe"))
      ? path.join(innerDir, "exiftool(-k).exe")
      : path.join(innerDir, "exiftool.exe");
    const filesSrc = path.join(innerDir, "exiftool_files");
    if (!fs.existsSync(exeSrc) || !fs.existsSync(filesSrc)) {
      throw new Error("Unexpected Windows ExifTool zip layout");
    }

    cleanVendorDirExceptReadme();
    fs.copyFileSync(exeSrc, path.join(VENDOR_DIR, "exiftool.exe"));
    fs.cpSync(filesSrc, path.join(VENDOR_DIR, "exiftool_files"), {
      recursive: true,
    });
    pruneOptionalBulk(
      path.join(VENDOR_DIR, "exiftool_files", "lib", "Image", "ExifTool"),
    );

    if (process.platform === "win32") {
      const outVer = execFileSync(
        path.join(VENDOR_DIR, "exiftool.exe"),
        ["-ver"],
        { encoding: "utf8" },
      ).trim();
      console.log(`[prepare-exiftool] Verified Windows ExifTool ${outVer}`);
    }

    fs.writeFileSync(STAMP_FILE, `win32-${ver}\n`, "utf8");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  if (isAlreadyPrepared()) {
    console.log(
      `[prepare-exiftool] Bundled ExifTool already staged (${fs.readFileSync(STAMP_FILE, "utf8").trim()})`,
    );
    return;
  }
  if (isWindows) {
    await prepareWindowsBundle();
  } else {
    await preparePerlBundle();
  }
}

main().catch((err) => {
  console.error("[prepare-exiftool] Failed:", err);
  process.exit(1);
});
