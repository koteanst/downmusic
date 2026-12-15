use crate::catalog::{network_error, Track};
use lofty::{
    config::WriteOptions,
    file::{FileType, TaggedFileExt},
    picture::{Picture, PictureType},
    probe::Probe,
    tag::{Accessor, ItemKey, Tag, TagExt},
};
use std::{io::Cursor, path::Path};

const MAX_COVER: u64 = 8 * 1024 * 1024;

pub(super) async fn fetch_cover(
    http: &reqwest::Client,
    url: reqwest::Url,
) -> Result<Picture, String> {
    let mut response = http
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
        return Err("Источник вернул обложку в формате, отличном от JPEG и PNG.".into());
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
        return Err("Формат файла от сервиса отличается от запрошенного.".into());
    }
    Ok(file)
}

pub(super) fn has_front_cover(path: &Path) -> bool {
    audio(path, FileType::Mpeg).is_ok_and(|file| {
        file.primary_tag().is_some_and(|tag| {
            tag.pictures().iter().any(|picture| {
                let bytes = picture.data();
                picture.pic_type() == PictureType::CoverFront
                    && (bytes.starts_with(&[0xff, 0xd8, 0xff])
                        || bytes.starts_with(b"\x89PNG\r\n\x1a\n"))
            })
        })
    })
}

pub(super) fn tag_audio(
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
    let mut source = track
        .source_url
        .clone()
        .unwrap_or_else(|| format!("https://www.jamendo.com/track/{}", track.id));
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

pub(super) fn verify_file(
    path: &Path,
    expected: FileType,
    track: &Track,
) -> Result<Option<String>, String> {
    let file = audio(path, expected)?;
    if track.source_url.is_some() && track.duration > 0 {
        use lofty::file::AudioFile;
        if file
            .properties()
            .duration()
            .as_secs()
            .abs_diff(track.duration as u64)
            > 10
        {
            return Err("Длительность MP3 отличается от указанной более чем на 10 секунд.".into());
        }
    }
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
