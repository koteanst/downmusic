import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import type { TrackFields } from "../library/model";
import type { QuickDownloads } from "./useQuickDownloads";

export const streams = [1, 2, 3, 4, 5, 6, 7, 8];

export function BatchDialog({
  queue,
  tracks,
  folders,
  close,
  remember,
}: {
  queue: QuickDownloads;
  tracks: TrackFields[];
  folders: string[];
  close: (path?: string) => void;
  remember: (path: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [directory, setDirectory] = useState(folders[0] ?? "");
  const [parallel, setParallel] = useState(3);
  const [error, setError] = useState("");
  const eligible = tracks.filter((track) => {
    const job = queue.find(track, directory);
    return track.source && (!job || job.state === "failed");
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function browse() {
    try {
      setError("");
      const path = await open({ directory: true, title: "Папка для выбранных треков" });
      if (typeof path === "string") setDirectory(path);
    } catch (reason) {
      setError(String(reason));
    }
  }
  return (
    <dialog ref={dialog} className="batch-dialog" aria-labelledby="batch-title" onCancel={() => close()}>
      <h2 id="batch-title">Скачать треки · {tracks.length}</h2>
      <label className="field">
        Папка для этой загрузки
        <select value={directory} onChange={(e) => setDirectory(e.target.value)} title={directory}>
          {!directory && <option value="">Выберите папку</option>}
          {[...new Set([...folders, directory])].filter(Boolean).map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
      </label>
      <button onClick={browse}>Выбрать другую папку…</button>
      <label className="field">
        Параллельные загрузки
        <select value={parallel} onChange={(e) => setParallel(Number(e.target.value))}>
          {streams.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <small>
        {parallel > 3
          ? "При высокой нагрузке сервис может временно ограничить запросы."
          : "Рекомендуем 3 одновременные загрузки."}
      </small>
      {tracks.length > eligible.length && (
        <small>Уже добавлено в эту папку · {tracks.length - eligible.length}</small>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="control-row">
        <button onClick={() => close()}>Отмена</button>
        <button
          className="primary"
          disabled={!directory || queue.limited || !eligible.length}
          onClick={() => {
            remember(directory);
            void queue.save(eligible, directory, parallel);
            close(directory);
          }}
        >
          Скачать · {eligible.length}
        </button>
      </div>
    </dialog>
  );
}
