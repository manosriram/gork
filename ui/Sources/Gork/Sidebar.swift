import SwiftUI

/// The window's sidebar, 200pt: the five pages, then recent chats, then whether gorkd is reachable.
/// It lists chats, not bots: you come back to conversations, and @bot in Today's ask box picks the bot.
struct Sidebar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var recents: [Conversation] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The traffic lights' row: drags the window, like a title bar.
            Color.clear.frame(height: 28).contentShape(Rectangle()).gesture(WindowDragGesture())
            VStack(spacing: 1) {
                nav("Today", .home) { Image(systemName: "house") }
                nav("Bots", .bots) { BotGlyph() }
                nav("Tasks", .tasks) { Image(systemName: "clock") }
                nav("Integrations", .integrations) { Image(systemName: "powerplug.portrait") }
                nav("Settings", .settings) { Image(systemName: "gearshape") }
            }
            .padding(.horizontal, 8).padding(.top, 14)

            Text("Recent chats").font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                .padding(.horizontal, 16).padding(.top, 18).padding(.bottom, 6)
                .accessibilityAddTraits(.isHeader)
            ScrollView {
                VStack(spacing: 1) {
                    ForEach(recents) { c in if let bot = root.bot(c.bot_id) { recent(c, bot) } }
                    if recents.isEmpty {
                        Text("No chats yet").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).frame(height: 28)
                    }
                }
                .padding(.horizontal, 8)
            }
            .frame(maxHeight: .infinity, alignment: .top)

            status
        }
        .frame(width: 200)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
        .task(id: "\(root.chatsTick) \(root.taskTick) \(root.bots.count)") {
            if let list: [Conversation] = try? await API.get("api/conversations?limit=30") { recents = list }
        }
    }

    private func nav<I: View>(_ title: String, _ route: RootModel.Route, @ViewBuilder icon: () -> I) -> some View {
        let on = root.route == route
        let glyph = icon()
        return Button { root.route = route } label: {
            Hovering { hover in
                HStack(spacing: 8) {
                    glyph.font(.system(size: 13.5)).frame(width: 16, height: 16).foregroundStyle(on ? t.ink : t.muted)
                    Text(title).font(.ui(size: TextSize.label, weight: on ? .semibold : .medium))
                        .foregroundStyle(on ? t.ink : t.ink.opacity(0.82))
                }
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
                .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func recent(_ c: Conversation, _ bot: Bot) -> some View {
        let on = root.route == .chat(bot.id) && root.openChat == c.id
        return Button { root.open(bot: bot.id, conversation: c.id) } label: {
            Hovering { hover in
                HStack(spacing: 8) {
                    AvatarView(bot: bot, size: 26, idle: false).frame(width: 26, height: 16)
                    Text(c.title).font(.ui(size: TextSize.label)).foregroundStyle(t.ink).lineLimit(1)
                }
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
                .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help("\(c.title), with \(bot.name)")
        .accessibilityLabel("\(c.title), with \(bot.name)")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// A dot and a word. It only matters when it's red; clicking it opens the server settings.
    private var status: some View {
        let ok = root.error == nil
        return Button { root.route = .settings } label: {
            HStack(spacing: 6) {
                Circle().fill(ok ? Theme.ok : Theme.danger).frame(width: 7, height: 7)
                Text(ok ? "Connected" : "Can't reach gorkd")
            }
            .font(.ui(size: TextSize.meta)).foregroundStyle(ok ? t.muted : t.dangerText)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .help(ok ? "gorkd is running" : root.error ?? "")
    }
}

/// The Bots page's icon: a square head with two eyes and an antenna, drawn like an SF Symbol at 16pt.
private struct BotGlyph: View {
    var body: some View {
        Canvas { ctx, size in
            let s = size.width / 24
            var p = Path()
            p.addRect(CGRect(x: 5 * s, y: 8 * s, width: 14 * s, height: 11 * s))
            for x in [9.5, 14.5] { p.move(to: CGPoint(x: x * s, y: 13 * s)); p.addLine(to: CGPoint(x: (x + 0.01) * s, y: 13 * s)) }
            p.move(to: CGPoint(x: 12 * s, y: 4 * s)); p.addLine(to: CGPoint(x: 12 * s, y: 8 * s))
            ctx.stroke(p, with: .foreground, style: StrokeStyle(lineWidth: 1.75 * s, lineCap: .round, lineJoin: .round))
        }
        .accessibilityHidden(true)
    }
}
