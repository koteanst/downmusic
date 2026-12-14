# Download and library work

- [x] Make [Spotidown](https://github.com/ferrymehdi/spotidown/tree/fd45e62ea0a43fc9568f1c7c03efea5f1598f235) the default search and MP3 adapter. Preserve its MIT license.
- [x] Add an animated search workspace, recent searches, multi-selection and a resumable in-session queue with per-track errors.
- [x] Test public playlist metadata, live search and an MP3 with artwork using Kevin MacLeod's CC BY track Monkeys Spinning Monkeys.
- [x] Display and export audio bitrate and sample rate when available.

- [x] Compare public music metadata catalogs and GitHub download tools. Select iTunes Store, MusicBrainz and Spotify for catalog queries, with optional spotDL and streamrip processes for downloading. Keep the existing Jamendo path available.
- [x] Add in-app catalog search and official Spotify PKCE login, then read all available pages of a playlist.
- [x] Accept whole Spotify playlist links in spotDL, and accept track, album or playlist links from the services supported by streamrip.
- [x] Save collections in named folders and scan local music by folder, with filtering by file name and tags.
- [x] Match Spotify playlist items to local files by artist, title and duration. Keep the original order and report unmatched or ambiguous items.
- [x] Export selected metadata to indented JSON, one-track-per-line text, CSV or TSV. Export ordered local paths to M3U8.
- [x] Add local BPM and musical key analysis with Camelot notation, keeping the results available for export during the session.
- [x] Run the portable app against a live iTunes search, a known-tempo WAV, all five export formats, and fixture executables for the two download engines.
- [ ] Verify a live Spotify session and external downloads with the user's own client ID and configured engines.

## Sources and tradeoffs

- [iTunes Search API](https://performance-partners.apple.com/search-api) provides store metadata and links for commercial releases without an account.

- [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Search) provides mainstream recording metadata without an account. [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) is a release-art service.
- [Spotify Web API](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items) provides metadata and playlist items where the account has access. It does not expose Spotify's audio as local music files.
- [spotDL](https://github.com/spotdl/spotify-downloader) uses Spotify metadata to locate recordings on YouTube. The resulting audio can differ from the Spotify version, and M4A output is not lossless.
- [streamrip](https://github.com/nathom/streamrip) uses Qobuz, TIDAL, Deezer or SoundCloud. Its available quality depends on the source, service access and configuration. Configure its account access outside Downmusic.
- [slskd](https://github.com/slskd/slskd) and [Nicotine+](https://github.com/nicotine-plus/nicotine-plus) provide P2P search. Catalog coverage, file provenance and metadata vary by peer.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) is a general-purpose media download backend. spotDL already uses it for the YouTube side of its workflow.
