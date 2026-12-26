import SwiftUI

/// The window's sidebar, 248pt: the five pages, then recent chats, then whether gorkd is reachable.
/// Chats are listed by title only: they're all with Gork, whichever skill it used.
struct Sidebar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var recents: [Conversation] = []
    @State private var query = ""
    /// The search field is there only while searching: a standing one takes the keyboard from the page's ask box.
    @State private var searching = false
    @FocusState private var searchFocused: Bool
    @State private var renaming: Conversation?
    @State private var newName = ""
    @State private var deleting: Conversation?
    /// How many chats to ask for: grows by a page each time the list is scrolled to its end.
    // shortcut: a longer list is fetched again from the top (so it can't skip or repeat a chat), up to gorkd's 1000; page by cursor past that.
    @State private var limit = 30
    @AppStorage("recentsCollapsed") private var collapsed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The traffic lights' row: drags the window, like a title bar.
            Color.clear.frame(height: 30).contentShape(Rectangle()).gesture(WindowDragGesture())
            VStack(spacing: 2) {
                nav("Today", .home, badge: root.approvals.count) { Image(systemName: "house") }
                nav("Skills", .skills) { Image(systemName: "sparkles") }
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
            .overlay(alignment: .bottomTrailing) {
                Button { collapsed = false; searching = true } label: { Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .semibold)) }
                    .buttonStyle(IconButton(size: 24)).help("Search chats").accessibilityLabel("Search chats")
                    .padding(.trailing, 38).padding(.bottom, 4)
            }
            if collapsed {
                Spacer(minLength: 0)
            } else {
                if searching { HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(t.muted)
                    TextField("", text: $query, prompt: Text("Search chats").foregroundStyle(t.muted))
                        .accessibilityLabel("Search chats").focused($searchFocused)
                        .task { searchFocused = true } // onAppear is too early: the field can't take the keyboard yet
                        .onExitCommand { query = ""; searching = false }
                        .onChange(of: searchFocused) { if !searchFocused, query.isEmpty { searching = false } }
                    if !query.isEmpty {
                        Button { query = ""; searching = false } label: { Image(systemName: "xmark.circle.fill").font(.system(size: 12)).foregroundStyle(t.muted) }
                            .buttonStyle(.plain).pointerCursor().help("Clear").accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, 8).modifier(BoxedField(height: 28))
                .padding(.horizontal, 12).padding(.bottom, 8) }
                if let e = root.chatError {
                    Text(e).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).padding(.horizontal, 20).padding(.bottom, 8)
                        .onTapGesture { root.chatError = nil }
                }
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(groups, id: \.name) { g in
                            Text(g.name).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10)
                                .padding(.top, g.name == groups.first?.name ? 0 : 10).padding(.bottom, 2)
                                .accessibilityAddTraits(.isHeader)
                            ForEach(g.chats) { c in
                                recent(c)
                            }
                        }
                        // A full page means there may be more. Gone while the next one loads, so it fires once per page.
                        if recents.count >= limit { Color.clear.frame(height: 1).onAppear { limit += 30 } }
                        if recents.isEmpty {
                            Text(query.isEmpty ? "No chats yet" : "No chats match").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 38)
                        }
                    }
                    .padding(.horizontal, 10)
                }
                .frame(maxHeight: .infinity, alignment: .top)
                .thinScrollbar()
            }

            status
        }
        .frame(width: 248)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
        .task(id: "\(root.chatsTick) \(root.taskTick) \(root.bots.count) \(limit) \(query)") {
            let q = query.trimmingCharacters(in: .whitespaces)
            if !q.isEmpty { try? await Task.sleep(for: .milliseconds(250)) } // a short pause in typing
            guard !Task.isCancelled, let list: [Conversation] = try? await API.get("api/conversations?limit=\(limit)" + (q.isEmpty ? "" : "&q=" + (q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))) else { return }
            recents = list
            var titles = root.titles
            for c in list { titles[c.id] = c.title; for h in c.helpers ?? [] { titles[h.id] = h.title } }
            if titles != root.titles { root.titles = titles }
        }
        .confirm($deleting, title: { "Delete “\($0.title)”?" }, message: { ($0.helpers ?? []).isEmpty ? "This can't be undone." : "What its skills did for it is deleted too. This can't be undone." }, action: "Delete") { c in
            Task { await root.delete(chat: c) }
        }
        .alert("Rename chat", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), presenting: renaming) { c in
            TextField("Name", text: $newName)
            Button("Rename") { let name = newName; Task { await root.rename(c.id, name) } }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func nav<I: View>(_ title: String, _ route: RootModel.Route, badge: Int = 0, @ViewBuilder icon: () -> I) -> some View {
        var on = root.route == route
        if route == .skills, case .skill = root.route { on = true }
        return Button { root.route = route } label: { row(title, on: on, badge: badge, icon: icon) }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// One 38pt row: a 20pt icon and the page's name at 16pt.
    private func row<I: View>(_ title: String, on: Bool, badge: Int = 0, @ViewBuilder icon: () -> I) -> some View {
        let glyph = icon()
        return Hovering { hover in
            HStack(spacing: 11) {
                glyph.font(.system(size: 16)).frame(width: 20, height: 20).foregroundStyle(on ? t.link : t.muted)
                Text(title).font(.ui(size: 16, weight: on ? .semibold : .medium))
                    .foregroundStyle(on ? t.link : t.ink)
                Spacer(minLength: 0)
                if badge > 0 {
                    // Dark on yellow in both modes.
                    Text("\(badge)").font(.ui(size: 14, weight: .semibold)).monospacedDigit().foregroundStyle(Color(hex: "#2B2100"))
                        .frame(minWidth: 20, minHeight: 20).padding(.horizontal, 2).background(Theme.attention, in: RoundedRectangle(cornerRadius: 5))
                        .accessibilityLabel("\(badge) need\(badge == 1 ? "s" : "") you")
                }
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
            .background(on ? picked : hover ? picked.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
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

    /// The row you're on: white on the blue sidebar, as a lighter blue in the dark.
    private var picked: Color { t.isDark ? t.selected : t.card }

    private func recent(_ c: Conversation) -> some View {
        let on = root.route == .chat(c.bot_id) && root.openChat == c.id
        let ids = [c.id] + (c.helpers ?? []).map(\.id)
        let waiting = root.approvals.contains { ids.contains($0.conversation_id) }
        let working = ids.contains(where: root.running)
        return Button { root.open(bot: c.bot_id, conversation: c.id) } label: {
            Hovering { hover in
                HStack(spacing: 8) {
                    Text(c.title).font(.ui(size: 15)).foregroundStyle(t.ink).lineLimit(1)
                    Spacer(minLength: 0)
                    if waiting || working { Circle().fill(waiting ? Theme.attention : Theme.ok).frame(width: 8, height: 8) }
                }
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                .background(on ? picked : hover ? picked.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help(c.title)
        .accessibilityLabel(c.title).accessibilityValue(waiting ? "Needs you" : working ? "Working" : "")
        .accessibilityAddTraits(on ? .isSelected : [])
        .contextMenu {
            Button("Rename…") { newName = c.title; renaming = c }
            Button("Delete…", role: .destructive) { deleting = c }
        }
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
