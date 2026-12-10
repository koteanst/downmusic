use serde_json::{json, Value};
use std::time::Duration;

#[tauri::command]
pub async fn musicbrainz_search(
    query: String,
    offset: u32,
    provider: Option<String>,
) -> Result<Value, String> {
    let query = query.trim();
    if query.is_empty() || query.len() > 500 {
        return Err("Введите название или исполнителя.".into());
    }
    let http = reqwest::Client::builder()
        .user_agent("Downmusic/0.1 (https://github.com/koteanst/downmusic)")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?;
    if provider.as_deref() == Some("apple") {
        return apple_search(&http, query).await;
    }
    let response = http
        .get("https://musicbrainz.org/ws/2/recording/")
        .query(&[
            ("query", query),
            ("fmt", "json"),
            ("limit", "25"),
            ("offset", &offset.to_string()),
        ])
        .send()
        .await;
    if offset == 0
        && response.as_ref().map_or_else(
            |_| true,
            |reply| reply.status().is_server_error() || reply.status() == 429,
        )
    {
        return apple_search(&http, query).await;
    }
    let response: Value = response
        .map_err(|_| "MusicBrainz недоступен.")?
        .error_for_status()
        .map_err(|error| format!("MusicBrainz: {error}"))?
        .json()
        .await
        .map_err(|_| "MusicBrainz вернул неожиданные данные.")?;
    let records = response["recordings"]
        .as_array()
        .ok_or("MusicBrainz не вернул записи.")?;
    let tracks: Vec<_> = records.iter().filter_map(|record| {
        let id = record["id"].as_str()?;
        if uuid_like(id) {
            let artist = record["artist-credit"].as_array().into_iter().flatten().map(|credit| {
                let name = credit["name"].as_str().unwrap_or_default();
                let join = credit["joinphrase"].as_str().unwrap_or_default();
                format!("{name}{join}")
            }).collect::<String>();
            Some(json!({
                "title": record["title"].as_str().unwrap_or_default(), "artist": artist, "album": record["releases"][0]["title"].as_str().unwrap_or_default(),
                "duration": record["length"].as_u64().unwrap_or_default() / 1000,
                "year": record["first-release-date"].as_str().and_then(|date| date.split('-').next()?.parse::<u16>().ok()),
                "comment": record["disambiguation"].as_str().unwrap_or_default(), "source": format!("https://musicbrainz.org/recording/{id}")
            }))
        } else { None }
    }).collect();
    let next = offset as u64 + records.len() as u64;
    let more = !records.is_empty() && next < response["count"].as_u64().unwrap_or(0);
    Ok(json!({ "tracks": tracks, "nextOffset": more.then_some(next), "provider": "MusicBrainz" }))
}

fn uuid_like(id: &str) -> bool {
    id.len() == 36
        && id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

async fn apple_search(http: &reqwest::Client, query: &str) -> Result<Value, String> {
    let response: Value = http
        .get("https://itunes.apple.com/search")
        .query(&[
            ("term", query),
            ("media", "music"),
            ("entity", "song"),
            ("limit", "50"),
            ("country", "US"),
        ])
        .send()
        .await
        .map_err(|_| "Оба каталога временно недоступны.")?
        .error_for_status()
        .map_err(|error| format!("Поиск Apple: {error}"))?
        .json()
        .await
        .map_err(|_| "Поиск Apple вернул неожиданные данные.")?;
    let results = response["results"]
        .as_array()
        .ok_or("Поиск Apple не вернул записи.")?;
    let tracks: Vec<_> = results.iter().filter_map(|record| Some(json!({
        "title": record["trackName"].as_str()?, "artist": record["artistName"].as_str().unwrap_or_default(),
        "album": record["collectionName"].as_str().unwrap_or_default(), "genre": record["primaryGenreName"].as_str().unwrap_or_default(),
        "duration": record["trackTimeMillis"].as_u64().unwrap_or_default() / 1000, "source": record["trackViewUrl"],
        "year": record["releaseDate"].as_str().and_then(|date| date.split('-').next()?.parse::<u16>().ok())
    }))).collect();
    Ok(json!({ "tracks": tracks, "nextOffset": null, "provider": "iTunes Store" }))
}
