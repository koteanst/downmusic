import { invoke, observe } from "../diagnostics/commands";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";

type Props = {
  busy: boolean;
  onInstalling: (installing: boolean) => void;
};

export function UpdateNotice({ busy, onInstalling }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [update, setUpdate] = useState<Update | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [message, setMessage] = useState("");

  async function checkForUpdate(manual: boolean) {
    setChecking(true);
    setMessage("");
    try {
      const next = await observe("check_update",()=>check({ timeout: 15_000 }));
      setUpdate(next);
      if (manual && !next) setMessage("Установлена последняя версия.");
    } catch {
      if (manual) setMessage("Не удалось проверить обновления. Попробуйте позже.");
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void invoke<boolean>("update_channel_configured").then((configured) => {
      if (!configured) return;
      setEnabled(true);
      void checkForUpdate(false);
    }).catch(() => undefined);
  }, []);

  async function installUpdate() {
    if (!update || busy || installing) return;
    setInstalling(true);
    onInstalling(true);
    setMessage("Загрузка подписанного обновления…");
    try {
      await observe("install_update",()=>update.downloadAndInstall((event) => {
        if (event.event === "Finished") setMessage("Установка обновления…");
      }));
      setMessage("Обновление установлено.");
      setUpdate(null);
    } catch {
      setMessage("Не удалось установить обновление. Попробуйте позже.");
    } finally {
      setInstalling(false);
      onInstalling(false);
    }
  }

  if (!enabled) return null;
  return (
    <section className="update-bar" aria-label="Обновления Downmusic">
      {update ? (
        <button disabled={busy || installing} onClick={() => void installUpdate()}>
          Установить {update.version}
        </button>
      ) : (
        <button disabled={checking || busy} onClick={() => void checkForUpdate(true)}>
          {checking ? "Проверка…" : "Проверить обновления"}
        </button>
      )}
      {update?.body && !installing && (
        <details><summary>Что изменилось</summary><p>{update.body}</p></details>
      )}
      {message && <small role="status">{message}</small>}
    </section>
  );
}
