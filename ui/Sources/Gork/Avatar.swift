import SwiftUI

/// A bot's avatar: a bracket face typed in characters, in its colour, with its shape's brackets and its face's eyes (BracketAvatar.swift).
/// Gork always wears its own light blue, square brackets and the attentive face: [O_O].
struct AvatarView: View {
    var tone: String
    var shape: String
    var mood: String
    var master = false
    var size: CGFloat
    var working = false
    /// Idle blinking. Off for avatars repeated down a list, which only move while working.
    var idle = true
    /// Only blink, even while working (the toolbar): no working motion.
    var blinkOnly = false
    /// Set for a bot's avatar: it washes out to grey while that bot's chat is incognito.
    var botId: String?
    @ObservedObject private var incognito = Incognito.shared

    init(bot: Bot, size: CGFloat, working: Bool = false, waiting: Bool = false, idle: Bool = true, blinkOnly: Bool = false) {
        // Waiting on your OK is not working: the bot rests (the toolbar's amber dot says why).
        self.init(tone: bot.tone, shape: bot.shape, mood: bot.mood, master: bot.isMaster, size: size, working: working && !waiting)
        self.idle = idle; self.blinkOnly = blinkOnly; self.botId = bot.id
    }

    init(tone: String, shape: String, mood: String, master: Bool = false, size: CGFloat, working: Bool = false) {
        self.tone = tone; self.shape = shape; self.mood = mood; self.master = master; self.size = size; self.working = working
    }

    var body: some View {
        BracketAvatar(tone: Clay.tone(tone, master: master), shape: master ? "gork" : Clay.shape(shape), mood: master ? "attentive" : Clay.mood(mood),
                   size: size, working: working && !blinkOnly, idle: idle || working, incognito: botId.map(incognito.bots.contains) ?? false)
    }
}

extension Color {
    init(hex: String) {
        let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
