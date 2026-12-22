# Downmusic library and track analysis implementation plan

**Goal:** Avoid redundant downloads from playlists, keep new files free of ordinary comments, and provide a local DJ track analysis workspace.

**Architecture:** Keep local file inspection and processing in Rust under `src-tauri/src/library`. Keep the React interaction in feature modules; reuse the existing local library and playback boundary. Each change is developed on an isolated branch from the current `main` and merged only after the combined checks.

## Tasks

- [ ] Existing recordings: conservatively recognize completed, readable audio by stable identity or unambiguous artist/title/duration. Preserve the order of the playlist and the actual paths of existing files; report skipped/reused tracks. Do not equate ambiguous remixes or incomplete files. Test duplicate and mismatch cases on local fixtures; no external downloads.
- [ ] Metadata: clean ordinary comment fields on new audio only, preserving required source, license/attribution, existing artwork, title/artist, and audio content. Do not silently rewrite existing library files. Test MP3/FLAC fixtures and preservation behavior.
- [ ] Analysis: separate workspace with search in the selected local library, decoded waveform, BPM/beat estimate and visibly approximate 8/16/32-bar phrase and energy segmentation; playback/seek, graceful unsupported-file and unreliable-tempo states. No network request or lyric recognition. Bound memory and work; test synthetic audio, failure and interactive navigation.
- [ ] Integration: reconcile shared modules; run npm ci/build, Rust formatting and Windows portable CI, local fixture tests, and an interactive preview where feasible. Update user documentation and report any untested Windows/native or third-party behavior.

## Review focus

- An existing path can be missing, partial, corrupt, or outside the library root; fail safely instead of declaring it downloaded.
- Same title or artist alone is not a recording identity. Repeat playlist positions preserve ordering without a second file acquisition.
- Comment cleanup must preserve rights information and not mutate old files.
- Very quiet, long, or variable-tempo recordings must never claim precise phrases from uncertain analysis.
- Navigation and playback must not leak open streams or process stale results after switching tracks.
