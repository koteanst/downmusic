use super::{filename_part, finish_file, io_error, metadata::fetch_cover, write_audio, SavedTrack};
use crate::catalog::{Catalog, Track};
use crate::diagnostics::{Context, Journal, Operation, Outcome, ProviderDetail};
use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::file::FileType;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::State;
use tempfile::NamedTempFile;

static NEXT_BATCH: AtomicU64 = AtomicU64::new(1);
const SCRIPT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/adapter.cjs"));
static BROWSER_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
const PREFIX: &str = "https://open.spotify.com/track/";

#[derive(Deserialize, Serialize)]
pub struct Record {
    source: String,
    title: String,
    artist: String,
    album: String,
    duration: u32,
    cover: Option<String>,
    year: Option<u16>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Reply {
    tracks: Vec<Record>,
    url: Option<String>,
    error: Option<String>,
    code: Option<u16>,
    transient: bool,
    detail: Option<ProviderDetail>,
}

impl Reply {
    fn record(
        &self,
        journal: &Journal,
        operation: Operation,
        batch: u64,
        item: usize,
        total: usize,
        attempt: u8,
        retrying: bool,
    ) {
        if let Some(provider) = self.detail {
            let outcome = if retrying {
                Outcome::Retry
            } else if self.error.is_some() {
                Outcome::Failed
            } else {
                Outcome::Success
            };
            journal.log_detail(
                operation,
                outcome,
                provider.elapsed,
                self.code,
                Some(Context {
                    batch,
                    item,
                    total,
                    attempt,
                    provider,
                }),
            );
        }
    }

    fn checked(self) -> Result<Self, String> {
        if let Some(error) = self.error {
            return Err(format!("[{}] {error}", self.code.unwrap_or(1005)));
        }
        Ok(self)
    }
}
fn track_id(source: &str) -> Result<&str, String> {
    source
        .strip_prefix(PREFIX)
        .filter(|v| v.len() == 22 && v.bytes().all(|b| b.is_ascii_alphanumeric()))
        .ok_or_else(|| "Нужна ссылка на трек Spotify.".into())
}

async fn search(input: &str) -> Result<Reply, String> {
    adapter(vec![input.to_owned()], false)
        .await?
        .pop()
        .ok_or("Нет ответа Spotidown.".into())
}
async fn adapter(input: Vec<String>, download: bool) -> Result<Vec<Reply>, String> {
    let browser_guard = BROWSER_LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _browser_guard = browser_guard;
        let node =
            PathBuf::from(std::env::var_os("ProgramFiles").ok_or("Не найдена папка программ.")?)
                .join("nodejs/node.exe");
        let mut cmd = Command::new(node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let expected = input.len();
        let arg = STANDARD.encode(serde_json::to_vec(&(input, download)).unwrap());
        let mut child = cmd
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .args(["--input-type=commonjs", "-", &arg])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "[1013] Для Spotidown установите Node.js 22+ в Program Files.")?;
        let sent = child.stdin.take().unwrap().write_all(SCRIPT);
        let out = child.wait_with_output().map_err(io_error)?;
        sent.map_err(io_error)?;
        let reply: Vec<Reply> = serde_json::from_slice(&out.stdout)
            .map_err(|_| "[1014] Не удалось запустить Spotidown. Проверьте Node.js 22+ и Edge.")?;
        if reply.len() != expected {
            return Err("[1014] Неполный ответ Spotidown.".into());
        }
        Ok(reply)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn spotidown_search(
    journal: State<'_, Journal>,
    query: String,
) -> Result<Vec<Record>, String> {
    let query = query.trim();
    if query.is_empty() || query.len() > 600 {
        return Err("[1016] Проверьте запрос.".into());
    }
    if query.contains("://") && !query.starts_with("https://open.spotify.com/") {
        return Err("[1016] Поддерживаются ссылки open.spotify.com.".into());
    }
    let batch = NEXT_BATCH.fetch_add(1, Ordering::Relaxed);
    let mut reply = search(query).await?;
    let retry = reply.transient
        && matches!(reply.code, Some(1008 | 502 | 503 | 504))
        && reply.error.is_some();
    reply.record(&journal, Operation::SpotidownSearch, batch, 1, 1, 1, retry);
    if retry {
        tokio::time::sleep(Duration::from_millis(500)).await;
        reply = search(query).await?;
        reply.record(&journal, Operation::SpotidownSearch, batch, 1, 1, 2, false);
    }
    Ok(reply.checked()?.tracks)
}

fn trusted(raw: &str, host: &str) -> Option<Url> {
    Url::parse(raw).ok().filter(|url| {
        url.scheme() == "https"
            && url.host_str() == Some(host)
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
    })
}

#[tauri::command]
pub async fn spotidown_group(
    journal: State<'_, Journal>,
    catalog: State<'_, Catalog>,
    directory: PathBuf,
    sources: Vec<String>,
) -> Result<Vec<Result<SavedTrack, String>>, String> {
    validate_group(&sources)?;
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Выберите папку для музыки.".into());
    }
    let _guard = catalog.download_lock.lock().await;
    let replies = adapter(sources.clone(), true).await?;
    let batch = NEXT_BATCH.fetch_add(1, Ordering::Relaxed);
    for (index, reply) in replies.iter().enumerate() {
        reply.record(
            &journal,
            Operation::SpotidownGroup,
            batch,
            index + 1,
            replies.len(),
            1,
            false,
        );
    }
    let http = Client::builder()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Ошибка сети.")?;
    // join_all preserves input order even if transfers finish out of order.
    Ok(futures_util::future::join_all(
        sources
            .into_iter()
            .zip(replies)
            .map(|(source, reply)| save(&http, &directory, source, reply)),
    )
    .await)
}
fn validate_group(sources: &[String]) -> Result<(), String> {
    if !(1..=8).contains(&sources.len()) {
        return Err("Допустимо от одного до восьми треков.".into());
    }
    for (i, s) in sources.iter().enumerate() {
        track_id(s)?;
        if sources[..i].contains(s) {
            return Err("Повтор идентификатора.".into());
        }
    }
    Ok(())
}
async fn save(
    http: &Client,
    directory: &std::path::Path,
    source: String,
    reply: Reply,
) -> Result<SavedTrack, String> {
    let id = track_id(&source)?.to_owned();
    let reply = reply.checked()?;
    let row = reply.tracks.into_iter().next().ok_or("Нет данных трека.")?;
    if track_id(&row.source)? != id {
        return Err("Получен другой трек.".into());
    }
    let url = reply
        .url
        .as_deref()
        .and_then(|u| trusted(u, "rapid.spotidown.app"))
        .ok_or("Неизвестный адрес файла.")?;
    let filename = format!(
        "{} - {} [{}].mp3",
        filename_part(&row.artist),
        filename_part(&row.title),
        id
    );
    let path = directory.join(&filename);
    let mut saved = SavedTrack {
        filename,
        title: row.title.clone(),
        artist: row.artist.clone(),
        duration: row.duration,
        format: "MP3".into(),
        cover_warning: None,
        reused: false,
        library_relative: false,
    };
    let track = Track {
        id,
        source_url: Some(row.source),
        duration: row.duration,
        name: row.title,
        artist_name: row.artist,
        album_name: row.album,
        releasedate: row.year.map(|y| y.to_string()).unwrap_or_default(),
        ..Default::default()
    };
    if path.exists() {
        return tauri::async_runtime::spawn_blocking(move || {
            super::confirm_existing(&path, &track)?;
            saved.reused = true;
            saved.cover_warning = super::metadata::verify_file(&path, FileType::Mpeg, &track)?;
            Ok(saved)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|_| "[1015] Не удалось получить MP3.")?;
    if response.status() != 200 {
        return Err(format!(
            "Spotidown вернул HTTP {}.",
            response.status().as_u16()
        ));
    }
    let partial = NamedTempFile::new_in(directory).map_err(io_error)?;
    write_audio(response, &partial)
        .await
        .map_err(|e| format!("[1017] {}", e.replace("Jamendo", "Spotidown")))?;
    let temp_path = partial.path().to_owned();
    let embedded =
        tauri::async_runtime::spawn_blocking(move || super::metadata::has_front_cover(&temp_path))
            .await
            .unwrap_or(false);
    let cover = match row.cover.and_then(|s| trusted(&s, "i.scdn.co")) {
        Some(url) if !embedded => fetch_cover(http, url).await.ok(),
        _ => None,
    };
    finish_file(partial, path, FileType::Mpeg, track, cover, saved)
        .await
        .map_err(|e| format!("[1018] {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_group_size_and_rejects_duplicate_sources() {
        let links: Vec<_> = (0..9).map(|n| format!("{PREFIX}{n:022}")).collect();
        assert!(validate_group(&links[..8]).is_ok());
        assert!(validate_group(&[]).is_err());
        assert!(validate_group(&links).is_err());
        assert!(validate_group(&[links[0].clone(), links[0].clone()]).is_err());
    }
    #[test]
    fn restrict_sources() {
        assert!(track_id("https://open.spotify.com/track/69kOkLUCkxIZYexIgSG8rq").is_ok());
        assert!(track_id("https://open.spotify.com/track/../../test").is_err());
        for url in [
            "http://rapid.spotidown.app/",
            "https://rapid.spotidown.app.example.org",
            "https://rapid.spotidown.app@localhost",
        ] {
            assert!(trusted(url, "rapid.spotidown.app").is_none());
        }
    }
}
