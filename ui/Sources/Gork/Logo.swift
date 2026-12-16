import AppKit
import SwiftUI

/// The Gork mark: Gork's own clay avatar, with no tile behind it (in the app and as the app icon).
/// Drawn on a 100×100 grid. `appIcon` adds the macOS icon margin (for the Dock / app switcher).
struct GorkLogo: View {
    var size: CGFloat
    var appIcon = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Canvas { ctx, canvas in
            let s = canvas.width / 100
            ctx.scaleBy(x: s, y: s)
            if appIcon {
                // macOS icon grid: the shape is ~80% of the canvas, centred.
                ctx.translateBy(x: 10, y: 10)
                ctx.scaleBy(x: 0.8, y: 0.8)
            }
            Clay.draw(ctx, size: 100, tone: Clay.gork, shape: "circle", marks: Clay.face("attentive"), ink: Clay.ink(Clay.gork, dark: appIcon ? false : scheme == .dark))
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
