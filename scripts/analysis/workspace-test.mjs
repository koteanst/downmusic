// Run against a local Vite server: node scripts/analysis/workspace-test.mjs <url> <chromium>
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import puppeteer from "puppeteer-core";

const [url, executablePath] = process.argv.slice(2);
if (!url || !executablePath)
  throw Error("Provide the Vite URL and a Chromium executable");
const browser = await puppeteer.launch({
  executablePath,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1280, height: 900 });
  const summary = process.env.WAVEFORM_JSON
    ? JSON.parse(await fs.readFile(process.env.WAVEFORM_JSON, "utf8"))
    : {
        duration: 48,
        peaks: [0, 0, 14, 122, 64, 0],
        beat: { bpm: 120, offset: 0.25 },
        changes: [{ time: 24, rising: true }],
      };
  await page.evaluateOnNewDocument((summary) => {
    localStorage.setItem("download-folder", "Music");
    const rows = ["Night Train", "Silence", "Broken"].map((title, i) => ({
      title,
      artist: i ? "" : "Soundcheck",
      album: "",
      path: title + ".wav",
      folder: "",
      format: "WAV",
      duration: 48,
    }));
    window.released = [];
    window.cancelled = [];
    window.jobs = [];
    window.__TAURI_INTERNALS__ = {
      convertFileSrc: () => location.origin + "/test-wave.wav",
      invoke: async (name, args) => {
        if (name === "browse_library") return { tracks: rows, skipped: 0 };
        if (name === "open_audio") {
          if (args.path === "Silence.wav")
            await new Promise((resolve) => {
              window.resumeStaleOpen = resolve;
            });
          return args.path;
        }
        if (name === "cancel_waveform") window.cancelled.push(args.job);
        if (name === "close_audio") window.released.push(args.token);
        if (name === "waveform_analysis") {
          window.jobs.push(args.job);
          if (args.path === "Broken.wav")
            throw Error("Ошибка декодирования аудио.");
          return args.path === "Silence.wav"
            ? { ...summary, beat: null, changes: [] }
            : summary;
        }
        return null;
      },
    };
  }, summary);
  let bytes = Buffer.alloc(44 + 48 * 8000 * 2);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  if (process.env.WAVEFORM_WAV)
    bytes = await fs.readFile(process.env.WAVEFORM_WAV);
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (!r.url().endsWith("/test-wave.wav")) return r.continue();
    const range = r.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2]
      ? Math.min(Number(range[2]), bytes.length - 1)
      : bytes.length - 1;
    const body = bytes.subarray(start, end + 1);
    return r.respond({
      status: range ? 206 : 200,
      contentType: "audio/wav",
      body,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Length": String(body.length),
        ...(range
          ? { "Content-Range": `bytes ${start}-${end}/${bytes.length}` }
          : {}),
      },
    });
  });
  await page.goto(url);
  const clickText = async (label) => {
    const button = await page.waitForFunction(
      (label) =>
        [...document.querySelectorAll("button")].find(
          (b) => b.textContent.trim() === label && b.offsetWidth > 0,
        ),
      {},
      label,
    );
    await button.asElement().click();
  };
  await clickText("Анализ");
  const input = '[aria-label="Найти локальный трек"]';
  await page.type(input, "soundcheck");
  let list = await page.waitForSelector(".analysis-results button");
  assert.match(await list.evaluate((b) => b.textContent), /Night Train/);
  assert.equal(
    await page.$$eval(".analysis-results button", (r) => r.length),
    1,
  );
  await list.click();
  await page.waitForSelector(".analysis-wave svg");
  await page.waitForFunction(
    () => document.querySelector(".analysis-detail audio")?.readyState >= 1,
  );
  await clickText("8 тактов");
  await page.waitForSelector('.analysis-wave [data-phrase="1"]');
  await page.click('[aria-label="Следующая граница"]');
  await page.waitForFunction(
    () => document.querySelector(".analysis-detail audio").currentTime > 0.1,
  );
  await page.click('[aria-label="Следующая граница"]');
  await page.waitForFunction(
    () => document.querySelector(".analysis-detail audio").currentTime > 15,
  );
  if (process.env.WAVEFORM_SCREENSHOT)
    await page.screenshot({ path: process.env.WAVEFORM_SCREENSHOT });
  await page.evaluate(() => {
    document.querySelector(".analysis-detail audio").currentTime = 9;
  });
  await clickText("Начало фразы здесь");
  await page.waitForFunction(() =>
    document
      .querySelector(".analysis-detail")
      ?.textContent.includes("Ручная привязка: 0:09"),
  );
  await page.click('[aria-label="Следующая граница"]');
  await page.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".analysis-detail audio").currentTime - 25,
      ) < 0.1,
  );
  await page.click('[aria-label="Предыдущая граница"]');
  await page.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".analysis-detail audio").currentTime - 9,
      ) < 0.1,
  );
  await clickText("Сбросить привязку");
  await page.evaluate(() =>
    document.querySelector(".analysis-detail audio").play(),
  );
  await page.waitForFunction(
    () => !document.querySelector(".analysis-detail audio").paused,
  );
  await page.click(input, { clickCount: 3 });
  await page.keyboard.press("Backspace");
  await page.waitForFunction(
    () => document.querySelectorAll(".analysis-results button").length === 3,
  );
  await page.click(".analysis-results button:nth-child(2)");
  await page.waitForFunction(() =>
    document
      .querySelector(".analysis-detail")
      ?.textContent.includes("Темп не определён"),
  );
  assert.equal(
    await page.$$eval(".analysis-wave [data-phrase]", (r) => r.length),
    0,
  );
  await page.click(".analysis-results button:nth-child(3)");
  await page.waitForFunction(() =>
    document
      .querySelector(".analysis-detail")
      ?.textContent.includes("Ошибка декодирования"),
  );
  await page.evaluate(() => window.resumeStaleOpen());
  await page.waitForFunction(() => window.released.includes("Silence.wav"));
  assert.deepEqual(
    await page.evaluate(() => window.cancelled),
    await page.evaluate(() => window.jobs.slice(0, 2)),
  );
  await clickText("Библиотека");
  await page.waitForFunction(() => window.released.includes("Broken.wav"));
  assert.equal(await page.$(".analysis-detail"), null);
  console.log(
    "Analysis navigation, local filtering, waveform, phrase seek, playback, silence, error and cleanup passed.",
  );
} finally {
  await browser.close();
}
