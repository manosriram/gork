import SwiftUI

/// The window's sidebar, 248pt: the five pages, then recent chats, then whether gorkd is reachable.
/// It lists chats, not bots: you come back to conversations, and @bot in Today's ask box picks the bot.
struct Sidebar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var recents: [Conversation] = []
    /// How many chats to ask for: grows by a page each time the list is scrolled to its end.
    // shortcut: a longer list is fetched again from the top (so it can't skip or repeat a chat), up to gorkd's 1000; page by cursor past that.
    @State private var limit = 30
    @AppStorage("recentsCollapsed") private var collapsed = false
    /// Chats whose handoffs are shown under them. Closed by default, so the list is one row per thing you asked.
    @State private var expanded: Set<Int> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The traffic lights' row: drags the window, like a title bar.
            Color.clear.frame(height: 30).contentShape(Rectangle()).gesture(WindowDragGesture())
            VStack(spacing: 2) {
                nav("Today", .home) { Image(systemName: "house") }
                nav("Bots", .bots) { BotGlyph() }
                nav("Tasks", .tasks) { Image(systemName: "clock") }
                nav("Integrations", .integrations) { Image(systemName: "powerplug.portrait") }
                // Settings is the Mac's own window, so this row opens it rather than a page.
                SettingsLink { row("Settings", on: false) { Image(systemName: "gearshape") } }
                    .buttonStyle(.plain).pointerCursor()
            }
            .padding(.horizontal, 10).padding(.top, 18)

            Button { collapsed.toggle() } label: {
                HStack {
                    Text("Recent chats").font(.ui(size: TextSize.label, weight: .semibold))
                    Spacer()
                    Image(systemName: collapsed ? "chevron.right" : "chevron.down").font(.system(size: 11, weight: .semibold))
                }
                .foregroundStyle(t.muted)
                .padding(.horizontal, 20).padding(.top, 24).padding(.bottom, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .help(collapsed ? "Show recent chats" : "Hide recent chats")
            .accessibilityLabel("Recent chats").accessibilityValue(collapsed ? "Collapsed" : "Expanded")
            .accessibilityAddTraits(.isHeader)
            if collapsed {
                Spacer(minLength: 0)
            } else {
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(groups, id: \.name) { g in
                            Text(g.name).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10)
                                .padding(.top, g.name == groups.first?.name ? 0 : 10).padding(.bottom, 2)
                                .accessibilityAddTraits(.isHeader)
                            ForEach(g.chats) { c in
                                if let bot = root.bot(c.bot_id) {
                                    recent(c, bot)
                                    if expanded.contains(c.id) { ForEach(c.helpers ?? []) { h in if let hb = root.bot(h.bot_id) { helper(h, hb) } } }
                                }
                            }
                        }
                        // A full page means there may be more. Gone while the next one loads, so it fires once per page.
                        if recents.count >= limit { Color.clear.frame(height: 1).onAppear { limit += 30 } }
                        if recents.isEmpty {
                            Text("No chats yet").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 38)
                        }
                    }
                    .padding(.horizontal, 10)
                }
                .frame(maxHeight: .infinity, alignment: .top)
            }

            status
        }
        .frame(width: 248)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
        .task(id: "\(root.chatsTick) \(root.taskTick) \(root.bots.count) \(limit)") {
            if let list: [Conversation] = try? await API.get("api/conversations?limit=\(limit)") { recents = list }
        }
    }

    private func nav<I: View>(_ title: String, _ route: RootModel.Route, @ViewBuilder icon: () -> I) -> some View {
        let on = root.route == route
        return Button { root.route = route } label: { row(title, on: on, icon: icon) }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// One 38pt row: a 20pt icon and the page's name at 16pt.
    private func row<I: View>(_ title: String, on: Bool, @ViewBuilder icon: () -> I) -> some View {
        let glyph = icon()
        return Hovering { hover in
            HStack(spacing: 11) {
                glyph.font(.system(size: 16)).frame(width: 20, height: 20).foregroundStyle(on ? t.ink : t.muted)
                Text(title).font(.ui(size: 16, weight: on ? .semibold : .medium))
                    .foregroundStyle(on ? t.ink : t.ink.opacity(0.82))
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
            .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
        }
    }

    /// Recent chats under Today, Yesterday and Earlier, by their latest message.
    private var groups: [(name: String, chats: [Conversation])] {
        ["Today", "Yesterday", "Earlier"].compactMap { name in
            let chats = recents.filter { $0.group == name }
            return chats.isEmpty ? nil : (name, chats)
        }
    }

    private func recent(_ c: Conversation, _ bot: Bot) -> some View {
        let on = root.route == .chat(bot.id) && root.openChat == c.id
        let count = c.helpers?.count ?? 0
        let open = expanded.contains(c.id)
        return Hovering { hover in
            HStack(spacing: 0) {
                Button { root.open(bot: bot.id, conversation: c.id) } label: {
                    HStack(spacing: 11) {
                        AvatarView(bot: bot, size: 44, idle: false).frame(width: 44, height: 24)
                        Text(c.title).font(.ui(size: 15)).foregroundStyle(t.ink).lineLimit(1)
                    }
                    .padding(.leading, 10)
                    .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .help("\(c.title), with \(bot.name)")
                .accessibilityLabel("\(c.title), with \(bot.name)")
                .accessibilityAddTraits(on ? .isSelected : [])
                // The work Gork handed out from this chat: a count, which opens the helpers' chats under it.
                if count > 0 {
                    Button { withAnimation(Motion.hover) { if open { expanded.remove(c.id) } else { expanded.insert(c.id) } } } label: {
                        HStack(spacing: 2) {
                            Text("\(count)").font(.ui(size: 12, weight: .medium))
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold))
                        }
                        .foregroundStyle(t.muted)
                        .frame(minWidth: 32, minHeight: 38)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).pointerCursor()
                    .help(open ? "Hide the chats Gork handed work to" : "Show the chats Gork handed work to")
                    .accessibilityLabel("\(count) handoff\(count == 1 ? "" : "s")").accessibilityValue(open ? "Expanded" : "Collapsed")
                }
            }
            .padding(.trailing, count > 0 ? 2 : 10)
            .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
        }
    }

    /// A chat Gork handed work to, indented under its parent with a line joining them.
    private func helper(_ h: Conversation.Helper, _ bot: Bot) -> some View {
        let on = root.route == .chat(bot.id) && root.openChat == h.id
        return Button { root.open(bot: bot.id, conversation: h.id) } label: {
            Hovering { hover in
                HStack(spacing: 8) {
                    AvatarView(bot: bot, size: 30, idle: false).frame(width: 30, height: 18)
                    Text("\(bot.name): \(h.title)").font(.ui(size: 14)).foregroundStyle(t.ink).lineLimit(1)
                }
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
                .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
                .contentShape(Rectangle())
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1.5) }
            .padding(.leading, 31)
        }
        .buttonStyle(.plain).pointerCursor()
        .help("\(h.title), with \(bot.name)")
        .accessibilityLabel("\(h.title), with \(bot.name), for the chat above")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// A dot and a word. It only matters when it's red; clicking it opens Settings, where the address is.
    private var status: some View {
        let ok = root.error == nil
        return SettingsLink {
            HStack(spacing: 8) {
                Circle().fill(ok ? Theme.ok : Theme.danger).frame(width: 9, height: 9)
                Text(ok ? "Connected" : "Can't reach gorkd")
            }
            .font(.ui(size: 14)).foregroundStyle(ok ? t.muted : t.dangerText)
            .padding(.horizontal, 20).padding(.vertical, 16)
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
