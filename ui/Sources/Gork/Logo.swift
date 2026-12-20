import AppKit
import SwiftUI

/// The Gork mark: Gork's box head in its Sky blue with its plain top, the same head in the app and as the app icon.
/// No tile behind it. `appIcon` adds the macOS icon margin and always uses the light-theme colour.
/// Android's ic_launcher_mono.xml and ic_notify.xml trace this icon; keep them in step.
struct GorkLogo: View {
    var size: CGFloat
    var appIcon = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Canvas { ctx, canvas in
            if appIcon {
                // macOS icon grid: the shape is ~80% of the canvas, centred.
                ctx.scaleBy(x: canvas.width / 100, y: canvas.width / 100)
                ctx.translateBy(x: 10, y: 10)
                ctx.scaleBy(x: 0.8, y: 0.8)
                BoxHead.draw(ctx, size: 100, color: BoxHead.color(Clay.gork, dark: false), shape: "gork", mood: "attentive")
            } else {
                let dark = scheme == .dark
                BoxHead.draw(ctx, size: canvas.width, color: BoxHead.color(Clay.gork, dark: dark),
                         shape: "gork", mood: "attentive")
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
