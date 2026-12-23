pub mod musicbrainz;
pub mod sources;
pub mod spotify;

use reqwest::{redirect, Client, Url};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, time::Duration};

const TRACKS: &str = "https://api.jamendo.com/v3.0/tracks/";
const PAGE_SIZE: u32 = 50;

pub struct Catalog {
    pub http: Client,
    pub download_lock: tokio::sync::Mutex<()>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Track {
    #[serde(skip)]
    pub source_url: Option<String>,
    pub id: String,
    pub name: String,
    pub duration: u32,
    pub artist_name: String,
    pub album_name: String,
    pub position: u32,
    pub releasedate: String,
    pub image: String,
    pub album_image: String,
    pub audiodownload: String,
    pub audiodownload_allowed: bool,
    pub license_ccurl: String,
    pub musicinfo: Option<MusicInfo>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct MusicInfo {
    pub tags: MusicTags,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct MusicTags {
    pub genres: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogTrack {
    id: String,
    title: String,
    artist: String,
    album: String,
    duration: u32,
    cover: Option<String>,
    license: String,
    format: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    tracks: Vec<CatalogTrack>,
    next_offset: Option<u32>,
}

#[derive(Deserialize)]
struct Response {
    headers: Headers,
    #[serde(default)]
    results: Vec<Track>,
}

#[derive(Deserialize)]
struct Headers {
    code: u32,
    #[serde(default)]
    error_message: String,
}

pub fn download_host(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|host| host == "jamendo.com" || host.ends_with(".jamendo.com"))
}

fn jamendo_url(value: &str) -> Option<Url> {
    let mut url = Url::parse(value).ok()?;
    if url.scheme() == "http" {
        url.set_scheme("https").ok()?;
    }
    download_host(&url).then_some(url)
}

impl Track {
    pub fn cover_url(&self, width: &str) -> Option<Url> {
        let mut url = [&self.image, &self.album_image]
            .into_iter()
            .filter_map(|value| jamendo_url(value))
            .find(|url| url.host_str() == Some("usercontent.jamendo.com"))?;
        let mut parameters: Vec<_> = url
            .query_pairs()
            .into_owned()
            .filter(|(key, _)| key != "width")
            .collect();
        parameters.push(("width".into(), width.into()));
        url.query_pairs_mut().clear().extend_pairs(parameters);
        Some(url)
    }

    pub fn audio_url(&self, format: &str) -> Option<Url> {
        if !self.audiodownload_allowed {
            return None;
        }
        let url = jamendo_url(&self.audiodownload)?;
        let in_path = url.path_segments()?.any(|segment| segment == format);
        let in_query = url
            .query_pairs()
            .any(|(key, value)| key == "format" && value == format);
        (in_path || in_query).then_some(url)
    }
}

impl Catalog {
    pub fn new() -> Self {
        let http = Client::builder()
            .user_agent("Downmusic/0.1")
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(180))
            .redirect(redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 5 || !download_host(attempt.url()) {
                    attempt.error("Недопустимый адрес перенаправления Jamendo")
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .expect("HTTP client");
        Self {
            http,
            download_lock: tokio::sync::Mutex::new(()),
        }
    }

    async fn request(
        &self,
        client_id: &str,
        parameters: &[(&str, &str)],
    ) -> Result<Vec<Track>, String> {
        if client_id.trim().is_empty() {
            return Err("Введите Client ID своего приложения Jamendo.".into());
        }
        let response = self
            .http
            .get(TRACKS)
            .query(&[
                ("client_id", client_id.trim()),
                ("format", "json"),
                ("include", "musicinfo"),
                ("type", "single albumtrack"),
            ])
            .query(parameters)
            .send()
            .await
            .map_err(network_error)?
            .error_for_status()
            .map_err(network_error)?
            .json::<Response>()
            .await
            .map_err(network_error)?;
        if response.headers.code != 0 {
            return Err(format!("Jamendo: {}", response.headers.error_message));
        }
        Ok(response.results)
    }

    pub async fn search(
        &self,
        client_id: &str,
        query: &str,
        offset: u32,
        lossless: bool,
    ) -> Result<Page, String> {
        let limit_text = PAGE_SIZE.to_string();
        let offset_text = offset.to_string();
        let mut parameters = vec![
            ("limit", limit_text.as_str()),
            ("offset", offset_text.as_str()),
            ("audiodlformat", "flac"),
        ];
        if query.trim().is_empty() {
            parameters.push(("order", "popularity_week"));
        } else {
            parameters.push(("search", query.trim()));
        }
        let tracks = self.request(client_id, &parameters).await?;
        let next_offset = (tracks.len() == PAGE_SIZE as usize).then_some(offset + PAGE_SIZE);
        let visible = tracks
            .into_iter()
            .filter_map(|track| {
                if !track.audiodownload_allowed || track.audiodownload.is_empty() {
                    return None;
                }
                let format = if track.audio_url("flac").is_some() {
                    "FLAC"
                } else if !lossless {
                    "MP3"
                } else {
                    return None;
                };
                let cover = track.cover_url("130").map(|url| url.to_string());
                Some(CatalogTrack {
                    id: track.id,
                    title: track.name,
                    artist: track.artist_name,
                    album: track.album_name,
                    duration: track.duration,
                    cover,
                    license: track.license_ccurl,
                    format,
                })
            })
            .collect();
        Ok(Page {
            tracks: visible,
            next_offset,
        })
    }

    pub async fn tracks(
        &self,
        client_id: &str,
        ids: &[String],
    ) -> Result<Vec<(String, Option<Track>)>, String> {
        if ids.is_empty()
            || ids.len() > 2000
            || ids.iter().any(|id| {
                id.is_empty() || id.len() > 20 || !id.bytes().all(|byte| byte.is_ascii_digit())
            })
        {
            return Err("Выберите от 1 до 2000 треков Jamendo.".into());
        }
        let mut tracks = HashMap::new();
        for chunk in ids.chunks(PAGE_SIZE as usize) {
            let ids = chunk.join(" ");
            for track in self
                .request(
                    client_id,
                    &[("id", &ids), ("limit", "50"), ("audiodlformat", "flac")],
                )
                .await?
            {
                tracks.insert(track.id.clone(), track);
            }
        }
        let mut seen = std::collections::HashSet::new();
        Ok(ids
            .iter()
            .filter(|id| seen.insert(id.as_str()))
            .map(|id| (id.clone(), tracks.remove(id)))
            .collect())
    }

    pub async fn mp3(&self, track_id: &str, client_id: &str) -> Result<Url, String> {
        let track = self
            .request(client_id, &[("id", track_id), ("audiodlformat", "mp32")])
            .await?
            .into_iter()
            .find(|track| track.id == track_id)
            .and_then(|track| track.audio_url("mp32"));
        track.ok_or_else(|| "Jamendo не предоставил разрешённый MP3 для скачивания.".into())
    }
}

pub fn network_error(error: reqwest::Error) -> String {
    if let Some(status) = error.status() {
        return format!("Jamendo вернул HTTP {}.", status.as_u16());
    }
    if error.is_timeout() {
        return "Jamendo не ответил вовремя. Повторите попытку.".into();
    }
    if error.is_decode() {
        return "Jamendo вернул неожиданный формат данных.".into();
    }
    "Не удалось связаться с Jamendo. Проверьте подключение и повторите попытку.".into()
}

#[tauri::command]
pub async fn search(
    catalog: tauri::State<'_, Catalog>,
    client_id: String,
    query: String,
    offset: u32,
    lossless: bool,
) -> Result<Page, String> {
    catalog.search(&client_id, &query, offset, lossless).await
}
