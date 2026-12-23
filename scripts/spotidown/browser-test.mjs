import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Exercise the bundled adapter's actual stdin/JSON interface without contacting an external site.
const bundle = buildSync({
  entryPoints: [resolve("scripts/spotidown/adapter.ts")],
  bundle: true,
  platform: "node",
  target: "node22",
  write: false,
  alias: { "puppeteer-core": resolve("scripts/spotidown/browser-test-fixture.cjs") },
}).outputFiles[0].text;

function run({ edge, chrome, localChrome, mode }) {
  const root = mkdtempSync(join(tmpdir(), "downmusic-browser-test-"));
  try {
    const machine = join(root, "machine");
    const local = join(root, "local");
    for (const [enabled, path] of [
      [edge, join(machine, "Microsoft/Edge/Application/msedge.exe")],
      [chrome, join(machine, "Google/Chrome/Application/chrome.exe")],
      [localChrome, join(local, "Google/Chrome/Application/chrome.exe")],
    ]) {
      if (!enabled) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "");
    }
    const input = [["fixture"], false];
    // Node sorts Windows environment names case-insensitively and uses the
    // first matching key. Remove inherited case variants before overriding.
    const environment = Object.fromEntries(Object.entries(process.env).filter(
      ([key]) => !["programfiles(x86)", "programfiles", "localappdata"].includes(key.toLowerCase()),
    ));
    const child = spawnSync(process.execPath, ["--input-type=commonjs", "-", Buffer.from(JSON.stringify(input)).toString("base64")], {
      input: bundle,
      encoding: "utf8",
      env: {
        ...environment,
        "ProgramFiles(x86)": machine,
        ProgramFiles: machine,
        LOCALAPPDATA: local,
        DM_BROWSER_FIXTURE: mode,
      },
      timeout: 10000,
    });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout)[0];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("falls back to Chrome if the first installed browser fails to start", () => {
  assert.equal(run({ edge: true, chrome: true, mode: "edge-launch" }).code, 1002);
});

test("falls back if the first browser cannot create a usable tab", () => {
  assert.equal(run({ edge: true, chrome: true, mode: "edge-page" }).code, 1002);
});

test("finds a per-user Chrome installation", () => {
  assert.equal(run({ localChrome: true, mode: "success" }).code, 1002);
});

test("reports safe specific reasons when all browser candidates fail", () => {
  const reply = run({ edge: true, chrome: true, mode: "all-fail" });
  assert.equal(reply.code, 1001);
  assert.match(reply.error, /Edge.*Chrome/);
  assert.match(reply.error, /доступ/i);
  assert.doesNotMatch(reply.error, /PRIVATE_FIXTURE_SECRET/);
});

test("missing browser has its own error code", () => {
  assert.equal(run({ mode: "success" }).code, 1000);
});
