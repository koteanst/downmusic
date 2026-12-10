export type SavedTrack = {
  filename: string;
  title: string;
  artist: string;
  duration: number;
  format: string;
  coverWarning: string | null;
};

export type DownloadUpdate = {
  id: string;
  result: { Ok: SavedTrack } | { Err: string };
};
