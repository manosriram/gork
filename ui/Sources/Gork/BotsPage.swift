import SwiftUI

/// Every bot as a card, three to a row in the 880pt page column. You set bots up rarely, so they get a page
/// of their own rather than the sidebar. Cards, since bots are told apart by face and colour.
struct BotsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var width: CGFloat = 880

    var body: some View {
        // Three columns; two where a card would squeeze its tags.
        let cols = width >= 600 ? 3 : 2
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    Text("Bots").font(.ui(size: TextSize.title, weight: .semibold))
                    Spacer()
                    Button { root.editor = .init(bot: nil) } label: { Label("New bot", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 28))
                }
                .frame(height: 28)
                // Grid (not LazyVGrid) so every card in a row stretches to the tallest one.
                Grid(horizontalSpacing: 12, verticalSpacing: 12) {
                    ForEach(Array(stride(from: 0, to: root.bots.count, by: cols)), id: \.self) { start in
                        GridRow {
                            ForEach(start..<start + cols, id: \.self) { i in
                                if i < root.bots.count { BotCard(bot: root.bots[i]) } else { Color.clear.gridCellUnsizedAxes(.vertical) }
                            }
                        }
                    }
                }
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
            }
            .padding(.horizontal, 32).padding(.vertical, 40)
            .frame(maxWidth: 880 + 64)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
    }
}

private struct BotCard: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let bot: Bot

    var body: some View {
        Button { root.route(to: bot) } label: {
            Hovering { hover in
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 10) {
                        Face(bot: bot, height: 32)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(bot.name).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1)
                            Text(root.waiting(bot.id) ? "Needs your OK" : bot.role)
                                .font(.ui(size: TextSize.meta)).foregroundStyle(root.waiting(bot.id) ? t.ink : t.muted).lineLimit(1)
                        }
                    }
                    HStack(spacing: 4) {
                        if bot.isMaster {
                            Tag(text: "Everything")
                        } else if bot.skills.isEmpty {
                            Tag(text: "Chat")
                        } else {
                            // Two fit a card; the rest show as a count.
                            ForEach(bot.skills.prefix(2), id: \.self) { Tag(text: skillName($0)) }
                            if bot.skills.count > 2 { Tag(text: "+\(bot.skills.count - 2)").help(bot.skills.dropFirst(2).map(skillName).joined(separator: ", ")) }
                        }
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(t.card, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(hover ? t.muted.opacity(0.4) : t.line))
                .contentShape(RoundedRectangle(cornerRadius: 10))
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help(bot.summary)
        .contextMenu {
            Button("Edit…") { root.editor = .init(bot: bot) }
            if !bot.isMaster { Button("Delete…", role: .destructive) { root.confirmDelete = bot } }
        }
    }
}

extension Bot {
    /// The bot's job in a few words, for a card's second line: its summary without the full stop.
    var role: String { isMaster ? "Your main assistant" : String(summary.dropLast(summary.hasSuffix(".") ? 1 : 0)) }

    /// What the bot is for, in one sentence: the first of its persona, minus a leading "You are X."
    var summary: String {
        if isMaster { return "Your main assistant. Picks the right helper for each job." }
        let sentences = persona.split(separator: ".", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let useful = sentences.first { !$0.lowercased().hasPrefix("you are") } ?? sentences.first ?? ""
        return useful.isEmpty ? "" : Self.toUser(useful) + "."
    }

    /// A persona talks to the bot; a card talks to you: "You help the user manage email" reads "Helps you manage email".
    static func toUser(_ s: String) -> String {
        var s = s
        if s.hasPrefix("You "), let verb = s.dropFirst(4).split(separator: " ").first.map(String.init), !["can", "will", "must", "should", "have", "do"].contains(verb) {
            let es = ["s", "x", "z", "ch", "sh", "o"].contains { verb.hasSuffix($0) }
            let ies = verb.hasSuffix("y") && !["a", "e", "o", "u"].contains(verb.dropLast().suffix(1))
            let does = ies ? verb.dropLast() + "ies" : verb + (es ? "es" : "s")
            s = does.prefix(1).uppercased() + does.dropFirst() + s.dropFirst(4 + verb.count)
        }
        return s.replacingOccurrences(of: "the user's", with: "your").replacingOccurrences(of: "the user’s", with: "your").replacingOccurrences(of: "the user", with: "you")
    }
}
