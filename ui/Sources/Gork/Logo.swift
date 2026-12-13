import AppKit
import SwiftUI

/// The Gork mark ("Peekaboo orange"): Gork, the orange snack doodle, rising from the bottom edge of a teal squircle.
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
                shadow.addFilter(.shadow(color: .black.opacity(0.28), radius: 3, x: 0, y: 1.5))
                shadow.fill(tile, with: .color(Color(hex: "#0A7285")))
            }
            ctx.fill(tile, with: .color(Color(hex: "#12B8A6")))

            // Gork, the orange snack doodle, rising from the bottom edge (clipped to the tile).
            var g = ctx
            g.clip(to: tile)
            g.translateBy(x: -12.5, y: 20)
            g.scaleBy(x: 1.25, y: 1.25)
            let ink = Color(hex: "#1C1B19")
            for (d, fill) in [("M50 24 C69 23 83 37 82 56 C81 75 68 87 49 86 C31 86 18 74 18 56 C18 37 32 24 50 24Z", "#FFB27A"),
                              ("M50 24 C51 15 59 10 68 12 C65 20 58 25 50 24Z", "#9FE08A")] {
                let p = AvatarArt.svg(d)
                var o = g; o.translateBy(x: 3.5, y: 3.5); o.fill(p, with: .color(Color(hex: fill))) // off-register fill
                g.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2.8, lineCap: .round, lineJoin: .round))
            }
            for x in [37.0, 63.0] {
                g.fill(Path(ellipseIn: CGRect(x: x - 4.2, y: 51.8, width: 8.4, height: 8.4)), with: .color(ink))
                g.fill(Path(ellipseIn: CGRect(x: x + 1.4 - 1.5, y: 54.5 - 1.5, width: 3, height: 3)), with: .color(.white))
                let cx = x < 50 ? 32.0 : 68.0
                g.fill(Path(ellipseIn: CGRect(x: cx - 4.5, y: 60.4, width: 9, height: 5.2)), with: .color(Color(hex: "#FF7A9A").opacity(0.45)))
            }
            g.stroke(AvatarArt.svg("M46 62 Q50 66 54 62"), with: .color(ink), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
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
