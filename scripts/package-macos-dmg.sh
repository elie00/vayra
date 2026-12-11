#!/bin/bash
# Build the personal macOS disk image from a finished, locally signed app.
set -euo pipefail
app=${1:?Expected a VAYRA.app bundle}
image=${2:?Expected a new .dmg path}
if [[ -e "$image" || -L "$image" ]]; then
  echo "Output already exists: $image" >&2
  exit 1
fi
codesign --verify --deep --strict "$app"
stage=$(mktemp -d "${TMPDIR:-/tmp}/vayra-image.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir -p "$(dirname "$image")"
ditto "$app" "$stage/VAYRA.app"
ln -s /Applications "$stage/Applications"
hdiutil create -volname VAYRA -srcfolder "$stage" -format UDZO "$image"
hdiutil verify "$image"
shasum -a 256 "$image"
