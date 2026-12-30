use super::*;
use rodio::Source;
use std::{fs, path::Path};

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
    let mut app = App::new(path.clone());
    app.lib.tracks = library::scan(
        vec![PathBuf::from("demo/0.wav")],
        Default::default(),
        Path::new("target/test-covers"),
    )
    .added;
    let id = app.lib.tracks[0].id.clone();
    app.update(&json!({"cmd":"list","name":"Тест","id":id}));
    app.update(&json!({"cmd":"like","id":id}));
    let mut app = App::new(path.clone());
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
    audio.play(Path::new("demo/1.wav"), 0., 3, 25.).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    let s = audio.sink.as_ref().unwrap();
    assert!(s.get_pos().as_secs_f64() > 0.1);
    let before = s.get_pos();
    audio.equalizer.set(equalizer::Settings {
        enabled: true,
        gains: [4, 3, 2, 0, -2, -1, 1, 3, 3, 2],
        ..Default::default()
    });
    std::thread::sleep(std::time::Duration::from_millis(150));
    assert!(s.get_pos() > before);
    s.pause();
    audio.seek(10.).unwrap();
    let s = audio.sink.as_ref().unwrap();
    assert!(s.is_paused());
    s.play();
    std::thread::sleep(std::time::Duration::from_millis(250));
    assert!(s.get_pos().as_secs_f64() > 10.);
}

#[test]
fn no_builtin_tracks() {
    let app =
        App::new(std::env::temp_dir().join(format!("spotifuck-{}.json", rand::random::<u64>())));
    assert!(app.queue.ids.is_empty());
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
    let mut app = App::new(path.clone());
    let layout = json!({"left":356,"right":280,"collapsed":true,"panel":"queue","hidden":["recent","about"],"compact":true,"theme":"ocean","vim":true});
    assert!(
        app.update(&json!({"cmd":"layout","layout":layout}))
            .is_none()
    );
    assert!(!path.exists());
    let mut app = App::new(path.clone());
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

#[test]
fn equalizer_preserves_legacy_libraries_and_only_saves_committed_changes() {
    let path = std::env::temp_dir().join(format!("spotifuck-{}.json", rand::random::<u64>()));
    fs::write(&path, br#"{"volume":0.45,"likes":["d1"]}"#).unwrap();
    let mut app = App::new(path.clone());
    let mut eq = equalizer::Settings {
        enabled: true,
        ..Default::default()
    };
    eq.gains[0] = 7;
    eq.custom = eq.gains;
    app.update(&json!({"cmd":"previewEq","eq":eq}));
    assert_eq!(Library::load(&path).unwrap().equalizer, Default::default());
    app.update(&json!({"cmd":"equalizer","eq":eq}));
    let mut loaded = App::new(path.clone());
    assert_eq!(
        loaded.update(&json!({"cmd":"init"})).unwrap()["eq"],
        json!(eq)
    );
    assert_eq!(loaded.lib.volume, 0.45);
    assert_eq!(loaded.lib.likes, ["d1"]);
    fs::remove_file(path).unwrap();
}

#[test]
#[ignore = "uses the Mac's audio output at zero gain"]
fn automatic_crossfade_and_pause() {
    use std::{thread::sleep, time::Duration};
    let path = std::env::temp_dir().join(format!("spotifuck-fade-{}.json", rand::random::<u64>()));
    let mut app = App::new(path.clone());
    app.lib.tracks = library::demos(Path::new("."));
    app.default_queue();
    app.lib.volume = 0.;
    app.update(&json!({"cmd":"crossfade","value":4}));
    assert_eq!(Library::load(&path).unwrap().crossfade, 4);
    app.start().unwrap();
    sleep(Duration::from_millis(150));
    app.audio.seek(20.).unwrap();
    sleep(Duration::from_millis(200));
    app.update(&json!({"cmd":"tick"}));
    assert_eq!(app.queue.index, 1);
    app.audio.toggle();
    assert!(app.audio.outgoing.as_ref().unwrap().is_paused());
    assert!(app.audio.sink.as_ref().unwrap().is_paused());
    app.audio.toggle();
    sleep(Duration::from_millis(150));
    app.audio.seek(2.).unwrap();
    assert!(app.audio.outgoing.is_none());
    app.update(&json!({"cmd":"crossfade","value":0}));
    app.update(&json!({"cmd":"next"}));
    assert!(app.audio.outgoing.is_none());
    fs::remove_file(path).unwrap();
}

#[test]
fn metadata_edits_preserve_references_and_only_write_tags_when_requested() {
    let root = std::env::temp_dir().join(format!("tags-{}", rand::random::<u64>()));
    fs::create_dir(&root).unwrap();
    let path = root.join("sample.wav");
    fs::copy("demo/0.wav", &path).unwrap();
    let library_path = root.join("library.json");
    let mut app = App::new(library_path.clone());
    app.lib.tracks = library::scan(vec![path.clone()], Default::default(), &root).added;
    let id = app.lib.tracks[0].id.clone();
    app.update(&json!({"cmd":"list","name":"Тест","id":id}));
    app.update(&json!({"cmd":"like","id":id}));
    let mut edit = json!({"cmd":"metadata","id":id,"artist":"Ёж","title":"Песня","album":"Весна"});
    app.update(&edit).unwrap();
    assert_eq!(fs::read("demo/0.wav").unwrap(), fs::read(&path).unwrap());
    let saved = Library::load(&library_path).unwrap();
    assert_eq!(saved.tracks[0].title, "Песня");
    assert_eq!(saved.lists[0].ids[0], id);
    assert_eq!(saved.likes[0], id);
    edit["write"] = json!(true);
    let response = app.update(&edit).unwrap();
    assert_eq!(response["edited"], id, "{response}");
    let scan = library::scan(vec![path.clone()], Default::default(), &root);
    let t = &scan.added[0];
    assert_eq!((&*t.artist, &*t.album, &*t.title), ("Ёж", "Весна", "Песня"));
    assert!(rodio::Decoder::try_from(fs::File::open(&path).unwrap()).is_ok());
    fs::remove_file(path).unwrap();
    fs::remove_file(library_path).unwrap();
    fs::remove_dir(root).unwrap();
}

#[test]
fn batch_album_art_preserves_titles_and_shared_cover() {
    let root = std::env::temp_dir().join(format!("batch-{}", rand::random::<u64>()));
    fs::create_dir(&root).unwrap();
    let mut app = App::new(root.join("library.json"));
    for i in 0..2 {
        let path = root.join(format!("{i}.wav"));
        fs::copy("demo/0.wav", &path).unwrap();
        library::write_tags(
            &path,
            &library::Patch {
                title: Some(format!("Song {i}")),
                ..Default::default()
            },
            None,
        )
        .unwrap();
        app.lib
            .tracks
            .extend(library::scan(vec![path], Default::default(), &root).added);
    }
    let ids: Vec<_> = app.lib.tracks.iter().map(|t| t.id.clone()).collect();
    let mut art = Vec::new();
    image::codecs::jpeg::JpegEncoder::new(&mut art)
        .encode_image(&image::RgbImage::new(32, 32))
        .unwrap();
    let change = json!({"cmd":"metadata","ids":ids,"write":true,"album":"Live","cover":STANDARD.encode(&art)});
    assert!(app.update(&change).is_none());
    let r = (0..500)
        .find_map(|_| {
            std::thread::sleep(std::time::Duration::from_millis(10));
            app.update(&json!({"cmd":"tick"}))
        })
        .expect("tag worker timeout");
    assert!(r["editError"].is_null(), "{r}");
    let key = app.lib.tracks[0].art.clone();
    for (i, t) in app.lib.tracks.iter().enumerate() {
        assert_eq!(t.art, key);
        let tag = lofty::read_from_path(&t.path).unwrap();
        use lofty::{file::TaggedFileExt, tag::Accessor};
        let tag = tag.primary_tag().unwrap();
        assert_eq!(tag.title().unwrap(), format!("Song {i}"));
        assert_eq!(tag.album().as_deref(), Some("Live"));
        assert_eq!(tag.pictures()[0].data(), art);
    }
    app.update(&json!({"cmd":"forget","id":ids[0]}));
    assert!(root.join("covers").join(&key).exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn playlist_cover_survives_reload_and_resets() {
    let dir = std::env::temp_dir().join(format!("playlist-{}", rand::random::<u64>()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("library.json");
    fs::write(&path, r#"{"lists":[{"name":"old","ids":[]}]}"#).unwrap();
    let mut app = App::new(path.clone());
    assert!(app.lib.lists[0].art.is_empty());
    let mut art = Vec::new();
    image::codecs::jpeg::JpegEncoder::new(&mut art)
        .encode_image(&image::RgbImage::new(32, 32))
        .unwrap();
    let encoded = STANDARD.encode(art);
    let response = app
        .update(&json!({"cmd":"playlistCover","n":0,"cover":encoded}))
        .unwrap();
    assert_eq!(response["playlistEdited"], 0);
    let mut app = App::new(path.clone());
    let key = app.lib.lists[0].art.clone();
    assert_eq!(
        app.update(&json!({"cmd":"art","key":key})).unwrap()["image"],
        encoded
    );
    app.update(&json!({"cmd":"playlistCover","n":0,"reset":true}));
    assert!(App::new(path).lib.lists[0].art.is_empty());
    assert!(!dir.join("covers").join(key).exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn drag_group_to_playlist_and_queue() {
    let path = std::env::temp_dir().join(format!("drag-{}.json", rand::random::<u64>()));
    let mut app = App::new(path.clone());
    app.lib.tracks = library::demos(Path::new("."));
    app.default_queue();
    app.update(&json!({"cmd":"list","name":"Mix"}));
    let add =
        json!({"cmd":"dropTracks","target":"playlist","ids":["d0","d1","d2","d2","unknown"],"n":0});
    app.update(&add);
    app.update(&add);
    app.update(&json!({"cmd":"dropTracks","target":"reorder","ids":["d0","d1"],"n":0,"anchor":"d2","after":true}));
    assert_eq!(App::new(path.clone()).lib.lists[0].ids, ["d2", "d0", "d1"]);
    app.update(&json!({"cmd":"dropTracks","target":"queue","ids":["d3","d4"],"n":1}));
    app.update(&json!({"cmd":"dropTracks","target":"queue","ids":["d3"],"from":1,"n":4}));
    assert_eq!(app.queue.ids, ["d0", "d4", "d1", "d3", "d2", "d3", "d4"]);
    assert_eq!(app.queue.ids, app.queue.order);
    assert_eq!(app.queue.current(), Some("d0"));
    fs::remove_file(path).unwrap();
}

#[test]
#[ignore = "uses the Mac's audio output at zero gain"]
fn system_transport_commands() {
    let path = std::env::temp_dir().join(format!("transport-{}.json", rand::random::<u64>()));
    let mut app = App::new(path.clone());
    app.lib.tracks = library::demos(Path::new("."));
    app.lib.volume = 0.;
    app.default_queue();
    for (cmd, playing, index) in [
        ("resume", true, 0),
        ("pause", false, 0),
        ("pause", false, 0),
        ("resume", true, 0),
        ("resume", true, 0),
        ("next", true, 1),
        ("prev", true, 0),
        ("stop", false, 0),
    ] {
        let state = app.update(&json!({"cmd":cmd})).unwrap();
        assert_eq!(state["state"]["playing"], playing, "{cmd}");
        assert_eq!(app.queue.index, index);
    }
    assert!(app.audio.sink.is_none());
    fs::remove_file(path).unwrap();
}
