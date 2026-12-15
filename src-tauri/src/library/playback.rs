use super::index::resolve;
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    http::{Request, Response},
    State,
};

const CHUNK: u64 = 1024 * 1024;
type Stream = Arc<Mutex<(File, &'static str)>>;

#[derive(Default)]
pub struct Playback(Mutex<HashMap<String, Stream>>);

#[tauri::command]
pub async fn open_audio(
    state: State<'_, Playback>,
    root: PathBuf,
    path: PathBuf,
) -> Result<String, String> {
    let file = tauri::async_runtime::spawn_blocking(move || {
        let absolute = resolve(&root, &path)?;
        let mime = match absolute
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "mp3" => "audio/mpeg",
            "flac" => "audio/flac",
            "wav" => "audio/wav",
            "m4a" => "audio/mp4",
            "aac" => "audio/aac",
            "ogg" => "audio/ogg",
            "aiff" | "aif" => "audio/aiff",
            _ => return Err("Неизвестный формат.".to_owned()),
        };
        File::open(absolute)
            .map(|file| (file, mime))
            .map_err(|_| "Не удалось открыть аудиофайл.".to_owned())
    })
    .await
    .map_err(|_| "Ошибка чтения.")??;
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|_| "Ошибка запуска плеера.")?;
    let token = format!("{:032x}", u128::from_le_bytes(random));
    let mut streams = state.0.lock().map_err(|_| "Плеер занят.")?;
    if streams.len() >= 8 {
        return Err("Слишком много открытых треков.".into());
    }
    streams.insert(token.clone(), Arc::new(Mutex::new(file)));
    Ok(token)
}

#[tauri::command]
pub fn close_audio(state: State<'_, Playback>, token: String) {
    if let Ok(mut streams) = state.0.lock() {
        streams.remove(&token);
    }
}

fn range(header: Option<&str>, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let Some(header) = header else {
        return Some((0, last.min(CHUNK - 1)));
    };
    let (a, b) = header.strip_prefix("bytes=")?.split_once('-')?;
    if a.is_empty() {
        let n = b.parse::<u64>().ok()?.min(CHUNK);
        return (n > 0).then_some((size.saturating_sub(n), last));
    }
    let start = a.parse::<u64>().ok()?;
    let end = if b.is_empty() {
        last
    } else {
        b.parse::<u64>().ok()?.min(last)
    };
    (start <= end).then_some((start, end.min(start.saturating_add(CHUNK - 1))))
}

fn empty(status: u16) -> Response<Vec<u8>> {
    Response::builder().status(status).body(Vec::new()).unwrap()
}
fn serve(stream: Stream, req: Request<Vec<u8>>) -> std::io::Result<Response<Vec<u8>>> {
    let mut guard = stream
        .lock()
        .map_err(|_| std::io::Error::other("stream busy"))?;
    let (file, mime) = &mut *guard;
    let size = file.metadata()?.len();
    let header = req.headers().get("range").and_then(|v| v.to_str().ok());
    let Some((start, end)) = range(header, size) else {
        return Ok(Response::builder()
            .status(416)
            .header("Content-Range", format!("bytes */{size}"))
            .body(vec![])
            .unwrap());
    };
    let mut response = Response::builder()
        .header("Content-Type", *mime)
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store");
    if req.method() == "HEAD" {
        return Ok(response
            .header("Content-Length", size)
            .body(vec![])
            .unwrap());
    }
    if header.is_some() || end + 1 < size {
        response = response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{size}"));
    }
    let mut bytes = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut bytes)?;
    Ok(response
        .header("Content-Length", bytes.len())
        .body(bytes)
        .unwrap())
}

impl Playback {
    pub fn respond(&self, req: Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
        if req.method() != "GET" && req.method() != "HEAD" {
            responder.respond(empty(405));
            return;
        }
        let token = req.uri().path().trim_start_matches('/');
        let stream = self.0.lock().ok().and_then(|s| s.get(token).cloned());
        tauri::async_runtime::spawn_blocking(move || {
            responder.respond(match stream {
                Some(s) => serve(s, req).unwrap_or_else(|_| empty(500)),
                None => empty(404),
            })
        });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_ranges() {
        assert_eq!(range(Some("bytes=0-"), CHUNK * 4), Some((0, CHUNK - 1)));
        assert_eq!(range(Some("bytes=15-99"), 20), Some((15, 19)));
        assert_eq!(range(Some("bytes=-3"), 20), Some((17, 19)));
        for h in ["bytes=20-", "bytes=4-1", "bytes=1-2,4-5", "bytes=-0"] {
            assert_eq!(range(Some(h), 20), None)
        }
        assert_eq!(range(None, 0), None);
    }
    #[test]
    fn seek_reads_selected_bytes() {
        use std::io::Write;
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(b"0123456789").unwrap();
        let stream = Arc::new(Mutex::new((file, "audio/mpeg")));
        let request = Request::builder()
            .header("Range", "bytes=3-5")
            .body(vec![])
            .unwrap();
        let result = serve(stream, request).unwrap();
        assert_eq!(result.status(), 206);
        assert_eq!(result.headers()["Content-Range"], "bytes 3-5/10");
        assert_eq!(result.body(), b"345");
    }
}
