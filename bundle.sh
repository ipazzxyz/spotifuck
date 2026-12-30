#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=~"
cargo build --release --locked
contents=dist/Spotifuck.app/Contents
mkdir -p "$contents/MacOS" "$contents/Resources" target/Player.iconset
cp Info.plist "$contents/"
cp target/release/spotifuck "$contents/MacOS/spotifuck.new"
mv "$contents/MacOS/spotifuck.new" "$contents/MacOS/spotifuck"
cp -R ui demo "$contents/Resources/"
if [[ ! -e target/Player.icns || icon.swift -nt target/Player.icns ]]; then
  swift -module-cache-path target/swift-cache icon.swift
  iconutil -c icns target/Player.iconset
fi
cp target/Player.icns "$contents/Resources/"
codesign --force --sign - dist/Spotifuck.app
codesign --verify --strict dist/Spotifuck.app
