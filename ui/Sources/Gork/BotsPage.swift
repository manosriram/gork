import SwiftUI

struct BotsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    /// The grid's width: a compact card needs ~230pt, or skill tags get squeezed.
    @State private var width: CGFloat = 1000

    var body: some View {
        let cols = width >= 960 ? 4 : width >= 700 ? 3 : 2
        return ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .bottom, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Your bots").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.6)
                        Text("Gork talks to you and passes work to these helpers. Chat with any of them directly too.")
                            .font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
                    }
                    .textSelection(.enabled)
                    Spacer()
                    Button { root.editor = .init(bot: nil) } label: { Label("New bot", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 40))
                }
                // Grid (not LazyVGrid) so every card in a row stretches to the tallest one.
                let cells = [nil] + root.bots.map(Optional.some) // nil = the "Create a bot" card, first
                Grid(horizontalSpacing: 12, verticalSpacing: 12) {
                    ForEach(Array(stride(from: 0, to: cells.count, by: cols)), id: \.self) { start in
                        GridRow {
                            ForEach(start..<start + cols, id: \.self) { i in
                                if i < cells.count {
                                    if let bot = cells[i] { BotCard(bot: bot) } else { newCard }
                                } else {
                                    Color.clear.gridCellUnsizedAxes(.vertical)
                                }
                            }
                        }
                    }
                }
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
            }
            .padding(.horizontal, 40).padding(.top, 36).padding(.bottom, 32)
            .frame(maxWidth: 1100, alignment: .leading)
        }
    }

    private var newCard: some View {
        Button { root.editor = .init(bot: nil) } label: {
            VStack(spacing: 8) {
                Image(systemName: "plus")
                    .font(.ui(size: TextSize.subhead, weight: .semibold))
                    .frame(width: 40, height: 40)
                    .background(t.accent.opacity(0.12), in: Circle())
                    .foregroundStyle(t.accent)
                Text("Create a bot").font(.ui(size: TextSize.body, weight: .semibold)).foregroundStyle(t.ink)
                Text("A bill tracker, a news digest: anything you repeat.")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).multilineTextAlignment(.center)
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(t.card.opacity(0.5), in: RoundedRectangle(cornerRadius: Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Radius.card).strokeBorder(t.line, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])))
            .contentShape(RoundedRectangle(cornerRadius: Radius.card))
        }
        .buttonStyle(.plain).pointerCursor()
    }
}

private struct BotCard: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let bot: Bot

    private var summary: String {
        if bot.isMaster { return "Your main assistant. Picks the right helper for each job." }
        // First sentence of the persona, minus a leading "You are X."
        let sentences = bot.persona.split(separator: ".", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let useful = sentences.first { !$0.lowercased().hasPrefix("you are") } ?? sentences.first ?? ""
        return useful.isEmpty ? "" : useful + "."
    }

    var body: some View {
        let busy = root.working.contains(bot.id), waiting = root.waiting(bot.id)
        Button { root.route(to: bot) } label: {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    AvatarView(bot: bot, size: 40, working: busy, waiting: waiting)
                    Text(bot.name).font(.ui(size: TextSize.subhead, weight: .bold)).tracking(-0.2).lineLimit(1)
                }
                Text(summary).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    if bot.isMaster {
                        Tag(text: "Everything"); Tag(text: "Delegates")
                    } else if bot.skills.isEmpty {
                        Tag(text: "Chat")
                    } else {
                        // Two fit a four-column card; the rest show as a count.
                        ForEach(bot.skills.prefix(2), id: \.self) { Tag(text: skillName($0)) }
                        if bot.skills.count > 2 { Tag(text: "+\(bot.skills.count - 2)").help(bot.skills.dropFirst(2).map(skillName).joined(separator: ", ")) }
                    }
                }
                // What it's doing when that matters, else how much it asks first.
                HStack(spacing: 6) {
                    if waiting { Circle().fill(Theme.attention).frame(width: 7, height: 7) }
                    Text(waiting ? "Needs your OK" : busy ? "Working now" : bot.isMaster ? "Main bot · always on" : autonomyLabel)
                        .font(.ui(size: TextSize.meta, weight: waiting || busy ? .semibold : .regular))
                        .foregroundStyle(waiting || busy ? t.ink : t.muted)
                        .lineLimit(1)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(t.card, in: RoundedRectangle(cornerRadius: Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Radius.card).strokeBorder(t.line))
            .shadow(color: .black.opacity(t.isDark ? 0 : 0.03), radius: 6, y: 1)
            .contentShape(RoundedRectangle(cornerRadius: Radius.card))
        }
        .buttonStyle(.plain).pointerCursor()
        .contextMenu {
            Button("Edit…") { root.editor = .init(bot: bot) }
            if !bot.isMaster { Button("Delete…", role: .destructive) { root.confirmDelete = bot } }
        }
    }

    private var autonomyLabel: String {
        switch bot.autonomy {
        case "ask": "Asks before every action"
        case "balanced": "Asks before anything big"
        default: bot.skills.contains("payments") ? "Just does it · asks before paying" : "Just does it"
        }
    }
}
