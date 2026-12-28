import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Exercise the bundled adapter's actual stdin/JSON interface without contacting an external site.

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
    const fileTimeout = mode === "response-file-timeout";
    const input = [
      [
        fileTimeout
          ? "https://open.spotify.com/track/" + "0".repeat(22)
          : "fixture",
      ],
      fileTimeout,
    ];
    // Freeze discovery inputs in the test bundle. Windows may populate
    // standard installation variables when starting a child process.
    // The production smoke test separately exercises the real environment.
    const environment = {
      "ProgramFiles(x86)": machine,
      ProgramFiles: machine,
      LOCALAPPDATA: local,
      DM_BROWSER_FIXTURE: mode,
    };
    const bundle = buildSync({
      entryPoints: [resolve("scripts/spotidown/adapter.ts")],
      bundle: true,
      platform: "node",
      target: "node22",
      write: false,
      define: { "process.env": JSON.stringify(environment) },
      alias: {
        "puppeteer-core": resolve("scripts/spotidown/browser-test-fixture.cjs"),
      },
    }).outputFiles[0].text;
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=commonjs",
        "-",
        Buffer.from(JSON.stringify(input)).toString("base64"),
      ],
      {
        input: bundle,
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout)[0];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("falls back to Chrome if the first installed browser fails to start", () => {
  assert.equal(
    run({ edge: true, chrome: true, mode: "edge-launch" }).code,
    1002,
  );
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

test("adapter stdin/stdout carries only classified details for transport and response errors", () => {
  for (const [mode, code, reason, status] of [
    ["response-reset", 1008, "connection", undefined],
    ["response-file-timeout", 1004, "no_response", undefined],
    ["response-html", 1005, "html", 200],
    ["response-denied", 403, "http", 403],
    ["response-limited", 429, "http", 429],
    ["response-ok", undefined, "ok", 200],
  ]) {
    const reply = run({ edge: true, mode });
    assert.equal(reply.code, code);
    assert.equal(reply.detail.reason, reason);
    if (mode === "response-file-timeout")
      assert.equal(reply.detail.phase, "file_response");
    assert.equal(reply.detail.status, status);
    assert.ok(Number.isSafeInteger(reply.detail.elapsed));
    assert.doesNotMatch(JSON.stringify(reply), /PRIVATE_FIXTURE_SECRET/);
    if (code) assert.equal(reply.transient, false);
  }
});
