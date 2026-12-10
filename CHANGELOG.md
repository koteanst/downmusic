# Changelog

## [0.1.1] - 2026-12-10

### Added

- Add a GitHub Releases update channel to the signed Windows x64 installer. Check for newer versions at startup and offer an explicit install action with the release notes in the app.
- Sign the NSIS installer with Tauri's updater key and generate a `latest.json` manifest for version discovery and signature verification. Publish a portable EXE as a separate download for quick testing.
- Add a required English commit body and a documented commit type and scope format. Validate new commit messages in Windows CI.
- Add contributor instructions and templates for commit messages, annotated tags, and detailed GitHub Release notes.

### Changed

- Organize React entry points, feature models, and update UI in separate application and feature directories. Group the Rust catalog, library, and update code by responsibility.
- Build the portable EXE and signed installer in the release workflow. Validate the package versions and the annotated tag before creating a draft release.

### Upgrade

- Install the signed Windows x64 installer from this release to join the update channel. Earlier 0.1.0 builds and standalone portable executables are updated by downloading a newer file.
- The app waits for current downloads to finish before offering installation. Windows closes the running app during installation.

## [0.1.0] - 2026-12-10

### Added

- Search Jamendo using an application Client ID and select multiple downloadable tracks. Download up to four files concurrently with individual outcomes.
- Filter the catalog to FLAC and verify the downloaded format. Offer source MP3 as a fallback when lossless filtering is disabled.
- Embed cover artwork and available metadata in FLAC and MP3. Verify that tags persist and keep the original audio frames.
- Export a UTF-8 M3U8 playlist with relative file paths. Add the source files to a crate through the Serato DJ Files panel.
- Provide both a Windows x64 installer and a standalone executable for portable testing.
