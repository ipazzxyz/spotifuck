use super::*;
use rodio::Source;
use std::fs;

#[test]
fn import_metadata_dedup_and_decode() {
    let dir = PathBuf::from("demo");
    let result = library::scan(
        vec![dir.clone(), dir.join("0.wav")],
        Default::default(),
        Path::new("target/test-covers"),
    );
    assert_eq!(result.added.len(), 5);
    assert_eq!(result.skipped, 0);
    for (t, d) in result.added.iter().zip(library::demos(Path::new("."))) {
        let decoder = rodio::Decoder::try_from(fs::File::open(&t.path).unwrap()).unwrap();
        assert_eq!(d.seconds, t.seconds);
        assert_eq!(decoder.total_duration().unwrap().as_secs_f64(), d.seconds);
        assert!(decoder.take(192000).any(|s| s.abs() > 0.001));
    }
}
#[test]
fn queue_modes_and_removal() {
    let mut q = Queue {
        ids: vec!["a".into(), "b".into(), "c".into()],
        index: 1,
        ..Default::default()
    };
    q.order = q.ids.clone();
    q.arrange(true);
    assert_eq!(q.current(), Some("b"));
    q.arrange(false);
    assert_eq!(q.index, 1);
    assert!(q.step(false, 2, true));
    assert_eq!(q.index, 1);
    assert!(q.step(false, 2, false));
    assert_eq!(q.index, 2);
    assert!(!q.step(false, 0, true));
    assert!(q.step(false, 1, true));
    assert_eq!(q.index, 0);
    assert!(q.step(true, 1, false));
    assert_eq!(q.index, 2);
    q.remove("a");
    assert_eq!(q.current(), Some("c"));
    q.remove("c");
    assert_eq!(q.current(), Some("b"));
    q.remove("b");
    assert!(!q.step(true, 1, true));
}
#[test]
fn persistence_and_removing_a_track() {
    let path = std::env::temp_dir().join(format!("spotifuck-{}.json", rand::random::<u64>()));
    let root = Path::new(".");
    let mut app = App::new(root, path.clone());
    app.lib.tracks = library::scan(
        vec![PathBuf::from("demo/0.wav")],
        Default::default(),
        Path::new("target/test-covers"),
    )
    .added;
    let id = app.lib.tracks[0].id.clone();
    app.update(&json!({"cmd":"list","name":"Тест","id":id}));
    app.update(&json!({"cmd":"like","id":id}));
    let mut app = App::new(root, path.clone());
    assert_eq!(app.lib.likes[0], id);
    assert_eq!(app.lib.lists[0].ids[0], id);
    app.update(&json!({"cmd":"forget","id":id}));
    let lib = Library::load(&path).unwrap();
    assert!(lib.lists[0].ids.is_empty() && lib.likes.is_empty() && lib.tracks.is_empty());
    assert!(root.join("demo/0.wav").exists());
    fs::remove_file(path).unwrap();
}
#[test]
#[ignore = "uses the Mac's audio output at zero gain"]
fn actual_audio_output() {
    let mut audio = Audio::default();
    audio.play(Path::new("demo/1.wav"), 0.).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    let s = audio.sink.as_ref().unwrap();
    assert!(s.get_pos().as_secs_f64() > 0.1);
    s.pause();
    audio.seek(10.).unwrap();
    assert!(s.is_paused());
    s.play();
    std::thread::sleep(std::time::Duration::from_millis(250));
    assert!(s.get_pos().as_secs_f64() > 10.);
}

#[test]
fn hidden_demo_preserves_favorites() {
    let path = std::env::temp_dir().join(format!("spotifuck-{}.json", rand::random::<u64>()));
    let mut app = App::new(Path::new("."), path.clone());
    app.update(&json!({"cmd":"like","id":"d1"}));
    app.update(&json!({"cmd":"demo"}));
    assert!(app.queue.ids.is_empty());
    app.update(&json!({"cmd":"demo"}));
    assert_eq!(app.lib.likes[0], "d1");
    assert_eq!(app.queue.ids.len(), 5);
    fs::remove_file(path).unwrap();
}

#[test]
fn thumbnail_paths_are_local() {
    assert!(library::valid_key("l1a2b3c4d5e6f7890.jpg"));
    assert!(!library::valid_key("l/../../other/dir.jpg"));
    assert!(!library::valid_key("../library.json"));
}

#[test]
#[cfg(debug_assertions)]
fn bridge_preserves_unicode() {
    unsafe extern "C" {
        fn check_bridge(json: *const c_char, expected: *const c_char) -> bool;
    }
    let input = CString::new(json!({"title":"В дороге 🎶"}).to_string()).unwrap();
    let expected = CString::new("receive({\"title\":\"В дороге 🎶\"})").unwrap();
    assert!(unsafe { check_bridge(input.as_ptr(), expected.as_ptr()) });
}

#[test]
#[ignore = "uses the system audio converters"]
fn local_formats() {
    let root = std::env::temp_dir().join(format!("spotifuck-test-{}", rand::random::<u64>()));
    fs::create_dir(&root).unwrap();
    for (container, codec, name) in [
        ("flac", "flac", "Волна.flac"),
        ("AIFF", "BEI16", "Закат.aiff"),
        ("m4af", "aac ", "Космос.m4a"),
    ] {
        let file = root.join(name);
        let status = std::process::Command::new("afconvert")
            .args(["-f", container, "-d", codec, "demo/0.wav"])
            .arg(&file)
            .status()
            .unwrap();
        assert!(status.success());
        let result = library::scan(vec![file.clone()], Default::default(), &root);
        assert_eq!(result.added.len(), 1, "{name}");
        let t = &result.added[0];
        assert_eq!(t.title, file.file_stem().unwrap().to_str().unwrap());
        assert!((22.9..23.2).contains(&t.seconds), "{name}: {}", t.seconds);
        let decoder = rodio::Decoder::try_from(fs::File::open(&file).unwrap()).unwrap();
        assert!(decoder.take(192000).any(|s| s.abs() > 0.001));
        fs::remove_file(file).unwrap();
    }
    fs::remove_dir(root).unwrap();
}

#[test]
fn layout_is_persistent_and_independent_from_music() {
    let path = std::env::temp_dir().join(format!("spotifuck-{}.json", rand::random::<u64>()));
    let mut app = App::new(Path::new("."), path.clone());
    let layout = json!({"left":356,"right":280,"collapsed":true,"panel":"queue","hidden":["recent","about"],"compact":true});
    assert!(
        app.update(&json!({"cmd":"layout","layout":layout}))
            .is_none()
    );
    assert!(!path.exists());
    let mut app = App::new(Path::new("."), path.clone());
    assert_eq!(
        app.update(&json!({"cmd":"init"})).unwrap()["layout"],
        layout
    );
    app.update(&json!({"cmd":"layout","layout":{"panel":""}}));
    let state = app.update(&json!({"cmd":"init"})).unwrap();
    assert_eq!(state["layout"]["panel"], "");
    assert_eq!(state["layout"]["hidden"], json!([]));
    fs::remove_file(path.with_extension("layout.json")).unwrap();
}

#[test]
fn queue_menu_respects_duplicates_and_current_song() {
    let mut q = Queue::default();
    q.insert_next("a");
    q.insert_next("b");
    q.insert_next("c");
    q.insert_next("b");
    assert_eq!(q.ids, ["a", "b", "c", "b"]);
    q.remove_upcoming(0);
    q.remove_upcoming(1);
    assert_eq!(q.ids, ["a", "c", "b"]);
    q.move_next(2);
    assert_eq!(q.ids, ["a", "b", "c"]);
    assert_eq!(q.order, q.ids);
    q.arrange(true);
    q.remove_upcoming(2);
    q.arrange(false);
    assert_eq!(q.ids.len(), 2);
    assert_eq!(q.current(), Some("a"));
}
