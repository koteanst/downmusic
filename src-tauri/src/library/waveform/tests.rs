use super::decode_file;
use std::io::Write;

// Generate PCM locally: stereo impulses in opposite polarity, with a much louder
// second half. A mono sum would erase this track completely.
fn wav(seconds: usize, pulse: bool) -> tempfile::NamedTempFile {
    pulse_wav(seconds, pulse, 4000)
}

fn pulse_wav(seconds: usize, pulse: bool, beat_frames: usize) -> tempfile::NamedTempFile {
    let rate = 8000u32;
    let frames = seconds * rate as usize;
    let data_len = (frames * 4) as u32;
    let mut file = tempfile::Builder::new().suffix(".wav").tempfile().unwrap();
    let mut header = b"RIFF".to_vec();
    header.extend((36 + data_len).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(16u32.to_le_bytes());
    header.extend(1u16.to_le_bytes());
    header.extend(2u16.to_le_bytes());
    header.extend(rate.to_le_bytes());
    header.extend((rate * 4).to_le_bytes());
    header.extend(4u16.to_le_bytes());
    header.extend(16u16.to_le_bytes());
    header.extend(b"data");
    header.extend(data_len.to_le_bytes());
    file.write_all(&header).unwrap();
    let mut data = Vec::with_capacity(data_len as usize);
    for n in 0..frames {
        let v: i16 = if pulse && (2000..2240).contains(&(n % beat_frames)) {
            if n < frames / 2 {
                2000
            } else {
                16000
            }
        } else {
            0
        };
        data.extend(v.to_le_bytes());
        data.extend((-v).to_le_bytes());
    }
    file.write_all(&data).unwrap();
    file
}

#[test]
fn decode_stereo_fixture_into_real_peaks_tempo_and_energy_changes() {
    let f = wav(48, true);
    let wave = decode_file(f.path(), || false).unwrap();
    assert!((wave.duration - 48.0).abs() < 0.01);
    assert!(wave.peaks.len() <= 1800);
    assert!(wave.peaks.iter().any(|&p| p == 0));
    assert!(wave.peaks.iter().any(|&p| p >= 120));
    let beat = wave.beat.unwrap();
    assert!((beat.bpm - 120.0).abs() < 0.5, "{}", beat.bpm);
    assert!((beat.offset - 0.25).abs() < 0.04, "{}", beat.offset);
    assert!(wave
        .changes
        .iter()
        .any(|c| (c.time - 24.0).abs() < 2.0 && c.rising));
}

#[test]
fn silence_has_no_beat_or_changes() {
    let f = wav(18, false);
    let wave = decode_file(f.path(), || false).unwrap();
    assert!(wave.beat.is_none());
    assert!(wave.changes.is_empty());
    assert!(wave.peaks.iter().all(|&p| p == 0));
}

#[test]
fn reject_corrupt_and_superseded_files() {
    let mut f = tempfile::NamedTempFile::new().unwrap();
    f.write_all(b"not audio").unwrap();
    assert!(decode_file(f.path(), || false).is_err());
    let f = wav(5, true);
    assert!(decode_file(f.path(), || true).is_err());
}

#[test]
fn refine_fractional_lag_for_house_tempo() {
    // At 100 analysis windows/s, 128 BPM has a non-integer period of 46.875.
    let f = pulse_wav(64, true, 3750);
    let wave = decode_file(f.path(), || false).unwrap();
    let bpm = wave.beat.unwrap().bpm;
    assert!((bpm - 128.).abs() < 0.3, "{bpm}");
}

#[test]
fn short_clip_still_gets_a_waveform_without_a_grid() {
    let f = wav(2, true);
    let wave = decode_file(f.path(), || false).unwrap();
    assert!(wave.peaks.iter().any(|&v| v > 0));
    assert!(wave.beat.is_none());
}
