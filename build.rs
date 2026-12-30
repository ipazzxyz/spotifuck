fn main() {
    println!("cargo:rerun-if-changed=src/macos.m");
    let mut build = cc::Build::new();
    if cfg!(debug_assertions) {
        build.define("PLAYER_TEST", None);
    }
    build
        .file("src/macos.m")
        .flag("-fobjc-arc")
        .compile("macos");
    for framework in ["AppKit", "Foundation", "WebKit"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}
