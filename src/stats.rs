use crate::library::Track;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

unsafe extern "C" {
    fn listening_day() -> u32;
}

#[derive(Default, Serialize, Deserialize)]
struct Total {
    ms: u64,
    plays: u64,
}

#[derive(Serialize, Deserialize)]
struct Song {
    title: String,
    artist: String,
    album: String,
    genre: String,
    #[serde(default, rename = "albumArtist")]
    album_artist: String,
}

#[derive(Default, Serialize, Deserialize)]
struct History {
    songs: BTreeMap<String, Song>,
    days: BTreeMap<u32, BTreeMap<String, Total>>,
}

struct Session {
    id: String,
    position: u64,
    heard: u64,
    threshold: u64,
}

pub struct Stats {
    file: PathBuf,
    history: History,
    active: Option<Session>,
    pending: u64,
    failed: bool,
}
impl Stats {
    pub fn load(library: &Path) -> Self {
        let file = library.with_extension("listening.json");
        let data = match fs::read(&file) {
            Ok(raw) => serde_json::from_slice(&raw).ok(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(History::default()),
            _ => None,
        };
        Self {
            file,
            failed: data.is_none(),
            history: data.unwrap_or_default(),
            active: None,
            pending: 0,
        }
    }
    pub fn begin(&mut self, t: &Track) {
        self.history.songs.insert(
            t.id.clone(),
            Song {
                title: t.title.clone(),
                artist: t.artist.clone(),
                album: t.album.clone(),
                album_artist: t.tags.get("albumArtist").cloned().unwrap_or_default(),
                genre: t.tags.get("genre").cloned().unwrap_or_default(),
            },
        );
        self.active = Some(Session {
            id: t.id.clone(),
            position: 0,
            heard: 0,
            threshold: if t.seconds > 0. {
                (t.seconds * 500.).clamp(1., 30000.) as u64
            } else {
                30000
            },
        });
    }
    pub fn reposition(&mut self, ms: u64) {
        if let Some(s) = &mut self.active {
            s.position = ms;
        }
    }
    pub fn sample(&mut self, ms: u64) {
        if self.active.as_ref().is_some_and(|s| ms != s.position) {
            self.record(ms, unsafe { listening_day() });
        }
    }
    fn record(&mut self, ms: u64, day: u32) {
        let Some(s) = &mut self.active else { return };
        let delta = ms.saturating_sub(s.position);
        s.position = ms;
        if delta == 0 {
            return;
        }
        let total = self
            .history
            .days
            .entry(day)
            .or_default()
            .entry(s.id.clone())
            .or_default();
        total.ms += delta;
        if s.heard < s.threshold && s.heard + delta >= s.threshold {
            total.plays += 1;
        }
        s.heard += delta;
        self.pending += delta;
        if self.pending >= 30000 {
            self.flush();
        }
    }
    pub fn flush(&mut self) {
        if self.pending == 0 || self.failed {
            return;
        }
        let tmp = self.file.with_extension("tmp");
        let save = || -> std::io::Result<()> {
            fs::create_dir_all(self.file.parent().unwrap())?;
            fs::write(&tmp, serde_json::to_vec(&self.history)?)?;
            fs::rename(tmp, &self.file)
        };
        self.pending = 0;
        if save().is_err() {
            self.failed = true;
        }
    }
    pub fn report(&self) -> serde_json::Value {
        serde_json::json!({"stats":self.history,"statsError":self.failed})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_once_across_pause_seek_and_midnight() {
        let path = std::env::temp_dir().join(format!("stats-{}.json", rand::random::<u64>()));
        let mut stats = Stats::load(&path);
        let mut t = crate::library::demos(Path::new(".")).remove(0);
        t.seconds = 200.;
        stats.begin(&t);
        stats.record(12000, 20261231);
        stats.record(12000, 20261231);
        stats.reposition(100000);
        stats.record(118000, 20270101);
        stats.reposition(0);
        stats.record(31000, 20270101);
        t.seconds = 10.;
        stats.begin(&t);
        stats.record(5000, 20270101);
        stats.flush();
        let recovered = Stats::load(&path);
        let days = &recovered.history.days;
        assert_eq!(days[&20261231][&t.id].ms, 12000);
        assert_eq!(days[&20261231][&t.id].plays, 0);
        assert_eq!(days[&20270101][&t.id].plays, 2);
        assert_eq!(days[&20270101][&t.id].ms, 54000);
        fs::remove_file(recovered.file).unwrap();
    }
}
