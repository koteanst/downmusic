import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const bundle = buildSync({
  entryPoints: [resolve("scripts/spotidown/browser-smoke.ts")],
  bundle: true,
  minify: true,
  platform: "node",
  target: "node22",
  write: false,
}).outputFiles[0].text;
const child = spawnSync(process.execPath, ["--input-type=commonjs", "-"], {
  input: bundle,
  encoding: "utf8",
  timeout: 120000,
  maxBuffer: 8 * 1024 * 1024,
});
assert.equal(child.status, 0, child.stderr || String(child.error));
console.log(child.stdout.trim());
