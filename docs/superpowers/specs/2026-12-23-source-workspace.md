# Source workspace

Approved scope: add a Sources workspace with the existing Jamendo catalog and
artist-authorized Audius downloads; leave the legacy Spotidown flow unchanged.
Search by title and artist (not genre-only), optionally carry track metadata
from the existing authenticated Spotify playlist import. Report missing or
different versions instead of automatically substituting remixes, covers or
similarly named tracks. A provider search is not proof of catalog equivalence.

Provide a native original-file download with explicit user selection (up to 100). Audius
requires public, available, ungated, author-enabled original download access;
recheck track details before every transfer. No stream capture, authentication
workarounds or paid/gated downloads. Jamendo uses its official API and explicit
download permission, with MP3/FLAC selection and no transcoding. Formats are
verified against the received file; a FLAC container is not proof of master
quality. Retain the original bytes and source attribution. Never overwrite an
existing file. The legacy provider is accessible from the Sources workspace but
is not expanded, nor used for new download benchmarks.

Benchmark the same selected 1–8 distinct authorized tracks at concurrency
1/4/8 (disable a mode when fewer tracks are selected). Run only on an explicit
click; measure total bytes, elapsed time, success/failure, and throughput using
temporary files, with 64 MiB and 60 seconds per track (512 MiB per run).
Do not start new waves after HTTP 429; label a partial result. Do not retain
benchmark files or silently use cached results, and do not display fabricated speed.

Windows Tauri + React, current signed release path, existing libraries and
preferences preserved. CI must cover provider authorization, format checking,
matching and queue concurrency using synthetic/authorized fixtures.
