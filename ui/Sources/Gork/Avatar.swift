import SwiftUI

/// A bot's avatar: its block character (see Blocks.swift). Working bots spin into typing dots; the rest idle.
struct AvatarView: View {
    var tone: String
    var character: String
    var size: CGFloat
    var working = false
    /// Idle blinking. Off for avatars repeated down a list, which only move while working.
    var idle = true
    /// Only blink, even while working (the sidebar): no working spin.
    var blinkOnly = false

    init(bot: Bot, size: CGFloat, working: Bool = false, waiting: Bool = false, idle: Bool = true, blinkOnly: Bool = false) {
        // Waiting on your OK is not working: the bot rests (the sidebar's amber dot says why).
        self.init(tone: bot.tone, shape: bot.shape, mood: bot.mood, character: bot.isMaster ? Blocks.gork : bot.character, size: size, working: working && !waiting)
        self.idle = idle; self.blinkOnly = blinkOnly
    }

    init(tone: String, shape: String = "", mood: String = "", character: String, size: CGFloat, working: Bool = false) {
        self.tone = tone; self.character = character; self.size = size; self.working = working
    }

    var body: some View {
        let id = Blocks.resolve(character, tone: tone)
        BlockAvatar(id: id, size: size, working: working, seed: (tone + character).unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0xFFFF }, animated: working || idle, blinkOnly: blinkOnly, tint: Blocks.tint(tone))
    }
}

extension Color {
    init(hex: String) {
        let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
