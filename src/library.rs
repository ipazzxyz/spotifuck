use lofty::{
    file::{AudioFile, TaggedFileExt},
    tag::Accessor,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize, Debug)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub seconds: f64,
    pub art: String,
    pub path: PathBuf,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Playlist {
    pub name: String,
    pub ids: Vec<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Library {
    pub tracks: Vec<Track>,
    pub lists: Vec<Playlist>,
    pub likes: Vec<String>,
    pub recent: Vec<String>,
    pub volume: f32,
    pub demo: bool,
    pub repeat: u8,
    pub shuffle: bool,
}
impl Default for Library {
    fn default() -> Self {
        Self {
            tracks: vec![],
            lists: vec![],
            likes: vec![],
            recent: vec![],
            volume: 0.65,
            demo: true,
            repeat: 0,
            shuffle: false,
        }
    }
}

impl Library {
    pub fn load(file: &Path) -> io::Result<Self> {
        match fs::read(file) {
            Ok(data) => Ok(serde_json::from_slice(&data)?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save(&self, file: &Path) -> io::Result<()> {
        let temp = file.with_extension("tmp");
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(&temp, serde_json::to_vec(self)?)?;
        fs::rename(temp, file)
    }
    pub fn forget(&mut self, id: &str) {
        self.tracks.retain(|t| t.id != id);
        self.likes.retain(|i| i != id);
        self.recent.retain(|i| i != id);
        for list in &mut self.lists {
            list.ids.retain(|i| i != id);
        }
    }
}

pub fn demos(root: &Path) -> Vec<Track> {
    [
        ("Night Lines", "Neon Drift", 23),
        ("Soft Focus", "Mellow Tapes", 25),
        ("Afterglow", "Vesper", 23),
        ("Cold Front", "Northern Echo", 23),
        ("Daybreak", "Casa Sol", 21),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (title, artist, d))| Track {
        id: format!("d{i}"),
        path: root.join(format!("demo/{i}.wav")),
        title: title.into(),
        artist: artist.into(),
        album: "Spotifuck Sessions".into(),
        seconds: d as f64,
        art: i.to_string(),
    })
    .collect()
}

pub fn valid_key(key: &str) -> bool {
    key.len() == 21
        && key.starts_with('l')
        && key.ends_with(".jpg")
        && key.as_bytes()[1..17].iter().all(u8::is_ascii_hexdigit)
}

fn thumbnail(data: &[u8], covers: &Path, id: &str) -> Option<String> {
    let img = image::load_from_memory(data)
        .ok()?
        .thumbnail(400, 400)
        .into_rgb8();
    let mut jpg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg, 85)
        .encode_image(&img)
        .ok()?;
    fs::create_dir_all(covers).ok()?;
    let key = format!("{id}.jpg");
    fs::write(covers.join(&key), jpg).ok()?;
    Some(key)
}

fn read_track(path: PathBuf, covers: &Path) -> Option<Track> {
    let file = lofty::read_from_path(&path).ok()?;
    let tag = file.primary_tag().or_else(|| file.first_tag());
    let title = tag
        .and_then(|t| t.title())
        .map(|s| s.into_owned())
        .unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into()
        });
    let artist = tag
        .and_then(|t| t.artist())
        .map(|s| s.into_owned())
        .unwrap_or_else(|| "Неизвестный исполнитель".into());
    let album = tag
        .and_then(|t| t.album())
        .map(|s| s.into_owned())
        .unwrap_or_else(|| "Неизвестный альбом".into());
    let id = format!("l{:016x}", rand::random::<u64>());
    let art = tag
        .and_then(|t| t.pictures().first())
        .and_then(|p| thumbnail(p.data(), covers, &id))
        .unwrap_or_default();
    Some(Track {
        id,
        title,
        artist,
        album,
        art,
        path,
        seconds: file.properties().duration().as_secs_f64(),
    })
}

pub struct Import {
    pub added: Vec<Track>,
    pub skipped: usize,
}
pub fn scan(mut paths: Vec<PathBuf>, mut known: HashSet<PathBuf>, covers: &Path) -> Import {
    let mut result = Import {
        added: vec![],
        skipped: 0,
    };
    while let Some(path) = paths.pop() {
        let Ok(path) = path.canonicalize() else {
            result.skipped += 1;
            continue;
        };
        if !known.insert(path.clone()) {
            continue;
        }
        if path.is_dir() {
            match path.read_dir() {
                Ok(entries) => paths.extend(
                    entries
                        .flatten()
                        .filter(|e| {
                            !e.file_name().to_string_lossy().starts_with('.')
                                && !e.path().is_symlink()
                        })
                        .map(|e| e.path()),
                ),
                Err(_) => result.skipped += 1,
            }
            continue;
        }
        let ext = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        if path.is_file()
            && matches!(
                ext.as_str(),
                "mp3" | "flac" | "wav" | "m4a" | "ogg" | "aif" | "aiff" | "mp4"
            )
        {
            match read_track(path, covers) {
                Some(t) => result.added.push(t),
                None => result.skipped += 1,
            }
        }
    }
    result.added.sort_by(|a, b| a.path.cmp(&b.path));
    result
}
