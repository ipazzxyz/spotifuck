fn main() {
    println!("cargo:rerun-if-changed=src/macos.m");
    println!("cargo:rerun-if-changed=src/commons.inc");
    println!("cargo:rerun-if-changed=src/musicbrainz.inc");
    println!("cargo:rerun-if-changed=src/discovery.inc");
    let mut build = cc::Build::new();
    if cfg!(debug_assertions) {
        build.define("PLAYER_TEST", None);
    }
    build
        .file("src/macos.m")
        .flag("-fobjc-arc")
        .compile("macos");
    for framework in [
        "MediaPlayer",
        "AppKit",
        "Foundation",
        "WebKit",
        "UniformTypeIdentifiers",
    ] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}
