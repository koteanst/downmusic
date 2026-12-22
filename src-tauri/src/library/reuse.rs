#[cfg(test)]
mod tests {
    use super::*;
    const TONE: &[u8] = include_bytes!("../../tests/fixtures/signal.flac");
    fn row(id: &str) -> Request {
        Request {
            source: format!("https://open.spotify.com/track/{id:0>22}"),
            title: "Signal".into(),
            artist: "Local fixture".into(),
            album: "Studio".into(),
            duration: 2,
        }
    }
    #[test]
    fn repeat_keeps_order_and_a_different_source_never_borrows_a_version() {
        let temp = tempfile::tempdir().unwrap();
        let sub = temp.path().join("archive");
        std::fs::create_dir(&sub).unwrap();
        std::fs::write(sub.join("renamed.flac"), TONE).unwrap();
        let exact = row("1");
        let matches = find(temp.path(), &[exact.clone(), row("2"), exact], false).unwrap();
        assert_eq!(
            matches[0].as_ref().unwrap().filename,
            "archive/renamed.flac"
        );
        assert!(matches[1].is_none());
        assert_eq!(
            matches[2].as_ref().unwrap().filename,
            "archive/renamed.flac"
        );
    }
    #[test]
    fn reuses_an_mp3_with_a_dedicated_source_and_rejects_truncation() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("renamed.mp3");
        let tone = include_bytes!("../../tests/fixtures/xing.mp3");
        std::fs::write(&path, tone).unwrap();
        assert!(find(temp.path(), &[row("1"), row("2")], false).unwrap()[0].is_some());
        std::fs::write(path, &tone[..tone.len() - 512]).unwrap();
        assert!(find(temp.path(), &[row("1")], false).unwrap()[0].is_none());
    }
    #[test]
    fn metadata_only_requires_a_unique_version_and_positive_duration() {
        let temp = tempfile::tempdir().unwrap();
        let mut bytes = TONE.to_vec();
        let at = bytes.windows(8).position(|s| s == b"https://").unwrap();
        bytes[at] = b'X'; // Keep a valid tag but remove the known catalogue identity.
        std::fs::write(temp.path().join("signal.flac"), &bytes).unwrap();
        let track = row("2");
        assert!(find(temp.path(), std::slice::from_ref(&track), false).unwrap()[0].is_some());
        for other in [
            Request {
                album: "Live".into(),
                ..track.clone()
            },
            Request {
                artist: "Other".into(),
                ..track.clone()
            },
            Request {
                duration: 0,
                ..track.clone()
            },
            Request {
                duration: 15,
                ..track.clone()
            },
        ] {
            assert!(find(temp.path(), &[other], false).unwrap()[0].is_none());
        }
        let ambiguous = find(temp.path(), &[row("1"), row("2")], false).unwrap();
        assert!(ambiguous.iter().all(Option::is_none));
        std::fs::write(temp.path().join("second.flac"), bytes).unwrap();
        assert!(find(temp.path(), &[track], false).unwrap()[0].is_none());
    }
    #[cfg(unix)]
    #[test]
    fn ignores_files_linked_from_outside_and_disguised_formats() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let real = outside.path().join("real.flac");
        std::fs::write(&real, TONE).unwrap();
        std::os::unix::fs::symlink(&real, root.path().join("link.flac")).unwrap();
        std::fs::write(root.path().join("wrong.mp3"), TONE).unwrap();
        assert!(find(root.path(), &[row("1")], false).unwrap()[0].is_none());
    }
    #[test]
    fn requires_catalogue_duration_and_complete_frames_for_unindexed_mp3() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("signal.mp3");
        let tone = include_bytes!("../../tests/fixtures/cbr.mp3");
        std::fs::write(&path, tone).unwrap();
        let found = find(temp.path(), &[row("1")], false).unwrap();
        assert!(found[0].as_ref().is_some_and(|f| f.cover_warning.is_some()));
        assert!(find(
            temp.path(),
            &[Request {
                duration: 0,
                ..row("1")
            }],
            false
        )
        .unwrap()[0]
            .is_none());
        for len in [tone.len() - 1, tone.len() / 3] {
            std::fs::write(&path, &tone[..len]).unwrap();
            assert!(find(temp.path(), &[row("1")], false).unwrap()[0].is_none());
        }
    }
    #[test]
    fn never_reuses_a_partial_then_recovers_when_replaced() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("signal.flac");
        std::fs::write(&path, &TONE[..TONE.len() - 200]).unwrap();
        assert!(find(temp.path(), &[row("1")], false).unwrap()[0].is_none());
        std::fs::write(path, TONE).unwrap();
        assert!(find(temp.path(), &[row("1")], false).unwrap()[0].is_some());
    }
}

use lofty::{
    file::{AudioFile, FileType, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    path::{Path, PathBuf},
};
use symphonia::core::{
    codecs::audio::AudioDecoderOptions,
    formats::{probe::Hint, TrackType},
    io::{MediaSource, MediaSourceStream, ReadOnlySource},
};

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Request {
    pub source: String,
    pub artist: String,
    pub title: String,
    pub album: String,
    pub duration: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Existing {
    pub filename: String,
    pub artist: String,
    pub title: String,
    pub duration: u32,
    pub format: String,
    pub reused: bool,
    pub cover_warning: Option<String>,
}

struct Candidate {
    file: Existing,
    path: PathBuf,
    album: String,
    sources: Vec<String>,
}

fn normalized(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
fn known(s: &str) -> bool {
    s.strip_prefix("https://open.spotify.com/track/")
        .is_some_and(|id| id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric()))
        || s.strip_prefix("https://www.jamendo.com/track/")
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
}

fn inspect(root: &Path, path: &Path, flac_only: bool) -> Option<Candidate> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if (flac_only && ext != "flac")
        || !matches!(
            ext.as_str(),
            "mp3" | "flac" | "wav" | "aif" | "aiff" | "m4a" | "ogg"
        )
    {
        return None;
    }
    let file = Probe::open(path)
        .ok()?
        .options(lofty::config::ParseOptions::new().read_cover_art(false))
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    if !matches!(
        (ext.as_str(), file.file_type()),
        ("flac", FileType::Flac)
            | ("mp3", FileType::Mpeg)
            | ("m4a", FileType::Mp4)
            | ("wav", FileType::Wav)
            | ("aif" | "aiff", FileType::Aiff)
            | ("ogg", FileType::Vorbis)
    ) {
        return None;
    }
    let tag = file.primary_tag().or_else(|| file.first_tag())?;
    let artist = tag.artist()?.to_string();
    let title = tag.title()?.to_string();
    if artist.trim().is_empty() || title.trim().is_empty() {
        return None;
    }
    let comments = format!(
        "{} | {}",
        tag.comment().unwrap_or_default(),
        tag.get_string(ItemKey::Description).unwrap_or_default()
    );
    let native = match tag.tag_type() {
        lofty::tag::TagType::Id3v2 => lofty::id3::v2::Id3v2Tag::from(tag.clone())
            .get_user_text("SOURCE")
            .map(str::to_owned)
            .unwrap_or_default(),
        lofty::tag::TagType::VorbisComments => lofty::ogg::tag::VorbisComments::from(tag.clone())
            .items()
            .filter(|(k, _)| k.eq_ignore_ascii_case("SOURCE"))
            .map(|(_, v)| v)
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    let sources = comments
        .lines()
        .chain(native.lines())
        .flat_map(|line| line.split('|'))
        .map(str::trim)
        .filter(|s| known(s))
        .map(str::to_owned)
        .collect();
    Some(Candidate {
        file: Existing {
            filename: path.strip_prefix(root).ok()?.to_str()?.replace('\\', "/"),
            artist,
            title,
            duration: file.properties().duration().as_secs().try_into().ok()?,
            format: ext.to_ascii_uppercase(),
            reused: true,
            cover_warning: None,
        },
        path: path.into(),
        album: normalized(&tag.album().unwrap_or_default()),
        sources,
    })
}

// A valid tag block or FLAC/MP3 magic is not evidence that the audio payload is complete.
const BY_DURATION: &str =
    "MP3 без счётчика кадров: проверены все кадры, источник и длительность с точностью до секунды.";
// Count only known ID3v2 (at the head) and ID3v1 (at the tail) as non-audio.
// Refuse unrecognised padding, damaged frames or arbitrary trailing bytes.
fn payload_length(path: &Path) -> Option<u64> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let mut head = [0; 10];
    f.read_exact(&mut head).ok()?;
    let start = if head.starts_with(b"ID3") {
        if head[6..10].iter().any(|b| b & 128 != 0) {
            return None;
        }
        10 + head[6..10]
            .iter()
            .fold(0u64, |sum, b| (sum << 7) + u64::from(*b))
            + if head[3] == 4 && head[5] & 16 != 0 {
                10
            } else {
                0
            }
    } else {
        0
    };
    let tail = if len >= 128 {
        f.seek(SeekFrom::End(-128)).ok()?;
        let mut id = [0; 3];
        f.read_exact(&mut id).ok()?;
        if &id == b"TAG" {
            128
        } else {
            0
        }
    } else {
        0
    };
    len.checked_sub(start + tail)
}
// Some(false) = declared count, Some(true) = exact ID + catalogue duration fallback.
fn complete(path: &Path, catalogue_seconds: Option<u32>) -> Option<bool> {
    let file = File::open(path).ok()?;
    // The MP3 reader estimates stream length from the current file size if it can
    // seek. That estimate also "matches" a truncated CBR file. Only accept
    // an independently declared count (e.g. Xing/Info/VBRI) for MP3.
    let src: Box<dyn MediaSource> = if path.extension()?.eq_ignore_ascii_case("mp3") {
        Box::new(ReadOnlySource::new(file))
    } else {
        Box::new(file)
    };
    let media = MediaSourceStream::new(src, Default::default());
    let mut format = symphonia::default::get_probe()
        .probe(&Hint::new(), media, Default::default(), Default::default())
        .ok()?;
    let track = format.default_track(TrackType::Audio)?;
    let (id, expected) = (track.id, track.num_frames.filter(|n| *n > 0));
    if expected.is_none()
        && (catalogue_seconds.is_none() || !path.extension()?.eq_ignore_ascii_case("mp3"))
    {
        return None;
    }
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(
            track.codec_params.as_ref()?.audio()?,
            &AudioDecoderOptions::default().verify(true),
        )
        .ok()?;
    let mut decoded = 0u64;
    let mut encoded = 0u64;
    let mut rate = None;
    while let Some(packet) = format.next_packet().ok()? {
        if packet.track_id == id {
            encoded = encoded.checked_add(packet.data.len() as u64)?;
            let audio = decoder.decode(&packet).ok()?;
            if rate
                .replace(audio.spec().rate())
                .is_some_and(|r| r != audio.spec().rate())
            {
                return None;
            }
            decoded = decoded.checked_add(audio.frames() as u64)?;
        }
    }
    if decoder.finalize().verify_ok == Some(false) || decoded == 0 {
        return None;
    }
    if let Some(expected) = expected {
        return (decoded == expected).then_some(false);
    }
    let hz = u64::from(rate?.max(1));
    let target = u64::from(catalogue_seconds?) * hz;
    // Source durations are whole seconds. A sub-second, frame-aligned edit
    // cannot be disproved, so callers show a distinct verification note.
    (encoded == payload_length(path)? && decoded.abs_diff(target) * 4 <= hz * 3).then_some(true)
}

pub fn find(
    root: &Path,
    rows: &[Request],
    flac_only: bool,
) -> Result<Vec<Option<Existing>>, String> {
    if !root.is_absolute() || !root.is_dir() {
        return Err("Выберите папку библиотеки.".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    let mut ids = HashMap::<String, Vec<usize>>::new();
    let mut tags = HashMap::<(String, String), Vec<usize>>::new();
    for entry in walkdir::WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let Some(c) = inspect(&root, entry.path(), flac_only) else {
            continue;
        };
        let index = candidates.len();
        if c.sources.is_empty() {
            tags.entry((normalized(&c.file.artist), normalized(&c.file.title)))
                .or_default()
                .push(index);
        } else if c.sources.iter().all(|s| s == &c.sources[0]) {
            ids.entry(c.sources[0].clone()).or_default().push(index);
        }
        candidates.push(c);
    }
    let mut claims = HashMap::<usize, HashSet<&str>>::new();
    let selections: Vec<_> = rows
        .iter()
        .map(|r| {
            if !known(&r.source) {
                return None;
            }
            let matches_time = |c: &Candidate| {
                c.file.duration > 0
                    && (r.duration == 0 || c.file.duration.abs_diff(r.duration) <= 1)
            };
            let hit = if let Some(exact) = ids.get(&r.source) {
                (exact.len() == 1 && matches_time(&candidates[exact[0]])).then(|| exact[0])
            } else {
                if r.duration == 0 || r.title.trim().is_empty() || r.artist.trim().is_empty() {
                    return None;
                }
                let album = normalized(&r.album);
                let mut possible = tags
                    .get(&(normalized(&r.artist), normalized(&r.title)))?
                    .iter()
                    .copied()
                    .filter(|i| {
                        let c = &candidates[*i];
                        matches_time(c) && (album.is_empty() || album == c.album)
                    });
                let first = possible.next()?;
                possible.next().is_none().then_some(first)
            }?;
            claims.entry(hit).or_default().insert(&r.source);
            Some(hit)
        })
        .collect();
    let mut verified = HashMap::new();
    Ok(selections
        .into_iter()
        .zip(rows)
        .map(|(i, r)| {
            let i = i?;
            let c = &candidates[i];
            if claims[&i].len() != 1 {
                return None;
            }
            let seconds =
                (r.duration > 0 && c.sources.iter().any(|s| s == &r.source)).then_some(r.duration);
            let by_duration = (*verified.entry((i, seconds)).or_insert_with(|| {
                let p = c.path.canonicalize().ok()?;
                if !p.starts_with(&root) {
                    return None;
                }
                complete(&p, seconds)
            }))?;
            let mut file = c.file.clone();
            if by_duration {
                file.cover_warning = Some(BY_DURATION.into());
            }
            Some(file)
        })
        .collect())
}

pub fn verify_existing(path: &Path, request: &Request) -> bool {
    if path
        .symlink_metadata()
        .map_or(true, |m| !m.file_type().is_file())
    {
        return false;
    }
    let Some(c) = path.parent().and_then(|p| inspect(p, path, false)) else {
        return false;
    };
    normalized(&request.artist) == normalized(&c.file.artist)
        && normalized(&request.title) == normalized(&c.file.title)
        && c.file.duration > 0
        && request.duration > 0
        && c.file.duration.abs_diff(request.duration) <= 1
        && !c.sources.is_empty()
        && c.sources.iter().all(|s| s == &request.source)
        && complete(path, None).is_some()
}
