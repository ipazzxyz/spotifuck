use rand::seq::SliceRandom;
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink, Source};
use serde::Serialize;
use std::{fs::File, path::Path, time::Duration};

#[derive(Default, Serialize, Clone, Debug)]
pub struct Queue {
    pub ids: Vec<String>,
    pub index: usize,
    pub name: String,
    #[serde(skip)]
    pub order: Vec<String>,
}
impl Queue {
    pub fn current(&self) -> Option<&str> {
        self.ids.get(self.index).map(String::as_str)
    }
    pub fn arrange(&mut self, shuffle: bool) {
        let current = self.current().map(String::from);
        self.ids.clone_from(&self.order);
        self.index = self
            .ids
            .iter()
            .position(|i| Some(i) == current.as_ref())
            .unwrap_or(0);
        if shuffle && !self.ids.is_empty() {
            self.ids.swap(0, self.index);
            self.index = 0;
            self.ids[1..].shuffle(&mut rand::rng());
        }
    }
    pub fn drop_tracks(&mut self, ids: Vec<String>, from: Option<usize>, before: usize) {
        let mut at = before.min(self.ids.len());
        if !self.ids.is_empty() {
            at = at.max(self.index + 1)
        }
        if let Some(i) = from {
            if i <= self.index || ids.len() != 1 || self.ids.get(i) != ids.first() {
                return;
            }
            self.remove_upcoming(i);
            if i < at {
                at -= 1
            }
        }
        let original = self.original_position(at).unwrap_or(self.order.len());
        self.order.splice(original..original, ids.iter().cloned());
        self.ids.splice(at..at, ids);
    }
    pub fn insert_next(&mut self, id: &str) {
        let next = (self.index + 1).min(self.ids.len());
        let original = self.original_position(self.index).map_or(0, |i| i + 1);
        self.ids.insert(next, id.into());
        self.order.insert(original, id.into());
    }
    // Match the same occurrence when a track was queued multiple times.
    fn original_position(&self, index: usize) -> Option<usize> {
        let id = self.ids.get(index)?;
        let occurrence = self.ids[..index].iter().filter(|s| *s == id).count();
        self.order
            .iter()
            .enumerate()
            .filter(|(_, s)| *s == id)
            .nth(occurrence)
            .map(|(i, _)| i)
    }
    pub fn remove_upcoming(&mut self, index: usize) {
        if index > self.index
            && let Some(original) = self.original_position(index)
        {
            self.ids.remove(index);
            self.order.remove(original);
        }
    }
    pub fn move_next(&mut self, index: usize) {
        if index > self.index + 1
            && let Some(id) = self.ids.get(index).cloned()
        {
            self.remove_upcoming(index);
            self.insert_next(&id);
        }
    }
    pub fn remove(&mut self, id: &str) {
        let before = self
            .ids
            .iter()
            .take(self.index)
            .filter(|s| s.as_str() == id)
            .count();
        self.ids.retain(|i| i != id);
        self.order.retain(|i| i != id);
        self.index = (self.index - before).min(self.ids.len().saturating_sub(1));
    }
    pub fn step(&mut self, back: bool, repeat: u8, ended: bool) -> bool {
        if self.ids.is_empty() {
            return false;
        }
        if ended && repeat == 2 {
            return true;
        }
        if back {
            self.index = if self.index == 0 && repeat == 1 {
                self.ids.len() - 1
            } else {
                self.index.saturating_sub(1)
            };
        } else if self.index + 1 < self.ids.len() {
            self.index += 1
        } else if repeat == 1 {
            self.index = 0
        } else {
            return false;
        }
        true
    }
}

use std::sync::{
    Arc,
    atomic::{AtomicU32, Ordering},
};

// Run the envelope on the audio thread so it also freezes when paused.
fn envelope(input: impl Source, command: Arc<AtomicU32>, fade_ms: u32) -> impl Source {
    let rate = input.sample_rate();
    let step_ms = (rate / 500) as f64 * 1000. / rate as f64;
    let mut elapsed = 0.;
    let mut gain = if fade_ms == 0 { 1. } else { 0. };
    let mut outgoing = None;
    input
        .amplify(1.)
        .stoppable()
        .periodic_access(Duration::from_millis(2), move |s| {
            let duration = command.load(Ordering::Relaxed);
            if duration == u32::MAX {
                gain = 1.;
                elapsed = fade_ms as f64;
            } else if duration > 0 {
                let start = *outgoing.get_or_insert_with(|| {
                    elapsed = 0.;
                    gain
                });
                let progress = (elapsed / duration as f64).min(1.);
                gain = start * (progress * std::f64::consts::FRAC_PI_2).cos();
                if progress >= 1. {
                    s.stop()
                }
            } else if fade_ms > 0 {
                gain = ((elapsed / fade_ms as f64).min(1.) * std::f64::consts::FRAC_PI_2).sin();
            }
            s.inner_mut().set_factor(gain as f32);
            elapsed += step_ms;
        })
}

#[derive(Default)]
pub struct Audio {
    pub sink: Option<Sink>,
    pub equalizer: crate::equalizer::Control,
    stream: Option<OutputStream>,
    pub outgoing: Option<Sink>,
    command: Arc<AtomicU32>,
    duration: Option<f64>,
}
impl Audio {
    pub fn stop(&mut self) {
        self.sink = None;
        self.outgoing = None;
    }
    pub fn volume(&self, value: f32) {
        for s in self.sink.iter().chain(&self.outgoing) {
            s.set_volume(value)
        }
    }
    pub fn toggle(&self) {
        let paused = self.sink.as_ref().is_some_and(Sink::is_paused);
        for s in self.sink.iter().chain(&self.outgoing) {
            if paused { s.play() } else { s.pause() }
        }
    }
    pub fn ready(&mut self, seconds: u8) -> bool {
        if self.outgoing.as_ref().is_some_and(Sink::empty) {
            self.outgoing = None
        }
        let (Some(s), Some(length)) = (&self.sink, self.duration) else {
            return false;
        };
        seconds > 0
            && self.outgoing.is_none()
            && !s.is_paused()
            && length - s.get_pos().as_secs_f64() <= (seconds as f64).min(length / 2.)
    }
    pub fn play(
        &mut self,
        path: &Path,
        volume: f32,
        seconds: u8,
        length: f64,
    ) -> Result<(), String> {
        let file = File::open(path).map_err(|_| "Файл недоступен. Проверьте путь к нему.")?;
        let decoder = Decoder::try_from(file).map_err(|_| "Не удалось декодировать трек")?;
        if self.stream.is_none() {
            self.stream = Some(
                OutputStreamBuilder::open_default_stream()
                    .map_err(|_| "Устройство вывода недоступно")?,
            );
        }
        let sink = Sink::connect_new(self.stream.as_ref().unwrap().mixer());
        sink.set_volume(volume);
        let duration = decoder
            .total_duration()
            .map(|d| d.as_secs_f64())
            .filter(|d| *d > 0.)
            .or((length > 0.).then_some(length));
        let mut overlap = (seconds as f64).min(duration.unwrap_or(f64::INFINITY) / 2.);
        if let Some(old) = &self.sink {
            if old.is_paused() || old.empty() {
                overlap = 0.
            }
            if let Some(end) = self.duration {
                overlap = overlap.min(end - old.get_pos().as_secs_f64())
            }
        } else {
            overlap = 0.
        }
        let ms = (overlap * 1000.) as u32;
        self.outgoing = None;
        if ms > 0 {
            self.command.store(ms, Ordering::Relaxed);
            self.outgoing = self.sink.take();
        }
        self.duration = duration;
        self.command = Arc::default();
        sink.append(envelope(
            self.equalizer.wrap(decoder),
            self.command.clone(),
            ms,
        ));
        self.sink = Some(sink);
        Ok(())
    }
    pub fn seek(&mut self, seconds: f64) -> Result<(), String> {
        if let Some(s) = &self.sink {
            s.try_seek(Duration::from_secs_f64(seconds.max(0.)))
                .map_err(|_| "Для этого файла перемотка недоступна")?;
            self.outgoing = None;
            self.command.store(u32::MAX, Ordering::Relaxed);
        }
        Ok(())
    }
}

#[test]
fn crossfade_is_equal_power_and_stops_outgoing_audio() {
    use rodio::buffer::SamplesBuffer;
    let input = || SamplesBuffer::new(1, 48000, vec![1.; 96000]);
    let command = Arc::new(AtomicU32::new(1000));
    let out: Vec<_> = envelope(input(), command, 0).collect();
    let incoming: Vec<_> = envelope(input(), Arc::default(), 1000).collect();
    assert_eq!(out.len(), 48000);
    assert_eq!(incoming[0], 0.);
    assert_eq!(incoming[48000], 1.);
    assert!((incoming[24000] - std::f32::consts::FRAC_1_SQRT_2).abs() < 0.001);
    for (x, y) in out.iter().zip(incoming) {
        assert!((x * x + y * y - 1.).abs() < 0.0001)
    }
}
