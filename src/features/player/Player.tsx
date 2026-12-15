import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type RefObject } from "react";
import { TrackArtwork } from "../library/TrackArtwork";
import { timeLabel, type LocalTrack } from "../library/model";
import "./player.css";

const paths = {
  play: "M7 4v16l13-8Z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  previous: "M6 5v14M19 5 9 12l10 7Z",
  next: "M18 5v14M5 5l10 7-10 7Z",
  sound: "M3 9h4l5-4v14l-5-4H3zM15 9q3 3 0 6M18 6q6 6 0 12",
  mute: "M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5",
  close: "M6 6l12 12M6 18 18 6",
};
export function Glyph({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="20"
      height="20"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill={["sound", "mute", "close"].includes(name) ? "none" : "currentColor"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function Slider({
  label,
  value,
  max,
  onChange,
  description,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
  description: string;
}) {
  return (
    <label className="level">
      <progress aria-hidden="true" max={max || 1} value={value} />
      <input
        type="range"
        min={0}
        max={max || 1}
        step={label === "Громкость" ? 1 : 0.1}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          onChange(Math.max(0, Math.min(max, value + (event.key === "ArrowLeft" ? -5 : 5))));
        }}
        aria-label={label}
        aria-valuetext={description}
        disabled={!max}
        value={value}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

type Props = {
  root: string;
  track: LocalTrack;
  queue: LocalTrack[];
  playing: boolean;
  toggleRef: RefObject<HTMLButtonElement | null>;
  onPlaying: (active: boolean) => void;
  onSelect: (track: LocalTrack | null) => void;
};
export function Player({ root, track, queue, playing, toggleRef, onPlaying, onSelect }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const [muted, setMuted] = useState(false);
  const volumeBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const slider = volumeBox.current!.querySelector(".level")!;
    function wheel(event: Event) {
      const e = event as WheelEvent;
      if (e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      setVolume((old) => Math.max(0, Math.min(100, (muted ? 0 : old) - Math.sign(e.deltaY) * 2)));
      setMuted(false);
    }
    slider.addEventListener("wheel", wheel, { passive: false });
    return () => slider.removeEventListener("wheel", wheel);
  }, [muted]);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [volume, setVolume] = useState(() =>
    Math.max(0, Math.min(100, Number(localStorage.getItem("player-volume") ?? 65))),
  );
  const [retry, setRetry] = useState(0);
  const index = queue.findIndex((t) => t.path === track.path);
  const previous = index > 0 ? queue[index - 1] : undefined;
  const next = queue[index + 1];
  const path = track.path;

  useEffect(() => {
    const el = audio.current!;
    // A quadratic gain curve preserves fine control at low listening levels.
    el.volume = (volume / 100) ** 2;
    el.muted = muted;
    localStorage.setItem("player-volume", String(volume));
  }, [volume, muted, path]);

  useEffect(() => {
    const el = audio.current!;
    let disposed = false;
    let token = "";
    const release = (key: string) => void invoke("close_audio", { token: key }).catch(() => {});
    setPosition(0);
    setDuration(0);
    setError("");
    onPlaying(false);
    invoke<string>("open_audio", { root, path })
      .then(async (key) => {
        if (disposed) {
          release(key);
          return;
        }
        token = key;
        el.src = convertFileSrc(key, "track");
        try {
          await el.play();
        } catch (e) {
          if (!disposed && (e as Error).name !== "AbortError")
            setError("Не удалось воспроизвести. Проверьте формат файла.");
        }
      })
      .catch(() => {
        if (!disposed) setError("Файл недоступен. Обновите библиотеку.");
      });
    return () => {
      disposed = true;
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (token) release(token);
    };
  }, [root, path, retry, onPlaying]);

  function toggle() {
    const el = audio.current!;
    if (error) {
      setRetry((n) => n + 1);
      return;
    }
    if (!el.getAttribute("src")) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    void el.play().catch((e) => {
      if (e.name !== "AbortError" && audio.current === el) setError("Ошибка воспроизведения.");
    });
  }
  const status = error ? "Повторить" : playing ? "Пауза" : "Воспроизвести";
  return createPortal(
    <section className="player" aria-label="Плеер">
      <audio
        key={path}
        ref={audio}
        onPlaying={() => onPlaying(true)}
        onPause={() => onPlaying(false)}
        onError={(e) => {
          if (e.currentTarget.getAttribute("src")) {
            onPlaying(false);
            setError("Не удалось прочитать аудиофайл.");
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d)) setDuration(d);
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onEnded={() => {
          onPlaying(false);
          if (next) onSelect(next);
        }}
      />
      <div className="now">
        <TrackArtwork root={root} track={track} />
        <div>
          <strong title={track.title}>{track.title}</strong>
          {error ? (
            <small className="failure" role="alert">
              {error}
            </small>
          ) : (
            <small title={track.artist}>{track.artist || track.album || track.format}</small>
          )}
        </div>
        {playing && (
          <span className="meters" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
      <div className="transport">
        <div className="buttons">
          <button
            title="Предыдущий трек"
            aria-label="Предыдущий трек"
            disabled={!previous}
            onClick={() => previous && onSelect(previous)}
          >
            <Glyph name="previous" />
          </button>
          <button className="play" ref={toggleRef} aria-label={status} title={status} onClick={toggle}>
            <Glyph name={playing ? "pause" : "play"} />
          </button>
          <button
            title="Следующий трек"
            aria-label="Следующий трек"
            disabled={!next}
            onClick={() => next && onSelect(next)}
          >
            <Glyph name="next" />
          </button>
        </div>
        <div className="timeline">
          <span>{timeLabel(Math.floor(position))}</span>
          <Slider
            label="Перемотка"
            value={Math.min(duration, position)}
            max={duration}
            description={timeLabel(Math.floor(position))}
            onChange={(v) => {
              audio.current!.currentTime = v;
              setPosition(v);
            }}
          />
          <span>{timeLabel(Math.floor(duration || track.duration))}</span>
        </div>
      </div>
      <div ref={volumeBox} className="volume">
        <button
          aria-label={muted || !volume ? "Включить звук" : "Выключить звук"}
          onClick={() => {
            if (!volume) {
              setVolume(65);
              setMuted(false);
            } else setMuted(!muted);
          }}
        >
          <Glyph name={muted || !volume ? "mute" : "sound"} />
        </button>
        <Slider
          label="Громкость"
          value={muted ? 0 : volume}
          max={100}
          description={Math.round(muted ? 0 : volume) + "%"}
          onChange={(v) => {
            setVolume(v);
            setMuted(false);
          }}
        />
        <span>{muted ? 0 : Math.round(volume)}%</span>
        <button title="Закрыть плеер" aria-label="Закрыть плеер" onClick={() => onSelect(null)}>
          <Glyph name="close" />
        </button>
      </div>
    </section>,
    document.body,
  );
}
