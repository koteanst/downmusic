import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { ExportControls } from "../library/ExportControls";
import { timeLabel, type TrackFields } from "../library/model";

type Page = { tracks: TrackFields[]; nextOffset: number | null; provider: string };

export function MusicBrainzPanel() {
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [rows, setRows] = useState<TrackFields[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState("");
  const [choice, setChoice] = useState("apple");

  async function search(offset: number, text: string) {
    setPending(true); setMessage("");
    try {
      const page = await invoke<Page>("musicbrainz_search", { query: text, offset, provider: choice });
      setRows((old) => offset ? [...old, ...page.tracks] : page.tracks);
      setNextOffset(page.nextOffset); setActiveQuery(text); setProvider(page.provider);
      if (!offset && !page.tracks.length) setMessage("Записи не найдены.");
    } catch (error) { setMessage(String(error)); }
    finally { setPending(false); }
  }

  return <section className="panel workspace-panel">
    <h2>Поиск музыки</h2>
    {provider && <small>{provider}</small>}
    <form className="control-row" onSubmit={(event) => { event.preventDefault(); void search(0, query); }}>
      <input placeholder="Трек или исполнитель" aria-label="Поиск в MusicBrainz" value={query} onChange={(event) => setQuery(event.target.value)} />
      <select aria-label="Каталог поиска" value={choice} disabled={pending} onChange={(event) => { setChoice(event.target.value); setRows([]); setNextOffset(null); setProvider(""); }}>
        <option value="apple">iTunes Store</option><option value="musicbrainz">MusicBrainz</option>
      </select>
      <button disabled={pending || !query.trim()}>{pending ? "Поиск…" : "Найти запись"}</button>
    </form>
    {message && <p className="message" role="status">{message}</p>}
    {rows.length > 0 && <div className="result-table"><table>
      <thead><tr><th>#</th><th>Трек</th><th>Время</th><th>Источник</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.source ?? index}>
        <td>{index + 1}</td><td><strong>{row.title}</strong><small>{[row.artist, row.album, row.year].filter(Boolean).join(" · ")}</small></td>
        <td>{row.duration ? timeLabel(row.duration) : "—"}</td><td><button className="link-button" onClick={() =>
          void invoke("open_music_link", { link: row.source }).catch((error) => setMessage(String(error)))}>Запись ↗</button></td>
      </tr>)}</tbody>
    </table></div>}
    {nextOffset !== null && <button disabled={pending} onClick={() => void search(nextOffset, activeQuery)}>Загрузить ещё</button>}
    {rows.length > 0 && <ExportControls rows={rows} name={provider || "Downmusic"} />}
  </section>;
}
