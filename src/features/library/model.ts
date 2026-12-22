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
