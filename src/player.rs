use rand::seq::SliceRandom;
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink};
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

#[derive(Default)]
pub struct Audio {
    pub sink: Option<Sink>,
    stream: Option<OutputStream>,
}
impl Audio {
    pub fn play(&mut self, path: &Path, volume: f32) -> Result<(), String> {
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
        sink.append(decoder);
        self.sink = Some(sink);
        Ok(())
    }
    pub fn seek(&self, seconds: f64) -> Result<(), String> {
        if let Some(s) = &self.sink {
            s.try_seek(Duration::from_secs_f64(seconds.max(0.)))
                .map_err(|_| "Для этого файла перемотка недоступна")?;
        }
        Ok(())
    }
}
