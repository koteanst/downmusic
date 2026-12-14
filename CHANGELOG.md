# Changelog

## [Unreleased]

### Added

- Search Spotidown by text or Spotify link and queue tracks, albums and public playlist results. Select individual rows, stop between requests, retry unfinished rows and export successful entries in playlist order.
- Embed the adapted MIT-licensed Spotidown runner in the desktop app. This option requires Node.js 22+ and Edge or Chrome on Windows. Public results can be incomplete. Use authorized Spotify import to enumerate accessible pages.
- Check the returned Spotify ID, MP3 format and duration, write available tags and cover art before publishing a file, and preserve existing files. The source supplies lossy audio and can rate-limit or reject requests.
- Show a new animated waveform, sidebar, recent searches and reduced-motion support. Read local audio bitrate and sample rate and offer both fields in exports.

- Search iTunes Store and MusicBrainz without an account and search Spotify with its official OAuth login.
- Import accessible Spotify playlists and match their track order to local audio files.
- Run a separately installed spotDL or streamrip executable for supported download links.
- Browse music by folder and calculate BPM and Camelot key from local audio.
- Export selected fields as JSON, text, CSV or TSV, and export local files in M3U8 playlists.

## [0.1.2] - 2026-12-10

### Added

- Publish the first signed Windows x64 release. Installed copies check GitHub Releases at startup and offer installation with the release notes shown in the app.
- Include a standalone Windows executable for quick testing and an NSIS installer for joining the update channel.

### Fixed

- Include the JSON dependency required for Tauri to compile the updater configuration into the signed Windows installer. The 0.1.1 tag records the initial implementation and has no published installer.

### Changed

- Include the catalog, library, and update module layout introduced in 0.1.1, plus the English Git commit convention and detailed release templates.

### Upgrade

- Install the signed NSIS package from this release to receive future updates in the app. Replace portable and 0.1.0 builds by downloading the appropriate file from GitHub Releases.
- The update prompt is available when downloads are idle. Windows closes the running app during installation.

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
