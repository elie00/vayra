#!/bin/bash
# Test only the finished package. Use the local SDK for client.h, never its media binaries.
set -euo pipefail
app=${1:-src-tauri/target/release/bundle/macos/VAYRA.app}
contents=$(cd "$app/Contents" && pwd -P)
script_dir=$(cd "$(dirname "$0")" && pwd -P)
codesign --verify --deep --strict "$app"
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/vayra-media.XXXXXXXX")
trap 'rm -rf "$sandbox"' EXIT
cd "$sandbox"
mkdir MacOS
ln -s "$contents/Frameworks" Frameworks
clang -std=c11 -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir mpv)" \
  "$script_dir/smoke-macos-media.c" Frameworks/libmpv.2.dylib -o MacOS/check
otool -L MacOS/check | grep -F '@executable_path/../Frameworks/libmpv.2.dylib'
printf '1\n00:00:00,000 --> 00:00:01,000\nVAYRA\n' > fixture.srt
isolated() { env -i PATH=/usr/bin:/bin HOME="$sandbox" "$@"; }
isolated "$contents/MacOS/ffmpeg" -nostdin -loglevel error \
  -f lavfi -i 'testsrc2=size=320x180:rate=24:duration=1' \
  -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=1' \
  -vf subtitles=fixture.srt -c:v mpeg4 -c:a aac fixture.mp4
isolated "$contents/MacOS/ffprobe" -v error -show_entries stream=codec_type -of csv=p=0 fixture.mp4 > streams.txt
grep -qx video streams.txt
grep -qx audio streams.txt
isolated ./MacOS/check
