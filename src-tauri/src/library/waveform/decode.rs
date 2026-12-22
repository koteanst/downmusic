use super::signal::{Envelope, Waveform};
use std::{fs::File, path::Path};
use symphonia::core::{
    formats::{probe::Hint, TrackType},
    io::MediaSourceStream,
};

pub fn decode_file(path: &Path, cancelled: impl Fn() -> bool) -> Result<Waveform, String> {
    let file = File::open(path).map_err(|_| "Не удалось открыть файл.")?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe()
        .probe(&hint, mss, Default::default(), Default::default())
        .map_err(|_| "Неизвестный или повреждённый формат аудио.")?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or("В файле нет аудиодорожки.")?;
    let id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or("Неизвестный кодек.")?;
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &Default::default())
        .map_err(|_| "Кодек не поддерживается.")?;
    let mut envelope = None;
    let mut sample_rate = None;
    let mut pcm = Vec::<f32>::new();
    loop {
        if cancelled() {
            return Err("Анализ отменён.".into());
        }
        let Some(packet) = format
            .next_packet()
            .map_err(|_| "Не удалось прочитать аудиоданные.")?
        else {
            break;
        };
        if packet.track_id != id {
            continue;
        }
        let buf = decoder
            .decode(&packet)
            .map_err(|_| "Ошибка декодирования аудио.")?;
        let rate = buf.spec().rate();
        let channels = buf.spec().channels().count();
        if !(100..=768000).contains(&rate)
            || !(1..=64).contains(&channels)
            || sample_rate.is_some_and(|r| r != rate)
        {
            return Err("Неподдерживаемые параметры аудиодорожки.".into());
        }
        sample_rate = Some(rate);
        buf.copy_to_vec_interleaved(&mut pcm);
        envelope
            .get_or_insert_with(|| Envelope::new(rate))
            .push(&pcm, channels)?;
    }
    envelope.ok_or("В файле нет аудиоданных.")?.finish()
}
