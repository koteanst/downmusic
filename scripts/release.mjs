import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const artifactDirectory = "artifacts";
const configFile = join(artifactDirectory, "tauri.release.json");
const notesFile = join(artifactDirectory, "release-notes.md");
const outputDirectory = join(artifactDirectory, "release");
const tag = process.env.DOWNMUSIC_RELEASE_TAG || process.env.GITHUB_REF_NAME;
const repository = process.env.GITHUB_REPOSITORY;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function read(path) {
  return readFileSync(path, "utf8");
}

function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).replaceAll("\r\n", "\n").trim();
}

function releaseNotes(version) {
  const sections = read("CHANGELOG.md").replaceAll("\r\n", "\n").split(/^## /m);
  const section = sections.find((part) => part.startsWith("[" + version + "] - "));
  requireValue(section, "CHANGELOG.md has no dated entry for " + version + ".");
  const notes = "## " + section.trim();
  requireValue(notes.includes("\n- "), "The release entry must describe the changes.");
  return notes;
}

function validateVersion() {
  const version = JSON.parse(read("src-tauri/tauri.conf.json")).version;
  const npmVersion = JSON.parse(read("package.json")).version;
  const lockVersion = JSON.parse(read("package-lock.json")).packages[""].version;
  const cargoVersion = read("src-tauri/Cargo.toml").match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  const cargoLockVersion = read("src-tauri/Cargo.lock").match(/name = "downmusic"\r?\nversion = "([^"]+)"/)?.[1];
  requireValue(tag === "v" + version && [npmVersion, lockVersion, cargoVersion, cargoLockVersion].every((item) => item === version),
    "The tag and package versions must match.");
  requireValue(/^\d+\.\d+\.\d+$/.test(version), "Use a stable SemVer release tag.");
  requireValue(/^[\w.-]+\/[\w.-]+$/.test(repository ?? ""), "GITHUB_REPOSITORY is missing or invalid.");
  return version;
}

function verifyTag(version) {
  requireValue(git("cat-file", "-t", "refs/tags/" + tag) === "tag", "Use an annotated release tag.");
  requireValue(git("rev-list", "-n", "1", tag) === git("rev-parse", "HEAD"),
    "The release tag must point to the checked-out commit.");
  const notes = releaseNotes(version);
  requireValue(git("for-each-ref", "--format=%(contents)", "refs/tags/" + tag) === notes,
    "The tag annotation must match the release section in CHANGELOG.md.");
  return notes;
}

function createRequestedTag() {
  const version = validateVersion();
  const request = JSON.parse(read(".github/release-request.json"));
  requireValue(process.env.GITHUB_REF_NAME === "main" && request.tag === tag && request.publish === true,
    "An explicit stable release request on main is required.");
  const notes = releaseNotes(version);
  mkdirSync(artifactDirectory, { recursive: true });
  writeFileSync(notesFile, notes + "\n");
  const existing = git("tag", "--list", tag);
  if (!existing) git("tag", "-a", tag, "--cleanup=verbatim", "-F", notesFile);
  verifyTag(version);
}

function prepare() {
  const version = validateVersion();
  const notes = verifyTag(version);

  const pubkey = process.env.DOWNMUSIC_UPDATER_PUBLIC_KEY?.trim();
  requireValue(pubkey && /^[A-Za-z0-9+/]+={0,2}$/.test(pubkey),
    "Configure DOWNMUSIC_UPDATER_PUBLIC_KEY in repository variables.");
  mkdirSync(artifactDirectory, { recursive: true });
  writeFileSync(notesFile, notes + "\n");
  writeJson(configFile, {
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: {
        pubkey,
        endpoints: ["https://github.com/" + repository + "/releases/latest/download/latest.json"],
        windows: { installMode: "passive" },
      },
    },
  });
}

function createManifest() {
  const installers = readdirSync(outputDirectory).filter((name) => name.endsWith("-setup.exe"));
  requireValue(installers.length === 1, "Expected exactly one NSIS installer.");
  const [installer] = installers;
  const signature = read(join(outputDirectory, installer + ".sig")).trim();
  requireValue(/^[A-Za-z0-9+/]+={0,2}$/.test(signature), "The updater signature is missing or invalid.");
  writeJson(join(outputDirectory, "latest.json"), {
    version: tag.slice(1),
    notes: read(notesFile).trim(),
    platforms: {
      "windows-x86_64": {
        signature,
        url: "https://github.com/" + repository + "/releases/download/" + tag + "/" + encodeURIComponent(installer),
      },
    },
  });
}

function validateArtifacts() {
  requireValue(/^v\d+\.\d+\.\d+$/.test(tag ?? ""), "Invalid release tag.");
  requireValue(/^[\w.-]+\/[\w.-]+$/.test(repository ?? ""), "Invalid release repository.");
  const expectedInstaller = "Downmusic_" + tag.slice(1) + "_x64-setup.exe";
  const expectedPortable = "Downmusic_" + tag + "_x64_portable.exe";
  const expectedFiles = [expectedInstaller, expectedPortable, expectedInstaller + ".sig", "latest.json"];
  const files = readdirSync(outputDirectory).sort();
  requireValue(JSON.stringify(files) === JSON.stringify(expectedFiles.sort()), "Unexpected release artifacts.");
  for (const file of files) {
    requireValue(statSync(join(outputDirectory, file)).isFile() &&
      statSync(join(outputDirectory, file)).size > 0, "Empty or invalid artifact: " + file);
  }
  for (const file of [expectedInstaller, expectedPortable]) {
    requireValue(readFileSync(join(outputDirectory, file)).subarray(0, 2).toString("ascii") === "MZ",
      "Invalid Windows executable: " + file);
  }
  const manifest = JSON.parse(read(join(outputDirectory, "latest.json")));
  const platform = manifest.platforms?.["windows-x86_64"];
  const signature = read(join(outputDirectory, expectedInstaller + ".sig")).trim();
  requireValue(/^[A-Za-z0-9+/]+={0,2}$/.test(signature), "Invalid installer signature.");
  requireValue(manifest.version === tag.slice(1) && manifest.notes === read(notesFile).trim() &&
    platform?.signature === signature &&
    platform.url === "https://github.com/" + repository + "/releases/download/" + tag + "/" + encodeURIComponent(expectedInstaller),
    "Installer signature, update URL, or manifest version does not match the artifacts.");
}

if (process.argv[2] === "tag") createRequestedTag();
else if (process.argv[2] === "validate") validateArtifacts();
else if (process.argv[2] === "prepare") prepare();
else if (process.argv[2] === "manifest") createManifest();
else throw new Error("Run release.mjs with tag, prepare, manifest, or validate.");
