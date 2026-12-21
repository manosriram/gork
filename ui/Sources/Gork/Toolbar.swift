import AppKit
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

    /// At most five tabs: five named faces can be told apart at a glance, past that More reads better.
    private static let maxTabs = 5

    var body: some View {
        let (tabs, rest) = split()
        HStack(spacing: 12) {
            HStack(spacing: 2) {
                ForEach(tabs) { bot in tab(bot) }
                if !rest.isEmpty { more(rest) }
                Button { root.editor = .init(bot: nil) } label: { Image(systemName: "plus") }
                    .buttonStyle(IconButton(size: 28)).help("New bot").accessibilityLabel("New bot")
            }
            Spacer(minLength: 12)
            pages
            let dark = scheme == .dark
            Button { appearance = dark ? "light" : "dark" } label: { Image(systemName: dark ? "sun.max" : "moon") }
                .buttonStyle(IconButton(size: 28))
                .keyboardShortcut("l", modifiers: [.command, .shift])
                .help(dark ? "Switch to light (⇧⌘L)" : "Switch to dark (⇧⌘L)")
                .accessibilityLabel(dark ? "Switch to light" : "Switch to dark")
            SettingsLink { Image(systemName: "gearshape") }
                .buttonStyle(IconButton(size: 28)).help("Settings (⌘,)").accessibilityLabel("Settings")
            // ⌘K: the quick bar from anywhere in the window. It finds bots, tasks and settings, so there's no search button.
            Button("", action: QuickBar.shared.toggle).keyboardShortcut("k").opacity(0).frame(width: 0).accessibilityHidden(true)
        }
        .padding(.leading, 84) // the window's traffic lights
        .padding(.trailing, 12)
        .frame(height: 60)
        .background(t.sidebar)
        .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }
    }

    /// Gork first, then the bots in their fixed order, so a tab is always where you left it.
    /// A hidden bot that needs you puts an amber dot on More instead of moving into the tabs.
    private func split() -> (tabs: [Bot], rest: [Bot]) {
        let others = root.bots.filter { !$0.isMaster }
        let room = Self.maxTabs - (root.master == nil ? 0 : 1)
        // More for a single bot would only hide it.
        let shown = others.count == room + 1 ? others : Array(others.prefix(room))
        return ((root.master.map { [$0] } ?? []) + shown, Array(others.dropFirst(shown.count)))
    }

    private func isOn(_ bot: Bot) -> Bool { bot.isMaster ? root.route == .home : root.route == .chat(bot.id) }

    private func tab(_ bot: Bot) -> some View {
        let on = isOn(bot)
        return Button { root.route(to: bot) } label: {
            Hovering { hover in
                VStack(spacing: 2) {
                    Disc(bot: bot, size: 30)
                    Text(bot.name).font(.ui(size: TextSize.caption, weight: on ? .semibold : .medium)).lineLimit(1)
                }
                .foregroundStyle(on ? t.ink : t.ink.opacity(0.8))
                .padding(.horizontal, 6)
                .frame(minWidth: 60, maxWidth: 96, minHeight: 50, maxHeight: 50) // 60 for short names; longer ones widen, then truncate
                .fixedSize()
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

    /// The bots that don't fit, behind one tab with their count. Opens a list you can search.
    private func more(_ rest: [Bot]) -> some View {
        Button { moreOpen.toggle() } label: {
            Hovering { hover in
                VStack(spacing: 2) {
                    Text("+\(rest.count)").font(.ui(size: TextSize.meta, weight: .semibold))
                        .frame(width: Disc.width(30), height: Disc.height(30))
                        .background(t.card, in: RoundedRectangle(cornerRadius: Disc.radius(30)))
                        .overlay(RoundedRectangle(cornerRadius: Disc.radius(30)).strokeBorder(t.line))
                        .overlay(alignment: .bottomTrailing) {
                            if rest.contains(where: { root.waiting($0.id) }) {
                                Circle().fill(Theme.attention).frame(width: 8, height: 8)
                                    .overlay(Circle().strokeBorder(t.sidebar, lineWidth: 2).padding(-2))
                                    .offset(x: 1, y: 1)
                            }
                        }
                    Text("More").font(.ui(size: TextSize.caption, weight: .medium)).lineLimit(1)
                }
                .frame(width: 60, height: 50)
                .background { TabBackground(on: false, hover: hover || moreOpen) }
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
                .font(.ui(size: TextSize.meta, weight: .medium))
                .foregroundStyle(on ? t.ink : t.muted)
                .padding(.horizontal, 10)
                .frame(height: 24)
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
                        .offset(x: 1, y: 1)
                }
            }
    }

    /// The tile for a face of `size`: 34 by 22 with 6pt corners at 30, as the design draws it. The face inside is
    /// drawn at 0.92 of `size`, which puts its type at the design's 8.2pt at 30, nearly filling the tile.
    static func width(_ size: CGFloat) -> CGFloat { (size * 34 / 30).rounded() }
    static func height(_ size: CGFloat) -> CGFloat { (size * 22 / 30).rounded() }
    static func radius(_ size: CGFloat) -> CGFloat { (size * 6 / 30).rounded() }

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
        let shown = query.isEmpty ? bots : bots.filter { $0.name.localizedCaseInsensitiveContains(query) || $0.persona.localizedCaseInsensitiveContains(query) }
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
                                    Disc(bot: bot, size: 26)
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

/// Gives the window an empty unified toolbar, so the title bar is as tall as the Mac's own toolbars and
/// the traffic lights sit centred beside the tabs. The tabs themselves are drawn by Toolbar, under it.
struct TallTitleBar: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        DispatchQueue.main.async {
            guard let w = v.window, w.toolbar == nil else { return }
            w.toolbar = NSToolbar()
            w.toolbarStyle = .unified
            w.titleVisibility = .hidden
            w.titlebarAppearsTransparent = true
        }
        return v
    }
    func updateNSView(_ v: NSView, context: Context) {}
}
