import SwiftUI

/// Bot avatar: head shape + face + optional character extras, drawn in a 50×50 grid (faces in 40×40),
/// matching the design canvas. `working` adds bob / blink / wiggle and a typing bubble.
struct AvatarView: View {
    var tone: String
    var shape: String
    var mood: String
    var character: String
    var size: CGFloat
    var working = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    init(bot: Bot, size: CGFloat, working: Bool = false) {
        self.init(tone: bot.tone, shape: bot.shape, mood: bot.mood, character: bot.character, size: size, working: working)
    }

    init(tone: String, shape: String, mood: String, character: String, size: CGFloat, working: Bool = false) {
        self.tone = tone; self.shape = shape; self.mood = mood; self.character = character; self.size = size; self.working = working
    }

    var body: some View {
        Group {
            if working && !reduceMotion {
                TimelineView(.animation) { tl in frame(t: tl.date.timeIntervalSinceReferenceDate) }
            } else {
                frame(t: nil)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    static let hopPeriod = 1.8

    /// One slow hop: crouch, stretch on the way up and down (round at the top), squash on landing, wobble to rest.
    /// Every phase starts and ends at rest shape, so nothing jumps between frames. Same curve as Android's Avatar.kt.
    static func hop(_ t: Double) -> (lift: CGFloat, sx: CGFloat, sy: CGFloat) {
        let p = t.truncatingRemainder(dividingBy: hopPeriod) / hopPeriod
        var lift = 0.0, sy = 1.0
        if p < 0.12 { // crouch
            let s = sin(.pi * p / 0.12)
            sy = 1 - 0.1 * s * s
        } else if p < 0.57 { // in the air
            let q = (p - 0.12) / 0.45, v = 1 - 2 * q
            lift = 4 * q * (1 - q)
            sy = 1 + 0.12 * v * v * sin(.pi * q)
        } else { // landed: squash, then a damped wobble back to round
            let q = (p - 0.57) / 0.43
            sy = 1 - 0.22 * exp(-4 * q) * sin(3 * .pi * q)
        }
        return (CGFloat(lift), CGFloat(1 + (1 - sy) * 0.8), CGFloat(sy))
    }

    private func frame(t: Double?) -> some View {
        let h = t.map(Self.hop) ?? (lift: 0, sx: 1, sy: 1)
        let bob = -size * 0.14 * h.lift
        return ZStack(alignment: .topTrailing) {
            Canvas { ctx, s in AvatarArt.draw(ctx, size: s.width, tone: Color(hex: tone), shape: shape, mood: mood, character: character, t: t, dark: scheme == .dark) }
                .scaleEffect(x: h.sx, y: h.sy, anchor: .bottom)
            if working {
                if size >= 40 { TypingBubble(size: size, t: t) }
            }
        }
        .offset(y: bob)
    }
}

private struct TypingBubble: View {
    let size: CGFloat
    let t: Double?
    var body: some View {
        let d = max(3, (size * 0.06).rounded())
        HStack(spacing: max(2, d * 0.6)) {
            ForEach(0..<3) { i in
                let phase = t.map { (($0 - Double(i) * 0.15).truncatingRemainder(dividingBy: 1.0) + 1).truncatingRemainder(dividingBy: 1.0) } ?? 0
                let up = phase < 0.6 ? sin(phase / 0.6 * .pi) : 0
                Circle().fill(Color.indigo).frame(width: d, height: d)
                    .offset(y: -d * 0.45 * up).opacity(0.35 + 0.65 * up)
            }
        }
        .padding(.horizontal, d * 1.2).padding(.vertical, d * 0.9)
        .background(.white, in: Capsule())
        .shadow(color: .black.opacity(0.18), radius: 4, y: 2)
        .offset(x: size * 0.14, y: -size * 0.06)
    }
}

enum AvatarArt {
    static let ink = Color(white: 0.11)
    static let shade = Color.black.opacity(0.16)

    static let shapes = ["circle", "squircle", "blob", "flower", "pebble", "bean", "egg", "dome", "cloud", "tall"]
    static let moods = ["happy", "dots", "wink", "cool", "smile", "starry", "content", "shy", "surprised", "sleepy", "blush"]
    /// Soft extras that sit on a body of any shape (unlike the older characters, which bring their own head).
    static let softExtras: Set<String> = ["sprout", "tuft", "bow", "halo"]
    static let tones = ["#FF9F5A", "#FFD166", "#B6E58A", "#8CCBFF", "#C9B8FF", "#FFB8D6", "#FF8787", "#A6F0D6", "#E0B48A", "#E9ECEF"]
    static let characters: [(id: String, label: String)] = [
        ("none", "Plain"), ("cat", "Cat"), ("bear", "Bear"), ("bunny", "Bunny"), ("frog", "Frog"),
        ("antenna", "Antenna bot"), ("visor", "Visor bot"), ("boxy", "Box bot"),
        ("cyclops", "Cyclops"), ("horns", "Horned"), ("alien", "Alien"),
        ("berry", "Strawberry"), ("shroom", "Mushroom"), ("puff", "Cupcake"),
        ("axolotl", "Axolotl"), ("fish", "Fish"), ("whale", "Whale"),
        ("wizard", "Wizard"), ("unicorn", "Unicorn"), ("angel", "Angel"),
        ("sunny", "Sun"), ("nimbus", "Cloud"), ("moon", "Moon"),
    ]
    private static let ownFace = ["frog": "frog", "visor": "visor", "boxy": "boxy", "cyclops": "cyclops", "horns": "fangs", "alien": "alien",
                                  "berry": "blush", "axolotl": "blush", "puff": "blush", "moon": "sleepy", "sunny": "cool"]

    static func draw(_ ctx: GraphicsContext, size: CGFloat, tone: Color, shape: String, mood: String, character ch: String, t: Double?, dark: Bool = false) {
        var c = ctx
        c.scaleBy(x: size / 50, y: size / 50)
        if let snack = snack[ch] { return drawSnack(c, snack, mood: mood, t: t, line: dark ? Color(hex: "#F2EFEA") : ink) }
        let has = ch != "none"
        let head = has ? CGRect(x: 4.5, y: 9, width: 41, height: 41) : CGRect(x: 0, y: 0, width: 50, height: 50)

        // Back extras (ears, antennas…), wiggling while working.
        var back = c
        if let t {
            let a = Angle.degrees(5 * sin(t * 2 * .pi / AvatarView.hopPeriod))
            back.translateBy(x: 25, y: 45); back.rotate(by: a); back.translateBy(x: -25, y: -45)
        }
        drawBack(back, ch, tone)

        let b = body(head, shape: shape, character: ch)
        c.fill(b.path, with: .color(tone))
        c.fill(Path(roundedRect: CGRect(x: b.center.x - b.width * 0.3, y: head.maxY - head.height * 0.07, width: b.width * 0.6, height: head.height * 0.05), cornerRadius: 2), with: .color(.black.opacity(0.05)))

        // Face, blinking while working.
        let face = ownFace[ch] ?? mood
        let p = faceScale[face] ?? 0.7
        var f = c
        f.translateBy(x: b.center.x, y: b.center.y)
        if let t {
            let ph = t.truncatingRemainder(dividingBy: 3) / 3
            let blink = ph > 0.88 && ph < 0.98 ? max(0.1, abs(ph - 0.93) / 0.05) : 1
            f.scaleBy(x: 1, y: blink)
        }
        let k = b.width * p / 40
        f.scaleBy(x: k, y: k)
        f.translateBy(x: -20, y: -20)
        drawFace(f, face)

        drawFront(c, ch, tone)
    }

    /// The body: its outline, where the face sits, and the width the face scales to.
    private static func body(_ r: CGRect, shape: String, character: String) -> (path: Path, center: CGPoint, width: CGFloat) {
        let (x, y, w, h) = (r.minX, r.minY, r.width, r.height)
        let mid = CGPoint(x: r.midX, y: r.midY)
        let custom = character == "none" || softExtras.contains(character)
        guard custom else { return (headPath(r, shape: shape, character: character), mid, w) }
        switch shape {
        case "pebble": // wide and low
            let b = CGRect(x: x, y: y + h * 0.12, width: w, height: h * 0.88)
            return (Path(ellipseIn: b), CGPoint(x: b.midX, y: b.midY + h * 0.02), w * 0.98)
        case "bean": // soft capsule lying down
            let b = CGRect(x: x, y: y + h * 0.16, width: w, height: h * 0.8)
            return (Path(roundedRect: b, cornerRadius: b.height * 0.46, style: .continuous), CGPoint(x: b.midX, y: b.midY), w * 0.98)
        case "egg": // narrower at the top
            var p = Path()
            let cx = r.midX
            p.move(to: CGPoint(x: cx, y: y))
            p.addCurve(to: CGPoint(x: x + w * 0.91, y: y + h * 0.6), control1: CGPoint(x: cx + w * 0.3, y: y), control2: CGPoint(x: x + w * 0.91, y: y + h * 0.3))
            p.addCurve(to: CGPoint(x: cx, y: y + h), control1: CGPoint(x: x + w * 0.91, y: y + h * 0.86), control2: CGPoint(x: cx + w * 0.25, y: y + h))
            p.addCurve(to: CGPoint(x: x + w * 0.09, y: y + h * 0.6), control1: CGPoint(x: cx - w * 0.25, y: y + h), control2: CGPoint(x: x + w * 0.09, y: y + h * 0.86))
            p.addCurve(to: CGPoint(x: cx, y: y), control1: CGPoint(x: x + w * 0.09, y: y + h * 0.3), control2: CGPoint(x: cx - w * 0.3, y: y))
            p.closeSubpath()
            return (p, CGPoint(x: cx, y: y + h * 0.6), w * 0.84)
        case "dome": // gumdrop: round top, wide soft base
            let b = CGRect(x: x, y: y + h * 0.04, width: w, height: h * 0.96)
            let p = UnevenRoundedRectangle(topLeadingRadius: w * 0.5, bottomLeadingRadius: w * 0.2, bottomTrailingRadius: w * 0.2, topTrailingRadius: w * 0.5, style: .continuous).path(in: b)
            return (p, CGPoint(x: b.midX, y: y + h * 0.6), w * 0.96)
        case "cloud": // puffy top, soft flat base
            var p = Path(roundedRect: CGRect(x: x, y: y + h * 0.4, width: w, height: h * 0.58), cornerRadius: h * 0.26, style: .continuous)
            p.addEllipse(in: CGRect(x: x + w * 0.04, y: y + h * 0.22, width: w * 0.5, height: h * 0.5))
            p.addEllipse(in: CGRect(x: x + w * 0.32, y: y + h * 0.06, width: w * 0.6, height: h * 0.6))
            return (p, CGPoint(x: r.midX, y: y + h * 0.64), w * 0.9)
        case "tall": // capsule standing up
            let b = CGRect(x: x + w * 0.13, y: y, width: w * 0.74, height: h)
            return (Path(roundedRect: b, cornerRadius: b.width * 0.46, style: .continuous), CGPoint(x: b.midX, y: y + h * 0.46), w * 0.9)
        default:
            return (headPath(r, shape: shape, character: "none"), mid, w)
        }
    }

    private static func headPath(_ r: CGRect, shape: String, character: String) -> Path {
        let w = r.width
        switch character {
        case "visor": return Path(roundedRect: r, cornerRadius: w * 0.34, style: .continuous)
        case "boxy": return Path(roundedRect: r, cornerRadius: w * 0.2, style: .continuous)
        case "puff": return Path(roundedRect: r, cornerRadius: w * 0.28, style: .continuous)
        case "shroom": return Path(roundedRect: r, cornerRadius: w * 0.46, style: .continuous)
        case "none", "sprout", "tuft", "bow", "halo": break
        default: return Path(ellipseIn: r)
        }
        switch shape {
        case "squircle": return Path(roundedRect: r, cornerRadius: w * 0.32, style: .continuous)
        case "blob", "flower": return Path(roundedRect: r, cornerRadius: w * 0.44, style: .continuous)
        default: return Path(ellipseIn: r)
        }
    }

    // MARK: drawing helpers

    private static func fill(_ c: GraphicsContext, _ p: Path, _ color: Color) { c.fill(p, with: .color(color)) }
    private static func stroke(_ c: GraphicsContext, _ p: Path, _ color: Color = ink, _ w: CGFloat) {
        c.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round))
    }
    private static func outlined(_ c: GraphicsContext, _ p: Path, _ color: Color, _ w: CGFloat = 1.2) { fill(c, p, color); stroke(c, p, ink, w) }
    private static func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)) }
    private static func ellipse(_ x: CGFloat, _ y: CGFloat, _ rx: CGFloat, _ ry: CGFloat, _ deg: CGFloat = 0) -> Path {
        Path(ellipseIn: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
            .applying(CGAffineTransform(rotationAngle: deg * .pi / 180).concatenating(CGAffineTransform(translationX: x, y: y)))
    }
    private static func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat = 0) -> Path {
        Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r)
    }

    /// Minimal SVG path reader for the absolute M / L / H / V / Q / C / Z commands the avatar art uses.
    static func svg(_ d: String) -> Path {
        var toks: [String] = []
        var cur = ""
        for ch in d {
            if ch.isLetter {
                if !cur.isEmpty { toks.append(cur); cur = "" }
                toks.append(String(ch))
            } else if ch == " " || ch == "," {
                if !cur.isEmpty { toks.append(cur); cur = "" }
            } else if ch == "-" && !cur.isEmpty {
                toks.append(cur); cur = "-"
            } else {
                cur.append(ch)
            }
        }
        if !cur.isEmpty { toks.append(cur) }
        var p = Path()
        var i = 0
        var cmd = "M"
        func n() -> CGFloat { defer { i += 1 }; return CGFloat(Double(toks[i]) ?? 0) }
        while i < toks.count {
            if toks[i].first!.isLetter {
                cmd = toks[i]; i += 1
                if cmd == "Z" { p.closeSubpath(); continue }
            }
            switch cmd {
            case "M": p.move(to: CGPoint(x: n(), y: n()))
            case "L": p.addLine(to: CGPoint(x: n(), y: n()))
            case "H": p.addLine(to: CGPoint(x: n(), y: p.currentPoint?.y ?? 0))
            case "V": p.addLine(to: CGPoint(x: p.currentPoint?.x ?? 0, y: n()))
            case "C":
                let c1 = CGPoint(x: n(), y: n()), c2 = CGPoint(x: n(), y: n())
                p.addCurve(to: CGPoint(x: n(), y: n()), control1: c1, control2: c2)
            case "Q":
                let ctrl = CGPoint(x: n(), y: n())
                p.addQuadCurve(to: CGPoint(x: n(), y: n()), control: ctrl)
            default: i += 1
            }
        }
        return p
    }

    // MARK: art

    private static let faceScale: [String: CGFloat] = ["blush": 0.72, "frog": 0.76, "visor": 0.8, "boxy": 0.72, "cyclops": 0.76, "fangs": 0.72, "alien": 0.78]

    fileprivate static func drawFace(_ c: GraphicsContext, _ face: String) {
        let pink = Color(hex: "#FF8FA3")
        switch face {
        case "dots":
            fill(c, circle(14, 17, 3.2), ink); fill(c, circle(26, 17, 3.2), ink)
            stroke(c, svg("M16 26 Q20 29 24 26"), ink, 2.6)
        case "wink":
            fill(c, circle(14, 17, 3.2), ink)
            stroke(c, svg("M23 17 L29 17"), ink, 2.6); stroke(c, svg("M14 25 Q20 31 26 25"), ink, 2.6)
        case "cool":
            fill(c, rect(9, 14, 9, 6, 2.5), ink); fill(c, rect(22, 14, 9, 6, 2.5), ink)
            stroke(c, svg("M18 17 L22 17"), ink, 2); stroke(c, svg("M15 26 L25 26"), ink, 2.6)
        case "blush":
            fill(c, circle(14, 18, 2.9), ink); fill(c, circle(26, 18, 2.9), ink)
            fill(c, circle(14.8, 17, 0.9), .white); fill(c, circle(26.8, 17, 0.9), .white)
            fill(c, ellipse(9.5, 24, 3, 1.8), pink.opacity(0.8)); fill(c, ellipse(30.5, 24, 3, 1.8), pink.opacity(0.8))
            stroke(c, svg("M16 24 Q18 27 20 24 Q22 27 24 24"), ink, 2)
        case "sleepy":
            stroke(c, svg("M10 18 Q14 22 18 18"), ink, 2.4); stroke(c, svg("M22 18 Q26 22 30 18"), ink, 2.4)
            stroke(c, circle(20, 27, 2.2), ink, 2)
        case "frog":
            stroke(c, svg("M9 24 Q20 33 31 24"), ink, 2.6)
            fill(c, circle(8, 20, 2.4), pink.opacity(0.7)); fill(c, circle(32, 20, 2.4), pink.opacity(0.7))
        case "visor":
            fill(c, rect(5, 11, 30, 13, 6.5), ink)
            fill(c, circle(14, 17.5, 2.8), Color(hex: "#63E6BE")); fill(c, circle(26, 17.5, 2.8), Color(hex: "#63E6BE"))
            stroke(c, svg("M16 30 L24 30"), ink, 2.6)
        case "boxy":
            fill(c, rect(9, 11, 8, 8, 1.5), ink); fill(c, rect(23, 11, 8, 8, 1.5), ink)
            fill(c, rect(11, 13, 3, 3), .white); fill(c, rect(25, 13, 3, 3), .white)
            stroke(c, rect(12, 24, 16, 7, 1.5), ink, 2); stroke(c, svg("M16.5 24 L16.5 31 M20 24 L20 31 M23.5 24 L23.5 31"), ink, 1.6)
        case "cyclops":
            fill(c, circle(20, 16, 8.5), .white); stroke(c, circle(20, 16, 8.5), ink, 2)
            fill(c, circle(21, 17, 4.2), ink); fill(c, circle(22.5, 15.2, 1.4), .white)
            stroke(c, svg("M14 29 Q20 33 26 29"), ink, 2.6)
        case "fangs":
            stroke(c, svg("M9 14 L17 17"), ink, 2.4); stroke(c, svg("M31 14 L23 17"), ink, 2.4)
            fill(c, circle(14, 20, 2.8), ink); fill(c, circle(26, 20, 2.8), ink)
            stroke(c, svg("M11 27 Q20 33 29 27"), ink, 2.6)
            outlined(c, svg("M14 28.5 L15.5 33 L17.5 30 Z"), .white, 1); outlined(c, svg("M26 28.5 L24.5 33 L22.5 30 Z"), .white, 1)
        case "alien":
            fill(c, ellipse(13, 18, 5, 7, -25), ink); fill(c, ellipse(27, 18, 5, 7, 25), ink)
            fill(c, circle(12, 15.5, 1.5), .white); fill(c, circle(26, 15.5, 1.5), .white)
            stroke(c, svg("M18 30 Q20 31.5 22 30"), ink, 2.2)
        case "smile": // dot eyes, open laugh
            fill(c, circle(14, 16, 3.2), ink); fill(c, circle(26, 16, 3.2), ink)
            fill(c, svg("M13 22.5 Q20 22 27 22.5 Q26.5 31 20 31 Q13.5 31 13 22.5 Z"), ink)
            fill(c, ellipse(20, 28.4, 3.6, 1.9), pink)
        case "starry": // big shiny eyes
            fill(c, circle(13.5, 17.5, 4.6), ink); fill(c, circle(26.5, 17.5, 4.6), ink)
            fill(c, circle(15, 15.8, 1.6), .white); fill(c, circle(28, 15.8, 1.6), .white)
            fill(c, circle(12.2, 19.4, 0.8), .white); fill(c, circle(25.2, 19.4, 0.8), .white)
            stroke(c, svg("M17 25.5 Q20 28.5 23 25.5"), ink, 2.4)
            fill(c, ellipse(7.5, 24, 3, 1.8), pink.opacity(0.75)); fill(c, ellipse(32.5, 24, 3, 1.8), pink.opacity(0.75))
        case "content": // eyes closed, at ease
            stroke(c, svg("M10.5 17.5 L17.5 17.5"), ink, 2.6); stroke(c, svg("M22.5 17.5 L29.5 17.5"), ink, 2.6)
            stroke(c, svg("M15 24 Q20 29 25 24"), ink, 2.6)
        case "shy": // happy eyes and rosy cheeks
            stroke(c, svg("M11 18 Q14 14 17 18"), ink, 2.6); stroke(c, svg("M23 18 Q26 14 29 18"), ink, 2.6)
            stroke(c, svg("M17.5 24.5 Q20 27 22.5 24.5"), ink, 2.4)
            fill(c, ellipse(9, 23, 3.4, 2), pink.opacity(0.8)); fill(c, ellipse(31, 23, 3.4, 2), pink.opacity(0.8))
        case "surprised":
            fill(c, circle(14, 16.5, 3.2), ink); fill(c, circle(26, 16.5, 3.2), ink)
            fill(c, ellipse(20, 26.5, 2.8, 3.2), ink)
        default: // happy
            stroke(c, svg("M11 18 Q14 14 17 18"), ink, 2.6); stroke(c, svg("M23 18 Q26 14 29 18"), ink, 2.6)
            stroke(c, svg("M14 25 Q20 31 26 25"), ink, 2.6)
        }
    }

    private static func drawBack(_ c: GraphicsContext, _ ch: String, _ tone: Color) {
        switch ch {
        case "sprout":
            stroke(c, svg("M25 12 Q25 8 25.5 5.5"), Color(hex: "#2F9E44"), 2.2)
            fill(c, ellipse(20.6, 5, 5, 2.8, -28), Color(hex: "#51CF66")); fill(c, ellipse(30.4, 4.6, 5, 2.8, 24), Color(hex: "#69DB7C"))
        case "tuft":
            for (x, y, r) in [(18.5, 12.5, 5.6), (25, 9, 6.6), (31.5, 12.5, 5.6)] as [(CGFloat, CGFloat, CGFloat)] {
                fill(c, circle(x, y, r), tone); fill(c, circle(x, y, r), .black.opacity(0.09))
            }
        case "halo":
            stroke(c, ellipse(25, 4.8, 11.5, 3.2), Color(hex: "#FCC419"), 2.8)
        case "cat":
            fill(c, svg("M7 26 L9 3 L24 13 Z"), tone); fill(c, svg("M43 26 L41 3 L26 13 Z"), tone)
            fill(c, svg("M11 18 L12 9 L18 13 Z"), shade); fill(c, svg("M39 18 L38 9 L32 13 Z"), shade)
        case "bear":
            fill(c, circle(11, 12, 7.5), tone); fill(c, circle(39, 12, 7.5), tone)
            fill(c, circle(11, 12, 3.8), shade); fill(c, circle(39, 12, 3.8), shade)
        case "bunny":
            fill(c, ellipse(17, 9, 5, 10, -12), tone); fill(c, ellipse(33, 9, 5, 10, 12), tone)
            fill(c, ellipse(17, 9, 2.2, 6.5, -12), shade); fill(c, ellipse(33, 9, 2.2, 6.5, 12), shade)
        case "antenna":
            stroke(c, svg("M25 10 L25 3"), ink, 2); fill(c, circle(25, 3, 3), Color(hex: "#FF6B6B"))
            fill(c, rect(0.5, 25, 5, 10, 2), ink); fill(c, rect(44.5, 25, 5, 10, 2), ink)
        case "boxy":
            fill(c, rect(20, 4, 10, 6, 1.5), ink); fill(c, circle(2.5, 30, 2.5), ink); fill(c, circle(47.5, 30, 2.5), ink)
        case "visor":
            stroke(c, svg("M14 12 L10 4"), ink, 2); stroke(c, svg("M36 12 L40 4"), ink, 2)
        case "horns":
            outlined(c, svg("M11 17 Q6 6 13 1 Q13 9 20 12 Z"), Color(hex: "#FFF4E0"), 1.4)
            outlined(c, svg("M39 17 Q44 6 37 1 Q37 9 30 12 Z"), Color(hex: "#FFF4E0"), 1.4)
        case "alien":
            stroke(c, svg("M18 11 L12 3"), ink, 2); stroke(c, svg("M32 11 L38 3"), ink, 2)
            outlined(c, circle(12, 3, 3), tone, 1.4); outlined(c, circle(38, 3, 3), tone, 1.4)
        case "cyclops":
            outlined(c, svg("M25 10 Q22 4 25 1 Q28 4 25 10 Z"), tone, 1.4)
        case "axolotl":
            let pink = Color(hex: "#FF8FB1")
            for (x, y, a) in [(6.0, 19.0, -35.0), (3.5, 27, 0), (6, 35, 35), (44, 19, 35), (46.5, 27, 0), (44, 35, -35)] {
                fill(c, ellipse(x, y, 6, 2.4, a), pink)
            }
        case "fish":
            let fin = svg("M17 12 Q24 -1 34 12 Z")
            fill(c, fin, tone); fill(c, fin, .black.opacity(0.14))
            outlined(c, svg("M6 30 L-1 24 L0 37 Z"), tone); outlined(c, svg("M44 30 L51 24 L50 37 Z"), tone)
        case "whale":
            let water = Color(hex: "#4DABF7")
            for d in ["M25 11 L25 5", "M25 5 Q20 -1 14 3", "M25 5 Q30 -1 36 3"] { stroke(c, svg(d), water, 2.2) }
            fill(c, circle(12.5, 5, 1.6), water); fill(c, circle(37.5, 5, 1.6), water)
        case "unicorn":
            outlined(c, svg("M21 12 L25 -4 L29 12 Z"), Color(hex: "#FFE066"))
            stroke(c, svg("M22.2 7.5 L27.8 5.5 M21.5 10.5 L28.5 8.5"), ink, 1)
        case "angel":
            stroke(c, ellipse(25, 4, 10, 3), Color(hex: "#FAB005"), 2.4)
            outlined(c, svg("M7 32 Q-7 24 -3 11 Q3 19 10 21 Z"), .white); outlined(c, svg("M43 32 Q57 24 53 11 Q47 19 40 21 Z"), .white)
        case "sunny":
            stroke(c, svg("M3 29.5 L-2 29.5 M9.4 13.9 L5.9 10.4 M25 7.5 L25 2.5 M40.6 13.9 L44.1 10.4 M47 29.5 L52 29.5 M6 44 L1.5 47 M44 44 L48.5 47"), Color(hex: "#FAB005"), 3)
        case "nimbus":
            fill(c, circle(13, 17, 8.5), tone); fill(c, circle(25, 11, 10), tone); fill(c, circle(37, 17, 8.5), tone)
        default: break
        }
    }

    private static func drawFront(_ c: GraphicsContext, _ ch: String, _ tone: Color) {
        switch ch {
        case "bow":
            let bow = Color(hex: "#FF6B9A")
            fill(c, ellipse(33.2, 10, 5.4, 3.9, -18), bow); fill(c, ellipse(43.8, 10, 5.4, 3.9, 18), bow)
            fill(c, circle(38.5, 10.6, 2.8), Color(hex: "#E8457A"))
        case "frog":
            for x in [15.0, 35.0] {
                fill(c, circle(x, 11, 7.5), tone); fill(c, circle(x, 11, 4.6), .white); fill(c, circle(x + 1, 12, 2.4), ink)
            }
        case "berry":
            fill(c, ellipse(17, 11, 7, 3.2, -25), Color(hex: "#40C057")); fill(c, ellipse(33, 11, 7, 3.2, 25), Color(hex: "#40C057"))
            fill(c, ellipse(25, 9, 3.4, 6), Color(hex: "#2F9E44")); stroke(c, svg("M25 5 L25 0"), Color(hex: "#2F9E44"), 2)
            for (x, y) in [(11.0, 38.0), (39, 38), (17, 45), (33, 45), (25, 47.5), (9, 28), (41, 28)] {
                fill(c, ellipse(x, y, 0.9, 1.5), Color(hex: "#FFE08A"))
            }
        case "shroom":
            outlined(c, svg("M2 23 Q2 2 25 2 Q48 2 48 23 Q25 18 2 23 Z"), Color(hex: "#FF6B6B"))
            for (x, y, r) in [(14.0, 12.0, 3.2), (29, 7.5, 2.6), (38, 15, 2.6), (23, 16, 1.8)] { fill(c, circle(x, y, r), .white) }
        case "puff":
            outlined(c, svg("M5 22 Q4 12 14 12 Q16 4 25 6 Q34 3 36 12 Q46 12 45 22 Q25 17 5 22 Z"), Color(hex: "#FFF0F6"))
            stroke(c, svg("M26 3 Q27 -1 30 -2"), Color(hex: "#2F9E44"), 1.4)
            fill(c, circle(25.5, 4, 3.3), Color(hex: "#E03131"))
            stroke(c, svg("M14 40 L14 49 M21 41 L21 50 M29 41 L29 50 M36 40 L36 49"), .black.opacity(0.14), 1.6)
        case "wizard":
            outlined(c, svg("M11 20 L24 -7 L39 20 Z"), Color(hex: "#5F3DC4"))
            outlined(c, ellipse(25, 20, 19, 3.6), Color(hex: "#5F3DC4"))
            fill(c, svg("M26 5 L27.2 8 L30.4 8.2 L27.9 10.2 L28.8 13.3 L26 11.5 L23.2 13.3 L24.1 10.2 L21.6 8.2 L24.8 8 Z"), Color(hex: "#FFD43B"))
        case "unicorn":
            fill(c, circle(15, 10.5, 4.2), Color(hex: "#FFB8D6")); fill(c, circle(9.5, 16, 3.8), Color(hex: "#C9B8FF"))
            fill(c, circle(7, 23, 3.4), Color(hex: "#A5D8FF"))
        case "moon":
            outlined(c, svg("M8 20 Q11 5 29 7 L45 1 L41 19 Q25 15 8 20 Z"), Color(hex: "#748FFC"))
            outlined(c, circle(45, 1.5, 3.6), .white)
            c.draw(Text("Z").font(.system(size: 7, weight: .bold)).foregroundStyle(ink), at: CGPoint(x: 44, y: 30), anchor: .bottomLeading)
            c.draw(Text("z").font(.system(size: 5, weight: .bold)).foregroundStyle(ink), at: CGPoint(x: 48.5, y: 24), anchor: .bottomLeading)
        case "fish":
            outlined(c, circle(45, 9, 2), .white, 1); outlined(c, circle(48, 3.5, 1.3), .white, 1)
        default: break
        }
    }
}

/// Snack doodles (the "Avatar & logo refresh" design): a wobbly ink line over an off-register fill, on a 100×100 grid.
/// Each snack brings its own colors; `tone` is its main color, used for backgrounds. Any mood's face fits on any snack.
struct Snack {
    let id, label, tone: String
    let parts: [(d: String, fill: String?)] // outlined in the line color, fill offset down-right
    let face: (x: CGFloat, y: CGFloat, gap: CGFloat) // eye line and half the distance between the eyes
    var dots: [(CGFloat, CGFloat, CGFloat)] = [] // seeds, pearls (ink)
    var lines: [String] = [] // extra strokes in the line color
    var marks: [(d: String, color: String)] = [] // colored strokes (sprinkles)
}

extension AvatarArt {
    static let snacks: [Snack] = [
        Snack(id: "orange", label: "Orange", tone: "#FFB27A", parts: [("M50 24 C69 23 83 37 82 56 C81 75 68 87 49 86 C31 86 18 74 18 56 C18 37 32 24 50 24Z", "#FFB27A"), ("M50 24 C51 15 59 10 68 12 C65 20 58 25 50 24Z", "#9FE08A")], face: (50, 56, 13)),
        Snack(id: "onigiri", label: "Onigiri", tone: "#E9E4DA", parts: [("M50 16 C57 15 86 64 85 75 C84 85 17 86 15 75 C14 65 43 16 50 16Z", "#E9E4DA"), ("M37 63 H63 V85 H37 Z", "#4A6B57")], face: (50, 43, 13)),
        Snack(id: "avocado", label: "Avocado", tone: "#7CC45A", parts: [("M50 13 C64 13 70 29 76 46 C84 70 72 89 50 89 C28 89 16 70 24 46 C30 29 36 13 50 13Z", "#7CC45A"), ("M50 22 C59 22 63 33 68 48 C74 67 66 80 50 80 C34 80 26 67 32 48 C37 33 41 22 50 22Z", "#DDF3B4"), ("M50 57 C57 57 61 62 61 68 C61 74 56 78 50 78 C44 78 39 74 39 68 C39 62 43 57 50 57Z", "#C99064")], face: (50, 40, 9)),
        Snack(id: "strawberry", label: "Strawberry", tone: "#FF98AB", parts: [("M50 87 C30 81 17 60 21 43 C25 29 40 27 50 33 C60 27 75 29 79 43 C83 60 70 81 50 87Z", "#FF98AB"), ("M34 31 L42 21 L50 29 L58 21 L66 31 L56 35 L50 31 L44 35 Z", "#9FE08A")], face: (50, 53, 12),
              dots: [(32, 49, 1.3), (68, 49, 1.3), (40, 74, 1.3), (60, 74, 1.3), (30, 62, 1.3), (70, 62, 1.3), (50, 81, 1.3)]),
        Snack(id: "boba", label: "Boba", tone: "#C9B8FF", parts: [("M56 24 L62 7", nil), ("M29 35 H71 L66 86 C66 89 63 90 60 90 H40 C37 90 34 89 34 86 Z", "#E3DAFF"), ("M25 29 C25 25 28 23 31 23 H69 C72 23 75 25 75 29 V35 H25 Z", "#C9B8FF")], face: (50, 51, 11),
              dots: [(42, 80, 3.2), (50, 82, 3.2), (58, 80, 3.2), (46, 73, 3.2), (55, 73, 3.2)]),
        Snack(id: "toast", label: "Toast", tone: "#F2BE7E", parts: [("M24 44 C14 40 16 22 32 20 C40 14 60 14 68 20 C84 22 86 40 76 44 V82 C76 86 73 88 69 88 H31 C27 88 24 86 24 82 Z", "#F2BE7E"), ("M31 47 C24 44 25 30 36 28 C42 23 58 23 64 28 C75 30 76 44 69 47 V79 H31 Z", "#FFE9C2")], face: (50, 54, 12)),
        Snack(id: "donut", label: "Donut", tone: "#FFC7DE", parts: [("M50 18 C70 18 86 34 86 54 C86 74 70 88 50 88 C30 88 14 74 14 54 C14 34 30 18 50 18Z", "#E9B27C"), ("M50 22 C68 22 82 34 82 50 C82 60 76 62 72 58 C68 64 62 60 58 64 C52 68 46 62 42 66 C36 68 32 62 28 64 C22 64 18 58 18 50 C18 34 32 22 50 22Z", "#FFC7DE")], face: (50, 42, 11),
              marks: [("M30 34 L34 31 M64 30 L68 33 M72 44 L73 48 M26 46 L28 42", "#7FA8FF"), ("M40 28 L44 29 M58 52 L61 55", "#FFD166")]),
        Snack(id: "egg", label: "Fried egg", tone: "#FFD166", parts: [("M22 52 C14 38 26 20 44 22 C56 12 78 18 80 36 C92 46 86 70 70 74 C62 88 38 88 30 76 C18 72 16 62 22 52Z", "#FFFFFF"), ("M50 34 C62 34 70 42 70 54 C70 66 62 74 50 74 C38 74 30 66 30 54 C30 42 38 34 50 34Z", "#FFD166")], face: (50, 52, 8)),
        Snack(id: "bao", label: "Bao", tone: "#FFF0DC", parts: [("M14 70 C14 44 30 28 50 28 C70 28 86 44 86 70 C86 80 78 84 50 84 C22 84 14 80 14 70Z", "#FFF0DC")], face: (50, 62, 12),
              lines: ["M50 28 C46 34 44 40 44 44 M50 28 C54 34 56 40 56 44 M50 28 C40 30 34 36 32 42 M50 28 C60 30 66 36 68 42"]),
        Snack(id: "cupcake", label: "Cupcake", tone: "#FFC7DE", parts: [("M26 56 H74 L68 86 C68 88 66 90 64 90 H36 C34 90 32 88 32 86 Z", "#A8D8FF"), ("M20 56 C14 48 22 36 32 38 C32 26 46 22 52 30 C58 22 74 26 70 38 C80 36 86 48 80 56 Z", "#FFC7DE"), ("M54 22 C54 16 60 14 63 18 C66 22 62 27 58 26 C56 26 54 24 54 22Z", "#FF8787")], face: (50, 43, 10),
              lines: ["M40 60 L42 86 M50 60 V88 M60 60 L58 86"]),
    ]
    static let snack = Dictionary(uniqueKeysWithValues: snacks.map { ($0.id, $0) })

    static func drawSnack(_ ctx: GraphicsContext, _ s: Snack, mood: String, t: Double?, line: Color) {
        var c = ctx
        c.scaleBy(x: 0.5, y: 0.5)
        for part in s.parts {
            let p = svg(part.d)
            if let f = part.fill { var o = c; o.translateBy(x: 3.5, y: 3.5); o.fill(p, with: .color(Color(hex: f))) }
            c.stroke(p, with: .color(line), style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round))
        }
        for (x, y, r) in s.dots { c.fill(Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)), with: .color(ink)) }
        for d in s.lines { c.stroke(svg(d), with: .color(line), style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round)) }
        for m in s.marks { c.stroke(svg(m.d), with: .color(Color(hex: m.color)), style: StrokeStyle(lineWidth: 2.6, lineCap: .round)) }
        // The mood's face (drawn on a 40×40 grid, eyes 6 either side of x 20 at y 17), blinking while working.
        let k = s.face.gap / 10 // the design's eye size (its gap 13 ≈ these faces at 1.3×)
        var f = c
        f.translateBy(x: s.face.x, y: s.face.y)
        if let t {
            let ph = t.truncatingRemainder(dividingBy: 3) / 3
            f.scaleBy(x: 1, y: ph > 0.88 && ph < 0.98 ? max(0.1, abs(ph - 0.93) / 0.05) : 1)
        }
        f.scaleBy(x: k, y: k)
        f.translateBy(x: -20, y: -17)
        drawFace(f, mood)
    }
}

extension Color {
    init(hex: String) {
        let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

/// The snack doodles, each with a mood. The editor offers only these.
struct AvatarPreset: Identifiable, Hashable {
    let name, kind, tone, character, shape, mood: String
    var id: String { name }

    func matches(tone: String, shape: String, mood: String, character: String) -> Bool {
        self.tone.caseInsensitiveCompare(tone) == .orderedSame && self.shape == shape && self.mood == mood && self.character == character
    }
}

extension AvatarArt {
    static let presetSets: [(title: String, items: [AvatarPreset])] = {
        func p(_ name: String, _ kind: String, _ tone: String, _ ch: String, _ shape: String = "circle", _ mood: String = "happy") -> AvatarPreset {
            AvatarPreset(name: name, kind: kind, tone: tone, character: ch, shape: shape, mood: mood)
        }
        func snack(_ id: String, _ mood: String) -> AvatarPreset {
            let sn = AvatarArt.snack[id]!
            return p(sn.label, "Snack", sn.tone, id, "circle", mood)
        }
        return [
            ("Snacks", [snack("orange", "happy"), snack("onigiri", "smile"), snack("avocado", "dots"), snack("strawberry", "shy"), snack("boba", "starry")]),
            ("More", [snack("toast", "content"), snack("donut", "blush"), snack("egg", "sleepy"), snack("bao", "wink"), snack("cupcake", "surprised")]),
        ]
    }()
    static var presets: [AvatarPreset] { presetSets.flatMap(\.items) }
}
