import { existingFiles } from "./existing";
import { streams } from "./BatchDialog";
import { invoke } from "../diagnostics/commands";
import { useEffect, useRef, useState } from "react";
import type { DownloadUpdate, SavedTrack } from "./model";
import type { TrackFields } from "../library/model";

export type PickList = { tracks: TrackFields[]; name?: string };
type Entry = { track?: TrackFields; source: string; label: string; file?: SavedTrack; error?: string };

export function SpotidownQueue({
  root,
  selection,
  onBusy,
}: {
  root: string;
  selection?: PickList;
  onBusy: (busy: boolean) => void;
}) {
  const [lines, setLines] = useState(selection?.tracks.map((t) => t.source).join("\n") ?? "");
  const [folder, setFolder] = useState(selection?.name ?? "");
  const [jobs, setJobs] = useState<Entry[]>([]);
  const [running, setRunning] = useState(false);
  const [active, setActive] = useState<string[]>([]);
  const [parallel, setParallel] = useState(3);
  const [message, setMessage] = useState("");
  const [directory, setDirectory] = useState("");
  const stop = useRef(false);
  useEffect(() => {
    setJobs([]);
    setDirectory("");
    setMessage("");
  }, [root]);
  const saved = jobs.flatMap((j) => (j.file ? [j.file] : []));
  const failed = jobs.filter((j) => j.error).length;
  async function run(resume = false) {
    stop.current = false;
    setRunning(true);
    onBusy(true);
    setMessage("");
    try {
      const path = resume ? directory : await invoke<string>("collection_folder", { root, name: folder });
      setDirectory(path);
      const list: Entry[] = resume ? [...jobs] : [];
      if (!resume) {
        setJobs([]);
        const metadata = new Map(
          selection?.tracks.filter((t) => t.title).map((t) => [t.source, t]),
        );
        for (const raw of lines
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          if (stop.current) break;
          const link = raw
            .replace(/^spotify:(track|playlist|album):/, "https://open.spotify.com/$1/")
            .replace(/\/intl-[a-z]{2}\//, "/")
            .split(/[?#]/)[0];
          if (/^https:\/\/open\.spotify\.com\/track\/[a-zA-Z0-9]{22}$/.test(link)) {
            const track = metadata.get(link);
            list.push({ source: link, track, label: track ? track.artist + " — " + track.title : link.slice(-22) });
          } else if (/^https:\/\/open\.spotify\.com\/(playlist|album)\/[a-zA-Z0-9]{22}$/.test(link)) {
            setMessage("Читаем список треков…");
            const rows = await invoke<TrackFields[]>("spotidown_search", { query: link });
            if (!rows.length) throw Error("Нет доступных треков. Попробуйте импорт через Spotify.");
            for (const t of rows)
              if (t.source) list.push({ source: t.source, track: t, label: t.artist + " — " + t.title });
          } else throw Error("Нужна ссылка Spotify на трек, альбом или плейлист.");
        }
      }
      setMessage("Проверяем файлы в библиотеке…");
      const unresolved = list.filter(job => !job.file);
      const found = await existingFiles(root, unresolved.map(job => job.track ?? { source: job.source }));
      unresolved.forEach((job, index) => {
        const file = found[index];
        if (file) Object.assign(job, { file, label: file.artist + " — " + file.title, error: undefined });
      });
      setMessage("");
      setJobs([...list]);
      const pending = [...new Set(list.filter((job) => !job.file).map((job) => job.source))];
      let limited = false;
      const start = performance.now();
      for (let offset = 0; offset < pending.length && !stop.current; offset += parallel) {
        const sources = pending.slice(offset, offset + parallel);
        setActive(sources);
        let results: DownloadUpdate["result"][];
        try {
          results = await invoke<DownloadUpdate["result"][]>("spotidown_group", { directory: path, sources });
        } catch (error) {
          results = sources.map(() => ({ Err: String(error) }));
        }
        for (const [index, job] of list.entries()) {
          const slot = sources.indexOf(job.source);
          if (slot < 0 || job.file) continue;
          const result = results[slot];
          if ("Ok" in result) {
            const file = result.Ok;
            list[index] = { ...job, error: undefined, label: file.artist + " — " + file.title, file };
          } else {
            list[index] = { ...job, error: result.Err };
            if (/^(?:\[429\]|Spotidown вернул HTTP 429)/.test(result.Err)) limited = true;
          }
        }
        setJobs([...list]);
        if (limited) break;
      }
      const elapsed = Math.round((performance.now() - start) / 1000);
      setMessage(
        limited
          ? "Spotidown ограничил запросы. Подождите и продолжите с одним потоком."
          : (stop.current ? "Очередь остановлена" : "Обработка завершена") + " · " + elapsed + " с",
      );
    } catch (error) {
      setMessage(String(error));
    } finally {
      setActive([]);
      setRunning(false);
      onBusy(false);
    }
  }
  return (
    <>
      <p className="hint">
        MP3 с обложкой и тегами · Node.js 22+ и Edge или Chrome. Для полного списка большого плейлиста
        используйте вкладку Spotify.
      </p>
      <label className="field">
        <span>Ссылки Spotify · по одной на строку</span>
        <textarea
          rows={3}
          disabled={running}
          value={lines}
          placeholder="https://open.spotify.com/track/…"
          onChange={(e) => {
            setLines(e.target.value);
            setJobs([]);
          }}
        />
      </label>
      <div className="control-row">
        <label className="field">
          <span>Папка подборки</span>
          <input
            disabled={running}
            value={folder}
            placeholder="Например, Ночной сет"
            onChange={(e) => {
              setFolder(e.target.value);
              setJobs([]);
            }}
          />
        </label>
        <label className="field">
          <span>Одновременно</span>
          <select
            value={parallel}
            disabled={running}
            onChange={(event) => setParallel(Number(event.target.value))}
          >
            {streams.map(n=><option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        {running ? (
          <button
            onClick={() => {
              stop.current = true;
              setMessage("Остановка после текущей группы…");
            }}
          >
            Остановить
          </button>
        ) : (
          <button className="primary" disabled={!root || !lines.trim()} onClick={() => void run()}>
            Скачать MP3
          </button>
        )}
        {!running && jobs.length > saved.length && (
          <button onClick={() => void run(true)}>Продолжить и повторить ошибки</button>
        )}
        {!!saved.length && (
          <button
            disabled={running}
            onClick={() =>
              void invoke<string>("export_playlist", { directory, libraryRoot: root, tracks: saved })
                .then(setMessage)
                .catch((e) => setMessage(String(e)))
            }
          >
            Экспорт M3U8
          </button>
        )}
      </div>
      {!root && <small>Выберите папку для музыки вверху окна.</small>}
      {message && (
        <p role="status" className="message">
          {message}
        </p>
      )}
      {!!jobs.length && (
        <>
          <progress value={saved.length + failed} max={jobs.length} />
          <small>
            Готово {saved.length} из {jobs.length} · Уже скачано {saved.filter(f => f.reused).length} · Ошибок {failed} · {directory}
          </small>
          <ol className="queue">
            {jobs.map((j, i) => (
              <li key={i}>
                <strong>
                  {i + 1}. {j.label}
                </strong>
                <small className={j.error ? "failure" : ""}>
                  {active.includes(j.source) && !j.file
                    ? "Загрузка…"
                    : j.file?.reused ? "Уже скачано · " + j.file.filename + (j.file.coverWarning ? " · " + j.file.coverWarning : "") : (j.file?.coverWarning ?? j.file?.filename ?? j.error ?? "Ожидание")}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
