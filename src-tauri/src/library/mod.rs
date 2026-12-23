pub mod artwork;
pub mod engines;
pub mod export;
pub mod index;
mod metadata;
pub mod playback;
mod playlist;
mod reuse;
pub mod source_transfer;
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
    #[serde(default)]
    reused: bool,
    #[serde(default)]
    library_relative: bool,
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
    // Also cover direct command calls and another queue finishing after the UI scan.
    for (format, expected) in [("flac", FileType::Flac), ("mp3", FileType::Mpeg)] {
        if lossless && format == "mp3" {
            continue;
        }
        let mut saved = saved_descriptor(&track, format);
        let path = directory.join(&saved.filename);
        if path.exists() {
            return tauri::async_runtime::spawn_blocking(move || {
                confirm_existing(&path, &track)?;
                saved.reused = true;
                saved.cover_warning = verify_file(&path, expected, &track)?;
                Ok(saved)
            })
            .await
            .map_err(|error| error.to_string())?;
        }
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

    let saved = saved_descriptor(&track, format);
    let output_path = directory.join(&saved.filename);
    let expected = if format == "flac" {
        FileType::Flac
    } else {
        FileType::Mpeg
    };

    let partial = NamedTempFile::new_in(directory).map_err(io_error)?;
    write_audio(response, &partial).await?;

    let cover = match track.cover_url("600") {
        Some(url) => fetch_cover(&catalog.http, url).await.ok(),
        None => None,
    };
    finish_file(partial, output_path, expected, track, cover, saved).await
}
fn saved_descriptor(track: &Track, format: &str) -> SavedTrack {
    SavedTrack {
        filename: format!(
            "{} - {} [{}].{}",
            filename_part(&track.artist_name),
            filename_part(&track.name),
            track.id,
            format
        ),
        title: track.name.clone(),
        artist: track.artist_name.clone(),
        duration: track.duration,
        format: format.to_uppercase(),
        cover_warning: None,
        reused: false,
        library_relative: false,
    }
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

fn confirm_existing(path: &Path, track: &Track) -> Result<(), String> {
    let identity = reuse::Request {
        source: track
            .source_url
            .clone()
            .unwrap_or_else(|| format!("https://www.jamendo.com/track/{}", track.id)),
        title: track.name.clone(),
        artist: track.artist_name.clone(),
        album: track.album_name.clone(),
        duration: track.duration,
    };
    if reuse::verify_existing(path, &identity) {
        Ok(())
    } else {
        Err("Файл с таким именем уже есть, но его версию или целостность подтвердить не удалось. Файл не изменён.".into())
    }
}
#[tauri::command]
pub async fn find_existing_tracks(
    root: PathBuf,
    tracks: Vec<reuse::Request>,
    flac_only: bool,
) -> Result<Vec<Option<reuse::Existing>>, String> {
    tauri::async_runtime::spawn_blocking(move || reuse::find(&root, &tracks, flac_only))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn export_playlist(
    directory: PathBuf,
    tracks: Vec<SavedTrack>,
    library_root: Option<PathBuf>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        playlist::export(
            &directory,
            library_root.as_deref().unwrap_or(&directory),
            &tracks,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
