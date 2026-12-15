import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { LocalTrack } from "./model";

export function TrackArtwork({
  root,
  track,
}: {
  root: string;
  track: LocalTrack;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setUrl("");
    if (!visible) return;
    let cancelled = false;
    let src = "";
    invoke<ArrayBuffer>("track_artwork", { root, path: track.path })
      .then((bytes) => {
        if (cancelled || !bytes.byteLength) return;
        src = URL.createObjectURL(new Blob([bytes]));
        setUrl(src);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [visible, root, track]);
  const tone = Array.from(track.path).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) % 5,
    0,
  );
  const initials = [track.artist, track.title]
    .map((value) => Array.from(value.trim())[0])
    .join("")
    .toUpperCase();
  return (
    <span aria-hidden="true" ref={ref} className={"artwork tone-" + tone}>
      {url ? (
        <img
          alt=""
          width="44"
          height="44"
          decoding="async"
          src={url}
          onError={() => setUrl("")}
        />
      ) : (
        initials || "♫"
      )}
    </span>
  );
}
