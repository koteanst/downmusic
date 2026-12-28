// Fake only the browser boundary: no site access and no real downloads.
const { EventEmitter } = require("node:events");
const { basename } = require("node:path");
module.exports = {
  async launch(options) {
    const edge = basename(options.executablePath) === "msedge.exe";
    const mode = process.env.DM_BROWSER_FIXTURE;
    if (mode === "all-fail" || (edge && mode === "edge-launch")) {
      throw new Error("spawn PRIVATE_FIXTURE_SECRET EACCES");
    }
    return {
      async newPage() {
        if (edge && mode === "edge-page") throw new Error("Target closed");
        if (mode?.startsWith("response-")) {
          const page = new EventEmitter();
          const req = {
            url: () => "https://spotidown.app/action/",
            method: () => "POST",
            failure: () => ({
              errorText: "net::ERR_CONNECTION_RESET PRIVATE_FIXTURE_SECRET",
            }),
          };
          return Object.assign(page, {
            setDefaultTimeout() {},
            async goto() {
              return { status: () => 200 };
            },
            url: () => "https://spotidown.app/",
            async waitForFunction() {},
            async evaluate(_callback, input) {
              if (
                mode === "response-file-timeout" &&
                typeof input === "object"
              ) {
                const original = globalThis.fetch;
                globalThis.fetch = async (_path, options) => {
                  if (!options.signal) throw new Error("Expected deadline");
                  throw new DOMException("fixture timeout", "TimeoutError");
                };
                try {
                  return await _callback(input);
                } finally {
                  globalThis.fetch = original;
                }
              }
              if (input) return;
              page.emit("request", req);
              if (mode === "response-reset") {
                page.emit("requestfailed", req);
                return;
              }
              page.emit("response", {
                request: () => req,
                status: () =>
                  mode === "response-denied"
                    ? 403
                    : mode === "response-limited"
                      ? 429
                      : 200,
                text: async () =>
                  mode === "response-file-timeout"
                    ? JSON.stringify({
                        data: `<input name="data" value='${Buffer.from(JSON.stringify({ tid: "0".repeat(22), name: "Fixture" })).toString("base64")}'><input name="base" value="fixture"><input name="token" value="PRIVATE_FIXTURE_SECRET">`,
                      })
                    : mode === "response-ok"
                      ? '{"data":"no matching records"}'
                      : "<html>PRIVATE_FIXTURE_SECRET",
              });
            },
          });
        }
        return {
          setDefaultTimeout() {},
          async goto() {
            throw new Error("fixture page intentionally unavailable");
          },
        };
      },
      async close() {},
    };
  },
};
