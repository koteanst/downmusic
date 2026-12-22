import { testWorkspace } from "./workspace-test.mjs";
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
 if(c==="find_existing_tracks")return args.tracks.map(t=>t.source===window.links[3]?{filename:"archive/existing.mp3",artist:"Fixture",title:"Existing",reused:true,format:"MP3",duration:20}:null);
 if(c==="spotidown_group"){
  if(args.sources.includes(window.links[3]))throw Error("Existing media sent to downloader");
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
  assert(await evaluate("JSON.stringify(saved)===JSON.stringify(links.map((s,i)=>i===3?'archive/existing.mp3':s))"));
  console.log("42 rows, rate-limit pause, retry, duplicate and exported order passed");
  await evaluate("document.querySelector('.rail button').click()");
  await page.evaluate(() => {
    window.calls = [];
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "find_existing_tracks") return args.tracks.map(() => null);
      if (cmd === "plugin:dialog|open") return "second";
      if (cmd === "spotidown_search")
        return window.links
          .slice(0, 4)
          .map((source, i) => ({ source, title: "Track " + i, artist: "Artist", duration: 120 }));
      if (cmd === "spotidown_group") {
        window.calls.push(args.directory);
        if (window.calls.length === 1) await new Promise((resolve) => (window.release = resolve));
        return args.sources.map((filename, i) =>
          window.calls.length === 2 && !i ? { Err: "[429] test" } : { Ok: { filename } },
        );
      }
      return false;
    };
  });
  await page.type('[aria-label="Поиск музыки"]', "Artist");
  await click("Найти");
  await page.waitForSelector(".save-track");
  await page.click(".save-track");
  await page.waitForSelector(".save-track.running");
  await click("Настройки");
  await page.click(".destination");
  await page.waitForFunction(() => document.querySelector(".destination").innerText.includes("second"));
  await evaluate("document.querySelector('.rail button').click()");
  await page.click(".discovery-table input");
  assert(await evaluate("document.querySelector('.discovery-table input').checked"));
  await page.click(".save-track");
  await page.waitForSelector(".save-track.waiting");
  await page.evaluate(() => window.release());
  await page.waitForSelector(".save-track.failed");
  await click("Загрузки");
  await page.click(".quick button");
  await page.waitForFunction(() => document.querySelectorAll(".quick .saved").length === 2);
  assert.deepEqual(await evaluate("calls"), ["test", "second", "second"]);
  await click("Настройки");
  await page.click(".settings-tabs button:nth-child(3)");
  await page.waitForSelector(".setup", { visible: true });
  assert.equal(
    await evaluate("getComputedStyle(document.querySelector('.check input')).borderRadius"),
    "6px",
  );
  console.log("Direct save, folder switch, rate-limit recovery and settings passed");
  await page.evaluate(() => {
    const song = (n) => ({
      title: n ? "New" : "Old", artist: "Fixture", album: "Album", duration: 12,
      source: "https://open.spotify.com/track/" + String(n + 50).padStart(22, "0"),
    });
    const tracks = [song(0), song(1), song(0)];
    window.received = []; window.exported = [];
    window.__TAURI_INTERNALS__.invoke = async (c, a) => {
      if (c === "spotify_playlist") return { name:"Fixture", tracks, source:"playlist", skipped:0 };
      if (c === "find_existing_tracks") return a.tracks.map(t => t.source === song(0).source ?
        { ...song(0), format:"MP3", reused:true, filename:"archive/old.mp3" } : null);
      if (c === "spotidown_group") {
        window.received.push(...a.sources);
        return a.sources.map(() => ({Ok:{ ...song(1), format:"MP3", filename:"new.mp3" }}));
      }
      if (c === "plugin:dialog|save") return "fixture.m3u8";
      if (c === "export_tracks") window.exported = a.rows.map(r => r.path);
      return null;
    };
  });
  await page.click('.settings-tabs button[title="Аккаунт и плейлисты"]');
  const spotifyId = await page.evaluateHandle(() =>
    [...document.querySelectorAll("label")].find(el => el.offsetWidth && el.textContent.includes("Spotify Client ID")).querySelector("input"));
  await spotifyId.asElement().type("fixture");
  await click("Войти в Spotify");
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b=>b.offsetWidth && b.innerText==="Войти заново"));
  await page.type('[aria-label="Ссылка на плейлист Spotify"]', "fixture");
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b=>b.offsetWidth && b.innerText==="Импортировать список" && !b.disabled));
  await click("Импортировать список");
  await page.waitForSelector(".playlist-heading .primary", {visible:true});
  await click("Скачать доступные треки");
  await page.waitForFunction(() => document.querySelectorAll(".spotify-results .save-track.saved").length === 3);
  assert.deepEqual(await evaluate("received"), ["https://open.spotify.com/track/" + "51".padStart(22,"0")]);
  await page.select('.playlist-heading ~ .export-options select', "m3u8");
  await click("Сохранить 3 треков");
  await page.waitForFunction(() => window.exported.length === 3);
  assert.deepEqual(await evaluate("exported"), ["archive/old.mp3", "new.mp3", "archive/old.mp3"]);
  console.log("Spotify playlist button: existing file skipped, missing file saved once, repeats exported in order");
  await testWorkspace(browser, server.resolvedUrls.local[0]);
} finally {
  await browser.close();
  server.httpServer.close();
}
