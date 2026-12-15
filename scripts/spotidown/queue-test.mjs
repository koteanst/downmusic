import puppeteer from "puppeteer-core";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { preview } from "vite";
const server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
const browser = await puppeteer.launch({
  executablePath: process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "collection_folder") return args.root;
        return false;
      },
    };
    localStorage.setItem("download-folder", "test");
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector(".rail button");
  const evaluate = (expr) => page.evaluate(expr);
  await evaluate("document.querySelectorAll('.rail button')[1].click()");
  await sleep(300);
  await evaluate(`(()=>{
const api=window.__TAURI_INTERNALS__, original=api.invoke;
window.batch=[];window.saved=[];window.limit=true;
api.invoke=async function(c,args,...rest){
 if(c==="spotidown_group"){
  batch.push(args.sources.length)
  await new Promise(resolve=>setTimeout(resolve,30))
  return args.sources.map((s,i)=> limit&&i===1?{Err:"[429] Test"}:{Ok:{filename:s,title:s,artist:"test",format:"MP3",duration:20}})
 }
 if(c==="export_playlist"){window.saved=args.tracks.map(t=>t.filename);return "Test"}
 return original.call(api,c,args,...rest)
};
window.links=Array.from({length:42},(_,i)=>"https://open.spotify.com/track/"+String(i===41?0:i).padStart(22,"0"));
const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,links.join("\\n"));t.dispatchEvent(new Event('input',{bubbles:true}))
})()`);
  const click = (label) =>
    evaluate(
      `[...document.querySelectorAll("button")].find(b=>b.offsetWidth&&b.innerText.includes("${label}")).click()`,
    );
  await sleep(200);
  await click("Скачать MP3");
  await sleep(500);

  assert.deepEqual(await evaluate("batch"), [3]);
  await evaluate("window.limit=false");
  await click("Продолжить");
  await page.waitForFunction(() => document.body.innerText.includes("Готово 42 из 42"), { timeout: 8000 });
  console.log(await evaluate("batch"));
  assert(await evaluate('document.body.innerText.includes("Готово 42 из 42")'));
  await click("Экспорт M3U8");
  await sleep(300);
  assert(await evaluate("JSON.stringify(saved)===JSON.stringify(links)"));
  console.log("42 rows, rate-limit pause, retry, duplicate and exported order passed");
} finally {
  await browser.close();
  server.httpServer.close();
}
