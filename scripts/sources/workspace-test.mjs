import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";
import puppeteer from "puppeteer-core";

const server = await createServer({ server: { host: "127.0.0.1", port: 1427, strictPort: true } });
await server.listen();
let browser;
try {
  const candidates = [process.env["ProgramFiles(x86)"],process.env.ProgramFiles,process.env.LOCALAPPDATA]
    .filter(Boolean).flatMap(root=>["Microsoft/Edge/Application/msedge.exe","Google/Chrome/Application/chrome.exe"].map(path=>join(root,path)));
  for (const executablePath of [...new Set(candidates)].filter(existsSync)) {
    try { browser=await puppeteer.launch({executablePath,headless:true,timeout:15000}); break; } catch {}
  }
  assert.ok(browser,"An installed Windows browser is required");
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.setViewport({width:1280,height:900});
  await page.evaluateOnNewDocument(()=>{
    localStorage.setItem("download-folder","C:\\Music");
    localStorage.setItem("spotify-client-id","fixture");
    const artist="Test Artist";
    const catalog=Array.from({length:8},(_,i)=>({id:"id"+i,title:"Track "+i,artist,duration:120,format:"WAV",source:"https://audius.co/test/"+i,license:"CC BY"}));
    window.tests=[];
    let callback=0;
    window.__TAURI_INTERNALS__={
      transformCallback:()=>++callback,
      unregisterCallback:()=>{},
      invoke:async(name,args)=>{
        if(name==="update_channel_configured") return false;
        if(name==="source_search") {
          if(args.query==="Test Artist Track 0") return [catalog[0],{...catalog[1],title:"Track 0 (Remix)"}];
          if(args.query==="Missing Artist Missing Song" || args.query==="Missing Song") return [];
          return catalog;
        }
        if(name==="source_transfer") {
          window.tests.push({concurrency:args.concurrency,ids:args.tracks.map(t=>t.id),directory:args.directory});
          return {concurrency:args.concurrency,elapsedMs:1000,bytes:1024*1024*args.tracks.length,successes:args.tracks.length,rows:args.tracks.map(t=>({id:t.id,title:t.title,bytes:1024*1024,elapsedMs:100,error:null,filename:null}))};
        }
        if(name==="spotify_login") return null;
        if(name==="spotify_playlist") return {name:"fixture",source:"https://open.spotify.com/playlist/fixture",tracks:[catalog[0],{title:"Missing Song",artist:"Missing Artist",duration:20}],skipped:0};
        return null;
      },
    };
  });
  const click=async (scope,text)=>{
    await page.waitForFunction((scope,text)=>[...document.querySelectorAll(scope+" button")].some(b=>b.textContent.trim()===text&&!b.disabled&&b.getClientRects().length),{},scope,text);
    await page.evaluate((scope,text)=>[...document.querySelectorAll(scope+" button")].find(b=>b.textContent.trim()===text&&!b.disabled&&b.getClientRects().length).click(),scope,text);
  };
  await page.goto("http://127.0.0.1:1427");
  await click(".rail nav","Источники");
  await page.type(".source-search label:nth-child(1) input","Test Artist");
  await page.type(".source-search label:nth-child(2) input","Track 0");
  await click(".source-search","Найти");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Другая запись"));
  assert.equal(await page.$$eval(".sources-panel table tbody tr",rows=>rows.filter(r=>r.innerText.includes("Remix")).every(r=>[...r.querySelectorAll("button")].at(-1).disabled)),true);
  await click(".sources-panel","Добавить");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Выбранные треки · 1"));
  await click(".sources-panel","Тест · 1");
  await page.waitForFunction(()=>window.tests.length===1 && document.querySelector(".sources-panel")?.innerText.includes("1.00 МиБ/с"));
  assert.deepEqual(await page.evaluate(()=>window.tests[0]),{concurrency:1,ids:["id0"],directory:null});
  await page.click(".source-search label:nth-child(2) input",{clickCount:3});
  await page.keyboard.press("Backspace");
  await click(".source-search","Найти");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Track 7"));
  for(let i=0;i<7;i++) await click(".sources-panel","Добавить");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Выбранные треки · 8"));
  for(const mode of [4,8]){
    await click(".sources-panel","Тест · "+mode);
    await page.waitForFunction(mode=>window.tests.some(r=>r.concurrency===mode)&&!document.querySelector(".sources-panel button[aria-pressed='true']").disabled,{},mode);
  }
  assert.deepEqual(await page.evaluate(()=>window.tests.slice(1).map(r=>[r.concurrency,r.ids.length,r.directory])),[[4,8,null],[8,8,null]]);
  await click(".rail nav","Настройки");
  await page.evaluate(()=>[...document.querySelectorAll(".settings-tabs button")].find(b=>b.innerText.includes("Spotify")).click());
  await click(".workspace-panel","Войти в Spotify");
  await page.waitForFunction(()=>[...document.querySelectorAll(".workspace-panel button")].some(b=>b.textContent==="Войти заново"&&!b.disabled));
  await page.type('[aria-label="Ссылка на плейлист Spotify"]',"https://open.spotify.com/playlist/fixture");
  await click(".workspace-panel","Импортировать список");
  await click(".workspace-panel","Найти в других источниках");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Импорт из Spotify: 2"));
  await click(".sources-panel","Проверить список (2)");
  await page.waitForFunction(()=>document.querySelector(".sources-panel")?.innerText.includes("Проверено 2/2 · найдено 1"));
  assert.match(await page.$eval(".source-requests",el=>el.innerText),/Missing Song[\s\S]*Не найдено/);
  console.log("Sources workspace: exact matching, missing track, Spotify handoff and temporary test passed");
} finally {
  await browser?.close();
  await server.close();
}
