import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { names, type Operation, type Outcome } from "./commands";

type Row = {
  time: number;
  version: string;
  operation: Operation;
  outcome: Outcome;
  elapsedMs: number;
  code: number | null;
};
const labels = { start: "Начало", success: "Готово", retry: "Повтор", failed: "Ошибка", partial: "Частично" };
const reasons: Record<number, string> = {
  1000: "Браузер не найден",
  1001: "Запуск браузера",
  1002: "Загрузка страницы",
  1003: "Форма поиска",
  1004: "Ожидание ответа",
  1005: "Формат данных",
  1006: "Интернет или DNS",
  1007: "Сертификат TLS",
  1008: "Обрыв соединения",
  1009: "Запрос отклонён",
  1010: "Другой ID трека",
  1011: "Файл недоступен",
  1012: "Тайм-аут",
  1013: "Запуск Node.js",
  1014: "Ответ Node.js",
  1015: "Получение MP3",
  1016: "Запрос или ссылка",
  1017: "Запись аудио",
  1018: "Проверка файла и тегов",
  1100: "Доступ к файлам",
  1101: "Авторизация",
  1102: "Сетевое соединение",
};
export function Journal() {
  const [rows, setRows] = useState<Row[]>([]);
  const [errors, setErrors] = useState(false);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function load() {
    try {
      setRows(await invoke<Row[]>("recent_events"));
      setMessage("");
    } catch (e) {
      setMessage(String(e));
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, []);
  const visible = rows.filter((r) => !errors || !["start", "success"].includes(r.outcome));
  return (
    <section className="panel workspace-panel">
      <h2>Журнал событий</h2>
      <small>
        Последние 500 событий на этом устройстве. В журнале нет запросов, ссылок, путей и токенов.
      </small>
      <div className="control-row">
        <button aria-pressed={errors} onClick={() => setErrors(!errors)}>
          Ошибки и повторы
        </button>
        <button onClick={() => void load()}>Обновить</button>
        <button onClick={() => void invoke("open_logs").catch((e) => setMessage(String(e)))}>
          Открыть папку
        </button>
        {confirm ? (
          <>
            <button
              onClick={() =>
                void invoke("clear_events")
                  .then(() => {
                    setConfirm(false);
                    void load();
                  })
                  .catch((e) => setMessage(String(e)))
              }
            >
              Удалить оба журнала
            </button>
            <button onClick={() => setConfirm(false)}>Отмена</button>
          </>
        ) : (
          <button onClick={() => setConfirm(true)}>Очистить…</button>
        )}
      </div>
      {message && <small role="alert">{message}</small>}
      {!visible.length ? (
        <p className="empty">{errors ? "Ошибок и повторов нет" : "Нет событий"}</p>
      ) : (
        <div className="result-table journal">
          <table>
            <thead>
              <tr>
                <th>Время</th>
                <th>Действие</th>
                <th>Статус</th>
                <th>Время, мс</th>
                <th>Причина</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row, i) => (
                <tr key={i}>
                  <td title={new Date(row.time).toLocaleString()}>
                    {new Date(row.time).toLocaleTimeString("ru-RU")}
                  </td>
                  <td>
                    {names[row.operation] ?? row.operation}
                    <small>v{row.version}</small>
                  </td>
                  <td className={row.outcome === "failed" ? "failure" : ""}>{labels[row.outcome]}</td>
                  <td>{row.outcome === "start" ? "—" : row.elapsedMs}</td>
                  <td>
                    {row.code
                      ? reasons[row.code]
                        ? row.code + " · " + reasons[row.code]
                        : "HTTP " + row.code
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
