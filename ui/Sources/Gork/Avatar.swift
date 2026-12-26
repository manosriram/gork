import SwiftUI

/// Gork's face, [O_O], in its own blue. It's the only character in the app; skills wear a tile (SkillIcon).
struct AvatarView: View {
    var size: CGFloat
    var working = false
    /// Idle blinking. Off for faces repeated down a list, which only move while working.
    var idle = true
    /// The chat it's in, by its bot: it washes out to grey while that one is incognito.
    var botId: String?
    @ObservedObject private var incognito = Incognito.shared

    init(size: CGFloat, working: Bool = false, idle: Bool = true, botId: String? = nil) {
        self.size = size; self.working = working; self.idle = idle; self.botId = botId
    }

    var body: some View {
        BracketAvatar(tone: Clay.gork, shape: "gork", mood: "attentive", size: size, working: working, idle: idle || working,
                      incognito: botId.map(incognito.bots.contains) ?? false)
    }
}

extension Color {
    init(hex: String) {
        let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
