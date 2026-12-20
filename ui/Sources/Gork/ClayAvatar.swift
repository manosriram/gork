import SwiftUI

/// Clay avatars: a soft gradient body (one of seven shapes) with its face cut out of it.
/// Units: a 224×224 box centred on 0. Same spec as Android's ClayAvatar.kt; keep the two in step.
enum Clay {
    struct Tone { let name: String; let stops: [String]; var hex: String { stops[2] } }
    /// Four glossy pastels, three shiny brights, then two flat mattes. A bot's tone is one of these hexes. Sky is Gork's alone (see `gork`).
    /// stops: highlight, light, base, rim. The shine is a near-white highlight; a matte's highlight sits close to its base.
    static let pastels: [Tone] = [
        Tone(name: "Mint", stops: ["#E2F7EC", "#B3EAD0", "#8FDDB9", "#4F9A78"]),
        Tone(name: "Lilac", stops: ["#EEE8FD", "#D2C4FB", "#B9A5F7", "#7A68B8"]),
        Tone(name: "Peach", stops: ["#FDEEE2", "#FBD3B4", "#F7BB8F", "#B8794D"]),
        Tone(name: "Blush", stops: ["#FDE8F1", "#F9C4DA", "#F3A6C5", "#B06486"]),
    ]
    static let brights: [Tone] = [
        Tone(name: "Coral", stops: ["#FFE1DA", "#FF8C78", "#FF5E4D", "#B8322A"]),
        Tone(name: "Lemon", stops: ["#FFF8D2", "#FFE45C", "#FFD21F", "#B88A00"]),
        Tone(name: "Emerald", stops: ["#D4FAE4", "#52E092", "#1FC96B", "#0B7F41"]),
    ]
    static let mattes: [Tone] = [
        Tone(name: "Navy", stops: ["#4A5A7A", "#3A4A6A", "#33425F", "#24304A"]),
        Tone(name: "Graphite", stops: ["#5A5A60", "#47474D", "#3D3D42", "#2A2A2E"]),
    ]
    static let tones = pastels + brights + mattes
    /// Gork's own colour, light blue, which no other bot can pick: gorkd refuses its hex, and other bots' tones snap to the rest.
    static let gork = Tone(name: "Sky", stops: ["#E4F1FD", "#B8D9FA", "#98C6F5", "#5F8CC0"])
    /// Incognito: the bot washes out to plain grey.
    static let incognito = Tone(name: "Incognito", stops: ["#F4F4F6", "#DCDCE1", "#C3C4CB", "#80828C"])
    /// The shapes the editor offers: each is a pair of brackets on the face (BracketFace.brackets).
    static let shapes = [("circle", "Square"), ("pebble", "Round"), ("squircle", "Curly"), ("capsule", "Pointy")]
    /// The faces a bot can pick, by the mood ids gorkd accepts. None has a mouth: a bot that wore one shows Calm. Gork wears "attentive", which no other bot can.
    static let faces = [("dots", "Calm"), ("happy", "Happy"), ("wink", "Wink"), ("content", "Content"), ("cool", "Cool"),
                        ("starry", "Starry"), ("shy", "Shy"), ("blush", "Blush"), ("sleepy", "Sleepy")]

    /// The bot's tone, or the nearest of the nine for one saved before clay (or wearing a colour since retired). Gork is always light blue.
    static func tone(_ hex: String, master: Bool = false) -> Tone {
        if master { return gork }
        if let t = tones.first(where: { $0.hex.caseInsensitiveCompare(hex) == .orderedSame }) { return t }
        let v = rgb(hex)
        return tones.min { d(rgb($0.hex), v) < d(rgb($1.hex), v) }!
    }
    /// The shape a bot wears: one of the four, with older shapes folded onto the nearest brackets.
    static func shape(_ s: String) -> String {
        if shapes.contains(where: { $0.0 == s }) { return s }
        return ["cloud": "pebble", "bean": "pebble", "blob": "pebble", "egg": "pebble", "droplet": "squircle", "flower": "squircle",
                "tall": "capsule", "dome": "capsule"][s] ?? "circle"
    }
    static func mood(_ m: String) -> String { faces.contains { $0.0 == m } ? m : "dots" }
    private static func rgb(_ h: String) -> SIMD3<Double> {
        let v = UInt64(h.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
        return SIMD3(Double((v >> 16) & 255), Double((v >> 8) & 255), Double(v & 255))
    }
    /// The face is cut out, so it shows the ground behind. On a light ground that's pale on pale for the pastels:
    /// there it's painted in dark ink instead (Gork is a pastel too). The brights are light enough to need it as well.
    static func ink(_ tone: Tone, dark: Bool) -> Color? {
        !dark && (tone.name == gork.name || (pastels + brights).contains { $0.hex == tone.hex }) ? Color(hex: "#26262C") : nil
    }
    private static func d(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { let x = a - b; return (x * x).sum() }

    enum Mark {
        /// A pill cut out at (x, y), w×h, turned `rot` degrees. Eyes blink and look around; the rest (mouths, sparkles) stay put.
        case pill(Double, Double, Double, Double, rot: Double = 0, eye: Bool = true)
        /// A stroked curve cut out, from (x0, y0) through control (cx, cy) to (x1, y1): closed or smiling eyes, mouths.
        case arc(Double, Double, Double, Double, Double, Double)
        /// A pink cheek painted on top.
        case blush(Double, Double)
    }
    static func face(_ mood: String) -> [Mark] {
        let calm: [Mark] = [.pill(-28, -8, 20, 40), .pill(28, -8, 20, 40)]
        switch mood {
        case "attentive": return [.pill(-17, -9, 21, 44, rot: -6), .pill(37, -13, 21, 44, rot: -5)]
        case "happy": return [.arc(-46, 0, -30, -22, -14, 0), .arc(14, 0, 30, -22, 46, 0)]
        case "wink": return [.pill(-28, -8, 20, 40), .arc(14, -4, 30, -20, 46, -4)]
        case "content": return [.arc(-46, -8, -30, 10, -14, -8), .arc(14, -8, 30, 10, 46, -8)]
        case "cool": return [.pill(-30, -4, 34, 14, rot: 4), .pill(30, -4, 34, 14, rot: -4)]
        case "starry": return [-30.0, 30].flatMap { x in [Mark.pill(x, -8, 9, 34, eye: false), .pill(x, -8, 9, 34, rot: 90, eye: false)] }
        case "shy": return [.pill(-30, 6, 16, 26, rot: 8), .pill(22, 10, 16, 26, rot: 8), .blush(-52, 38), .blush(44, 42)]
        case "blush": return calm + [.blush(-50, 30), .blush(50, 30)]
        case "sleepy": return [.pill(-30, 4, 32, 10, eye: false), .pill(30, 4, 32, 10, eye: false)]
        default: return calm
        }
    }

    static func body(_ shape: String) -> Path {
        switch shape {
        case "pebble":
            return Path(ellipseIn: CGRect(x: -108, y: -90, width: 216, height: 180)).applying(CGAffineTransform(rotationAngle: -8 * .pi / 180))
        case "squircle":
            // A superellipse (n = 4): flatter sides than a circle, rounder corners than a square.
            var p = Path()
            for i in 0..<64 {
                let a = Double(i) / 64 * 2 * .pi, c = cos(a), s = sin(a)
                let pt = CGPoint(x: 98 * copysign(pow(abs(c), 0.5), c), y: 98 * copysign(pow(abs(s), 0.5), s))
                if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
            }
            p.closeSubpath()
            return p
        case "capsule":
            return Path(roundedRect: CGRect(x: -82, y: -106, width: 164, height: 212), cornerRadius: 82)
        case "cloud":
            var p = Path()
            for (x, y, r) in [(-58.0, 22.0, 52.0), (58, 22, 52), (-22, -22, 62), (30, -30, 56), (0, 34, 62)] {
                p.addEllipse(in: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2))
            }
            return p
        case "hexagon":
            // Rounded by stroking the outline with a wide round join, then taking the outline of that.
            var h = Path()
            for i in 0..<6 {
                let a = Double.pi / 6 + Double(i) * .pi / 3, pt = CGPoint(x: 88 * cos(a), y: 88 * sin(a))
                if i == 0 { h.move(to: pt) } else { h.addLine(to: pt) }
            }
            h.closeSubpath()
            return h.strokedPath(StrokeStyle(lineWidth: 34, lineJoin: .round)).union(h)
        case "droplet":
            var p = Path()
            p.move(to: CGPoint(x: 0, y: -110))
            p.addCurve(to: CGPoint(x: 82, y: 26), control1: CGPoint(x: 30, y: -70), control2: CGPoint(x: 82, y: -34))
            p.addCurve(to: CGPoint(x: 0, y: 108), control1: CGPoint(x: 82, y: 71.3), control2: CGPoint(x: 45.3, y: 108))
            p.addCurve(to: CGPoint(x: -82, y: 26), control1: CGPoint(x: -45.3, y: 108), control2: CGPoint(x: -82, y: 71.3))
            p.addCurve(to: CGPoint(x: 0, y: -110), control1: CGPoint(x: -82, y: -34), control2: CGPoint(x: -30, y: -70))
            p.closeSubpath()
            return p
        default: return Path(ellipseIn: CGRect(x: -100, y: -100, width: 200, height: 200))
        }
    }

    /// blink: 1 open … 0 shut. look: -1 … 1, eyes sideways. bob: units up/down.
    static func draw(_ ctx: GraphicsContext, size: CGFloat, tone: Tone, shape: String, marks: [Mark], ink: Color? = nil, blink: Double = 1, look: Double = 0, bob: Double = 0) {
        var c = ctx
        let k = size / 224
        c.translateBy(x: size / 2, y: size / 2 + bob * k)
        c.scaleBy(x: k, y: k)
        let g = Gradient(stops: zip([0, 0.32, 0.72, 1], tone.stops).map { .init(color: Color(hex: $1), location: $0) })
        c.drawLayer { l in
            l.fill(body(shape), with: .radialGradient(g, center: CGPoint(x: -40, y: -50), startRadius: 0, endRadius: 193.75))
            if ink == nil { l.blendMode = .destinationOut }
            drawMarks(l, marks, .color(ink ?? .black), blink: blink, look: look)
        }
        drawBlush(c, marks)
    }

    /// The face's eyes and curves, into a context already centred and scaled to 224 units. The ASCII avatars wear the same faces.
    static func drawMarks(_ l: GraphicsContext, _ marks: [Mark], _ mark: GraphicsContext.Shading, blink: Double = 1, look: Double = 0) {
        for m in marks {
            switch m {
            case let .pill(x, y, w, h, rot, eye):
                let h = eye ? max(3, h * blink) : h, x = eye ? x + look * 9 : x
                let p = Path(roundedRect: CGRect(x: -w / 2, y: -h / 2, width: w, height: h), cornerRadius: min(w, h) / 2)
                l.fill(p.applying(CGAffineTransform(translationX: x, y: y).rotated(by: rot * .pi / 180)), with: mark)
            case let .arc(x0, y0, cx, cy, x1, y1):
                var p = Path(); p.move(to: CGPoint(x: x0, y: y0)); p.addQuadCurve(to: CGPoint(x: x1, y: y1), control: CGPoint(x: cx, y: cy))
                l.stroke(p, with: mark, style: StrokeStyle(lineWidth: 13, lineCap: .round))
            case .blush: break
            }
        }
    }

    /// The pink cheeks, painted on top.
    static func drawBlush(_ c: GraphicsContext, _ marks: [Mark]) {
        for case let .blush(x, y) in marks {
            c.fill(Path(ellipseIn: CGRect(x: x - 16, y: y - 9, width: 32, height: 18)), with: .color(Color(hex: "#FF7AA8").opacity(0.55)))
        }
    }

}

/// One clay avatar. Idle ones blink now and then; working ones bob and look around.
struct ClayAvatar: View {
    var tone: Clay.Tone
    var shape: String
    var mood: String
    var size: CGFloat
    var working = false
    var idle = true
    /// Incognito: plain grey, its face in dark ink.
    var incognito = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @State private var shut = false

    var body: some View {
        let moving = working && !reduceMotion
        let marks = Clay.face(mood)
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !moving)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            Canvas { ctx, s in
                Clay.draw(ctx, size: s.width, tone: incognito ? Clay.incognito : tone, shape: shape, marks: marks,
                          ink: incognito ? (scheme == .dark ? nil : Color(hex: "#26262C")) : Clay.ink(tone, dark: scheme == .dark), blink: shut ? 0.08 : 1,
                          look: moving ? sin(t * 2 * .pi / 1.8) : 0, bob: moving ? sin(t * 2 * .pi / 0.9) * 7 : 0)
            }
        }
        // Blinks are two redraws (shut, open), never a running timeline: that would redraw the window every frame.
        .task(id: idle && !reduceMotion && size >= 30) {
            guard idle && !reduceMotion && size >= 30 else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(Double.random(in: 3...7)))
                shut = true
                try? await Task.sleep(for: .seconds(0.12))
                shut = false
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
