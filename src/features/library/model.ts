export type TrackFields = {
  cover?: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  genre?: string | null;
  year?: number | null;
  comment?: string | null;
  bpm?: number | null;
  camelot?: string | null;
  musicalKey?: string | null;
  bitrate?: number;
  sampleRate?: number;
  format?: string;
  path?: string;
  source?: string | null;
};

export type LocalTrack = TrackFields & { folder: string; path: string; format: string };
export type LibraryIndex = { tracks: LocalTrack[]; skipped: number };
export type Analysis = Pick<TrackFields, "bpm" | "camelot" | "musicalKey">;

export function timeLabel(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function normalized(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

export function matchLocalTracks(playlist: TrackFields[], library: LocalTrack[]) {
  const candidates = new Map<string, LocalTrack[]>();
  const key = (track: TrackFields) => normalized(track.artist) + "\n" + normalized(track.title);
  for (const track of library) {
    if (!track.artist || !track.title) continue;
    const id = key(track);
    const group = candidates.get(id);
    if (group) group.push(track);
    else candidates.set(id, [track]);
  }
  return playlist.map((track) => {
    const matches = (candidates.get(key(track)) ?? []).filter((local) =>
      track.duration > 0 && Math.abs(local.duration - track.duration) <= 3);
    return matches.length === 1 ? matches[0] : null;
  });
}
