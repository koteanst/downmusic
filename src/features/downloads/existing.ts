import { invoke } from "../diagnostics/commands";
import type { TrackFields } from "../library/model";
import type { SavedTrack } from "./model";

// Returned paths identify files relative to the selected library, not the collection.
export async function existingFiles(root: string, tracks: Partial<TrackFields>[], flacOnly = false) {
  const rows = await invoke<(SavedTrack | null)[]>("find_existing_tracks", {
    root, flacOnly, tracks: tracks.map(t => ({
      source: t.source ?? "", title: t.title ?? "", artist: t.artist ?? "",
      album: t.album ?? "", duration: t.duration ?? 0,
    })),
  });
  return rows.map(file => file ? { ...file, libraryRelative: true } : null);
}
