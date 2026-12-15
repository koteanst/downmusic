import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

const icons = {
  minimize: "M3 10h14",
  maximize: "M4 4h12v12H4Z",
  restore: "M7 7V3h10v10h-4M3 7h10v10H3Z",
  close: "M4 4l12 12M16 4 4 16",
};

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const sync = () =>
      void getCurrentWindow()
        .isMaximized()
        .then((value) => {
          if (active) setMaximized(value);
        })
        .catch(() => {
          if (active) setError(true);
        });
    sync();
    window.addEventListener("resize", sync);
    return () => {
      active = false;
      window.removeEventListener("resize", sync);
    };
  }, []);
  async function run(action: "minimize" | "toggleMaximize" | "close") {
    try {
      setError(false);
      const win = getCurrentWindow();
      await win[action]();
      if (action === "toggleMaximize") setMaximized(await win.isMaximized());
    } catch {
      setError(true);
    }
  }
  const buttons = [
    ["minimize", "minimize", "Свернуть"],
    ["toggleMaximize", maximized ? "restore" : "maximize", maximized ? "Восстановить" : "Развернуть"],
    ["close", "close", "Закрыть окно"],
  ] as const;
  return (
    <div role="group" className="window-controls" aria-label="Управление окном">
      {error && <small role="alert">Не удалось изменить состояние окна</small>}
      {buttons.map(([action, icon, label]) => (
        <button
          key={action}
          aria-label={label}
          title={label}
          disabled={!isTauri()}
          onClick={() => void run(action)}
        >
          <svg
            viewBox="0 0 20 20"
            width="17"
            height="17"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={icons[icon]} />
          </svg>
        </button>
      ))}
    </div>
  );
}
