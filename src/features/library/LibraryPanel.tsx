import { useRowSelection } from "../selection/useRowSelection";
import { TrackArtwork } from "./TrackArtwork";
import { invoke } from "../diagnostics/commands";
import { Player, Glyph } from "../player/Player";
import { useEffect, useState, useRef } from "react";
import { ExportControls } from "./ExportControls";
import { timeLabel, type Analysis, type LibraryIndex, type LocalTrack } from "./model";

export function LibraryPanel({ root, active }: { root: string; active: boolean }) {
  const [current, setCurrent] = useState<LocalTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [tracks, setTracks] = useState<LocalTrack[]>([]);
  const [directory, setDirectory] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<Record<string, Analysis>>({});
  const visible = tracks.filter((track) =>
    (directory === null || (directory === "" ? !track.folder : track.folder === directory || track.folder.startsWith(directory + "/"))) &&
    (track.title + " " + track.artist + " " + track.album + " " + track.path).toLowerCase().includes(query.trim().toLowerCase()));
  const selection=useRowSelection(visible.map(t=>t.path),checked,setChecked);
  const selected = visible.filter((track) => checked.includes(track.path)).map((track) => ({ ...track, ...results[track.path] }));
  const folders = [...new Set(tracks.flatMap((track) => track.folder ? track.folder.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/")) : [""]))].sort();

  useEffect(() => {
    setCurrent(null); setPlaying(false);
    setTracks([]); setResults({}); setDirectory(null); setChecked([]); setMessage("");
  }, [root]);

  useEffect(() => {
    if (!active || !root) return;
    let cancelled = false;
    setBusy(true);
    invoke<LibraryIndex>("browse_library", { root }).then((index) => {
      if (cancelled) return;
      setTracks(index.tracks);
      setMessage(index.skipped ? "Не удалось прочитать файлов или папок · " + index.skipped : "");
    }).catch((error) => { if (!cancelled) setMessage(String(error)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [active, root]);

  async function refresh() {
    setBusy(true); setMessage(""); setResults({});
    try {
      const index = await invoke<LibraryIndex>("browse_library", { root });
      setTracks(index.tracks);
      setMessage(index.skipped ? "Не удалось прочитать файлов или папок · " + index.skipped : "");
    } catch (error) { setMessage(String(error)); }
    finally { setBusy(false); }
  }

  async function analyze() {
    setBusy(true); setMessage("");
    const failed: string[] = [];
    for (const [index, track] of selected.entries()) {
      setProgress("Анализ " + (index + 1) + " / " + selected.length);
      try {
        const analysis = await invoke<Analysis>("analyze_track", { root, path: track.path });
        setResults((old) => ({ ...old, [track.path]: analysis }));
      } catch {
        failed.push(track.title);
      }
    }
    setProgress("");
    setMessage(failed.length ? "Не удалось проанализировать · " + failed.join(", ") : "Анализ завершён.");
    setBusy(false);
  }

  return <section className="panel workspace-panel library-panel">
    {current && <Player root={root} track={current} queue={visible} playing={playing} toggleRef={toggleRef} onPlaying={setPlaying} onSelect={setCurrent}/>}
    <h2>Локальная библиотека</h2>
    {!root ? <p className="hint">Выберите папку для музыки.</p> : <>
      <div className="library-grid">
        <nav className="folder-list" aria-label="Папки">
          <button aria-pressed={directory === null} onClick={() => setDirectory(null)}>Все папки</button>
          {folders.map((folder) => <button key={folder} title={folder} aria-pressed={directory === folder}
            onClick={() => setDirectory(folder)}>{folder || "Корень"}</button>)}
        </nav>
        <div>
          <div className="control-row">
            <input aria-label="Искать в библиотеке" placeholder="Поиск по папке и тегам" value={query} onChange={(event) => setQuery(event.target.value)} />
            <button disabled={busy} onClick={() => void refresh()}>Обновить</button>
            <button disabled={busy || !selected.length} onClick={() => void analyze()}>{progress || "Рассчитать BPM и ключ"}</button>
          </div>
          <p className="summary">В папке {visible.length} · выбрано {selected.length}</p>
          {message && <p className="message" role="status">{message}</p>}
          <div className="result-table"><table>
            <thead><tr><th><input type="checkbox" aria-label="Выбрать все видимые треки" checked={visible.length > 0 && selected.length === visible.length}
              onChange={(event) => setChecked(event.target.checked ? [...new Set([...checked, ...visible.map((row) => row.path)])] :
                checked.filter((path) => !visible.some((row) => row.path === path)))} /></th>
              <th>Трек</th><th>Формат</th><th>Время</th><th>BPM</th><th>Ключ</th></tr></thead>
            <tbody {...selection}>{visible.map((row) => {
              const values = { ...row, ...results[row.path] };
              const selectedTrack=current?.path===row.path;
              const pause=selectedTrack && playing;
              const action=(pause?"Пауза":"Воспроизвести")+" · "+row.title;
              return <tr key={row.path} className={selectedTrack?"current":undefined}>
                <td><input type="checkbox" aria-label={"Выбрать " + row.title} checked={checked.includes(row.path)} onChange={() =>
                  setChecked(checked.includes(row.path) ? checked.filter((path) => path !== row.path) : [...checked, row.path])} /></td>
                <td><div className="track"><button className="cover-play" title={action} aria-label={action} aria-pressed={pause} onClick={()=>selectedTrack?toggleRef.current?.click():setCurrent(row)}>
                  <TrackArtwork root={root} track={row} /><Glyph name={pause?"pause":"play"}/>
                </button><div><strong>{row.title}</strong><small>{[row.artist, row.album, row.folder].filter(Boolean).join(" · ")}</small></div></div></td>
                <td>{row.format}<small>{row.bitrate && row.bitrate+" кбит/с"}</small><small>{row.sampleRate && row.sampleRate/1000+" кГц"}</small></td><td>{timeLabel(row.duration)}</td><td>{values.bpm ?? "—"}</td>
                <td title={values.musicalKey ?? ""}>{values.camelot ?? values.musicalKey ?? "—"}</td>
              </tr>;
            })}</tbody>
          </table></div>
          <ExportControls root={root} rows={selected} name={directory || "Downmusic"} />
        </div>
      </div>
    </>}
  </section>;
}
