use super::{filename_part, io_error};
use crate::catalog::{
    sources::{resolve, safe_origin, Provider, ResolvedTrack, SourceTrack},
    Catalog,
};
use futures_util::future::join_all;
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
};
use reqwest::{Client, Response, Url};
use serde::Serialize;
use std::{
    collections::HashSet,
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};
use tempfile::NamedTempFile;
use tokio::io::AsyncWriteExt;

const TEST_LIMIT: u64 = 64 * 1024 * 1024;
const DOWNLOAD_LIMIT: u64 = 512 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRow {
    id: String,
    title: String,
    bytes: u64,
    elapsed_ms: u64,
    error: Option<String>,
    filename: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferReport {
    concurrency: usize,
    elapsed_ms: u64,
    bytes: u64,
    successes: usize,
    rows: Vec<TransferRow>,
}

fn validate_selection(
    tracks: &[SourceTrack],
    concurrency: usize,
    save: bool,
) -> Result<(), String> {
    let count = tracks.len();
    let mut ids = HashSet::new();
    if count == 0
        || count > if save { 100 } else { 8 }
        || ![1, 4, 8].contains(&concurrency)
        || concurrency > count
        || tracks.iter().any(|t| !ids.insert(&t.id))
    {
        return Err("Выберите разные треки и подходящую параллельность (до 8 для теста, до 100 для загрузки).".into());
    }
    Ok(())
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, _, _] = v.octets();
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_multicast()
                && !v.is_unspecified()
                && !v.is_broadcast()
                && !v.is_documentation()
                && a != 0
                && a < 224
                && !(a == 100 && (64..=127).contains(&b))
                && !(a == 198 && (b == 18 || b == 19))
        }
        // Reject non-global ranges, mapped IPv4 and address-transition ranges.
        IpAddr::V6(v) => {
            let s = v.segments();
            s[0] & 0xe000 == 0x2000
                && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] == 0xdb8 || s[1] == 0))
        }
    }
}

fn http_client() -> reqwest::ClientBuilder {
    Client::builder()
        .user_agent("Downmusic/0.5")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
}

fn transfer_error(error: reqwest::Error) -> String {
    if let Some(status) = error.status() {
        return format!("HTTP {}.", status.as_u16());
    }
    if error.is_timeout() {
        return "Поставщик не ответил вовремя.".into();
    }
    "Соединение с поставщиком прервано.".into()
}

async fn checked_download(
    catalog: &Catalog,
    provider: Provider,
    resolved: &ResolvedTrack,
) -> Result<Response, String> {
    match provider {
        Provider::Jamendo => {
            let reply = catalog
                .http
                .get(resolved.url.clone())
                .send()
                .await
                .map_err(transfer_error)?;
            reply.error_for_status().map_err(transfer_error)
        }
        Provider::Audius => {
            // Call the official download endpoint, never the stream endpoint.
            let reply = http_client()
                .build()
                .map_err(transfer_error)?
                .get(resolved.url.clone())
                .send()
                .await
                .map_err(transfer_error)?;
            if !reply.status().is_redirection() {
                return reply.error_for_status().map_err(transfer_error);
            }
            let target = reply
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| Url::parse(v).ok())
                .ok_or("Audius не предоставил адрес файла.")?;
            let origin = safe_origin(&target).ok_or("Недопустимый адрес файла Audius.")?;
            if !resolved.origins.contains(&origin)
                || !target.path().starts_with("/tracks/cidstream/")
            {
                return Err("Audius перенаправил на неподтверждённый сервер.".into());
            }
            // Pin a freshly resolved public address; do not follow a second
            // redirect or use a proxy that could route this node into the LAN.
            let host = target
                .host_str()
                .ok_or("Не указан сервер Audius.")?
                .to_owned();
            let dns_host = host.clone();
            let addresses: Vec<SocketAddr> = tauri::async_runtime::spawn_blocking(move || {
                (dns_host.as_str(), 443)
                    .to_socket_addrs()
                    .map(|a| a.collect())
            })
            .await
            .map_err(|_| "Ошибка разрешения адреса.")?
            .map_err(|_| "Сервер Audius не найден.")?;
            if addresses.is_empty() || addresses.iter().any(|a| !public_ip(a.ip())) {
                return Err("Сервер Audius не имеет безопасного публичного адреса.".into());
            }
            let http = http_client()
                .no_proxy()
                .resolve_to_addrs(&host, &addresses)
                .build()
                .map_err(transfer_error)?;
            let reply = http.get(target).send().await.map_err(transfer_error)?;
            if reply.status().is_redirection() {
                return Err("Неожиданное перенаправление файла Audius.".into());
            }
            reply.error_for_status().map_err(transfer_error)
        }
    }
}

fn verify_audio(file: &Path, track: &SourceTrack) -> Result<(), String> {
    let parsed = Probe::open(file)
        .and_then(|p| Ok(p.guess_file_type()?))
        .and_then(|p| p.read())
        .map_err(|_| "Поставщик вернул нераспознаваемый аудиофайл.")?;
    let actual = format!("{:?}", parsed.file_type());
    let valid = match track.format.as_str() {
        "FLAC" => actual == "Flac",
        "MP3" => actual == "Mpeg",
        "WAV" => actual == "Wav",
        "AIFF" => actual == "Aiff",
        "OGG" => actual == "Vorbis" || actual == "Opus",
        _ => false,
    };
    if !valid {
        return Err("Формат файла отличается от заявленного оригинала.".into());
    }
    let duration = parsed.properties().duration().as_secs();
    if duration == 0 || (track.duration > 0 && duration.abs_diff(track.duration as u64) > 3) {
        return Err("Продолжительность файла отличается от заявленной.".into());
    }
    Ok(())
}

async fn transfer(
    catalog: &Catalog,
    provider: Provider,
    client_id: &str,
    format: &str,
    requested: &SourceTrack,
    directory: Option<&Path>,
) -> Result<(u64, Option<String>), String> {
    let resolved = resolve(catalog, provider, client_id, &requested.id, format).await?;
    let track = &resolved.track;
    if track.title != requested.title
        || track.artist != requested.artist
        || track.format != requested.format
        || track.duration != requested.duration
    {
        return Err("Данные трека изменились. Выполните поиск заново.".into());
    }
    let filename = format!(
        "{} - {} [{}-{}].{}",
        filename_part(&track.artist),
        filename_part(&track.title),
        match provider {
            Provider::Jamendo => "jamendo",
            Provider::Audius => "audius",
        },
        track.id,
        track.format.to_ascii_lowercase()
    );
    if let Some(dir) = directory {
        if dir.join(&filename).exists() || dir.join(format!("{filename}.source.json")).exists() {
            return Err("Файл с этим ID уже существует; он не был перезаписан.".into());
        }
    }
    let limit = if directory.is_some() {
        DOWNLOAD_LIMIT
    } else {
        TEST_LIMIT
    };
    let mut response = checked_download(catalog, provider, &resolved).await?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "HTTP {} (ожидался полный файл).",
            response.status().as_u16()
        ));
    }
    let expected = response.content_length();
    if expected.is_some_and(|n| n > limit) {
        return Err("Файл превышает лимит размера.".into());
    }
    let partial = match directory {
        Some(dir) => NamedTempFile::new_in(dir),
        None => NamedTempFile::new(),
    }
    .map_err(io_error)?;
    let mut output = tokio::io::BufWriter::new(tokio::fs::File::from_std(
        partial.reopen().map_err(io_error)?,
    ));
    let mut bytes = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(transfer_error)? {
        bytes += chunk.len() as u64;
        if bytes > limit {
            return Err("Файл превышает лимит размера.".into());
        }
        output.write_all(&chunk).await.map_err(io_error)?;
    }
    output.flush().await.map_err(io_error)?;
    drop(output);
    if bytes == 0 || expected.is_some_and(|n| n != bytes) {
        return Err("Неполный аудиофайл.".into());
    }
    let track = track.clone();
    let directory = directory.map(Path::to_path_buf);
    let filename = tauri::async_runtime::spawn_blocking(move || {
        verify_audio(partial.path(), &track)?;
        if let Some(directory) = directory {
            use std::io::Write;
            let mut attribution = NamedTempFile::new_in(&directory).map_err(io_error)?;
            let data =
                serde_json::to_vec_pretty(&track).map_err(|_| "Ошибка сохранения сведений.")?;
            attribution.write_all(&data).map_err(io_error)?;
            let sidecar = directory.join(format!("{filename}.source.json"));
            attribution
                .persist_noclobber(&sidecar)
                .map_err(|e| io_error(e.error))?;
            if let Err(error) = partial.persist_noclobber(directory.join(&filename)) {
                let _ = std::fs::remove_file(sidecar);
                return Err(io_error(error.error));
            }
            Ok(Some(filename))
        } else {
            // NamedTempFile deletes the original benchmark bytes on drop.
            Ok(None)
        }
    })
    .await
    .map_err(|_| "Ошибка проверки аудиофайла.")??;
    Ok((bytes, filename))
}

#[tauri::command]
pub async fn source_transfer(
    catalog: State<'_, Catalog>,
    provider: Provider,
    client_id: String,
    format: String,
    tracks: Vec<SourceTrack>,
    concurrency: usize,
    directory: Option<PathBuf>,
    updates: Channel<TransferRow>,
) -> Result<TransferReport, String> {
    validate_selection(&tracks, concurrency, directory.is_some())?;
    if directory
        .as_ref()
        .is_some_and(|p| !p.is_absolute() || !p.is_dir())
    {
        return Err("Выберите существующую папку для музыки.".into());
    }
    let _batch = catalog.download_lock.lock().await;
    let catalog = catalog.inner();
    Ok(run_waves(
        &tracks,
        concurrency,
        |track| {
            let client_id = &client_id;
            let format = &format;
            let directory = directory.as_deref();
            async move {
                let start = Instant::now();
                let job = transfer(catalog, provider, client_id, format, &track, directory);
                let result = if directory.is_none() {
                    tokio::time::timeout(Duration::from_secs(60), job)
                        .await
                        .unwrap_or_else(|_| Err("Превышено время теста (60 секунд).".into()))
                } else {
                    job.await
                };
                let (bytes, filename, error) = match result {
                    Ok((bytes, filename)) => (bytes, filename, None),
                    Err(error) => (0, None, Some(error)),
                };
                TransferRow {
                    id: track.id,
                    title: track.title,
                    bytes,
                    filename,
                    error,
                    elapsed_ms: start.elapsed().as_millis() as u64,
                }
            }
        },
        |row| {
            let _ = updates.send(row);
        },
    )
    .await)
}

async fn run_waves<F, Fut, E>(
    tracks: &[SourceTrack],
    concurrency: usize,
    work: F,
    mut emit: E,
) -> TransferReport
where
    F: Fn(SourceTrack) -> Fut,
    Fut: std::future::Future<Output = TransferRow>,
    E: FnMut(TransferRow),
{
    let started = Instant::now();
    let mut rows = Vec::new();
    let mut limited = false;
    for wave in tracks.chunks(concurrency) {
        if limited {
            for track in wave {
                let row = TransferRow {
                    id: track.id.clone(),
                    title: track.title.clone(),
                    bytes: 0,
                    elapsed_ms: 0,
                    error: Some("Пропущено: поставщик ограничил запросы.".into()),
                    filename: None,
                };
                emit(row.clone());
                rows.push(row);
            }
            continue;
        }
        let batch = join_all(wave.iter().cloned().map(&work)).await;
        for row in batch {
            limited |= row
                .error
                .as_deref()
                .is_some_and(|error| error.contains("HTTP 429"));
            emit(row.clone());
            rows.push(row);
        }
    }
    TransferReport {
        concurrency,
        elapsed_ms: started.elapsed().as_millis() as u64,
        bytes: rows.iter().map(|r| r.bytes).sum(),
        successes: rows.iter().filter(|r| r.error.is_none()).count(),
        rows,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_private_and_special_networks() {
        for address in [
            "127.0.0.1",
            "10.0.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "2001:db8::1",
        ] {
            assert!(!public_ip(address.parse().unwrap()), "{address}");
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }
    fn track(id: &str) -> SourceTrack {
        SourceTrack {
            id: id.into(),
            title: "test".into(),
            artist: "artist".into(),
            duration: 1,
            format: "WAV".into(),
            source: "".into(),
            license: "".into(),
        }
    }
    #[test]
    fn bounds_concurrency_and_rejects_repeated_tracks() {
        assert!(validate_selection(&[track("1")], 1, false).is_ok());
        assert!(validate_selection(&[track("1")], 4, false).is_err());
        assert!(validate_selection(&[track("1"), track("1")], 1, false).is_err());
        assert!(validate_selection(&[track("1"), track("2")], 2, false).is_err());
    }
    #[test]
    fn rejects_html_and_wrong_format() {
        let temp = NamedTempFile::new().unwrap();
        std::fs::write(temp.path(), b"<html>not an audio file</html>").unwrap();
        assert!(verify_audio(temp.path(), &track("1")).is_err());
    }
    #[test]
    fn verifies_real_wav_and_rejects_mislabeled_flac() {
        let temp = NamedTempFile::new().unwrap();
        let data = vec![0u8; 16000];
        let mut wav = b"RIFF".to_vec();
        wav.extend_from_slice(&(36u32 + data.len() as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&8000u32.to_le_bytes());
        wav.extend_from_slice(&16000u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);
        std::fs::write(temp.path(), wav).unwrap();
        let mut item = track("1");
        assert!(verify_audio(temp.path(), &item).is_ok());
        item.format = "FLAC".into();
        assert!(verify_audio(temp.path(), &item).is_err());
    }
    #[test]
    fn runs_exact_parallelism_and_counts_only_successful_bytes() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        tauri::async_runtime::block_on(async {
            let tracks: Vec<_> = (0..8).map(|i| track(&i.to_string())).collect();
            for concurrency in [1, 4, 8] {
                let active = AtomicUsize::new(0);
                let peak = AtomicUsize::new(0);
                let report = run_waves(
                    &tracks,
                    concurrency,
                    |item| {
                        let active = &active;
                        let peak = &peak;
                        async move {
                            let count = active.fetch_add(1, Ordering::SeqCst) + 1;
                            peak.fetch_max(count, Ordering::SeqCst);
                            tokio::task::yield_now().await;
                            active.fetch_sub(1, Ordering::SeqCst);
                            TransferRow {
                                id: item.id,
                                title: item.title,
                                bytes: 100,
                                elapsed_ms: 1,
                                error: None,
                                filename: None,
                            }
                        }
                    },
                    |_| {},
                )
                .await;
                assert_eq!(peak.load(Ordering::SeqCst), concurrency);
                assert_eq!(report.successes, 8);
                assert_eq!(report.bytes, 800);
            }
            let calls = AtomicUsize::new(0);
            let report = run_waves(
                &tracks,
                4,
                |item| {
                    let calls = &calls;
                    async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        let failed = item.id == "0";
                        TransferRow {
                            id: item.id,
                            title: item.title,
                            bytes: if failed { 0 } else { 100 },
                            elapsed_ms: 1,
                            error: failed.then(|| "HTTP 429".into()),
                            filename: None,
                        }
                    }
                },
                |_| {},
            )
            .await;
            assert_eq!(calls.load(Ordering::SeqCst), 4);
            assert_eq!(report.successes, 3);
            assert_eq!(report.bytes, 300);
            assert_eq!(report.rows.len(), 8);
            assert!(report.rows[4].error.is_some());
        });
    }
}
