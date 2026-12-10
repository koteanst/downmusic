use super::{io_error, SavedTrack};
use std::{io::Write, path::Path};
use tempfile::NamedTempFile;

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
