import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { decode, observe, DiagnosticError } from "./diagnostics.mjs";
const req = (path = "/action/") => ({
  method: () => "POST",
  url: () => "https://spotidown.app" + path,
  failure: () => ({ errorText: "net::ERR_CONNECTION_RESET secret" }),
});
test("response classification never exposes untrusted data", () => {
  for (const [text, reason] of [
    ["", "empty"],
    ["<html>secret", "html"],
    ["{secret", "invalid_json"],
    ["null", "schema"],
    ['{"data":123}', "schema"],
  ]) {
    assert.throws(
      () => decode(200, text),
      (e) =>
        e instanceof DiagnosticError &&
        e.reason === reason &&
        !String(e).includes("secret"),
    );
  }
  assert.deepEqual(decode(200, '\uFEFF{"data":"test"}'), { data: "test" });
  for (const status of [403, 429, 503])
    assert.throws(
      () => decode(status, "secret"),
      (e) => e.code === status && !e.transient,
    );
});
test("matching transport failure is reported without waiting; listeners removed", async () => {
  const p = new EventEmitter();
  await assert.rejects(
    observe(
      p,
      () => {
        p.emit("requestfailed", req("/noise"));
        p.emit("requestfailed", req());
      },
      new AbortController().signal,
      1000,
    ),
    (e) => e.reason === "connection" && !e.transient,
  );
  assert.deepEqual(p.eventNames(), []);
});
test("deadline distinguishes missing submission from unanswered request", async () => {
  for (const sent of [true, false]) {
    const p = new EventEmitter();
    await assert.rejects(
      observe(
        p,
        () => {
          if (sent) p.emit("request", req());
        },
        new AbortController().signal,
        4,
      ),
      (e) => e.reason === (sent ? "no_response" : "not_sent") && !e.transient,
    );
    assert.deepEqual(p.eventNames(), []);
  }
});
test("cancellation removes listeners promptly", async () => {
  const p = new EventEmitter(),
    c = new AbortController();
  await assert.rejects(
    observe(p, () => c.abort(), c.signal, 1000),
    (e) => e.reason === "cancelled",
  );
  assert.deepEqual(p.eventNames(), []);
});
