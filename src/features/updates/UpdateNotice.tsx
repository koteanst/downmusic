import { invoke, observe } from "../diagnostics/commands";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";

type Props = {
  visible: boolean;
  busy: boolean;
  onInstalling: (installing: boolean) => void;
};

export function UpdateNotice({ visible, busy, onInstalling }: Props) {
  const [dismissed, setDismissed] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [update, setUpdate] = useState<Update | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [message, setMessage] = useState("");

  async function checkForUpdate(manual: boolean) {
    setChecking(true);
    setMessage("");
    try {
      const next = await observe("check_update", () => check({ timeout: 15_000 }));
      setUpdate(next);
      if (manual && !next) setMessage("Установлена последняя версия.");
    } catch {
      if (manual) setMessage("Не удалось проверить обновления. Попробуйте позже.");
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void invoke<boolean>("update_channel_configured")
      .then((configured) => {
        if (!configured) return;
        setEnabled(true);
        void checkForUpdate(false);
      })
      .catch(() => undefined);
  }, []);

  async function installUpdate() {
    if (!update || busy || installing) return;
    setInstalling(true);
    onInstalling(true);
    setMessage("Загрузка подписанного обновления…");
    try {
      await observe("install_update", () =>
        update.downloadAndInstall((event) => {
          if (event.event === "Finished") setMessage("Установка обновления…");
        }),
      );
      setMessage("Обновление установлено.");
      setUpdate(null);
    } catch {
      setMessage("Не удалось установить обновление. Попробуйте позже.");
    } finally {
      setInstalling(false);
      onInstalling(false);
    }
  }

  if (!enabled)
    return visible ? <p className="message">Для этой сборки канал обновлений не настроен.</p> : null;
  if (!visible && (!update || dismissed) && !installing) return null;
  return (
    <section className="panel update-bar" aria-label="Обновления Downmusic">
      {update && <strong role="status">Доступна новая версия · {update.version}</strong>}
      {update ? (
        <button disabled={busy || installing} onClick={() => void installUpdate()}>
          Обновить
        </button>
      ) : (
        <button disabled={checking || busy} onClick={() => void checkForUpdate(true)}>
          {checking ? "Проверка…" : "Проверить обновления"}
        </button>
      )}
      {!visible && !installing && (
        <button className="link-button" onClick={() => setDismissed(true)}>
          Позже
        </button>
      )}
      {update?.body && !installing && (
        <details>
          <summary>Что изменилось</summary>
          <p>{update.body}</p>
        </details>
      )}
      {message && <small role="status">{message}</small>}
    </section>
  );
}
