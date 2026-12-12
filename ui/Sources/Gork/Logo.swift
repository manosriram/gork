import AppKit
import SwiftUI

/// The Gork mark ("Peekaboo"): a bot peeking up from the bottom edge of a teal squircle, orange antenna, eyes up.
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
            ctx.fill(tile, with: .linearGradient(
                Gradient(colors: [Color(hex: "#4FD1DF"), Color(hex: "#0A7285")]),
                startPoint: CGPoint(x: 20, y: 0), endPoint: CGPoint(x: 80, y: 100)))

            // Sparkle.
            var star = Path()
            for (i, p) in [(27, 20), (29, 26), (35, 28), (29, 30), (27, 36), (25, 30), (19, 28), (25, 26)].enumerated() {
                let pt = CGPoint(x: p.0, y: p.1)
                if i == 0 { star.move(to: pt) } else { star.addLine(to: pt) }
            }
            star.closeSubpath()
            ctx.fill(star, with: .color(.white.opacity(0.85)))

            // Head rising from the bottom edge (clipped to the tile), with a soft shadow below.
            var head = Path()
            head.move(to: CGPoint(x: 16, y: 104))
            head.addLine(to: CGPoint(x: 16, y: 70))
            head.addQuadCurve(to: CGPoint(x: 50, y: 40), control: CGPoint(x: 16, y: 40))
            head.addQuadCurve(to: CGPoint(x: 84, y: 70), control: CGPoint(x: 84, y: 40))
            head.addLine(to: CGPoint(x: 84, y: 104))
            head.closeSubpath()
            var inside = ctx
            inside.clip(to: tile)
            inside.fill(head.offsetBy(dx: 0, dy: 3), with: .color(Color(hex: "#06404B").opacity(0.25)))
            inside.fill(head, with: .color(Color(hex: "#FFF6E9")))

            // Antenna.
            var stem = Path()
            stem.move(to: CGPoint(x: 50, y: 40))
            stem.addQuadCurve(to: CGPoint(x: 56, y: 26), control: CGPoint(x: 50, y: 31))
            ctx.stroke(stem, with: .color(Color(hex: "#FFF6E9")), style: StrokeStyle(lineWidth: 3.2, lineCap: .round))
            ctx.fill(Path(ellipseIn: CGRect(x: 52, y: 18.5, width: 11, height: 11)), with: .color(Color(hex: "#FF8A4C")))

            // Eyes looking up, and cheeks.
            let ink = Color(hex: "#24213A")
            for x in [38.0, 62.0] {
                let white = Path(ellipseIn: CGRect(x: x - 7.5, y: 56.5, width: 15, height: 15))
                ctx.fill(white, with: .color(.white))
                ctx.stroke(white, with: .color(ink), lineWidth: 2)
                ctx.fill(Path(ellipseIn: CGRect(x: x + 1 - 3.6, y: 60.5 - 3.6, width: 7.2, height: 7.2)), with: .color(ink))
                let cx = x == 38 ? 26.0 : 74.0
                ctx.fill(Path(ellipseIn: CGRect(x: cx - 5, y: 75, width: 10, height: 6)), with: .color(Color(hex: "#FF9EB1").opacity(0.75)))
            }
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
