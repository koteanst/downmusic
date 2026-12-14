import { invoke } from "../diagnostics/commands";
import { useEffect, useRef, useState } from "react";
import type { SavedTrack } from "./model";
import type { TrackFields } from "../library/model";

export type PickList = { tracks: TrackFields[]; name?: string };
type Entry = { source: string; label: string; file?: SavedTrack; error?: string };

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
  const [active, setActive] = useState(-1);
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
        const names = new Map(
          selection?.tracks.filter((t) => t.title).map((t) => [t.source, t.artist + " — " + t.title]),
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
            list.push({ source: link, label: names.get(link) ?? link.slice(-22) });
          } else if (/^https:\/\/open\.spotify\.com\/(playlist|album)\/[a-zA-Z0-9]{22}$/.test(link)) {
            setMessage("Читаем список треков…");
            const rows = await invoke<TrackFields[]>("spotidown_search", { query: link });
            if (!rows.length) throw Error("Нет доступных треков. Попробуйте импорт через Spotify.");
            for (const t of rows)
              if (t.source) list.push({ source: t.source, label: t.artist + " — " + t.title });
          } else throw Error("Нужна ссылка Spotify на трек, альбом или плейлист.");
        }
      }
      setMessage("");
      setJobs([...list]);
      const done = new Map(list.flatMap((j) => (j.file ? [[j.source, j.file] as const] : [])));
      for (const [index, job] of list.entries()) {
        if (stop.current) break;
        if (job.file) continue;
        setActive(index);
        try {
          const file =
            done.get(job.source) ??
            (await invoke<SavedTrack>("spotidown_save", { directory: path, source: job.source }));
          done.set(job.source, file);
          list[index] = { source: job.source, label: file.artist + " — " + file.title, file };
        } catch (e) {
          list[index] = { ...job, error: String(e) };
        }
        setJobs([...list]);
      }
      setMessage(stop.current ? "Очередь остановлена" : "Обработка завершена");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setActive(-1);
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
        {running ? (
          <button
            onClick={() => {
              stop.current = true;
              setMessage("Остановка после текущего запроса…");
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
              void invoke<string>("export_playlist", { directory, tracks: saved })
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
            Готово {saved.length} из {jobs.length} · Ошибок {failed} · {directory}
          </small>
          <ol className="queue">
            {jobs.map((j, i) => (
              <li key={i}>
                <strong>
                  {i + 1}. {j.label}
                </strong>
                <small className={j.error ? "failure" : ""}>
                  {active === i
                    ? "Загрузка…"
                    : (j.file?.coverWarning ?? j.file?.filename ?? j.error ?? "Ожидание")}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
