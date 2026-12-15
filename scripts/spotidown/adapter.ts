// Adapted from ferrymehdi/spotidown fd45e62 (MIT, see LICENSE).
import puppeteer from "puppeteer-core";
import { existsSync } from "node:fs";
import { join } from "node:path";

function extractTrackFormFields(html: string) {
  const dataMatch = html.match(/name="data" value='([^']+)'/);
  const baseMatch = html.match(/name="base" value="([^"]+)"/);
  const tokenMatch = html.match(/name="token" value="([^"]+)"/);
  if (!dataMatch || !baseMatch || !tokenMatch) throw new Error("No download form fields found");
  return {
    data: dataMatch[1] || "",
    base: baseMatch[1] || "",
    token: tokenMatch[1] || "",
  };
}

function tracks(html: string) {
  const records = [];
  for (const match of html.matchAll(/name="data"\s+value=['"]([a-zA-Z0-9+/=]+)['"]/g)) {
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
        (status === 429 ? ". Слишком много запросов. Подождите перед повтором." : "."),
      [502, 503, 504].includes(status),
    );
}

function failure(error: unknown, stage: number) {
  if (error instanceof AdapterFailure) return error;
  const message = String(error);
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(message))
    return new AdapterFailure(1006, "Не удалось подключиться к Spotidown. Проверьте интернет и DNS.");
  if (/ERR_CERT_|ERR_SSL_/.test(message))
    return new AdapterFailure(1007, "Ошибка защищённого соединения со Spotidown.");
  if (/ERR_CONNECTION_|ERR_TIMED_OUT|ERR_NETWORK_CHANGED/.test(message))
    return new AdapterFailure(1008, "Соединение со Spotidown прервано.", true);
  if (stage === 1001)
    return new AdapterFailure(
      stage,
      "Не удалось запустить браузер. Закройте лишние окна и проверьте Edge или Chrome.",
    );
  if (stage === 1002) return new AdapterFailure(stage, "Не удалось открыть страницу Spotidown.", true);
  if (stage === 1003) return new AdapterFailure(stage, "Форма поиска Spotidown не загрузилась.", true);
  if (stage === 1004) return new AdapterFailure(stage, "Spotidown не ответил на запрос вовремя.", true);
  return new AdapterFailure(
    stage,
    "Не удалось прочитать ответ Spotidown. Возможно, изменился формат данных.",
  );
}

async function resolve(inputs: string[], download: boolean) {
  const stage = 1001;
  try {
    const executablePath = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]
      .flatMap((root) =>
        root
          ? ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"].map((p) =>
              join(root, p),
            )
          : [],
      )
      .find((p) => existsSync(p));
    if (!executablePath) throw new AdapterFailure(1000, "Установите Microsoft Edge или Chrome.");
    const browser = await puppeteer.launch({ executablePath, headless: true, timeout: 18000 });
    try {
      return await Promise.all(
        inputs.map(async (input) => {
          let stage = 1001;
          try {
            const page = await browser.newPage();
            page.setDefaultTimeout(25000);
            stage = 1002;
            const home = await page.goto("https://spotidown.app/", { waitUntil: "domcontentloaded" });
            if (home) checkHTTP(home.status());
            if (new URL(page.url()).origin !== "https://spotidown.app")
              throw Error("Неизвестный адрес сервиса.");
            stage = 1003;
            // Background tabs can suspend animation frames. Poll for actual form readiness.
            await page.waitForFunction(
              () => {
                const field = document.querySelector('form[name="spotifyurl"] #url');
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
              const field = document.querySelector<HTMLInputElement>('form[name="spotifyurl"] #url')!;
              field.value = value;
              field.dispatchEvent(new Event("input", { bubbles: true }));
              field.dispatchEvent(new Event("change", { bubbles: true }));
            }, input);
            stage = 1004;
            const [response] = await Promise.all([
              page.waitForResponse(
                (r) => {
                  const url = new URL(r.url());
                  return (
                    r.request().method() === "POST" &&
                    url.origin === "https://spotidown.app" &&
                    /^\/action\/?$/.test(url.pathname)
                  );
                },
                { timeout: 17000 },
              ),
              page.evaluate(() => document.querySelector<HTMLButtonElement>("#send")!.click()),
            ]);
            stage = 1005;
            checkHTTP(response.status());
            const result = await response.json();
            if (result.error || !result.data)
              throw new AdapterFailure(
                1009,
                "Spotidown отклонил запрос. Проверьте ссылку или повторите позже.",
              );
            const rows = tracks(result.data);
            if (!download) return { tracks: rows };
            if (!rows[0] || rows[0].source !== input)
              throw new AdapterFailure(1010, "Spotidown не подтвердил ID трека.");
            const trackForm = extractTrackFormFields(result.data);
            const trackResponse = await page.evaluate((trackForm) => {
              if (!trackForm.data || !trackForm.base || !trackForm.token) {
                throw new Error("Missing one or more required trackForm fields");
              }
              const form = new FormData();
              form.append("data", trackForm.data);
              form.append("base", trackForm.base);
              form.append("token", trackForm.token);

              return fetch("/action/track", {
                method: "POST",
                body: form,
                credentials: "include",
              }).then(async (res) => ({ status: res.status, text: await res.text() }));
            }, trackForm);

            checkHTTP(trackResponse.status);
            let trackData: any;
            try {
              trackData = JSON.parse(trackResponse.text);
            } catch (e) {
              throw new Error("Invalid JSON from Spotidown track API");
            }
            if (trackData.error || !trackData.data) {
              throw new AdapterFailure(1011, "Spotidown не выдал файл.");
            }

            // Extract final download URL from HTML response
            const urlMatch = trackData.data.match(
              /href="(https:\/\/rapid\.spotidown\.app(?:\/v2)?\?token=[^"]+)"/,
            );
            if (!urlMatch) {
              throw new Error("Could not find MP3 download url in Spotidown response");
            }
            const downloadUrl = urlMatch[1];

            return { tracks: rows, url: downloadUrl };
          } catch (e) {
            return rejection(failure(e, stage));
          }
        }),
      );
    } finally {
      await browser.close().catch(() => {});
    }
  } catch (e) {
    throw failure(e, stage);
  }
}

function rejection(e: AdapterFailure) {
  return { code: e.code, error: e.message, transient: e.transient };
}
const [inputs, download] = JSON.parse(Buffer.from(process.argv[2], "base64").toString()) as [
  string[],
  boolean,
];
const timer = setTimeout(() => {
  console.log(JSON.stringify(inputs.map(() => ({ code: 1012, error: "Превышено время работы Spotidown." }))));
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 200);
}, 90000);
timer.unref();
resolve(inputs, download)
  .catch((e: AdapterFailure) => inputs.map(() => rejection(e)))
  .then((v) => {
    clearTimeout(timer);
    console.log(JSON.stringify(v));
  });
