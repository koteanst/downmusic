import { useLayoutEffect, useState } from "react";

// WebView reports the usable width in logical pixels after Windows DPI scaling.
const minContentWidth = 650;
function maximum() {
  return Math.max(100, Math.min(160, Math.floor((window.innerWidth / minContentWidth) * 20) * 5));
}
export function useScale() {
  const [max, setMax] = useState(maximum);
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem("ui-scale")) || 100);
  const scale = Math.max(75, Math.min(preferred, max));
  function adjust(delta: number) {
    setPreferred(delta ? Math.min(max, Math.max(75, scale + delta)) : 100);
  }
  useLayoutEffect(() => {
    const resize = () => setMax(maximum());
    const keys = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey) return;
      const delta = ["+", "="].includes(event.key)
        ? 5
        : event.key === "-" || event.code === "Minus"
          ? -5
          : event.key === "0"
            ? 0
            : null;
      if (delta === null) return;
      event.preventDefault();
      adjust(delta);
    };
    document.body.style.zoom = String(scale / 100);
    document.body.style.setProperty("--viewport", 10000 / scale + "vh");
    localStorage.setItem("ui-scale", String(preferred));
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", keys);
    };
  }, [scale, max, preferred]);
  return { scale, max, adjust };
}
