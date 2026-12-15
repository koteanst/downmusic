use super::index::resolve;
use lofty::{file::TaggedFileExt, picture::PictureType, probe::Probe};
use std::path::PathBuf;
use tauri::ipc::Response;

fn supported(bytes: &[u8]) -> bool {
    bytes.len() <= 8 * 1024 * 1024
        && (bytes.starts_with(&[0xff, 0xd8, 0xff])
            || bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")))
}

#[tauri::command]
pub async fn track_artwork(root: PathBuf, path: PathBuf) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let absolute = resolve(&root, &path)?;
        let file = Probe::open(absolute)
            .and_then(|p| p.read())
            .map_err(|_| "Не удалось прочитать теги.")?;
        let image = file
            .tags()
            .iter()
            .flat_map(|tag| tag.pictures())
            .filter(|p| supported(p.data()))
            .min_by_key(|p| p.pic_type() != PictureType::CoverFront);
        Ok(Response::new(
            image.map(|p| p.data().to_vec()).unwrap_or_default(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_artwork_formats_and_size() {
        assert!(supported(b"\x89PNG\r\n\x1a\n"));
        assert!(supported(b"\xff\xd8\xff"));
        assert!(!supported(b"<svg/>"));
        let mut large = vec![0xff; 8 * 1024 * 1024 + 1];
        large[1] = 0xd8;
        assert!(!supported(&large));
    }
}
