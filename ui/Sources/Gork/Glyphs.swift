import SwiftUI

/// Gork's own line icons, drawn on a 20pt grid with one round-capped stroke, in place of SF Symbols in the chrome.
enum Glyph: String, CaseIterable {
    case browser, history, compose, settings, sidebar

    func path(in r: CGRect) -> Path {
        let s = r.width / 20
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * s, y: r.minY + y * s) }
        var path = Path()
        switch self {
        case .browser: // a circle with one meridian and the equator
            path.addEllipse(in: CGRect(origin: p(3, 3), size: CGSize(width: 14 * s, height: 14 * s)))
            path.addEllipse(in: CGRect(origin: p(7, 3), size: CGSize(width: 6 * s, height: 14 * s)))
            path.move(to: p(3, 10)); path.addLine(to: p(17, 10))
        case .history: // a clock face with two hands
            path.addEllipse(in: CGRect(origin: p(3, 3), size: CGSize(width: 14 * s, height: 14 * s)))
            path.move(to: p(10, 6.5)); path.addLine(to: p(10, 10)); path.addLine(to: p(12.5, 11.5))
        case .compose: // a plus
            path.move(to: p(10, 4)); path.addLine(to: p(10, 16))
            path.move(to: p(4, 10)); path.addLine(to: p(16, 10))
        case .settings: // two sliders
            path.move(to: p(3, 7)); path.addLine(to: p(17, 7))
            path.move(to: p(3, 13)); path.addLine(to: p(17, 13))
            path.addEllipse(in: CGRect(origin: p(10.5, 5), size: CGSize(width: 4 * s, height: 4 * s)))
            path.addEllipse(in: CGRect(origin: p(5.5, 11), size: CGSize(width: 4 * s, height: 4 * s)))
        case .sidebar: // a window with its left rail
            path.addRoundedRect(in: CGRect(origin: p(3, 4), size: CGSize(width: 14 * s, height: 12 * s)), cornerSize: CGSize(width: 2.5 * s, height: 2.5 * s))
            path.move(to: p(8, 4)); path.addLine(to: p(8, 16))
        }
        return path
    }
}

/// One Glyph, stroked in the current foreground style.
struct GlyphView: View {
    let glyph: Glyph
    var size: CGFloat = 18
    var body: some View {
        Canvas { ctx, sz in
            let s = sz.width / 20
            ctx.stroke(glyph.path(in: CGRect(origin: .zero, size: sz)), with: .foreground,
                       style: StrokeStyle(lineWidth: 1.6 * s * 20 / 18, lineCap: .round, lineJoin: .round))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
