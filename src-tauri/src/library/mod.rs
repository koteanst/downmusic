pub mod artwork;
pub mod engines;
pub mod export;
pub mod index;
mod metadata;
pub mod playback;
mod playlist;
pub mod spotidown;
pub mod waveform;

use crate::catalog::{network_error, Catalog, Track};
use futures_util::{stream, StreamExt};
use lofty::file::FileType;
use metadata::{fetch_cover, tag_audio, verify_file};
use serde::{Deserialize, Serialize};
use std::{path::Path, path::PathBuf};
use tauri::{ipc::Channel, State};
use tempfile::NamedTempFile;
use tokio::io::AsyncWriteExt;

const MAX_AUDIO: u64 = 512 * 1024 * 1024;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedTrack {
    filename: String,
    title: String,
    artist: String,
    duration: u32,
    format: String,
    cover_warning: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct DownloadResult {
    pub id: String,
    pub result: Result<SavedTrack, String>,
}

pub async fn download(
    catalog: &Catalog,
    directory: &Path,
    track: Track,
    lossless: bool,
    client_id: &str,
) -> Result<SavedTrack, String> {
    if !track.audiodownload_allowed {
        return Err("Автор отключил скачивание этого трека.".into());
    }
    let mut format = "flac";
    let mut response = None;
    if let Some(url) = track.audio_url("flac") {
        let candidate = catalog.http.get(url).send().await.map_err(network_error)?;
        if candidate.status() != reqwest::StatusCode::NOT_FOUND {
            response = Some(candidate.error_for_status().map_err(network_error)?);
        }
    }
    let response = match response {
        Some(response) => response,
        None if lossless => return Err("Jamendo не предоставил FLAC для этого трека.".into()),
        None => {
            format = "mp3";
            let url = catalog.mp3(&track.id, client_id).await?;
            catalog
                .http
                .get(url)
                .send()
                .await
                .map_err(network_error)?
                .error_for_status()
                .map_err(network_error)?
        }
    };

    let filename = format!(
        "{} - {} [{}].{}",
        filename_part(&track.artist_name),
        filename_part(&track.name),
        track.id,
        format
    );
    let output_path = directory.join(&filename);
    let mut saved = SavedTrack {
        filename,
        title: track.name.clone(),
        artist: track.artist_name.clone(),
        duration: track.duration,
        format: format.to_uppercase(),
        cover_warning: None,
    };
    let expected = if format == "flac" {
        FileType::Flac
    } else {
        FileType::Mpeg
    };
    if output_path.exists() {
        let mut existing = tokio::fs::File::open(&output_path)
            .await
            .map_err(io_error)?;
        use tokio::io::AsyncReadExt;
        let mut head = [0; 4];
        existing.read_exact(&mut head).await.map_err(io_error)?;
        if format == "flac" && &head != b"fLaC" {
            return Err("Существующий файл не прошёл проверку FLAC.".into());
        }
        return tauri::async_runtime::spawn_blocking(move || {
            saved.cover_warning = verify_file(&output_path, expected, &track)?;
            Ok(saved)
        })
        .await
        .map_err(|error| error.to_string())?;
    }

    let partial = NamedTempFile::new_in(directory).map_err(io_error)?;
    write_audio(response, &partial).await?;

    let cover = match track.cover_url("600") {
        Some(url) => fetch_cover(&catalog.http, url).await.ok(),
        None => None,
    };
    finish_file(partial, output_path, expected, track, cover, saved).await
}
async fn write_audio(
    mut response: reqwest::Response,
    partial: &NamedTempFile,
) -> Result<(), String> {
    let mut file = tokio::io::BufWriter::with_capacity(
        256 * 1024,
        tokio::fs::File::from_std(partial.reopen().map_err(io_error)?),
    );
    let length = response.content_length();
    let mut written = 0;
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        written += chunk.len() as u64;
        if written > MAX_AUDIO {
            return Err("Аудиофайл превышает лимит 512 МиБ.".into());
        }
        file.write_all(&chunk).await.map_err(io_error)?;
    }
    if written == 0 || length.is_some_and(|length| length != written) {
        return Err("Загружен неполный аудиофайл.".into());
    }
    file.flush().await.map_err(io_error)?;
    Ok(())
}
async fn finish_file(
    partial: NamedTempFile,
    output_path: PathBuf,
    expected: FileType,
    track: Track,
    cover: Option<lofty::picture::Picture>,
    mut saved: SavedTrack,
) -> Result<SavedTrack, String> {
    tauri::async_runtime::spawn_blocking(move || {
        tag_audio(partial.path(), expected, &track, cover)?;
        saved.cover_warning = verify_file(partial.path(), expected, &track)?;
        partial
            .persist_noclobber(output_path)
            .map_err(|error| io_error(error.error))?;
        Ok(saved)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn filename_part(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .take(55)
        .map(|character| {
            if character.is_control() || "<>:\"/\\|?*".contains(character) {
                '_'
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches([' ', '.']);
    if trimmed.is_empty() {
        "Unknown".into()
    } else {
        trimmed.into()
    }
}

fn io_error(error: std::io::Error) -> String {
    format!("Ошибка доступа к файлу: {error}")
}

#[tauri::command]
pub async fn download_batch(
    catalog: State<'_, Catalog>,
    client_id: String,
    ids: Vec<String>,
    directory: PathBuf,
    lossless: bool,
    updates: Channel<DownloadResult>,
) -> Result<Vec<DownloadResult>, String> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Выберите существующую папку для загрузок.".into());
    }
    let tracks = catalog.tracks(&client_id, &ids).await?;
    let _batch = catalog.download_lock.lock().await;
    let catalog = catalog.inner();
    let client_id = &client_id;
    let mut tasks = stream::iter(tracks.into_iter().map(|(id, track): (_, Option<Track>)| {
        let directory = &directory;
        async move {
            let result = match track {
                Some(track) => download(catalog, directory, track, lossless, client_id).await,
                None => Err("Jamendo больше не возвращает этот трек.".into()),
            };
            DownloadResult { id, result }
        }
    }))
    .buffer_unordered(4);

    let mut results = Vec::new();
    while let Some(result) = tasks.next().await {
        let _ = updates.send(result.clone());
        results.push(result);
    }
    Ok(results)
}

#[tauri::command]
pub async fn export_playlist(
    directory: PathBuf,
    tracks: Vec<SavedTrack>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || playlist::export(&directory, &tracks))
        .await
        .map_err(|error| error.to_string())?
}
