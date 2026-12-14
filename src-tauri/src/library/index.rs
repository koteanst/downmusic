use super::io_error;
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AudioFields {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: u32,
    pub bitrate: Option<u32>,
    pub sample_rate: Option<u32>,
    pub genre: String,
    pub year: Option<u16>,
    pub comment: String,
    pub bpm: Option<f64>,
    pub camelot: Option<String>,
    pub musical_key: Option<String>,
}

#[derive(Serialize)]
pub struct LocalTrack {
    pub path: String,
    pub folder: String,
    pub format: String,
    #[serde(flatten)]
    pub fields: AudioFields,
}

#[derive(Serialize)]
pub struct LibraryIndex {
    tracks: Vec<LocalTrack>,
    skipped: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    bpm: Option<f64>,
    camelot: Option<String>,
    musical_key: Option<String>,
}

pub(super) fn resolve(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    if !root.is_absolute()
        || !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("Недопустимый путь к треку.".into());
    }
    let root = root.canonicalize().map_err(io_error)?;
    let path = root.join(relative).canonicalize().map_err(io_error)?;
    if !path.starts_with(&root) || !path.is_file() || !is_audio(&path) {
        return Err("Аудиофайл находится за пределами выбранной папки или недоступен.".into());
    }
    Ok(path)
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "wav" | "flac" | "mp3" | "aif" | "aiff" | "m4a" | "aac" | "ogg"
            )
        })
}

fn read_track(root: &Path, path: &Path) -> Result<LocalTrack, String> {
    let relative = path.strip_prefix(root).map_err(|error| error.to_string())?;
    let file = Probe::open(path)
        .and_then(|probe| probe.read())
        .map_err(|error| error.to_string())?;
    let tag = file.primary_tag().or_else(|| file.first_tag());
    let key = tag
        .and_then(|tag| tag.get_string(ItemKey::InitialKey))
        .map(str::to_owned);
    let is_camelot = key.as_ref().is_some_and(|key| {
        key.as_bytes().split_last().is_some_and(|(last, prefix)| {
            matches!(last, b'A' | b'B')
                && std::str::from_utf8(prefix)
                    .ok()
                    .and_then(|value| value.parse::<u8>().ok())
                    .is_some_and(|value| (1..=12).contains(&value))
        })
    });
    let text = |value: Option<std::borrow::Cow<'_, str>>| {
        value.map(|item| item.into_owned()).unwrap_or_default()
    };
    Ok(LocalTrack {
        path: relative.to_string_lossy().replace('\\', "/"),
        folder: relative
            .parent()
            .unwrap_or(Path::new(""))
            .to_string_lossy()
            .replace('\\', "/"),
        format: path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_uppercase(),
        fields: AudioFields {
            title: tag
                .and_then(|tag| tag.title())
                .map(|value| value.into_owned())
                .unwrap_or_else(|| {
                    path.file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                }),
            artist: text(tag.and_then(|tag| tag.artist())),
            album: text(tag.and_then(|tag| tag.album())),
            genre: text(tag.and_then(|tag| tag.genre())),
            comment: text(tag.and_then(|tag| tag.comment())),
            year: tag.and_then(|tag| tag.date()).map(|date| date.year),
            bitrate: file.properties().audio_bitrate(),
            sample_rate: file.properties().sample_rate(),
            duration: file.properties().duration().as_secs().min(u32::MAX as u64) as u32,
            bpm: tag
                .and_then(|tag| {
                    tag.get_string(ItemKey::Bpm)
                        .or_else(|| tag.get_string(ItemKey::IntegerBpm))
                })
                .and_then(|value| value.parse::<f64>().ok())
                .filter(|value| value.is_finite() && *value > 0.0),
            camelot: key.clone().filter(|_| is_camelot),
            musical_key: key.filter(|_| !is_camelot),
        },
    })
}

#[tauri::command]
pub async fn browse_library(root: PathBuf) -> Result<LibraryIndex, String> {
    if !root.is_absolute() || !root.is_dir() {
        return Err("Выберите существующую папку библиотеки.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut tracks = Vec::new();
        let mut skipped = 0;
        for entry in walkdir::WalkDir::new(&root)
            .follow_links(false)
            .sort_by_file_name()
        {
            match entry {
                Ok(entry) if entry.file_type().is_file() && is_audio(entry.path()) => {
                    match read_track(&root, entry.path()) {
                        Ok(track) => tracks.push(track),
                        Err(_) => skipped += 1,
                    }
                }
                Ok(_) => {}
                Err(_) => skipped += 1,
            }
        }
        Ok(LibraryIndex { tracks, skipped })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn analyze_track(root: PathBuf, path: PathBuf) -> Result<Analysis, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&root, &path)?;
        let result = bpm_key::analyze_file(&path, &bpm_key::Config::default())
            .map_err(|error| format!("Не удалось проанализировать аудио: {error}"))?;
        Ok(Analysis {
            bpm: result
                .tempo
                .map(|tempo| (tempo.bpm as f64 * 10.0).round() / 10.0),
            camelot: result.key.as_ref().map(|key| key.key.camelot().to_string()),
            musical_key: result.key.map(|key| key.key.to_string()),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn collection_folder(root: PathBuf, name: String) -> Result<PathBuf, String> {
    if !root.is_absolute() || !root.is_dir() {
        return Err("Выберите папку загрузок.".into());
    }
    if name.trim().is_empty() {
        return Ok(root);
    }
    let path = root.join(super::filename_part(&name));
    let real_root = root.canonicalize().map_err(io_error)?;
    match std::fs::create_dir(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(io_error(error)),
    }
    let real_path = path.canonicalize().map_err(io_error)?;
    if !real_path.starts_with(real_root) || !real_path.is_dir() {
        return Err("Папка подборки недоступна.".into());
    }
    Ok(path)
}
