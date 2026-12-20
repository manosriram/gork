import SwiftUI

/// Box head avatars: a head typed as a box of characters, with a line of hair on top and two typed eyes.
///
///     .-^^^-.
///     | o o |
///     '-----'      (the same at every size)
///
/// The bot's colour tints it all, its shape picks the hair (its signature) and its face picks the eyes.
/// Gork wears light blue and no hair, a plain top. Same spec as Android's BoxAvatar.kt; keep the two in step.
enum BoxHead {
    static let rows = 3

    /// The hair for each shape, and the character each hair flicks to while the bot works. Gork's is plain: a flat top that waves while it works.
    static let hair: [String: (Array<Character>, Array<Character>)] = [
        "gork": (Array("---"), Array("~~~")),
        "circle": (Array("^^^"), Array("'''")), "pebble": (Array("~~~"), Array("---")), "squircle": (Array("###"), Array("+++")),
        "capsule": (Array("|||"), Array("///")), "cloud": (Array("&&&"), Array("%%%")), "hexagon": (Array("==="), Array("---")),
        "droplet": (Array("***"), Array("+++")),
    ]

    /// What each hair is called in the editor.
    static func hairName(_ shape: String) -> String {
        ["circle": "Spiky", "pebble": "Wavy", "squircle": "Buzz", "capsule": "Tall", "cloud": "Curly", "hexagon": "Flat", "droplet": "Sparkly"][shape] ?? "Spiky"
    }

    /// The eyes for each face. Gork's attentive face has the big round ones.
    static func eyes(_ mood: String) -> (Character, Character) {
        switch mood {
        case "attentive": ("O", "O")
        case "happy": ("^", "^")
        case "wink": ("o", "-")
        case "content": ("u", "u")
        case "cool": ("=", "=")
        case "starry": ("*", "*")
        case "shy": (".", ".")
        case "blush": (">", "<")
        case "sleepy": ("-", "-")
        default: ("o", "o")
        }
    }

    /// The colour for a tone: on a light ground its rim, so pastels read and keep their hue; on a dark ground its own colour,
    /// with the dark mattes lifted halfway to white.
    static func color(_ tone: Clay.Tone, dark: Bool) -> Color {
        let matte = Clay.mattes.contains(where: { $0.hex == tone.hex })
        if !dark { return Color(hex: tone.stops[3]) }
        return matte ? mix(tone.hex, to: 1, by: 0.5) : Color(hex: tone.hex)
    }

    /// A hex colour taken part of the way to black (0) or white (1).
    static func mix(_ hex: String, to t: Double, by k: Double) -> Color {
        let v = UInt64(hex.dropFirst(), radix: 16) ?? 0
        let f = { (c: UInt64) in Double(c & 0xFF) / 255 * (1 - k) + t * k }
        return Color(red: f(v >> 16), green: f(v >> 8), blue: f(v))
    }

    /// The box as rows of characters, seven wide. wave: which hair (0 … 2) is flicked, or none. shut: blinking.
    static func lines(_ shape: String, mood: String, wave: Int? = nil, shut: Bool = false) -> [[Character]] {
        let (h, alt) = hair[shape] ?? hair["circle"]!
        let cols = 7
        let top: [Character] = [".", "-"] + h.indices.map { $0 == wave ? alt[$0] : h[$0] } + ["-", "."]
        var face: [Character] = ["|"] + Array(repeating: " ", count: cols - 2) + ["|"]
        let (l, r) = shut ? ("-", "-") : eyes(mood)
        face[cols / 2 - 1] = l; face[cols / 2 + 1] = r
        return [top, face, ["'"] + Array(repeating: "-", count: cols - 2) + ["'"]]
    }

    /// Draws the head into a size×size box, as wide as a clay body (200 of 224 units). Lines sit close, so the head is a little
    /// wider than tall. The eyes are a size up, so the face reads even in the sidebar.
    /// wave: the flicked hair while working; the eyes glance left, then right, half a character, as it runs. shut: blinking.
    static func draw(_ ctx: GraphicsContext, size: CGFloat, color: Color, shape: String, mood: String, wave: Int? = nil, shut: Bool = false) {
        let cols = 7
        // Glyphs a fifth wider than their cell, so the dashes run together into solid lines; rows stay spaced by the cell.
        let cw = size * 200 / 224 / CGFloat(cols), pt = cw / 0.5, rowH = cw / 0.6 * 1.1
        let font = Font.system(size: pt, weight: .heavy, design: .monospaced), eye = Font.system(size: pt * 1.35, weight: .heavy, design: .monospaced)
        let glance = CGFloat(wave.map { [-1, -1, 0, 0, 1, 1, 0][$0 % 7] } ?? 0) * cw / 2
        var glyphs: [String: GraphicsContext.ResolvedText] = [:]
        for (r, line) in lines(shape, mood: mood, wave: wave, shut: shut).enumerated() {
            for (c, ch) in line.enumerated() where ch != " " {
                let big = r == 1 && ch != "|", key = (big ? "e" : "") + String(ch)
                let g = glyphs[key] ?? ctx.resolve(Text(String(ch)).font(big ? eye : font).foregroundColor(color))
                glyphs[key] = g
                let at = CGPoint(x: size / 2 + (CGFloat(c) - CGFloat(cols - 1) / 2) * cw + (big ? glance : 0), y: size / 2 + (CGFloat(r) - CGFloat(rows - 1) / 2) * rowH)
                if ch == "-" && !big {
                    // A dash is about half its cell wide: stretch it to fill the cell, so the box's edges are solid lines.
                    var d = ctx; d.translateBy(x: at.x, y: at.y); d.scaleBy(x: 1.7, y: 1); d.draw(g, at: .zero, anchor: .center)
                } else {
                    ctx.draw(g, at: at, anchor: .center)
                }
            }
        }
    }
}

/// One box head. Idle ones blink now and then; working ones glance about while a ripple runs along their hair.
struct BoxAvatar: View {
    var tone: Clay.Tone
    var shape: String
    var mood: String
    var size: CGFloat
    var working = false
    var idle = true
    /// Incognito: plain grey.
    var incognito = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @State private var shut = false

    var body: some View {
        let moving = working && !reduceMotion, dark = scheme == .dark
        let color = BoxHead.color(incognito ? Clay.incognito : tone, dark: dark)
        // Eight steps a second; seven positions, so the ripple rests for two beats between runs.
        TimelineView(.animation(minimumInterval: 1 / 8, paused: !moving)) { tl in
            Canvas { ctx, s in
                let wave = moving ? Int(tl.date.timeIntervalSinceReferenceDate * 8) % 7 : nil
                BoxHead.draw(ctx, size: s.width, color: color, shape: shape, mood: mood, wave: wave, shut: shut)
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
