#!/bin/bash
# Rebuild the Dock/Finder icon and the macOS menu bar image from the same artwork.
set -euo pipefail
cd "$(dirname "$0")/.."
source_png=src/assets/brand/vayra/vayra-icon-macos.png
icons=src-tauri/icons
temp=$(mktemp -d "${TMPDIR:-/tmp}/vayra-icon.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
iconset="$temp/icon.iconset"
mkdir "$iconset"

swift - "$source_png" "$temp/tile.png" <<'SWIFT'
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// Give IconServices a single opaque macOS tile with a fully transparent margin.
// A partially transparent tile or stray pixels in the margin trigger a second bezel.
let args = CommandLine.arguments
let input = URL(fileURLWithPath: args[1])
let output = URL(fileURLWithPath: args[2])
guard let source = CGImageSourceCreateWithURL(input as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
                              bytesPerRow: 0, space: colorSpace,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
else { fatalError("Cannot load VAYRA artwork") }

// Match the geometry of the original macOS icon across all Retina sizes.
let tile = CGRect(x: 102, y: 102, width: 820, height: 820)
context.addPath(CGPath(roundedRect: tile, cornerWidth: 184, cornerHeight: 184, transform: nil))
context.clip()
context.setFillColor(red: 12 / 255, green: 20 / 255, blue: 27 / 255, alpha: 1)
context.fill(tile)
context.interpolationQuality = .high
// Fit the source tile (x 123…1119, y 128…1131) to the macOS mask.
context.draw(image, in: CGRect(x: 1, y: 2, width: 1031, height: 1024))

guard let icon = context.makeImage(),
      let dest = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil)
else { fatalError("Cannot create icon") }
CGImageDestinationAddImage(dest, icon, nil)
guard CGImageDestinationFinalize(dest) else { fatalError("Cannot write icon") }
SWIFT

for size in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=""
    if [[ $scale == 2 ]]; then suffix="@2x"; fi
    pixels=$((size * scale))
    sips -z "$pixels" "$pixels" "$temp/tile.png" \
      --out "$iconset/icon_${size}x${size}${suffix}.png" >/dev/null
  done
done
iconutil -c icns "$iconset" -o "$temp/icon.icns"
mkdir -p "$icons/macos"
# Tauri uses the original transparent artwork in its 32px menu bar image.
sips -z 32 32 "$source_png" --out "$icons/macos/32x32.png" >/dev/null
cp "$temp/icon.icns" "$icons/icon.icns"
