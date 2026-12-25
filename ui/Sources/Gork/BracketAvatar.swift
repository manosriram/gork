import SwiftUI

/// Bracket face avatars: a face typed on one line, two eyes and a mouth between a pair of brackets.
///
///     [o_o]   (^_^)   {u_u}   <-_->
///
/// The bot's colour tints it, its shape picks the brackets (its signature) and its face picks the eyes.
/// Gork wears light blue and its own wide-eyed [O_O]. Same spec as Android's BracketAvatar.kt; keep the two in step.
enum BracketFace {
    /// The brackets for each shape. Four are offered; bots saved with an older shape wear the nearest (Clay.shape).
    static let brackets: [String: (Character, Character)] = [
        "gork": ("[", "]"), "circle": ("[", "]"), "pebble": ("(", ")"), "squircle": ("{", "}"), "capsule": ("<", ">"),
    ]

    /// What each pair of brackets is called in the editor.
    static func bracketName(_ shape: String) -> String {
        ["circle": "Square", "pebble": "Round", "squircle": "Curly", "capsule": "Pointy"][shape] ?? "Square"
    }

    /// The brackets round a mouth, for the dial's chips: `[_]`.
    static func bracketText(_ shape: String) -> String {
        let (l, r) = brackets[shape] ?? brackets["circle"]!
        return "\(l)_\(r)"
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
    /// with the dark mattes lifted halfway to white. Gork always wears its own Sky, the logo's colour.
    static func color(_ tone: Clay.Tone, dark: Bool) -> Color {
        let matte = Clay.mattes.contains(where: { $0.hex == tone.hex })
        if tone.hex == Clay.gork.hex { return Color(hex: tone.hex) }
        if !dark { return Color(hex: tone.stops[3]) }
        return matte ? mix(tone.hex, to: 1, by: 0.5) : Color(hex: tone.hex)
    }

    /// A hex colour taken part of the way to black (0) or white (1).
    static func mix(_ hex: String, to t: Double, by k: Double) -> Color {
        let v = UInt64(hex.dropFirst(), radix: 16) ?? 0
        let f = { (c: UInt64) in Double(c & 0xFF) / 255 * (1 - k) + t * k }
        return Color(red: f(v >> 16), green: f(v >> 8), blue: f(v))
    }

    /// The face as five characters. talking: the mouth opens to a dot, while the bot works. shut: blinking.
    static func line(_ shape: String, mood: String, talking: Bool = false, shut: Bool = false) -> [Character] {
        let (bl, br) = brackets[shape] ?? brackets["circle"]!
        let (l, r) = shut ? ("-", "-") : eyes(mood)
        return [bl, l, talking ? "." : "_", r, br] // a low dot for an open mouth: an o would sit level with the eyes
    }

    /// Draws the face across a size×size box, as wide as a clay body (200 of 224 units), centred. The eyes are a touch bigger.
    /// wave: while working, a step of 0 … 13: the mouth opens on some, then the eyes close for a slow thinking blink. shut: blinking.
    static func draw(_ ctx: GraphicsContext, size: CGFloat, color: Color, shape: String, mood: String, wave: Int? = nil, shut: Bool = false) {
        let chars = line(shape, mood: mood, talking: wave.map { [1, 2, 4, 7].contains($0 % 14) } ?? false, shut: shut || wave.map { (10...12).contains($0 % 14) } ?? false)
        let cw = size * 200 / 224 / CGFloat(chars.count), pt = cw / 0.6
        let font = Font.system(size: pt, weight: .heavy, design: .monospaced), eye = Font.system(size: pt * 1.05, weight: .heavy, design: .monospaced)
        for (c, ch) in chars.enumerated() {
            let isEye = c == 1 || c == 3
            let g = ctx.resolve(Text(String(ch)).font(isEye ? eye : font).foregroundColor(color))
            let x = size / 2 + (CGFloat(c) - CGFloat(chars.count - 1) / 2) * cw
            ctx.draw(g, at: CGPoint(x: x, y: size / 2), anchor: .center)
        }
    }
}

/// One bracket face. Idle ones blink now and then; working ones talk, with a slow blink now and then as if thinking.
struct BracketAvatar: View {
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
        // Its sky blue is too pale to read on the light ground: there it wears the accent's blue.
        let color = !incognito && !dark && tone.hex == Clay.gork.hex ? Color(hex: SkillLook.gork.dark) : BracketFace.color(incognito ? Clay.incognito : tone, dark: dark)
        // Eight steps a second over fourteen: the mouth opens on four, the eyes close on three.
        TimelineView(.animation(minimumInterval: 1 / 8, paused: !moving)) { tl in
            Canvas { ctx, s in
                let wave = moving ? Int(tl.date.timeIntervalSinceReferenceDate * 8) % 14 : nil
                BracketFace.draw(ctx, size: s.width, color: color, shape: shape, mood: mood, wave: wave, shut: shut)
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
