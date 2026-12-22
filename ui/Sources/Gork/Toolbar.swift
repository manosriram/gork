import SwiftUI

/// The window's one toolbar: bots as tabs on the left, the pages, the theme and Settings on the right.
/// It replaces the sidebar, so a chat gets the whole width and the window can be small.
struct Toolbar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("appearance") private var appearance = "system"
    @Namespace private var pill
    @State private var moreOpen = false
    @AppStorage(ToolbarBots.key) private var chosen: String?

    var body: some View {
        HStack(spacing: 12) {
            // A narrow window can't hold the full-size tabs beside the pages, so they shrink a little there.
            ViewThatFits(in: .horizontal) {
                bots(face: 58, width: 78, name: TextSize.label)
                bots(face: 50, width: 60, name: TextSize.caption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            pages.fixedSize()
            let dark = scheme == .dark
            Button { appearance = dark ? "light" : "dark" } label: { Image(systemName: dark ? "sun.max" : "moon") }
                .buttonStyle(IconButton())
                .keyboardShortcut("l", modifiers: [.command, .shift])
                .help(dark ? "Switch to light (⇧⌘L)" : "Switch to dark (⇧⌘L)")
                .accessibilityLabel(dark ? "Switch to light" : "Switch to dark")
            SettingsLink { Image(systemName: "gearshape") }
                .buttonStyle(IconButton()).help("Settings (⌘,)").accessibilityLabel("Settings")
            // ⌘K: the quick bar from anywhere in the window. It finds bots, tasks and settings, so there's no search button.
            Button("", action: QuickBar.shared.toggle).keyboardShortcut("k").opacity(0).frame(width: 0).accessibilityHidden(true)
        }
        .padding(.horizontal, 12)
        .frame(height: 74)
        .background(t.sidebar) // runs up behind the title bar too, so the traffic lights' row and the tabs read as one
        .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }
    }

    private func bots(face: CGFloat, width: CGFloat, name: CGFloat) -> some View {
        let (tabs, rest) = ToolbarBots.split(root.bots, chosen: chosen)
        return HStack(spacing: 2) {
            ForEach(tabs) { bot in tab(bot, face: face, width: width, name: name) }
            if !rest.isEmpty { more(rest, face: face, width: width, name: name) }
            Button { root.editor = .init(bot: nil) } label: { Image(systemName: "plus") }
                .buttonStyle(IconButton()).help("New bot").accessibilityLabel("New bot")
        }
    }

    private func isOn(_ bot: Bot) -> Bool { bot.isMaster ? root.route == .home : root.route == .chat(bot.id) }

    private func tab(_ bot: Bot, face: CGFloat, width: CGFloat, name: CGFloat) -> some View {
        let on = isOn(bot)
        return Button { root.route(to: bot) } label: {
            Hovering { hover in
                VStack(spacing: 2) {
                    Disc(bot: bot, size: face)
                    Text(bot.name).font(.ui(size: name, weight: on ? .semibold : .medium)).lineLimit(1)
                }
                .foregroundStyle(on ? t.ink : t.ink.opacity(0.8))
                .padding(.horizontal, 2)
                .frame(width: width, height: 64) // one width for every bot, so the row stays even; long names truncate
                .background { TabBackground(on: on, hover: hover) }
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help(bot.name)
        .accessibilityLabel(root.waiting(bot.id) ? "\(bot.name), needs you" : bot.name)
        .accessibilityAddTraits(on ? .isSelected : [])
        .contextMenu {
            Button("Edit…") { root.editor = .init(bot: bot) }
            if !bot.isMaster { Button("Delete…", role: .destructive) { root.confirmDelete = bot } }
        }
    }

    /// The bots without a tab, behind one tab with their count. Opens a list you can search.
    /// One that needs you puts an amber dot here instead of moving into the tabs.
    private func more(_ rest: [Bot], face: CGFloat, width: CGFloat, name: CGFloat) -> some View {
        let on = rest.contains(where: isOn) // the open bot is in here
        return Button { moreOpen.toggle() } label: {
            Hovering { hover in
                VStack(spacing: 2) {
                    Text("+\(rest.count)").font(.ui(size: TextSize.lead, weight: .semibold))
                        .frame(width: Disc.width(face), height: Disc.height(face))
                        .background(t.card, in: RoundedRectangle(cornerRadius: Disc.radius(face)))
                        .overlay(RoundedRectangle(cornerRadius: Disc.radius(face)).strokeBorder(t.line))
                        .overlay(alignment: .bottomTrailing) {
                            if rest.contains(where: { root.waiting($0.id) }) {
                                Circle().fill(Theme.attention).frame(width: 8, height: 8)
                                    .overlay(Circle().strokeBorder(t.sidebar, lineWidth: 2).padding(-2))
                                    .offset(x: 2, y: 2)
                            }
                        }
                    Text("More").font(.ui(size: name, weight: on ? .semibold : .medium)).lineLimit(1)
                }
                .frame(width: width, height: 64)
                .background { TabBackground(on: on, hover: hover || moreOpen) }
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help("\(rest.count) more bots")
        .accessibilityLabel(rest.contains { root.waiting($0.id) } ? "\(rest.count) more bots, one needs you" : "\(rest.count) more bots")
        .popover(isPresented: $moreOpen, arrowEdge: .bottom) {
            MoreBots(bots: rest) { bot in moreOpen = false; root.route(to: bot) }
                .environment(\.theme, t).environmentObject(root)
        }
    }

    /// Tasks, Bots, Integrations: a small segmented control. The white pill slides to the new page.
    private var pages: some View {
        HStack(spacing: 2) {
            page("Tasks", .tasks)
            page("Bots", .bots)
            page("Integrations", .integrations)
        }
        .padding(2)
        .background(t.selected, in: RoundedRectangle(cornerRadius: 7))
    }

    private func page(_ title: String, _ route: RootModel.Route) -> some View {
        let on = root.route == route
        return Button {
            withAnimation(reduceMotion ? nil : .spring(response: 0.25, dampingFraction: 0.9)) { root.route = route }
        } label: {
            Text(title)
                .font(.ui(size: TextSize.label, weight: .medium))
                .foregroundStyle(on ? t.ink : t.muted)
                .padding(.horizontal, 12)
                .frame(height: 28)
                .background {
                    if on {
                        RoundedRectangle(cornerRadius: 5).fill(t.isDark ? t.soft : .white)
                            .shadow(color: .black.opacity(0.08), radius: 1, y: 1)
                            .matchedGeometryEffect(id: "pill", in: pill)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Which bots have a tab in the toolbar. Picked in Settings, General; the rest are under More.
enum ToolbarBots {
    static let key = "toolbarBots"
    /// At most five tabs, Gork included: five named faces can be told apart at a glance, past that More reads better.
    static let max = 5

    /// Gork first, then the bots in their fixed order, so a tab is always where you left it.
    /// `chosen` is the saved bot ids, joined by commas. Until you pick, it's the first ones that fit.
    static func split(_ bots: [Bot], chosen: String?) -> (tabs: [Bot], rest: [Bot]) {
        let gork = bots.filter(\.isMaster), others = bots.filter { !$0.isMaster }
        let ids = chosen.map { Set($0.split(separator: ",").map(String.init)) }
        let tabs = others.filter { ids?.contains($0.id) ?? true }.prefix(max - gork.count)
        let shown = Set(tabs.map(\.id))
        return (gork + tabs, others.filter { !shown.contains($0.id) })
    }

    /// The new value to save after turning `bot` on or off. Gork always stays, and a sixth bot isn't added.
    static func toggle(_ bot: Bot, in bots: [Bot], chosen: String?) -> String? {
        let tabs = split(bots, chosen: chosen).tabs
        var ids = tabs.filter { !$0.isMaster }.map(\.id)
        if let i = ids.firstIndex(of: bot.id) { ids.remove(at: i) }
        else if !bot.isMaster, tabs.count < max { ids.append(bot.id) }
        else { return chosen }
        return ids.joined(separator: ",")
    }
}

extension Bot {
    /// Whether what you typed in a bot search is in its name or what it does. An empty search matches every bot.
    func matches(_ query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty || name.localizedCaseInsensitiveContains(q) || persona.localizedCaseInsensitiveContains(q)
    }
}

/// The raised look of the current tab (white on grey, like the Mac's segmented control), or a soft fill on hover.
private struct TabBackground: View {
    @Environment(\.theme) private var t
    let on: Bool
    let hover: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: 8)
            .fill(on ? (t.isDark ? t.soft : .white) : hover ? t.selected.opacity(0.6) : .clear)
            .shadow(color: .black.opacity(on ? 0.1 : 0), radius: 1, y: 1)
            .overlay { if on { RoundedRectangle(cornerRadius: 8).strokeBorder(.black.opacity(0.04)) } }
    }
}

/// A bot's face on a pale tile of its colour, with a dot when it's working (green) or needs you (amber).
/// The tile is a short rounded rectangle, the face's own shape, so there's no empty band above and below it.
struct Disc: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let bot: Bot
    var size: CGFloat
    /// Off: the face alone, on a card (the dot still shows).
    var disc = true

    var body: some View {
        let tone = Clay.tone(bot.tone, master: bot.isMaster)
        let waiting = root.waiting(bot.id), working = root.working.contains(bot.id)
        AvatarView(bot: bot, size: disc ? size * 0.92 : size, working: working, waiting: waiting, blinkOnly: true)
            .frame(width: disc ? Self.width(size) : size, height: disc ? Self.height(size) : size)
            .background(disc ? Self.fill(tone, dark: t.isDark) : .clear, in: RoundedRectangle(cornerRadius: Self.radius(size)))
            .overlay(alignment: .bottomTrailing) {
                if waiting || working {
                    Circle().fill(waiting ? Theme.attention : Theme.ok)
                        .frame(width: 8, height: 8)
                        .overlay(Circle().strokeBorder(disc ? t.sidebar : t.card, lineWidth: 2).padding(-2))
                        .offset(x: size > 30 ? 2 : 1, y: size > 30 ? 2 : 1)
                }
            }
    }

    /// The tile for a face of `size`: 62 by 36 with 8pt corners at 58, as the design draws it, where the face's type is 16pt.
    static func width(_ size: CGFloat) -> CGFloat { (size * 62 / 58).rounded() }
    static func height(_ size: CGFloat) -> CGFloat { (size * 36 / 58).rounded() }
    static func radius(_ size: CGFloat) -> CGFloat { (size * 8 / 58).rounded() }

    /// The palest stop of the tone, so the chrome stays calm. The dark mattes have no pale stop: a light grey instead.
    /// In dark mode, a faint wash of the bot's colour.
    static func fill(_ tone: Clay.Tone, dark: Bool) -> Color {
        if dark { return BracketFace.color(tone, dark: true).opacity(0.18) }
        return Clay.mattes.contains { $0.hex == tone.hex } ? Color(hex: "#ECECEE") : Color(hex: tone.stops[0])
    }
}

/// More's list: a search field, then each hidden bot with its face, name and role.
private struct MoreBots: View {
    @Environment(\.theme) private var t
    let bots: [Bot]
    let open: (Bot) -> Void
    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        let shown = bots.filter { $0.matches(query) }
        VStack(alignment: .leading, spacing: 2) {
            TextField("Find a bot", text: $query)
                .textFieldStyle(.roundedBorder)
                .focused($focused)
                .onSubmit { if let b = shown.first { open(b) } }
                .padding(.bottom, 6)
            ScrollView {
                VStack(spacing: 2) {
                    ForEach(shown) { bot in
                        Button { open(bot) } label: {
                            Hovering { hover in
                                HStack(spacing: 10) {
                                    Disc(bot: bot, size: 30)
                                    Text(bot.name).font(.ui(size: TextSize.label, weight: .medium)).foregroundStyle(t.ink)
                                    Text(bot.role).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, 8)
                                .frame(height: 34)
                                .background(hover ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                                .contentShape(Rectangle())
                            }
                        }
                        .buttonStyle(.plain).pointerCursor()
                    }
                    if shown.isEmpty {
                        Text("No bot matches").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).padding(8)
                    }
                }
            }
            .frame(maxHeight: 360)
        }
        .padding(8)
        .frame(width: 300)
        .onAppear { focused = true }
    }
}
