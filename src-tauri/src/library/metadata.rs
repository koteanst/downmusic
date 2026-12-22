use crate::catalog::{network_error, Track};
use lofty::{
    config::WriteOptions,
    file::{FileType, TaggedFile, TaggedFileExt},
    id3::v2::{Id3v2Tag, Id3v2Version},
    ogg::tag::VorbisComments,
    picture::{Picture, PictureType},
    probe::Probe,
    tag::{Accessor, ItemKey, ItemValue, Tag, TagExt, TagItem, TagType},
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

fn read_audio(path: &Path) -> Result<TaggedFile, String> {
    Probe::open(path)
        .and_then(|probe| Ok(probe.guess_file_type()?))
        .and_then(|probe| probe.read())
        .map_err(|error| format!("Не удалось прочитать аудиофайл: {error}"))
}

fn audio(path: &Path, expected: FileType) -> Result<TaggedFile, String> {
    let file = read_audio(path)?;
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
    let source = track
        .source_url
        .clone()
        .unwrap_or_else(|| format!("https://www.jamendo.com/track/{}", track.id));
    if let Some(cover) = cover {
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(cover);
    }
    clean_comments(&mut tag);
    let options = write_options(&tag, file.primary_tag().is_none());
    let result = match tag_type {
        TagType::Id3v2 => {
            let mut native = Id3v2Tag::from(tag);
            add_id3_provenance(&mut native, "SOURCE", source);
            add_id3_provenance(&mut native, "LICENSE", track.license_ccurl.clone());
            native.save_to_path(path, options)
        }
        TagType::VorbisComments => {
            let mut native = VorbisComments::from(tag);
            for (key, value) in [("SOURCE", source), ("LICENSE", track.license_ccurl.clone())] {
                if !value.is_empty()
                    && !native
                        .items()
                        .any(|(k, v)| k.eq_ignore_ascii_case(key) && v == value)
                {
                    native.push(key.into(), value);
                }
            }
            native.save_to_path(path, options)
        }
        // The app only adds catalog metadata to MP3 and FLAC.
        _ => return Err("Не удалось сохранить атрибуцию загруженного файла.".into()),
    };
    result.map_err(tag_error)?;
    clean_other_tags(path, &file, Some(tag_type))
}

fn add_id3_provenance(tag: &mut Id3v2Tag, field: &str, value: String) {
    if value.is_empty() {
        return;
    }
    let value = match tag.get_user_text(field) {
        Some(existing) if existing.lines().any(|line| line == value) => return,
        Some(existing) if !existing.is_empty() => format!("{existing}\n{value}"),
        _ => value,
    };
    tag.insert_user_text(field.into(), value);
}

fn write_options(tag: &Tag, newly_created: bool) -> WriteOptions {
    let v23 = tag.tag_type() == TagType::Id3v2
        && (newly_created || Id3v2Tag::from(tag.clone()).original_version() == Id3v2Version::V3);
    WriteOptions::default().use_id3v23(v23)
}

fn tag_error(error: impl std::fmt::Display) -> String {
    format!("Не удалось записать теги: {error}")
}

fn clean_comments(tag: &mut Tag) -> bool {
    let can_move_rights = ItemKey::CopyrightMessage.map_key(tag.tag_type()).is_some();
    let mut notices = Vec::new();
    let mut changed = false;
    tag.retain(|item| {
        if item.key() != ItemKey::Comment {
            return true;
        }

        let description = item.description().to_ascii_lowercase();
        // These ID3 comments control playback rather than being user-facing notes.
        if matches!(description.as_str(), "itunsmpb" | "itunnorm" | "itunpgap") {
            return true;
        }
        let Some(text) = item.value().text().or_else(|| item.value().locator()) else {
            return true;
        };
        if rights_notice(&description) || rights_notice(text) {
            if !can_move_rights {
                return true;
            }
            notices.push(text.to_owned());
        }
        changed = true;
        false
    });
    for notice in notices {
        if !tag
            .get_strings(ItemKey::CopyrightMessage)
            .any(|s| s == notice)
        {
            tag.push(TagItem::new(
                ItemKey::CopyrightMessage,
                ItemValue::Text(notice),
            ));
        }
    }
    changed
}

fn rights_notice(text: &str) -> bool {
    let text = text.to_lowercase();
    [
        "copyright",
        "©",
        "℗",
        "(c)",
        "(p)",
        "rights reserved",
        "rights holder",
        "creative commons",
        "creativecommons.org",
        "cc-by",
        "cc by",
        "cc0",
        "public domain",
        "licen",
        "attribution",
        "credited to",
        "авторские права",
        "лиценз",
        "правообладател",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn clean_other_tags(path: &Path, file: &TaggedFile, skip: Option<TagType>) -> Result<(), String> {
    for original in file.tags() {
        let kind = original.tag_type();
        if Some(kind) == skip || !original.contains(ItemKey::Comment) {
            continue;
        }
        let mut tag = original.clone();
        if clean_comments(&mut tag) {
            if !file.file_type().tag_support(kind).is_writable() {
                return Err(
                    "Этот дополнительный формат тегов не поддерживает правку комментариев.".into(),
                );
            }
            tag.save_to_path(path, write_options(&tag, false))
                .map_err(tag_error)?;
        }
    }
    Ok(())
}

pub(super) fn clean_engine_audio(path: &Path, output: &Path) -> Result<(), String> {
    let Some(expected) = output.extension().and_then(FileType::from_ext) else {
        // Ancillary images, lyrics and other unknown formats stay byte-for-byte unchanged.
        return Ok(());
    };
    let file = read_audio(path)?;
    if file.file_type() != expected
        && !(expected == FileType::Vorbis
            && matches!(file.file_type(), FileType::Opus | FileType::Speex))
    {
        return Err("Формат файла от инструмента не соответствует расширению.".into());
    }
    clean_other_tags(path, &file, None)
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

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{fs, io::Write};
    use tempfile::NamedTempFile;

    const TONE_MP3: &str = include_str!("../../tests/fixtures/tone.mp3.b64");
    const TONE_FLAC: &str = include_str!("../../tests/fixtures/tone.flac.b64");
    const LICENSE: &str = "https://creativecommons.org/licenses/by/4.0/";
    const SOURCE: &str = "https://www.jamendo.com/track/1";
    const COPY_NOTICE: &str = "Copyright 2024 Test Artist";
    const PROMO: &str = "Download more at example.test";

    fn fixture(encoded: &str) -> (NamedTempFile, Vec<u8>) {
        let compact: String = encoded.lines().collect();
        let data = STANDARD.decode(compact).unwrap();
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(&data).unwrap();
        (file, data)
    }

    fn jamendo_track() -> Track {
        Track {
            id: "1".into(),
            name: "Synthetic Tone".into(),
            artist_name: "Test Artist".into(),
            license_ccurl: LICENSE.into(),
            ..Default::default()
        }
    }

    #[test]
    fn new_mp3_removes_comments_from_primary_and_legacy_tags() {
        let (file, original) = fixture(TONE_MP3);
        let mut primary = Tag::new(TagType::Id3v2);
        primary.set_comment(PROMO.into());
        primary.insert_text(ItemKey::CopyrightMessage, COPY_NOTICE.into());
        primary
            .save_to_path(file.path(), WriteOptions::default())
            .unwrap();
        let mut legacy = Tag::new(TagType::Id3v1);
        legacy.set_comment("Another comment".into());
        legacy.set_album("Legacy album".into());
        legacy
            .save_to_path(file.path(), WriteOptions::default())
            .unwrap();

        tag_audio(file.path(), FileType::Mpeg, &jamendo_track(), None).unwrap();

        let tagged = audio(file.path(), FileType::Mpeg).unwrap();
        assert!(tagged
            .tags()
            .iter()
            .all(|tag| !tag.contains(ItemKey::Comment)));
        let primary = tagged.primary_tag().unwrap();
        assert_eq!(
            primary.get_string(ItemKey::CopyrightMessage),
            Some(COPY_NOTICE)
        );
        assert_eq!(
            tagged.tag(TagType::Id3v1).unwrap().album().as_deref(),
            Some("Legacy album")
        );
        let native = Id3v2Tag::from(primary.clone());
        assert_eq!(native.get_user_text("SOURCE"), Some(SOURCE));
        assert_eq!(native.get_user_text("LICENSE"), Some(LICENSE));
        let result = fs::read(file.path()).unwrap();
        assert!(result.windows(original.len()).any(|part| part == original));
    }

    #[test]
    fn preserves_rights_notices_and_machine_playback_metadata() {
        let (file, _) = fixture(TONE_MP3);
        let mut original = Tag::new(TagType::Id3v2);
        original.set_comment("Creative Commons attribution: Test Artist".into());
        let mut technical = TagItem::new(ItemKey::Comment, ItemValue::Text("sample delay".into()));
        technical.set_description("iTunSMPB".into());
        original.push(technical);
        original
            .save_to_path(file.path(), WriteOptions::default())
            .unwrap();

        tag_audio(file.path(), FileType::Mpeg, &jamendo_track(), None).unwrap();

        let tagged = audio(file.path(), FileType::Mpeg).unwrap();
        let tag = tagged.primary_tag().unwrap();
        assert_eq!(
            tag.get_string(ItemKey::CopyrightMessage),
            Some("Creative Commons attribution: Test Artist")
        );
        let remaining: Vec<_> = tag
            .items()
            .filter(|item| item.key() == ItemKey::Comment)
            .collect();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].description(), "iTunSMPB");
        assert_eq!(remaining[0].value().text(), Some("sample delay"));
    }

    #[test]
    fn new_flac_uses_non_comment_fields_for_source_and_license() {
        let (file, _) = fixture(TONE_FLAC);
        let mut primary = VorbisComments::new();
        primary.set_comment(PROMO.into());
        primary.push("ISRC".into(), "USABC1234567".into());
        primary.push("LICENSE".into(), "Existing license notice".into());
        primary
            .save_to_path(file.path(), WriteOptions::default())
            .unwrap();

        tag_audio(file.path(), FileType::Flac, &jamendo_track(), None).unwrap();

        let tagged = audio(file.path(), FileType::Flac).unwrap();
        let native = VorbisComments::from(tagged.primary_tag().unwrap().clone());
        assert_eq!(native.comment(), None);
        assert!(native
            .items()
            .any(|(key, value)| key == "SOURCE" && value == SOURCE));
        assert!(native
            .items()
            .any(|(key, value)| key == "LICENSE" && value == LICENSE));
        assert!(native
            .items()
            .any(|(key, value)| key == "LICENSE" && value == "Existing license notice"));
        assert!(native
            .items()
            .any(|(key, value)| key == "ISRC" && value == "USABC1234567"));
    }
}
