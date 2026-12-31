mod equalizer;
mod layout;
mod library;
mod player;
mod stats;
use base64::{Engine, engine::general_purpose::STANDARD};
use library::{Import, Library, Playlist};
use player::{Audio, Queue};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    ffi::{CStr, CString, c_char},
    path::PathBuf,
    sync::mpsc::{self, Receiver},
};

unsafe extern "C" {
    fn run_window(path: *const c_char);
}
thread_local! { static STATE:RefCell<Option<App>>=const{RefCell::new(None)}; }

struct TagJob {
    changes: library::Patch,
    cover: Option<String>,
    ids: std::collections::HashSet<String>,
    result: Receiver<Vec<String>>,
}
type IndexResult = std::collections::HashMap<String, library::Tags>;
struct ScanJob {
    result: Receiver<Import>,
    one_time: bool,
    automatic: bool,
}
struct App {
    stats: stats::Stats,
    index_job: Option<Receiver<IndexResult>>,
    tags: Option<TagJob>,
    lib: Library,
    file: PathBuf,
    audio: Audio,
    queue: Queue,
    scan: Option<ScanJob>,
    readonly: bool,
}
impl App {
    fn new(file: PathBuf) -> Self {
        let loaded = Library::load(&file);
        let readonly = loaded.is_err();
        let mut app = Self {
            stats: stats::Stats::load(&file),
            index_job: None,
            tags: None,
            lib: loaded.unwrap_or_default(),
            file,
            audio: Audio::default(),
            queue: Queue::default(),
            scan: None,
            readonly,
        };
        app.lib.crossfade = app.lib.crossfade.min(12);
        app.lib.equalizer = app.lib.equalizer.normalized();
        app.audio.equalizer.set(app.lib.equalizer);
        if !app.readonly && !app.lib.folders.is_empty() {
            app.start_scan(app.lib.folders.clone(), false, true);
        }
        app.default_queue();
        app
    }
    fn start_scan(&mut self, paths: Vec<PathBuf>, one_time: bool, automatic: bool) {
        let known = self.lib.tracks.iter().map(|t| t.path.clone()).collect();
        let covers = self.file.with_file_name("covers");
        let (tx, result) = mpsc::channel();
        self.scan = Some(ScanJob {
            result,
            one_time,
            automatic,
        });
        std::thread::spawn(move || {
            let _ = tx.send(library::scan(paths, known, &covers));
        });
    }
    fn default_queue(&mut self) {
        let order: Vec<_> = self.lib.tracks.iter().map(|t| t.id.clone()).collect();
        let name = "Все треки";
        self.queue = Queue {
            ids: order.clone(),
            order,
            name: name.into(),
            index: 0,
        };
        self.queue.arrange(self.lib.shuffle);
    }
    fn start(&mut self) -> Result<(), String> {
        let Some(id) = self.queue.current() else {
            return Err("Добавьте музыку в медиатеку".into());
        };
        let track = self
            .lib
            .tracks
            .iter()
            .find(|t| t.id == id)
            .ok_or("Трек недоступен")?;
        if let Err(err) = self.audio.play(
            &track.path,
            self.lib.volume,
            self.lib.crossfade,
            track.seconds,
        ) {
            self.audio.stop();
            return Err(err);
        }
        self.stats.begin(track);
        self.lib.recent.retain(|i| i != id);
        self.lib.recent.insert(0, id.into());
        self.lib.recent.truncate(50);
        Ok(())
    }
    fn seek_track(&mut self, seconds: f64) -> Result<(), String> {
        self.audio.seek(seconds)?;
        if let Some(s) = &self.audio.sink {
            self.stats.reposition(s.get_pos().as_millis() as u64);
        }
        Ok(())
    }
    fn advance(&mut self, back: bool, ended: bool) -> Result<(), String> {
        if back
            && self
                .audio
                .sink
                .as_ref()
                .is_some_and(|s| s.get_pos().as_secs() >= 3)
        {
            return self.seek_track(0.);
        }
        if self.queue.step(back, self.lib.repeat, ended) {
            self.start()
        } else {
            self.audio.stop();
            self.queue.index = 0;
            Ok(())
        }
    }
    fn remove(&mut self, id: &str) {
        if self.queue.current() == Some(id) {
            self.audio.stop()
        }
        self.queue.remove(id);
        self.lib.forget(id);
    }
    fn save_cover(&self, encoded: &str) -> Result<(String, Vec<u8>), &'static str> {
        let data = STANDARD
            .decode(encoded)
            .ok()
            .filter(|d| {
                d.len() <= 8000000 && matches!(image::guess_format(d), Ok(image::ImageFormat::Jpeg))
            })
            .ok_or("Не удалось прочитать обложку")?;
        let key = library::store_cover(&self.file.with_file_name("covers"), &data)
            .map_err(|_| "Не удалось сохранить обложку")?;
        Ok((key, data))
    }
    fn discard_unused_cover(&self, key: &str) {
        if library::valid_key(key)
            && !self.lib.lists.iter().any(|p| p.art == key)
            && !self.lib.tracks.iter().any(|t| t.art == key)
        {
            let _ = std::fs::remove_file(self.file.with_file_name("covers").join(key));
        }
    }
    fn import_commons(&mut self, m: &Value) -> Result<(), &'static str> {
        if self.readonly {
            return Err("Медиатека доступна только для чтения");
        }
        let stage = PathBuf::from(m["stage"].as_str().ok_or("Нет файла")?);
        let path = PathBuf::from(m["path"].as_str().ok_or("Нет папки")?);
        let path = path
            .parent()
            .and_then(|dir| dir.canonicalize().ok())
            .ok_or("Папка загрузок недоступна")?
            .join(path.file_name().ok_or("Нет имени файла")?);
        let item = &m["item"];
        let key = item["id"].as_str().ok_or("Нет идентификатора")?;
        if self
            .lib
            .tracks
            .iter()
            .any(|t| t.path == path || t.tags.get("commonsId").is_some_and(|id| id == key))
        {
            return Err("Эта запись уже в медиатеке");
        }
        let invalid = "Не удалось прочитать аудиофайл";
        let file = std::fs::File::open(&stage).map_err(|_| invalid)?;
        let mut decoder = rodio::Decoder::try_from(file).map_err(|_| invalid)?;
        decoder.next().ok_or(invalid)?;
        let mut track = library::read_track(stage.clone(), &self.file.with_file_name("covers"))
            .ok_or(invalid)?;
        track.path = path.clone();
        track.title = item["title"]
            .as_str()
            .unwrap_or("Wikimedia Commons")
            .to_owned();
        if track.artist == "Неизвестный исполнитель"
            && let Some(artist) = item["artist"].as_str().filter(|s| !s.is_empty())
        {
            track.artist = artist.to_owned();
        }
        if track.album == "Неизвестный альбом" {
            track.album = "Wikimedia Commons".into()
        }
        track.tags.insert("commonsId".into(), key.into());
        // Publish the verified file without ever replacing a user's existing file.
        if let Err(e) = std::fs::hard_link(&stage, &path) {
            self.discard_unused_cover(&track.art);
            return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
                "Файл уже существует. Добавьте его через импорт."
            } else {
                "Не удалось сохранить файл. Выберите другую папку."
            });
        }
        self.lib.tracks.push(track);
        if self.lib.save(&self.file).is_err() {
            let track = self.lib.tracks.pop().unwrap();
            self.discard_unused_cover(&track.art);
            return Err("Файл скачан, но медиатека не сохранена. Добавьте его через импорт.");
        }
        if self.queue.ids.is_empty() {
            self.default_queue()
        }
        Ok(())
    }
    fn update(&mut self, m: &Value) -> Option<Value> {
        let cmd = m["cmd"].as_str()?;
        if let Some(s) = &self.audio.sink {
            self.stats.sample(s.get_pos().as_millis() as u64);
            if matches!(
                cmd,
                "stop"
                    | "pause"
                    | "toggle"
                    | "play"
                    | "jump"
                    | "next"
                    | "prev"
                    | "remove"
                    | "stats"
            ) || s.empty()
            {
                self.stats.flush();
            }
        }
        if cmd == "stats" {
            return Some(self.stats.report());
        }
        if cmd == "flushStats" {
            self.stats.flush();
            return None;
        }
        let id = m["id"].as_str().unwrap_or("");
        let n = m["n"].as_u64().unwrap_or(u64::MAX) as usize;
        let name = m["name"]
            .as_str()
            .unwrap_or("")
            .trim()
            .chars()
            .take(100)
            .collect::<String>();
        let mut full = cmd == "init";
        let mut save = false;
        let mut res = json!({});
        let mut result = Ok(());
        match cmd {
            "importCommons" => {
                if let Err(error) = self.import_commons(m) {
                    return Some(json!({"freeDone":error}));
                }
                full = true;
                res["freeDone"] = json!("Запись добавлена в медиатеку");
            }
            "previewEq" | "equalizer" => {
                let eq: equalizer::Settings = serde_json::from_value(m["eq"].clone()).ok()?;
                self.audio.equalizer.set(eq);
                if cmd == "equalizer" {
                    self.lib.equalizer = eq.normalized();
                    if self.readonly || self.lib.save(&self.file).is_err() {
                        return Some(json!({"message":"Не удалось сохранить эквалайзер"}));
                    }
                }
                return None;
            }
            "layout" => {
                let layout: layout::Layout = serde_json::from_value(m["layout"].clone()).ok()?;
                if layout
                    .save(&self.file.with_extension("layout.json"))
                    .is_err()
                {
                    return Some(json!({"message":"Не удалось сохранить настройки вида"}));
                }
                return None;
            }
            "init" => {
                let pending: Vec<_> = self
                    .lib
                    .tracks
                    .iter()
                    .filter(|t| !t.indexed || !t.credits_indexed)
                    .map(|t| (t.id.clone(), t.path.clone()))
                    .collect();
                if self.index_job.is_none() && !pending.is_empty() {
                    let (tx, rx) = mpsc::channel();
                    self.index_job = Some(rx);
                    std::thread::spawn(move || {
                        let result = pending
                            .into_iter()
                            .filter_map(|(id, path)| Some((id, library::read_extra(&path)?)))
                            .collect();
                        let _ = tx.send(result);
                    });
                }
                res["eq"] = json!(self.lib.equalizer);
                res["frequencies"] = json!(equalizer::FREQUENCIES);
                res["appInfo"] = json!({
                    "version": env!("CARGO_PKG_VERSION"),
                    "icon": STANDARD.encode(include_bytes!("../docs/assets/spotifuck.png"))
                });
                res["layout"] = json!(layout::Layout::load(
                    &self.file.with_extension("layout.json")
                ));
                if self.readonly {
                    res["message"] = json!("Не удалось прочитать медиатеку. Сохранение отключено.")
                }
            }
            "art" => {
                let key = m["key"].as_str()?;
                let image = cover_data(&self.file, key)?;
                return Some(json!({"key":key,"image":image}));
            }
            "crossfade" => {
                self.lib.crossfade = m["value"].as_u64()?.min(12) as u8;
                save = true;
            }
            "previewVolume" => {
                self.audio.volume(m["value"].as_f64()?.clamp(0., 1.) as f32);
                return None;
            }
            "tick" => {
                if let Some(job) = &self.tags {
                    match job.result.try_recv() {
                        Ok(failed) => {
                            let job = self.tags.take().unwrap();
                            let done = job.ids.len() - failed.len();
                            if !failed.is_empty() {
                                res["editError"] = json!(format!(
                                    "Сохранено: {} из {}. Осталось {}. Проверьте права и формат файлов или снимите галочку для сохранения в медиатеке.",
                                    done,
                                    job.ids.len(),
                                    failed.len()
                                ));
                                res["failed"] = json!(failed);
                            } else {
                                res["message"] = json!(format!("Обновлено треков: {done}"));
                            }
                            if done == 0 {
                                if let Some(key) = job.cover {
                                    let _ = std::fs::remove_file(
                                        self.file.with_file_name("covers").join(key),
                                    );
                                }
                                return Some(res);
                            }
                            let errors: std::collections::HashSet<_> = failed.into_iter().collect();
                            for t in &mut self.lib.tracks {
                                if job.ids.contains(&t.id) && !errors.contains(&t.id) {
                                    job.changes.apply(t, job.cover.as_deref());
                                    if res["edited"].is_null() {
                                        res["edited"] = json!(t.id);
                                    }
                                }
                            }
                            full = true;
                            save = true;
                        }
                        Err(mpsc::TryRecvError::Disconnected) => {
                            self.tags = None;
                            return Some(
                                json!({"editError":"Запись прервана. Проверьте теги файлов."}),
                            );
                        }
                        Err(mpsc::TryRecvError::Empty) => {}
                    }
                }
                if let Some(job) = &self.scan {
                    match job.result.try_recv() {
                        Ok(mut import) => {
                            // A download can finish while the folder worker is running.
                            let existing: std::collections::HashSet<_> =
                                self.lib.tracks.iter().map(|t| &t.path).collect();
                            import.added.retain(|t| {
                                if existing.contains(&t.path) {
                                    self.discard_unused_cover(&t.art);
                                    false
                                } else {
                                    true
                                }
                            });
                            let count = import.added.len();
                            if !job.automatic || count > 0 || import.skipped > 0 {
                                res["message"] = json!(format!(
                                    "Добавлено треков: {count} · Ошибок чтения: {}",
                                    import.skipped
                                ));
                            }
                            res["openLibrary"] = json!(job.one_time && count > 0);
                            let reset_queue = self.queue.ids.is_empty()
                                || (job.one_time && self.audio.sink.is_none());
                            self.scan = None;
                            self.lib.tracks.extend(import.added);
                            if count > 0 && reset_queue {
                                self.default_queue()
                            }
                            save |= count > 0;
                            full = true;
                        }
                        Err(mpsc::TryRecvError::Disconnected) => {
                            self.scan = None;
                            full = true;
                            res["message"] = json!("Сканирование прервано. Повторите обновление.");
                        }
                        Err(mpsc::TryRecvError::Empty) => {}
                    }
                }
                if let Some(job) = &self.index_job
                    && let Ok(mut result) = job.try_recv()
                {
                    self.index_job = None;
                    for track in &mut self.lib.tracks {
                        if let Some(mut fields) = result.remove(&track.id) {
                            if let Some(names) = fields.remove("_artists")
                                && let Some((first, _)) = names.split_once("; ")
                                && track.artist == first
                            {
                                track.artist = names;
                            }
                            track.credits_indexed = true;
                            fields.append(&mut track.tags);
                            track.tags = fields;
                            track.indexed = true;
                            full = true;
                            save = true;
                        }
                    }
                }
                let has_next = self.queue.index + 1 < self.queue.ids.len() || self.lib.repeat == 1;
                if self.audio.sink.as_ref().is_some_and(rodio::Sink::empty)
                    || (has_next && self.lib.repeat != 2 && self.audio.ready(self.lib.crossfade))
                {
                    result = self.advance(false, true);
                    save = true;
                } else if !full {
                    let s = self.audio.sink.as_ref()?;
                    return (!s.is_paused()).then(|| json!({"position":s.get_pos().as_secs_f64()}));
                }
            }
            "import" | "addFolders" | "removeFolder" | "rescan" => {
                if self.scan.is_some() {
                    return Some(json!({"message":"Дождитесь завершения сканирования"}));
                }
                if cmd == "import" {
                    self.start_scan(
                        serde_json::from_value(m["paths"].clone()).ok()?,
                        true,
                        false,
                    );
                } else if cmd == "rescan" {
                    if !self.lib.folders.is_empty() {
                        self.start_scan(self.lib.folders.clone(), false, false);
                    }
                } else {
                    let old = self.lib.folders.clone();
                    let mut added = Vec::new();
                    if cmd == "removeFolder" {
                        if n >= old.len() {
                            return None;
                        }
                        self.lib.folders.remove(n);
                    } else {
                        let paths: Vec<PathBuf> =
                            serde_json::from_value(m["paths"].clone()).ok()?;
                        for path in paths {
                            if let Ok(folder) = path.canonicalize()
                                && folder.is_dir()
                                && !self.lib.folders.contains(&folder)
                            {
                                self.lib.folders.push(folder.clone());
                                added.push(folder);
                            }
                        }
                        if added.is_empty() {
                            return Some(
                                json!({"message":"Эти папки уже добавлены или недоступны"}),
                            );
                        }
                    }
                    if self.readonly || self.lib.save(&self.file).is_err() {
                        self.lib.folders = old;
                        return Some(json!({"message":"Не удалось сохранить список папок"}));
                    }
                    if !added.is_empty() {
                        self.start_scan(added, false, false);
                    }
                }
            }
            "play" => {
                let ids: Vec<String> = serde_json::from_value(m["ids"].clone()).ok()?;
                let index = ids.iter().position(|i| i == id)?;
                self.queue = Queue {
                    order: ids.clone(),
                    ids,
                    index,
                    name,
                };
                self.queue.arrange(self.lib.shuffle);
                result = self.start();
                save = true;
            }
            "jump" => {
                if n < self.queue.ids.len() {
                    self.queue.index = n;
                    result = self.start();
                    save = true
                }
            }
            "upNext" => {
                if self.lib.tracks.iter().any(|t| t.id == id) {
                    self.queue.insert_next(id);
                    res["message"] = json!("Трек будет следующим");
                }
            }
            "moveNext" | "dequeue" => {
                // A track may finish while its menu is open.
                if n > self.queue.index && self.queue.ids.get(n).is_some_and(|item| item == id) {
                    if cmd == "dequeue" {
                        self.queue.remove_upcoming(n);
                        res["message"] = json!("Трек убран из очереди");
                    } else {
                        self.queue.move_next(n);
                        res["message"] = json!("Трек будет следующим");
                    }
                }
            }
            "dropTracks" => {
                let mut ids: Vec<String> = serde_json::from_value(m["ids"].clone()).ok()?;
                let known: std::collections::HashSet<_> =
                    self.lib.tracks.iter().map(|t| &t.id).collect();
                ids.retain(|id| known.contains(id));
                if ids.is_empty() {
                    return None;
                }
                match m["target"].as_str()? {
                    "queue" => {
                        self.queue
                            .drop_tracks(ids, m["from"].as_u64().map(|v| v as usize), n);
                        res["message"] = json!("Очередь обновлена");
                    }
                    "reorder" => {
                        let dest = &mut self.lib.lists.get_mut(n)?.ids;
                        let anchor = m["anchor"].as_str()?;
                        let moving: std::collections::HashSet<_> = ids.iter().collect();
                        if !dest.iter().any(|id| id == anchor) || ids.iter().any(|id| id == anchor)
                        {
                            return None;
                        }
                        let group: Vec<_> = dest
                            .iter()
                            .filter(|id| moving.contains(id))
                            .cloned()
                            .collect();
                        dest.retain(|id| !moving.contains(id));
                        let pos = dest.iter().position(|id| id == anchor)?
                            + usize::from(m["after"] == true);
                        dest.splice(pos..pos, group);
                        save = true;
                    }
                    target => {
                        let dest = match target {
                            "liked" => &mut self.lib.likes,
                            "playlist" => &mut self.lib.lists.get_mut(n)?.ids,
                            _ => return None,
                        };
                        let mut seen: std::collections::HashSet<_> = dest.iter().cloned().collect();
                        ids.retain(|id| seen.insert(id.clone()));
                        save = !ids.is_empty();
                        res["message"] = if save {
                            json!(format!("Добавлено в плейлист: {}", ids.len()))
                        } else {
                            json!("Уже в плейлисте")
                        };
                        dest.extend(ids);
                    }
                }
            }
            "enqueue" => {
                self.queue.order.push(id.into());
                self.queue.ids.push(id.into());
                res["message"] = json!("Трек добавлен в очередь");
            }
            "stop" => self.audio.stop(),
            "pause" | "resume" | "toggle" => {
                if let Some(sink) = &self.audio.sink {
                    if cmd == "toggle" || (cmd == "resume") == sink.is_paused() {
                        self.audio.toggle()
                    }
                } else if cmd != "pause" {
                    result = self.start();
                    save = true
                }
            }
            "prev" | "next" => {
                result = self.advance(cmd == "prev", false);
                save = true
            }
            "seek" => result = self.seek_track(m["value"].as_f64()?),
            "volume" => {
                self.lib.volume = m["value"].as_f64()?.clamp(0., 1.) as f32;
                self.audio.volume(self.lib.volume);
                save = true;
            }
            "shuffle" => {
                self.lib.shuffle = !self.lib.shuffle;
                self.queue.arrange(self.lib.shuffle);
                save = true
            }
            "repeat" => {
                self.lib.repeat = (self.lib.repeat + 1) % 3;
                save = true
            }
            "like" => {
                toggle_id(&mut self.lib.likes, id);
                save = true
            }
            "list" => {
                if !name.is_empty() {
                    if let Some(p) = self.lib.lists.get_mut(n) {
                        p.name = name
                    } else {
                        self.lib.lists.push(Playlist {
                            art: String::new(),
                            name,
                            ids: if id.is_empty() {
                                vec![]
                            } else {
                                vec![id.into()]
                            },
                        });
                        res["created"] = json!(self.lib.lists.len() - 1)
                    }
                    save = true
                }
            }
            "playlistCover" => {
                if n >= self.lib.lists.len() || self.readonly {
                    return Some(json!({"editError":"Плейлист недоступен для изменения"}));
                }
                let art = if m["reset"] == true {
                    String::new()
                } else {
                    match self.save_cover(m["cover"].as_str().unwrap_or_default()) {
                        Ok((key, _)) => key,
                        Err(error) => return Some(json!({"editError":error})),
                    }
                };
                let old = std::mem::replace(&mut self.lib.lists[n].art, art);
                if self.lib.save(&self.file).is_err() {
                    let unused = std::mem::replace(&mut self.lib.lists[n].art, old);
                    self.discard_unused_cover(&unused);
                    return Some(json!({"editError":"Не удалось сохранить медиатеку"}));
                }
                self.discard_unused_cover(&old);
                res["playlistEdited"] = json!(n);
            }
            "dropList" => {
                if n < self.lib.lists.len() {
                    let removed = self.lib.lists.remove(n);
                    if self.readonly || self.lib.save(&self.file).is_err() {
                        self.lib.lists.insert(n, removed);
                        res["message"] = json!("Не удалось сохранить медиатеку");
                    } else {
                        self.discard_unused_cover(&removed.art)
                    }
                }
            }
            "membership" => {
                if let Some(p) = self.lib.lists.get_mut(n) {
                    toggle_id(&mut p.ids, id);
                    save = true
                }
            }
            "forget" => {
                if let Some(t) = self.lib.tracks.iter().find(|t| t.id == id)
                    && library::valid_key(&t.art)
                    && !self
                        .lib
                        .tracks
                        .iter()
                        .any(|other| other.id != id && other.art == t.art)
                {
                    let _ = std::fs::remove_file(self.file.with_file_name("covers").join(&t.art));
                }
                self.remove(id);
                if self.queue.ids.is_empty() {
                    self.default_queue()
                }
                save = true;
                full = true
            }
            "aliases" => {
                let pairs: Vec<[String; 2]> = serde_json::from_value(m["pairs"].clone()).ok()?;
                if pairs
                    .iter()
                    .flatten()
                    .any(|s| s.trim().is_empty() || s.contains('\0'))
                {
                    return None;
                }
                let old = std::mem::replace(&mut self.lib.aliases, pairs);
                if self.readonly || self.lib.save(&self.file).is_err() {
                    self.lib.aliases = old;
                    return Some(json!({"aliasError":true}));
                }
                res["aliasesSaved"] = json!(true);
            }
            "metadata" => {
                if self.tags.is_some() {
                    return Some(json!({"editError":"Дождитесь окончания записи"}));
                }
                let ids: std::collections::HashSet<String> = if m["ids"].is_array() {
                    serde_json::from_value(m["ids"].clone()).ok()?
                } else {
                    [id.to_owned()].into()
                };
                if ids.is_empty()
                    || self
                        .lib
                        .tracks
                        .iter()
                        .filter(|t| ids.contains(&t.id))
                        .count()
                        != ids.len()
                {
                    return Some(json!({"editError":"Не все треки найдены. Выберите их заново."}));
                }
                let mut patch: library::Patch = serde_json::from_value(m.clone()).ok()?;
                if !patch.validate() {
                    return Some(
                        json!({"editError":"Проверьте теги. Номера треков, дисков и BPM должны быть целыми числами больше нуля."}),
                    );
                }
                for value in [&mut patch.title, &mut patch.artist, &mut patch.album]
                    .into_iter()
                    .flatten()
                {
                    *value = value.trim().to_owned();
                    if value.is_empty() || value.contains('\0') {
                        return Some(json!({"editError":"Пустое значение поля"}));
                    }
                }
                let mut cover = None;
                let mut key = None;
                if let Some(encoded) = m["cover"].as_str() {
                    let (name, data) = match self.save_cover(encoded) {
                        Ok(saved) => saved,
                        Err(error) => return Some(json!({"editError":error})),
                    };
                    key = Some(name);
                    cover = Some(data);
                }
                let write = m["write"].as_bool() == Some(true);
                if write && ids.len() > 1 {
                    let targets: Vec<_> = self
                        .lib
                        .tracks
                        .iter()
                        .filter(|t| ids.contains(&t.id))
                        .map(|t| (t.id.clone(), t.path.clone()))
                        .collect();
                    let (tx, result) = mpsc::channel();
                    let changes = patch.clone();
                    std::thread::spawn(move || {
                        let failed = targets
                            .into_iter()
                            .filter_map(|(id, path)| {
                                library::write_tags(&path, &changes.for_id(&id), cover.as_deref())
                                    .err()
                                    .map(|_| id)
                            })
                            .collect();
                        let _ = tx.send(failed);
                    });
                    self.tags = Some(TagJob {
                        changes: patch,
                        cover: key,
                        ids,
                        result,
                    });
                    return None;
                }
                for track in self.lib.tracks.iter_mut().filter(|t| ids.contains(&t.id)) {
                    if write
                        && library::write_tags(
                            &track.path,
                            &patch.for_id(&track.id),
                            cover.as_deref(),
                        )
                        .is_err()
                    {
                        if let Some(name) = key {
                            let _ =
                                std::fs::remove_file(self.file.with_file_name("covers").join(name));
                        }
                        return Some(
                            json!({"editError":"Не удалось записать теги. Проверьте права и формат файла или сохраните только в медиатеке."}),
                        );
                    }
                    patch.apply(track, key.as_deref());
                    if res["edited"].is_null() {
                        res["edited"] = json!(track.id);
                    }
                }
                res["message"] = json!(format!("Обновлено треков: {}", ids.len()));
                save = true;
                full = true;
            }
            _ => return None,
        }
        if let Err(e) = result {
            res["message"] = json!(e)
        }
        if save && (self.readonly || self.lib.save(&self.file).is_err()) {
            res["message"] = json!("Не удалось сохранить медиатеку")
        }
        // Tell WebKit when it can keep the library and playback controls mounted.
        if !full
            && matches!(
                cmd,
                "play"
                    | "jump"
                    | "toggle"
                    | "stop"
                    | "pause"
                    | "resume"
                    | "next"
                    | "prev"
                    | "seek"
                    | "tick"
            )
        {
            res["playback"] = json!(cmd);
        }
        if full || cmd == "aliases" {
            res["aliases"] = json!(self.lib.aliases);
        }
        if full {
            res["tracks"] = json!(self.lib.tracks);
        }
        res["state"] = json!({"queue":self.queue,"playing":self.audio.sink.as_ref().is_some_and(|s|!s.is_paused()),
         "loaded":self.audio.sink.is_some(),"likes":self.lib.likes,"lists":self.lib.lists,"recent":self.lib.recent,
         "crossfade":self.lib.crossfade,"volume":self.lib.volume,"repeat":self.lib.repeat,"shuffle":self.lib.shuffle,"folders":self.lib.folders,"scanning":self.scan.is_some()});
        res["position"] = json!(
            self.audio
                .sink
                .as_ref()
                .map_or(0., |s| s.get_pos().as_secs_f64())
        );
        Some(res)
    }
}
fn toggle_id(ids: &mut Vec<String>, id: &str) {
    if ids.iter().any(|i| i == id) {
        ids.retain(|i| i != id)
    } else {
        ids.push(id.into())
    }
}

fn library_path() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap())
        .join("Library/Application Support/Spotifuck/library.json")
}

fn cover_data(file: &std::path::Path, key: &str) -> Option<String> {
    if !library::valid_key(key) {
        return None;
    }
    let bytes = std::fs::read(file.with_file_name("covers").join(key)).ok()?;
    Some(STANDARD.encode(bytes))
}

// Called on background workers. Never touch the main thread's player state.
#[unsafe(no_mangle)]
unsafe extern "C" fn read_cover(key: *const c_char) -> *mut c_char {
    let key = unsafe { CStr::from_ptr(key) }.to_str().unwrap_or_default();
    let data = cover_data(&library_path(), key).unwrap_or_default();
    CString::new(data).unwrap().into_raw()
}

// Player commands run synchronously on the AppKit main thread.
#[unsafe(no_mangle)]
unsafe extern "C" fn dispatch_player(action: *const c_char) -> *mut c_char {
    let raw = unsafe { CStr::from_ptr(action) };
    let Ok(request) = serde_json::from_slice(raw.to_bytes()) else {
        return std::ptr::null_mut();
    };
    STATE
        .with_borrow_mut(|state| state.as_mut()?.update(&request))
        .map_or(std::ptr::null_mut(), |v| {
            CString::new(v.to_string()).unwrap().into_raw()
        })
}
#[unsafe(no_mangle)]
unsafe extern "C" fn release_result(s: *mut c_char) {
    drop(unsafe { CString::from_raw(s) });
}
fn main() {
    let exe = std::env::current_exe().unwrap();
    let bundle = exe
        .parent()
        .unwrap()
        .join("../Resources")
        .canonicalize()
        .ok();
    let root = bundle
        .filter(|p| p.join("ui/index.html").exists())
        .unwrap_or_else(|| {
            if cfg!(debug_assertions) {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            } else {
                PathBuf::from(
                    std::env::var_os("CARGO_MANIFEST_DIR").expect("Missing app resources"),
                )
            }
        });
    let file = library_path();
    STATE.set(Some(App::new(file)));
    let path = CString::new(root.join("ui/index.html").as_os_str().as_encoded_bytes()).unwrap();
    unsafe { run_window(path.as_ptr()) }
}

#[cfg(test)]
mod tests;
