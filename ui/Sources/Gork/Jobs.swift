import SwiftUI

// MARK: - What a job is

/// One line of the Jobs list: a chat, how it stands (waiting | working | done | failed) and where it's got to.
struct Job: Identifiable, Equatable {
    let chat: Conversation
    let state: String
    let note: String
    var id: Int { chat.id }

    /// The jobs, with what this app knows laid over what gorkd said when the list was loaded: asks come and go, and steps move, in between.
    /// `doing`: the step each chat is on, by chat. An ask from a chat that isn't in the list still gets its own line (`all`: nothing is filtered out).
    static func list(_ chats: [Conversation], asks: [Approval], doing: [Int: String], all: Bool = true) -> [Job] {
        let known = chats.map { c -> Job in
            // Its helpers first: "Reading 12 emails" says more than Gork waiting for that.
            let ids = (c.helpers ?? []).map(\.id).reversed() + [c.id]
            if let a = asks.first(where: { ids.contains($0.conversation_id) }) { return Job(chat: c, state: "waiting", note: a.asks) }
            if let step = ids.lazy.compactMap({ doing[$0] }).first { return Job(chat: c, state: "working", note: step) }
            if c.state == "waiting" { return Job(chat: c, state: "working", note: "Thinking…") } // answered since the list was loaded
            return Job(chat: c, state: c.state ?? "done", note: c.note ?? "")
        }
        guard all else { return known }
        var seen = Set(chats.flatMap { [$0.id] + ($0.helpers ?? []).map(\.id) })
        let others = asks.filter { seen.insert($0.conversation_id).inserted }
            .map { Job(chat: Conversation(id: $0.conversation_id, bot_id: $0.bot_id, title: $0.bot_name), state: "waiting", note: $0.asks) }
        return others + known
    }

    /// What needs you, what's being worked on, then the rest by the day of its latest message.
    static func groups(_ jobs: [Job]) -> [(name: String, jobs: [Job])] {
        func name(_ j: Job) -> String {
            switch j.state {
            case "waiting": "Needs you"
            case "working": "Working"
            default: j.chat.group == "Today" ? "Done today" : j.chat.group
            }
        }
        let by = Dictionary(grouping: jobs, by: name)
        return ["Needs you", "Working", "Done today", "Yesterday", "Earlier"].compactMap { n in by[n].map { (n, $0) } }
    }
}

extension Approval {
    private var first: String { command.split(separator: "\n").first.map(String.init) ?? command }
    /// What it asks, in one line; the same rule as gorkd's.
    var asks: String {
        if kind == nil { return "Run \(first)" }
        return kind == "question" || command.hasPrefix("Pay ") ? first : reason.isEmpty ? first : reason
    }
}

// MARK: - The rail

/// The window's left edge, 76pt and dark in every theme: Gork, then the four pages.
struct Rail: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    static let width: CGFloat = 76
    private static let ground = Color(hex: "#111418"), ink = Color(hex: "#A9B1BB")

    var body: some View {
        VStack(spacing: 6) {
            // The traffic lights' row: drags the window, like a title bar.
            Color.clear.frame(height: 36).contentShape(Rectangle()).gesture(WindowDragGesture())
            AvatarView(size: 40, working: !root.doing.isEmpty, waiting: !root.approvals.isEmpty).padding(.bottom, 12)
            item("Jobs", "bubble.left", on: root.onJobs, badge: root.approvals.count) { root.route = root.onJobs ? .home : root.lastJob }
            item("Repeats", "clock", on: root.route == .tasks) { root.route = .tasks }
            item("Skills", "sparkles", on: root.onSkills) { root.route = .skills }
            item("Settings", "gearshape", on: root.route == .settings) { root.route = .settings }
            Spacer(minLength: 0)
            // Only when it matters: Settings has the address.
            if let error = root.error {
                Button { root.route = .settings } label: {
                    VStack(spacing: 6) {
                        Circle().fill(Theme.danger).frame(width: 9, height: 9)
                        Text("Can't reach gorkd").font(.ui(size: TextSize.meta)).multilineTextAlignment(.center)
                    }
                    .foregroundStyle(.white).padding(.horizontal, 6).contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor().help(error).padding(.bottom, 16)
            }
        }
        .frame(width: Self.width)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Self.ground)
        .overlay(alignment: .trailing) { if t.isDark { Rectangle().fill(t.line).frame(width: 1) } }
    }

    private func item(_ title: String, _ icon: String, on: Bool, badge: Int = 0, go: @escaping () -> Void) -> some View {
        Button(action: go) {
            Hovering { hover in
                VStack(spacing: 4) {
                    Image(systemName: icon).font(.system(size: 17)).frame(height: 20)
                        .overlay(alignment: .topTrailing) {
                            if badge > 0 {
                                // Dark on yellow in both modes.
                                Text("\(badge)").font(.ui(size: 12, weight: .bold)).monospacedDigit().foregroundStyle(Color(hex: "#2B2100"))
                                    .padding(.horizontal, 4).frame(minWidth: 17, minHeight: 17).background(Color(hex: "#FFC72E"), in: Capsule())
                                    .fixedSize().offset(x: 14, y: -7)
                            }
                        }
                    Text(title).font(.ui(size: 14, weight: on ? .semibold : .medium)).lineLimit(1)
                }
                .foregroundStyle(on || hover ? .white : Self.ink)
                .frame(width: 66, height: 56)
                .background(on ? t.accent : hover ? .white.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 10))
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityLabel(title).accessibilityValue(badge > 0 ? "\(badge) waiting for you" : "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The column beside the rail that Jobs and Skills list things in: a title with its buttons, then the list.
struct ListColumn<Buttons: View, Content: View>: View {
    @Environment(\.theme) private var t
    let title: String
    @ViewBuilder let buttons: Buttons
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text(title).font(.ui(size: 22, weight: .bold)).accessibilityAddTraits(.isHeader)
                Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle()).gesture(WindowDragGesture())
                buttons
            }
            .padding(.leading, 18).padding(.trailing, 12).frame(height: 60)
            content
        }
        .frame(width: 288)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
    }
}

/// The filled + at the top of a list.
struct AddButton: View {
    @Environment(\.theme) private var t
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: "plus").font(.system(size: 14, weight: .semibold)).foregroundStyle(t.onAccent)
                .frame(width: 32, height: 32).background(t.accent, in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor().help(label).accessibilityLabel(label)
    }
}

// MARK: - The list

/// Every job by how it stands. 30 more each time the list is scrolled to its end; search looks through them all on gorkd.
struct JobsList: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var found: [Conversation] = []
    @State private var query = ""
    /// The search field is there only while searching: a standing one takes the keyboard from the page's ask box.
    @State private var searching = false
    @FocusState private var searchFocused: Bool
    @State private var renaming: Conversation?
    @State private var newName = ""
    @State private var deleting: Conversation?
    // shortcut: a longer list is fetched again from the top (so it can't skip or repeat a chat), up to gorkd's 1000; page by cursor past that.
    @State private var limit = 30

    private var asked: String { query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        let chats = asked.isEmpty ? root.recents ?? [] : found
        let groups = Job.groups(Job.list(chats, asks: root.approvals, doing: root.doing, all: asked.isEmpty).filter { root.bot($0.chat.bot_id) != nil })
        ListColumn(title: "Jobs") {
            Button { searching = true } label: { Image(systemName: "magnifyingglass").font(.system(size: 14, weight: .medium)) }
                .buttonStyle(IconButton(size: 32)).help("Search jobs").accessibilityLabel("Search jobs")
            AddButton(label: "New job (⌘N)") { root.newJob() }
        } content: {
            if searching { search }
            if let e = root.chatError {
                Text(e).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).padding(.horizontal, 18).padding(.bottom, 8)
                    .onTapGesture { root.chatError = nil }
            }
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(groups, id: \.name) { g in
                        HStack(spacing: 5) {
                            Text(g.name).font(.ui(size: TextSize.meta, weight: .semibold))
                            // The older ones are only counted as far as they're loaded.
                            if !["Yesterday", "Earlier"].contains(g.name) { Text("\(g.jobs.count)").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).monospacedDigit() }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10)
                        .padding(.top, g.name == groups.first?.name ? 2 : 14).padding(.bottom, 4)
                        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                        ForEach(g.jobs) { row($0) }
                    }
                    // A full page means there may be more. Gone while the next one loads, so it fires once per page.
                    if chats.count >= limit { Color.clear.frame(height: 1).onAppear { limit += 30 } }
                    if groups.isEmpty, root.recents != nil {
                        Text(asked.isEmpty ? "No jobs yet" : "No jobs match").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 38)
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 16)
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .thinScrollbar()
        }
        .task(id: "\(root.chatsTick) \(root.taskTick) \(root.approvals.count) \(root.bots.count) \(limit) \(query)") {
            let q = asked
            if !q.isEmpty { try? await Task.sleep(for: .milliseconds(250)) } // a short pause in typing
            guard !Task.isCancelled, let list: [Conversation] = try? await API.get("api/conversations?limit=\(limit)" + (q.isEmpty ? "" : "&q=" + (q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))), !Task.isCancelled else { return }
            if q.isEmpty { root.recents = list } else { found = list }
            root.learn(list)
        }
        .confirm($deleting, title: { "Delete “\($0.title)”?" }, message: { ($0.helpers ?? []).isEmpty ? "This can't be undone." : "What its skills did for it is deleted too. This can't be undone." }, action: "Delete") { c in
            Task { await root.delete(chat: c) }
        }
        .alert("Rename job", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), presenting: renaming) { c in
            TextField("Name", text: $newName)
            Button("Rename") { let name = newName; Task { await root.rename(c.id, name) } }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var search: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(t.muted)
            TextField("", text: $query, prompt: Text("Search jobs").foregroundStyle(t.muted))
                .accessibilityLabel("Search jobs").focused($searchFocused)
                .task { searchFocused = true } // onAppear is too early: the field can't take the keyboard yet
                .onExitCommand { query = ""; searching = false }
                .onChange(of: searchFocused) { if !searchFocused, query.isEmpty { searching = false } }
            if !query.isEmpty {
                Button { query = ""; searching = false } label: { Image(systemName: "xmark.circle.fill").font(.system(size: 12)).foregroundStyle(t.muted) }
                    .buttonStyle(.plain).pointerCursor().help("Clear").accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 8).modifier(BoxedField(height: 30))
        .padding(.horizontal, 12).padding(.bottom, 8)
    }

    /// The skill on it, the job and when; under that where it's got to and, while it isn't simply done, a dot.
    private func row(_ j: Job) -> some View {
        let c = j.chat
        let on = root.route == .chat(c.bot_id) && root.openChat == c.id
        let bot = (c.helpers?.last?.bot_id).flatMap(root.bot) ?? root.bot(c.bot_id)
        let dots: [String: (color: Color, word: String)] = ["waiting": (Theme.attention, "Needs you"), "working": (Theme.ok, "Working"), "failed": (Theme.danger, "Failed")]
        let dot = dots[j.state]
        return Button { root.open(bot: c.bot_id, conversation: c.id) } label: {
            Hovering { hover in
                HStack(spacing: 10) {
                    if let bot { SkillIcon(bot: bot, size: 34) }
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text(c.title).font(.ui(size: 15, weight: .semibold)).foregroundStyle(t.ink).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(c.clock).font(.ui(size: 14)).foregroundStyle(t.muted).monospacedDigit().fixedSize()
                        }
                        HStack(spacing: 6) {
                            Text(j.note.isEmpty ? bot?.name ?? "" : j.note).font(.ui(size: 14)).foregroundStyle(t.muted).lineLimit(1)
                            Spacer(minLength: 0)
                            if let dot { Circle().fill(dot.color).frame(width: 9, height: 9) }
                        }
                    }
                }
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                .background(on ? t.picked : hover ? t.picked.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .help(j.note.isEmpty ? c.title : "\(c.title)\n\(j.note)")
        .accessibilityLabel(c.title).accessibilityValue("\(dot?.word ?? "Done"). \(j.note)")
        .accessibilityAddTraits(on ? .isSelected : [])
        .contextMenu {
            Button("Rename…") { newName = c.title; renaming = c }
            Button("Delete…", role: .destructive) { deleting = c }
        }
    }
}
