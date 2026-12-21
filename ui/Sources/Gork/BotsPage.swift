import SwiftUI

/// Every bot as a card in a four column grid: with the full window width, eight fit above the fold.
struct BotsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var width: CGFloat = 1000

    var body: some View {
        // Four columns down to ~760pt, where a card would squeeze its tags; then three, then two.
        let cols = width >= 900 ? 4 : width >= 640 ? 3 : 2
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    Text("Bots").font(.ui(size: TextSize.title, weight: .semibold))
                    Spacer()
                    Button { root.editor = .init(bot: nil) } label: { Label("New bot", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 28))
                }
                .frame(height: 28)
                .padding(.top, 20)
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
            .padding(.horizontal, 32).padding(.bottom, 32)
            .frame(maxWidth: 1100)
            .frame(maxWidth: .infinity)
        }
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
                        Disc(bot: bot, size: 32, disc: false)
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
                            // Two fit a four column card; the rest show as a count.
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
        return useful.isEmpty ? "" : useful + "."
    }
}
