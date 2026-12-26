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
}
