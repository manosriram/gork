import SwiftUI

/// Asks waiting on you (commands, emails, payments, questions), as one 40pt line under the toolbar on every page.
/// It never grows past one line however many wait: the oldest shows first, "1 of 3" steps through them,
/// and "All 3" opens the list under it. Asks the open chat already shows are left out, so nothing is asked twice.
struct AsksBanner: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var index = 0
    @State private var all = false

    var body: some View {
        let asks = root.approvals.filter { !root.approvalsOnScreen.contains($0.id) }.sorted { $0.created_at < $1.created_at }
        if !asks.isEmpty {
            let i = min(index, asks.count - 1)
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    AskLine(ask: asks[i])
                    Spacer(minLength: 8)
                    AskButtons(ask: asks[i]).id(asks[i].id) // fresh buttons for each ask: answering one disables its own
                    if asks.count > 1 {
                        divider
                        HStack(spacing: 2) {
                            Button { index = (i - 1 + asks.count) % asks.count } label: { Image(systemName: "chevron.left") }
                                .buttonStyle(IconButton(size: 22)).help("Previous ask").accessibilityLabel("Previous ask")
                            Text("\(i + 1) of \(asks.count)").monospacedDigit()
                            Button { index = (i + 1) % asks.count } label: { Image(systemName: "chevron.right") }
                                .buttonStyle(IconButton(size: 22)).help("Next ask").accessibilityLabel("Next ask")
                        }
                        .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(amberText)
                        Button { all.toggle() } label: {
                            HStack(spacing: 4) {
                                Text("All \(asks.count)")
                                Image(systemName: all ? "chevron.up" : "chevron.down").font(.ui(size: TextSize.glyph, weight: .bold))
                            }
                            .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(amberText)
                            .padding(.horizontal, 8).frame(height: 26)
                            .background(Theme.attention.opacity(all ? 0.22 : 0.12), in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).pointerCursor()
                        .accessibilityLabel(all ? "Hide all asks" : "Show all \(asks.count) asks")
                    }
                    divider
                    Button("Open chat") { root.open(bot: asks[i].bot_id, conversation: asks[i].conversation_id) }
                        .buttonStyle(.plain).pointerCursor()
                        .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(amberText)
                }
                .padding(.horizontal, 16)
                .frame(height: 40)
                if all && asks.count > 1 {
                    VStack(spacing: 0) {
                        ForEach(asks) { a in
                            HStack(spacing: 10) {
                                AskLine(ask: a)
                                Text(Self.ago.localizedString(for: date(a.created_at), relativeTo: .now)).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                                Spacer(minLength: 8)
                                AskButtons(ask: a)
                                Button { root.open(bot: a.bot_id, conversation: a.conversation_id) } label: { Image(systemName: "arrow.up.right") }
                                    .buttonStyle(IconButton(size: 26)).help("Open its chat").accessibilityLabel("Open \(a.bot_name)'s chat")
                            }
                            .padding(.horizontal, 16).frame(height: 44)
                            .overlay(alignment: .top) { Rectangle().fill(edge).frame(height: 1) }
                        }
                    }
                    .transition(.opacity)
                }
            }
            .font(.ui(size: TextSize.label))
            .background(t.warn)
            .overlay(alignment: .bottom) { Rectangle().fill(edge).frame(height: 1) }
            .animation(.easeOut(duration: 0.15), value: all)
            .animation(.easeOut(duration: 0.15), value: asks.map(\.id))
            .onChange(of: asks.count) { if asks.count < 2 { all = false } }
        }
    }

    private static let ago: RelativeDateTimeFormatter = { let f = RelativeDateTimeFormatter(); f.unitsStyle = .short; return f }()
    private var edge: Color { Theme.attention.opacity(t.isDark ? 0.3 : 0.35) }
    /// Amber dark enough to read as text on the pale banner.
    private var amberText: Color { t.isDark ? Theme.attention : Color(hex: "#A15C00") }
    private var divider: some View { Rectangle().fill(edge).frame(width: 1, height: 20) }
}

/// Who asks and what, on one line: "Machines wants to run df -h /srv".
private struct AskLine: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let ask: Approval

    var body: some View {
        HStack(spacing: 8) {
            if let b = root.bot(ask.bot_id) { AvatarView(bot: b, size: 24, waiting: true, idle: false) }
            Text(ask.bot_name).fontWeight(.semibold).lineLimit(1).layoutPriority(1)
            if ask.kind == nil {
                Text("wants to run").foregroundStyle(t.muted).lineLimit(1).fixedSize()
                Text(ask.command.split(separator: "\n").first.map(String.init) ?? "").font(.code(size: 12)).lineLimit(1).truncationMode(.tail)
            } else {
                Text(ask.reason.isEmpty ? ask.command : ask.reason).foregroundStyle(t.muted).lineLimit(1).truncationMode(.tail)
            }
        }
        .help(ask.reason.isEmpty ? ask.command : "\(ask.reason)\n\n\(ask.command)")
    }
}

/// The answer buttons for one ask, sized for the banner. A question opens its chat: its choices don't fit a line.
private struct AskButtons: View {
    @EnvironmentObject private var root: RootModel
    let ask: Approval

    var body: some View {
        if ask.kind == "question" {
            Button("Answer") { root.open(bot: ask.bot_id, conversation: ask.conversation_id) }.buttonStyle(PrimaryButton(height: 26))
        } else {
            ApprovalButtons(id: ask.id, kind: ask.kind, height: 26, short: true)
        }
    }
}
