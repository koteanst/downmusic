import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const subjectPattern =
  /^(feat|fix|refactor|perf|test|docs|style|build|ci|chore|revert)\([a-z0-9]+(?:-[a-z0-9]+)*\)!?: [a-z][ -~]*$/;
const requiredSections = ["Why", "Changes", "Validation"];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).replaceAll("\r\n", "\n").trimEnd();
}

const base = event.pull_request?.base.sha ?? event.before;
const head = event.pull_request?.head.sha ?? event.after ?? "HEAD";
const revision = base && !/^0+$/.test(base) ? base + ".." + head : head;
const commits = git("rev-list", revision).split("\n").filter(Boolean);

for (const commit of commits) {
  const [subject, separator, ...body] = git("show", "-s", "--format=%B", commit).split("\n");
  const invalidSections = requiredSections.some((heading) => {
    const index = body.indexOf(heading);
    const content = body[index + 1]?.trim();
    return index === -1 || !content || requiredSections.includes(content) || content.startsWith("#");
  });
  if (!subjectPattern.test(subject) || subject.endsWith(".") || separator !== "" || invalidSections) {
    console.error(commit + " needs a Conventional Commit subject and the Why, Changes, and Validation body. See AGENTS.md.");
    process.exitCode = 1;
  }
}
