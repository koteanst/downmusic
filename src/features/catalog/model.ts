export type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string | null;
  license: string;
  format: "FLAC" | "MP3";
};

export type Page = { tracks: Track[]; nextOffset: number | null };
