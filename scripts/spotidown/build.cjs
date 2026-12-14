const { buildSync } = require("esbuild");
buildSync({
  entryPoints: [__dirname + "/adapter.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  outfile: process.argv[2],
  minify: true,
  legalComments: "inline",
  banner: { js: "/*" + require("node:fs").readFileSync(__dirname + "/LICENSE", "utf8") + "*/" },
});
