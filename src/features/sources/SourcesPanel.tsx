import { useEffect, useState, useRef } from "react";
import { Channel, invoke } from "../diagnostics/commands";
import { timeLabel, type TrackFields } from "../library/model";
import { availableModes, exactMatch, parseRequests, uniqueSelection, unambiguousMatches, type TrackRequest } from "./match";
import "./sources.css";

type Provider = "audius" | "jamendo";
type SourceTrack = TrackRequest & { id: string; format: string; source: string; license: string };
type TransferRow = {
  id: string; title: string; bytes: number; elapsedMs: number;
  error: string | null; filename: string | null;
};
type TransferReport = { concurrency: number; elapsedMs: number; bytes: number; successes: number; rows: TransferRow[] };
type HistoryEntry = TransferReport & { provider: Provider; format: string; timestamp: number };
type MatchEntry = { request: TrackRequest; exact: SourceTrack[]; count: number; error?: string };
type Props = {
  root: string; clientId: string; setClientId: (value: string) => void; busy: boolean;
  onBusy: (busy: boolean) => void; onLegacy: () => void; imported: TrackFields[];
  chooseFolder: () => Promise<string | undefined>;
};

function bytesLabel(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(2) + " МиБ";
}

function rate(report: TransferReport) {
  return report.elapsedMs > 0 && report.successes > 0
    ? (report.bytes / (1024 * 1024) / (report.elapsedMs / 1000)).toFixed(2) + " МиБ/с"
    : "—";
}

export function SourcesPanel({ root, clientId, setClientId, busy, onBusy, onLegacy, imported, chooseFolder }: Props) {
  const [provider, setProvider] = useState<Provider>("audius");
  const [format, setFormat] = useState("original");
  const [artist, setArtist] = useState("");
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState(0);
  const [pasted, setPasted] = useState("");
  const [listMode, setListMode] = useState<"spotify" | "text">(imported.length ? "spotify" : "text");
  const [results, setResults] = useState<SourceTrack[]>([]);
  const [target, setTarget] = useState<TrackRequest | null>(null);
  const [selected, setSelected] = useState<SourceTrack[]>([]);
  const [matches, setMatches] = useState<MatchEntry[]>([]);
  const [reports, setReports] = useState<TransferReport[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lastDownload, setLastDownload] = useState<TransferReport | null>(null);
  const [progress, setProgress] = useState<TransferRow[]>([]);
  const [operation, setOperation] = useState("");
  const [notice, setNotice] = useState("");
  const [concurrency, setConcurrency] = useState(1);
  const cancel = useRef(false);
  const active = useRef(false);
  const disabled = busy || !!operation;
  const ready = provider !== "jamendo" || !!clientId.trim();
  const requests = listMode === "spotify" && imported.length ? imported.map(({ title, artist, duration }) => ({ title, artist, duration })).slice(0, 100) : parseRequests(pasted);
  const modes = availableModes(selected.length);
  const searchChoices = uniqueSelection([], results.filter(row => !target || exactMatch(target,row)));
  const listChoices = unambiguousMatches(matches);
  const pendingCount = (choices: SourceTrack[]) => Math.max(0, uniqueSelection(selected,choices).length-selected.length);
  useEffect(() => { if (imported.length) setListMode("spotify"); setMatches([]); }, [imported]);

  function resetResults() {
    setResults([]); setSelected([]); setMatches([]); setReports([]); setLastDownload(null); setProgress([]);
    setTarget(null); setNotice("");
  }

  function switchProvider(value: Provider) {
    setProvider(value); setFormat(value === "jamendo" ? "flac" : "original"); resetResults();
  }

  async function run(label: string, work: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setOperation(label); setNotice(""); onBusy(true); cancel.current = false;
    try { await work(); }
    catch (error) { setNotice(String(error)); }
    finally { active.current = false; setOperation(""); onBusy(false); }
  }

  async function lookup(request: TrackRequest) {
    const query = (text: string) => invoke<SourceTrack[]>("source_search", {
      provider, clientId: provider === "jamendo" ? clientId : "", query: text, format,
    });
    const first = await query([request.artist, request.title].filter(Boolean).join(" "));
    if (!request.artist.trim() || !request.title.trim() || first.some(row=>exactMatch(request,row))) return first;
    // Some catalogs tokenize artist/title differently. Search title alone but
    // retain the strict comparison so a similarly named song never replaces it.
    const extra = await query(request.title);
    return [...new Map([...first,...extra].map(row=>[row.id,row])).values()];
  }

  async function search(request: TrackRequest) {
    setTarget(request.title.trim() && request.artist.trim() ? request : null);
    setResults([]);
    await run("Поиск…", async () => {
      const rows = await lookup(request);
      setResults(rows);
      const exact = request.title.trim() && request.artist.trim() ? rows.filter(row => exactMatch(request, row)).length : rows.length;
      setNotice(exact ? "Найдено: " + exact : "Точного разрешённого оригинала не найдено.");
    });
  }

  function chooseRequest(request: TrackRequest) {
    setArtist(request.artist); setTitle(request.title); setDuration(request.duration);
    void search(request);
  }

  function selectTracks(rows: SourceTrack[]) {
    setSelected(old => uniqueSelection(old, rows));
    setReports([]); setLastDownload(null);
  }

  function add(row: SourceTrack) { selectTracks([row]); }

  async function checkList() {
    setMatches([]);
    await run("Сопоставление списка…", async () => {
      const rows: MatchEntry[] = [];
      for (const request of requests) {
        if (cancel.current) { setNotice("Проверка остановлена."); break; }
        if (!request.title.trim() || !request.artist.trim()) {
          rows.push({ request, exact: [], count: 0, error: "Нет названия или исполнителя" });
        } else {
          try {
            const found = await lookup(request);
            rows.push({ request, exact: found.filter(row => exactMatch(request, row)), count: found.length });
          } catch (reason) {
            rows.push({ request, exact: [], count: 0, error: String(reason) });
            setMatches([...rows]);
            if (/HTTP 429|недоступен|Client ID/i.test(String(reason))) {
              setNotice("Проверка остановлена: " + String(reason));
              break;
            }
          }
        }
        setMatches([...rows]);
      }
    });
  }

  async function transfer(mode: number, save: boolean) {
    if (!selected.length || (save ? selected.length > 100 : !modes.includes(mode))) return;
    await run(save ? "Загрузка…" : "Тест скорости…", async () => {
      let directory: string | null = null;
      if (save) {
        directory = root || await chooseFolder() || null;
        if (!directory) { setNotice("Папка не выбрана."); return; }
      }
      setProgress([]);
      const updates = new Channel<TransferRow>();
      updates.onmessage = row => setProgress(old => [...old, row]);
      const report = await invoke<TransferReport>("source_transfer", {
        provider, clientId: provider === "jamendo" ? clientId : "", format, tracks: selected,
        concurrency: mode, directory, updates,
      });
      setProgress(report.rows);
      if (save) setLastDownload(report);
      else {
        setReports(old => [...old.filter(item => item.concurrency !== mode), report].sort((a,b) => a.concurrency - b.concurrency));
        setHistory(old=>[{...report,provider,format,timestamp:Date.now()},...old].slice(0,20));
      }
      setNotice(report.successes === report.rows.length ? "Завершено." : "Часть файлов не получена. Смотрите причины ниже.");
    });
  }

  const exactCount = matches.filter(row => row.exact.length > 0).length;
  return <section className="panel workspace-panel sources-panel">
    <h2>Источники музыки</h2>
    <p className="hint">Показываются оригиналы, доступные для скачивания по данным поставщика. Учитывайте права и лицензию записи. Каталоги не совпадают со Spotify; ремиксы и каверы не считаются точным совпадением.</p>
    <div className="control-row">
      <button disabled={disabled} aria-pressed={provider === "audius"} onClick={() => switchProvider("audius")}>Audius</button>
      <button disabled={disabled} aria-pressed={provider === "jamendo"} onClick={() => switchProvider("jamendo")}>Jamendo</button>
      <button disabled={disabled} onClick={onLegacy}>Spotidown · прежний поиск ↗</button>
    </div>
    {provider === "jamendo" && <label className="field">
      <span>Jamendo Client ID</span>
      <input value={clientId} onChange={event => { setClientId(event.target.value); resetResults(); }} disabled={disabled} autoComplete="off" />
    </label>}
    <label className="field">
      <span>Формат файла (без конвертации)</span>
      <select value={format} disabled={disabled} onChange={event => { setFormat(event.target.value); resetResults(); }}>
        {provider === "audius" && <><option value="original">Доступный оригинал</option><option value="lossless">FLAC / WAV / AIFF</option></>}
        <option value="flac">Только FLAC</option><option value="mp3">Только MP3</option>
      </select>
    </label>
    <form className="source-search" onSubmit={event => { event.preventDefault(); void search({ title, artist, duration }); }}>
      <label className="field"><span>Исполнитель</span><input value={artist} onChange={event => { setArtist(event.target.value); setDuration(0); setResults([]); setTarget(null); }} disabled={disabled} placeholder="IOWA" /></label>
      <label className="field"><span>Название трека</span><input value={title} onChange={event => { setTitle(event.target.value); setDuration(0); setResults([]); setTarget(null); }} disabled={disabled} placeholder="Маршрутка" /></label>
      <button className="primary" disabled={disabled || !ready || ![artist,title].some(v=>v.trim())}>Найти</button>
    </form>
    {(notice || operation) && <p className="message" role="status">{operation || notice}</p>}
    {results.length > 0 && <>
      <div className="control-row source-results-toolbar">
        <button className="primary" disabled={disabled || pendingCount(searchChoices)===0} onClick={()=>selectTracks(searchChoices)}>Выбрать всё</button>
        <span className="summary">Можно добавить {pendingCount(searchChoices)} · выбрано {selected.length}</span>
      </div>
      <div className="result-table source-results"><table>
      <thead><tr><th>Трек</th><th>Формат</th><th>Совпадение</th><th></th></tr></thead>
      <tbody>{results.map(row => {
        const exact = !target || exactMatch(target, row);
        const added = selected.some(s => s.id === row.id);
        return <tr key={row.id}><td><strong>{row.title}</strong><small>{row.artist} · {timeLabel(row.duration)}</small><small>{row.license || "Автор разрешил скачивание"}</small><button className="link-button" disabled={disabled} onClick={()=>void invoke("open_music_link",{link:row.source}).catch(e=>setNotice(String(e)))}>Источник ↗</button></td>
          <td>{row.format}</td><td>{target ? exact ? "Точное по метаданным" : "Другая запись" : "Каталог"}</td>
          <td><button disabled={disabled || !exact || added || selected.length >= 100} onClick={() => add(row)}>{added ? "Выбран" : "Добавить"}</button></td></tr>;
      })}</tbody>
    </table></div></>}
    <h3>Поиск по списку треков</h3>
    {imported.length > 0 && <div className="control-row">
      <button disabled={disabled} aria-pressed={listMode==="spotify"} onClick={()=>{setListMode("spotify");setMatches([]);}}>Импорт Spotify</button>
      <button disabled={disabled} aria-pressed={listMode==="text"} onClick={()=>{setListMode("text");setMatches([]);}}>Вставить список</button>
    </div>}
    {listMode === "spotify" && imported.length > 0 ? <p className="summary">Импорт из Spotify: {requests.length} из {imported.length} треков. Проверяются только метаданные.</p> :
      <label className="field"><span>Вставьте список, одна строка: Исполнитель | Название</span>
        <textarea value={pasted} onChange={e => {setPasted(e.target.value);setMatches([]);}} disabled={disabled} rows={4} placeholder={"IOWA | Маршрутка\nKai Angel | andy warhol"} />
      </label>}
    <div className="control-row source-list-toolbar">
      <button disabled={!ready || disabled || !requests.length} onClick={() => void checkList()}>Проверить список ({requests.length})</button>
      {operation === "Сопоставление списка…" && <button onClick={() => { cancel.current = true; }}>Остановить после запроса</button>}
      {matches.length > 0 && <>
        <button className="primary" disabled={disabled || pendingCount(listChoices)===0} onClick={()=>selectTracks(listChoices)}>Выбрать всё</button>
        <span className="summary">Проверено {matches.length}/{requests.length} · найдено {exactCount} · можно добавить {pendingCount(listChoices)} · выбрано {selected.length}</span>
      </>}
    </div>
    {!!requests.length && <div className="source-requests result-table"><table>
      <thead><tr><th>Трек</th><th>Результат</th><th></th></tr></thead><tbody>
      {requests.map((request, i) => <tr key={i}><td><strong>{request.title}</strong><small>{request.artist}</small></td>
        <td>{matches[i]?.error ? matches[i].error : matches[i] ? matches[i].exact.length ? "Точных: " + matches[i].exact.length : "Не найдено" : "Не проверен"}</td>
        <td><div className="source-row-actions"><button disabled={disabled || !ready} onClick={() => chooseRequest(request)}>Поиск</button>
          {matches[i]?.exact.length === 1 && <button disabled={disabled || selected.some(s=>s.id===matches[i].exact[0].id) || selected.length>=100} onClick={()=>add(matches[i].exact[0])}>Добавить</button>}</div></td></tr>)}
      </tbody>
    </table></div>}
    <h3>Выбранные треки · {selected.length}</h3>
    <p className="hint">Для загрузки можно выбрать до 100 треков, для теста от одного до восьми. Каждый режим повторно скачивает тот же набор файлов во временную папку, максимум 64 МиБ и 60 секунд на трек, не изменяя библиотеку. Скорость учитывает время разрешения адресов и проверки файлов, а не только сеть.</p>
    {!!selected.length && <div className="source-selected">
      {selected.map(row => <div key={row.id} className="source-selection"><span>{row.artist} — {row.title} · {row.format}</span>
        <button disabled={disabled} onClick={() => {setSelected(old=>old.filter(item=>item.id!==row.id));setReports([]);setLastDownload(null);}}>Убрать</button></div>)}
      <button disabled={disabled} onClick={() => {setSelected([]);setReports([]);setLastDownload(null);}}>Очистить выбор</button>
    </div>}
    <div className="control-row">
      <label className="field"><span>Параллельность загрузки</span><select value={concurrency} disabled={disabled} onChange={e=>setConcurrency(Number(e.target.value))}>
        {[1,4,8].map(mode=><option key={mode} value={mode}>{mode}</option>)}
      </select></label>
      <button className="primary" disabled={disabled || !selected.length || concurrency>selected.length || !ready} onClick={()=>void transfer(concurrency,true)}>Скачать в библиотеку</button>
    </div>
    <h3>Тест скорости</h3>
    <div className="control-row">
      {[1,4,8].map(mode=><button key={mode} disabled={disabled || !modes.includes(mode) || !ready} onClick={()=>void transfer(mode,false)}>Тест · {mode}</button>)}
    </div>
    {reports.length>0&&<div className="result-table source-report"><table><thead><tr><th>Параллельно</th><th>Скорость</th><th>Время</th><th>Объём</th><th>Файлы</th></tr></thead>
      <tbody>{reports.map(report=><tr key={report.concurrency}><td>{report.concurrency}</td><td>{rate(report)}</td><td>{(report.elapsedMs/1000).toFixed(2)} с</td><td>{bytesLabel(report.bytes)}</td><td>{report.successes}/{report.rows.length}</td></tr>)}</tbody>
    </table></div>}
    {history.length>0&&<details><summary>История тестов источников ({history.length})</summary>
      <p className="hint">Сравнение разных форматов и наборов треков приблизительное.</p>
      <div className="result-table source-history"><table><thead><tr><th>Источник</th><th>Формат</th><th>Параллельно</th><th>Скорость</th><th>Время</th><th>Файлы</th></tr></thead>
      <tbody>{history.map((report,i)=><tr key={report.timestamp+"-"+i}><td>{report.provider}</td><td>{report.format}</td><td>{report.concurrency}</td><td>{rate(report)}</td><td>{(report.elapsedMs/1000).toFixed(2)} с</td><td>{report.successes}/{report.rows.length}</td></tr>)}</tbody>
      </table></div>
    </details>}
    {lastDownload && <p className="summary">Сохранено {lastDownload.successes}/{lastDownload.rows.length}</p>}
    {!!progress.length && <div className="result-table source-progress"><table><thead><tr><th>Трек</th><th>Время</th><th>Результат</th></tr></thead>
      <tbody>{progress.map(row=><tr key={row.id}><td>{row.title}</td><td>{(row.elapsedMs/1000).toFixed(2)} с</td><td>{row.error || (row.filename ?? bytesLabel(row.bytes))}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}
