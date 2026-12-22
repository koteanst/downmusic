import { useEffect, useMemo, useState } from "react";
import { invoke } from "../diagnostics/commands";
import type { LibraryIndex, LocalTrack } from "../library/model";
import { TrackAnalysis } from "./TrackAnalysis";
import "./analysis.css";

const PAGE_SIZE = 8;
export function AnalysisPanel({ root }: { root: string }) {
  const [index, setIndex] = useState<LibraryIndex | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [track, setTrack] = useState<LocalTrack | null>(null);
  useEffect(() => {
    if (!root) return;
    let live = true;
    setError("");
    setIndex(null);
    setTrack(null);
    setPage(0);
    invoke<LibraryIndex>("browse_library", { root })
      .then((v) => {
        if (live) setIndex(v);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [root, revision]);
  const matches = useMemo(() => {
    const words = query.trim().toLocaleLowerCase().split(/\s+/);
    return (index?.tracks ?? []).filter((t) => {
      const text = [t.title, t.artist, t.album, t.path]
        .join(" ")
        .toLocaleLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [index, query]);
  return (
    <section className="panel workspace-panel analysis-panel">
      <header>
        <small>ЛОКАЛЬНАЯ БИБЛИОТЕКА</small>
        <h2>Анализ трека</h2>
        <p>
          Найдите запись, чтобы посмотреть волну и разметить фразы для сведения.
        </p>
      </header>
      {!root ? (
        <p className="hint">Выберите папку для музыки в верхней панели.</p>
      ) : (
        <>
          <div className="control-row">
            <input
              type="search"
              aria-label="Найти локальный трек"
              placeholder="Название, исполнитель, папка…"
              value={query}
              onChange={(e) => {
                setQuery(e.currentTarget.value);
                setPage(0);
              }}
            />
            <button onClick={() => setRevision((n) => n + 1)}>Обновить</button>
          </div>
          {error ? (
            <p className="failure" role="alert">
              {error}
            </p>
          ) : !index ? (
            <p role="status">Читаю библиотеку…</p>
          ) : (
            <>
              <div className="analysis-count">
                <small>
                  Найдено: {matches.length}
                  {index.skipped > 0 && " · Пропущено: " + index.skipped}
                </small>
                {matches.length > PAGE_SIZE && (
                  <div>
                    <button
                      disabled={page === 0}
                      aria-label="Предыдущие треки"
                      onClick={() => setPage((n) => n - 1)}
                    >
                      ←
                    </button>
                    <small>
                      {page + 1} / {Math.ceil(matches.length / PAGE_SIZE)}
                    </small>
                    <button
                      disabled={(page + 1) * PAGE_SIZE >= matches.length}
                      aria-label="Следующие треки"
                      onClick={() => setPage((n) => n + 1)}
                    >
                      →
                    </button>
                  </div>
                )}
              </div>
              {matches.length ? (
                <div className="analysis-results">
                  {matches
                    .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
                    .map((t) => (
                      <button
                        key={t.path}
                        title={t.path}
                        aria-pressed={track?.path === t.path}
                        onClick={() => setTrack(t)}
                      >
                        <strong>{t.title}</strong>
                        <small>
                          {[t.artist, t.path].filter(Boolean).join(" · ")}
                        </small>
                      </button>
                    ))}
                </div>
              ) : (
                <p>
                  {index.tracks.length
                    ? "Совпадений нет."
                    : "В этой папке не найдены аудиофайлы."}
                </p>
              )}
            </>
          )}
          {track && (
            <TrackAnalysis key={track.path} root={root} track={track} />
          )}
        </>
      )}
    </section>
  );
}
