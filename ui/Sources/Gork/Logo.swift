import AppKit
import SwiftUI

/// The Gork mark: Gork's own block character (on a graphite tile for the app icon).
/// Drawn on a 100×100 grid. `appIcon` adds the macOS icon margin and shadow (for the Dock / app switcher).
struct GorkLogo: View {
    var size: CGFloat
    var appIcon = false

    var body: some View {
        Canvas { ctx, canvas in
            let s = canvas.width / 100
            ctx.scaleBy(x: s, y: s)
            if appIcon {
                // macOS icon grid: the shape is ~80% of the canvas, centered, with a soft shadow.
                ctx.translateBy(x: 10, y: 10)
                ctx.scaleBy(x: 0.8, y: 0.8)
            }
            let tile = Path(roundedRect: CGRect(x: 0, y: 0, width: 100, height: 100), cornerRadius: 23, style: .continuous)
            if appIcon {
                var shadow = ctx
                shadow.addFilter(.shadow(color: .black.opacity(0.22), radius: 3, x: 0, y: 1.5))
                shadow.fill(tile, with: .color(Color(hex: "#0B0B0C")))
            }
            // The tile is only for the app icon; in the app the character stands on its own.
            if appIcon {
                ctx.fill(tile, with: .linearGradient(Gradient(colors: [Color(hex: "#232327"), Color(hex: "#0B0B0C")]), startPoint: .zero, endPoint: CGPoint(x: 0, y: 100)))
                ctx.stroke(tile, with: .color(.white.opacity(0.08)), lineWidth: 1)
            }
            var g = ctx
            if appIcon { g.translateBy(x: 16, y: 14) }
            Blocks.draw(g, size: appIcon ? 68 : 100, ch: Blocks.char(Blocks.gork), working: false, t: 0.3, seed: 0)
        }
        .frame(width: size, height: size)
        .accessibilityLabel("Gork")
    }

    /// The app icon as an image, for the Dock and app switcher.
    @MainActor
    static func iconImage(size: CGFloat = 1024) -> NSImage? {
        let r = ImageRenderer(content: GorkLogo(size: size, appIcon: true))
        r.scale = 1
        return r.nsImage
    }

    /// Writes the PNG sizes `iconutil` needs into `dir` (an .iconset folder). Used by `make app`.
    @MainActor
    static func exportIconset(to dir: URL) throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        for base in [16, 32, 128, 256, 512] {
            for scale in [1, 2] {
                let px = CGFloat(base * scale)
                let r = ImageRenderer(content: GorkLogo(size: px, appIcon: true))
                r.scale = 1
                guard let cg = r.cgImage else { continue }
                let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
                let name = scale == 1 ? "icon_\(base)x\(base).png" : "icon_\(base)x\(base)@2x.png"
                try png?.write(to: dir.appendingPathComponent(name))
            }
        }
    }
}
