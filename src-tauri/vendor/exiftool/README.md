# Bundled ExifTool Runtime

This directory holds the platform-specific ExifTool runtime staged at build/dev time by `scripts/prepare-exiftool.mjs` and bundled into the desktop app via `tauri.conf.json` (`bundle.resources`).

- **macOS / Linux:** Pure-Perl `Image::ExifTool` (`exiftool` + `lib/`), invoked via `/usr/bin/perl` (or `perl`).
- **Windows:** Official standalone `exiftool.exe` + `exiftool_files/` (includes portable Strawberry Perl runtime).

Runtime files staged here are ignored by Git; keep this `README.md` so the resource directory always exists for `cargo check` / `cargo test`.
