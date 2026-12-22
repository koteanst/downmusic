export type SavedTrack = {
  filename: string;
  title: string;
  artist: string;
  duration: number;
  format: string;
  reused?: boolean;
  libraryRelative?: boolean;
  coverWarning: string | null;
};

export type DownloadUpdate = {
  id: string;
  result: { Ok: SavedTrack } | { Err: string };
};
