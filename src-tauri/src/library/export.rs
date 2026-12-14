use super::{index::AudioFields, io_error};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
pub struct ExportRow {
    #[serde(flatten)]
    fields: AudioFields,
    path: Option<String>,
    source: Option<String>,
    format: Option<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Title,
    Artist,
    Album,
    Duration,
    Bitrate,
    SampleRate,
    Genre,
    Year,
    Comment,
    Bpm,
    Camelot,
    MusicalKey,
    Path,
    Source,
    Format,
}

impl Field {
    fn value(self, row: &ExportRow) -> (&'static str, Value) {
        let fields = &row.fields;
        match self {
            Self::Title => ("title", json!(fields.title)),
            Self::Artist => ("artist", json!(fields.artist)),
            Self::Album => ("album", json!(fields.album)),
            Self::Bitrate => ("bitrate_kbps", json!(fields.bitrate)),
            Self::SampleRate => ("sample_rate_hz", json!(fields.sample_rate)),
            Self::Duration => ("duration_seconds", json!(fields.duration)),
            Self::Genre => ("genre", json!(fields.genre)),
            Self::Year => ("year", json!(fields.year)),
            Self::Comment => ("comment", json!(fields.comment)),
            Self::Bpm => ("bpm", json!(fields.bpm)),
            Self::Camelot => ("camelot", json!(fields.camelot)),
            Self::MusicalKey => ("musical_key", json!(fields.musical_key)),
            Self::Path => ("path", json!(row.path)),
            Self::Source => ("source", json!(row.source)),
            Self::Format => ("format", json!(row.format)),
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Json,
    Txt,
    Csv,
    Tsv,
    M3u8,
}

fn cell(value: Value) -> String {
    match value {
        Value::String(value) => value,
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn line(value: &str) -> String {
    value.replace(['\n', '\r', '\t'], " ")
}

fn render(
    format: Format,
    fields: &[Field],
    rows: &[ExportRow],
    root: Option<&Path>,
) -> Result<Vec<u8>, String> {
    if rows.is_empty() || (fields.is_empty() && !matches!(format, Format::M3u8)) {
        return Err("Выберите треки и поля для экспорта.".into());
    }
    match format {
        Format::Json => {
            let objects: Vec<Map<String, Value>> = rows
                .iter()
                .map(|row| {
                    fields
                        .iter()
                        .map(|field| {
                            let (name, value) = field.value(row);
                            (name.into(), value)
                        })
                        .collect()
                })
                .collect();
            let mut output =
                serde_json::to_vec_pretty(&objects).map_err(|error| error.to_string())?;
            output.push(b'\n');
            Ok(output)
        }
        Format::Txt => Ok(rows
            .iter()
            .map(|row| {
                fields
                    .iter()
                    .map(|field| line(&cell(field.value(row).1)))
                    .collect::<Vec<_>>()
                    .join(" | ")
            })
            .collect::<Vec<_>>()
            .join("\r\n")
            .into_bytes()),
        Format::Csv | Format::Tsv => {
            let delimiter = if matches!(format, Format::Tsv) {
                b'\t'
            } else {
                b','
            };
            let mut writer = csv::WriterBuilder::new()
                .delimiter(delimiter)
                .from_writer(vec![0xef, 0xbb, 0xbf]);
            writer
                .write_record(fields.iter().map(|field| field.value(&rows[0]).0))
                .map_err(|error| error.to_string())?;
            for row in rows {
                writer
                    .write_record(fields.iter().map(|field| {
                        let value = field.value(row).1;
                        let is_text = value.is_string();
                        let text = cell(value);
                        if is_text && text.trim_start().starts_with(['=', '+', '-', '@']) {
                            format!("'{text}")
                        } else {
                            text
                        }
                    }))
                    .map_err(|error| error.to_string())?;
            }
            writer.into_inner().map_err(|error| error.to_string())
        }
        Format::M3u8 => {
            let root = root.ok_or("Выберите папку с локальными аудиофайлами.")?;
            let mut output = String::from("#EXTM3U\r\n");
            for row in rows {
                let relative = row
                    .path
                    .as_deref()
                    .ok_or("В плейлисте есть трек без локального файла.")?;
                super::index::resolve(root, Path::new(relative))?;
                let path = root.join(relative).to_string_lossy().into_owned();
                if path.contains(['\r', '\n']) {
                    return Err("Путь содержит перенос строки.".into());
                }
                let fields = &row.fields;
                output.push_str(&format!(
                    "#EXTINF:{},{} - {}\r\n{}\r\n",
                    fields.duration,
                    line(&fields.artist),
                    line(&fields.title),
                    path
                ));
            }
            Ok(output.into_bytes())
        }
    }
}

#[tauri::command]
pub async fn export_tracks(
    destination: PathBuf,
    format: Format,
    fields: Vec<Field>,
    rows: Vec<ExportRow>,
    root: Option<PathBuf>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !destination.is_absolute() {
            return Err("Укажите файл для сохранения.".into());
        }
        let bytes = render(format, &fields, &rows, root.as_deref())?;
        let mut file =
            tempfile::NamedTempFile::new_in(destination.parent().ok_or("Недопустимый путь.")?)
                .map_err(io_error)?;
        file.write_all(&bytes).map_err(io_error)?;
        file.persist(destination)
            .map_err(|error| io_error(error.error))?;
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialize_only_selected_fields_and_keep_text_one_line_per_track() {
        let rows: Vec<ExportRow> = serde_json::from_value(json!([
            {"title": "Ночной\nсэт", "artist": "=A1", "bpm": 128.5, "camelot": "8A"},
            {"title": "Second", "artist": "Artist"}
        ]))
        .unwrap();
        let fields = [Field::Title, Field::Bpm, Field::Camelot];
        let data: Value =
            serde_json::from_slice(&render(Format::Json, &fields, &rows, None).unwrap()).unwrap();
        assert_eq!(
            data[0],
            json!({"title": "Ночной\nсэт", "bpm": 128.5, "camelot": "8A"})
        );
        assert_eq!(data[1]["bpm"], Value::Null);
        let plain = String::from_utf8(render(Format::Txt, &fields, &rows, None).unwrap()).unwrap();
        assert_eq!(plain.lines().count(), 2);
        let csv =
            String::from_utf8(render(Format::Csv, &[Field::Artist], &rows, None).unwrap()).unwrap();
        assert!(csv.contains("'=A1"));
    }

    #[test]
    fn playlist_requires_existing_files_inside_the_library() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("mix.flac"), b"fixture").unwrap();
        let mut rows: Vec<ExportRow> = serde_json::from_value(
            json!([{"path":"mix.flac","title":"Track","artist":"Artist","duration":42}]),
        )
        .unwrap();
        let text = String::from_utf8(render(Format::M3u8, &[], &rows, Some(root.path())).unwrap())
            .unwrap();
        assert!(text.contains("#EXTINF:42,Artist - Track"));
        rows[0].path = Some("../mix.flac".into());
        assert!(render(Format::M3u8, &[], &rows, Some(root.path())).is_err());
    }
}
