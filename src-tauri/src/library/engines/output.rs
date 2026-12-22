use super::super::metadata::clean_engine_audio;
use std::{
    fs,
    io::{self, Write},
    path::{Component, Path, PathBuf},
};
use tempfile::NamedTempFile;

pub(super) fn publish(
    staging: &Path,
    library: &Path,
    playlist: Option<&Path>,
) -> Result<(), String> {
    let library = library.canonicalize().map_err(output_error)?;
    let mut first_error = None;
    for entry in walkdir::WalkDir::new(staging)
        .follow_root_links(false)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| entry.depth() == 0 || !is_reparse_point(entry.path()))
    {
        let result = (|| {
            let entry = entry.map_err(output_error)?;
            if entry.file_type().is_file() {
                let relative = entry.path().strip_prefix(staging).map_err(output_error)?;
                if Some(relative) != playlist {
                    publish_file(entry.path(), &library, relative, None)?;
                }
            }
            Ok(())
        })();
        if let Err(error) = result {
            first_error.get_or_insert(error);
        }
    }
    if let Some(error) = first_error {
        return Err(error);
    }

    if let Some(relative) = playlist {
        let path = staging.join(relative);
        if path.is_file() && !is_reparse_point(&path) {
            publish_file(&path, &library, relative, Some(staging))?;
        }
    }
    Ok(())
}

fn publish_file(
    source: &Path,
    library: &Path,
    relative: &Path,
    playlist_root: Option<&Path>,
) -> Result<(), String> {
    let directory = destination_dir(library, relative)?;
    let destination = library.join(relative);
    // Keep an existing file exactly as it is, including when a competing job wins the rename.
    if fs::symlink_metadata(&destination).is_ok() {
        return Ok(());
    }

    // Work on an app-owned copy, not the engine's inode (which could be hard-linked).
    let mut temporary = NamedTempFile::new_in(&directory).map_err(output_error)?;
    if let Some(root) = playlist_root {
        let playlist = fs::read_to_string(source).map_err(output_error)?;
        temporary
            .write_all(rebase_playlist(&playlist, root).as_bytes())
            .map_err(output_error)?;
    } else {
        io::copy(
            &mut fs::File::open(source).map_err(output_error)?,
            temporary.as_file_mut(),
        )
        .map_err(output_error)?;
        clean_engine_audio(temporary.path(), source)?;
    }
    temporary.as_file().sync_all().map_err(output_error)?;
    match temporary.persist_noclobber(destination) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(output_error(error.error)),
    }
}

fn destination_dir(library: &Path, relative: &Path) -> Result<PathBuf, String> {
    let mut directory = library.to_owned();
    for component in relative
        .parent()
        .ok_or("Недопустимый путь результата.")?
        .components()
    {
        let Component::Normal(name) = component else {
            return Err("Недопустимый путь результата.".into());
        };
        directory.push(name);
        match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                if !directory.is_dir() || is_reparse_point(&directory) {
                    return Err("Подпапка результата не является обычной папкой.".into());
                }
            }
            Err(error) => return Err(output_error(error)),
        }
    }
    Ok(directory)
}

fn is_reparse_point(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
            return metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
        }
        #[cfg(not(windows))]
        metadata.is_symlink()
    })
}

fn rebase_playlist(playlist: &str, staging: &Path) -> String {
    playlist
        .split_inclusive('\n')
        .map(|line| {
            let name = line.trim_end_matches(['\r', '\n']);
            if name.starts_with('#') {
                return line.to_owned();
            }
            if let Ok(relative) = Path::new(name).strip_prefix(staging) {
                if relative
                    .components()
                    .all(|component| matches!(component, Component::Normal(_)))
                {
                    return format!("{}{}", relative.display(), &line[name.len()..]);
                }
            }
            line.to_owned()
        })
        .collect()
}

fn output_error(error: impl std::fmt::Display) -> String {
    format!("Не удалось сохранить результат загрузки: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use lofty::{
        config::WriteOptions,
        file::TaggedFileExt,
        mp4::{Atom, AtomData, AtomIdent, Ilst},
        picture::{MimeType, Picture, PictureType},
        probe::Probe,
        tag::{Accessor, ItemKey, Tag, TagExt, TagType},
    };
    use std::fs;

    const TONE_M4A: &str = include_str!("../../../tests/fixtures/tone.m4a.b64");

    fn custom_atom() -> AtomIdent<'static> {
        AtomIdent::Freeform {
            mean: "org.downmusic.test".into(),
            name: "unmapped field".into(),
        }
    }

    fn cover_bytes() -> Vec<u8> {
        STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOOQAAAAASUVORK5CYII=").unwrap()
    }

    fn m4a(path: &Path, title: &str) -> Vec<u8> {
        let compact: String = TONE_M4A.lines().collect();
        fs::write(path, STANDARD.decode(compact).unwrap()).unwrap();
        let mut tag = Tag::new(TagType::Mp4Ilst);
        tag.set_title(title.into());
        tag.set_comment("Download from example.test".into());
        tag.insert_text(ItemKey::License, "Attribution license".into());
        tag.push_picture(
            Picture::unchecked(cover_bytes())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Png)
                .build(),
        );
        let mut native = Ilst::from(tag);
        native.insert(Atom::new(custom_atom(), AtomData::UTF8("keep me".into())));
        native.save_to_path(path, WriteOptions::default()).unwrap();
        fs::read(path).unwrap()
    }

    fn media_data(data: &[u8]) -> &[u8] {
        let mut offset = 0;
        while offset < data.len() {
            let size = u32::from_be_bytes(data[offset..offset + 4].try_into().unwrap()) as usize;
            assert!(size >= 8);
            if &data[offset + 4..offset + 8] == b"mdat" {
                return &data[offset + 8..offset + size];
            }
            offset += size;
        }
        panic!("no media-data atom");
    }

    #[test]
    fn cleans_only_new_engine_audio_and_keeps_paths_and_sidecars() {
        let staging = tempfile::tempdir().unwrap();
        let library = tempfile::tempdir().unwrap();
        let stage_album = staging.path().join("Album");
        let target_album = library.path().join("Album");
        fs::create_dir(&stage_album).unwrap();
        fs::create_dir(&target_album).unwrap();
        let staged = m4a(&stage_album.join("New.m4a"), "New title");
        m4a(&stage_album.join("Existing.m4a"), "Replacement");
        let existing = m4a(&target_album.join("Existing.m4a"), "Original");
        fs::write(stage_album.join("license.txt"), "Read and retain this").unwrap();
        let playlist = Path::new("Export.m3u8");
        fs::write(
            staging.path().join(playlist),
            format!("#EXTM3U\r\n{}\r\n", stage_album.join("New.m4a").display()),
        )
        .unwrap();

        publish(staging.path(), library.path(), Some(playlist)).unwrap();

        let path = target_album.join("New.m4a");
        let clean = fs::read(&path).unwrap();
        let audio = Probe::open(path).unwrap().read().unwrap();
        let tag = audio.primary_tag().unwrap();
        assert_eq!(tag.comment(), None);
        assert_eq!(tag.title().as_deref(), Some("New title"));
        assert_eq!(
            tag.get_string(ItemKey::License),
            Some("Attribution license")
        );
        assert_eq!(tag.pictures()[0].data(), cover_bytes());
        let native = Ilst::from(tag.clone());
        assert_eq!(
            native
                .get(&custom_atom())
                .and_then(|atom| atom.data().next()),
            Some(&AtomData::UTF8("keep me".into()))
        );
        assert_eq!(media_data(&clean), media_data(&staged));
        assert_eq!(
            fs::read(target_album.join("Existing.m4a")).unwrap(),
            existing
        );
        assert_eq!(
            fs::read(target_album.join("license.txt")).unwrap(),
            b"Read and retain this"
        );
        assert_eq!(
            fs::read_to_string(library.path().join(playlist)).unwrap(),
            format!(
                "#EXTM3U\r\n{}\r\n",
                Path::new("Album").join("New.m4a").display()
            )
        );
    }

    #[cfg(unix)]
    #[test]
    fn never_publishes_through_a_library_symlink() {
        use std::os::unix::fs::symlink;

        let staging = tempfile::tempdir().unwrap();
        let library = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let stage_album = staging.path().join("Album");
        fs::create_dir(&stage_album).unwrap();
        m4a(&stage_album.join("New.m4a"), "New title");
        symlink(outside.path(), library.path().join("Album")).unwrap();

        assert!(publish(staging.path(), library.path(), None).is_err());
        assert!(!outside.path().join("New.m4a").exists());
    }
}
