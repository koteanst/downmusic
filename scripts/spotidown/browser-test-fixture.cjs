// Fake only the browser boundary: no site access and no real downloads.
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
        return {
          setDefaultTimeout() {},
          async goto() { throw new Error("fixture page intentionally unavailable"); },
        };
      },
      async close() {},
    };
  },
};
