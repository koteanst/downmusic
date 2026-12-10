use crate::jamendo::{network_error, Catalog, Track};
use lofty::{
    config::WriteOptions,
    file::{FileType, TaggedFileExt},
    picture::{Picture, PictureType},
    probe::Probe,
    tag::{Accessor, ItemKey, Tag, TagExt},
};
use serde::{Deserialize, Serialize};
use std::{
    io::{Cursor, Write},
    path::Path,
};
use tempfile::NamedTempFile;
use tokio::io::AsyncWriteExt;

const MAX_AUDIO: u64 = 512 * 1024 * 1024;
const MAX_COVER: u64 = 8 * 1024 * 1024;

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
    let mut response = match response {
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
    let mut file = tokio::fs::File::from_std(partial.reopen().map_err(io_error)?);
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
    drop(file);

    let cover = match track.cover_url("600") {
        Some(url) => fetch_cover(catalog, url).await.ok(),
        None => None,
    };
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

async fn fetch_cover(catalog: &Catalog, url: reqwest::Url) -> Result<Picture, String> {
    let mut response = catalog
        .http
        .get(url)
        .send()
        .await
        .map_err(network_error)?
        .error_for_status()
        .map_err(network_error)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len() as u64 + chunk.len() as u64 > MAX_COVER {
            return Err("Обложка превышает лимит 8 МиБ.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) && !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Jamendo вернул обложку в формате, отличном от JPEG и PNG.".into());
    }
    let mut picture =
        Picture::from_reader(&mut Cursor::new(bytes)).map_err(|error| error.to_string())?;
    picture.set_pic_type(PictureType::CoverFront);
    Ok(picture)
}

fn audio(path: &Path, expected: FileType) -> Result<lofty::file::TaggedFile, String> {
    let file = Probe::open(path)
        .and_then(|probe| Ok(probe.guess_file_type()?))
        .and_then(|probe| probe.read())
        .map_err(|error| format!("Не удалось прочитать аудиофайл: {error}"))?;
    if file.file_type() != expected {
        return Err("Формат файла от Jamendo отличается от запрошенного.".into());
    }
    Ok(file)
}

fn tag_audio(
    path: &Path,
    expected: FileType,
    track: &Track,
    cover: Option<Picture>,
) -> Result<(), String> {
    let file = audio(path, expected)?;
    let tag_type = file.primary_tag_type();
    let mut tag = file
        .primary_tag()
        .cloned()
        .unwrap_or_else(|| Tag::new(tag_type));
    for (key, value) in [
        (ItemKey::TrackTitle, &track.name),
        (ItemKey::TrackArtist, &track.artist_name),
        (ItemKey::AlbumTitle, &track.album_name),
        (ItemKey::AlbumArtist, &track.artist_name),
    ] {
        if !value.trim().is_empty() {
            tag.insert_text(key, value.clone());
        }
    }
    if let Ok(date) = track.releasedate.parse() {
        tag.set_date(date);
    }
    if track.position > 0 {
        tag.set_track(track.position);
    }
    if let Some(info) = &track.musicinfo {
        if !info.tags.genres.is_empty() {
            tag.set_genre(info.tags.genres.join(" / "));
        }
    }
    let mut source = format!("https://www.jamendo.com/track/{}", track.id);
    if !track.license_ccurl.is_empty() {
        source.push_str(" | ");
        source.push_str(&track.license_ccurl);
    }
    if let Some(existing) = tag.comment().filter(|comment| !comment.trim().is_empty()) {
        source = format!("{existing} | {source}");
    }
    tag.set_comment(source);
    if let Some(cover) = cover {
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(cover);
    }
    tag.save_to_path(path, WriteOptions::default().use_id3v23(true))
        .map_err(|error| format!("Не удалось записать теги: {error}"))
}

fn verify_file(path: &Path, expected: FileType, track: &Track) -> Result<Option<String>, String> {
    let file = audio(path, expected)?;
    let tag = file.primary_tag().ok_or("В файле отсутствуют теги.")?;
    if (!track.name.is_empty() && tag.title().as_deref() != Some(track.name.as_str()))
        || (!track.artist_name.is_empty()
            && tag.artist().as_deref() != Some(track.artist_name.as_str()))
    {
        return Err("Не удалось подтвердить название и исполнителя после записи тегов.".into());
    }
    Ok(tag
        .pictures()
        .is_empty()
        .then(|| "Готово без обложки".into()))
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

pub fn export(directory: &Path, tracks: &[SavedTrack]) -> Result<String, String> {
    if !directory.is_absolute() || !directory.is_dir() || tracks.is_empty() {
        return Err("Сначала скачайте треки в выбранную папку.".into());
    }

    let mut playlist = String::from("#EXTM3U\r\n");
    for track in tracks {
        if track.filename.contains(['/', '\\', ':', '\r', '\n'])
            || !directory.join(&track.filename).is_file()
        {
            return Err(format!(
                "В папке загрузок отсутствует файл «{}».",
                track.filename
            ));
        }
        let title = track.title.replace(['\r', '\n'], " ");
        let artist = track.artist.replace(['\r', '\n'], " ");
        playlist.push_str(&format!(
            "#EXTINF:{},{artist} - {title}\r\n./{}\r\n",
            track.duration, track.filename
        ));
    }
    let mut temporary = NamedTempFile::new_in(directory).map_err(io_error)?;
    temporary.write_all(playlist.as_bytes()).map_err(io_error)?;
    temporary.as_file().sync_all().map_err(io_error)?;
    for index in 1..=999 {
        let name = if index == 1 {
            "Downmusic.m3u8".into()
        } else {
            format!("Downmusic ({index}).m3u8")
        };
        let path = directory.join(name);
        match temporary.persist_noclobber(&path) {
            Ok(_) => return Ok(path.to_string_lossy().into_owned()),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temporary = error.file
            }
            Err(error) => return Err(io_error(error.error)),
        }
    }
    Err("Папка уже содержит 999 плейлистов Downmusic.".into())
}

fn io_error(error: std::io::Error) -> String {
    format!("Ошибка доступа к файлу: {error}")
}
