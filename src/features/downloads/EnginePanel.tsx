import { invoke } from "../diagnostics/commands";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import type { LibraryIndex } from "../library/model";

import { SpotidownQueue, type PickList } from "./SpotidownQueue";
type Engine = "spotidown" | "spotdl" | "streamrip";
export type DownloadRequest = { selection?: PickList; link: string; collection?: string };

export function EnginePanel({
  root,
  request,
  onBusy,
  onSources,
}: {
  root: string;
  request: DownloadRequest | null;
  onBusy: (busy: boolean) => void;
  onSources: () => void;
}) {
  const [engine, setEngine] = useState<Engine>("spotidown");
  const [paths, setPaths] = useState<Record<Engine, string>>({
    spotidown: "",
    spotdl: localStorage.getItem("engine-spotdl") ?? "",
    streamrip: localStorage.getItem("engine-streamrip") ?? "",
  });
  const [links, setLinks] = useState(request?.link ?? "");
  const [collection, setCollection] = useState(request?.collection ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function choose() {
    try {
      const executable = await open({
        title: "Укажите установленный инструмент",
        filters: [{ name: "Программа Windows", extensions: ["exe"] }],
      });
      if (typeof executable === "string") {
        setPaths({ ...paths, [engine]: executable });
        localStorage.setItem("engine-" + engine, executable);
      }
    } catch (error) {
      setMessage(String(error));
    }
  }

  async function download() {
    setBusy(true);
    onBusy(true);
    setMessage("Инструмент обрабатывает ссылки. Готовые файлы появятся в библиотеке.");
    let directory = "";
    try {
      directory = await invoke<string>("collection_folder", { root, name: collection });
      const before = await invoke<LibraryIndex>("browse_library", { root: directory });
      await invoke("download_with_engine", {
        engine,
        executable: paths[engine],
        directory,
        links: links
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      });
      const after = await invoke<LibraryIndex>("browse_library", { root: directory });
      const previous = new Set(before.tracks.map((track) => track.path));
      const added = after.tracks.filter((track) => !previous.has(track.path));
      setMessage(
        added.length
          ? "Новых аудиофайлов " + added.length + " · " + directory
          : "Инструмент завершился, но новых аудиофайлов нет. Проверьте конфигурацию и доступность записей.",
      );
    } catch (error) {
      setMessage(String(error) + (directory ? " · Папка " + directory : ""));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <section className="panel workspace-panel">
      <h2>Загрузка по ссылкам</h2>
      <div className="control-row"><p className="hint">Audius и Jamendo встроены и не требуют отдельного EXE.</p><button disabled={busy} onClick={onSources}>Встроенные источники</button></div>
      <div className="control-row">
        <label className="field">
          <span>Движок</span>
          <select
            value={engine}
            disabled={busy}
            onChange={(event) => setEngine(event.target.value as Engine)}
          >
            <option value="spotidown">Spotidown · MP3</option>
            <option value="spotdl">spotDL · внешняя программа</option>
            <option value="streamrip">streamrip · внешняя программа</option>
          </select>
        </label>
        {engine !== "spotidown" && (
          <button title={paths[engine]} disabled={busy} onClick={() => void choose()}>
            {paths[engine] ? "Сменить EXE" : "Выбрать установленный EXE"}
          </button>
        )}
      </div>
      {engine === "spotidown" ? (
        <SpotidownQueue
          root={root}
          selection={
            request?.selection ??
            (request
              ? {
                  tracks: request.link
                    .split("\n")
                    .map((source) => ({ source, title: "", artist: "", duration: 0 })),
                  name: request.collection,
                }
              : undefined)
          }
          onBusy={(v) => {
            setBusy(v);
            onBusy(v);
          }}
        />
      ) : (
        <>
          <p className="hint">
            {engine === "spotdl"
              ? "Дополнительный внешний инструмент; требуется самостоятельно установленная программа. Используйте только для разрешённых загрузок. Источник и качество зависят от найденной записи."
              : "Ссылки на треки, альбомы и плейлисты выбранного сервиса. Качество зависит от источника и настроек отдельно установленного streamrip."}
          </p>
          <label className="field">
            <span>Ссылки, по одной на строку</span>
            <textarea
              rows={5}
              value={links}
              onChange={(event) => setLinks(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Папка подборки</span>
            <input
              value={collection}
              onChange={(event) => setCollection(event.target.value)}
              placeholder="Название подборки"
              disabled={busy}
            />
          </label>
          <div className="control-row">
            <button
              className="primary"
              disabled={busy || !root || !paths[engine] || !links.trim()}
              onClick={() => void download()}
            >
              {busy ? "Загрузка…" : "Скачать"}
            </button>
          </div>
          {message && (
            <p className="message" role="status">
              {message}
            </p>
          )}
        </>
      )}
    </section>
  );
}
