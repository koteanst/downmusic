use super::{io_error, SavedTrack};
use std::{io::Write, path::Path};
use tempfile::NamedTempFile;

pub fn export(directory: &Path, root: &Path, tracks: &[SavedTrack]) -> Result<String, String> {
    if !directory.is_absolute() || !directory.is_dir() || tracks.is_empty() {
        return Err("Сначала скачайте треки в выбранную папку.".into());
    }

    let directory = directory.canonicalize().map_err(io_error)?;
    let root = root.canonicalize().map_err(io_error)?;
    let collection = directory
        .strip_prefix(&root)
        .map_err(|_| "Папка подборки за пределами библиотеки.")?;
    let mut playlist = String::from("#EXTM3U\r\n");
    for track in tracks {
        let base = if track.library_relative {
            &root
        } else {
            &directory
        };
        let path = super::index::resolve(base, Path::new(&track.filename))?;
        let relative = if let Ok(local) = path.strip_prefix(&directory) {
            local.to_path_buf()
        } else {
            let mut relative = std::path::PathBuf::new();
            for _ in collection.components() {
                relative.push("..");
            }
            relative.join(
                path.strip_prefix(&root)
                    .map_err(|_| "Файл за пределами библиотеки.")?,
            )
        };
        let filename = relative
            .to_str()
            .ok_or("Недопустимое имя файла.")?
            .replace('\\', "/");
        if filename.contains(['\r', '\n', ':']) {
            return Err("Недопустимое имя файла.".into());
        }
        let title = track.title.replace(['\r', '\n'], " ");
        let artist = track.artist.replace(['\r', '\n'], " ");
        playlist.push_str(&format!(
            "#EXTINF:{},{artist} - {title}\r\n./{}\r\n",
            track.duration, filename
        ));
    }
    let mut temporary = NamedTempFile::new_in(&directory).map_err(io_error)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn orders_repeats_and_reuses_sibling_without_copy_or_escape() {
        let root = tempfile::tempdir().unwrap();
        let collection = root.path().join("set");
        let archive = root.path().join("archive");
        std::fs::create_dir(&collection).unwrap();
        std::fs::create_dir(&archive).unwrap();
        let audio = include_bytes!("../../tests/fixtures/signal.flac");
        std::fs::write(collection.join("new.flac"), audio).unwrap();
        std::fs::write(archive.join("old.flac"), audio).unwrap();
        let old = SavedTrack {
            filename: "archive/old.flac".into(),
            title: "Old".into(),
            artist: "Test".into(),
            duration: 2,
            format: "FLAC".into(),
            cover_warning: None,
            reused: true,
            library_relative: true,
        };
        let new = SavedTrack {
            filename: "new.flac".into(),
            library_relative: false,
            ..old.clone()
        };
        let path = export(&collection, root.path(), &[old.clone(), new, old.clone()]).unwrap();
        let body = std::fs::read_to_string(path).unwrap();
        let entries: Vec<_> = body.lines().filter(|l| !l.starts_with('#')).collect();
        assert_eq!(
            entries,
            [
                "./../archive/old.flac",
                "./new.flac",
                "./../archive/old.flac"
            ]
        );
        assert!(export(
            &collection,
            root.path(),
            &[SavedTrack {
                filename: "../escape.flac".into(),
                ..old
            }]
        )
        .is_err());
    }
}
