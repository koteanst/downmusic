import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";

const candidates = [
  process.env.CHROME_PATH,
  ...[
    process.env["ProgramFiles(x86)"],
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA,
  ]
    .filter(Boolean)
    .flatMap((root) =>
      [
        "Microsoft/Edge/Application/msedge.exe",
        "Google/Chrome/Application/chrome.exe",
      ].map((p) => join(root, p)),
    ),
].filter((p) => p && existsSync(p));
const server = await createServer({
  server: { host: "127.0.0.1", port: 1438, strictPort: true },
});
let browser;
try {
  await server.listen();
  for (const executablePath of candidates) {
    try {
      browser = await puppeteer.launch({ executablePath, headless: true });
      break;
    } catch {
      /* Try another installed browser. */
    }
  }
  assert.ok(browser, "No usable test browser");
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (t) => {
          window.fixtureCopy = t;
        },
      },
    });
    const base = {
      time: 1000,
      version: "0.0.0",
      operation: "spotidown_group",
      elapsedMs: 300,
      code: null,
    };
    window.__TAURI_INTERNALS__ = {
      invoke: async (n) =>
        n === "recent_events"
          ? [
              {
                ...base,
                outcome: "failed",
                code: 1005,
                context: {
                  batch: 9,
                  item: 2,
                  total: 3,
                  attempt: 1,
                  provider: { phase: "response", reason: "html", status: 200 },
                },
              },
              { ...base, outcome: "success" },
            ]
          : null,
      transformCallback: () => 1,
      unregisterCallback: () => {},
    };
  });
  await page.goto("http://127.0.0.1:1438");
  const click = async (label) => {
    await page.waitForFunction(
      (l) =>
        [...document.querySelectorAll("button")].some(
          (b) => b.textContent.trim() === l && !b.disabled,
        ),
      {},
      label,
    );
    await page.evaluate(
      (l) =>
        [...document.querySelectorAll("button")]
          .find((b) => b.textContent.trim() === l && !b.disabled)
          .click(),
      label,
    );
  };
  await click("Настройки");
  await click("Журнал");
  await page.waitForFunction(() =>
    document
      .querySelector(".journal")
      ?.innerText.includes("HTML вместо данных"),
  );
  assert.equal(await page.$$eval(".journal tbody tr", (r) => r.length), 2);
  await click("Ошибки и повторы");
  await click("Скопировать события");
  await page.waitForFunction(() => window.fixtureCopy?.includes("трек 2/3"));
  assert.match(
    await page.evaluate(() => window.fixtureCopy),
    /\[1005\].*HTML вместо данных · HTTP 200/,
  );
  assert.equal(await page.$$eval(".journal tbody tr", (r) => r.length), 1);
  console.log(
    "Journal: navigation, legacy row, provider detail, error filter and copy passed.",
  );
} finally {
  await browser?.close();
  await server.close();
}
