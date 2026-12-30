mod layout;
mod library;
mod player;
use base64::{Engine, engine::general_purpose::STANDARD};
use library::{Import, Library, Playlist, Track};
use player::{Audio, Queue};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    ffi::{CStr, CString, c_char},
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver},
};

unsafe extern "C" {
    fn run_window(path: *const c_char);
}
thread_local! { static STATE:RefCell<Option<App>>=const{RefCell::new(None)}; }

struct App {
    lib: Library,
    file: PathBuf,
    demos: Vec<Track>,
    audio: Audio,
    queue: Queue,
    scan: Option<Receiver<Import>>,
    readonly: bool,
}
impl App {
    fn new(root: &Path, file: PathBuf) -> Self {
        let loaded = Library::load(&file);
        let readonly = loaded.is_err();
        let mut app = Self {
            lib: loaded.unwrap_or_default(),
            file,
            demos: library::demos(root),
            audio: Audio::default(),
            queue: Queue::default(),
            scan: None,
            readonly,
        };
        app.default_queue();
        app
    }
    fn default_queue(&mut self) {
        let mut order: Vec<_> = self.lib.tracks.iter().map(|t| t.id.clone()).collect();
        if order.is_empty() && self.lib.demo {
            order.extend(self.demos.iter().map(|t| t.id.clone()))
        }
        let name = if self.lib.tracks.is_empty() {
            "Spotifuck Sessions"
        } else {
            "Локальные файлы"
        };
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
        self.audio.sink = None;
        let track = self
            .lib
            .tracks
            .iter()
            .chain(&self.demos)
            .find(|t| t.id == id)
            .ok_or("Трек недоступен")?;
        self.audio.play(&track.path, self.lib.volume)?;
        self.lib.recent.retain(|i| i != id);
        self.lib.recent.insert(0, id.into());
        self.lib.recent.truncate(50);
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
            return self.audio.seek(0.);
        }
        if self.queue.step(back, self.lib.repeat, ended) {
            self.start()
        } else {
            self.audio.sink = None;
            self.queue.index = 0;
            Ok(())
        }
    }
    fn remove(&mut self, id: &str) {
        if self.queue.current() == Some(id) {
            self.audio.sink = None
        }
        self.queue.remove(id);
        self.lib.forget(id);
    }
    fn update(&mut self, m: &Value) -> Option<Value> {
        let cmd = m["cmd"].as_str()?;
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
                res["layout"] = json!(layout::Layout::load(
                    &self.file.with_extension("layout.json")
                ));
                if self.readonly {
                    res["message"] = json!("Не удалось прочитать медиатеку. Сохранение отключено.")
                }
            }
            "art" => {
                let key = m["key"].as_str()?;
                if !library::valid_key(key) {
                    return None;
                }
                let bytes = std::fs::read(self.file.with_file_name("covers").join(key)).ok()?;
                return Some(json!({"key":key,"image":STANDARD.encode(bytes)}));
            }
            "previewVolume" => {
                if let Some(s) = &self.audio.sink {
                    s.set_volume(m["value"].as_f64()?.clamp(0., 1.) as f32)
                }
                return None;
            }
            "tick" => {
                if let Some(rx) = &self.scan
                    && let Ok(import) = rx.try_recv()
                {
                    self.scan = None;
                    let count = import.added.len();
                    res["message"] = json!(format!(
                        "Добавлено треков: {count} · Ошибок чтения: {}",
                        import.skipped
                    ));
                    self.lib.tracks.extend(import.added);
                    if self.audio.sink.is_none() && count > 0 {
                        self.default_queue()
                    }
                    save = count > 0;
                    full = true;
                }
                if let Some(s) = &self.audio.sink
                    && s.empty()
                {
                    result = self.advance(false, true);
                    save = true;
                } else if !full {
                    let s = self.audio.sink.as_ref()?;
                    return (!s.is_paused()).then(|| json!({"position":s.get_pos().as_secs_f64()}));
                }
            }
            "import" => {
                if self.scan.is_none() {
                    let paths: Vec<PathBuf> = serde_json::from_value(m["paths"].clone()).ok()?;
                    let known = self.lib.tracks.iter().map(|t| t.path.clone()).collect();
                    let covers = self.file.with_file_name("covers");
                    let (tx, rx) = mpsc::channel();
                    self.scan = Some(rx);
                    std::thread::spawn(move || {
                        let _ = tx.send(library::scan(paths, known, &covers));
                    });
                } else {
                    res["message"] = json!("Дождитесь завершения импорта")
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
                if self
                    .lib
                    .tracks
                    .iter()
                    .chain(&self.demos)
                    .any(|t| t.id == id)
                {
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
            "enqueue" => {
                self.queue.order.push(id.into());
                self.queue.ids.push(id.into());
                res["message"] = json!("Трек добавлен в очередь");
            }
            "toggle" => {
                if let Some(s) = &self.audio.sink {
                    if s.is_paused() { s.play() } else { s.pause() }
                } else {
                    result = self.start();
                    save = true
                }
            }
            "prev" | "next" => {
                result = self.advance(cmd == "prev", false);
                save = true
            }
            "seek" => result = self.audio.seek(m["value"].as_f64()?),
            "volume" => {
                self.lib.volume = m["value"].as_f64()?.clamp(0., 1.) as f32;
                if let Some(s) = &self.audio.sink {
                    s.set_volume(self.lib.volume)
                }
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
            "dropList" => {
                if n < self.lib.lists.len() {
                    self.lib.lists.remove(n);
                    save = true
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
            "demo" => {
                self.lib.demo = !self.lib.demo;
                if !self.lib.demo {
                    for i in 0..self.demos.len() {
                        let key = format!("d{i}");
                        if self.queue.current() == Some(&key) {
                            self.audio.sink = None;
                        }
                        self.queue.remove(&key);
                    }
                }
                if self.queue.ids.is_empty() {
                    self.default_queue()
                }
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
                "play" | "jump" | "toggle" | "next" | "prev" | "seek" | "tick"
            )
        {
            res["playback"] = json!(cmd);
        }
        if full {
            res["tracks"] = json!(self.lib.tracks);
            if self.lib.demo {
                res["demos"] = json!(self.demos)
            }
        }
        res["state"] = json!({"queue":self.queue,"playing":self.audio.sink.as_ref().is_some_and(|s|!s.is_paused()),
         "loaded":self.audio.sink.is_some(),"likes":self.lib.likes,"lists":self.lib.lists,"recent":self.lib.recent,
         "volume":self.lib.volume,"repeat":self.lib.repeat,"shuffle":self.lib.shuffle,"scanning":self.scan.is_some(),"demo":self.lib.demo});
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

// The WebKit bridge calls both functions synchronously on the AppKit main thread.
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
    let file = PathBuf::from(std::env::var_os("HOME").unwrap())
        .join("Library/Application Support/Spotifuck/library.json");
    STATE.set(Some(App::new(&root, file)));
    let path = CString::new(root.join("ui/index.html").as_os_str().as_encoded_bytes()).unwrap();
    unsafe { run_window(path.as_ptr()) }
}

#[cfg(test)]
mod tests;
