use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    time::{Duration, Instant},
};
use tauri::State;
use tokio::sync::Mutex;

const REDIRECT: &str = "http://127.0.0.1:17894/spotify/callback";
const API: &str = "https://api.spotify.com/v1/";
const TOKEN: &str = "https://accounts.spotify.com/api/token";

#[derive(Default)]
pub struct SpotifySession {
    login_lock: Mutex<()>,
    access: Mutex<Option<Session>>,
}

struct Session {
    client: String,
    token: Token,
    expires: Instant,
}

#[derive(Deserialize)]
struct Token {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
}

async fn token(http: &Client, fields: &[(&str, &str)]) -> Result<Token, String> {
    http.post(TOKEN)
        .form(fields)
        .send()
        .await
        .map_err(|_| "Spotify недоступен.".to_owned())?
        .error_for_status()
        .map_err(|error| format!("Spotify OAuth: {error}"))?
        .json()
        .await
        .map_err(|_| "Не удалось открыть сессию Spotify.".into())
}

fn random_string() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn callback(listener: TcpListener, expected: &str) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(120);
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    while Instant::now() < deadline {
        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(error) => return Err(error.to_string()),
        };
        use std::io::Read;
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let mut line = String::new();
        if BufReader::new(&stream)
            .take(8192)
            .read_line(&mut line)
            .is_err()
        {
            continue;
        }
        let mut words = line.split_whitespace();
        if words.next() != Some("GET") {
            continue;
        }
        let Some(path) = words
            .next()
            .filter(|path| path.starts_with("/spotify/callback?"))
        else {
            continue;
        };
        let Ok(url) = Url::parse(&format!("http://127.0.0.1:17894{path}")) else {
            continue;
        };
        if !url
            .query_pairs()
            .any(|(key, value)| key == "state" && value == expected)
        {
            let _ = stream.write_all(
                b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
            continue;
        }
        let message = "You can return to Downmusic.";
        let _ = write!(stream, "HTTP/1.1 200 OK\r\nCache-Control: no-store\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{message}", message.len());
        return url
            .query_pairs()
            .find(|(key, _)| key == "code")
            .map(|(_, code)| code.into_owned())
            .ok_or("Вход в Spotify отменён.".into());
    }
    Err("Время для входа в Spotify истекло.".into())
}

#[tauri::command]
pub async fn spotify_login(
    session: State<'_, SpotifySession>,
    client_id: String,
) -> Result<(), String> {
    let _guard = session
        .login_lock
        .try_lock()
        .map_err(|_| "Вход в Spotify уже открыт.")?;
    let client = client_id.trim();
    if client.is_empty() || !client.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return Err("Введите Client ID приложения Spotify.".into());
    }
    let listener =
        TcpListener::bind("127.0.0.1:17894").map_err(|_| "Порт входа Spotify 17894 уже занят.")?;
    let verifier = random_string()?;
    let state = random_string()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut authorize = Url::parse("https://accounts.spotify.com/authorize").unwrap();
    authorize.query_pairs_mut().extend_pairs([
        ("client_id", client),
        ("redirect_uri", REDIRECT),
        ("response_type", "code"),
        ("code_challenge_method", "S256"),
        ("code_challenge", &challenge),
        ("state", &state),
        ("scope", "playlist-read-private playlist-read-collaborative"),
    ]);
    open::that_detached(authorize.as_str()).map_err(|_| "Не удалось открыть браузер.")?;
    let code = tauri::async_runtime::spawn_blocking(move || callback(listener, &state))
        .await
        .map_err(|error| error.to_string())??;
    let token = token(
        &http(),
        &[
            ("client_id", client),
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", REDIRECT),
            ("code_verifier", &verifier),
        ],
    )
    .await?;
    let expires = Instant::now() + Duration::from_secs(token.expires_in.saturating_sub(30));
    *session.access.lock().await = Some(Session {
        client: client.to_owned(),
        token,
        expires,
    });
    Ok(())
}

fn http() -> Client {
    Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("Spotify client")
}

impl SpotifySession {
    async fn get(
        &self,
        http: &Client,
        endpoint: &str,
        query: &[(&str, &str)],
    ) -> Result<Value, String> {
        let bearer = {
            let mut session = self.access.lock().await;
            let session = session.as_mut().ok_or("Сначала войдите в Spotify.")?;
            if Instant::now() >= session.expires {
                let refresh = session
                    .token
                    .refresh_token
                    .as_deref()
                    .ok_or("Войдите в Spotify заново.")?;
                let mut next = token(
                    http,
                    &[
                        ("client_id", &session.client),
                        ("grant_type", "refresh_token"),
                        ("refresh_token", refresh),
                    ],
                )
                .await?;
                if next.refresh_token.is_none() {
                    next.refresh_token = Some(refresh.to_owned());
                }
                session.expires =
                    Instant::now() + Duration::from_secs(next.expires_in.saturating_sub(30));
                session.token = next;
            }
            session.token.access_token.clone()
        };
        let response = http
            .get(format!("{API}{endpoint}"))
            .bearer_auth(bearer)
            .query(query)
            .send()
            .await
            .map_err(|_| "Spotify недоступен.".to_owned())?;
        match response.status().as_u16() {
            200 => response.json().await.map_err(|_| "Spotify вернул неожиданные данные.".into()),
            401 => Err("Сессия истекла. Войдите в Spotify заново.".into()),
            403 | 404 => Err("Spotify не дал доступ. Проверьте владельца плейлиста и доступ аккаунта к приложению.".into()),
            429 => Err("Spotify ограничил частоту запросов. Повторите позже.".into()),
            code => Err(format!("Spotify вернул HTTP {code}.")),
        }
    }
}

fn display(track: &Value) -> Option<Value> {
    let title = track["name"].as_str()?;
    if track["type"].as_str().is_some_and(|kind| kind != "track") {
        return None;
    }
    let artist = track["artists"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|artist| artist["name"].as_str())
        .collect::<Vec<_>>()
        .join(", ");
    Some(json!({
        "title": title, "artist": artist, "album": track["album"]["name"].as_str().unwrap_or_default(),
        "duration": track["duration_ms"].as_u64().unwrap_or_default() / 1000,
        "source": track["external_urls"]["spotify"], "cover": track["album"]["images"][0]["url"],
        "year": track["album"]["release_date"].as_str().and_then(|date| date.split('-').next()?.parse::<u16>().ok())
    }))
}

#[tauri::command]
pub async fn spotify_search(
    session: State<'_, SpotifySession>,
    query: String,
    offset: u32,
) -> Result<Value, String> {
    if query.trim().is_empty() {
        return Err("Введите название трека или имя исполнителя.".into());
    }
    let search = session
        .get(
            &http(),
            "search",
            &[
                ("q", query.trim()),
                ("type", "track"),
                ("limit", "10"),
                ("offset", &offset.to_string()),
            ],
        )
        .await?;
    let page = &search["tracks"];
    Ok(
        json!({ "tracks": page["items"].as_array().into_iter().flatten().filter_map(display).collect::<Vec<_>>(),
        "nextOffset": page["next"].as_str().map(|_| offset + 10) }),
    )
}

fn playlist_id(link: &str) -> Option<String> {
    let id = if let Some(id) = link.strip_prefix("spotify:playlist:") {
        id.to_owned()
    } else if let Ok(url) = Url::parse(link) {
        if url.scheme() != "https" || url.host_str() != Some("open.spotify.com") {
            return None;
        }
        let mut segments = url.path_segments()?;
        segments.find(|part| *part == "playlist")?;
        segments.next()?.to_owned()
    } else {
        link.to_owned()
    };
    (id.len() == 22 && id.bytes().all(|byte| byte.is_ascii_alphanumeric())).then_some(id)
}

#[tauri::command]
pub async fn spotify_playlist(
    session: State<'_, SpotifySession>,
    link: String,
) -> Result<Value, String> {
    let id = playlist_id(link.trim()).ok_or("Вставьте ссылку на плейлист Spotify.")?;
    let http = http();
    let playlist = session
        .get(
            &http,
            &format!("playlists/{id}"),
            &[("fields", "name,description")],
        )
        .await?;
    let mut tracks = Vec::new();
    let mut skipped = 0;
    let mut offset = 0;
    loop {
        let page = session
            .get(
                &http,
                &format!("playlists/{id}/items"),
                &[("limit", "50"), ("offset", &offset.to_string())],
            )
            .await?;
        let items = page["items"]
            .as_array()
            .ok_or("Не удалось прочитать страницу плейлиста.")?;
        for entry in items {
            let track = entry
                .get("item")
                .or_else(|| entry.get("track"))
                .unwrap_or(&Value::Null);
            if let Some(item) = display(track) {
                tracks.push(item);
            } else {
                skipped += 1;
            }
        }
        if page["next"].is_null() {
            break;
        }
        if items.is_empty() || offset > 50_000 {
            return Err("Spotify вернул некорректную пагинацию.".into());
        }
        offset += items.len();
    }
    Ok(
        json!({ "tracks": tracks, "skipped": skipped, "name": playlist["name"],
        "description": playlist["description"], "source": format!("https://open.spotify.com/playlist/{id}") }),
    )
}

#[tauri::command]
pub fn open_music_link(link: String) -> Result<(), String> {
    let url = Url::parse(&link).map_err(|_| "Некорректная ссылка.")?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some(
                "open.spotify.com"
                    | "musicbrainz.org"
                    | "music.apple.com"
                    | "itunes.apple.com"
                    | "www.beatport.com"
                    | "bandcamp.com"
                    | "audius.co"
                    | "www.jamendo.com"
            )
        )
    {
        return Err("Источник ссылки не поддерживается.".into());
    }
    open::that_detached(url.as_str()).map_err(|_| "Не удалось открыть ссылку.".into())
}
