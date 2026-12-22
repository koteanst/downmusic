import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { timeLabel, type LocalTrack } from "../library/model";

type Beat = { bpm: number; offset: number };
type Summary = {
  duration: number;
  peaks: number[];
  beat: Beat | null;
  changes: { time: number; rising: boolean }[];
};

const stamp = (time: number) => timeLabel(Math.floor(time));
let latestJob = 0;
const WIDTH = 1000;
const HEIGHT = 140;

function Wave({
  summary,
  boundaries,
  position,
  seek,
}: {
  summary: Summary;
  boundaries: number[];
  position: number;
  seek: (time: number) => void;
}) {
  const shape = useMemo(() => {
    const n = summary.peaks.length;
    return summary.peaks
      .map((v, i) => {
        const x = (((i + 0.5) * WIDTH) / n).toFixed(2);
        const amp = (v / 255) * (HEIGHT / 2 - 4);
        return (
          "M" +
          x +
          " " +
          (HEIGHT / 2 - amp).toFixed(1) +
          "v" +
          (amp * 2).toFixed(1)
        );
      })
      .join("");
  }, [summary.peaks]);
  const x = (t: number) => (t / summary.duration) * WIDTH;
  const stride = Math.max(1, Math.ceil(boundaries.length / 30));
  const gx = x(position);
  return (
    <div className="analysis-wave">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Пиковая амплитуда трека, границы фраз и изменения громкости"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          seek((summary.duration * (e.clientX - box.left)) / box.width);
        }}
      >
        {boundaries.map(
          (t, i) =>
            i % stride === 0 && (
              <g key={i} data-phrase={i}>
                {!((i / stride) % 2) && (
                  <rect
                    className="phrase-band"
                    x={x(t)}
                    y={0}
                    width={x((boundaries[i + stride] ?? summary.duration) - t)}
                    height={HEIGHT}
                  />
                )}
                <path className="phrase-line" d={`M${x(t)} 0V${HEIGHT}`} />
              </g>
            ),
        )}
        <path className="wave-axis" d={`M0 ${HEIGHT / 2}H${WIDTH}`} />
        <path
          className="wave-shape"
          strokeWidth={Math.max(1, WIDTH / summary.peaks.length)}
          d={shape}
        />
        {summary.changes.map((c) => (
          <path
            key={c.time}
            className={c.rising ? "energy-up" : "energy-down"}
            d={
              c.rising
                ? `M${x(c.time)} 4l5 8h-10z`
                : `M${x(c.time)} 12l5 -8h-10z`
            }
          />
        ))}
        <path className="play-cursor" d={`M${gx} 0V${HEIGHT}`} />
      </svg>
      <div className="wave-scale">
        <span>0:00</span>
        <span>{stamp(summary.duration / 2)}</span>
        <span>{stamp(summary.duration)}</span>
      </div>
      {stride > 1 && (
        <small>
          Для читаемости показана каждая {stride}-я граница; переход доступен по
          каждой фразе.
        </small>
      )}
    </div>
  );
}

export function TrackAnalysis({
  root,
  track,
}: {
  root: string;
  track: LocalTrack;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [playError, setPlayError] = useState("");
  const [ready, setReady] = useState(false);
  const [position, setPosition] = useState(0);
  const [bars, setBars] = useState(16);
  const [cue, setCue] = useState<number | null>(null);
  const path = track.path;
  useEffect(() => {
    const el = audio.current!;
    let disposed = false;
    const job = (latestJob = Math.max(latestJob + 2, Date.now() * 2));
    let token = "";
    const release = (key: string) =>
      void invoke("close_audio", { token: key }).catch(() => {});
    // Preview only replaces library audio when explicitly played. If the main
    // player is resumed from its controls, it in turn pauses this preview.
    const coordinatePlayback = (event: Event) => {
      const other = document.querySelector<HTMLAudioElement>(".player audio");
      if (event.target === el) other?.pause();
      else if (event.target === other) el.pause();
    };
    document.addEventListener("play", coordinatePlayback, true);
    el.volume =
      (Math.max(
        0,
        Math.min(100, Number(localStorage.getItem("player-volume") ?? 65) || 0),
      ) /
        100) **
      2;
    invoke<string>("open_audio", { root, path })
      .then((key) => {
        if (disposed) {
          release(key);
          return;
        }
        token = key;
        el.src = convertFileSrc(key, "track");
      })
      .catch(() => {
        if (!disposed)
          setPlayError("Не удалось открыть файл для прослушивания.");
      });
    invoke<Summary>("waveform_analysis", { root, path, job })
      .then((value) => {
        if (!disposed) setSummary(value);
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      void invoke("cancel_waveform", { job }).catch(() => {});
      document.removeEventListener("play", coordinatePlayback, true);
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (token) release(token);
    };
  }, [root, path]);

  const boundaries = useMemo(() => {
    if (!summary?.beat) return [];
    const origin = cue ?? summary.beat.offset;
    const period = (60 / summary.beat.bpm) * 4 * bars;
    // A manually set downbeat aligns the grid in both directions.
    const first = cue === null ? origin : origin % period;
    const out: number[] = [];
    for (let t = first; t < summary.duration - 0.02; t += period) out.push(t);
    return out;
  }, [summary, bars, cue]);
  function seek(t: number) {
    const el = audio.current;
    if (!el || !ready || !Number.isFinite(el.duration)) return;
    el.currentTime = Math.max(0, Math.min(el.duration, t));
    setPosition(el.currentTime);
  }
  const prev = boundaries.filter((t) => t < position - 0.06).at(-1);
  const next = boundaries.find((t) => t > position + 0.06);
  return (
    <div className="analysis-detail">
      <div>
        <small>ВОЛНА И ФРАЗЫ</small>
        <h2>{track.title}</h2>
        <p>
          {[track.artist, track.album, track.format]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <audio
        ref={audio}
        controls
        preload="metadata"
        aria-label="Прослушивание и перемотка трека"
        onLoadedMetadata={() => setReady(true)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onError={(e) => {
          if (e.currentTarget.getAttribute("src")) {
            setReady(false);
            setPlayError("Этот файл не воспроизводится в плеере.");
          }
        }}
      />
      {playError && (
        <p className="failure" role="alert">
          {playError}
        </p>
      )}
      {error ? (
        <p className="failure" role="alert">
          {error}
        </p>
      ) : !summary ? (
        <p role="status">Читаю аудиодорожку…</p>
      ) : (
        <>
          <div className="analysis-facts">
            <strong>
              {summary.beat
                ? "≈ " + summary.beat.bpm.toFixed(1) + " BPM"
                : "Темп не определён"}
            </strong>
            <span>{stamp(summary.duration)}</span>
            <span>Пиковая амплитуда</span>
          </div>
          {summary.beat && (
            <div
              className="analysis-bars"
              role="group"
              aria-label="Длина фразы"
            >
              {[8, 16, 32].map((n) => (
                <button
                  key={n}
                  aria-pressed={bars === n}
                  onClick={() => setBars(n)}
                >
                  {n} тактов
                </button>
              ))}
            </div>
          )}
          <Wave
            summary={summary}
            position={position}
            boundaries={boundaries}
            seek={seek}
          />
          {summary.beat ? (
            <>
              <div className="analysis-actions">
                <button
                  disabled={!ready || prev === undefined}
                  aria-label="Предыдущая граница"
                  onClick={() => prev !== undefined && seek(prev)}
                >
                  ← Назад
                </button>
                <button
                  disabled={!ready || next === undefined}
                  aria-label="Следующая граница"
                  onClick={() => next !== undefined && seek(next)}
                >
                  Дальше →
                </button>
                <button
                  disabled={!ready}
                  onClick={() => setCue(audio.current!.currentTime)}
                >
                  Начало фразы здесь
                </button>
                {cue !== null && (
                  <button onClick={() => setCue(null)}>
                    Сбросить привязку
                  </button>
                )}
              </div>
              <small>
                Сетка предполагает размер 4/4 и постоянный темп. Вертикали
                обозначают интервалы по {bars} тактов, а не распознанные куплеты
                или припевы.{" "}
                {cue === null
                  ? "Начало оценено по удару; если оно не совпало, выставьте его на слух."
                  : "Ручная привязка: " + stamp(cue) + "."}
              </small>
            </>
          ) : (
            <small>
              Устойчивого ритма не найдено. Волна доступна без сетки фраз.
            </small>
          )}
          <div className="analysis-energy">
            <strong>Изменения громкости</strong>
            {summary.changes.length ? (
              <>
                <small>
                  Возможные переходы: ▲ рост, ▼ спад. Нажмите метку, чтобы
                  послушать.
                </small>
                <div className="energy-marks">
                  {summary.changes.map((c) => (
                    <button
                      key={c.time}
                      disabled={!ready}
                      onClick={() => seek(c.time)}
                    >
                      {c.rising ? "▲" : "▼"} {stamp(c.time)}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <small>Выраженных перепадов не найдено.</small>
            )}
          </div>
        </>
      )}
    </div>
  );
}
