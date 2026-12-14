import { invoke } from "../diagnostics/commands";
import { save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import type { TrackFields } from "./model";

const fields = [
  ["title", "Название"], ["artist", "Исполнитель"], ["album", "Альбом"], ["duration", "Длительность"],
  ["genre", "Жанр"], ["year", "Год"], ["comment", "Описание"], ["bpm", "BPM"], ["camelot", "Camelot"],
  ["musical_key", "Тональность"], ["format", "Формат"], ["bitrate", "Битрейт (кбит/с)"], ["sample_rate", "Частота (Гц)"], ["path", "Путь"], ["source", "Ссылка"],
] as const;
type Field = typeof fields[number][0];
type Format = "json" | "txt" | "csv" | "tsv" | "m3u8";

export function ExportControls({ rows, root, playlistRows, name = "Downmusic" }: {
  rows: TrackFields[]; root?: string; playlistRows?: TrackFields[]; name?: string;
}) {
  const [format, setFormat] = useState<Format>("json");
  const [chosen, setChosen] = useState<Field[]>(["title", "artist", "album", "duration", "bpm", "camelot"]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const activeRows = format === "m3u8" ? playlistRows ?? rows : rows;

  async function exportFile() {
    setBusy(true);
    setMessage("");
    try {
      const filename = name.replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 60).trim() || "Downmusic";
      const destination = await save({ defaultPath: filename + "." + format,
        filters: [{ name: format.toUpperCase(), extensions: [format] }] });
      if (!destination) return;
      await invoke("export_tracks", { destination, format, fields: fields.map(([field]) => field).filter((field) => chosen.includes(field)), rows: activeRows, root });
      setMessage("Сохранено · " + destination);
    } catch (error) {
      setMessage(String(error));
    } finally { setBusy(false); }
  }

  return <section className="export-options" aria-label="Экспорт списка">
    <div className="control-row">
      <label className="check">Формат <select value={format} onChange={(event) => setFormat(event.target.value as Format)} disabled={busy}>
        {(["json", "txt", "csv", "tsv", ...(root ? ["m3u8"] : [])] as Format[]).map((value) =>
          <option value={value} key={value}>{value.toUpperCase()}</option>)}
      </select></label>
      <button disabled={busy || !activeRows.length || (format !== "m3u8" && !chosen.length)} onClick={() => void exportFile()}>
        Сохранить {activeRows.length} треков
      </button>
    </div>
    {format !== "m3u8" && <div className="export-fields">
      {fields.map(([id, label]) => <label className="check" key={id}>
        <input type="checkbox" checked={chosen.includes(id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, id] : chosen.filter((field) => field !== id))} />{label}
      </label>)}
    </div>}
    {message && <small role="status">{message}</small>}
  </section>;
}
