import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { existsSync } from "node:fs";
import { join, normalize } from "node:path";

export type BrowserCandidate = { name: string; executablePath: string };

export class BrowserStartupFailure extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

export function browserCandidates(env = process.env): BrowserCandidate[] {
  const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA];
  const seen = new Set<string>();
  const result: BrowserCandidate[] = [];
  // Try Edge and Chrome at each standard installation location.
  const paths = [
    ["Edge", "Microsoft/Edge/Application/msedge.exe"],
    ["Chrome", "Google/Chrome/Application/chrome.exe"],
  ];
  for (const root of roots) {
    if (!root) continue;
    for (const [name, relative] of paths) {
      const executablePath = normalize(join(root, relative));
      const key = executablePath.toLowerCase();
      if (seen.has(key) || !existsSync(executablePath)) continue;
      seen.add(key);
      result.push({ name, executablePath });
    }
  }
  return result;
}

// Never return raw browser stderr: it can contain local paths and command-line data.
function startupReason(error: unknown): string {
  const message = String(error);
  if (/EACCES|EPERM|access denied|permission denied/i.test(message))
    return "отказано в доступе";
  if (/ENOENT|not found|cannot find/i.test(message)) return "файл недоступен";
  if (/singleton|profile directory|already running|lockfile/i.test(message))
    return "не удалось открыть отдельный профиль";
  if (/timeout|timed out|deadline/i.test(message)) return "истекло время запуска";
  if (/target closed|session closed|connection closed|disconnected/i.test(message))
    return "браузер закрыл вкладку или соединение";
  return "процесс завершился или не ответил";
}

export async function openBrowser(
  candidates: BrowserCandidate[],
  pageCount: number,
  signal: AbortSignal,
): Promise<{ pages: Page[]; close: () => Promise<void> }> {
  if (!candidates.length)
    throw new BrowserStartupFailure(1000, "Microsoft Edge или Google Chrome не найден.");
  const errors: string[] = [];
  for (const candidate of candidates) {
    if (signal.aborted) break;
    let abandoned = false;
    let browser: Browser | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closing: Promise<void> | undefined;
    const close = async () => {
      abandoned = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (!browser) return;
      if (closing) return closing;
      const ownedBrowser = browser;
      closing = (async () => {
        let closeTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            ownedBrowser.close().catch(() => {}),
            new Promise<void>((done) => {
              closeTimer = setTimeout(done, 2000);
            }),
          ]);
        } finally {
          clearTimeout(closeTimer);
          // Puppeteer handles normal process-tree cleanup. If shutdown stalls,
          // terminate only the child handle it actually returned.
          const child = ownedBrowser.process?.();
          if (child && child.exitCode === null && child.signalCode === null) {
            try { child.kill(); } catch { /* Already exited. */ }
          }
        }
      })();
      return closing;
    };
    const onAbort = () => { void close(); };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const pages = await Promise.race([
        (async () => {
          browser = await puppeteer.launch({
            executablePath: candidate.executablePath,
            headless: true,
            timeout: 15000,
            protocolTimeout: 25000,
            waitForInitialPage: false,
          });
          if (abandoned || signal.aborted) {
            await close();
            throw new Error("Launch timeout");
          }
          // Check every required tab before starting any request. A browser
          // process that launches but cannot create tabs is not usable.
          return await Promise.all(Array.from({ length: pageCount }, () => browser!.newPage()));
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error("Launch timeout"));
          }, 15000);
        }),
      ]);
      clearTimeout(timer);
      return { pages, close };
    } catch (error) {
      errors.push(candidate.name + ": " + startupReason(error));
      await close();
    }
  }
  throw new BrowserStartupFailure(
    1001,
    "Не удалось открыть отдельный фоновый браузер. " + errors.join("; ") +
      ". Проверьте обновления браузеров и ограничения антивируса или политики Windows.",
  );
}
