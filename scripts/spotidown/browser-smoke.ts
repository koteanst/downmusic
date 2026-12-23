import { browserCandidates, openBrowser } from "./browser";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

async function main() {
  const candidates = browserCandidates();
  assert.ok(candidates.length, "Windows runner must have an installed browser");
  const directory = mkdtempSync(join(tmpdir(), "downmusic smoke "));
  try {
    const broken = join(directory, "broken.exe");
    writeFileSync(broken, "not an executable");
    const controller = new AbortController();
    const browser = await openBrowser(
      [{ name: "broken fixture", executablePath: broken }, ...candidates],
      3,
      controller.signal,
    );
    try {
      await Promise.all(browser.pages.map(async (page, index) => {
        await page.goto("data:text/html,<title>Downmusic " + index + "</title>");
        assert.equal(await page.title(), "Downmusic " + index);
      }));
    } finally {
      await browser.close();
    }
    console.log("Bundled browser launch, fallback and three isolated local tabs: OK");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
