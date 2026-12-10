import { Channel, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string | null;
  license: string;
  format: "FLAC" | "MP3";
};

type Page = { tracks: Track[]; nextOffset: number | null };
type Saved = {
  filename: string;
  title: string;
  artist: string;
  duration: number;
  format: string;
  coverWarning: string | null;
};
type Update = { id: string; result: { Ok: Saved } | { Err: string } };

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function App() {
  const [clientId, setClientId] = useState(localStorage.getItem("jamendo-client-id") ?? "");
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [lossless, setLossless] = useState(true);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState<Track[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, Update["result"]>>({});
  const [folder, setFolder] = useState(localStorage.getItem("download-folder") ?? "");
  const [batchFolder, setBatchFolder] = useState("");
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  const saved = batch.flatMap((track) => {
    const outcome = outcomes[track.id];
    return outcome && "Ok" in outcome ? [outcome.Ok] : [];
  });
  const done = Object.keys(outcomes).length;
  const allSelected = tracks.length > 0 && tracks.every((track) => selected.includes(track.id));

  async function search(offset: number, searchQuery: string, strict: boolean) {
    setPending("search");
    setError("");
    try {
      const page = await invoke<Page>("search", { clientId, query: searchQuery, offset, lossless: strict });
      setTracks((old) => offset === 0 ? page.tracks :
        [...old, ...page.tracks.filter((track) => !old.some((item) => item.id === track.id))]);
      if (offset === 0) setSelected([]);
      setNextOffset(page.nextOffset);
      setActiveQuery(searchQuery);
      setSearched(true);
      localStorage.setItem("jamendo-client-id", clientId.trim());
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }

  function runSearch(event: FormEvent) {
    event.preventDefault();
    void search(0, query, lossless);
  }

  function toggleLossless(checked: boolean) {
    setLossless(checked);
    setTracks([]);
    setSelected([]);
    setNextOffset(null);
    if (searched) void search(0, activeQuery, checked);
  }

  function toggle(id: string) {
    setSelected((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old, id]);
  }

  async function chooseFolder() {
    setPending("folder");
    setError("");
    try {
      const value = await open({ title: "Папка для музыки", directory: true });
      if (typeof value === "string") {
        setFolder(value);
        localStorage.setItem("download-folder", value);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }

  async function download() {
    const items = tracks.filter((track) => selected.includes(track.id));
    if (!items.length || !folder) return;
    setBatch(items);
    setBatchFolder(folder);
    setOutcomes({});
    setError("");
    setNotice("");
    setPending("download");

    const updates = new Channel<Update>();
    updates.onmessage = ({ id, result }) => {
      setOutcomes((old) => ({ ...old, [id]: result }));
    };
    try {
      const results = await invoke<Update[]>("download_batch", {
        clientId, ids: items.map((track) => track.id), directory: folder, lossless, updates,
      });
      setOutcomes(Object.fromEntries(results.map(({ id, result }) => [id, result])));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }

  async function exportPlaylist() {
    setPending("export");
    setError("");
    setNotice("");
    try {
      const path = await invoke<string>("export_playlist", { directory: batchFolder, tracks: saved });
      setNotice("Плейлист сохранён · " + path);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }

  return (
    <main>
      <header className="top">
        <h1>Downmusic</h1>
        <span>Jamendo / Serato DJ</span>
      </header>

      <section className="setup" aria-label="Настройки">
        <label className="field">
          <span>Jamendo Client ID</span>
          <input value={clientId} onChange={(event) => {
            setClientId(event.target.value);
            setTracks([]);
            setSelected([]);
            setNextOffset(null);
            setSearched(false);
          }} disabled={!!pending} autoComplete="off" spellCheck={false} />
        </label>
        <div className="field">
          <span>Папка для музыки</span>
          <button className="folder" title={folder} disabled={!!pending} onClick={chooseFolder}>
            {folder || "Выбрать папку"}
          </button>
        </div>
      </section>

      <div role="status" aria-live="polite">
        {error && <p className="message error">{error}</p>}
        {notice && <p className="message">{notice}</p>}
      </div>

      <div className="layout">
        <section className="panel" aria-labelledby="catalog">
          <div className="panel-head">
            <h2 id="catalog">Каталог</h2>
            <form onSubmit={runSearch}>
              <input aria-label="Поиск по Jamendo" placeholder="Трек, исполнитель или жанр" value={query}
                onChange={(event) => setQuery(event.target.value)} disabled={!!pending} />
              <button disabled={!!pending || !clientId.trim()}>
                {pending === "search" ? "Поиск…" : "Найти"}
              </button>
            </form>
            <label className="check">
              <input type="checkbox" checked={lossless} disabled={!!pending}
                onChange={(event) => toggleLossless(event.target.checked)} />
              Только lossless
            </label>
          </div>
          {tracks.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Выбрать все показанные треки" checked={allSelected}
                    disabled={!!pending} onChange={() => setSelected(allSelected ? [] : tracks.map((track) => track.id))} /></th>
                  <th scope="col">Трек</th>
                  <th scope="col">Формат</th>
                  <th scope="col">Время</th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((track) => <tr key={track.id}>
                  <td><input type="checkbox" aria-label={track.title + " — " + track.artist} disabled={!!pending}
                    checked={selected.includes(track.id)} onChange={() => toggle(track.id)} /></td>
                  <td>
                    <div className="track">
                      {track.cover && <img src={track.cover} alt="" width="42" height="42" loading="lazy"
                        onError={(event) => { event.currentTarget.hidden = true; }} />}
                      <div><strong>{track.title}</strong><small>{track.artist}{track.album && " · " + track.album}</small></div>
                    </div>
                  </td>
                  <td><span className="format">{track.format}</span></td>
                  <td className="time">{duration(track.duration)}</td>
                </tr>)}
              </tbody>
            </table>
          ) : <p className="empty">{searched ? "На этой странице нет подходящих треков." :
            "Введите Client ID и начните поиск. Пустой запрос покажет популярные треки."}</p>}
          {nextOffset !== null && <button className="more" disabled={!!pending}
            onClick={() => void search(nextOffset, activeQuery, lossless)}>Загрузить ещё</button>}
        </section>

        <aside className="panel" aria-labelledby="queue">
          <div className="panel-head">
            <h2 id="queue">Пакетная загрузка</h2>
            <p className="summary">Выбрано {selected.length}</p>
            <button className="primary full" disabled={!!pending || !selected.length || !folder}
              onClick={download}>{pending === "download" ? "Скачивание…" : "Скачать выбранное"}</button>
            {batch.length > 0 && <div className="progress">
              <progress max={batch.length} value={done} aria-label="Завершено задач" />
              <span>{saved.length} скачано · {done - saved.length} ошибок · {batch.length - done} в ожидании</span>
            </div>}
            <button className="full" disabled={!!pending || !saved.length} onClick={exportPlaylist}>Экспорт M3U8</button>
            {saved.length > 0 && <small className="hint">Для Serato DJ добавьте скачанные файлы в crate через панель Files.</small>}
          </div>
          {batch.length > 0 && <ul className="queue">
            {batch.map((track) => {
              const result = outcomes[track.id];
              const status = !result ? (pending === "download" ? "В очереди" : "Не скачан") :
                "Err" in result ? result.Err : result.Ok.coverWarning ?? ("Готово · " + result.Ok.format);
              return <li key={track.id}>
                <strong>{track.title}</strong>
                <small className={result && "Err" in result ? "failure" : ""}>{status}</small>
              </li>;
            })}
          </ul>}
        </aside>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
