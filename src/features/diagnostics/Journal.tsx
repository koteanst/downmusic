import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { names, type Operation, type Outcome } from "./commands";

const phases: Record<string, string> = {
  page: "Загрузка страницы",
  form: "Ожидание формы",
  wait: "Отправка запроса",
  response: "Ответ на поиск",
  fields: "Проверка формы файла",
  file_response: "Ответ на запрос файла",
};
const details: Record<string, string> = {
  ok: "Данные получены",
  http: "Ответ сервера",
  empty: "Пустой ответ",
  html: "HTML вместо данных",
  invalid_json: "Некорректный JSON",
  schema: "Неожиданная структура данных",
  connection: "Сетевой сбой",
  dns: "Сеть или DNS недоступны",
  tls: "Ошибка TLS",
  cancelled: "Остановлено",
  closed: "Окно закрыто",
  no_response: "Запрос отправлен, ответа нет",
  not_sent: "Запрос не отправлен",
  submit: "Ошибка отправки",
  declined: "Запрос отклонён",
  identity: "Не совпал ID",
  unexpected: "Этап не завершён",
};
type Row = {
  time: number;
  version: string;
  operation: Operation;
  outcome: Outcome;
  elapsedMs: number;
  code: number | null;
  context?: {
    batch: number;
    item: number;
    total: number;
    attempt: number;
    provider: { phase: string; reason: string; status?: number | null };
  };
};
const labels = {
  start: "Начало",
  success: "Готово",
  retry: "Повтор",
  failed: "Ошибка",
  partial: "Частично",
};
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
function outcome(row: Row) {
  return row.context && row.outcome === "success"
    ? "Этап пройден"
    : labels[row.outcome];
}

function describe(row: Row) {
  const c = row.context;
  if (!c) return "";
  const p = c.provider;
  return [
    "Запуск " + c.batch,
    "трек " + c.item + "/" + c.total,
    "попытка " + c.attempt,
    phases[p.phase],
    details[p.reason],
    p.status ? "HTTP " + p.status : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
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
  const visible = rows.filter(
    (r) => !errors || !["start", "success"].includes(r.outcome),
  );
  return (
    <section className="panel workspace-panel">
      <h2>Журнал событий</h2>
      <small>
        Последние 500 событий на этом устройстве. В журнале нет запросов,
        ссылок, путей и токенов.
      </small>
      <div className="control-row">
        <button aria-pressed={errors} onClick={() => setErrors(!errors)}>
          Ошибки и повторы
        </button>
        <button onClick={() => void load()}>Обновить</button>
        <button
          disabled={!visible.length}
          onClick={() => {
            const text = visible
              .map((r) =>
                [
                  new Date(r.time).toISOString(),
                  "v" + r.version,
                  names[r.operation],
                  outcome(r),
                  r.elapsedMs + " мс",
                  r.code ? "[" + r.code + "]" : "",
                  describe(r),
                ]
                  .filter(Boolean)
                  .join(" · "),
              )
              .join("\n");
            if (!navigator.clipboard) {
              setMessage("Буфер обмена недоступен. Откройте папку журнала.");
              return;
            }
            void navigator.clipboard.writeText(text).then(
              () => setMessage("События скопированы."),
              () =>
                setMessage("Не удалось скопировать. Откройте папку журнала."),
            );
          }}
        >
          Скопировать события
        </button>
        <button
          onClick={() =>
            void invoke("open_logs").catch((e) => setMessage(String(e)))
          }
        >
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
        <p className="empty">
          {errors ? "Ошибок и повторов нет" : "Нет событий"}
        </p>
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
                  <td className={row.outcome === "failed" ? "failure" : ""}>
                    {outcome(row)}
                  </td>
                  <td>{row.outcome === "start" ? "—" : row.elapsedMs}</td>
                  <td>
                    {row.code
                      ? reasons[row.code]
                        ? row.code + " · " + reasons[row.code]
                        : "HTTP " + row.code
                      : "—"}
                    {row.context && <small>{describe(row)}</small>}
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
