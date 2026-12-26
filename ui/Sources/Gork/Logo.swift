import AppKit
import SwiftUI

/// The Gork mark: Gork's soft 3D clay avatar, used in the app and as the macOS app icon.
/// Android's ic_launcher_mono.xml and ic_notify.xml trace this icon; keep them in step.
struct GorkLogo: View {
    var size: CGFloat
    var appIcon = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let img = GorkClayAssets.image(for: .idle) {
            ZStack {
                if appIcon {
                    // macOS icon grid: ~84% of the canvas with a subtle drop shadow so the clay tile sits naturally in the Dock.
                    Image(nsImage: img)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(width: size * 0.86, height: size * 0.86)
                        .shadow(color: .black.opacity(0.28), radius: size * 0.04, y: size * 0.025)
                } else {
                    Image(nsImage: img)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(width: size, height: size)
                }
            }
            .frame(width: size, height: size)
            .accessibilityLabel("Gork")
        } else {
            Canvas { ctx, canvas in
                if appIcon {
                    ctx.scaleBy(x: canvas.width / 100, y: canvas.width / 100)
                    ctx.fill(Path(roundedRect: CGRect(x: 10, y: 10, width: 80, height: 80), cornerRadius: 18, style: .continuous),
                             with: .color(Color(red: 0.08, green: 0.08, blue: 0.09)))
                    ctx.translateBy(x: 12, y: 12)
                    ctx.scaleBy(x: 0.76, y: 0.76)
                    BracketFace.draw(ctx, size: 100, color: BracketFace.color(Clay.gork, dark: false), shape: "gork", mood: "attentive")
                } else {
                    let dark = scheme == .dark
                    BracketFace.draw(ctx, size: canvas.width, color: BracketFace.color(Clay.gork, dark: dark),
                             shape: "gork", mood: "attentive")
                }
            }
            .frame(width: size, height: size)
            .accessibilityLabel("Gork")
        }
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
