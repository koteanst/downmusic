#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod jamendo;
mod library;

use futures_util::{stream, StreamExt};
use jamendo::{Catalog, Track};
use library::{DownloadResult, SavedTrack};
use std::path::PathBuf;
use tauri::{ipc::Channel, State};

#[tauri::command]
async fn search(
    catalog: State<'_, Catalog>,
    client_id: String,
    query: String,
    offset: u32,
    lossless: bool,
) -> Result<jamendo::Page, String> {
    catalog.search(&client_id, &query, offset, lossless).await
}

#[tauri::command]
async fn download_batch(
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
                Some(track) => {
                    library::download(catalog, directory, track, lossless, client_id).await
                }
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
async fn export_playlist(directory: PathBuf, tracks: Vec<SavedTrack>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || library::export(&directory, &tracks))
        .await
        .map_err(|error| error.to_string())?
}

fn main() {
    tauri::Builder::default()
        .manage(Catalog::new())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            search,
            download_batch,
            export_playlist
        ])
        .run(tauri::generate_context!())
        .expect("Downmusic application failed to start");
}
