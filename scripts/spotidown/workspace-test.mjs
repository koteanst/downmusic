import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
export async function testWorkspace(browser, url) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1920, height: 1200, deviceScaleFactor: 1.25 });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem("download-folder", "Music");
    const tracks = Array.from({ length: 60 }, (_, n) => ({
      source: "url" + n,
      title: "Title " + n,
      artist: "Artist",
      path: "file" + n,
      folder: "",
      duration: 125,
      format: "MP3",
    }));
    window.groups = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "find_existing_tracks") return args.tracks.map(() => null);
        if (cmd === "update_channel_configured") return true;
        if (cmd === "plugin:updater|check") return { version: "9.9.9", rid: 1 };
        if (cmd === "browse_library") return { tracks, skipped: 0 };
        if (cmd === "spotidown_search") return tracks.slice(0, 10);
        if (cmd === "plugin:dialog|open") return "Sets";
        if (cmd === "spotidown_group") {
          window.groups.push([args.directory, args.sources.length]);
          return args.sources.map((filename) => ({ Ok: { filename } }));
        }
        return null;
      },
    };
  });
  await page.goto(url);
  await page.waitForSelector(".update-bar");
  assert.match(await page.$eval(".update-bar", (el) => el.innerText), /9.9.9/);
  await page.click(".update-bar .link-button");
  await page.click(".rail button:nth-child(3)");
  await page.waitForSelector(".cover-play");
  await wait(450);
  const size = () =>
    page.evaluate(() => [
      document.querySelector("main").offsetWidth,
      document.querySelector(".library-grid .result-table").clientHeight,
    ]);
  const [width, height] = await size();
  assert(width > 1800 && height > 700, JSON.stringify([width, height]));
  const count = () => page.$$eval(".library-grid tbody input:checked", (els) => els.length);
  const point = async (n) =>
    page.$eval(".library-grid tbody tr:nth-child(" + n + ") strong", (el) => {
      const b = el.getBoundingClientRect();
      return [b.x + 5, b.y + 5];
    });
  await page.mouse.move(...(await point(1)));
  await page.mouse.down();
  await page.mouse.move(...(await point(6)), { steps: 6 });
  await wait(80);
  assert.equal(await count(), 6);
  await page.mouse.move(...(await point(3)), { steps: 3 });
  await wait(80);
  await page.mouse.up();
  assert.equal(await count(), 3);
  await page.click(".cover-play");
  await page.waitForSelector(".volume input");
  assert.equal(await count(), 3);
  await wait(420);
  await page.hover(".volume input");
  await page.mouse.wheel({ deltaY: 100 });
  await page.waitForFunction(() => Math.abs(document.querySelector("audio").volume - 0.63 ** 2) < 0.0001);
  await page.keyboard.down("Control");
  for (let n = 0; n < 15; n++) await page.keyboard.press("=");
  assert.equal(await page.evaluate(() => document.body.style.zoom), "1.6");
  await page.keyboard.press("0");
  await page.keyboard.up("Control");
  await page.click(".rail button:first-child");
  await page.type('[aria-label="Поиск музыки"]', "Artist");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".discovery-table tbody");
  await page.click(".discovery-table tbody strong");
  await page.click(".workspace-panel .control-row:not(form) .primary");
  await page.waitForSelector("dialog[open]");
  assert.match(await page.$eval("dialog h2", (el) => el.innerText), /1$/);
  await page.keyboard.press("Escape");
  await page.click(".discovery-table tbody strong");
  await page.click(".workspace-panel .control-row:not(form) .primary");
  await page.click("dialog>button");
  await page.select("dialog label:nth-of-type(2) select", "8");
  await page.click("dialog .primary");
  await page.waitForFunction(() => window.groups.length === 2);
  assert.deepEqual(await page.evaluate(() => window.groups), [
    ["Sets", 8],
    ["Sets", 2],
  ]);
  assert.equal(await page.evaluate(() => localStorage.getItem("download-folder")), "Music");
  console.log(
    "Workspace layout, update notification, drag selection, volume, zoom and batch destination passed",
  );
  await page.close();
}
