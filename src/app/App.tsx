import { existingFiles } from "../features/downloads/existing";
import { WindowControls } from "./WindowControls";
import { Channel, invoke } from "../features/diagnostics/commands";
import { Journal } from "../features/diagnostics/Journal";
import { open } from "@tauri-apps/plugin-dialog";
import { useRef, useLayoutEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Page, Track } from "../features/catalog/model";
import type { DownloadUpdate } from "../features/downloads/model";
import { UpdateNotice } from "../features/updates/UpdateNotice";

import { EnginePanel, type DownloadRequest } from "../features/downloads/EnginePanel";
import { MusicBrainzPanel } from "../features/catalog/MusicBrainzPanel";
import { SpotifyPanel } from "../features/catalog/SpotifyPanel";
import { AnalysisPanel } from "../features/analysis/AnalysisPanel";
import { LibraryPanel } from "../features/library/LibraryPanel";

import {Signal,Icon} from "./Signal";
import { useScale } from "../features/settings/useScale";
import { SettingsNav, tabs, type SettingsTab } from "../features/settings/SettingsNav";
import { useQuickDownloads } from "../features/downloads/useQuickDownloads";
import { SourcesPanel } from "../features/sources/SourcesPanel";
import type { TrackFields } from "../features/library/model";
import { QuickQueue } from "../features/downloads/QuickDownloads";

const views = [["musicbrainz", "Поиск"], ["downloads", "Загрузки"], ["library", "Библиотека"], ["analysis", "Анализ"], ["sources", "Источники"], ["settings", "Настройки"]] as const;

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function App() {
  const [clientId, setClientId] = useState(localStorage.getItem("jamendo-client-id") ?? "");
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [lossless, setLossless] = useState(true);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState<Track[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, DownloadUpdate["result"]>>({});
  const [folder, setFolder] = useState(localStorage.getItem("download-folder") ?? "");
  const [batchRoot, setBatchRoot] = useState("");
  const [batchFolder, setBatchFolder] = useState("");
  const [pending, setPending] = useState("");
  const [view, setView] = useState<typeof views[number][0]>("musicbrainz");
  const content=useRef<HTMLElement>(null);
  const [tab, setTab] = useState<SettingsTab>("general");
  const {scale,max,adjust}=useScale();
  const [recentFolders,setRecentFolders]=useState<string[]>(()=>JSON.parse(localStorage.getItem("recent-folders")||"[]"));
  const folders=[...new Set([folder,...recentFolders])].filter(Boolean);
  function remember(path:string){
    const next=[...new Set([path,...folders])].slice(0,12);
    setRecentFolders(next);
    localStorage.setItem("recent-folders",JSON.stringify(next));
  }
  useLayoutEffect(() => { content.current?.scrollTo(0, 0); }, [view, tab]);
  const settings = view === "settings" ? tab : null;
  const queue = useQuickDownloads(folder, chooseFolder);
  const [request, setRequest] = useState<(DownloadRequest & { id: number }) | null>(null);
  const [externalBusy, setExternalBusy] = useState(false);
  const [sourceTracks, setSourceTracks] = useState<TrackFields[]>([]);
  const [jamendoCollection, setJamendoCollection] = useState("");
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const busy = Boolean(pending) || externalBusy || installingUpdate;
  const [notice, setNotice] = useState("");
  const [folderError, setFolderError] = useState("");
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
    setFolderError("");
    try {
      const value = await open({ title: "Папка для музыки", directory: true });
      if (typeof value === "string") {
        remember(value);
        setFolder(value);
        localStorage.setItem("download-folder", value);
        return value;
      }
    } catch (reason) {
      setFolderError(String(reason));
    } finally {
      setPending("");
    }
  }

  async function download() {
    const items = tracks.filter((track) => selected.includes(track.id));
    if (!items.length || !folder) return;
    setBatch(items);

    setOutcomes({});
    setError("");
    setNotice("");
    setPending("download");

    const updates = new Channel<DownloadUpdate>();
    updates.onmessage = ({ id, result }) => {
      setOutcomes((old) => ({ ...old, [id]: result }));
    };
    try {
      const directory = await invoke<string>("collection_folder", { root: folder, name: jamendoCollection });
      setBatchFolder(directory);
      setBatchRoot(folder);
      const found = await existingFiles(folder, items.map(t => ({ ...t, cover: undefined, source: "https://www.jamendo.com/track/" + t.id })), lossless);
      const reused = Object.fromEntries(items.flatMap((t, i) => found[i] ? [[t.id, { Ok: found[i] }]] : []));
      setOutcomes(reused);
      const missing = items.filter((_, i) => !found[i]);
      const results = missing.length ? await invoke<DownloadUpdate[]>("download_batch", {
        clientId, ids: missing.map((track) => track.id), directory, lossless, updates,
      }) : [];
      setOutcomes({ ...reused, ...Object.fromEntries(results.map(({ id, result }) => [id, result])) });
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
      const path = await invoke<string>("export_playlist", { directory: batchFolder, libraryRoot: batchRoot, tracks: saved });
      setNotice("Плейлист сохранён · " + path);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }

  return (
    <main>
      <aside className="rail"><h1 data-tauri-drag-region><img className="mark" src="/downmusic.svg" alt="" draggable={false}/>Downmusic</h1><small>МЕДИАТЕКА</small>
        <nav className="control-row" aria-label="Разделы">
          {views.map(([id, label]) => <button key={id} disabled={busy} aria-pressed={view === id} onClick={() => setView(id)}><Icon id={id}/>{label}{id==="downloads" && queue.active>0 && <b className="queue-count">{queue.active}</b>}</button>)}
        </nav>
        {settings && <SettingsNav tab={settings} disabled={busy} onChange={setTab}/>}
      </aside>
      <header className="control-row app-toolbar" data-tauri-drag-region>
        <strong data-tauri-drag-region>{views.find(([id])=>id===view)?.[1]}{settings && " / "+tabs.find(([id])=>id===settings)?.[1]}</strong>
        {view !== "musicbrainz" && !settings && <button className="folder" title={folder} disabled={busy} onClick={() => void chooseFolder()}><Icon id="folder"/><span>{folder || "Выбрать папку для музыки"}</span></button>}
        <WindowControls/>
      </header>
      <article ref={content}>
      <UpdateNotice visible={settings==="updates"} busy={busy || queue.active>0} onInstalling={setInstallingUpdate} />
      {settings==="general" && <section className="panel workspace-panel">
        <h2>Быстрая загрузка</h2>
        <button className="destination" title={folder} disabled={busy} onClick={()=>void chooseFolder()}>
          <Icon id="folder"/><span><small>Папка для музыки и библиотеки</small>{folder || "Выберите папку для музыки"}</span>
          <b>{folder ? "Изменить" : "Выбрать"}</b>
        </button>
        <h2>Масштаб интерфейса</h2>
        <div className="control-row">
          <button aria-label="Уменьшить" disabled={scale<=75} onClick={()=>adjust(-5)}>−</button>
          <button title="Сбросить масштаб" onClick={()=>adjust(0)}>{scale}%</button>
          <button aria-label="Увеличить" disabled={scale>=max} onClick={()=>adjust(5)}>+</button>
        </div>
        <small>Ctrl + / Ctrl − · Сброс Ctrl 0 · Диапазон 75–{max}%</small>
      </section>}
      {folderError && <p className="message error" role="alert">{folderError}</p>}
      <div hidden={view !== "musicbrainz" || installingUpdate}><div className="hero"><Signal/><div><small>DOWNMUSIC  /  DISCOVERY</small><h2>Поиск музыки</h2><p>Треки, альбомы и плейлисты</p></div></div><MusicBrainzPanel queue={queue} folders={folders} remember={remember} busy={busy}/></div>
      <div hidden={settings !== "spotify" || installingUpdate}>
        <SpotifyPanel queue={queue} root={folder} onSources={(tracks)=>{setSourceTracks(tracks);setView("sources");}} onDownload={(link, collection) => {
          if (busy) return;
          setRequest({ link, collection, id: Date.now() }); setView("downloads");
        }} />
      </div>
      <div hidden={view !== "sources" || installingUpdate}>
        <SourcesPanel root={folder} clientId={clientId} setClientId={(value)=>{setClientId(value);localStorage.setItem("jamendo-client-id",value.trim());}} busy={busy || queue.active>0} onBusy={setExternalBusy} imported={sourceTracks} chooseFolder={chooseFolder} onLegacy={()=>setView("musicbrainz")} />
      </div>
      <div hidden={view !== "downloads" || installingUpdate}>
        <QuickQueue queue={queue}/>
        <EnginePanel key={request?.id ?? 0} root={folder} request={request} onBusy={setExternalBusy} onSources={()=>setView("sources")} />
      </div>
      {view === "analysis" && !installingUpdate && <AnalysisPanel key={folder} root={folder}/>}
      <div className="library-view" hidden={view !== "library" || installingUpdate}>
        <LibraryPanel root={folder} active={view === "library" && !installingUpdate} />
      </div>
      <div hidden={settings !== "jamendo" || installingUpdate}>
      <section className="setup" aria-label="Настройки Jamendo">
        <label className="field">
          <span>Jamendo Client ID</span>
          <input value={clientId} onChange={(event) => {
            setClientId(event.target.value);
            setTracks([]);
            setSelected([]);
            setNextOffset(null);
            setSearched(false);
          }} disabled={busy} autoComplete="off" spellCheck={false} />
        </label>
        <label className="field"><span>Папка подборки</span>
          <input value={jamendoCollection} onChange={(event) => setJamendoCollection(event.target.value)} disabled={busy} />
        </label>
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
                onChange={(event) => setQuery(event.target.value)} disabled={busy} />
              <button disabled={busy || !clientId.trim()}>
                {pending === "search" ? "Поиск…" : "Найти"}
              </button>
            </form>
            <label className="check">
              <input type="checkbox" checked={lossless} disabled={busy}
                onChange={(event) => toggleLossless(event.target.checked)} />
              Только lossless
            </label>
          </div>
          {tracks.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Выбрать все показанные треки" checked={allSelected}
                    disabled={busy} onChange={() => setSelected(allSelected ? [] : tracks.map((track) => track.id))} /></th>
                  <th scope="col">Трек</th>
                  <th scope="col">Формат</th>
                  <th scope="col">Время</th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((track) => <tr key={track.id}>
                  <td><input type="checkbox" aria-label={track.title + " — " + track.artist} disabled={busy}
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
          {nextOffset !== null && <button className="more" disabled={busy}
            onClick={() => void search(nextOffset, activeQuery, lossless)}>Загрузить ещё</button>}
        </section>

        <aside className="panel" aria-labelledby="queue">
          <div className="panel-head">
            <h2 id="queue">Пакетная загрузка</h2>
            <p className="summary">Выбрано {selected.length}</p>
            <button className="primary full" disabled={busy || !selected.length || !folder}
              onClick={download}>{pending === "download" ? "Скачивание…" : "Скачать выбранное"}</button>
            {batch.length > 0 && <div className="progress">
              <progress max={batch.length} value={done} aria-label="Завершено задач" />
              <span>{saved.filter(t => !t.reused).length} скачано · Уже скачано {saved.filter(t => t.reused).length} · {done - saved.length} ошибок · {batch.length - done} в ожидании</span>
            </div>}
            <button className="full" disabled={busy || !saved.length} onClick={exportPlaylist}>Экспорт M3U8</button>
            {saved.length > 0 && <small className="hint">Для Serato DJ добавьте скачанные файлы в crate через панель Files.</small>}
          </div>
          {batch.length > 0 && <ul className="queue">
            {batch.map((track) => {
              const result = outcomes[track.id];
              const status = !result ? (pending === "download" ? "В очереди" : "Не скачан") :
                "Err" in result ? result.Err : result.Ok.reused ? "Уже скачано · " + result.Ok.filename + (result.Ok.coverWarning ? " · " + result.Ok.coverWarning : "") : result.Ok.coverWarning ?? ("Готово · " + result.Ok.format);
              return <li key={track.id}>
                <strong>{track.title}</strong>
                <small className={result && "Err" in result ? "failure" : ""}>{status}</small>
              </li>;
            })}
          </ul>}
        </aside>
      </div>
      </div>
    {settings==="journal" && !installingUpdate && <Journal/>}
    </article></main>
  );
}
