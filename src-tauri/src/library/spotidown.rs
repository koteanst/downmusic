use super::{filename_part, finish_file, io_error, metadata::fetch_cover, write_audio, SavedTrack};
use crate::catalog::{Catalog, Track};
use crate::diagnostics::{Journal, Operation, Outcome};
use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::file::FileType;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::Duration,
};
use tauri::State;
use tempfile::NamedTempFile;

const SCRIPT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/adapter.cjs"));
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
}

impl Reply {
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

async fn adapter(input: String, download: bool) -> Result<Reply, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let node =
            PathBuf::from(std::env::var_os("ProgramFiles").ok_or("Не найдена папка программ.")?)
                .join("nodejs/node.exe");
        let mut cmd = Command::new(node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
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
        let reply: Reply = serde_json::from_slice(&out.stdout)
            .map_err(|_| "[1014] Не удалось запустить Spotidown. Проверьте Node.js 22+ и Edge.")?;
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
    let start = std::time::Instant::now();
    let mut reply = adapter(query.to_string(), false).await?;
    if reply.transient && reply.error.is_some() {
        journal.log(
            Operation::SpotidownSearch,
            Outcome::Retry,
            start.elapsed().as_millis() as u64,
            reply.code,
        );
        reply = adapter(query.to_string(), false).await?;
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
pub async fn spotidown_save(
    catalog: State<'_, Catalog>,
    directory: PathBuf,
    source: String,
) -> Result<SavedTrack, String> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Выберите папку для музыки.".into());
    }
    let id = track_id(&source)?.to_owned();
    let _guard = catalog.download_lock.lock().await;
    let reply = adapter(source, true).await?.checked()?;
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
        saved.cover_warning = super::metadata::verify_file(&path, FileType::Mpeg, &track)?;
        return Ok(saved);
    }
    let http = Client::builder()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Ошибка сети.")?;
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|_| "[1015] Не удалось получить MP3.")?;
    if response.status() != 200 {
        return Err(format!("Spotidown вернул HTTP {}.", response.status()));
    }
    let partial = NamedTempFile::new_in(&directory).map_err(io_error)?;
    write_audio(response, &partial)
        .await
        .map_err(|e| format!("[1017] {}", e.replace("Jamendo", "Spotidown")))?;
    let cover = match row.cover.and_then(|s| trusted(&s, "i.scdn.co")) {
        Some(url) => fetch_cover(&http, url).await.ok(),
        None => None,
    };
    finish_file(partial, path, FileType::Mpeg, track, cover, saved)
        .await
        .map_err(|e| format!("[1018] {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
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
