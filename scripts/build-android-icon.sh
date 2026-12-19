#!/bin/bash
# Rebuild the Android adaptive, monochrome, and legacy launcher icons from the macOS Nacre artwork.
set -euo pipefail
cd "$(dirname "$0")/.."
source_png=src/assets/brand/vayra/vayra-icon-macos.png
icon_dirs=(
  "src-tauri/icons/android"
  "src-tauri/gen/android/app/src/main/res"
)
temp=$(mktemp -d "${TMPDIR:-/tmp}/vayra-android-icon.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
mkdir -p "$temp/swift-cache"

# Render 1024px masters:
# - foreground.png: transparent canvas with sculpted Nacre emblem strictly inside the 66/108 adaptive safe zone
# - monochrome.png: crisp white (#FFFFFF) alpha-masked silhouette aligned to the foreground master
# - launcher.png: rounded-square marine #0C141B canvas with centered Nacre emblem
# - round.png: circular marine #0C141B canvas with centered Nacre emblem
swift -module-cache-path "$temp/swift-cache" - "$source_png" \
  "$temp/foreground.png" "$temp/monochrome.png" \
  "$temp/launcher.png" "$temp/round.png" <<'SWIFT'
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
let inputURL = URL(fileURLWithPath: args[1])
let fgURL = URL(fileURLWithPath: args[2])
let monoURL = URL(fileURLWithPath: args[3])
let launcherURL = URL(fileURLWithPath: args[4])
let roundURL = URL(fileURLWithPath: args[5])

guard let source = CGImageSourceCreateWithURL(inputURL as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)
else { fatalError("Cannot load VAYRA artwork") }

let srcW = image.width
let srcH = image.height
var src = [UInt8](repeating: 0, count: srcW * srcH * 4)
guard let readCtx = CGContext(
    data: &src, width: srcW, height: srcH, bitsPerComponent: 8,
    bytesPerRow: srcW * 4, space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else { fatalError("Cannot decode VAYRA artwork") }
readCtx.draw(image, in: CGRect(x: 0, y: 0, width: srcW, height: srcH))

// Crop strictly inside the macOS rounded-tile bezel so outer rim highlights are excluded.
let cropX0 = Int(Double(srcW) * 0.185)  // ~232 on 1254px
let cropX1 = Int(Double(srcW) * 0.815)  // ~1022
let cropY0 = Int(Double(srcH) * 0.180)  // ~225
let cropY1 = Int(Double(srcH) * 0.805)  // ~1009
let cw = cropX1 - cropX0
let ch = cropY1 - cropY0

@inline(__always)
func srcRGB(_ x: Int, _ y: Int) -> (Double, Double, Double) {
    let i = (y * srcW + x) * 4
    return (Double(src[i]), Double(src[i + 1]), Double(src[i + 2]))
}

@inline(__always)
func lum(_ r: Double, _ g: Double, _ b: Double) -> Double {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Fit a smooth quadratic surface to the marine background using dark border samples
// of the cropped interior region (the emblem does not touch the crop border).
var bgSamplesX = [Double]()
var bgSamplesY = [Double]()
var bgSamplesR = [Double]()
var bgSamplesG = [Double]()
var bgSamplesB = [Double]()

func addBorderBand(xRange: Range<Int>, yRange: Range<Int>, step: Int) {
    for y in stride(from: yRange.lowerBound, to: yRange.upperBound, by: step) {
        for x in stride(from: xRange.lowerBound, to: xRange.upperBound, by: step) {
            let (r, g, b) = srcRGB(x, y)
            let nx = (Double(x - cropX0) / Double(cw)) * 2.0 - 1.0
            let ny = (Double(y - cropY0) / Double(ch)) * 2.0 - 1.0
            bgSamplesX.append(nx)
            bgSamplesY.append(ny)
            bgSamplesR.append(r)
            bgSamplesG.append(g)
            bgSamplesB.append(b)
        }
    }
}

addBorderBand(xRange: cropX0..<cropX1, yRange: cropY0..<(cropY0 + 12), step: 8)
addBorderBand(xRange: cropX0..<cropX1, yRange: (cropY1 - 12)..<cropY1, step: 8)
addBorderBand(xRange: cropX0..<(cropX0 + 12), yRange: cropY0..<cropY1, step: 8)
addBorderBand(xRange: (cropX1 - 12)..<cropX1, yRange: cropY0..<cropY1, step: 8)
// Also sample the open dark center of the emblem (never touches crescents).
let midX = (cropX0 + cropX1) / 2
let midY = (cropY0 + cropY1) / 2
addBorderBand(xRange: (midX - 60)..<(midX + 60), yRange: (midY - 60)..<(midY + 60), step: 15)

// Simple 6-term quadratic least squares: [1, x, y, x^2, xy, y^2] via Gaussian elimination.
func fitQuad(_ xs: [Double], _ ys: [Double], _ zs: [Double]) -> [Double] {
    let n = 6
    var ata = [[Double]](repeating: [Double](repeating: 0, count: n + 1), count: n)
    for i in 0..<xs.count {
        let x = xs[i], y = ys[i], z = zs[i]
        let f = [1.0, x, y, x * x, x * y, y * y]
        for r in 0..<n {
            for c in 0..<n { ata[r][c] += f[r] * f[c] }
            ata[r][n] += f[r] * z
        }
    }
    for col in 0..<n {
        var pivot = col
        for r in (col + 1)..<n where abs(ata[r][col]) > abs(ata[pivot][col]) { pivot = r }
        ata.swapAt(col, pivot)
        let div = ata[col][col]
        for c in col...n { ata[col][c] /= div }
        for r in 0..<n where r != col {
            let factor = ata[r][col]
            for c in col...n { ata[r][c] -= factor * ata[col][c] }
        }
    }
    return ata.map { $0[n] }
}

let coefR = fitQuad(bgSamplesX, bgSamplesY, bgSamplesR)
let coefG = fitQuad(bgSamplesX, bgSamplesY, bgSamplesG)
let coefB = fitQuad(bgSamplesX, bgSamplesY, bgSamplesB)

func evalBG(_ lx: Int, _ ly: Int) -> (Double, Double, Double) {
    let nx = (Double(lx) / Double(cw)) * 2.0 - 1.0
    let ny = (Double(ly) / Double(ch)) * 2.0 - 1.0
    func eval(_ c: [Double]) -> Double {
        c[0] + c[1] * nx + c[2] * ny + c[3] * nx * nx + c[4] * nx * ny + c[5] * ny * ny
    }
    return (eval(coefR), eval(coefG), eval(coefB))
}

// Flood-fill the exterior background and the interior hollow from known background seeds.
// Because the Nacre crescents have a sharp edge against the dark marine background,
// flood-filling preserves every darker metallic crease strictly inside the crescents.
var isBG = [Bool](repeating: false, count: cw * ch)
var queue = [Int]()
queue.reserveCapacity(cw * ch / 2)

func isBackgroundCandidate(_ lx: Int, _ ly: Int) -> Bool {
    let (r, g, b) = srcRGB(cropX0 + lx, cropY0 + ly)
    let (br, bg, bb) = evalBG(lx, ly)
    let dLum = lum(r, g, b) - lum(br, bg, bb)
    let dR = r - br
    // Keep strictly outside the anti-aliased Nacre rim.
    return dLum < 42.0 && dR < 38.0
}

func enqueue(_ lx: Int, _ ly: Int) {
    guard lx >= 0, lx < cw, ly >= 0, ly < ch else { return }
    let idx = ly * cw + lx
    guard !isBG[idx], isBackgroundCandidate(lx, ly) else { return }
    isBG[idx] = true
    queue.append(idx)
}

for x in 0..<cw { enqueue(x, 0); enqueue(x, ch - 1) }
for y in 0..<ch { enqueue(0, y); enqueue(cw - 1, y) }
// Interior hollow of the crescent pair.
enqueue(midX - cropX0, midY - cropY0)
// Small lower triangle between the two crossed tips.
let lowerCrossY = Int(Double(srcH) * 0.765) - cropY0
enqueue(midX - cropX0, lowerCrossY)

var head = 0
while head < queue.count {
    let idx = queue[head]
    head += 1
    let lx = idx % cw
    let ly = idx / cw
    enqueue(lx - 1, ly)
    enqueue(lx + 1, ly)
    enqueue(lx, ly - 1)
    enqueue(lx, ly + 1)
}

// Build premultiplied RGBA buffers for the extracted Nacre emblem and its white silhouette.
// Pixels enclosed by the flood fill are kept fully opaque; pixels directly bordering the
// background receive smooth anti-aliased alpha derived from their contrast over the marine fit.
var emblem = [UInt8](repeating: 0, count: cw * ch * 4)
var mono = [UInt8](repeating: 0, count: cw * ch * 4)

var minX = cw, maxX = -1, minY = ch, maxY = -1

func touchesBG(_ lx: Int, _ ly: Int, radius: Int) -> Bool {
    for dy in -radius...radius {
        let ny = ly + dy
        if ny < 0 || ny >= ch { return true }
        for dx in -radius...radius {
            let nx = lx + dx
            if nx < 0 || nx >= cw || isBG[ny * cw + nx] { return true }
        }
    }
    return false
}

for ly in 0..<ch {
    for lx in 0..<cw {
        let idx = ly * cw + lx
        if isBG[idx] { continue }

        let (r, g, b) = srcRGB(cropX0 + lx, cropY0 + ly)
        var alpha = 1.0
        var outR = r
        var outG = g
        var outB = b

        if touchesBG(lx, ly, radius: 1) {
            let (br, bg, bb) = evalBG(lx, ly)
            let bLum = lum(br, bg, bb)
            let pLum = lum(r, g, b)
            // Soft anti-aliased edge ramp over the local background luminance.
            let t = max(0.0, min(1.0, (pLum - (bLum + 26.0)) / 92.0))
            alpha = t * t * (3.0 - 2.0 * t)
            if alpha > 0.02 {
                // Unmix the marine background from partial-alpha edge pixels to eliminate halos.
                outR = max(0.0, min(255.0, (r - br * (1.0 - alpha)) / alpha))
                outG = max(0.0, min(255.0, (g - bg * (1.0 - alpha)) / alpha))
                outB = max(0.0, min(255.0, (b - bb * (1.0 - alpha)) / alpha))
            } else {
                alpha = 0.0
            }
        }

        guard alpha > 0.01 else { continue }
        let aByte = UInt8(max(0, min(255, (alpha * 255.0).rounded())))
        let p = idx * 4
        emblem[p] = UInt8(max(0, min(255, (outR * alpha).rounded())))
        emblem[p + 1] = UInt8(max(0, min(255, (outG * alpha).rounded())))
        emblem[p + 2] = UInt8(max(0, min(255, (outB * alpha).rounded())))
        emblem[p + 3] = aByte

        mono[p] = aByte
        mono[p + 1] = aByte
        mono[p + 2] = aByte
        mono[p + 3] = aByte

        if aByte > 24 {
            if lx < minX { minX = lx }
            if lx > maxX { maxX = lx }
            if ly < minY { minY = ly }
            if ly > maxY { maxY = ly }
        }
    }
}

guard maxX > minX, maxY > minY else { fatalError("Failed to extract Nacre emblem") }

// Compute the exact minimum-ish bounding circle centered on the emblem bbox center
// so every tip stays strictly inside Android's 66/108 adaptive safe zone.
let cx = Double(minX + maxX) / 2.0
let cy = Double(minY + maxY) / 2.0
var maxRadius = 0.0
for ly in minY...maxY {
    for lx in minX...maxX {
        if emblem[(ly * cw + lx) * 4 + 3] > 24 {
            let d = hypot(Double(lx) - cx, Double(ly) - cy)
            if d > maxRadius { maxRadius = d }
        }
    }
}

func makeCGImage(_ bytes: inout [UInt8], width: Int, height: Int) -> CGImage {
    guard let ctx = CGContext(
        data: &bytes, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width * 4, space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let img = ctx.makeImage() else { fatalError("Cannot create bitmap") }
    return img
}

let fullEmblemImg = makeCGImage(&emblem, width: cw, height: ch)
let fullMonoImg = makeCGImage(&mono, width: cw, height: ch)

let pad = 2
let bx0 = max(0, minX - pad)
let by0 = max(0, minY - pad)
let bx1 = min(cw, maxX + 1 + pad)
let by1 = min(ch, maxY + 1 + pad)
let cropRect = CGRect(x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0)
guard let emblemCrop = fullEmblemImg.cropping(to: cropRect),
      let monoCrop = fullMonoImg.cropping(to: cropRect)
else { fatalError("Cannot crop extracted emblem") }

// Offset of the true bbox center relative to the cropped image center (CoreGraphics Y-up).
let subW = Double(bx1 - bx0)
let subH = Double(by1 - by0)
let localCX = cx - Double(bx0)
let localCY = cy - Double(by0)
let maxDiameter = maxRadius * 2.0

func savePNG(_ image: CGImage, to url: URL) {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { fatalError("Cannot create PNG destination") }
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else { fatalError("Cannot write PNG") }
}

func newCanvas(_ size: Int) -> CGContext {
    guard let ctx = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8,
        bytesPerRow: 0, space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { fatalError("Cannot create output canvas") }
    ctx.interpolationQuality = .high
    return ctx
}

func drawCentered(_ ctx: CGContext, img: CGImage, canvas: Double, targetDiameter: Double) {
    let scale = targetDiameter / maxDiameter
    let drawW = subW * scale
    let drawH = subH * scale
    // Keep the bbox center dead-center on the canvas (flip Y for CG bottom-left origin).
    let drawX = canvas * 0.5 - localCX * scale
    let drawY = canvas * 0.5 - (subH - localCY) * scale
    ctx.draw(img, in: CGRect(x: drawX, y: drawY, width: drawW, height: drawH))
}

let master = 1024
let marineR = 12.0 / 255.0
let marineG = 20.0 / 255.0
let marineB = 27.0 / 255.0

// Adaptive safe zone is 66/108 ≈ 61.1% diameter. Use 60/108 (55.56%) for crisp breathing room.
let adaptiveDiameter = Double(master) * (60.0 / 108.0)

let fgCtx = newCanvas(master)
drawCentered(fgCtx, img: emblemCrop, canvas: Double(master), targetDiameter: adaptiveDiameter)
guard let fgImage = fgCtx.makeImage() else { fatalError("Cannot render foreground") }
savePNG(fgImage, to: fgURL)

let monoCtx = newCanvas(master)
drawCentered(monoCtx, img: monoCrop, canvas: Double(master), targetDiameter: adaptiveDiameter)
guard let monoImage = monoCtx.makeImage() else { fatalError("Cannot render monochrome") }
savePNG(monoImage, to: monoURL)

// Legacy square/squircle launcher icon: marine #0C141B rounded tile with generous Nacre mark.
let legacyCtx = newCanvas(master)
let legacyTile = CGRect(x: 64, y: 64, width: master - 128, height: master - 128)
let legacyRadius = CGFloat(master - 128) * 0.22
legacyCtx.addPath(CGPath(roundedRect: legacyTile, cornerWidth: legacyRadius, cornerHeight: legacyRadius, transform: nil))
legacyCtx.clip()
legacyCtx.setFillColor(red: marineR, green: marineG, blue: marineB, alpha: 1.0)
legacyCtx.fill(legacyTile)
drawCentered(legacyCtx, img: emblemCrop, canvas: Double(master), targetDiameter: Double(master) * 0.68)
guard let legacyImage = legacyCtx.makeImage() else { fatalError("Cannot render launcher") }
savePNG(legacyImage, to: launcherURL)

// Legacy round launcher icon: marine #0C141B circular mask with centered Nacre mark.
let roundCtx = newCanvas(master)
let roundRect = CGRect(x: 32, y: 32, width: master - 64, height: master - 64)
roundCtx.addEllipse(in: roundRect)
roundCtx.clip()
roundCtx.setFillColor(red: marineR, green: marineG, blue: marineB, alpha: 1.0)
roundCtx.fill(roundRect)
drawCentered(roundCtx, img: emblemCrop, canvas: Double(master), targetDiameter: Double(master) * 0.68)
guard let roundImage = roundCtx.makeImage() else { fatalError("Cannot render round launcher") }
savePNG(roundImage, to: roundURL)

print(String(format: "Extracted emblem bbox=(%d..%d, %d..%d) w=%d h=%d maxRadius=%.1fpx adaptiveDiameter=%.1fpx",
             cropX0 + minX, cropX0 + maxX, cropY0 + minY, cropY0 + maxY,
             maxX - minX + 1, maxY - minY + 1, maxRadius, adaptiveDiameter))
SWIFT

densities=(
  "mdpi:48:108"
  "hdpi:72:162"
  "xhdpi:96:216"
  "xxhdpi:144:324"
  "xxxhdpi:192:432"
)

for base_dir in "${icon_dirs[@]}"; do
  for entry in "${densities[@]}"; do
    IFS=":" read -r density legacy_px adaptive_px <<< "$entry"
    out_dir="$base_dir/mipmap-$density"
    mkdir -p "$out_dir"
    sips -z "$legacy_px" "$legacy_px" "$temp/launcher.png" \
      --out "$out_dir/ic_launcher.png" >/dev/null
    sips -z "$legacy_px" "$legacy_px" "$temp/round.png" \
      --out "$out_dir/ic_launcher_round.png" >/dev/null
    sips -z "$adaptive_px" "$adaptive_px" "$temp/foreground.png" \
      --out "$out_dir/ic_launcher_foreground.png" >/dev/null
    sips -z "$adaptive_px" "$adaptive_px" "$temp/monochrome.png" \
      --out "$out_dir/ic_launcher_monochrome.png" >/dev/null
  done
done

echo "Generated Android icons in ${icon_dirs[*]}"
