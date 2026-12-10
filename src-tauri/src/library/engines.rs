use reqwest::Url;
use serde::Deserialize;
use std::{
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Spotdl,
    Streamrip,
}

impl Engine {
    fn executable(self) -> &'static str {
        match self {
            Self::Spotdl => "spotdl.exe",
            Self::Streamrip => "rip.exe",
        }
    }

    fn accepts_executable(self, name: &str) -> bool {
        let name = name.to_ascii_lowercase();
        name == self.executable()
            || (matches!(self, Self::Spotdl)
                && name.starts_with("spotdl-")
                && name.ends_with("-win32.exe"))
    }

    fn accepts(self, url: &Url) -> bool {
        if url.scheme() != "https"
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return false;
        }
        let host = url.host_str();
        match self {
            Self::Spotdl => {
                host == Some("open.spotify.com")
                    && url.path_segments().is_some_and(|segments| {
                        segments
                            .into_iter()
                            .any(|segment| matches!(segment, "track" | "playlist" | "album"))
                    })
            }
            Self::Streamrip => matches!(
                host,
                Some(
                    "qobuz.com"
                        | "www.qobuz.com"
                        | "open.qobuz.com"
                        | "tidal.com"
                        | "listen.tidal.com"
                        | "www.deezer.com"
                        | "deezer.com"
                        | "soundcloud.com"
                        | "on.soundcloud.com"
                        | "www.soundcloud.com"
                )
            ),
        }
    }
}

#[tauri::command]
pub async fn download_with_engine(
    engine: Engine,
    executable: PathBuf,
    directory: PathBuf,
    links: Vec<String>,
) -> Result<(), String> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Выберите папку загрузок.".into());
    }
    if !executable.is_absolute()
        || !executable.is_file()
        || !executable
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| engine.accepts_executable(name))
    {
        return Err(format!(
            "Укажите путь к установленному {}.",
            engine.executable()
        ));
    }

    let links: Vec<_> = links
        .iter()
        .map(|link| {
            Url::parse(link.trim())
                .ok()
                .filter(|url| engine.accepts(url))
                .map(|url| url.to_string())
                .ok_or("Недопустимая ссылка для выбранного инструмента.")
        })
        .collect::<Result<_, _>>()?;
    if links.is_empty() || links.len() > 100 {
        return Err("Добавьте от 1 до 100 ссылок.".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let mut command = Command::new(executable);
        command.current_dir(&directory).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        match engine {
            Engine::Spotdl => {
                let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
                command.arg("download").args(&links)
                    .args(["--headless", "--format", "m4a", "--bitrate", "disable", "--overwrite", "skip",
                        "--output", "{artists} - {title} [{track-id}].{output-ext}"])
                    .arg("--m3u").arg(format!("Spotify-{stamp}.m3u8"));
            }
            Engine::Streamrip => {
                command.arg("--folder").arg(&directory).args(["--quality", "4", "--no-progress", "url"]).args(&links);
            }
        }
        let mut child = command.spawn().map_err(|error| format!("Не удалось запустить {}: {error}", engine.executable()))?;
        let deadline = Instant::now() + Duration::from_secs(60 * 60);
        loop {
            if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
                return if status.success() {
                    Ok(())
                } else {
                    Err(format!("{} завершился с кодом {}. Проверьте конфигурацию инструмента и доступность источника.", engine.executable(), status.code().unwrap_or(-1)))
                };
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Истекло время выполнения. Уже загруженные файлы оставлены в папке.".into());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }).await.map_err(|error| error.to_string())?
}
