use serde::Serialize;

// 100 summaries per second, never store full-track PCM or return it to the UI.
const HZ: usize = 100;
const MAX_SECONDS: usize = 2 * 60 * 60;
const MAX_PEAKS: usize = 1600;

#[derive(Debug, Serialize)]
pub struct Beat {
    pub bpm: f64,
    pub offset: f64,
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub time: f64,
    pub rising: bool,
}

#[derive(Debug, Serialize)]
pub struct Waveform {
    pub duration: f64,
    pub peaks: Vec<u8>,
    pub beat: Option<Beat>,
    pub changes: Vec<Change>,
}

pub struct Envelope {
    rate: u32,
    frames: u64,
    phase: u32,
    count: u32,
    energy: f64,
    peak: f32,
    windows: Vec<(f32, f32)>,
}

impl Envelope {
    pub fn new(rate: u32) -> Self {
        Self {
            rate,
            frames: 0,
            phase: 0,
            count: 0,
            energy: 0.,
            peak: 0.,
            windows: vec![],
        }
    }
    pub fn push(&mut self, pcm: &[f32], channels: usize) -> Result<(), String> {
        for frame in pcm.chunks_exact(channels) {
            let mut sq = 0.0;
            for &sample in frame {
                if !sample.is_finite() {
                    return Err("Повреждённые аудиоданные.".into());
                }
                let s = sample.clamp(-1., 1.);
                self.peak = self.peak.max(s.abs());
                sq += s * s;
            }
            self.energy += (sq / channels as f32) as f64;
            self.count += 1;
            self.frames += 1;
            self.phase += HZ as u32;
            if self.phase >= self.rate {
                self.phase -= self.rate;
                self.flush();
            }
        }
        if self.frames > MAX_SECONDS as u64 * self.rate as u64 {
            return Err("Анализ доступен для треков длительностью до 2 часов.".into());
        }
        Ok(())
    }
    fn flush(&mut self) {
        if self.count > 0 {
            self.windows
                .push((self.peak, (self.energy / self.count as f64) as f32));
            self.energy = 0.;
            self.peak = 0.;
            self.count = 0;
        }
    }
    pub fn finish(mut self) -> Result<Waveform, String> {
        self.flush();
        let n = self.windows.len();
        if n == 0 {
            return Err("В файле нет аудиоданных.".into());
        }
        let bins = n.min(MAX_PEAKS);
        let mut peaks = vec![0; bins];
        for (i, &(peak, _)) in self.windows.iter().enumerate() {
            let bin = i * bins / n;
            peaks[bin] = peaks[bin].max((peak * 255.).round() as u8);
        }
        Ok(Waveform {
            duration: self.frames as f64 / self.rate as f64,
            peaks,
            beat: tempo(&self.windows),
            changes: changes(&self.windows),
        })
    }
}

// Positive changes in RMS give an inexpensive onset envelope. Correlate lags
// in the DJ tempo range, then refine period/phase on actual onset positions.
fn tempo(w: &[(f32, f32)]) -> Option<Beat> {
    let n = w.len().min(HZ * 180);
    if n < HZ * 8 {
        return None;
    }
    let mut onset = Vec::with_capacity(n);
    let mut prev = 0.;
    for &(_, energy) in &w[..n] {
        let rms = energy.sqrt();
        onset.push((rms - prev - 0.001).max(0.) as f64);
        prev = rms;
    }
    let power = onset.iter().map(|x| x * x).sum::<f64>();
    if power < 0.002 {
        return None;
    }
    // Local maximum over a small tolerance makes slightly swung beats usable.
    let mut best = (0., 0);
    for lag in 33..=80 {
        let mut score = 0.;
        for i in lag + 1..n - 1 {
            score += onset[i]
                * onset[i - lag]
                    .max(onset[i - lag - 1] * 0.85)
                    .max(onset[i - lag + 1] * 0.85);
        }
        score /= power;
        if score > best.0 {
            best = (score, lag);
        }
    }
    if best.0 < 0.30 {
        return None;
    }

    let strongest = onset.iter().copied().fold(0., f64::max);
    let events: Vec<_> = (1..n - 1)
        .filter(|&i| {
            onset[i] > strongest * 0.06 && onset[i] >= onset[i - 1] && onset[i] > onset[i + 1]
        })
        .collect();
    if events.len() < 8 {
        return None;
    }
    let total: f64 = events.iter().map(|&i| onset[i]).sum();
    let mut best_phase = (0., 0., 0.);
    const BINS: usize = 24;
    for delta in -40..=40 {
        let lag = best.1 as f64 + delta as f64 / 32.;
        let mut hist = [0.; BINS];
        for &i in &events {
            let bin = ((i as f64 / lag).fract() * BINS as f64).round() as usize % BINS;
            hist[bin] += onset[i];
        }
        for i in 0..BINS {
            let votes = hist[i] + 0.8 * (hist[(i + BINS - 1) % BINS] + hist[(i + 1) % BINS]);
            if votes > best_phase.0 {
                best_phase = (votes, lag, i as f64 / BINS as f64);
            }
        }
    }
    let (votes, lag, phase) = best_phase;
    if votes < 0.25 * total {
        return None;
    }
    let phase_ticks = phase * lag;
    let first = *events.iter().find(|&&i| {
        let cycles = (i as f64 - phase_ticks) / lag;
        (cycles - cycles.round()).abs() < 0.10
    })? as f64;
    let offset = (phase_ticks + ((first - phase_ticks) / lag).round() * lag).max(0.) / HZ as f64;
    Some(Beat {
        bpm: 60. * HZ as f64 / lag,
        offset,
    })
}

// Compare mean power on either side of each candidate. Keep separated, audible
// level shifts, not guessed musical labels such as "chorus" or "drop".
fn changes(w: &[(f32, f32)]) -> Vec<Change> {
    const SPAN: usize = HZ * 2;
    if w.len() <= SPAN * 2 {
        return vec![];
    }
    let mut prefix = vec![0.0f64; w.len() + 1];
    let peak = w.iter().map(|x| x.1).fold(0., f32::max);
    for (i, row) in w.iter().enumerate() {
        prefix[i + 1] = prefix[i] + row.1 as f64;
    }
    let mut marks: Vec<(usize, f64)> = vec![];
    for i in (SPAN..w.len() - SPAN).step_by(HZ / 4) {
        let before = (prefix[i] - prefix[i - SPAN]) / SPAN as f64;
        let after = (prefix[i + SPAN] - prefix[i]) / SPAN as f64;
        if before.max(after) < (peak as f64 * 0.0001).max(1e-8) {
            continue;
        }
        let db = 10. * ((after + 1e-8) / (before + 1e-8)).log10();
        if db.abs() < 5. {
            continue;
        }
        if let Some(last) = marks.last_mut() {
            if i - last.0 < HZ * 4 {
                if db.abs() > last.1.abs() {
                    *last = (i, db);
                }
                continue;
            }
        }
        marks.push((i, db));
    }
    marks.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
    marks.truncate(48);
    marks.sort_by_key(|x| x.0);
    marks
        .into_iter()
        .map(|(i, db)| Change {
            time: i as f64 / HZ as f64,
            rising: db > 0.,
        })
        .collect()
}
