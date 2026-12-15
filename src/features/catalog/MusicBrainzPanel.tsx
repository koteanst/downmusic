import { invoke } from "../diagnostics/commands";
import { useState } from "react";
import { ExportControls } from "../library/ExportControls";
import { timeLabel, type TrackFields } from "../library/model";

type Page = { tracks: TrackFields[]; nextOffset: number | null; provider: string };

import type { QuickDownloads } from "../downloads/useQuickDownloads";
import { SaveButton } from "../downloads/QuickDownloads";
import { BatchDialog } from "../downloads/BatchDialog";
import { useRowSelection } from "../selection/useRowSelection";

export function MusicBrainzPanel({
  queue,
  folders,
  remember,
  busy,
}: {
  queue: QuickDownloads;
  folders: string[];
  remember: (path: string) => void;
  busy: boolean;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [history, setHistory] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem("recent-search") || "[]"),
  );
  const direct = (text: string) => /^https:\/\/open\.spotify\.com\//.test(text);

  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [rows, setRows] = useState<TrackFields[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState("");
  const canDownload = provider === "Spotidown";
  const [choice, setChoice] = useState("spotidown");

  const [batchFolder, setBatchFolder] = useState("");
  const [dialog, setDialog] = useState(false);
  const selection = useRowSelection(
    rows.map((_, i) => i),
    picked,
    setPicked,
  );
  const eligible = rows.filter((row, i) => row.source && (!picked.length || picked.includes(i)));

  async function search(offset: number, text: string, catalog = choice) {
    setBatchFolder("");
    setPending(true);
    setMessage("");
    try {
      const page: Page =
        catalog === "spotidown"
          ? {
              tracks: await invoke<TrackFields[]>("spotidown_search", { query: text.trim() }),
              provider: "Spotidown",
              nextOffset: null,
            }
          : await invoke<Page>("musicbrainz_search", { query: text, offset, provider: catalog });
      if (!offset) {
        setPicked([]);
        if (!direct(text)) {
          const recent = [text.trim(), ...history.filter((q) => q !== text.trim())].slice(0, 5);
          setHistory(recent);
          localStorage.setItem("recent-search", JSON.stringify(recent));
        }
      }
      setRows((old) => (offset ? [...old, ...page.tracks] : page.tracks));
      setNextOffset(page.nextOffset);
      setActiveQuery(text);
      setProvider(page.provider);
      if (!offset && !page.tracks.length) setMessage("Записи не найдены.");
    } catch (error) {
      setMessage(String(error));
      if (!offset) {
        setRows([]);
        setPicked([]);
        setNextOffset(null);
        setProvider("");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel workspace-panel">
      <form
        className="control-row"
        onSubmit={(event) => {
          event.preventDefault();
          void search(0, query);
        }}
      >
        <input
          disabled={pending}
          placeholder={
            choice === "spotidown" ? "Исполнитель, трек или ссылка Spotify" : "Трек или исполнитель"
          }
          aria-label="Поиск музыки"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label="Каталог поиска"
          value={choice}
          disabled={pending}
          onChange={(event) => {
            setMessage("");
            setChoice(event.target.value);
            setPicked([]);
            setRows([]);
            setNextOffset(null);
            setProvider("");
          }}
        >
          <option value="spotidown">Spotidown</option>
          <option value="apple">iTunes Store</option>
          <option value="musicbrainz">MusicBrainz</option>
        </select>
        <button className="primary" disabled={pending || !query.trim()}>
          {pending ? "Поиск…" : "Найти"}
        </button>
      </form>
      {dialog && (
        <BatchDialog
          queue={queue}
          tracks={eligible}
          folders={folders}
          remember={remember}
          close={(path) => {
            if (path) setBatchFolder(path);
            setDialog(false);
          }}
        />
      )}
      {batchFolder && (
        <small role="status">
          Папка последней загрузки · {batchFolder} · Подробности в разделе «Загрузки»
        </small>
      )}
      {queue.limited && (
        <p role="alert" className="message">
          Лимит запросов Spotidown. Продолжите позже в разделе «Загрузки».
        </p>
      )}
      {!rows.length && !pending && (
        <div className="suggest">
          <small>{history.length ? "Недавние запросы" : "Попробуйте найти"}</small>
          {(history.length ? history : ["Daft Punk", "The Weeknd", "Fred again..", "Björk"]).map((q) => (
            <button
              key={q}
              onClick={() => {
                setQuery(q);
                void search(0, q);
              }}
            >
              {q}
            </button>
          ))}
          {!!history.length && (
            <button
              className="link-button"
              onClick={() => {
                setHistory([]);
                localStorage.removeItem("recent-search");
              }}
            >
              Очистить
            </button>
          )}
        </div>
      )}
      {pending && <progress aria-label="Поиск" />}
      {!!rows.length && (
        <div className="control-row">
          <strong>
            {provider} · {rows.length}
          </strong>
          {canDownload && (
            <>
              <button onClick={() => setPicked(picked.length === rows.length ? [] : rows.map((_, i) => i))}>
                {picked.length === rows.length ? "Снять выбор" : "Выбрать все"}
              </button>
              <button
                className="primary"
                disabled={busy || queue.limited || !eligible.length}
                onClick={() => setDialog(true)}
              >
                {eligible.length
                  ? (picked.length ? "Скачать выбранные" : "Скачать все") + " · " + eligible.length
                  : "Добавлено"}
              </button>
            </>
          )}
        </div>
      )}
      {canDownload && direct(activeQuery) && (
        <small>
          Показаны треки, доступные через Spotidown. Для проверки полного списка откройте импорт Spotify.
        </small>
      )}
      {message && (
        <p className="message" role="status">
          {message}
        </p>
      )}
      {message && choice === "spotidown" && !pending && query.trim() && !direct(query.trim()) && (
        <button
          onClick={() => {
            setChoice("apple");
            setRows([]);
            setPicked([]);
            setProvider("");
            void search(0, query, "apple");
          }}
        >
          Искать в iTunes Store · только метаданные
        </button>
      )}
      {rows.length > 0 && (
        <div className="result-table discovery-table">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Трек</th>
                <th>Время</th>
                <th>{canDownload ? "Загрузка" : "Источник"}</th>
              </tr>
            </thead>
            <tbody {...(canDownload ? selection : {})}>
              {rows.map((row, index) => (
                <tr key={index}>
                  <td>
                    {canDownload ? (
                      <input
                        type="checkbox"
                        aria-label={row.title}
                        checked={picked.includes(index)}
                        onChange={() =>
                          setPicked(
                            picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index],
                          )
                        }
                      />
                    ) : (
                      index + 1
                    )}
                  </td>
                  <td>
                    <div className="track">
                      {row.cover && <img src={row.cover} width="46" height="46" loading="lazy" alt="" />}
                      <div>
                        <strong>{row.title}</strong>
                        <small>{[row.artist, row.album, row.year].filter(Boolean).join(" · ")}</small>
                        {canDownload && queue.find(row)?.error && (
                          <p className="warning">{queue.find(row)?.error}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>{row.duration ? timeLabel(row.duration) : "—"}</td>
                  <td>
                    <button
                      className="link-button"
                      title="Открыть источник"
                      aria-label="Открыть источник"
                      onClick={() =>
                        void invoke("open_music_link", { link: row.source }).catch((error) =>
                          setMessage(String(error)),
                        )
                      }
                    >
                      {canDownload ? "↗" : "Открыть ↗"}
                    </button>
                    {canDownload && <SaveButton track={row} queue={queue} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {nextOffset !== null && (
        <button disabled={pending} onClick={() => void search(nextOffset, activeQuery)}>
          Загрузить ещё
        </button>
      )}
      {rows.length > 0 && (
        <ExportControls
          rows={picked.length ? rows.filter((_, i) => picked.includes(i)) : rows}
          name={provider || "Downmusic"}
        />
      )}
    </section>
  );
}
