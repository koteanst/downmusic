use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

const LIMIT: u64 = 512 * 1024;
const FILE: &str = "downmusic.jsonl";
const PREVIOUS: &str = "downmusic.previous.jsonl";

// Only closed sets of labels and numeric values cross the logging boundary.
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    Startup,
    Search,
    MusicbrainzSearch,
    SpotifyLogin,
    SpotifySearch,
    SpotifyPlaylist,
    OpenMusicLink,
    BrowseLibrary,
    FindExistingTracks,
    AnalyzeTrack,
    CollectionFolder,
    ExportTracks,
    DownloadWithEngine,
    SpotidownSearch,
    SpotidownSave,
    SpotidownGroup,
    SourceSearch,
    SourceTransfer,
    DownloadBatch,
    ExportPlaylist,
    UpdateChannelConfigured,
    CheckUpdate,
    InstallUpdate,
    Renderer,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Start,
    Success,
    Failed,
    Partial,
    Retry,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Page,
    Form,
    Wait,
    Response,
    Fields,
    FileResponse,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Ok,
    Http,
    Empty,
    Html,
    InvalidJson,
    Schema,
    Connection,
    Dns,
    Tls,
    Cancelled,
    Closed,
    NoResponse,
    NotSent,
    Submit,
    Declined,
    Identity,
    Unexpected,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct ProviderDetail {
    phase: Phase,
    reason: Reason,
    status: Option<u16>,
    pub elapsed: u64,
}

#[derive(Serialize, Deserialize)]
pub struct Context {
    pub batch: u64,
    pub item: usize,
    pub total: usize,
    pub attempt: u8,
    pub provider: ProviderDetail,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    time: u64,
    version: String,
    operation: Operation,
    outcome: Outcome,
    elapsed_ms: u64,
    code: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context: Option<Context>,
}
pub struct Journal {
    directory: Option<PathBuf>,
    lock: Mutex<()>,
}
impl Journal {
    pub fn new(directory: Option<PathBuf>) -> Self {
        Self {
            directory,
            lock: Mutex::new(()),
        }
    }
    fn access<T>(
        &self,
        action: impl FnOnce(&std::path::Path) -> io::Result<T>,
    ) -> Result<T, String> {
        let _guard = self.lock.lock().map_err(|_| "Журнал занят.")?;
        let path = self
            .directory
            .as_deref()
            .ok_or("Папка журнала недоступна.")?;
        fs::create_dir_all(path)
            .and_then(|_| action(path))
            .map_err(|_| "Ошибка доступа к журналу.".into())
    }
    pub fn log(&self, operation: Operation, outcome: Outcome, elapsed_ms: u64, code: Option<u16>) {
        self.log_detail(operation, outcome, elapsed_ms, code, None);
    }

    pub fn log_detail(
        &self,
        operation: Operation,
        outcome: Outcome,
        elapsed_ms: u64,
        code: Option<u16>,
        context: Option<Context>,
    ) {
        let event = Event {
            time: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            version: env!("CARGO_PKG_VERSION").into(),
            operation,
            outcome,
            elapsed_ms,
            code,
            context,
        };
        let _ = self.access(|dir| {
            let path = dir.join(FILE);
            if fs::metadata(&path).is_ok_and(|m| m.len() >= LIMIT) {
                fs::rename(&path, dir.join(PREVIOUS))?;
            }
            let mut file = fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)?;
            writeln!(file, "{}", serde_json::to_string(&event)?)
        });
    }
    fn recent(&self) -> Result<Vec<Event>, String> {
        self.access(|dir| {
            let mut rows = Vec::new();
            for name in [FILE, PREVIOUS] {
                let path = dir.join(name);
                if !path.try_exists()? {
                    continue;
                }
                let content = fs::read_to_string(path)?;
                rows.extend(
                    content
                        .lines()
                        .rev()
                        .filter_map(|line| serde_json::from_str::<Event>(line).ok())
                        .take(500 - rows.len()),
                );
                if rows.len() == 500 {
                    break;
                }
            }
            Ok(rows)
        })
    }
    fn clear(&self) -> Result<(), String> {
        self.access(|dir| {
            for name in [FILE, PREVIOUS] {
                let path = dir.join(name);
                if path.try_exists()? {
                    fs::remove_file(path)?;
                }
            }
            Ok(())
        })
    }
}
#[tauri::command]
pub fn record_event(
    journal: State<'_, Journal>,
    operation: Operation,
    outcome: Outcome,
    elapsed_ms: u64,
    code: Option<u16>,
) {
    journal.log(operation, outcome, elapsed_ms, code);
}
#[tauri::command]
pub fn recent_events(journal: State<'_, Journal>) -> Result<Vec<Event>, String> {
    journal.recent()
}
#[tauri::command]
pub fn clear_events(journal: State<'_, Journal>) -> Result<(), String> {
    journal.clear()
}
#[tauri::command]
pub fn open_logs(journal: State<'_, Journal>) -> Result<(), String> {
    journal.access(|dir| open::that(dir))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn provider_context_does_not_log_untrusted_fields_or_labels() {
        let v = serde_json::json!({"phase":"response","reason":"html","elapsed":10,"status":200,"token":"secret"});
        let parsed: ProviderDetail = serde_json::from_value(v).unwrap();
        assert!(!serde_json::to_string(&parsed).unwrap().contains("secret"));
        assert!(serde_json::from_str::<Reason>("\"token=secret\"").is_err());
    }
    #[test]
    fn bounded_rotating_journal_ignores_partial_lines() {
        let dir = tempfile::tempdir().unwrap();
        let log = Journal::new(Some(dir.path().into()));
        let path = dir.path().join(FILE);
        fs::write(&path, vec![b'x'; LIMIT as usize]).unwrap();
        log.log(Operation::SpotidownSearch, Outcome::Failed, 13, Some(429));
        assert!(dir.path().join(PREVIOUS).exists());
        assert_eq!(log.recent().unwrap()[0].code, Some(429));
        for n in 0..501 {
            log.log(Operation::Search, Outcome::Success, n, None);
        }
        let rows = log.recent().unwrap();
        assert_eq!(rows.len(), 500);
        assert_eq!(rows[0].elapsed_ms, 500);
        log.clear().unwrap();
        assert!(log.recent().unwrap().is_empty());
        assert!(serde_json::from_str::<Operation>("\"private query\"").is_err());
    }
}
