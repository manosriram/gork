import SwiftUI

/// Aura avatars (the "Avatar concepts" design): a drifting colour field inside a squishy shape, with the Shiny face.
/// They always breathe; the bot's state picks the motion and the expression. Same maths as Aura.kt on Android: keep the two in step.
enum AuraState { case idle, working, waiting, done }

enum Aura {
    /// Shape ids (the bot's `character`) and their labels.
    static let shapes: [(id: String, label: String)] = [
        ("aura_blob", "Blob"), ("aura_squircle", "Squircle"), ("aura_bean", "Bean"), ("aura_drop", "Drop"), ("aura_pill", "Pill"),
        ("aura_cloud", "Cloud"), ("aura_flower", "Flower"), ("aura_heart", "Heart"), ("aura_egg", "Egg"), ("aura_star", "Star"),
    ]
    /// Colour blends: `a` is the field (and the bot's tone), `b` and `c` drift inside it.
    static let palettes: [(name: String, a: String, b: String, c: String)] = [
        ("Dawn", "#FF9DB8", "#FF7A3D", "#FFD36B"), ("Lagoon", "#5CC8FF", "#2E6BFF", "#7CF2C8"), ("Dusk", "#9B7BFF", "#4C2BD9", "#55E0FF"),
        ("Meadow", "#B6EE6A", "#2FB872", "#FFF07A"), ("Ember", "#FF6F61", "#B03ADB", "#FFB36B"), ("Sunset", "#FFC46B", "#FF5E8A", "#FFF3A6"),
        ("Mint", "#7CF2C8", "#1FA3A3", "#C7F5FF"), ("Candy", "#FFB3E6", "#8C5CFF", "#FFE0F0"), ("Rose", "#FF8A8A", "#FF3D7F", "#FFD1A6"),
        ("Periwinkle", "#A6B8FF", "#5468FF", "#F0B8FF"),
    ]
    static func isAura(_ character: String) -> Bool { character.hasPrefix("aura_") }

    // Motion per state: squish amount, seconds per breath, outline wobble.
    private static func motion(_ s: AuraState) -> (a: CGFloat, dur: Double, wob: CGFloat) {
        switch s {
        case .idle: (0.04, 3.2, 0.012)
        case .working: (0.13, 0.75, 0.03)
        case .waiting: (0.05, 2.2, 0.012)
        case .done: (0.2, 1.3, 0.04)
        }
    }

    // ---- shapes: 48 points on a 100×100 grid, centred at (50, 52) ----
    private static let n = 48
    private static let base: [String: [CGPoint]] = {
        func wrap(_ a: Double) -> Double { var x = (a + .pi).truncatingRemainder(dividingBy: 2 * .pi); if x < 0 { x += 2 * .pi }; return x - .pi }
        func supere(_ rx: Double, _ ry: Double, _ p: Double) -> (Double) -> Double {
            { t in 1 / pow(pow(abs(cos(t)) / rx, p) + pow(abs(sin(t)) / ry, p), 1 / p) }
        }
        let r = 34.0
        let polar: [String: (Double) -> Double] = [
            "aura_blob": { t in r * (1 + 0.05 * cos(3 * t) + 0.03 * sin(2 * t)) },
            "aura_squircle": supere(33, 33, 4.2),
            "aura_bean": { t in r * (1 + 0.16 * cos(2 * t)) * (1 - 0.16 * exp(-pow(wrap(t + .pi / 2), 2) / 0.18)) * 0.9 },
            "aura_drop": { t in r * (0.88 + 0.5 * exp(-pow(wrap(t + .pi / 2), 2) / 0.1)) },
            "aura_pill": supere(38, 25, 2.8),
            "aura_cloud": { t in r * (0.9 + 0.1 * abs(cos(2.5 * t + 0.3))) },
            "aura_flower": { t in r * (0.94 + 0.1 * cos(6 * t)) },
            "aura_egg": { t in r * (0.86 + 0.1 * sin(t)) * (1 + 0.08 * pow(min(0, sin(t)), 2)) },
            "aura_star": { t in r * (0.92 + 0.14 * cos(5 * t + .pi / 2)) },
        ]
        var out: [String: [CGPoint]] = [:]
        for (id, f) in polar {
            out[id] = (0..<n).map { i in let t = 2 * .pi * Double(i) / Double(n); return CGPoint(x: 50 + f(t) * cos(t), y: 52 + f(t) * sin(t)) }
        }
        out["aura_heart"] = (0..<n).map { i in
            let u = 2 * .pi * Double(i) / Double(n)
            return CGPoint(x: 50 + 2.1 * 16 * pow(sin(u), 3), y: 56 - 2.1 * (13 * cos(u) - 5 * cos(2 * u) - 2 * cos(3 * u) - cos(4 * u)))
        }
        return out
    }()

    /// The shape squeezed for this moment: wider and shorter (or narrower and taller) from its base, with a little wobble.
    private static func outline(_ id: String, s: CGFloat, phase: Double, wob: CGFloat) -> Path {
        let pts = (base[id] ?? base["aura_blob"]!).enumerated().map { i, p -> CGPoint in
            let w = 1 + wob * CGFloat(cos(3 * 2 * .pi * Double(i) / Double(n) + phase))
            return CGPoint(x: 50 + (p.x - 50) * (1 + s) * w, y: 88 + (p.y - 88) * (1 - s) * w)
        }
        var path = Path()
        path.move(to: pts[0])
        for i in 0..<pts.count { // closed Catmull-Rom through the points
            let p0 = pts[(i + pts.count - 1) % pts.count], p1 = pts[i], p2 = pts[(i + 1) % pts.count], p3 = pts[(i + 2) % pts.count]
            path.addCurve(to: p2, control1: CGPoint(x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6),
                          control2: CGPoint(x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6))
        }
        path.closeSubpath()
        return path
    }

    static func colors(_ tone: String) -> (Color, Color, Color) {
        if let p = palettes.first(where: { $0.a.caseInsensitiveCompare(tone) == .orderedSame }) { return (Color(hex: p.a), Color(hex: p.b), Color(hex: p.c)) }
        return (Color(hex: tone), Color(hex: mix(tone, "#3B1F8C", 0.4)), Color(hex: mix(tone, "#FFFFFF", 0.55)))
    }
    private static func mix(_ a: String, _ b: String, _ t: Double) -> String {
        func rgb(_ h: String) -> [Double] { let v = UInt64(h.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888; return [Double((v >> 16) & 255), Double((v >> 8) & 255), Double(v & 255)] }
        let x = rgb(a), y = rgb(b)
        return "#" + (0..<3).map { String(format: "%02X", Int((x[$0] + (y[$0] - x[$0]) * t).rounded())) }.joined()
    }

    private static let eye = Color(hex: "#2A2440")

    /// Draw one frame. `t` is seconds (any clock); nil draws the still, resting pose.
    static func draw(_ ctx: GraphicsContext, size: CGFloat, shape: String, tone: String, state: AuraState, t: Double?) {
        var c = ctx
        c.scaleBy(x: size / 100, y: size / 100)
        let (a, b, cc) = colors(tone)
        let m = motion(state)
        let time = t ?? 0
        let phase = t == nil ? 0 : 2 * .pi * time / m.dur
        let s = m.a * CGFloat(sin(phase))

        if state == .waiting { // amber glow, pulsing
            let k = 0.15 + 0.4 * (0.5 - 0.5 * cos(2 * .pi * time / 1.4))
            c.fill(Path(ellipseIn: CGRect(x: 2, y: 6, width: 96, height: 96)),
                   with: .radialGradient(Gradient(colors: [Color(hex: "#FFC24A").opacity(k), Color(hex: "#FFC24A").opacity(0)]), center: CGPoint(x: 50, y: 54), startRadius: 0, endRadius: 48))
        }
        if shape == gork { return drawGlass(c, state: state, s: s, time: time, still: t == nil) }
        c.fill(Path(ellipseIn: CGRect(x: 24, y: 89.5, width: 52, height: 7)), with: .color(b.opacity(0.3)))

        let body = outline(shape, s: s, phase: phase, wob: m.wob)
        var f = c
        f.clip(to: body)
        f.fill(Path(CGRect(x: 0, y: 0, width: 100, height: 100)), with: .color(a))
        func drift(_ p: CGPoint, _ angle: Double) -> CGPoint {
            let dx = p.x - 50, dy = p.y - 52
            return CGPoint(x: 50 + dx * cos(angle) - dy * sin(angle), y: 52 + dx * sin(angle) + dy * cos(angle))
        }
        for (col, p, r, period) in [(b, CGPoint(x: 74, y: 76), 42.0, 12.8), (cc, CGPoint(x: 26, y: 28), 34.0, -16.0)] {
            let at = drift(p, 2 * .pi * time / period)
            f.fill(Path(ellipseIn: CGRect(x: at.x - r, y: at.y - r, width: 2 * r, height: 2 * r)),
                   with: .radialGradient(Gradient(stops: [.init(color: col, location: 0), .init(color: col.opacity(0.85), location: 0.4), .init(color: col.opacity(0), location: 1)]), center: at, startRadius: 0, endRadius: r))
        }
        f.fill(Path(CGRect(x: 0, y: 0, width: 100, height: 100)),
               with: .radialGradient(Gradient(stops: [.init(color: .white.opacity(0.65), location: 0), .init(color: .white.opacity(0.08), location: 0.5), .init(color: .black.opacity(0.08), location: 1)]),
                                     center: CGPoint(x: 36, y: 30), startRadius: 0, endRadius: 62))

        // The face rides the squish and blinks.
        let ey: CGFloat = ["aura_drop", "aura_heart", "aura_egg"].contains(shape) ? 56 : 50
        var face = c
        face.translateBy(x: 0, y: (88 + (ey - 88) * (1 - s)) - ey)
        let bp = time.truncatingRemainder(dividingBy: 3.8) / 3.8
        let blink: CGFloat = t == nil || bp < 0.91 ? 1 : bp < 0.95 ? 1 - CGFloat((bp - 0.91) / 0.04) * 0.88 : 0.12 + CGFloat((bp - 0.95) / 0.05) * 0.88
        drawFace(face, state: state, ey: ey, blink: blink)
    }

    /// Gork's own avatar ("Glass core"): a clear glass orb with a tangerine core swirling inside. Only the main bot wears it.
    static let gork = "aura_gork"
    static let gorkTone = "#FF9A62"

    private static func drawGlass(_ ctx: GraphicsContext, state: AuraState, s: CGFloat, time: Double, still: Bool) {
        var c = ctx
        c.fill(Path(ellipseIn: CGRect(x: 26, y: 89.6, width: 48, height: 6.8)), with: .color(Color(hex: "#FF7A9A").opacity(0.35)))
        c.translateBy(x: 50, y: 88); c.scaleBy(x: 1 + s, y: 1 - s); c.translateBy(x: -50, y: -88) // breathe from the base
        let orb = Path(ellipseIn: CGRect(x: 15, y: 17, width: 70, height: 70))
        c.fill(orb, with: .color(Color(hex: "#F7F2FF")))
        var core = c
        core.clip(to: orb)
        func glow(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ col: String) {
            let g = Color(hex: col)
            core.fill(Path(ellipseIn: CGRect(x: x - r - 12, y: y - r - 12, width: 2 * (r + 12), height: 2 * (r + 12))),
                      with: .radialGradient(Gradient(stops: [.init(color: g, location: 0), .init(color: g.opacity(0.85), location: r / (r + 12) * 0.7), .init(color: g.opacity(0), location: 1)]),
                                            center: CGPoint(x: x, y: y), startRadius: 0, endRadius: r + 12))
        }
        glow(50, 58, 20, "#FF9A62")
        let a = 2 * .pi * time / 7 // the pink and yellow swirl around the middle
        for (x, y, r, col) in [(62.0, 64.0, 13.0, "#FF4F8B"), (40.0, 52.0, 11.0, "#FFE36E")] {
            let dx = x - 50, dy = y - 52
            glow(50 + dx * cos(a) - dy * sin(a), 52 + dx * sin(a) + dy * cos(a), r, col)
        }
        c.fill(orb, with: .radialGradient(Gradient(stops: [.init(color: .white.opacity(0.9), location: 0), .init(color: .white.opacity(0.25), location: 0.45), .init(color: Color(hex: "#E9DDFF").opacity(0.55), location: 1)]),
                                          center: CGPoint(x: 39.5, y: 36.6), startRadius: 0, endRadius: 56))
        c.stroke(orb, with: .color(.white), lineWidth: 1.6)
        c.stroke(Path { $0.move(to: CGPoint(x: 28, y: 36)); $0.addQuadCurve(to: CGPoint(x: 48, y: 21), control: CGPoint(x: 34, y: 24)) }, with: .color(.white.opacity(0.9)), style: StrokeStyle(lineWidth: 3, lineCap: .round))
        let bp = time.truncatingRemainder(dividingBy: 3.8) / 3.8
        let blink: CGFloat = still || bp < 0.91 ? 1 : bp < 0.95 ? 1 - CGFloat((bp - 0.91) / 0.04) * 0.88 : 0.12 + CGFloat((bp - 0.95) / 0.05) * 0.88
        drawFace(c, state: state, ey: 48, blink: blink)
    }

    private static func drawFace(_ c: GraphicsContext, state: AuraState, ey: CGFloat, blink: CGFloat) {
        func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
        func blush(_ y: CGFloat, _ gap: CGFloat, _ o: Double) {
            for x in [50 - gap, 50 + gap] {
                var g = c
                g.translateBy(x: x, y: y); g.scaleBy(x: 1, y: 0.6)
                g.fill(circle(0, 0, 7), with: .radialGradient(Gradient(colors: [Color(hex: "#FF6F9A").opacity(o), Color(hex: "#FF6F9A").opacity(0)]), center: .zero, startRadius: 0, endRadius: 7))
            }
        }
        func shiny(_ y: CGFloat) {
            for x: CGFloat in [41, 59] {
                var e = c
                e.translateBy(x: x, y: y); e.scaleBy(x: 1, y: blink)
                e.fill(circle(0, 0, 4.4), with: .color(eye))
                e.fill(circle(1.5, -1.7, 1.7), with: .color(.white))
                e.fill(circle(-1.5, 1.8, 0.7), with: .color(.white))
            }
        }
        let line = StrokeStyle(lineWidth: 2, lineCap: .round)
        switch state {
        case .idle:
            shiny(ey)
            c.stroke(Path { $0.move(to: CGPoint(x: 47, y: ey + 8)); $0.addQuadCurve(to: CGPoint(x: 53, y: ey + 8), control: CGPoint(x: 50, y: ey + 11.2)) }, with: .color(eye), style: line)
            blush(ey + 6, 15, 0.45)
        case .working: // focused: square eyes, flat mouth
            for x: CGFloat in [39, 56] { c.fill(Path(roundedRect: CGRect(x: x, y: ey - 3, width: 5, height: 5), cornerRadius: 2.5), with: .color(eye)) }
            c.stroke(Path { $0.move(to: CGPoint(x: 47.5, y: ey + 8)); $0.addLine(to: CGPoint(x: 52.5, y: ey + 8)) }, with: .color(eye), style: line)
            blush(ey + 6, 15, 0.3)
        case .waiting: // wide eyes, little "o"
            shiny(ey - 1)
            c.fill(Path(ellipseIn: CGRect(x: 48.1, y: ey + 6.7, width: 3.8, height: 4.6)), with: .color(eye))
            blush(ey + 6, 15, 0.45)
        case .done: // smiling eyes, open mouth
            for x: CGFloat in [41, 59] {
                c.stroke(Path { $0.move(to: CGPoint(x: x - 3.6, y: ey + 2)); $0.addQuadCurve(to: CGPoint(x: x + 3.6, y: ey + 2), control: CGPoint(x: x, y: ey - 2.7)) }, with: .color(eye), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
            }
            let y = ey + 8
            c.fill(Path {
                $0.move(to: CGPoint(x: 46, y: y - 1)); $0.addQuadCurve(to: CGPoint(x: 54, y: y - 1), control: CGPoint(x: 50, y: y - 1.6))
                $0.addQuadCurve(to: CGPoint(x: 50, y: y + 5), control: CGPoint(x: 53.5, y: y + 5)); $0.addQuadCurve(to: CGPoint(x: 46, y: y - 1), control: CGPoint(x: 46.5, y: y + 5))
            }, with: .color(eye))
            c.fill(Path(ellipseIn: CGRect(x: 47.8, y: y + 1.9, width: 4.4, height: 2.6)), with: .color(Color(hex: "#FF7A9A")))
            blush(ey + 6, 16, 0.45)
        }
    }
}

/// An aura avatar, alive: it breathes when idle, squishes while working, glows while waiting on you, and stretches happily for a moment when done.
struct AuraAvatar: View {
    let tone, shape: String
    let size: CGFloat
    var working = false
    var waiting = false
    @State private var doneUntil = Date.distantPast
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// So avatars side by side don't blink and breathe in unison.
    private var offset: Double { Double((shape + tone).unicodeScalars.reduce(0) { $0 + Int($1.value) } % 97) / 10 }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { tl in
            let state: AuraState = waiting ? .waiting : working ? .working : tl.date < doneUntil ? .done : .idle
            Canvas { ctx, s in Aura.draw(ctx, size: s.width, shape: shape, tone: tone, state: state, t: reduceMotion ? nil : tl.date.timeIntervalSinceReferenceDate + offset) }
        }
        .frame(width: size, height: size)
        .onChange(of: working) { was, now in if was && !now { doneUntil = Date().addingTimeInterval(2.2) } }
        .accessibilityHidden(true)
    }
}
