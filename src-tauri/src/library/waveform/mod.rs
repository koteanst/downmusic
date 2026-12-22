mod decode;
mod signal;
use super::index::resolve;
use decode::decode_file;
use signal::Waveform;
use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};

static CURRENT: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub async fn waveform_analysis(root: PathBuf, path: PathBuf, job: u64) -> Result<Waveform, String> {
    CURRENT.fetch_max(job, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let file = resolve(&root, &path)?;
        decode_file(&file, || CURRENT.load(Ordering::Relaxed) != job)
    })
    .await
    .map_err(|_| "Не удалось выполнить анализ.".to_owned())?
}

// Job IDs increase across selections. A delayed cleanup for an older track
// cannot cancel the current track; cancellation also works before decode starts.
#[tauri::command]
pub fn cancel_waveform(job: u64) {
    CURRENT.fetch_max(job.saturating_add(1), Ordering::Relaxed);
}

#[cfg(test)]
mod tests;
