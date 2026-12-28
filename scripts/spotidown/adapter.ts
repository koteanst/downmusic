// Adapted from ferrymehdi/spotidown fd45e62 (MIT, see LICENSE).
import { DiagnosticError, decode, observe } from "./diagnostics.mjs";
import {
  browserCandidates,
  BrowserStartupFailure,
  openBrowser,
} from "./browser";

function extractTrackFormFields(html: string) {
  const dataMatch = html.match(/name="data" value='([^']+)'/);
  const baseMatch = html.match(/name="base" value="([^"]+)"/);
  const tokenMatch = html.match(/name="token" value="([^"]+)"/);
  if (!dataMatch || !baseMatch || !tokenMatch)
    throw new Error("No download form fields found");
  return {
    data: dataMatch[1] || "",
    base: baseMatch[1] || "",
    token: tokenMatch[1] || "",
  };
}

function tracks(html: string) {
  const records = [];
  for (const match of html.matchAll(
    /name="data"\s+value=['"]([a-zA-Z0-9+/=]+)['"]/g,
  )) {
    try {
      const row = JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
      if (!/^[a-zA-Z0-9]{22}$/.test(row.tid) || !row.name) continue;
      const duration = String(row.duration || "0")
        .split(":")
        .reduce((n, s) => n * 60 + Number(s), 0);
      records.push({
        title: String(row.name),
        artist: String(row.artist || ""),
        album: String(row.album || ""),
        cover: row.cover,
        year: parseInt(row.date) || null,
        duration: Math.round(duration) || 0,
        source: "https://open.spotify.com/track/" + row.tid,
      });
    } catch {
      continue;
    }
  }
  return records;
}

class AdapterFailure extends Error {
  constructor(
    public code: number,
    message: string,
    public transient = false,
  ) {
    super(message);
  }
}

function checkHTTP(status: number) {
  if (status >= 400)
    throw new AdapterFailure(
      status,
      "Spotidown вернул HTTP " +
        status +
        (status === 429
          ? ". Слишком много запросов. Подождите перед повтором."
          : "."),
      [502, 503, 504].includes(status),
    );
}

function failure(error: unknown, stage: number) {
  if (error instanceof AdapterFailure || error instanceof DiagnosticError)
    return error;
  if (error instanceof BrowserStartupFailure)
    return new AdapterFailure(error.code, error.message);
  const message = String(error);
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(message))
    return new AdapterFailure(
      1006,
      "Не удалось подключиться к Spotidown. Проверьте интернет и DNS.",
    );
  if (/ERR_CERT_|ERR_SSL_/.test(message))
    return new AdapterFailure(
      1007,
      "Ошибка защищённого соединения со Spotidown.",
    );
  if (/ERR_CONNECTION_|ERR_TIMED_OUT|ERR_NETWORK_CHANGED/.test(message))
    return new AdapterFailure(1008, "Соединение со Spotidown прервано.", true);
  if (stage === 1001)
    return new AdapterFailure(
      stage,
      "Не удалось запустить браузер. Закройте лишние окна и проверьте Edge или Chrome.",
    );
  if (stage === 1002)
    return new AdapterFailure(stage, "Не удалось открыть страницу Spotidown.");
  if (stage === 1003)
    return new AdapterFailure(stage, "Форма поиска Spotidown не загрузилась.");
  if (stage === 1004)
    return new AdapterFailure(stage, "Spotidown не ответил на запрос вовремя.");
  return new AdapterFailure(
    stage,
    "Не удалось прочитать ответ Spotidown. Возможно, изменился формат данных.",
  );
}

async function resolve(
  inputs: string[],
  download: boolean,
  signal: AbortSignal,
) {
  const stage = 1001;
  try {
    const browser = await openBrowser(
      browserCandidates(),
      inputs.length,
      signal,
    );
    try {
      return await Promise.all(
        inputs.map(async (input, index) => {
          let stage = 1002;
          let phase = "page";
          let status: number | undefined;
          const started = Date.now();
          const detail = (reason: string) => ({
            phase,
            status,
            reason,
            elapsed: Date.now() - started,
          });
          try {
            const page = browser.pages[index];
            page.setDefaultTimeout(25000);
            stage = 1002;
            const home = await page.goto("https://spotidown.app/", {
              waitUntil: "domcontentloaded",
            });
            if (home) {
              status = home.status();
              checkHTTP(status);
            }
            if (new URL(page.url()).origin !== "https://spotidown.app")
              throw Error("Неизвестный адрес сервиса.");
            stage = 1003;
            phase = "form";
            status = undefined;
            // Background tabs can suspend animation frames. Poll for actual form readiness.
            await page.waitForFunction(
              () => {
                const field = document.querySelector(
                  'form[name="spotifyurl"] #url',
                );
                const button = document.querySelector("#send:not([disabled])");
                return (
                  !!field?.getClientRects().length &&
                  !!button?.getClientRects().length &&
                  document.readyState !== "loading"
                );
              },
              { polling: 100, timeout: 12000 },
            );
            await page.evaluate((value) => {
              const field = document.querySelector<HTMLInputElement>(
                'form[name="spotifyurl"] #url',
              )!;
              field.value = value;
              field.dispatchEvent(new Event("input", { bubbles: true }));
              field.dispatchEvent(new Event("change", { bubbles: true }));
            }, input);
            stage = 1004;
            phase = "wait";
            const response = await observe(
              page,
              () =>
                page.evaluate(() =>
                  document.querySelector<HTMLButtonElement>("#send")!.click(),
                ),
              signal,
            );
            stage = 1005;
            phase = "response";
            status = response.status();
            if (response.status() < 200 || response.status() >= 300)
              decode(response.status(), "");
            const result = decode(status, await response.text());
            if (result.error || !result.data)
              throw new AdapterFailure(
                1009,
                "Spotidown отклонил запрос. Проверьте ссылку или повторите позже.",
              );
            const rows = tracks(result.data);
            if (!download) return { tracks: rows, detail: detail("ok") };
            if (!rows[0] || rows[0].source !== input)
              throw new AdapterFailure(
                1010,
                "Spotidown не подтвердил ID трека.",
              );
            phase = "fields";
            const trackForm = extractTrackFormFields(result.data);
            phase = "file_response";
            status = undefined;
            const trackResponse = await page.evaluate((trackForm) => {
              if (!trackForm.data || !trackForm.base || !trackForm.token) {
                throw new Error(
                  "Missing one or more required trackForm fields",
                );
              }
              const form = new FormData();
              form.append("data", trackForm.data);
              form.append("base", trackForm.base);
              form.append("token", trackForm.token);

              return fetch("/action/track", {
                method: "POST",
                body: form,
                credentials: "include",
                signal: AbortSignal.timeout(25000),
              })
                .then(async (res) => ({
                  status: res.status,
                  text: await res.text(),
                }))
                .catch((e: unknown) => ({
                  status: 0,
                  text: "",
                  timeout:
                    e instanceof DOMException && e.name === "TimeoutError",
                }));
            }, trackForm);

            if (!trackResponse.status)
              throw new DiagnosticError(
                "timeout" in trackResponse && trackResponse.timeout
                  ? 1004
                  : 1008,
                "timeout" in trackResponse && trackResponse.timeout
                  ? "no_response"
                  : "connection",
                "Не удалось получить ответ на запрос файла.",
              );
            status = trackResponse.status;
            const trackData = decode(status, trackResponse.text);
            if (trackData.error || !trackData.data) {
              throw new AdapterFailure(1011, "Spotidown не выдал файл.");
            }

            // Extract final download URL from HTML response
            const urlMatch = trackData.data.match(
              /href="(https:\/\/rapid\.spotidown\.app(?:\/v2)?\?token=[^"]+)"/,
            );
            if (!urlMatch) {
              throw new Error(
                "Could not find MP3 download url in Spotidown response",
              );
            }
            const downloadUrl = urlMatch[1];

            return { tracks: rows, url: downloadUrl, detail: detail("ok") };
          } catch (e) {
            const err = failure(e, stage);
            const reason =
              e instanceof DiagnosticError
                ? e.reason
                : err.code < 600
                  ? "http"
                  : ({
                      1006: "dns",
                      1007: "tls",
                      1008: "connection",
                      1009: "declined",
                      1010: "identity",
                      1011: "declined",
                    }[err.code] ?? "unexpected");
            return {
              ...rejection(err),
              transient: phase === "page" && err.transient,
              detail: detail(reason),
            };
          }
        }),
      );
    } finally {
      await browser.close();
    }
  } catch (e) {
    throw failure(e, stage);
  }
}

function rejection(e: AdapterFailure) {
  return { code: e.code, error: e.message, transient: e.transient };
}
const [inputs, download] = JSON.parse(
  Buffer.from(process.argv[2], "base64").toString(),
) as [string[], boolean];
const controller = new AbortController();
let expired = false;
const timer = setTimeout(() => {
  expired = true;
  controller.abort();
  console.log(
    JSON.stringify(
      inputs.map(() => ({
        code: 1012,
        error: "Превышено время работы Spotidown.",
      })),
    ),
  );
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 2000);
}, 180000);
timer.unref();
resolve(inputs, download, controller.signal)
  .catch((e: AdapterFailure) => inputs.map(() => rejection(e)))
  .then((v) => {
    clearTimeout(timer);
    if (!expired) console.log(JSON.stringify(v));
  });
