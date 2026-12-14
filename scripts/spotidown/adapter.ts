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

async function resolve(input: string, download: boolean) {
  const executablePath = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]
    .flatMap((root) =>
      root
        ? ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"].map((p) =>
            join(root, p),
          )
        : [],
    )
    .find((p) => existsSync(p));
  if (!executablePath) throw Error("Установите Microsoft Edge или Chrome.");
  const browser = await puppeteer.launch({ executablePath, headless: true, timeout: 18000 });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(25000);
    await page.goto("https://spotidown.app/", { waitUntil: "domcontentloaded" });
    if (new URL(page.url()).origin !== "https://spotidown.app") throw Error("Неизвестный адрес сервиса.");
    await page.waitForSelector("#url");
    await page.type("#url", input);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === "https://spotidown.app/action"),
      page.click("#send"),
    ]);
    const result = await response.json();
    if (result.error || !result.data)
      throw Error("Spotidown отклонил запрос. Проверьте ссылку или повторите позже.");
    const rows = tracks(result.data);
    if (!download) return { tracks: rows };
    if (!rows[0] || rows[0].source !== input) throw Error("Spotidown не подтвердил ID трека.");
    const trackForm = extractTrackFormFields(result.data);
    const trackResponseText = await page.evaluate((trackForm) => {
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
      }).then((res) => res.text());
    }, trackForm);

    let trackData: any;
    try {
      trackData = JSON.parse(trackResponseText);
    } catch (e) {
      throw new Error("Invalid JSON from Spotidown track API");
    }
    if (trackData.error || !trackData.data) {
      throw Error("Spotidown не выдал файл.");
    }

    // Extract final download URL from HTML response
    const urlMatch = trackData.data.match(/href="(https:\/\/rapid\.spotidown\.app(?:\/v2)?\?token=[^"]+)"/);
    if (!urlMatch) {
      throw new Error("Could not find MP3 download url in Spotidown response");
    }
    const downloadUrl = urlMatch[1];

    return { tracks: rows, url: downloadUrl };
  } finally {
    await browser.close();
  }
}

const timeout = setTimeout(() => process.exit(1), 90000);
timeout.unref();
const [input, download] = JSON.parse(Buffer.from(process.argv[2], "base64").toString());
resolve(input, download)
  .then((v) => console.log(JSON.stringify(v)))
  .catch((e) =>
    console.log(
      JSON.stringify({
        error: /^[А-Яа-я]|^Spotidown /.test(e.message)
          ? e.message
          : "Spotidown недоступен или изменил ответ. Повторите позже.",
      }),
    ),
  );
