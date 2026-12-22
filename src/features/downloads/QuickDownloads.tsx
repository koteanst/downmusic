import { Icon } from "../../app/Signal";
import type { TrackFields } from "../library/model";
import type { QuickDownloads } from "./useQuickDownloads";

const labels = { waiting: "В очереди", running: "Загрузка", saved: "Готово", failed: "Повторить" };
export function SaveButton({
  queue,
  track,
  directory,
}: {
  queue: QuickDownloads;
  track: TrackFields;
  directory?: string;
}) {
  const job = queue.find(track, directory);
  const state = job?.state;
  return (
    <button
      className={"save-track " + (state ?? "")}
      disabled={!track.source || queue.limited || (!!state && state !== "failed")}
      title={job?.error || job?.file?.coverWarning || job?.file?.filename || job?.directory || "Скачать MP3"}
      onClick={() => void queue.save([track], directory)}
    >
      {state === "running" ? (
        <i />
      ) : (
        <Icon
          id={
            state === "saved"
              ? "done"
              : state === "waiting"
                ? "clock"
                : state === "failed"
                  ? "retry"
                  : "downloads"
          }
        />
      )}
      {job?.file?.reused ? "Уже скачано" : state ? labels[state] : "Скачать"}
    </button>
  );
}
export function QuickQueue({ queue }: { queue: QuickDownloads }) {
  const { list, active, limited } = queue;
  const failures = list.filter((j) => j.state === "failed").length;
  const reused = list.filter(j => j.file?.reused).length;
  const finished = list.length - active;
  if (!list.length) return null;
  return (
    <section className="panel workspace-panel quick">
      <div className="control-row">
        <h2>Из поиска</h2>
        <span role="status">
          Скачано {finished - failures - reused} · Уже скачано {reused} из {list.length}
          {failures > 0 && " · Ошибок " + failures}
        </span>
        {limited || failures > 0 ? (
          <button onClick={queue.resume}>{limited ? "Продолжить" : "Повторить ошибки"}</button>
        ) : null}
        {!!finished && (
          <button className="link-button" onClick={queue.clear}>
            Убрать завершённые
          </button>
        )}
      </div>
      <progress aria-label="Обработано треков" max={list.length} value={finished} />
      {limited && <p className="message">Spotidown ограничил запросы. Подождите и нажмите «Продолжить».</p>}
      <div className="quick-list">
        {list.map(({ track, directory, source, error, file }) => (
          <div className="quick-item" key={directory + "\n" + source}>
            {track.cover ? <img src={track.cover} loading="lazy" alt="" /> : <Icon id="jamendo" />}
            <div>
              <strong>{track.title}</strong>
              <small>{track.artist}</small>
              <small title={directory}>{directory}</small>
              {(error || file?.coverWarning) && <p className="warning">{error || file?.coverWarning}</p>}
            </div>
            <SaveButton queue={queue} track={track} directory={directory} />
          </div>
        ))}
      </div>
    </section>
  );
}
