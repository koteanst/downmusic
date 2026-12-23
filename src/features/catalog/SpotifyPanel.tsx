import type { QuickDownloads } from "../downloads/useQuickDownloads";
import { SaveButton } from "../downloads/QuickDownloads";
import { invoke } from "../diagnostics/commands";
import { useState } from "react";
import { ExportControls } from "../library/ExportControls";
import { existingFiles } from "../downloads/existing";
import { timeLabel, type LibraryIndex, type TrackFields, type LocalTrack } from "../library/model";

type SpotifyTrack = TrackFields & { cover?: string };
type SearchPage = { tracks: SpotifyTrack[]; nextOffset: number | null };
type Playlist = { name: string; description?: string; source: string; tracks: SpotifyTrack[]; skipped: number };

export function SpotifyPanel({ root, onDownload, queue, onSources }: { queue: QuickDownloads; root: string; onDownload: (link: string, collection?: string) => void; onSources: (tracks: TrackFields[]) => void }) {
  const [clientId, setClientId] = useState(localStorage.getItem("spotify-client-id") ?? "");
  const [connected, setConnected] = useState(false);
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [rows, setRows] = useState<SpotifyTrack[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [matchedRoot, setMatchedRoot] = useState("");
  const [scan, setLocal] = useState<(LocalTrack | null)[]>([]);

  async function run(name: string, work: () => Promise<void>) {
    setBusy(name); setNotice("");
    try { await work(); } catch (error) { setNotice(String(error)); }
    finally { setBusy(""); }
  }

  function search(offset: number, text: string) {
    return run("Поиск…", async () => {
      const page = await invoke<SearchPage>("spotify_search", { query: text, offset });
      setActiveQuery(text); setPlaylist(null); setLocal([]);
      setRows((old) => offset ? [...old, ...page.tracks] : page.tracks);
      setNextOffset(page.nextOffset);
      if (!offset && !page.tracks.length) setNotice("По этому запросу ничего не найдено.");
    });
  }

  const items = playlist?.tracks ?? rows;
  const local = items.map((track, i): LocalTrack | null => {
    const file = queue.find(track, root)?.file;
    if (file) return { ...track, ...file, path: file.filename, folder: "" };
    return matchedRoot === root ? scan[i] ?? null : null;
  });
  const hasMatches = local.some(Boolean) || (matchedRoot === root && scan.length > 0);
  const matched = local.filter((row): row is LocalTrack => row !== null);
  return <section className="panel workspace-panel">
    <h2>Spotify</h2>
    <div className="control-row">
      <label className="field"><span>Spotify Client ID</span><input value={clientId} onChange={(event) => { setClientId(event.target.value); setConnected(false); }} disabled={!!busy} /></label>
      <button disabled={!!busy || !clientId.trim()} onClick={() => void run("Вход в браузере…", async () => {
        await invoke("spotify_login", { clientId });
        localStorage.setItem("spotify-client-id", clientId.trim()); setConnected(true);
      })}>{connected ? "Войти заново" : "Войти в Spotify"}</button>
    </div>
    {!connected && <p className="hint">В настройках приложения Spotify зарегистрируйте Redirect URI <code>http://127.0.0.1:17894/spotify/callback</code>.</p>}
    <form className="control-row" onSubmit={(event) => { event.preventDefault(); void search(0, query); }}>
      <input placeholder="Трек или исполнитель" aria-label="Поиск в Spotify" value={query} onChange={(event) => setQuery(event.target.value)} disabled={!!busy} />
      <button disabled={!connected || !!busy || !query.trim()}>Найти в Spotify</button>
    </form>
    <form className="control-row" onSubmit={(event) => { event.preventDefault(); void run("Импорт плейлиста…", async () => {
      const result = await invoke<Playlist>("spotify_playlist", { link });
      setPlaylist(result); setLocal([]); setNextOffset(null);
    }); }}>
      <input placeholder="Ссылка на плейлист Spotify" aria-label="Ссылка на плейлист Spotify" value={link} onChange={(event) => setLink(event.target.value)} disabled={!!busy} />
      <button disabled={!connected || !!busy || !link.trim()}>Импортировать список</button>
      <button type="button" disabled={!!busy || !link.trim()} onClick={() => onDownload(link.trim(), playlist?.name)}>Открыть в загрузках</button>
    </form>
    {(busy || notice) && <p className="message" role="status">{notice || busy}</p>}
    {playlist && <div className="playlist-heading">
      <button className="link-button" onClick={() => void invoke("open_music_link", { link: playlist.source }).catch((error) => setNotice(String(error)))}>{playlist.name} ↗</button>
      <button className="primary" disabled={!!busy||!playlist.tracks.some(t=>t.source)} onClick={()=>void queue.save(playlist.tracks)}>Скачать доступные треки</button>
      <button disabled={!!busy || !playlist.tracks.length} onClick={() => onSources(playlist.tracks)}>Найти в других источниках</button>
      {playlist.description && <small>{playlist.description}</small>}
      <p className="summary">{playlist.tracks.length} треков{playlist.skipped ? " · пропущено " + playlist.skipped : ""}</p>
      <button disabled={!root || !!busy || !playlist.tracks.length} onClick={() => void run("Сопоставление…", async () => {
        const files = await existingFiles(root, playlist.tracks);
        // Keep analysis fields for text/CSV exports, but never let a loose metadata
        // match substitute another file in an M3U.
        const library = files.some(Boolean) ? await invoke<LibraryIndex>("browse_library", { root }) : null;
        const paths = new Map(library?.tracks.map(t => [t.path, t]));
        setMatchedRoot(root);
        setLocal(files.map(f => f ? paths.get(f.filename) ?? null : null));
      })}>Найти файлы в библиотеке</button>
      {hasMatches && <p className="summary">Однозначных совпадений {matched.length} из {local.length}</p>}
    </div>}
    {items.length > 0 && <div className="result-table spotify-results"><table>
      <thead><tr><th>#</th><th>Трек</th><th>Время</th><th>{hasMatches ? "Файл" : "Источник"}</th></tr></thead>
      <tbody>{items.map((track, index) => <tr key={index}>
        <td>{index + 1}</td>
        <td><div className="track">{track.cover && <img src={track.cover} alt="" width="42" height="42" loading="lazy" />}
          <div><strong>{track.title}</strong><small>{[track.artist, track.album].filter(Boolean).join(" · ")}</small></div></div></td>
        <td>{timeLabel(track.duration)}</td><td>
          {hasMatches ? <small title={local[index]?.path}>{local[index] ? "Найден" : "Не найден"}</small> : track.source &&
            <button className="link-button" onClick={() => void invoke("open_music_link", { link: track.source }).catch((error) => setNotice(String(error)))}>Spotify ↗</button>}
          {track.source && <SaveButton queue={queue} track={track}/>}
        </td>
      </tr>)}</tbody>
    </table></div>}
    {nextOffset !== null && <button disabled={!!busy} onClick={() => void search(nextOffset, activeQuery)}>Загрузить ещё</button>}
    {items.length > 0 && <ExportControls rows={items.map((track, index) => ({ ...track, path: local[index]?.path, bpm: local[index]?.bpm, camelot: local[index]?.camelot, musicalKey: local[index]?.musicalKey }))}
      root={matched.length ? root : undefined} playlistRows={matched} name={playlist?.name ?? "Spotify"} />}
  </section>;
}
