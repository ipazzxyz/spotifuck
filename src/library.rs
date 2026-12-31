use lofty::picture::{Picture, PictureType};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    tag::{Accessor, ItemKey, Tag},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
};

pub type Tags = std::collections::BTreeMap<String, String>;
const FIELDS: &[(&str, ItemKey)] = &[
    ("genre", ItemKey::Genre),
    ("albumArtist", ItemKey::AlbumArtist),
    ("date", ItemKey::RecordingDate),
    ("track", ItemKey::TrackNumber),
    ("tracks", ItemKey::TrackTotal),
    ("disc", ItemKey::DiscNumber),
    ("discs", ItemKey::DiscTotal),
    ("producer", ItemKey::Producer),
    ("remixer", ItemKey::Remixer),
    ("composer", ItemKey::Composer),
    ("lyricist", ItemKey::Lyricist),
    ("conductor", ItemKey::Conductor),
    ("label", ItemKey::Label),
    ("bpm", ItemKey::Bpm),
    ("isrc", ItemKey::Isrc),
    ("copyright", ItemKey::CopyrightMessage),
    ("comment", ItemKey::Comment),
];
fn alternatives(key: &ItemKey) -> Option<ItemKey> {
    match key {
        ItemKey::RecordingDate => Some(ItemKey::Year),
        ItemKey::Bpm => Some(ItemKey::IntegerBpm),
        ItemKey::Label => Some(ItemKey::Publisher),
        _ => None,
    }
}
fn read_fields(tag: &Tag) -> Tags {
    let mut fields = Tags::new();
    for (name, key) in FIELDS {
        let mut value = tag.get_strings(key).collect::<Vec<_>>().join("; ");
        if value.is_empty()
            && let Some(other) = alternatives(key)
        {
            value = tag.get_string(&other).unwrap_or_default().into();
        }
        if !value.is_empty() {
            fields.insert((*name).into(), value);
        }
    }
    fields
}
fn properties(file: &lofty::file::TaggedFile) -> Tags {
    let mut fields = file
        .primary_tag()
        .or_else(|| file.first_tag())
        .map(read_fields)
        .unwrap_or_default();
    let props = file.properties();
    for (key, value) in [
        ("rate", props.sample_rate()),
        ("bitrate", props.audio_bitrate()),
        ("depth", props.bit_depth().map(u32::from)),
        ("channels", props.channels().map(u32::from)),
    ] {
        if let Some(v) = value {
            fields.insert(key.into(), v.to_string());
        }
    }
    fields
}
fn track_artists(tag: &Tag) -> String {
    tag.get_strings(&ItemKey::TrackArtist)
        .flat_map(|v| v.split('\0'))
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join("; ")
}
pub fn read_extra(path: &Path) -> Option<Tags> {
    let file = lofty::probe::Probe::open(path)
        .ok()?
        .options(lofty::config::ParseOptions::new().read_cover_art(false))
        .read()
        .ok()?;
    let mut tags = properties(&file);
    if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
        tags.insert("_artists".into(), track_artists(tag));
    }
    Some(tags)
}
#[derive(Serialize, Deserialize, Debug)]
pub struct Track {
    #[serde(default)]
    pub tags: Tags,
    #[serde(default)]
    pub indexed: bool,
    #[serde(default)]
    pub credits_indexed: bool,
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
    pub aliases: Vec<[String; 2]>,
    pub folders: Vec<PathBuf>,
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
            aliases: vec![],
            folders: vec![],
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
        tags: Tags::new(),
        indexed: true,
        credits_indexed: true,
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

pub fn read_track(path: PathBuf, covers: &Path) -> Option<Track> {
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
        .map(track_artists)
        .filter(|v| !v.is_empty())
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
        tags: properties(&file),
        indexed: true,
        credits_indexed: true,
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
    #[serde(default)]
    pub artists: Tags,
    #[serde(default)]
    pub tags: Tags,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
}

impl Patch {
    pub fn for_id(&self, id: &str) -> Self {
        Self {
            artist: self.artists.get(id).or(self.artist.as_ref()).cloned(),
            title: self.title.clone(),
            album: self.album.clone(),
            tags: self.tags.clone(),
            artists: Tags::new(),
        }
    }
    pub fn validate(&mut self) -> bool {
        if self
            .artists
            .values()
            .any(|name| name.trim().is_empty() || name.contains('\0'))
        {
            return false;
        }
        self.tags.iter_mut().all(|(name, v)| {
            *v = v.trim().to_owned();
            if !FIELDS.iter().any(|(key, _)| name == key) || v.contains('\0') {
                return false;
            }
            if v.is_empty() {
                return true;
            }
            match name.as_str() {
                "track" | "tracks" | "disc" | "discs" | "bpm" => match v.parse::<u32>() {
                    Ok(n) if n > 0 => {
                        *v = n.to_string();
                        true
                    }
                    _ => false,
                },
                _ => true,
            }
        })
    }
    pub fn apply(&self, t: &mut Track, art: Option<&str>) {
        t.tags.extend(self.tags.clone());
        if let Some(v) = &self.title {
            t.title.clone_from(v)
        }
        if let Some(v) = self.artists.get(&t.id).or(self.artist.as_ref()) {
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
    for (name, key) in FIELDS {
        let Some(value) = changes.tags.get(*name) else {
            continue;
        };
        tag.remove_key(key);
        let mut target = key.clone();
        if let Some(other) = alternatives(key) {
            tag.remove_key(&other);
            if key.map_key(tag.tag_type(), false).is_none() {
                target = other;
            }
        }
        if !value.is_empty() && !tag.insert_text(target, value.clone()) {
            return Err("unsupported tag".into());
        }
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
        let verified = read_fields(saved);
        if changes
            .tags
            .iter()
            .any(|(k, v)| verified.get(k).map_or("", String::as_str) != v)
            || saved.title() != tag.title()
            || track_artists(saved) != track_artists(tag)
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

#[cfg(test)]
mod credit_tests {
    use super::*;
    use lofty::tag::{ItemValue, TagItem, TagType};
    #[test]
    fn reads_repeated_artists_in_order() {
        let mut tag = Tag::new(TagType::VorbisComments);
        for name in ["First", "Second"] {
            assert!(tag.push(TagItem::new(
                ItemKey::TrackArtist,
                ItemValue::Text(name.into())
            )));
        }
        assert_eq!(track_artists(&tag), "First; Second");
    }
}
