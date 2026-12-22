import { useRef, useState } from "react";
import { invoke } from "../diagnostics/commands";
import type { TrackFields } from "../library/model";
import { existingFiles } from "./existing";
import type { DownloadUpdate, SavedTrack } from "./model";

type Job = {
  track: TrackFields;
  directory: string;
  parallel: number;
  source: string;
  checked?: boolean;
  state: "waiting" | "running" | "saved" | "failed";
  file?: SavedTrack;
  error?: string;
};
const key = (directory: string, source: string) => JSON.stringify([directory, source]);

export function useQuickDownloads(folder: string, chooseFolder: () => Promise<string | undefined>) {
  const queue = useRef(new Map<string, Job>());
  const running = useRef(false);
  const paused = useRef(false);
  const throttled = useRef(false);
  const [jobs, setJobs] = useState(new Map<string, Job>());
  const [limited, setLimited] = useState(false);
  const publish = () => setJobs(new Map(queue.current));

  async function drain() {
    if (running.current || paused.current) return;
    running.current = true;
    try {
      while (true) {
        const pending = [...queue.current.values()].filter((job) => job.state === "waiting");
        if (!pending.length) break;
        const { directory, parallel } = pending[0];
        const unchecked = pending.filter(job => job.directory === directory && !job.checked);
        if (unchecked.length) {
          try {
            const found = await existingFiles(directory, unchecked.map(job => job.track));
            unchecked.forEach((job, i) => {
              const file = found[i];
              queue.current.set(key(directory, job.source), file
                ? { ...job, state: "saved", file }
                : { ...job, checked: true });
            });
          } catch (reason) {
            for (const job of unchecked)
              queue.current.set(key(directory, job.source), { ...job, state: "failed", error: String(reason) });
          }
          publish();
          continue;
        }
        const group = pending
          .filter((job) => job.directory === directory && job.parallel === parallel)
          .slice(0, throttled.current ? 1 : parallel);
        for (const job of group) queue.current.set(key(directory, job.source), { ...job, state: "running" });
        publish();
        const sources = group.map((job) => job.source);
        let results: DownloadUpdate["result"][];
        try {
          results = await invoke<DownloadUpdate["result"][]>("spotidown_group", { directory, sources });
        } catch (error) {
          results = sources.map(() => ({ Err: String(error) }));
        }
        group.forEach((job, i) => {
          const result = results[i] ?? { Err: "Нет ответа от сервиса" };
          if ("Err" in result && /^(?:\[429\]|Spotidown вернул HTTP 429)/.test(result.Err)) {
            paused.current = true;
            setLimited(true);
            throttled.current = true;
          }
          queue.current.set(
            key(directory, job.source),
            "Ok" in result
              ? { ...job, state: "saved", file: result.Ok }
              : { ...job, state: "failed", error: result.Err },
          );
        });
        publish();
        if (paused.current) break;
      }
    } finally {
      running.current = false;
      if (!paused.current) throttled.current = false;
    }
  }
  async function save(tracks: TrackFields[], directory = folder, parallel = 3) {
    const target = directory || (await chooseFolder());
    if (!target) return;
    for (const track of tracks) {
      const source = track.source;
      if (!source) continue;
      const id = key(target, source);
      const old = queue.current.get(id);
      if (!old || old.state === "failed" || old.state === "saved")
        queue.current.set(id, { track, source, parallel, directory: target, state: "waiting" });
    }
    publish();
    void drain();
  }
  function resume() {
    paused.current = false;
    setLimited(false);
    for (const [id, job] of queue.current)
      if (job.state === "failed") queue.current.set(id, { ...job, state: "waiting", checked: false, error: undefined });
    publish();
    void drain();
  }
  function clear() {
    for (const [id, job] of queue.current)
      if (job.state === "saved" || job.state === "failed") queue.current.delete(id);
    if (!queue.current.size) {
      paused.current = false;
      throttled.current = false;
      setLimited(false);
    }
    publish();
  }
  const list = [...jobs.values()];
  const find = (track: TrackFields, directory = folder) => jobs.get(key(directory, track.source ?? ""));
  return {
    list,
    save,
    find,
    resume,
    limited,
    clear,
    active: list.filter((j) => j.state === "waiting" || j.state === "running").length,
  };
}
export type QuickDownloads = ReturnType<typeof useQuickDownloads>;
