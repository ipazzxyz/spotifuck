use lofty::picture::{Picture, PictureType};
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
    #[serde(default)]
    pub art: String,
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
    pub crossfade: u8,
    pub equalizer: crate::equalizer::Settings,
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
            crossfade: 3,
            equalizer: Default::default(),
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

#[cfg(test)]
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
        .and_then(|t| {
            t.get_picture_type(PictureType::CoverFront)
                .or_else(|| t.pictures().first())
        })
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

#[derive(Default, Deserialize, Clone)]
pub struct Patch {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
}

impl Patch {
    pub fn apply(&self, t: &mut Track, art: Option<&str>) {
        if let Some(v) = &self.title {
            t.title.clone_from(v)
        }
        if let Some(v) = &self.artist {
            t.artist.clone_from(v)
        }
        if let Some(v) = &self.album {
            t.album.clone_from(v)
        }
        if let Some(key) = art {
            t.art = key.to_owned()
        }
    }
}

pub fn store_cover(dir: &Path, bytes: &[u8]) -> std::io::Result<String> {
    let key = format!("l{:016x}.jpg", rand::random::<u64>());
    fs::create_dir_all(dir)?;
    fs::write(dir.join(&key), bytes)?;
    Ok(key)
}

// Verify a same-directory copy before replacing the original.
pub fn write_tags(
    path: &Path,
    changes: &Patch,
    art: Option<&[u8]>,
) -> Result<(), Box<dyn std::error::Error>> {
    use lofty::{
        config::WriteOptions,
        tag::{Tag, TagExt},
    };
    let path = path.canonicalize()?;
    let before = fs::metadata(&path)?;
    if before.permissions().readonly() {
        return Err("read only".into());
    }
    let mut file = lofty::read_from_path(&path)?;
    if file.primary_tag().is_none() {
        let mut tag = Tag::new(file.primary_tag_type());
        if let Some(first) = file.first_tag() {
            tag = first.clone();
            tag.re_map(file.primary_tag_type());
        }
        file.insert_tag(tag);
    }
    let tag = file.primary_tag_mut().ok_or("unsupported")?;
    if let Some(v) = &changes.title {
        tag.set_title(v.clone())
    }
    if let Some(v) = &changes.artist {
        tag.set_artist(v.clone())
    }
    if let Some(v) = &changes.album {
        tag.set_album(v.clone())
    }
    if let Some(data) = art {
        let mut picture = Picture::from_reader(&mut std::io::Cursor::new(data))?;
        picture.set_pic_type(PictureType::CoverFront);
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(picture);
    }
    let tmp = path.with_file_name(format!(
        ".spotifuck-{:016x}.{}",
        rand::random::<u64>(),
        path.extension().unwrap_or_default().to_string_lossy()
    ));
    let mut dest = fs::File::options()
        .create_new(true)
        .read(true)
        .write(true)
        .open(&tmp)?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        dest.set_permissions(before.permissions())?;
        std::io::copy(&mut fs::File::open(&path)?, &mut dest)?;
        use std::io::Seek;
        dest.rewind()?;
        tag.save_to(&mut dest, WriteOptions::default())?;
        dest.sync_all()?;
        let verify = lofty::read_from_path(&tmp)?;
        let saved = verify.primary_tag().ok_or("missing tag")?;
        if saved.title() != tag.title()
            || saved.artist() != tag.artist()
            || saved.album() != tag.album()
            || !saved
                .pictures()
                .iter()
                .map(|p| p.data())
                .eq(tag.pictures().iter().map(|p| p.data()))
        {
            return Err("tag mismatch".into());
        }
        let now = fs::metadata(&path)?;
        if now.modified()? != before.modified()? || now.len() != before.len() {
            return Err("changed".into());
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
