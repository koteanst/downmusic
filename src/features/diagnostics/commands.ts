import { invoke as raw, type InvokeArgs } from "@tauri-apps/api/core";
export { Channel } from "@tauri-apps/api/core";

export const names = {
  startup: "Запуск приложения",
  search: "Поиск Jamendo",
  musicbrainz_search: "Поиск по каталогу",
  spotify_login: "Вход в Spotify",
  spotify_search: "Поиск Spotify",
  spotify_playlist: "Импорт Spotify",
  open_music_link: "Открытие ссылки",
  find_existing_tracks: "Проверка имеющихся треков",
  browse_library: "Сканирование библиотеки",
  analyze_track: "Анализ аудио",
  collection_folder: "Папка подборки",
  export_tracks: "Экспорт треков",
  download_with_engine: "Внешняя загрузка",
  spotidown_search: "Поиск Spotidown",
  spotidown_group: "Группа Spotidown",
  spotidown_save: "Загрузка Spotidown",
  source_search: "Поиск источника",
  source_transfer: "Загрузка / тест источника",
  download_batch: "Пакет Jamendo",
  export_playlist: "Экспорт M3U8",
  update_channel_configured: "Канал обновлений",
  check_update: "Проверка обновлений",
  install_update: "Установка обновления",
  renderer: "Интерфейс",
};
export type Operation = keyof typeof names;
export type Outcome = "start" | "success" | "retry" | "failed" | "partial";

function record(operation: Operation, outcome: Outcome, start: number, code?: number) {
  void raw("record_event", {
    operation,
    outcome,
    elapsedMs: Math.round(performance.now() - start),
    code: code ?? null,
  }).catch(() => {});
}

export function recordFailure() {
  record("renderer", "failed", performance.now());
}
export async function observe<T>(operation: Operation, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  record(operation, "start", start);
  try {
    const result = await work();
    if (operation === "spotidown_group" && Array.isArray(result)) {
      const failed = result.filter((row) => row.Err);
      const reason = failed.find((row) => /429/.test(row.Err)) ?? failed[0];
      const code = reason?.Err.match(/^(?:\[(\d{3,4})\]|Spotidown вернул HTTP (\d{3})\.)/);
      record(
        operation,
        failed.length === 0 ? "success" : failed.length === result.length ? "failed" : "partial",
        start,
        code ? Number(code[1] || code[2]) : undefined,
      );
      return result;
    }
    const sourcePartial = operation === "source_transfer" && !!result && typeof result === "object" && "rows" in result && Array.isArray(result.rows) && result.rows.some((row) => row.error);
    const partial = sourcePartial ||
      operation === "download_batch" && Array.isArray(result) && result.some((row) => row?.result?.Err);
    record(operation, partial ? "partial" : "success", start);
    return result;
  } catch (error) {
    const code =
      typeof error === "string" ? error.match(/^(?:\[(\d{3,4})\]|Spotidown вернул HTTP (\d{3})\.)/) : null;
    const category =
      typeof error !== "string"
        ? undefined
        : /доступа к файлу|папк|каталог загрузок/i.test(error)
          ? 1100
          : /авторизаци|войдите|client id/i.test(error)
            ? 1101
            : /сети|подключени|недоступен|ответил вовремя/i.test(error)
              ? 1102
              : undefined;
    record(operation, "failed", start, code ? Number(code[1] || code[2]) : category);
    throw error;
  }
}
export function invoke<T = unknown>(operation: Operation, args?: InvokeArgs) {
  return observe(operation, () => raw<T>(operation, args));
}
