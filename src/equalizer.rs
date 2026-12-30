use rodio::{Source, source::SeekError};
use serde::{Deserialize, Serialize};
use std::{
    f64::consts::TAU,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

pub const FREQUENCIES: [u32; 10] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const N: usize = FREQUENCIES.len();
type Gains = [i8; N];

#[derive(Default, Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub enabled: bool,
    pub gains: Gains,
    pub custom: Gains,
}

impl Settings {
    pub fn normalized(mut self) -> Self {
        for gain in self.gains.iter_mut().chain(&mut self.custom) {
            *gain = (*gain).clamp(-12, 12);
        }
        self
    }
}

// One atomic snapshot per curve. The audio thread never waits for the UI.
// Five bits per band store signed dB as an offset; zero means bypass.
#[derive(Clone, Default)]
pub struct Control(Arc<AtomicU64>);

impl Control {
    pub fn set(&self, settings: Settings) {
        let gains = settings.normalized().gains;
        let mut word = 0;
        if settings.enabled && gains != [0; N] {
            for (i, db) in gains.into_iter().enumerate() {
                word |= ((db + 12) as u64) << (5 * i);
            }
            // All bands at -12 dB must remain distinct from bypass.
            word |= 1 << (5 * N);
        }
        self.0.store(word, Ordering::Relaxed);
    }

    pub fn wrap<S: Source>(&self, input: S) -> Equalized<S> {
        let rate = input.sample_rate();
        let channels = input.channels() as usize;
        let word = self.0.load(Ordering::Relaxed);
        let filters = coefficients(rate, word);
        Equalized {
            input,
            control: self.clone(),
            rate,
            word,
            filters,
            target: filters,
            history: vec![[History::default(); N]; channels],
            channel: 0,
            remaining: 0,
            until_check: 0,
            wet: f64::from(word != 0),
        }
    }
}

// Peaking biquads, Q ≈ sqrt(2) for octave spacing. Filter the difference
// from the dry input, so unity gain has an exact zero residual.
#[derive(Default, Clone, Copy)]
struct Filter {
    gain: f64,
    a1: f64,
    a2: f64,
}

fn coefficients(rate: u32, word: u64) -> [Filter; N] {
    std::array::from_fn(|i| {
        let hz = FREQUENCIES[i];
        if 2 * hz >= rate {
            return Filter::default();
        }
        let db = if word == 0 {
            0.0
        } else {
            ((word >> (5 * i)) & 31) as f64 - 12.0
        };
        let a = 10.0_f64.powf(db / 40.);
        let (sin, cos) = (TAU * hz as f64 / rate as f64).sin_cos();
        let alpha = sin / (2. * std::f64::consts::SQRT_2);
        let a0 = 1. + alpha / a;
        Filter {
            gain: alpha * (a - 1. / a) / a0,
            a1: -2. * cos / a0,
            a2: (1. - alpha / a) / a0,
        }
    })
}

#[derive(Default, Clone, Copy)]
struct History {
    x1: f64,
    x2: f64,
    d1: f64,
    d2: f64,
}

impl History {
    fn process(&mut self, f: &Filter, x: f64) -> f64 {
        let d = f.gain * (x - self.x2) - f.a1 * self.d1 - f.a2 * self.d2;
        self.x2 = self.x1;
        self.x1 = x;
        self.d2 = self.d1;
        self.d1 = d;
        x + d
    }
}

pub struct Equalized<S> {
    input: S,
    control: Control,
    rate: u32,
    word: u64,
    filters: [Filter; N],
    target: [Filter; N],
    history: Vec<[History; N]>,
    channel: usize,
    remaining: u32,
    until_check: u32,
    wet: f64,
}

impl<S: Source> Equalized<S> {
    fn reset(&mut self) {
        self.rate = self.input.sample_rate();
        self.history
            .resize(self.input.channels() as usize, [History::default(); N]);
        self.history.fill([History::default(); N]);
        self.channel = 0;
        self.word = self.control.0.load(Ordering::Relaxed);
        self.wet = f64::from(self.word != 0);
        self.filters = coefficients(self.rate, self.word);
        self.target = self.filters;
        self.remaining = 0;
        self.until_check = 0;
    }

    fn begin_frame(&mut self) {
        if self.until_check == 0 {
            self.until_check = 64;
            let word = self.control.0.load(Ordering::Relaxed);
            if word != self.word {
                self.target = coefficients(self.rate, word);
                self.word = word;
                self.remaining = (self.rate / 50).max(1); // 20 ms ramp
            }
        }
        self.until_check -= 1;
        if self.remaining > 0 {
            let step = 1. / self.remaining as f64;
            self.wet += (f64::from(self.word != 0) - self.wet) * step;
            for (f, t) in self.filters.iter_mut().zip(&self.target) {
                f.gain += (t.gain - f.gain) * step;
                f.a1 += (t.a1 - f.a1) * step;
                f.a2 += (t.a2 - f.a2) * step;
            }
            self.remaining -= 1;
            if self.remaining == 0 && self.word == 0 {
                self.history.fill([History::default(); N]);
            }
        }
    }
}

impl<S: Source> Iterator for Equalized<S> {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        let sample = self.input.next()?;
        if self.channel == 0 {
            if self.rate != self.input.sample_rate()
                || self.history.len() != self.input.channels() as usize
            {
                self.reset();
            }
            self.begin_frame();
        }
        let channel = self.channel;
        self.channel += 1;
        if self.channel == self.history.len() {
            self.channel = 0;
        }
        if self.word == 0 && self.remaining == 0 {
            return Some(sample);
        }
        let mut y = sample as f64;
        for (history, filter) in self.history[channel].iter_mut().zip(&self.filters) {
            y = history.process(filter, y);
        }
        // Round off peaks above 95% of full scale instead of hard clipping.
        if y.abs() > 0.95 {
            y = y.signum() * (0.95 + 0.05 * ((y.abs() - 0.95) / 0.05).tanh());
        }
        Some((sample as f64 + self.wet * (y - sample as f64)) as f32)
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        self.input.size_hint()
    }
}

impl<S: Source> Source for Equalized<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.input.current_span_len()
    }
    fn channels(&self) -> u16 {
        self.input.channels()
    }
    fn sample_rate(&self) -> u32 {
        self.input.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.input.total_duration()
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.input.try_seek(pos)?;
        self.reset();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;

    fn tone(rate: u32, frequency: u32) -> Vec<f32> {
        (0..rate)
            .map(|i| (0.1 * (TAU * frequency as f64 * i as f64 / rate as f64).sin()) as f32)
            .collect()
    }
    fn curve(band: usize, db: i8) -> Settings {
        let mut settings = Settings {
            enabled: true,
            ..Default::default()
        };
        settings.gains[band] = db;
        settings
    }

    #[test]
    fn center_gains_match_decibels() {
        let control = Control::default();
        for (i, hz) in FREQUENCIES.into_iter().enumerate() {
            for gain in [-12, 6] {
                control.set(curve(i, gain));
                let input = tone(48000, hz);
                let output: Vec<_> = control
                    .wrap(SamplesBuffer::new(1, 48000, input.clone()))
                    .collect();
                let power = |x: &[f32]| x[24000..].iter().map(|&s| (s as f64).powi(2)).sum::<f64>();
                let db = 10. * (power(&output) / power(&input)).log10();
                assert!((db - gain as f64).abs() < 0.05, "{hz} Hz, {gain} dB: {db}");
            }
        }
    }

    #[test]
    fn live_changes_keep_stereo_separate_and_bypass_exact() {
        let control = Control::default();
        let data: Vec<_> = tone(44100, 1000)
            .into_iter()
            .flat_map(|x| [x, 0.])
            .collect();
        let mut stream = control.wrap(SamplesBuffer::new(2, 44100, data.clone()));
        assert_eq!(stream.by_ref().take(4000).collect::<Vec<_>>(), data[..4000]);
        control.set(curve(5, 6));
        let wet: Vec<_> = stream.by_ref().take(8000).collect();
        assert!(wet.iter().skip(1).step_by(2).all(|s| *s == 0.));
        assert!(wet[4000..].iter().any(|s| *s > 0.19));
        assert!(
            wet.windows(3)
                .step_by(2)
                .all(|p| (p[2] - p[0]).abs() < 0.04)
        );
        control.set(Settings::default());
        let after: Vec<_> = stream.skip(4000).collect();
        assert_eq!(after, data[16000..]);
    }

    #[test]
    fn seek_discards_filter_history_and_high_bands_respect_nyquist() {
        let control = Control::default();
        let mut input = vec![0.; 16000];
        input[0] = 0.5;
        control.set(curve(8, 12));
        let output: Vec<_> = control
            .wrap(SamplesBuffer::new(1, 16000, input.clone()))
            .collect();
        assert_eq!(output, input);
        control.set(curve(0, 12));
        let mut stream = control.wrap(SamplesBuffer::new(1, 16000, input));
        assert!(stream.by_ref().take(12).last().unwrap().abs() > 0.);
        stream.try_seek(Duration::from_millis(500)).unwrap();
        assert!(stream.all(|s| s == 0.));
    }

    #[test]
    fn extreme_boosts_remain_finite_and_limited() {
        let control = Control::default();
        control.set(Settings {
            enabled: true,
            gains: [12; N],
            ..Default::default()
        });
        let input: Vec<_> = tone(48000, 125).into_iter().map(|x| 10. * x).collect();
        let mut stream = control.wrap(SamplesBuffer::new(1, 48000, input));
        assert!(stream.all(|s| s.is_finite() && s.abs() <= 1.));
    }
}
