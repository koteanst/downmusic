# Changelog

## [Unreleased]

## [0.5.2] - 2026-12-29

### Fixed

- Distinguish an unsubmitted provider request from a request that timed out, a browser-reported network failure, an HTTP denial, empty or HTML responses, invalid JSON, and unexpected response structure.
- Bound the file-response wait, clean up request listeners on completion or cancellation, and retry only ordinary pre-submission transient search failures once. Never retry access denials or malformed responses automatically.

### Added

- Show per-item provider diagnostics in Settings → Journal: stage, reason, HTTP status when available, elapsed time, batch and attempt. Copy the visible journal entries for troubleshooting.
- Keep diagnostics local and structured; do not expose raw provider responses, links, tokens, cookies, or track names in the journal.
- Test failure handling with synthetic browser responses, and verify the journal in the Windows browser smoke test.

### Upgrade

- Install the signed update without reinstalling the local music library. Connectivity and provider availability still depend on the network and external service; no access restrictions are bypassed.

## [0.5.1] - 2026-12-24

### Fixed

- Allocate readable columns for source results, playlist matches and transfer reports at desktop and minimum window widths, rather than inheriting the global narrow row-number column.
- Add a visible **Выбрать всё** control above both source result lists. Bulk selection only includes eligible unique results and unambiguous exact playlist matches, and displays the selected count.
- Clarify that external tools are optional separately installed executables and add a shortcut from Downloads to built-in sources.

### Upgrade

- Update with the existing signed installer. Music files and preferences remain intact; no download engine or source permissions have changed.

## [0.5.0] - 2026-12-23

### Added

- Open **Источники** to search author-enabled Audius original downloads or the Jamendo catalog (FLAC or MP3). Select an original, lossless container or a specific file format. Spotidown remains available through the existing Search workspace.
- Search a specific artist and song, paste a list in Artist | Title format, or send an imported Spotify playlist to the source workspace. Compare title, artist and known duration and display missing or different versions; only unambiguous exact matches are added in bulk.
- Select up to 100 tracks for original-file downloads, or up to eight for temporary end-to-end transfer tests with 1, 4 and 8 concurrent jobs. Show throughput, successful bytes, elapsed time, individual errors and a session history. Tests discard temporary files and stop new waves at HTTP 429.
- Recheck author download permission before retrieving a track, reject unexpected formats and private mirror addresses, preserve original bytes and save source attribution in a sidecar. Existing files are not overwritten.

### Changed

- Support standard system-trusted TLS certificates without disabling validation. Add native source tests and a Windows browser workspace test using synthetic IPC fixtures.

### Upgrade

- Update with the signed installer. The existing library and settings are preserved. Alternative catalogs do not guarantee availability of tracks from Spotify; an original FLAC container is not proof of the mastering source. Live Audius mirror access depends on network and DNS availability.

## [0.4.1] - 2026-12-23

### Fixed

- Recover from browser startup or tab creation failures by trying another installed Edge or Chrome. Discover per-user installations, bound startup attempts, and close only the background processes owned by the app.
- Prevent overlapping browser bridge launches from simultaneous search and download operations. Keep group tabs available for parallel work.
- Report distinct, sanitized browser startup failure reasons rather than telling users to close their own browser windows. Windows CI verifies browser fallback using local pages without contacting the external service.

### Upgrade

- Install through Settings → Updates or the signed Windows installer. Local files and preferences remain unchanged. If all installed browsers are blocked by machine policy or fail to start, the error lists the reason category for each attempted installation.

## [0.4.0] - 2026-12-22

### Added

- Open **Анализ** to search the local music library and visualize decoded audio as a waveform. Play, seek, and jump to estimated sound changes without sending audio to a server.
- Estimate BPM, show a constant-tempo 4/4 grid of 8, 16, or 32 bars, and correct the phrase origin at the playhead. Energy-change markers are suggestions, not recognized verses or choruses. If tempo is uncertain, the waveform remains available without the grid.

### Changed

- Check the selected library before built-in playlist and quick downloads. Reuse unambiguous readable recordings, show the already-downloaded count, and preserve repeat positions and paths in M3U8 playlists. Uncertain versions and incomplete files are not silently treated as complete.
- Remove ordinary comments from new app-owned MP3 and FLAC files. Preserve source, license/attribution, existing artwork, audio frames, and technical playback metadata. Existing files are not rewritten.
- Test local reuse, tag cleanup, waveform processing, and Windows portable packaging with synthetic audio fixtures.

### Upgrade

- Installed Windows x64 builds can update through the signed GitHub release. The music folder, existing files and preferences remain unchanged. The portable EXE is also available.
- External spotDL and streamrip retain their own download and metadata handling. MP3 completeness without a frame count is approximate when the original duration is known; ambiguous files require manual review.
- Phrase markers assume a steady tempo and 4/4. Verify phrasing by listening, particularly on recordings with tempo changes or unusual meter.

## [0.3.0] - 2026-12-15

### Added

- Integrate minimize, maximize, restore and close controls into the section header. Drag the header to move the window or double-click to toggle maximization.
- Keep navigation and window controls visible while scrolling. Separate the workspace from the shared sidebar and title bar with a rounded border.
- Play local tracks by clicking their artwork or initials in the library. Click again to pause or resume. The bottom player stays visible across tabs and offers seeking, elapsed time, volume, mute, previous and next controls.
- Follow the current library folder and search results during playback. Advance automatically until the end of the list. Stream audio in bounded ranges from the selected local file. Format support depends on WebView2.
- Save individual MP3s or selected tracks directly from Spotidown search and Spotify results. Set the default folder in Settings → General. The app remembers it across restarts. Each queued track keeps its original folder.
- Show queued, downloading, completed and failed tracks with artwork in Downloads. Retry failed tracks and resume after rate limiting with one transfer at a time. Queue history lasts for the current session.
- Select tracks in search and the library by clicking rows or dragging across a range. Drag back to shrink it. Keep artwork and action buttons independent.
- Choose a recent or new destination and one to eight parallel transfers before starting a search batch. Retain the default folder for single-click downloads.
- Adjust player volume with the mouse wheel in two-point steps. Apply a quadratic gain curve for finer control at low levels.
- Use Ctrl plus, Ctrl minus and Ctrl zero to change or reset the interface scale. Remember the preferred scale and constrain it to available logical window width.
- Expand Settings in the sidebar. Manage the default music folder and zoom under General and check for updates under Updates. Show a dismissible prompt on startup when a newer version is available.

### Changed

- Align the section heading with evenly padded workspace panels. Use a single music note design for the header and Windows icon. Allow window dragging from the entire logo.
- Fill wide windows and expand the library table to use available height. Keep space for the player and export controls.
- Allow up to eight concurrent Spotidown transfers in manual and batch downloads. Keep three as the default.
- Group Spotify, Jamendo and the diagnostic journal under Settings. Keep manual download tools available in Downloads.
- Use rounded checkboxes with keyboard focus and reduced-motion support across the app.

### Upgrade

- Installed Windows x64 builds can update through the signed GitHub release. Portable users can replace the previous executable with the new portable build. Existing library files and download folder preferences are preserved.

## [0.2.2] - 2026-12-15

### Added

- Recognize each track by the artwork next to its title in the local library. Downmusic reads embedded JPEG, PNG and WebP images on demand and prefers the front cover. Missing, unsupported, oversized or unreadable artwork falls back to a colored tile with initials.
- Browse artwork offline without sending track names or file paths to an external service. Thumbnails load for visible rows and release their image URLs when scrolled out of view. The library does not modify audio files to display covers.
- Select one, two or three simultaneous Spotidown tracks. The default is three. The queue displays elapsed time and the local journal records group outcomes.

- Upgrading from 0.2.0 also adds the local Journal with operation timings, error codes, retry filtering and log rotation. Spotidown retries transient searches once and offers a metadata-only iTunes Store fallback. Version 0.2.1 was a draft.

### Performance

- Share one browser per group, resolve tracks in separate tabs and transfer the audio in parallel. Buffer disk writes and reuse embedded JPEG or PNG front covers when available.
- Download each distinct Spotify track once per queue run while preserving duplicate entries and the original order in M3U8 exports. Retry unfinished entries without resending successful tracks.

### Fixed

- Check form readiness in background tabs without depending on animation frames. Stop after the active group on request and pause before scheduling another group after HTTP 429. If the service limits requests, wait and resume with one track at a time.

### Upgrade

- Installed Windows x64 builds check for updates at startup. Choose **Установить 0.2.2** to apply the signed update. For a first installation use **Downmusic_0.2.2_x64-setup.exe**. The portable executable is a separate download without automatic updates.
- No library migration is needed. Spotidown still requires Node.js 22+ and Edge or Chrome. Availability, speed and MP3 quality depend on the provider and network.

## [0.2.1] - 2026-12-14

### Added

- Open **Журнал** to inspect the last 500 events for search, downloads, Spotify login, library scans, audio analysis, exports and updates. Review elapsed time, filter failures and retries, open the log folder or clear both files after confirmation.
- Keep diagnostics on the device in two rotating JSON Lines files with a 512 KiB rotation threshold. Events contain timestamps, app version, operation, outcome, duration and optional numeric codes. Search terms, links, tokens, file paths and raw exceptions are excluded. Search history remains separate.
- Identify Spotidown failures by stage, including browser startup, network connectivity, form loading, response timeout, HTTP status, metadata parsing and MP3 processing.

### Fixed

- Wait for a visible search form and recognize Spotidown POST responses with query parameters or trailing slashes. Retry a transient search failure once and respect HTTP 429 responses.
- Clear stale search results after a failed new search. Offer a separate iTunes Store metadata search when a text search fails.

### Upgrade

- Installed Windows x64 builds check for updates at startup. Portable users need to download the new executable separately.
- Spotidown downloads can still fail even when search succeeds. This version improves diagnostics and does not guarantee MP3 availability. If a download fails, check **Журнал** for its time and diagnostic code.

## [0.2.0] - 2026-12-14

### Added

- Search by artist, title or Spotify link with Spotidown. Review covers, albums and durations, select individual results or queue the full list. Reuse or clear the last five text searches stored on this device.
- Search iTunes Store and MusicBrainz without an account. Sign in to Spotify through the browser with PKCE to search its catalog and import every accessible page of a playlist. Review skipped entries and match local files by artist, title and duration before exporting them in playlist order.
- Download MP3 files into named collections with the integrated [Spotidown adapter](https://github.com/ferrymehdi/spotidown). Follow progress per track, stop after the current request, retry unfinished entries while the queue is open, and export successful entries to M3U8. Repeated tracks retain their playlist positions.
- Use separately installed spotDL for Spotify links matched on YouTube Music, or streamrip for Qobuz, TIDAL, Deezer and SoundCloud. These tools use their own configuration and account permissions.
- Browse nested music folders, filter local tracks, inspect format, bitrate and sample rate, and estimate BPM, musical key and Camelot notation. Analysis results stay in the current session and can be exported without modifying the audio.
- Choose fields for formatted JSON, one-track-per-line TXT, CSV and TSV exports. Save M3U8 playlists of local files for use in other players.

### Changed

- Open directly into music search with a new sidebar, animated waveform, track artwork and reduced-motion support. Jamendo remains available with its FLAC-only filter.
- Validate the returned Spotify ID, audio format and duration before saving new Spotidown files. Write available metadata and cover art, report missing artwork and avoid overwriting existing tracks.

### Fixed

- Start portable builds without initializing an unconfigured update plugin. Installed builds continue to check the signed release channel.

### Upgrade

- Windows x64 users on the installed 0.1.2 build can reopen Downmusic and select **Установить 0.2.0**. For a first installation or to move from portable to the update channel, run **Downmusic_0.2.0_x64-setup.exe**. The portable EXE does not self-update.
- Spotidown needs Node.js 22 or later in the default Windows Program Files location and Edge or Chrome installed under Program Files. It runs a separate headless browser and sends the search or Spotify link to spotidown.app. No separate Bun server is required.
- Spotidown returns lossy MP3. Bitrate does not establish source quality. Public playlists can be incomplete, and providers may limit or reject requests. For longer playlists use the Spotify tab with your own Client ID and the redirect URI `http://127.0.0.1:17894/spotify/callback`. Availability depends on Spotify account and application access. Only download music you have permission to save.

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
