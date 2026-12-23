use super::{Catalog, Track};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Jamendo,
    Audius,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub duration: u32,
    pub format: String,
    pub source: String,
    pub license: String,
}

pub struct ResolvedTrack {
    pub track: SourceTrack,
    pub url: Url,
    // Audius's official API supplies the signed download origin and mirrors.
    pub origins: Vec<String>,
}

#[derive(Deserialize)]
struct AudiusResponse<T> {
    data: T,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Artist {
    name: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Access {
    download: bool,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Delivery {
    url: Option<String>,
    mirrors: Vec<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct AudiusTrack {
    id: String,
    title: String,
    user: Artist,
    duration: u32,
    orig_filename: Option<String>,
    is_original_available: Option<bool>,
    is_downloadable: Option<bool>,
    is_download_gated: Option<bool>,
    is_stream_gated: Option<bool>,
    is_available: Option<bool>,
    is_delete: Option<bool>,
    is_scheduled_release: Option<bool>,
    is_unlisted: Option<bool>,
    access: Access,
    download_conditions: Option<serde_json::Value>,
    permalink: String,
    license: Option<String>,
    download: Option<Delivery>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn format_of(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "flac" => Some("FLAC"),
        "mp3" => Some("MP3"),
        "wav" => Some("WAV"),
        "aiff" | "aif" => Some("AIFF"),
        "ogg" => Some("OGG"),
        _ => None,
    }
}

fn allowed_audius(track: &AudiusTrack) -> bool {
    track.is_original_available == Some(true)
        && track.is_downloadable == Some(true)
        && track.is_download_gated == Some(false)
        && track.is_stream_gated == Some(false)
        && track.is_available == Some(true)
        && track.is_delete == Some(false)
        && track.is_scheduled_release == Some(false)
        && track.is_unlisted == Some(false)
        && track.access.download
        && track.download_conditions.is_none()
        && valid_id(&track.id)
        && !track.title.trim().is_empty()
        && !track.user.name.trim().is_empty()
        && track.orig_filename.as_deref().and_then(format_of).is_some()
}

// Only named HTTPS endpoints; not IP literals, localhost or local DNS suffixes.
pub fn safe_origin(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || host.parse::<std::net::IpAddr>().is_ok()
        || host.contains(':')
        || host.contains('[')
        || !host.contains('.')
        || host.ends_with(".local")
        || host.ends_with(".localhost")
        || host.ends_with(".internal")
        || host.ends_with('.')
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

fn audius_source(track: &AudiusTrack) -> Option<SourceTrack> {
    if !allowed_audius(track) {
        return None;
    }
    let source = if track.permalink.starts_with('/') && !track.permalink.starts_with("//") {
        Url::parse(&format!("https://audius.co{}", track.permalink))
            .ok()
            .filter(|url| url.host_str() == Some("audius.co"))
            .map(|mut url| {
                url.set_query(None);
                url.set_fragment(None);
                url.to_string()
            })
    } else {
        None
    }?;
    Some(SourceTrack {
        id: track.id.clone(),
        title: track.title.clone(),
        artist: track.user.name.clone(),
        duration: track.duration,
        format: format_of(track.orig_filename.as_deref()?)?.into(),
        source,
        license: track.license.clone().unwrap_or_default(),
    })
}

fn jamendo_source(track: &Track, format: &str) -> Option<SourceTrack> {
    let audio_format = jamendo_format(format)?;
    track.audio_url(audio_format)?;
    if !valid_id(&track.id) || !track.id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(SourceTrack {
        id: track.id.clone(),
        title: track.name.clone(),
        artist: track.artist_name.clone(),
        duration: track.duration,
        format: format.to_ascii_uppercase(),
        source: format!("https://www.jamendo.com/track/{}", track.id),
        license: track.license_ccurl.clone(),
    })
}

fn jamendo_format(format: &str) -> Option<&'static str> {
    match format {
        "flac" => Some("flac"),
        "mp3" => Some("mp32"),
        _ => None,
    }
}

fn format_allowed(track: &SourceTrack, format: &str) -> bool {
    match format {
        "original" => true,
        "lossless" => matches!(track.format.as_str(), "FLAC" | "WAV" | "AIFF"),
        "flac" => track.format == "FLAC",
        "mp3" => track.format == "MP3",
        _ => false,
    }
}

fn audius_http() -> Client {
    Client::builder()
        .user_agent("Downmusic/0.5")
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("Audius client")
}

fn audius_error(error: reqwest::Error) -> String {
    if let Some(status) = error.status() {
        return format!("Audius вернул HTTP {}.", status.as_u16());
    }
    if error.is_timeout() {
        return "Audius не ответил вовремя.".into();
    }
    if error.is_connect() {
        return "Не удалось подключиться к Audius. Проверьте сеть и системные сертификаты.".into();
    }
    if error.is_decode() {
        return "Audius вернул неожиданный формат данных.".into();
    }
    "Audius недоступен.".into()
}

#[tauri::command]
pub async fn source_search(
    catalog: tauri::State<'_, Catalog>,
    provider: Provider,
    client_id: String,
    query: String,
    format: String,
) -> Result<Vec<SourceTrack>, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 300 {
        return Err("Введите название или исполнителя (до 300 символов).".into());
    }
    match provider {
        Provider::Jamendo => {
            let audio_format = jamendo_format(&format).ok_or("Выберите FLAC или MP3.")?;
            let tracks = catalog
                .request(
                    &client_id,
                    &[
                        ("search", query),
                        ("limit", "50"),
                        ("audiodlformat", audio_format),
                    ],
                )
                .await?;
            Ok(tracks
                .iter()
                .filter_map(|t| jamendo_source(t, &format))
                .collect())
        }
        Provider::Audius => {
            let response = audius_http()
                .get("https://api.audius.co/v1/tracks/search")
                .query(&[
                    ("query", query),
                    ("only_downloadable", "true"),
                    ("limit", "50"),
                ])
                .send()
                .await
                .map_err(audius_error)?
                .error_for_status()
                .map_err(audius_error)?
                .json::<AudiusResponse<Vec<AudiusTrack>>>()
                .await
                .map_err(audius_error)?;
            Ok(response
                .data
                .iter()
                .filter_map(audius_source)
                .filter(|t| format_allowed(t, &format))
                .collect())
        }
    }
}

pub async fn resolve(
    catalog: &Catalog,
    provider: Provider,
    client_id: &str,
    id: &str,
    format: &str,
) -> Result<ResolvedTrack, String> {
    if !valid_id(id) {
        return Err("Недопустимый ID трека.".into());
    }
    match provider {
        Provider::Jamendo => {
            let audio_format = jamendo_format(format).ok_or("Выберите FLAC или MP3.")?;
            let value = catalog
                .request(
                    client_id,
                    &[("id", id), ("limit", "1"), ("audiodlformat", audio_format)],
                )
                .await?
                .into_iter()
                .find(|t| t.id == id)
                .ok_or("Трек больше недоступен.")?;
            let track = jamendo_source(&value, format)
                .ok_or("Автор не разрешил или не предоставил этот формат.")?;
            let url = value
                .audio_url(audio_format)
                .ok_or("Нет разрешённого адреса файла.")?;
            Ok(ResolvedTrack {
                track,
                url,
                origins: vec![],
            })
        }
        Provider::Audius => {
            let http = audius_http();
            let url = Url::parse(&format!("https://api.audius.co/v1/tracks/{id}"))
                .map_err(|_| "Недопустимый ID.")?;
            let value = http
                .get(url)
                .send()
                .await
                .map_err(audius_error)?
                .error_for_status()
                .map_err(audius_error)?
                .json::<AudiusResponse<AudiusTrack>>()
                .await
                .map_err(audius_error)?
                .data;
            if value.id != id {
                return Err("Поставщик вернул другой трек.".into());
            }
            let track = audius_source(&value)
                .filter(|t| format_allowed(t, format))
                .ok_or("Оригинал недоступен или автор не разрешил свободное скачивание.")?;
            let download = value
                .download
                .ok_or("Audius не предоставил адрес скачивания.")?;
            let mut origins: Vec<String> = download
                .url
                .into_iter()
                .chain(download.mirrors)
                .filter_map(|u| Url::parse(&u).ok().and_then(|u| safe_origin(&u)))
                .collect();
            origins.sort();
            origins.dedup();
            let url =
                Url::parse(&format!("https://api.audius.co/v1/tracks/{id}/download")).unwrap();
            Ok(ResolvedTrack {
                track,
                url,
                origins,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn allowed() -> AudiusTrack {
        serde_json::from_value(serde_json::json!({
            "id": "test1", "title": "Original", "user": {"name": "Artist"}, "duration": 120,
            "orig_filename": "original.flac", "is_original_available":true, "is_downloadable":true,
            "is_download_gated":false, "is_stream_gated":false, "is_available":true, "is_delete":false,
            "is_scheduled_release":false, "is_unlisted":false, "access":{"download":true}, "permalink":"/artist/original"
        })).unwrap()
    }
    #[test]
    fn author_permission_and_original_are_required() {
        let mut track = allowed();
        assert_eq!(audius_source(&track).unwrap().format, "FLAC");
        track.is_downloadable = Some(false);
        assert!(audius_source(&track).is_none());
        track.is_downloadable = Some(true);
        track.is_download_gated = None;
        assert!(audius_source(&track).is_none());
        track.is_download_gated = Some(true);
        assert!(audius_source(&track).is_none());
        track.is_download_gated = Some(false);
        track.download_conditions = Some(serde_json::json!({"follow_user_id": 1}));
        assert!(audius_source(&track).is_none());
        track.download_conditions = None;
        track.is_original_available = Some(false);
        assert!(audius_source(&track).is_none());
    }
    #[test]
    fn does_not_label_mp3_as_lossless() {
        let mut track = allowed();
        track.orig_filename = Some("original.mp3".into());
        let track = audius_source(&track).unwrap();
        assert!(!format_allowed(&track, "lossless"));
        assert!(!format_allowed(&track, "flac"));
        assert!(format_allowed(&track, "original"));
    }
    #[test]
    fn only_named_https_origins() {
        for url in [
            "http://example.org/",
            "https://127.0.0.1/",
            "https://localhost/",
            "https://x.local/",
            "https://user@example.com",
            "https://example.com:444/",
        ] {
            assert!(safe_origin(&Url::parse(url).unwrap()).is_none(), "{url}");
        }
        assert_eq!(
            safe_origin(&Url::parse("https://example.org/path").unwrap()).unwrap(),
            "https://example.org"
        );
    }
}
